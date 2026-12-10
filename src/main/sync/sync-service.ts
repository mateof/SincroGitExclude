import { existsSync, rmSync } from 'fs'
import { execGit, execGitText } from '../git/git-exec'
import { v4 as uuidv4 } from 'uuid'
import log from 'electron-log'
import { DEFAULT_DATA_DIR } from '../app-paths'
import { getDb } from '../database/connection'
import type { GitService, CommitLogEntry } from '../git/git-service'
import { internalRepoPath } from '../services/deployment-context'
import { changeStatus } from '../services/change-status'
import {
  cloneFile,
  fetchFile,
  fetchMeta,
  integrateFile,
  lsRemote,
  mergeMeta,
  MetaConflictError,
  pushFile,
  pushMeta,
  readLocalMeta,
  remoteBranchesOf,
  remoteFilePrefix,
  remoteTagsOf,
  REMOTE_BRANCH_PREFIX,
  REMOTE_TAG_PREFIX,
  serializeMeta,
  metaDeployments,
  type BranchReport,
  type DeploymentRow,
  type MetaFile,
  type MetaMachine
} from './sync-engine'
import {
  findRemote,
  metaRepoFor,
  newRemoteId,
  readSyncConfig,
  remoteNameFromUrl,
  SYNC_INCOMING_PATH,
  updateRemote,
  validateRemoteUrl,
  writeSyncConfig,
  type SyncConfig,
  type SyncRemote
} from './sync-config'
import { normalizeInterval } from './auto-sync'
import { detectIncoming, IncomingStore, isMergedInto, type IncomingChange, type RemoteDeploymentInfo } from './incoming'

export interface SyncIssue {
  fileId: string
  fileName: string
  detail: string
}

export interface SyncReport {
  direction: 'push' | 'pull'
  remoteId: string
  remoteName: string
  pushed: number
  upToDate: number
  created: number
  updated: number
  fastForwarded: number
  conflicts: SyncIssue[]
  errors: SyncIssue[]
  deletedRemotely: SyncIssue[]
  incoming: IncomingChange[]
  finishedAt: string
}

export interface RemoteSource {
  ref: string
  branch: string
  machineId: string
  machineName: string
  repoPath: string
  relativePath: string
  description: string | null
}

interface FileRow {
  id: string
  name: string
  alias: string
  type: string
  use_auto_icon: number
  ignore_patterns: string | null
  created_at: string
  updated_at: string
  meta_updated_at: string | null
  sync_remote_id: string | null
}

function newReport(direction: 'push' | 'pull', remote: SyncRemote): SyncReport {
  return {
    direction,
    remoteId: remote.id,
    remoteName: remote.name,
    pushed: 0,
    upToDate: 0,
    created: 0,
    updated: 0,
    fastForwarded: 0,
    conflicts: [],
    errors: [],
    deletedRemotely: [],
    incoming: [],
    finishedAt: ''
  }
}

function nowSql(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19)
}

export const SYNC_BUSY_MESSAGE = 'A sync is already running'

export class SyncService {
  private running = false
  private incomingStore = new IncomingStore(SYNC_INCOMING_PATH)

  constructor(
    private gitService: GitService,
    private onFileMetadataChanged: (fileId: string) => Promise<void> = async () => {}
  ) {}

  getConfig(): SyncConfig {
    return readSyncConfig()
  }

  setConfig(patch: { machineName?: string; autoIntervalMin?: number; defaultRemoteId?: string | null }): SyncConfig {
    const update: Partial<SyncConfig> = {}
    if (patch.autoIntervalMin !== undefined) {
      const interval = normalizeInterval(patch.autoIntervalMin)
      if (interval === null) throw new Error('The automatic sync interval must be 0 (off), 5, 15, 30, 60 or 180 minutes')
      update.autoIntervalMin = interval
    }
    if (patch.machineName !== undefined) {
      const name = patch.machineName.trim()
      if (!name) throw new Error('The machine name cannot be empty')
      update.machineName = name
    }
    if (patch.defaultRemoteId !== undefined) {
      if (patch.defaultRemoteId !== null) findRemote(patch.defaultRemoteId)
      update.defaultRemoteId = patch.defaultRemoteId
    }
    return writeSyncConfig(update)
  }

