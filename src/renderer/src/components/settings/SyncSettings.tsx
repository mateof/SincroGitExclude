import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, GitBranch, Loader2, PlugZap, Plus, Save, Timer } from 'lucide-react'
import type { IpcResult, SyncConfig, SyncRemote } from '@/types'
import { useFileStore } from '@/stores/file-store'
import { useSyncStore } from '@/stores/sync-store'
import { SyncRemoteCard } from './SyncRemoteCard'

const INTERVALS = [0, 5, 15, 30, 60, 180]

export function SyncSettings() {
  const { t, i18n } = useTranslation('settings')
  const config = useSyncStore((s) => s.config)
  const auto = useSyncStore((s) => s.auto)
  const files = useFileStore((s) => s.files)
  const [nameDraft, setNameDraft] = useState('')
  const [newUrl, setNewUrl] = useState('')
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState<null | 'save' | 'add' | 'test'>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    void useSyncStore.getState().load()
  }, [])

  useEffect(() => {
    if (config) setNameDraft(config.machineName)
  }, [config?.machineName])

  const filesPerRemote = useMemo(() => {
    const counts = new Map<string, number>()
    for (const f of files) if (f.syncRemoteId) counts.set(f.syncRemoteId, (counts.get(f.syncRemoteId) ?? 0) + 1)
    return counts
  }, [files])

  if (!config) return null

  const formatTime = (value: string | null) =>
    value ? new Date(value).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' }) : ''

  const setConfig = async (patch: Partial<Pick<SyncConfig, 'machineName' | 'autoIntervalMin' | 'defaultRemoteId'>>) => {
    setError(null)
    setNotice(null)
    const result = await window.api.invoke<IpcResult<SyncConfig>>('sync:set-config', patch)
    if (result.success && result.data) useSyncStore.getState().setConfig(result.data)
    else setError(result.error || 'Error')
  }

  const saveName = async () => {
    setBusy('save')
    await setConfig({ machineName: nameDraft })
    setBusy(null)
  }

  const testNew = async () => {
    setBusy('test')
    setError(null)
    setNotice(null)
    const result = await window.api.invoke<IpcResult<{ files: number }>>('sync:test', newUrl.trim())
    setBusy(null)
    if (result.success && result.data) setNotice(t('sync.testOk', { files: result.data.files }))
    else setError(result.error || 'Error')
  }

  const addRemote = async () => {
    setBusy('add')
    setError(null)
    setNotice(null)
    const result = await window.api.invoke<IpcResult<SyncRemote>>('sync:add-remote', { url: newUrl, name: newName })
    setBusy(null)
    if (!result.success) {
      setError(result.error || 'Error')
      return
    }
    setNewUrl('')
    setNewName('')
    await useSyncStore.getState().load()
  }

  const unassigned = files.filter((f) => !f.syncRemoteId || !config.remotes.some((r) => r.id === f.syncRemoteId)).length

  return (
    <div className="bg-card border border-border rounded-xl p-4 space-y-4">
      <div>
        <div className="flex items-center gap-2 mb-2">
          <GitBranch className="w-4 h-4 text-muted-foreground" />
          <h3 className="text-sm font-semibold">{t('sync.label')}</h3>
        </div>
        <p className="text-xs text-muted-foreground">{t('sync.description')}</p>
        <p className="text-[11px] text-muted-foreground mt-1.5">{t('sync.remoteHint')}</p>
      </div>

      <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
        <div>
          <label className="text-xs font-medium text-muted-foreground mb-1.5 block">{t('sync.machineName')}</label>
          <div className="flex gap-1.5">
            <input
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-secondary border border-border rounded-md outline-none focus:ring-1 focus:ring-primary"
            />
            {nameDraft.trim() !== config.machineName && (
              <button
                onClick={() => void saveName()}
                disabled={busy !== null || !nameDraft.trim()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs bg-secondary rounded-md hover:bg-muted disabled:opacity-40"
              >
                <Save className="w-3.5 h-3.5" />
                {t('sync.save')}
              </button>
            )}
          </div>
        </div>
        <div>
          <label htmlFor="sync-default-remote" className="text-xs font-medium text-muted-foreground mb-1.5 block">
            {t('sync.remotes.defaultLabel')}
          </label>
          <select
            id="sync-default-remote"
            value={config.defaultRemoteId ?? ''}
            onChange={(e) => void setConfig({ defaultRemoteId: e.target.value || null })}
            className="w-full px-2 py-1.5 text-xs bg-secondary border border-border rounded-md outline-none focus:ring-1 focus:ring-primary"
          >
            <option value="">{t('sync.remotes.none')}</option>
            {config.remotes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
            {config.defaultRemoteId && !config.remotes.some((r) => r.id === config.defaultRemoteId) && (
              <option value={config.defaultRemoteId}>{t('sync.remotes.firstToAdd')}</option>
            )}
          </select>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Timer className="w-3.5 h-3.5 text-muted-foreground" />
          <label htmlFor="sync-auto-interval" className="text-xs font-medium">
            {t('sync.auto.label')}
          </label>
          <select
            id="sync-auto-interval"
            value={config.autoIntervalMin}
            onChange={(e) => void setConfig({ autoIntervalMin: Number(e.target.value) })}
            className="px-2 py-1 text-xs bg-secondary border border-border rounded-md outline-none focus:ring-1 focus:ring-primary"
          >
            {INTERVALS.map((m) => (
              <option key={m} value={m}>
                {m === 0 ? t('sync.auto.off') : m < 60 ? t('sync.auto.minutes', { count: m }) : t('sync.auto.hours', { count: m / 60 })}
              </option>
            ))}
          </select>
          {auto?.running && (
            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <Loader2 className="w-3 h-3 animate-spin" />
              {t('sync.auto.running')}
            </span>
          )}
          {auto?.enabled && !auto.running && auto.nextRunAt && (
            <span className="text-[11px] text-muted-foreground">{t('sync.auto.next', { time: formatTime(auto.nextRunAt) })}</span>
          )}
        </div>
        <p className="text-[11px] text-muted-foreground">{t('sync.auto.hint')}</p>
      </div>

      <div className="space-y-2">
        <h4 className="text-xs font-semibold">{t('sync.remotes.title')}</h4>
        {config.remotes.length === 0 && <p className="text-xs text-muted-foreground">{t('sync.remotes.empty')}</p>}
        {config.remotes.map((remote) => (
          <SyncRemoteCard
            key={`${remote.id}-${remote.url}-${remote.name}`}
            remote={remote}
            auto={auto?.remotes[remote.id]}
            fileCount={filesPerRemote.get(remote.id) ?? 0}
            isDefault={config.defaultRemoteId === remote.id}
          />
        ))}
        {config.remotes.length > 0 && unassigned > 0 && (
          <p className="text-[11px] text-muted-foreground">{t('sync.remotes.unassigned', { count: unassigned })}</p>
        )}
      </div>

      <div className="border border-dashed border-border rounded-lg p-3 space-y-2">
        <h4 className="text-xs font-semibold">{t('sync.remotes.add')}</h4>
        <div className="grid gap-2 grid-cols-[repeat(auto-fit,minmax(180px,1fr))]">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t('sync.remotes.namePlaceholder')}
            className="px-2.5 py-1.5 text-xs bg-secondary border border-border rounded-md outline-none focus:ring-1 focus:ring-primary"
          />
          <input
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            placeholder="git@github.com:user/sge-data.git"
            spellCheck={false}
            autoComplete="off"
            className="px-2.5 py-1.5 text-xs font-mono bg-secondary border border-border rounded-md outline-none focus:ring-1 focus:ring-primary"
          />
        </div>
        <p className="text-[11px] text-muted-foreground">
          {config.remotes.length === 0 ? t('sync.remotes.addFirstHint') : t('sync.remotes.addHint')}
        </p>
        <div className="flex gap-1.5">
          <button
            onClick={() => void testNew()}
            disabled={!newUrl.trim() || busy !== null}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-secondary rounded-lg hover:bg-muted disabled:opacity-40"
          >
            <PlugZap className="w-3.5 h-3.5" />
            {busy === 'test' ? t('sync.working') : t('sync.test')}
          </button>
          <button
            onClick={() => void addRemote()}
            disabled={!newUrl.trim() || busy !== null}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" />
            {t('sync.remotes.addButton')}
          </button>
        </div>
      </div>

      {notice && <p className="text-xs text-success">{notice}</p>}
      {error && (
        <div className="flex items-start gap-2 p-2.5 bg-destructive/10 border border-destructive/30 rounded-lg text-xs text-destructive">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span className="break-all select-text">{error}</span>
        </div>
      )}
    </div>
  )
}
