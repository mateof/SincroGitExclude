import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CloudUpload, CloudDownload, GitBranch, PlugZap, Save, AlertTriangle, Timer, Loader2 } from 'lucide-react'
import type { IncomingChange, IpcResult } from '@/types'
import { useFileStore } from '@/stores/file-store'
import { useWatcherStore } from '@/stores/watcher-store'

interface SyncConfig {
  remoteUrl: string
  machineId: string
  machineName: string
  lastPushAt: string | null
  lastPullAt: string | null
  autoIntervalMin: number
}

interface AutoSyncStatus {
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

const INTERVALS = [0, 5, 15, 30, 60, 180]

interface SyncIssue {
  fileId: string
  fileName: string
  detail: string
}

interface SyncReport {
  direction: 'push' | 'pull'
  pushed: number
  upToDate: number
  created: number
  updated: number
  fastForwarded: number
  conflicts: SyncIssue[]
  errors: SyncIssue[]
  deletedRemotely: SyncIssue[]
  incoming?: IncomingChange[]
  finishedAt: string
}

type Busy = null | 'save' | 'test' | 'push' | 'pull'

export function SyncSettings() {
  const { t, i18n } = useTranslation('settings')
  const [config, setConfig] = useState<SyncConfig | null>(null)
  const [urlDraft, setUrlDraft] = useState('')
  const [nameDraft, setNameDraft] = useState('')
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [report, setReport] = useState<SyncReport | null>(null)
  const [auto, setAuto] = useState<AutoSyncStatus | null>(null)

  const applyConfig = useCallback((data: SyncConfig) => {
    setConfig(data)
    setUrlDraft(data.remoteUrl)
    setNameDraft(data.machineName)
  }, [])

  useEffect(() => {
    window.api.invoke<IpcResult<SyncConfig>>('sync:get-config').then((result) => {
      if (result.success && result.data) applyConfig(result.data)
      else setError(result.error || 'Error')
    })
  }, [applyConfig])

  useEffect(() => {
    window.api.invoke<IpcResult<AutoSyncStatus>>('sync:auto-status').then((result) => {
      if (result.success && result.data) setAuto(result.data)
    })
    return window.api.on('sync:auto-status', (status: unknown) => {
      setAuto(status as AutoSyncStatus)
      void window.api.invoke<IpcResult<SyncConfig>>('sync:get-config').then((result) => {
        if (result.success && result.data) setConfig(result.data)
      })
    })
  }, [])

  const changeInterval = async (minutes: number) => {
    setError(null)
    const result = await window.api.invoke<IpcResult<SyncConfig>>('sync:set-config', { autoIntervalMin: minutes })
    if (result.success && result.data) setConfig(result.data)
    else setError(result.error || 'Error')
  }

  const formatTime = (value: string | null) =>
    value ? new Date(value).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' }) : ''

  const dirty =
    config !== null && (urlDraft.trim() !== config.remoteUrl || nameDraft.trim() !== config.machineName)

  const formatDate = (value: string | null) =>
    value ? new Date(value).toLocaleString(i18n.language) : t('sync.never')

  const save = async () => {
    setBusy('save')
    setError(null)
    setNotice(null)
    const result = await window.api.invoke<IpcResult<SyncConfig>>('sync:set-config', {
      remoteUrl: urlDraft,
      machineName: nameDraft
    })
    setBusy(null)
    if (result.success && result.data) applyConfig(result.data)
    else setError(result.error || 'Error')
  }

  const test = async () => {
    setBusy('test')
    setError(null)
    setNotice(null)
    const result = await window.api.invoke<IpcResult<{ refs: number; files: number }>>(
      'sync:test',
      urlDraft.trim()
    )
    setBusy(null)
    if (result.success && result.data) setNotice(t('sync.testOk', { files: result.data.files }))
    else setError(result.error || 'Error')
  }

  const run = async (direction: 'push' | 'pull') => {
    if (dirty) await save()
    setBusy(direction)
    setError(null)
    setNotice(null)
    const result = await window.api.invoke<IpcResult<SyncReport>>(`sync:${direction}`)
    setBusy(null)
    if (result.success && result.data) {
      setReport(result.data)
      const refreshed = await window.api.invoke<IpcResult<SyncConfig>>('sync:get-config')
      if (refreshed.success && refreshed.data) setConfig(refreshed.data)
      if (direction === 'pull') {
        await Promise.all([useFileStore.getState().loadFiles(), useFileStore.getState().loadTags()])
        useWatcherStore.getState().refreshChangedFileIds()
      }
    } else {
      setError(result.error || 'Error')
    }
  }

  if (!config) return null

  const issues = report ? [...report.errors, ...report.conflicts, ...report.deletedRemotely] : []

  return (
    <div className="bg-card border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <GitBranch className="w-4 h-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold">{t('sync.label')}</h3>
      </div>
      <p className="text-xs text-muted-foreground mb-3">{t('sync.description')}</p>

      <div className="grid gap-3 sm:grid-cols-[1fr_200px] mb-3">
        <div>
          <label className="text-xs font-medium text-muted-foreground mb-1.5 block">
            {t('sync.remoteUrl')}
          </label>
          <input
            value={urlDraft}
            onChange={(e) => setUrlDraft(e.target.value)}
            placeholder="git@github.com:user/sge-data.git"
            spellCheck={false}
            autoComplete="off"
            className="w-full px-2.5 py-1.5 text-xs font-mono bg-secondary border border-border rounded-md outline-none focus:ring-1 focus:ring-primary"
          />
        </div>
        <div>
          <label className="text-xs font-medium text-muted-foreground mb-1.5 block">
            {t('sync.machineName')}
          </label>
          <input
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs bg-secondary border border-border rounded-md outline-none focus:ring-1 focus:ring-primary"
          />
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground mb-3">{t('sync.remoteHint')}</p>

      <div className="flex flex-wrap gap-2 mb-3">
        <button
          onClick={save}
          disabled={!dirty || busy !== null}
          className="inline-flex items-center gap-2 px-3 py-1.5 text-xs bg-secondary rounded-lg hover:bg-muted disabled:opacity-40 transition-colors"
        >
          <Save className="w-3.5 h-3.5" />
          {t('sync.save')}
        </button>
        <button
          onClick={test}
          disabled={!urlDraft.trim() || busy !== null}
          className="inline-flex items-center gap-2 px-3 py-1.5 text-xs bg-secondary rounded-lg hover:bg-muted disabled:opacity-40 transition-colors"
        >
          <PlugZap className="w-3.5 h-3.5" />
          {busy === 'test' ? t('sync.working') : t('sync.test')}
        </button>
        <button
          onClick={() => run('push')}
          disabled={!urlDraft.trim() || busy !== null}
          className="inline-flex items-center gap-2 px-3 py-1.5 text-xs bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 disabled:opacity-40 transition-colors"
        >
          <CloudUpload className="w-3.5 h-3.5" />
          {busy === 'push' ? t('sync.working') : t('sync.push')}
        </button>
        <button
          onClick={() => run('pull')}
          disabled={!urlDraft.trim() || busy !== null}
          className="inline-flex items-center gap-2 px-3 py-1.5 text-xs bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 disabled:opacity-40 transition-colors"
        >
          <CloudDownload className="w-3.5 h-3.5" />
          {busy === 'pull' ? t('sync.working') : t('sync.pull')}
        </button>
      </div>

      <p className="text-[11px] text-muted-foreground">
        {t('sync.lastPush')}: {formatDate(config.lastPushAt)} · {t('sync.lastPull')}:{' '}
        {formatDate(config.lastPullAt)}
      </p>

      <div className="mt-3 pt-3 border-t border-border space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Timer className="w-3.5 h-3.5 text-muted-foreground" />
          <label htmlFor="sync-auto-interval" className="text-xs font-medium">
            {t('sync.auto.label')}
          </label>
          <select
            id="sync-auto-interval"
            value={config.autoIntervalMin}
            onChange={(e) => void changeInterval(Number(e.target.value))}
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
        </div>
        <p className="text-[11px] text-muted-foreground">{t('sync.auto.hint')}</p>
        {auto?.enabled && !auto.running && (
          <p className="text-[11px] text-muted-foreground">
            {auto.lastSuccessAt && `${t('sync.auto.lastOk', { time: formatTime(auto.lastSuccessAt) })} · `}
            {auto.nextRunAt && t('sync.auto.next', { time: formatTime(auto.nextRunAt) })}
            {auto.lastIssues > 0 && ` · ${t('sync.auto.issues', { count: auto.lastIssues })}`}
          </p>
        )}
        {!config.remoteUrl && config.autoIntervalMin > 0 && (
          <p className="text-[11px] text-muted-foreground">{t('sync.auto.needsRemote')}</p>
        )}
        {auto?.lastError && (
          <div className="flex items-start gap-2 p-2.5 bg-warning/10 border border-warning/30 rounded-lg text-xs text-warning">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span className="break-all select-text">
              {t('sync.auto.failed', { count: auto.failures, time: formatTime(auto.lastRunAt) })} {auto.lastError}
            </span>
          </div>
        )}
      </div>

      {notice && <p className="text-xs text-success mt-2">{notice}</p>}
      {error && (
        <div className="flex items-start gap-2 p-2.5 mt-2 bg-destructive/10 border border-destructive/30 rounded-lg text-xs text-destructive">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span className="break-all">{error}</span>
        </div>
      )}

      {report && (
        <div className="mt-3 p-3 bg-secondary/50 border border-border rounded-lg text-xs space-y-1.5">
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