  addRemote(input: { name?: string; url: string }): SyncRemote {
    const url = this.checkUrl(input.url)
    const config = readSyncConfig()
    if (config.remotes.some((r) => r.url === url)) throw new Error('That remote is already configured')
    const remote: SyncRemote = {
      id: newRemoteId(config.remotes.map((r) => r.id)),
      name: input.name?.trim() || remoteNameFromUrl(url),
      url,
      lastPushAt: null,
      lastPullAt: null
    }
    writeSyncConfig({
      remotes: [...config.remotes, remote],
      defaultRemoteId: config.remotes.length === 0 && config.defaultRemoteId === null ? remote.id : config.defaultRemoteId
    })
    log.info(`Added sync remote ${remote.id} (${remote.name})`)
    return remote
  }

  updateRemote(id: string, patch: { name?: string; url?: string }): SyncRemote {
    const current = findRemote(id)
    const next: Partial<SyncRemote> = {}
    if (patch.name !== undefined) {
      const name = patch.name.trim()
      if (!name) throw new Error('The remote name cannot be empty')
      next.name = name
    }
    if (patch.url !== undefined) {
      const url = this.checkUrl(patch.url)
      if (readSyncConfig().remotes.some((r) => r.id !== id && r.url === url)) {
        throw new Error('That remote is already configured')
      }
      next.url = url
    }
    updateRemote(id, next)
    return { ...current, ...next }
  }

  async removeRemote(id: string): Promise<{ removed: string; unassignedFiles: number }> {
    return this.exclusive(async () => {
      findRemote(id)
      const files = this.filesOf(id)
      getDb().prepare('UPDATE files SET sync_remote_id = NULL WHERE sync_remote_id = ?').run(id)
      for (const file of files) await this.forgetRemoteState(file.id)
      const config = readSyncConfig()
      writeSyncConfig({
        remotes: config.remotes.filter((r) => r.id !== id),
        defaultRemoteId: config.defaultRemoteId === id ? null : config.defaultRemoteId
      })
      rmSync(metaRepoFor(id), { recursive: true, force: true })
      log.info(`Removed sync remote ${id}; ${files.length} file(s) are no longer synced`)
      return { removed: id, unassignedFiles: files.length }
    })
  }

  async setFileRemote(fileId: string, remoteId: string | null): Promise<{ fileId: string; remoteId: string | null }> {
    return this.exclusive(async () => {
      const row = getDb().prepare('SELECT sync_remote_id FROM files WHERE id = ?').get(fileId) as
        | { sync_remote_id: string | null }
        | undefined
      if (!row) throw new Error('File not found')
      if (remoteId !== null) findRemote(remoteId)
      if (row.sync_remote_id === remoteId) return { fileId, remoteId }
      getDb().prepare('UPDATE files SET sync_remote_id = ? WHERE id = ?').run(remoteId, fileId)
      await this.forgetRemoteState(fileId)
      log.info(`File ${fileId} now syncs with ${remoteId ?? 'no remote'}`)
      return { fileId, remoteId }
    })
  }

  async testConnection(url: string): Promise<{ refs: number; files: number }> {
    const target = this.checkUrl(url)
    const refs = await lsRemote(target, DEFAULT_DATA_DIR)
    const files = new Set(
      [...refs.keys()]
        .filter((ref) => ref.startsWith('refs/heads/sge/files/'))
        .map((ref) => ref.split('/')[4])
    )
    return { refs: refs.size, files: files.size }
  }

  async push(remoteId: string): Promise<SyncReport> {
    return this.exclusive(async () => {
      const remote = this.requireRemote(remoteId)
      const url = remote.url
      const metaRepo = metaRepoFor(remote.id)
      const report = newReport('push', remote)
      let remoteRefs = await lsRemote(url, DEFAULT_DATA_DIR)
      const files = this.filesOf(remote.id)

      for (const file of files) {
        const repo = internalRepoPath(file.id)
        if (!existsSync(repo)) continue
        try {
          const result = await this.gitService.withLock(repo, () =>
            pushFile(repo, url, file.id, remoteRefs)
          )
          if (result.status === 'up-to-date') report.upToDate++
          else report.pushed++
          for (const rejected of result.rejected) {
            report.conflicts.push({
              fileId: file.id,
              fileName: file.alias || file.name,
              detail: `${rejected.ref.replace('refs/heads/', '').replace('refs/tags/', 'tag ')}: ${rejected.reason}`
            })
          }
        } catch (error) {
          report.errors.push({ fileId: file.id, fileName: file.alias || file.name, detail: (error as Error).message })
        }
      }

      const config = readSyncConfig()
      for (let attempt = 0; attempt < 3; attempt++) {
        const { meta, parent } = await fetchMeta(metaRepo, url, remoteRefs)
        const merged = mergeMeta(meta, {
          files: this.localMetaFiles(files),
          tombstones: this.localTombstones(remote.id),
          machineId: config.machineId,
          machine: this.localMachine(config.machineName, new Set(files.map((f) => f.id)))
        })
        if (meta && serializeMeta(meta) === serializeMeta(merged)) break
        try {
          await pushMeta(metaRepo, url, merged, parent, `Sync from ${config.machineName}`)
          break
        } catch (error) {
          if (!(error instanceof MetaConflictError) || attempt === 2) throw error
          remoteRefs = await lsRemote(url, DEFAULT_DATA_DIR)
        }
      }

      report.finishedAt = new Date().toISOString()
      updateRemote(remote.id, { lastPushAt: report.finishedAt })
      log.info(
        `Sync push to ${remote.name}: ${report.pushed} pushed, ${report.upToDate} up to date, ` +
          `${report.conflicts.length} conflicts, ${report.errors.length} errors`
      )
      return report
    })
  }

