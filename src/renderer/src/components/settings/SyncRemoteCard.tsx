import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CloudDownload, CloudUpload, PlugZap, Save, Trash2 } from 'lucide-react'
import type { IpcResult, RemoteAutoStatus, SyncConfig, SyncRemote, SyncReport } from '@/types'
import { useFileStore } from '@/stores/file-store'
import { useWatcherStore } from '@/stores/watcher-store'
import { useSyncStore } from '@/stores/sync-store'

interface SyncRemoteCardProps {
  remote: SyncRemote
  auto: RemoteAutoStatus | undefined
  fileCount: number
  isDefault: boolean
}

type Busy = null | 'save' | 'test' | 'push' | 'pull' | 'remove'

const button =
  'inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg disabled:opacity-40 transition-colors'

export function SyncRemoteCard({ remote, auto, fileCount, isDefault }: SyncRemoteCardProps) {
  const { t, i18n } = useTranslation('settings')
  const [name, setName] = useState(remote.name)
  const [url, setUrl] = useState(remote.url)
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [report, setReport] = useState<SyncReport | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)

  const dirty = name.trim() !== remote.name || url.trim() !== remote.url
  const formatDate = (value: string | null) => (value ? new Date(value).toLocaleString(i18n.language) : t('sync.never'))
  const formatTime = (value: string | null) =>
    value ? new Date(value).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' }) : ''

  const reloadConfig = async () => {
    const refreshed = await window.api.invoke<IpcResult<SyncConfig>>('sync:get-config')
    if (refreshed.success && refreshed.data) useSyncStore.getState().setConfig(refreshed.data)
  }

  const start = (b: Busy) => {
    setBusy(b)
    setError(null)
    setNotice(null)
  }

  const save = async (): Promise<boolean> => {
    start('save')
    const result = await window.api.invoke<IpcResult<SyncRemote>>('sync:update-remote', remote.id, { name, url })
    setBusy(null)
    if (!result.success) {
      setError(result.error || 'Error')
      return false
    }
    await reloadConfig()
    return true
  }

  const test = async () => {
    start('test')
    const result = await window.api.invoke<IpcResult<{ files: number }>>('sync:test', url.trim())
    setBusy(null)
    if (result.success && result.data) setNotice(t('sync.testOk', { files: result.data.files }))
    else setError(result.error || 'Error')
  }

  const run = async (direction: 'push' | 'pull') => {
    if (dirty && !(await save())) return
    start(direction)
    const result = await window.api.invoke<IpcResult<SyncReport>>(`sync:${direction}`, remote.id)
    setBusy(null)
    if (!result.success || !result.data) {
      setError(result.error || 'Error')
      return
    }
    setReport(result.data)
    await reloadConfig()
    if (direction === 'pull') {
      await Promise.all([useFileStore.getState().loadFiles(), useFileStore.getState().loadTags()])
      useWatcherStore.getState().refreshChangedFileIds()
    }
  }

  const remove = async () => {
    start('remove')
    const result = await window.api.invoke<IpcResult<unknown>>('sync:remove-remote', remote.id)
    setBusy(null)
    setConfirmRemove(false)
    if (!result.success) {
      setError(result.error || 'Error')
      return
    }
    await reloadConfig()
    await useFileStore.getState().loadFiles()
  }

  const issues = report ? [...report.errors, ...report.conflicts, ...report.deletedRemotely] : []

  return (
    <div className="border border-border rounded-lg p-3 space-y-2.5">
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
        <span className="font-mono px-1.5 py-0.5 rounded bg-secondary">{remote.id}</span>
        <span>{t('sync.remotes.fileCount', { count: fileCount })}</span>
        {isDefault && <span className="px-1.5 py-0.5 rounded bg-primary/15 text-primary">{t('sync.remotes.isDefault')}</span>}
      </div>

      <div className="grid gap-2 grid-cols-[repeat(auto-fit,minmax(180px,1fr))]">
        <div>
          <label className="text-[11px] font-medium text-muted-foreground mb-1 block">{t('sync.remotes.name')}</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs bg-secondary border border-border rounded-md outline-none focus:ring-1 focus:ring-primary"
          />
        </div>
        <div className="min-w-0">
          <label className="text-[11px] font-medium text-muted-foreground mb-1 block">{t('sync.remoteUrl')}</label>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            className="w-full px-2.5 py-1.5 text-xs font-mono bg-secondary border border-border rounded-md outline-none focus:ring-1 focus:ring-primary"
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {dirty && (
          <button onClick={() => void save()} disabled={busy !== null} className={`${button} bg-secondary hover:bg-muted`}>
            <Save className="w-3.5 h-3.5" />
            {t('sync.save')}
          </button>
        )}
        <button onClick={() => void test()} disabled={!url.trim() || busy !== null} className={`${button} bg-secondary hover:bg-muted`}>
          <PlugZap className="w-3.5 h-3.5" />
          {busy === 'test' ? t('sync.working') : t('sync.test')}
        </button>
        <button
          onClick={() => void run('push')}
          disabled={!url.trim() || busy !== null}
          className={`${button} bg-primary text-primary-foreground hover:bg-primary/90`}
        >
          <CloudUpload className="w-3.5 h-3.5" />
          {busy === 'push' ? t('sync.working') : t('sync.push')}
        </button>
        <button
          onClick={() => void run('pull')}
          disabled={!url.trim() || busy !== null}
          className={`${button} bg-primary text-primary-foreground hover:bg-primary/90`}
        >
          <CloudDownload className="w-3.5 h-3.5" />
          {busy === 'pull' ? t('sync.working') : t('sync.pull')}
        </button>
        <button
          onClick={() => setConfirmRemove(true)}
          disabled={busy !== null}
          className={`${button} ml-auto hover:bg-destructive/10 text-muted-foreground hover:text-destructive`}
        >
          <Trash2 className="w-3.5 h-3.5" />
          {t('sync.remotes.remove')}
        </button>
      </div>

      {confirmRemove && (
        <div className="p-2.5 rounded-lg border border-destructive/30 bg-destructive/5 text-xs space-y-2">
          <p>{t('sync.remotes.removeConfirm', { count: fileCount })}</p>
          <div className="flex gap-1.5">
            <button
              onClick={() => void remove()}
              disabled={busy !== null}
              className={`${button} bg-destructive text-destructive-foreground hover:bg-destructive/90`}
            >
              {t('sync.remotes.remove')}
            </button>
            <button onClick={() => setConfirmRemove(false)} className={`${button} hover:bg-secondary`}>
              {t('sync.remotes.cancel')}
            </button>
          </div>
        </div>
      )}

      <p className="text-[11px] text-muted-foreground">
        {t('sync.lastPush')}: {formatDate(remote.lastPushAt)} · {t('sync.lastPull')}: {formatDate(remote.lastPullAt)}
        {auto?.lastSuccessAt && ` · ${t('sync.auto.lastOk', { time: formatTime(auto.lastSuccessAt) })}`}
        {auto && auto.lastIssues > 0 && ` · ${t('sync.auto.issues', { count: auto.lastIssues })}`}
      </p>

      {auto?.lastError && (
        <div className="flex items-start gap-2 p-2.5 bg-warning/10 border border-warning/30 rounded-lg text-xs text-warning">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span className="break-all select-text">
            {t('sync.auto.failed', {
              count: auto.failures,
              time: formatTime(auto.lastRunAt),
              retry: formatTime(auto.retryAfter)
            })}{' '}
            {auto.lastError}
          </span>
        </div>
      )}

      {notice && <p className="text-xs text-success">{notice}</p>}
      {error && (
        <div className="flex items-start gap-2 p-2.5 bg-destructive/10 border border-destructive/30 rounded-lg text-xs text-destructive">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span className="break-all select-text">{error}</span>
        </div>
      )}

      {report && (
        <div className="p-3 bg-secondary/50 border border-border rounded-lg text-xs space-y-1.5">
          <p className="font-medium">
            {report.direction === 'push'
              ? t('sync.pushSummary', { pushed: report.pushed, upToDate: report.upToDate })
              : t('sync.pullSummary', {
                  created: report.created,
                  updated: report.updated,
                  fastForwarded: report.fastForwarded
                })}
          </p>
          {report.incoming && report.incoming.length > 0 && (
            <p className="text-primary">{t('sync.incomingSummary', { count: report.incoming.length })}</p>
          )}
          {issues.length === 0 ? (
            <p className="text-muted-foreground">{t('sync.noIssues')}</p>
          ) : (
            <ul className="space-y-1 max-h-48 overflow-y-auto">
              {report.errors.map((i) => (
                <li key={`e-${i.fileId}-${i.detail}`} className="text-destructive break-all">
                  {t('sync.issueError')} · {i.fileName}: {i.detail}
                </li>
              ))}
              {report.conflicts.map((i) => (
                <li key={`c-${i.fileId}-${i.detail}`} className="text-warning break-all">
                  {t('sync.issueConflict')} · {i.fileName}: {i.detail}
                </li>
              ))}
              {report.deletedRemotely.map((i) => (
                <li key={`d-${i.fileId}`} className="text-muted-foreground break-all">
                  {t('sync.issueDeleted', { name: i.fileName })}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
