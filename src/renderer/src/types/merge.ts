export type MergeStatus = 'ours' | 'theirs' | 'merged' | 'conflict'
export type MergeConflictKind = 'content' | 'binary' | 'deletedByUs' | 'deletedByThem'

export interface MergePreviewFile {
  path: string
  status: MergeStatus
  conflict?: MergeConflictKind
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
  summary: Record<MergeStatus, number>
  files: MergePreviewFile[]
  diff: string
}

export interface MergeResolution {
  path: string
  take?: 'ours' | 'theirs' | 'delete'
  content?: string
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

export function hasConflictMarkers(text: string): boolean {
  return /^(<{7}|>{7}) /m.test(text)
}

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