  async pull(remoteId: string): Promise<SyncReport> {
    return this.exclusive(async () => {
      const remote = this.requireRemote(remoteId)
      const url = remote.url
      const report = newReport('pull', remote)
      const remoteRefs = await lsRemote(url, DEFAULT_DATA_DIR)
      const { meta } = await fetchMeta(metaRepoFor(remote.id), url, remoteRefs)

      if (meta) {
        const ownMachine = readSyncConfig().machineId
        const detectedAt = new Date().toISOString()
        const tombstones = this.localTombstones()
        const local = new Map(this.listFileRows().map((f) => [f.id, f]))

        for (const remoteFile of Object.values(meta.files)) {
          if (tombstones[remoteFile.id]) continue
          const hasHistory = [...remoteRefs.keys()].some((ref) =>
            ref.startsWith(remoteFilePrefix(remoteFile.id))
          )
          const name = remoteFile.alias || remoteFile.name
          try {
            const existing = local.get(remoteFile.id)
            if (existing && existing.sync_remote_id !== remote.id) continue
            if (!existing) {
              if (!hasHistory) throw new Error('The remote has metadata but no history for this file')
              const repo = internalRepoPath(remoteFile.id)
              if (existsSync(repo)) throw new Error(`An unregistered internal folder already exists: ${repo}`)
              try {
                await cloneFile(repo, url, remoteFile.id)
                this.insertFile(remoteFile, remote.id)
              } catch (error) {
                rmSync(repo, { recursive: true, force: true })
                throw error
              }
              report.created++
              continue
            }

            if (hasHistory) {
              const repo = internalRepoPath(remoteFile.id)
              const { branchReports, found } = await this.gitService.withLock(repo, async () => {
                const before = await remoteBranchesOf(repo)
                await fetchFile(repo, url, remoteFile.id)
                const branchReports = await integrateFile(repo, this.localDeploymentBranches(remoteFile.id))
                const found = await detectIncoming({
                  repo,
                  fileId: remoteFile.id,
                  fileName: name,
                  before,
                  after: await remoteBranchesOf(repo),
                  deployments: otherMachineDeployments(meta.machines, remoteFile.id, ownMachine),
                  now: detectedAt
                })
                return { branchReports, found }
              })
              this.collectBranchReports(report, remoteFile.id, name, branchReports)
              report.incoming.push(...found)
            }

            if (remoteFile.updatedAt > (existing.meta_updated_at ?? existing.updated_at)) {
              this.updateFileFromRemote(remoteFile)
              if ((existing.ignore_patterns ?? '') !== remoteFile.ignorePatterns) {
                await this.onFileMetadataChanged(remoteFile.id)
              }
              report.updated++
            }
          } catch (error) {
            report.errors.push({ fileId: remoteFile.id, fileName: name, detail: (error as Error).message })
          }
        }

        for (const [id, file] of local) {
          if (file.sync_remote_id !== remote.id) continue
          if (!meta.files[id] && meta.tombstones[id]) {
            report.deletedRemotely.push({
              fileId: id,
              fileName: file.alias || file.name,
              detail: meta.tombstones[id]
            })
          }
        }
      }

      changeStatus.invalidateAll()
      this.incomingStore.record(report.incoming)
      report.finishedAt = new Date().toISOString()
      updateRemote(remote.id, { lastPullAt: report.finishedAt })
      log.info(
        `Sync pull from ${remote.name}: ${report.created} created, ${report.updated} updated, ` +
          `${report.fastForwarded} fast-forwarded, ${report.conflicts.length} conflicts, ${report.errors.length} errors`
      )
      return report
    })
  }

