import { create } from 'zustand'
import type { AutoSyncStatus, IpcResult, SyncConfig, SyncRemote } from '@/types'

interface SyncStore {
  config: SyncConfig | null
  auto: AutoSyncStatus | null
  load: () => Promise<void>
  receiveAuto: (status: AutoSyncStatus) => void
  setConfig: (config: SyncConfig) => void
}

export const useSyncStore = create<SyncStore>((set) => ({
  config: null,
  auto: null,
  load: async () => {
    const [config, auto] = await Promise.all([
      window.api.invoke<IpcResult<SyncConfig>>('sync:get-config'),
      window.api.invoke<IpcResult<AutoSyncStatus>>('sync:auto-status')
    ])
    set({
      config: config.success && config.data ? config.data : null,
      auto: auto.success && auto.data ? auto.data : null
    })
  },
  receiveAuto: (auto) => set({ auto }),
  setConfig: (config) => set({ config })
}))

export function remoteOf(config: SyncConfig | null, remoteId: string | null | undefined): SyncRemote | undefined {
  return remoteId ? config?.remotes.find((r) => r.id === remoteId) : undefined
}
