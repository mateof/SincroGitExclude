import log from 'electron-log'
import type { IncomingChange } from './incoming'

export const AUTO_SYNC_INTERVALS = [0, 5, 15, 30, 60, 180]
export const DEFAULT_AUTO_INTERVAL_MIN = 15
const MAX_BACKOFF_FACTOR = 8
const MAX_DELAY_MS = 4 * 60 * 60_000
const STARTUP_DELAY_MS = 30_000
const RESUME_DELAY_MS = 15_000
const BUSY_RETRY_MS = 60_000
const TICK_TOLERANCE_MS = 5_000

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

interface PullOutcome {
  created: number
  updated: number
  fastForwarded: number
  incoming: IncomingChange[]
  conflicts: unknown[]
  errors: unknown[]
}

interface PushOutcome {
  pushed: number
  conflicts: unknown[]
  errors: unknown[]
}

export interface AutoSyncDeps {
  config: () => { remotes: Array<{ id: string; url: string }>; autoIntervalMin: number }
  pull: (remoteId: string) => Promise<PullOutcome>
  push: (remoteId: string) => Promise<PushOutcome>
  isBusyError: (error: unknown) => boolean
  describe: (error: unknown) => string
  onStatus: (status: AutoSyncStatus) => void
  onIncoming: (changes: IncomingChange[]) => void
  onDataChanged: () => void
  now?: () => Date
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void
}

export function nextDelayMs(intervalMin: number, failures: number): number {
  const factor = Math.min(2 ** Math.max(0, failures), MAX_BACKOFF_FACTOR)
  return Math.min(intervalMin * 60_000 * factor, Math.max(MAX_DELAY_MS, intervalMin * 60_000))
}

export function normalizeInterval(value: unknown): number | null {
  return typeof value === 'number' && AUTO_SYNC_INTERVALS.includes(value) ? value : null
}

function emptyRemoteStatus(): RemoteAutoStatus {
  return { lastRunAt: null, lastSuccessAt: null, lastError: null, failures: 0, lastIssues: 0, retryAfter: null }
}

export class AutoSync {
  private timer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private status: AutoSyncStatus = {
    enabled: false,
    intervalMin: DEFAULT_AUTO_INTERVAL_MIN,
    running: false,
    lastRunAt: null,
    nextRunAt: null,
    remotes: {}
  }

  constructor(private deps: AutoSyncDeps) {}

  getStatus(): AutoSyncStatus {
    return {
      ...this.status,
      remotes: Object.fromEntries(Object.entries(this.status.remotes).map(([id, s]) => [id, { ...s }]))
    }
  }

  start(): void {
    this.reschedule(STARTUP_DELAY_MS)
  }

  onResume(): void {
    for (const remote of Object.values(this.status.remotes)) remote.retryAfter = null
    this.reschedule(RESUME_DELAY_MS)
  }

  reschedule(delayMs?: number): void {
    if (this.disposed) return
    this.clear()
    const { autoIntervalMin } = this.deps.config()
    const remotes = this.activeRemotes()
    this.prune(remotes.map((r) => r.id))
    const enabled = remotes.length > 0 && autoIntervalMin > 0
    this.status.enabled = enabled
    this.status.intervalMin = autoIntervalMin
    if (!enabled) {
      this.status.nextRunAt = null
      this.emit()
      return
    }
    const ms = delayMs ?? autoIntervalMin * 60_000
    this.status.nextRunAt = new Date(this.now().getTime() + ms).toISOString()
    const fire = (): void => void this.run()
    this.timer = this.deps.setTimer ? this.deps.setTimer(fire, ms) : setTimeout(fire, ms)
    this.emit()
  }

  async run(): Promise<void> {
    if (this.disposed || this.status.running) return
    this.clear()
    const { autoIntervalMin } = this.deps.config()
    const remotes = this.activeRemotes()
    if (remotes.length === 0 || autoIntervalMin <= 0) {
      this.reschedule()
      return
    }

    this.status.running = true
    this.status.nextRunAt = null
    this.status.lastRunAt = this.now().toISOString()
    this.emit()

    let retryMs: number | undefined
    const incoming: IncomingChange[] = []
    let dataChanged = false
    try {
      for (const remote of remotes) {
        const state = (this.status.remotes[remote.id] ??= emptyRemoteStatus())
        if (state.retryAfter && Date.parse(state.retryAfter) > this.now().getTime() + TICK_TOLERANCE_MS) continue
        state.lastRunAt = this.now().toISOString()
        try {
          const pulled = await this.deps.pull(remote.id)
          const pushed = await this.deps.push(remote.id)
          state.failures = 0
          state.lastError = null
          state.retryAfter = null
          state.lastSuccessAt = this.now().toISOString()
          state.lastIssues =
            pulled.conflicts.length + pulled.errors.length + pushed.conflicts.length + pushed.errors.length
          incoming.push(...pulled.incoming)
          if (pulled.created + pulled.updated + pulled.fastForwarded + pulled.incoming.length > 0) dataChanged = true
        } catch (error) {
          if (this.deps.isBusyError(error)) {
            retryMs = BUSY_RETRY_MS
            break
          }
          state.failures++
          state.lastError = this.deps.describe(error)
          state.retryAfter = new Date(this.now().getTime() + nextDelayMs(autoIntervalMin, state.failures)).toISOString()
          log.warn(`Automatic sync with ${remote.id} failed (${state.failures} in a row): ${state.lastError}`)
        }
        this.emit()
      }
      if (incoming.length > 0) this.deps.onIncoming(incoming)
      if (dataChanged) this.deps.onDataChanged()
    } finally {
      this.status.running = false
      this.reschedule(retryMs)
    }
  }

  dispose(): void {
    this.disposed = true
    this.clear()
  }

  private activeRemotes(): Array<{ id: string; url: string }> {
    return this.deps.config().remotes.filter((r) => r.url.trim())
  }

  private prune(ids: string[]): void {
    for (const id of Object.keys(this.status.remotes)) {
      if (!ids.includes(id)) delete this.status.remotes[id]
    }
  }

  private clear(): void {
    if (this.timer) {
      if (this.deps.clearTimer) this.deps.clearTimer(this.timer)
      else clearTimeout(this.timer)
    }
    this.timer = null
  }

  private now(): Date {
    return (this.deps.now ?? (() => new Date()))()
  }

  private emit(): void {
    this.deps.onStatus(this.getStatus())
  }
}
