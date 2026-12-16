import { dirname, join } from 'path'
import { mkdirSync, rmSync, writeFileSync } from 'fs'
import log from 'electron-log'
import { FILES_DIR } from '../app-paths'
import { getDb } from '../database/connection'
import type { GitService } from '../git/git-service'
import { execGitText } from '../git/git-exec'
import { restoreFromCommit, syncCheckedOutBranch } from '../git/deployed-tree'
import {
  commitMerge,
  planMerge,
  resolvePlan,
  tentativeResult,
  writeMergeTree,
  type ConflictKind,
  type MergeFile,
  type MergeFileStatus,
  type MergePlan,
  type Resolution
} from '../git/three-way-merge'
import { readSyncConfig } from '../sync/sync-config'
import { treeOf } from './deployment-context'
import { changeStatus } from './change-status'
import type { CommitService } from './commit-service'

interface DeploymentRow {
  id: string
  file_id: string
  repo_path: string
  file_relative_path: string
  branch_name: string
}

export interface MergePreviewFile {
  path: string
  status: Exclude<MergeFileStatus, 'unchanged'>
  conflict?: ConflictKind
  binary: boolean
  merged?: string
  base?: string | null
  ours?: string | null
  theirs?: string | null
}

export interface MergePreview {
  deploymentId: string
  sourceCommit: string
  expectedHead: string
  base: string | null
  upToDate: boolean
  fastForward: boolean
  oursLabel: string
  theirsLabel: string
  summary: Record<Exclude<MergeFileStatus, 'unchanged'>, number>
  files: MergePreviewFile[]
  diff: string
}

export interface MergeResolutionInput {
  path: string
  take?: 'ours' | 'theirs' | 'delete'
  content?: string
}

export interface MergeOptions {
  expectedHead?: string
  resolutions?: MergeResolutionInput[]
  message?: string
  sourceLabel?: string
}

export interface MergeResult {
  hash: string
  message: string
  date: string
  changed: string[]
  removed: string[]
}

const SINGLE_FILE_PATH = 'content'

function label(value: string | undefined, fallback: string): string {
  const clean = (value ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60)
  return clean || fallback
}

function text(content: Buffer | null, binary: boolean): string | null | undefined {
  if (binary) return undefined
  return content === null ? null : content.toString('utf-8')
}

export class MergeService {
  constructor(
    private gitService: GitService,
    private commitService: CommitService
  ) {}

  private getDeployment(deploymentId: string): DeploymentRow {
    const row = getDb().prepare('SELECT * FROM deployments WHERE id = ?').get(deploymentId) as DeploymentRow | undefined
    if (!row) throw new Error('Deployment not found')
    return row
  }

  private isBundle(fileId: string): boolean {
    const row = getDb().prepare('SELECT type FROM files WHERE id = ?').get(fileId) as { type: string } | undefined
    return row?.type === 'bundle'
  }

  private labels(sourceCommit: string, sourceLabel?: string): { ours: string; theirs: string } {
    return {
      ours: label(readSyncConfig().machineName, 'this machine'),
      theirs: label(sourceLabel, sourceCommit.slice(0, 7))
    }
  }

  private async requireNoPendingChanges(deploymentId: string): Promise<void> {
    const pending = await this.commitService.getDiffWorking(deploymentId)
    if (pending.trim()) {
      throw new Error(
        'This deployment has uncommitted changes. Commit or discard them before merging, so nothing of yours is lost.'
      )
    }
  }

  async preview(deploymentId: string, sourceCommit: string, sourceLabel?: string): Promise<MergePreview> {
    const deployment = this.getDeployment(deploymentId)
    const repo = join(FILES_DIR, deployment.file_id)
    const bundle = this.isBundle(deployment.file_id)
    await this.requireNoPendingChanges(deploymentId)
    const labels = this.labels(sourceCommit, sourceLabel)

    return this.gitService.withLock(repo, async () => {
      const plan = await planMerge(repo, `refs/heads/${deployment.branch_name}`, sourceCommit, labels)
      let diff = ''
      if (!plan.upToDate) {
        const { tree } = await writeMergeTree(repo, plan, tentativeResult(plan))
        diff = await execGitText(['diff', plan.ours, tree, ...(bundle ? [] : ['--', SINGLE_FILE_PATH])], { cwd: repo })
      }
      return this.toPreview(deployment, plan, labels, diff, bundle, sourceCommit)
    })
  }

