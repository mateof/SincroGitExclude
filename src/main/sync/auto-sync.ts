import log from 'electron-log'
import type { IncomingChange } from './incoming'

export const AUTO_SYNC_INTERVALS = [0, 5, 15, 30, 60, 180]
export const DEFAULT_AUTO_INTERVAL_MIN = 15
const MAX_BACKOFF_FACTOR = 8
const MAX_DELAY_MS = 4 * 60 * 60_000
const STARTUP_DELAY_MS = 30_000
const RESUME_DELAY_MS = 15_000
const BUSY_RETRY_MS = 60_000

export interface AutoSyncStatus {
  enabled: boolean
  intervalMin: number
  running: boolean
  lastRunAt: string | null
  lastSuccessAt: string | null
  lastError: string | null
  failures: number
  lastIssues: number
  nextRunAt: string | null
}

export interface AutoSyncDeps {
  config: () => { remoteUrl: string; autoIntervalMin: number }
  pull: () => Promise<{ created: number; updated: number; fastForwarded: number; incoming: IncomingChange[]; conflicts: unknown[]; errors: unknown[] }>
  push: () => Promise<{ pushed: number; conflicts: unknown[]; errors: unknown[] }>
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

export class AutoSync {
  private timer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private status: AutoSyncStatus = {
    enabled: false,
    intervalMin: DEFAULT_AUTO_INTERVAL_MIN,
    running: false,
    lastRunAt: null,
    lastSuccessAt: null,
    lastError: null,
    failures: 0,
    lastIssues: 0,
    nextRunAt: null
  }

  constructor(private deps: AutoSyncDeps) {}

  getStatus(): AutoSyncStatus {
    return { ...this.status }
  }

  start(): void {
    this.reschedule(STARTUP_DELAY_MS)
  }

  onResume(): void {
    this.reschedule(RESUME_DELAY_MS)
  }

  reschedule(delayMs?: number): void {
    if (this.disposed) return
    this.clear()
    const { remoteUrl, autoIntervalMin } = this.deps.config()
    const enabled = !!remoteUrl.trim() && autoIntervalMin > 0
    this.status.enabled = enabled
    this.status.intervalMin = autoIntervalMin
    if (!enabled) {
      this.status.nextRunAt = null
      this.emit()
      return
    }
    const ms = delayMs ?? nextDelayMs(autoIntervalMin, this.status.failures)
    this.status.nextRunAt = new Date(this.now().getTime() + ms).toISOString()
    const fire = (): void => void this.run()
    this.timer = this.deps.setTimer ? this.deps.setTimer(fire, ms) : setTimeout(fire, ms)
    this.emit()
  }

  async run(): Promise<void> {
    if (this.disposed || this.status.running) return
    this.clear()
    const { remoteUrl, autoIntervalMin } = this.deps.config()
    if (!remoteUrl.trim() || autoIntervalMin <= 0) {
      this.reschedule()
      return
    }

    this.status.running = true
    this.status.nextRunAt = null
    this.status.lastRunAt = this.now().toISOString()
    this.emit()

    let retryMs: number | undefined
    try {
      const pulled = await this.deps.pull()
      const pushed = await this.deps.push()
      this.status.failures = 0
      this.status.lastError = null
      this.status.lastSuccessAt = this.now().toISOString()
      this.status.lastIssues =
        pulled.conflicts.length + pulled.errors.length + pushed.conflicts.length + pushed.errors.length
      if (pulled.incoming.length > 0) this.deps.onIncoming(pulled.incoming)
      if (pulled.created + pulled.updated + pulled.fastForwarded + pulled.incoming.length > 0) {
        this.deps.onDataChanged()
      }
    } catch (error) {
      if (this.deps.isBusyError(error)) {
        retryMs = BUSY_RETRY_MS
      } else {
        this.status.failures++
        this.status.lastError = this.deps.describe(error)
        log.warn(`Automatic sync failed (${this.status.failures} in a row): ${this.status.lastError}`)
      }
    } finally {
      this.status.running = false
      this.reschedule(retryMs)
    }
  }

  dispose(): void {
    this.disposed = true
    this.clear()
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
