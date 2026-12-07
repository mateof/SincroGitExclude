import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { hostname } from 'os'
import { randomBytes, randomUUID } from 'crypto'
import log from 'electron-log'
import { DEFAULT_DATA_DIR } from '../app-paths'
import { DEFAULT_AUTO_INTERVAL_MIN, normalizeInterval } from './auto-sync'

export const SYNC_CONFIG_PATH = join(DEFAULT_DATA_DIR, 'sync.json')
export const SYNC_META_REPO = join(DEFAULT_DATA_DIR, 'sync-meta.git')
export const SYNC_INCOMING_PATH = join(DEFAULT_DATA_DIR, 'sync-incoming.json')
export const FIRST_REMOTE_ID = 'sge'

const REMOTE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/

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

let cached: SyncConfig | null = null

export function metaRepoFor(remoteId: string, dataDir = DEFAULT_DATA_DIR): string {
  return remoteId === FIRST_REMOTE_ID ? join(dataDir, 'sync-meta.git') : join(dataDir, `sync-meta-${remoteId}.git`)
}

export function remoteNameFromUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '').replace(/\.git$/, '')
  const last = trimmed.split(/[/:]/).filter(Boolean).pop()
  return last || 'Remote'
}

export function newRemoteId(existing: string[]): string {
  if (!existing.includes(FIRST_REMOTE_ID)) return FIRST_REMOTE_ID
  let id: string
  do id = `r${randomBytes(4).toString('hex')}`
  while (existing.includes(id))
  return id
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function parseRemote(value: unknown): SyncRemote | null {
  if (!value || typeof value !== 'object') return null
  const r = value as Record<string, unknown>
  const id = text(r.id)
  const url = text(r.url)
  if (!id || !REMOTE_ID.test(id) || url === null) return null
  return {
    id,
    name: text(r.name)?.trim() || remoteNameFromUrl(url),
    url,
    lastPushAt: text(r.lastPushAt),
    lastPullAt: text(r.lastPullAt)
  }
}

export function parseSyncConfig(raw: unknown, base: SyncConfig): SyncConfig {
  const parsed = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  let remotes: SyncRemote[]
  if (Array.isArray(parsed.remotes)) {
    const seen = new Set<string>()
    remotes = parsed.remotes
      .map(parseRemote)
      .filter((r): r is SyncRemote => r !== null && !seen.has(r.id) && !!seen.add(r.id))
  } else {
    const legacyUrl = text(parsed.remoteUrl)?.trim() ?? ''
    remotes = legacyUrl
      ? [
          {
            id: FIRST_REMOTE_ID,
            name: remoteNameFromUrl(legacyUrl),
            url: legacyUrl,
            lastPushAt: text(parsed.lastPushAt),
            lastPullAt: text(parsed.lastPullAt)
          }
        ]
      : []
  }
  const defaultRemoteId =
    parsed.defaultRemoteId === null
      ? null
      : typeof parsed.defaultRemoteId === 'string' && REMOTE_ID.test(parsed.defaultRemoteId)
        ? parsed.defaultRemoteId
        : base.defaultRemoteId
  return {
    machineId: text(parsed.machineId) || base.machineId,
    machineName: text(parsed.machineName)?.trim() ? (parsed.machineName as string) : base.machineName,
    remotes,
    defaultRemoteId,
    autoIntervalMin: normalizeInterval(parsed.autoIntervalMin) ?? base.autoIntervalMin
  }
}

function defaults(): SyncConfig {
  return {
    machineId: randomUUID(),
    machineName: hostname(),
    remotes: [],
    defaultRemoteId: FIRST_REMOTE_ID,
    autoIntervalMin: DEFAULT_AUTO_INTERVAL_MIN
  }
}

function save(config: SyncConfig): void {
  writeFileSync(SYNC_CONFIG_PATH, JSON.stringify(config, null, 2), 'utf-8')
}

export function readSyncConfig(): SyncConfig {
  if (cached) return cached
  const base = defaults()
  if (existsSync(SYNC_CONFIG_PATH)) {
    try {
      const raw = JSON.parse(readFileSync(SYNC_CONFIG_PATH, 'utf-8')) as Record<string, unknown>
      cached = parseSyncConfig(raw, base)
      if (!Array.isArray(raw.remotes)) save(cached)
      return cached
    } catch (error) {
      log.warn('Invalid sync.json, falling back to defaults:', error)
    }
  }
  cached = base
  save(cached)
  return cached
}

export function writeSyncConfig(patch: Partial<SyncConfig>): SyncConfig {
  const next = { ...readSyncConfig(), ...patch }
  cached = next
  save(next)
  return next
}

export function updateRemote(id: string, patch: Partial<Omit<SyncRemote, 'id'>>): SyncConfig {
  const config = readSyncConfig()
  if (!config.remotes.some((r) => r.id === id)) throw new Error(`Unknown sync remote: ${id}`)
  return writeSyncConfig({ remotes: config.remotes.map((r) => (r.id === id ? { ...r, ...patch } : r)) })
}

export function findRemote(id: string): SyncRemote {
  const remote = readSyncConfig().remotes.find((r) => r.id === id)
  if (!remote) throw new Error(`Unknown sync remote: ${id}`)
  return remote
}

export function resolveRemoteId(remoteId: string | undefined, remotes: Array<{ id: string }>): string {
  if (remoteId) return remoteId
  if (remotes.length === 1) return remotes[0].id
  if (remotes.length === 0) throw new Error('Add a sync remote first')
  throw new Error(`Say which remote: ${remotes.map((r) => r.id).join(', ')}`)
}

export function validateRemoteUrl(value: unknown): string | null {
  if (typeof value !== 'string') return 'Invalid remote URL'
  const url = value.trim()
  if (!url) return null
  if (/[\u0000-\u001f\u007f]/.test(url)) return 'The remote URL cannot contain control characters'
  if (url.startsWith('-')) return 'Invalid remote URL'
  return null
}
