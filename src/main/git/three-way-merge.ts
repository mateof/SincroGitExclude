import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { randomUUID } from 'crypto'
import { execGit, execGitText } from './git-exec'
import { COMMITTER_ENV } from './deployed-tree'

export type MergeFileStatus = 'unchanged' | 'ours' | 'theirs' | 'merged' | 'conflict'
export type ConflictKind = 'content' | 'binary' | 'deletedByUs' | 'deletedByThem'

export interface MergeEntry {
  mode: string
  blob: string
}

export interface MergeFile {
  path: string
  status: MergeFileStatus
  conflict?: ConflictKind
  binary: boolean
  result: Buffer | null
  base: Buffer | null
  ours: Buffer | null
  theirs: Buffer | null
  mode: string
}

export interface MergePlan {
  base: string | null
  ours: string
  theirs: string
  upToDate: boolean
  fastForward: boolean
  files: MergeFile[]
}

export interface MergeLabels {
  ours: string
  theirs: string
}

export type Resolution = { content: Buffer } | { take: 'ours' | 'theirs' | 'delete' }

const EMPTY_BLOB_MODE = '100644'
const CONFLICT_MARKER = /^(<{7}|>{7}) /m

export function hasConflictMarkers(text: string): boolean {
  return CONFLICT_MARKER.test(text)
}

export function isBinary(content: Buffer | null): boolean {
  if (!content) return false
  return content.subarray(0, 8000).includes(0)
}

async function revParse(repo: string, rev: string): Promise<string> {
  return (await execGitText(['rev-parse', '--verify', `${rev}^{commit}`], { cwd: repo })).trim()
}

async function mergeBase(repo: string, ours: string, theirs: string): Promise<string | null> {
  const result = await execGit(['merge-base', ours, theirs], { cwd: repo, okCodes: [0, 1] })
  const hash = result.stdout.toString('utf-8').trim()
  return result.code === 0 && hash ? hash : null
}

async function isAncestor(repo: string, ancestor: string, descendant: string): Promise<boolean> {
  const result = await execGit(['merge-base', '--is-ancestor', ancestor, descendant], { cwd: repo, okCodes: [0, 1] })
  return result.code === 0
}

export async function listTree(repo: string, rev: string | null): Promise<Map<string, MergeEntry>> {
  const entries = new Map<string, MergeEntry>()
  if (!rev) return entries
  const raw = await execGit(['ls-tree', '-r', '-z', rev], { cwd: repo })
  for (const item of raw.stdout.toString('utf-8').split('\0')) {
    if (!item) continue
    const tab = item.indexOf('\t')
    const [mode, type, blob] = item.slice(0, tab).split(' ')
    if (type !== 'blob') continue
    entries.set(item.slice(tab + 1), { mode, blob })
  }
  return entries
}

async function readBlobs(repo: string, blobs: string[]): Promise<Map<string, Buffer>> {
  const unique = [...new Set(blobs)]
  const result = new Map<string, Buffer>()
  if (unique.length === 0) return result
  const { stdout } = await execGit(['cat-file', '--batch'], { cwd: repo, input: unique.join('\n') + '\n' })
  let offset = 0
  for (const blob of unique) {
    const newline = stdout.indexOf(0x0a, offset)
    if (newline === -1) break
    const header = stdout.subarray(offset, newline).toString('utf-8')
    offset = newline + 1
    if (header.endsWith(' missing')) continue
    const size = parseInt(header.split(' ')[2], 10)
    result.set(blob, Buffer.from(stdout.subarray(offset, offset + size)))
    offset += size + 1
  }
  return result
}

