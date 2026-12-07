import { ipcMain } from 'electron'
import { describeError } from '../utils/errors'
import type { SyncService } from '../sync/sync-service'
import type { AutoSync } from '../sync/auto-sync'
import { pushEvent } from '../events'

export function registerSyncHandlers(syncService: SyncService, autoSync: AutoSync): void {
  ipcMain.handle('sync:auto-status', async () => ({ success: true, data: autoSync.getStatus() }))

  ipcMain.handle('sync:incoming', async (_, fileId?: string) => {
    try {
      return { success: true, data: await syncService.incoming(fileId) }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  ipcMain.handle('sync:dismiss-incoming', async (_, fileId: string, branch?: string) => {
    try {
      const dismissed = syncService.dismissIncoming(fileId, branch)
      if (dismissed) pushEvent('sync:incoming-changed')
      return { success: true, data: { dismissed } }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  ipcMain.handle('sync:get-config', async () => {
    try {
      return { success: true, data: syncService.getConfig() }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  ipcMain.handle(
    'sync:set-config',
    async (_, patch: { remoteUrl?: string; machineName?: string; autoIntervalMin?: number }) => {
      try {
        const data = syncService.setConfig(patch ?? {})
        if (patch?.remoteUrl !== undefined || patch?.autoIntervalMin !== undefined) autoSync.reschedule()
        return { success: true, data }
      } catch (error) {
        return { success: false, error: describeError(error) }
      }
    }
  )

  ipcMain.handle('sync:test', async (_, url?: string) => {
    try {
      return { success: true, data: await syncService.testConnection(url) }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  ipcMain.handle('sync:push', async () => {
    try {
      return { success: true, data: await syncService.push() }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  ipcMain.handle('sync:pull', async () => {
    try {
      const data = await syncService.pull()
      if (data.incoming.length > 0) pushEvent('sync:incoming-changed')
      return { success: true, data }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  ipcMain.handle('sync:remote-sources', async (_, fileId: string) => {
    try {
      return { success: true, data: await syncService.remoteSources(fileId) }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  ipcMain.handle('sync:remote-commits', async (_, fileId: string, ref: string) => {
    try {
      return { success: true, data: await syncService.remoteCommits(fileId, ref) }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })
}