  async incoming(fileId?: string): Promise<IncomingChange[]> {
    const all = this.incomingStore.read()
    const existing = new Set(this.listFileRows().map((f) => f.id))
    const kept: IncomingChange[] = []
    for (const change of all) {
      if (!existing.has(change.fileId)) continue
      const repo = internalRepoPath(change.fileId)
      if (!existsSync(repo)) continue
      const merged = await this.gitService.withLock(repo, () =>
        isMergedInto(repo, change.head, [...this.localDeploymentBranches(change.fileId)])
      )
      if (!merged) kept.push(change)
    }
    if (kept.length !== all.length) this.incomingStore.replace(kept)
    return fileId ? kept.filter((c) => c.fileId === fileId) : kept
  }

  dismissIncoming(fileId: string, branch?: string): boolean {
    return this.incomingStore.dismiss(fileId, branch)
  }

  async remoteSources(fileId: string): Promise<RemoteSource[]> {
    const row = getDb().prepare('SELECT sync_remote_id FROM files WHERE id = ?').get(fileId) as
      | { sync_remote_id: string | null }
      | undefined
    if (!row?.sync_remote_id || !readSyncConfig().remotes.some((r) => r.id === row.sync_remote_id)) return []
    const meta = await readLocalMeta(metaRepoFor(row.sync_remote_id))
    const repo = internalRepoPath(fileId)
    if (!meta || !existsSync(repo)) return []

    const branches = await remoteBranchesOf(repo)
    const ownMachine = readSyncConfig().machineId
    const sources: RemoteSource[] = []
    for (const [machineId, machine] of Object.entries(meta.machines)) {
      if (machineId === ownMachine) continue
      for (const d of machine.deployments) {
        if (d.fileId !== fileId || !branches.has(d.branch)) continue
        sources.push({
          ref: `${REMOTE_BRANCH_PREFIX}${d.branch}`,
          branch: d.branch,
          machineId,
          machineName: machine.name,
          repoPath: d.repoPath,
          relativePath: d.relativePath,
          description: d.description
        })
      }
    }
    return sources
  }