export async function mergeText(
  repo: string,
  ours: Buffer,
  base: Buffer,
  theirs: Buffer,
  labels: MergeLabels
): Promise<{ content: Buffer; conflicts: number }> {
  const dir = mkdtempSync(join(tmpdir(), 'sge-merge-'))
  try {
    const paths = { ours: join(dir, 'ours'), base: join(dir, 'base'), theirs: join(dir, 'theirs') }
    writeFileSync(paths.ours, ours)
    writeFileSync(paths.base, base)
    writeFileSync(paths.theirs, theirs)
    const okCodes = Array.from({ length: 128 }, (_, i) => i)
    const result = await execGit(
      ['merge-file', '-p', '-L', labels.ours, '-L', 'base', '-L', labels.theirs, paths.ours, paths.base, paths.theirs],
      { cwd: repo, okCodes }
    )
    return { content: result.stdout, conflicts: result.code }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function planMerge(repo: string, oursRev: string, theirsRev: string, labels: MergeLabels): Promise<MergePlan> {
  const ours = await revParse(repo, oursRev)
  const theirs = await revParse(repo, theirsRev)
  const base = await mergeBase(repo, ours, theirs)
  const upToDate = ours === theirs || (await isAncestor(repo, theirs, ours))
  const fastForward = !upToDate && (await isAncestor(repo, ours, theirs))

  const [baseTree, oursTree, theirsTree] = await Promise.all([
    listTree(repo, base),
    listTree(repo, ours),
    listTree(repo, theirs)
  ])
  const paths = [...new Set([...baseTree.keys(), ...oursTree.keys(), ...theirsTree.keys()])].sort()
  const blobs = await readBlobs(
    repo,
    [...baseTree.values(), ...oursTree.values(), ...theirsTree.values()].map((e) => e.blob)
  )
  const content = (entry: MergeEntry | undefined): Buffer | null => (entry ? (blobs.get(entry.blob) ?? null) : null)

  const files: MergeFile[] = []
  for (const path of paths) {
    const b = baseTree.get(path)
    const o = oursTree.get(path)
    const t = theirsTree.get(path)
    const file: MergeFile = {
      path,
      status: 'unchanged',
      binary: false,
      result: content(o),
      base: content(b),
      ours: content(o),
      theirs: content(t),
      mode: o?.mode ?? t?.mode ?? b?.mode ?? EMPTY_BLOB_MODE
    }
    file.binary = isBinary(file.base) || isBinary(file.ours) || isBinary(file.theirs)

    if (o?.blob === t?.blob) {
      file.status = 'unchanged'
    } else if (b?.blob === o?.blob) {
      file.status = 'theirs'
      file.result = file.theirs
      file.mode = t?.mode ?? file.mode
    } else if (b?.blob === t?.blob) {
      file.status = 'ours'
    } else if (!o || !t) {
      file.status = 'conflict'
      file.conflict = o ? 'deletedByThem' : 'deletedByUs'
    } else if (file.binary) {
      file.status = 'conflict'
      file.conflict = 'binary'
    } else {
      const merged = await mergeText(repo, file.ours!, file.base ?? Buffer.alloc(0), file.theirs!, labels)
      file.result = merged.content
      if (merged.conflicts > 0) {
        file.status = 'conflict'
        file.conflict = 'content'
      } else {
        file.status = 'merged'
      }
    }
    files.push(file)
  }

  return { base, ours, theirs, upToDate, fastForward, files }
}

export function resolvePlan(plan: MergePlan, resolutions: Map<string, Resolution>): Map<string, Buffer | null> {
  const final = new Map<string, Buffer | null>()
  const missing: string[] = []
  const withMarkers: string[] = []

  for (const file of plan.files) {
    const resolution = resolutions.get(file.path)
    let result: Buffer | null
    if (resolution && 'content' in resolution) {
      result = resolution.content
      if (!isBinary(result) && hasConflictMarkers(result.toString('utf-8'))) withMarkers.push(file.path)
    } else if (resolution) {
      result = resolution.take === 'ours' ? file.ours : resolution.take === 'theirs' ? file.theirs : null
    } else if (file.status === 'conflict') {
      missing.push(file.path)
      continue
    } else {
      result = file.result
    }
    final.set(file.path, result)
  }

  const unknown = [...resolutions.keys()].filter((p) => !plan.files.some((f) => f.path === p))
  if (unknown.length > 0) throw new Error(`These files are not part of the merge: ${unknown.join(', ')}`)
  if (missing.length > 0) throw new Error(`Resolve the conflicts first: ${missing.join(', ')}`)
  if (withMarkers.length > 0) {
    throw new Error(`These files still have conflict markers (<<<<<<< or >>>>>>>): ${withMarkers.join(', ')}`)
  }
  return final
}

export function tentativeResult(plan: MergePlan): Map<string, Buffer | null> {
  return new Map(
    plan.files.map((f) => [f.path, f.status === 'conflict' && f.conflict !== 'content' ? f.ours : f.result])
  )
}

export async function writeMergeTree(
  repo: string,
  plan: MergePlan,
  final: Map<string, Buffer | null>
): Promise<{ tree: string; changed: string[]; removed: string[] }> {
  const index = join(repo, '.git', `sge-merge-${randomUUID()}`)
  const env = { GIT_INDEX_FILE: index }
  const oursTree = await listTree(repo, plan.ours)
  const modes = new Map(plan.files.map((f) => [f.path, f.mode]))
  const changed: string[] = []
  const removed: string[] = []
  const lines: string[] = []

  try {
    await execGit(['read-tree', plan.ours], { cwd: repo, env })
    for (const [path, content] of final) {
      const current = oursTree.get(path)
      if (content === null) {
        if (current) {
          removed.push(path)
          lines.push(`0 ${'0'.repeat(40)}\t${path}`)
        }
        continue
      }
      const blob = (await execGitText(['hash-object', '-w', '--stdin'], { cwd: repo, input: content })).trim()
      if (current?.blob === blob) continue
      changed.push(path)
      lines.push(`${modes.get(path) ?? EMPTY_BLOB_MODE} ${blob}\t${path}`)
    }
    if (lines.length > 0) {
      await execGit(['update-index', '--index-info'], { cwd: repo, env, input: lines.join('\n') + '\n' })
    }
    const tree = (await execGitText(['write-tree'], { cwd: repo, env })).trim()
    return { tree, changed, removed }
  } finally {
    rmSync(index, { force: true })
    rmSync(`${index}.lock`, { force: true })
  }
}

export async function commitMerge(
  repo: string,
  branch: string,
  plan: MergePlan,
  final: Map<string, Buffer | null>,
  message: string
): Promise<{ commit: string; changed: string[]; removed: string[] }> {
  const { tree, changed, removed } = await writeMergeTree(repo, plan, final)
  const commit = (
    await execGitText(['commit-tree', tree, '-p', plan.ours, '-p', plan.theirs, '-F', '-'], {
      cwd: repo,
      env: COMMITTER_ENV,
      input: message
    })
  ).trim()
  await execGitText(['update-ref', `refs/heads/${branch}`, commit, plan.ours], { cwd: repo })
  return { commit, changed, removed }
}
