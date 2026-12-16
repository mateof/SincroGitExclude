import { existsSync, readFileSync, writeFileSync } from 'fs'
import log from 'electron-log'
import { execGit } from '../git/git-exec'
import { REMOTE_BRANCH_PREFIX } from './sync-engine'

export interface IncomingChange {
  fileId: string
  fileName: string
  branch: string
  ref: string
  machineId: string
  machineName: string
  repoPath: string
  relativePath: string
  commits: number
  head: string
  since: string
  updatedAt: string
}

export interface RemoteDeploymentInfo {
  branch: string
  machineId: string
  machineName: string
  repoPath: string
  relativePath: string
}

export function incomingNotificationText(changes: IncomingChange[], locale: string): string {
  const es = locale.toLowerCase().startsWith('es')
  if (changes.length === 1) {
    const [c] = changes
    return es
      ? `${c.commits === 1 ? '1 commit nuevo' : `${c.commits} commits nuevos`} de ${c.machineName} para ${c.fileName}`
      : `${c.commits === 1 ? '1 new commit' : `${c.commits} new commits`} from ${c.machineName} for ${c.fileName}`
  }
  const files = new Set(changes.map((c) => c.fileId)).size
  return es
    ? `Hay cambios nuevos de otras máquinas en ${files === 1 ? '1 fichero' : `${files} ficheros`}`
    : `New changes from other machines in ${files === 1 ? '1 file' : `${files} files`}`
}

export function incomingKey(fileId: string, branch: string): string {
  return `${fileId}|${branch}`
}

export async function countNewCommits(
  repo: string,
  head: string,
  previous: string | null
): Promise<number> {
  const args = ['rev-list', '--count', head, '--not', '--branches']
  if (previous) args.push(previous)
  const result = await execGit(args, { cwd: repo, okCodes: [0, 128] })
  return result.code === 0 ? parseInt(result.stdout.toString('utf-8').trim(), 10) || 0 : 0
}

export async function isMergedInto(repo: string, head: string, branches: string[]): Promise<boolean> {
  for (const branch of branches) {
    const result = await execGit(['merge-base', '--is-ancestor', head, `refs/heads/${branch}`], {
      cwd: repo,
      okCodes: [0, 1, 128]
    })
    if (result.code === 0) return true
  }
  return false
}

export async function detectIncoming(input: {
  repo: string
  fileId: string
  fileName: string
  before: Map<string, string>
  after: Map<string, string>
  deployments: Map<string, RemoteDeploymentInfo>
  now: string
}): Promise<IncomingChange[]> {
  const found: IncomingChange[] = []
  for (const [branch, head] of input.after) {
    const previous = input.before.get(branch) ?? null
    if (previous === head) continue
    const info = input.deployments.get(branch)
    if (!info) continue
    const commits = await countNewCommits(input.repo, head, previous)
    if (commits === 0) continue
    found.push({
      fileId: input.fileId,
      fileName: input.fileName,
      branch,
      ref: `${REMOTE_BRANCH_PREFIX}${branch}`,
      machineId: info.machineId,
      machineName: info.machineName,
      repoPath: info.repoPath,
      relativePath: info.relativePath,
      commits,
      head,
      since: input.now,
      updatedAt: input.now
    })
  }
  return found
}

export class IncomingStore {
  constructor(private path: string) {}

  read(): IncomingChange[] {
    if (!existsSync(this.path)) return []
    try {
      const parsed = JSON.parse(readFileSync(this.path, 'utf-8')) as { changes?: IncomingChange[] }
      return Array.isArray(parsed.changes) ? parsed.changes : []
    } catch (error) {
      log.warn('Invalid sync-incoming.json, starting empty:', error)
      return []
    }
  }

  private write(changes: IncomingChange[]): void {
    writeFileSync(this.path, JSON.stringify({ changes }, null, 2), 'utf-8')
  }

  record(found: IncomingChange[]): IncomingChange[] {
    if (found.length === 0) return this.read()
    const byKey = new Map(this.read().map((c) => [incomingKey(c.fileId, c.branch), c]))
    for (const change of found) {
      const key = incomingKey(change.fileId, change.branch)
      const existing = byKey.get(key)
      byKey.set(
        key,
        existing
          ? { ...change, commits: existing.commits + change.commits, since: existing.since }
          : change
      )
    }
    const next = [...byKey.values()]
    this.write(next)
    return next
  }

  dismiss(fileId: string, branch?: string): boolean {
    const current = this.read()
    const next = current.filter((c) => c.fileId !== fileId || (branch !== undefined && c.branch !== branch))
    if (next.length === current.length) return false
    this.write(next)
    return true
  }

  replace(changes: IncomingChange[]): void {
    this.write(changes)
  }
}
