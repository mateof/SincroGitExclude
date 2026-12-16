export interface SyncRemote {
  id: string
  name: string
  url: string
  lastPushAt: string | null
  lastPullAt: string | null
}

export interface SyncConfig {
  machineId: string
  machineName: string
  remotes: SyncRemote[]
  defaultRemoteId: string | null
  autoIntervalMin: number
}

export interface RemoteAutoStatus {
  lastRunAt: string | null
  lastSuccessAt: string | null
  lastError: string | null
  failures: number
  lastIssues: number
  retryAfter: string | null
}

export interface AutoSyncStatus {
  enabled: boolean
  intervalMin: number
  running: boolean
  lastRunAt: string | null
  nextRunAt: string | null
  remotes: Record<string, RemoteAutoStatus>
}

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
  incoming?: unknown[]
  finishedAt: string
}