  private toPreview(
    deployment: DeploymentRow,
    plan: MergePlan,
    labels: { ours: string; theirs: string },
    diff: string,
    bundle: boolean,
    sourceCommit: string
  ): MergePreview {
    const summary = { ours: 0, theirs: 0, merged: 0, conflict: 0 }
    const files: MergePreviewFile[] = []
    for (const file of plan.files) {
      if (file.status === 'unchanged') continue
      summary[file.status]++
      files.push(this.describe(file, bundle ? file.path : deployment.file_relative_path))
    }
    return {
      deploymentId: deployment.id,
      sourceCommit,
      expectedHead: plan.ours,
      base: plan.base,
      upToDate: plan.upToDate,
      fastForward: plan.fastForward,
      oursLabel: labels.ours,
      theirsLabel: labels.theirs,
      summary,
      files,
      diff
    }
  }

  private describe(file: MergeFile, path: string): MergePreviewFile {
    const status = file.status as MergePreviewFile['status']
    if (status !== 'conflict') return { path, status, binary: file.binary }
    return {
      path,
      status,
      conflict: file.conflict,
      binary: file.binary,
      merged: file.conflict === 'content' ? file.result!.toString('utf-8') : undefined,
      base: text(file.base, file.binary),
      ours: text(file.ours, file.binary),
      theirs: text(file.theirs, file.binary)
    }
  }

  private toResolutions(deployment: DeploymentRow, bundle: boolean, input: MergeResolutionInput[]): Map<string, Resolution> {
    const resolutions = new Map<string, Resolution>()
    for (const item of input) {
      const path = bundle || item.path === SINGLE_FILE_PATH ? item.path : item.path === deployment.file_relative_path ? SINGLE_FILE_PATH : item.path
      if (item.content !== undefined && item.take !== undefined) {
        throw new Error(`Give either content or take for ${item.path}, not both`)
      }
      if (item.content !== undefined) resolutions.set(path, { content: Buffer.from(item.content, 'utf-8') })
      else if (item.take) {
        if (!bundle && item.take === 'delete') throw new Error('A single managed file cannot be deleted by a merge')
        resolutions.set(path, { take: item.take })
      } else throw new Error(`Say how to resolve ${item.path}: content or take`)
    }
    return resolutions
  }

  async merge(deploymentId: string, sourceCommit: string, options: MergeOptions = {}): Promise<MergeResult> {
    const deployment = this.getDeployment(deploymentId)
    const repo = join(FILES_DIR, deployment.file_id)
    const bundle = this.isBundle(deployment.file_id)
    await this.requireNoPendingChanges(deploymentId)
    const labels = this.labels(sourceCommit, options.sourceLabel)
    const message = options.message?.trim() || `Merge ${labels.theirs} (${sourceCommit.slice(0, 7)})`

    const outcome = await this.gitService.withLock(repo, async () => {
      const plan = await planMerge(repo, `refs/heads/${deployment.branch_name}`, sourceCommit, labels)
      if (options.expectedHead && plan.ours !== options.expectedHead) {
        throw new Error('The deployment has new commits since the preview. Preview the merge again.')
      }
      if (plan.upToDate) throw new Error('Nothing to merge: that commit is already part of this deployment.')

      const final = resolvePlan(plan, this.toResolutions(deployment, bundle, options.resolutions ?? []))
      if (!bundle && final.get(SINGLE_FILE_PATH) === null) {
        throw new Error('A single managed file cannot be deleted by a merge')
      }
      const result = await commitMerge(repo, deployment.branch_name, plan, final, message)

      if (bundle) {
        const tree = treeOf(deployment)
        if (result.changed.length > 0) await restoreFromCommit(tree, result.commit, result.changed)
        for (const path of result.removed) rmSync(join(tree.workTree, path), { force: true })
      } else {
        const deployedPath = join(deployment.repo_path, deployment.file_relative_path)
        const content = await this.gitService.readFileForCheckout(repo, result.commit, SINGLE_FILE_PATH)
        mkdirSync(dirname(deployedPath), { recursive: true })
        writeFileSync(deployedPath, content)
      }
      await syncCheckedOutBranch(repo, deployment.branch_name)
      return result
    })

    getDb()
      .prepare("UPDATE deployments SET last_synced_at = datetime('now'), current_commit_hash = ? WHERE id = ?")
      .run(outcome.commit, deploymentId)
    changeStatus.invalidate(deploymentId)
    log.info(`Merged ${sourceCommit.slice(0, 7)} into deployment ${deploymentId}: ${outcome.commit}`)

    const outside = (p: string): string => (bundle ? p : deployment.file_relative_path)
    return {
      hash: outcome.commit,
      message,
      date: new Date().toISOString(),
      changed: outcome.changed.map(outside),
      removed: outcome.removed.map(outside)
    }
  }
}
