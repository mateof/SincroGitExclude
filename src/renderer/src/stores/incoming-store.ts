import { create } from 'zustand'
import type { IncomingChange, IpcResult } from '@/types'

interface IncomingStore {
  changes: IncomingChange[]
  load: () => Promise<void>
  dismiss: (fileId: string, branch?: string) => Promise<void>
}

export const useIncomingStore = create<IncomingStore>((set, get) => ({
  changes: [],
  load: async () => {
    const result = await window.api.invoke<IpcResult<IncomingChange[]>>('sync:incoming')
    if (result.success && result.data) set({ changes: result.data })
  },
  dismiss: async (fileId, branch) => {
    set({ changes: get().changes.filter((c) => c.fileId !== fileId || (branch !== undefined && c.branch !== branch)) })
    await window.api.invoke('sync:dismiss-incoming', fileId, branch)
  }
}))

export function latestIncomingFor(changes: IncomingChange[], fileId: string): IncomingChange | undefined {
  return changes
    .filter((c) => c.fileId === fileId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
}