  async remoteCommits(fileId: string, ref: string): Promise<CommitLogEntry[]> {
    if (!ref.startsWith(REMOTE_BRANCH_PREFIX)) throw new Error('Not a remote branch')
    const repo = internalRepoPath(fileId)
    const [commits, tags] = await Promise.all([
      this.gitService.getLog(repo, ref),
      remoteTagsOf(repo)
    ])
    return commits.map((c) => ({ ...c, tag: c.tag ?? tags.get(c.hash) }))
  }

  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running) throw new Error(SYNC_BUSY_MESSAGE)
    this.running = true
    try {
      return await fn()
    } finally {
      this.running = false
    }
  }

  private checkUrl(url: unknown): string {
    const error = validateRemoteUrl(url)
    if (error) throw new Error(error)
    const target = (url as string).trim()
    if (!target) throw new Error('The remote repository URL cannot be empty')
    return target
  }

  private requireRemote(remoteId: string): SyncRemote {
    const remote = findRemote(remoteId)
    this.checkUrl(remote.url)
    return remote
  }

  private filesOf(remoteId: string): FileRow[] {
    return getDb().prepare('SELECT * FROM files WHERE sync_remote_id = ?').all(remoteId) as FileRow[]
  }

  private async forgetRemoteState(fileId: string): Promise<void> {
    this.incomingStore.dismiss(fileId)
    const repo = internalRepoPath(fileId)
    if (!existsSync(repo)) return
    await this.gitService.withLock(repo, async () => {
      const refs = (
        await execGitText(['for-each-ref', '--format=%(refname)', REMOTE_BRANCH_PREFIX, REMOTE_TAG_PREFIX], {
          cwd: repo
        })
      )
        .split('\n')
        .filter(Boolean)
      if (refs.length === 0) return
      await execGit(['update-ref', '--stdin'], { cwd: repo, input: refs.map((r) => `delete ${r}`).join('\n') + '\n' })
    })
  }

  private listFileRows(): FileRow[] {
    return getDb().prepare('SELECT * FROM files').all() as FileRow[]
  }

  private tagsOf(fileId: string): Array<{ name: string; color: string }> {
    return getDb()
      .prepare(
        `SELECT t.name, t.color FROM tags t
         INNER JOIN file_tags ft ON ft.tag_id = t.id
         WHERE ft.file_id = ? ORDER BY t.name`
      )
      .all(fileId) as Array<{ name: string; color: string }>
  }

  private localMetaFiles(files: FileRow[]): MetaFile[] {
    return files.map((f) => ({
      id: f.id,
      name: f.name,
      alias: f.alias,
      type: f.type,
      useAutoIcon: f.use_auto_icon !== 0,
      ignorePatterns: f.ignore_patterns ?? '',
      tags: this.tagsOf(f.id),
      createdAt: f.created_at,
      updatedAt: f.meta_updated_at ?? f.updated_at
    }))
  }

  private localTombstones(remoteId?: string): Record<string, string> {
    const rows = (
      remoteId === undefined
        ? getDb().prepare('SELECT file_id, deleted_at FROM sync_tombstones').all()
        : getDb().prepare('SELECT file_id, deleted_at FROM sync_tombstones WHERE remote_id = ?').all(remoteId)
    ) as Array<{
      file_id: string
      deleted_at: string
    }>
    return Object.fromEntries(rows.map((r) => [r.file_id, r.deleted_at]))
  }

  private localMachine(name: string, fileIds: Set<string>): MetaMachine {
    const rows = getDb()
      .prepare(
        'SELECT id, file_id, branch_name, repo_path, file_relative_path, description, is_active FROM deployments'
      )
      .all() as DeploymentRow[]
    return { name, updatedAt: nowSql(), deployments: metaDeployments(rows, fileIds) }
  }

  private localDeploymentBranches(fileId: string): Set<string> {
    const rows = getDb()
      .prepare('SELECT branch_name FROM deployments WHERE file_id = ?')
      .all(fileId) as Array<{ branch_name: string }>
    return new Set(rows.map((r) => r.branch_name))
  }

  private collectBranchReports(
    report: SyncReport,
    fileId: string,
    fileName: string,
    branchReports: BranchReport[]
  ): void {
    for (const b of branchReports) {
      if (b.state === 'fast-forwarded') report.fastForwarded++
      else if (b.state === 'diverged') {
        report.conflicts.push({ fileId, fileName, detail: `${b.branch}: diverged from the remote` })
      } else if (b.state === 'behind') {
        report.conflicts.push({
          fileId,
          fileName,
          detail: `${b.branch}: the remote is ahead of this deployment`
        })
      }
    }
  }

  private setTagsByName(fileId: string, tags: Array<{ name: string; color: string }>): void {
    const db = getDb()
    db.prepare('DELETE FROM file_tags WHERE file_id = ?').run(fileId)
    const find = db.prepare('SELECT id FROM tags WHERE name = ?')
    const create = db.prepare('INSERT INTO tags (id, name, color) VALUES (?, ?, ?)')
    const link = db.prepare('INSERT OR IGNORE INTO file_tags (file_id, tag_id) VALUES (?, ?)')
    for (const tag of tags) {
      let row = find.get(tag.name) as { id: string } | undefined
      if (!row) {
        row = { id: uuidv4() }
        create.run(row.id, tag.name, tag.color)
      }
      link.run(fileId, row.id)
    }
  }

  private insertFile(file: MetaFile, remoteId: string): void {
    const db = getDb()
    db.transaction(() => {
      db.prepare(
        `INSERT INTO files (id, name, alias, type, use_auto_icon, ignore_patterns, created_at, updated_at, meta_updated_at, sync_remote_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?)`
      ).run(
        file.id,
        file.name,
        file.alias,
        file.type,
        file.useAutoIcon ? 1 : 0,
        file.ignorePatterns,
        file.createdAt,
        file.updatedAt,
        remoteId
      )
      this.setTagsByName(file.id, file.tags)
    })()
  }

  private updateFileFromRemote(file: MetaFile): void {
    const db = getDb()
    db.transaction(() => {
      db.prepare(
        `UPDATE files SET name = ?, alias = ?, use_auto_icon = ?, ignore_patterns = ?, meta_updated_at = ?
         WHERE id = ?`
      ).run(file.name, file.alias, file.useAutoIcon ? 1 : 0, file.ignorePatterns, file.updatedAt, file.id)
      this.setTagsByName(file.id, file.tags)
    })()
  }
}

function otherMachineDeployments(
  machines: Record<string, MetaMachine>,
  fileId: string,
  ownMachine: string
): Map<string, RemoteDeploymentInfo> {
  const result = new Map<string, RemoteDeploymentInfo>()
  for (const [machineId, machine] of Object.entries(machines)) {
    if (machineId === ownMachine) continue
    for (const d of machine.deployments) {
      if (d.fileId !== fileId) continue
      result.set(d.branch, {
        branch: d.branch,
        machineId,
        machineName: machine.name,
        repoPath: d.repoPath,
        relativePath: d.relativePath
      })
    }
  }
  return result
}
