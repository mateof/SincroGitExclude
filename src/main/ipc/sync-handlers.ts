import { ipcMain } from 'electron'
import { describeError } from '../utils/errors'
import type { SyncService } from '../sync/sync-service'
import type { AutoSync } from '../sync/auto-sync'
import { pushEvent } from '../events'
import { findRemote, readSyncConfig, resolveRemoteId } from '../sync/sync-config'
import { describeSyncDestination, type SyncDestinationChange } from '../sync/sync-approval'
import type { DialogText } from '../kb/approval'
import { getDb } from '../database/connection'

export interface DestinationGate {
  confirm: (text: DialogText) => Promise<void>
}

type Result = { success: true; data?: unknown } | { success: false; error: string }

function fromAssistant(event: unknown): boolean {
  return (event as { __transport?: string } | null)?.__transport === 'mcp'
}

function syncHandle(channel: string, fn: (event: unknown, ...args: never[]) => unknown | Promise<unknown>): void {
  ipcMain.handle(channel, async (event, ...args): Promise<Result> => {
    try {
      return { success: true, data: await (fn as (e: unknown, ...a: unknown[]) => unknown)(event, ...args) }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })
}

export function registerSyncHandlers(
  syncService: SyncService,
  autoSync: AutoSync,
  gate: DestinationGate,
  locale: () => string
): void {
  const approve = async (event: unknown, change: SyncDestinationChange): Promise<void> => {
    if (fromAssistant(event)) await gate.confirm(describeSyncDestination(change, locale()))
  }

  syncHandle('sync:get-config', () => syncService.getConfig())

  syncHandle(
    'sync:set-config',
    async (event, patch: { machineName?: string; autoIntervalMin?: number; defaultRemoteId?: string | null }) => {
      const input = patch ?? {}
      if (input.defaultRemoteId && input.defaultRemoteId !== readSyncConfig().defaultRemoteId) {
        const remote = findRemote(input.defaultRemoteId)
        await approve(event, { action: 'defaultRemote', remoteName: remote.name, url: remote.url })
      }
      const data = syncService.setConfig(input)
      if (input.autoIntervalMin !== undefined) autoSync.reschedule()
      return data
    }
  )

  syncHandle('sync:add-remote', async (event, input: { name?: string; url: string }) => {
    await approve(event, { action: 'addRemote', remoteName: input?.name || input?.url, url: input?.url })
    const remote = syncService.addRemote(input)
    autoSync.reschedule()
    return remote
  })

  syncHandle('sync:update-remote', async (event, remoteId: string, patch: { name?: string; url?: string }) => {
    const current = findRemote(remoteId)
    if (patch?.url !== undefined && patch.url.trim() !== current.url) {
      await approve(event, { action: 'changeUrl', remoteName: current.name, from: current.url, url: patch.url })
    }
    const remote = syncService.updateRemote(remoteId, patch ?? {})
    autoSync.reschedule()
    return remote
  })

  syncHandle('sync:remove-remote', async (_e, remoteId: string) => {
    const result = await syncService.removeRemote(remoteId)
    autoSync.reschedule()
    pushEvent('sync:incoming-changed')
    pushEvent('app:data-changed', { source: 'sync' })
    return result
  })

  syncHandle('sync:set-file-remote', async (event, fileId: string, remoteId: string | null) => {
    if (remoteId) {
      const remote = findRemote(remoteId)
      const file = getDb().prepare('SELECT name, alias, sync_remote_id FROM files WHERE id = ?').get(fileId) as
        | { name: string; alias: string; sync_remote_id: string | null }
        | undefined
      if (file && file.sync_remote_id !== remoteId) {
        await approve(event, { action: 'assignFile', fileName: file.alias || file.name, remoteName: remote.name, url: remote.url })
      }
    }
    const result = await syncService.setFileRemote(fileId, remoteId)
    pushEvent('sync:incoming-changed')
    pushEvent('app:data-changed', { source: 'sync' })
    return result
  })

  syncHandle('sync:test', (_e, url: string) => syncService.testConnection(url))

  syncHandle('sync:push', (_e, remoteId?: string) =>
    syncService.push(resolveRemoteId(remoteId, readSyncConfig().remotes))
  )

  syncHandle('sync:pull', async (_e, remoteId?: string) => {
    const data = await syncService.pull(resolveRemoteId(remoteId, readSyncConfig().remotes))
    if (data.incoming.length > 0) pushEvent('sync:incoming-changed')
    return data
  })

  syncHandle('sync:auto-status', () => autoSync.getStatus())

  syncHandle('sync:incoming', (_e, fileId?: string) => syncService.incoming(fileId))

  syncHandle('sync:dismiss-incoming', (_e, fileId: string, branch?: string) => {
    const dismissed = syncService.dismissIncoming(fileId, branch)
    if (dismissed) pushEvent('sync:incoming-changed')
    return { dismissed }
  })

  syncHandle('sync:remote-sources', (_e, fileId: string) => syncService.remoteSources(fileId))

  syncHandle('sync:remote-commits', (_e, fileId: string, ref: string) => syncService.remoteCommits(fileId, ref))
}
