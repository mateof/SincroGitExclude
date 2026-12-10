import { useState, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { DiffViewer } from '../diff/DiffViewer'
import { MergeConflictEditor, isResolved } from './MergeConflictEditor'
import { latestIncomingFor, useIncomingStore } from '@/stores/incoming-store'
import { cn } from '@/lib/utils'
import type {
  Deployment,
  CommitInfo,
  IpcResult,
  MergePreview,
  MergeResolution,
  RemoteSource
} from '@/types'
import { X, GitMerge, Loader2, Replace, CheckCircle2, ChevronDown, ChevronRight, Info } from 'lucide-react'

interface ApplyFromDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  targetDeployment: Deployment
  allDeployments: Deployment[]
  isBundle: boolean
  onApplied: () => void
}

type Mode = 'merge' | 'replace'

const LOCAL = 'local:'
const REMOTE = 'remote:'

function formatDeploymentLabel(d: Deployment): string {
  const repo = d.repoPath.split(/[/\\]/).slice(-2).join('/')
  return `${repo} · ${d.fileRelativePath}`
}

function formatRemoteLabel(s: RemoteSource): string {
  const repo = s.repoPath.split(/[/\\]/).slice(-2).join('/')
  return `${s.machineName} · ${repo} · ${s.relativePath}`
}

function formatCommitLabel(c: CommitInfo): string {
  const hash = c.hash.substring(0, 7)
  const msg = c.message.length > 50 ? c.message.substring(0, 50) + '...' : c.message
  const date = new Date(c.date).toLocaleDateString(undefined, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
  return `${hash} · ${msg} (${date})`
}

export function ApplyFromDialog({
  open,
  onOpenChange,
  targetDeployment,
  allDeployments,
  isBundle,
  onApplied
}: ApplyFromDialogProps) {
  const { t } = useTranslation('deployments')
  const { t: tc } = useTranslation('common')

  const [mode, setMode] = useState<Mode>('merge')
  const [remoteSources, setRemoteSources] = useState<RemoteSource[]>([])
  const [source, setSource] = useState('')
  const [commits, setCommits] = useState<CommitInfo[]>([])
  const [selectedCommitHash, setSelectedCommitHash] = useState('')
  const [loadingCommits, setLoadingCommits] = useState(false)
  const [diffContent, setDiffContent] = useState('')
  const [preview, setPreview] = useState<MergePreview | null>(null)
  const [resolutions, setResolutions] = useState<Record<string, MergeResolution>>({})
  const [showResult, setShowResult] = useState(false)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState('')

  const sourceDeployments = allDeployments.filter((d) => d.id !== targetDeployment.id && d.isActive)

  const sourceLabel = useMemo(() => {
    if (source.startsWith(REMOTE)) {
      return remoteSources.find((s) => s.ref === source.slice(REMOTE.length))?.machineName
    }
    const local = sourceDeployments.find((d) => d.id === source.slice(LOCAL.length))
    return local ? formatDeploymentLabel(local) : undefined
  }, [source, remoteSources, sourceDeployments])

  useEffect(() => {
    if (!open) return
    setMode('merge')
    setSource('')
    setCommits([])
    setSelectedCommitHash('')
    setDiffContent('')
    setPreview(null)
    setResolutions({})
    setShowResult(false)
    setError('')
    setApplying(false)
    setRemoteSources([])
    window.api
      .invoke<IpcResult<RemoteSource[]>>('sync:remote-sources', targetDeployment.fileId)
      .then((result) => {
        const sources = result.success && result.data ? result.data : []
        setRemoteSources(sources)
        const latest = latestIncomingFor(useIncomingStore.getState().changes, targetDeployment.fileId)
        if (latest && sources.some((s) => s.ref === latest.ref)) {
          setSource(`${REMOTE}${latest.ref}`)
          void loadCommits(`${REMOTE}${latest.ref}`)
        }
      })
  }, [open, targetDeployment.fileId])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onOpenChange])

  useEffect(() => {
    if (!open || !selectedCommitHash) return
    if (mode === 'merge') void loadPreview(selectedCommitHash)
    else void loadDiff(selectedCommitHash)
  }, [mode, selectedCommitHash, open])

  const loadCommits = async (value: string) => {
    setCommits([])
    setSelectedCommitHash('')
    setDiffContent('')
    setPreview(null)
    setError('')
    if (!value) return

    setLoadingCommits(true)
    const result = value.startsWith(REMOTE)
      ? await window.api.invoke<IpcResult<CommitInfo[]>>(
          'sync:remote-commits',
          targetDeployment.fileId,
          value.slice(REMOTE.length)
        )
      : await window.api.invoke<IpcResult<CommitInfo[]>>('commits:list', value.slice(LOCAL.length))
    if (result.success && result.data) {
      setCommits(result.data)
      if (result.data.length > 0) setSelectedCommitHash(result.data[0].hash)
    } else {
      setError(result.error || 'Error loading commits')
    }
    setLoadingCommits(false)
  }

  const loadDiff = async (commitHash: string) => {
    setLoadingPreview(true)
    setError('')
    const result = await window.api.invoke<IpcResult<string>>('commits:cross-diff', targetDeployment.id, commitHash)
    if (result.success) setDiffContent(result.data || '')
    else setError(result.error || 'Error loading diff')
    setLoadingPreview(false)
  }

  const loadPreview = async (commitHash: string) => {
    setLoadingPreview(true)
    setError('')
    setPreview(null)
    setResolutions({})
    const result = await window.api.invoke<IpcResult<MergePreview>>(
      'commits:merge-preview',
      targetDeployment.id,
      commitHash,
      sourceLabel
    )
    if (result.success && result.data) setPreview(result.data)
    else setError(result.error || 'Error preparing the merge')
    setLoadingPreview(false)
  }

  const conflicts = preview?.files.filter((f) => f.status === 'conflict') ?? []
  const unresolved = conflicts.filter((f) => !isResolved(resolutions[f.path])).length

  const handleSourceChange = (value: string) => {
    setSource(value)
    void loadCommits(value)
  }

  const handleApply = async () => {
    if (!selectedCommitHash) return
    setApplying(true)
    setError('')

    const result =
      mode === 'merge' && preview
        ? await window.api.invoke<IpcResult<unknown>>('commits:merge-from', targetDeployment.id, selectedCommitHash, {
            expectedHead: preview.expectedHead,
            sourceLabel,
            resolutions: conflicts.map((f) => resolutions[f.path] ?? { path: f.path, content: f.merged })
          })
        : await window.api.invoke<IpcResult<unknown>>('commits:apply-from', targetDeployment.id, selectedCommitHash)

    if (result.success) {
      if (mode === 'replace' && source.startsWith(REMOTE)) {
        const branch = remoteSources.find((s) => s.ref === source.slice(REMOTE.length))?.branch
        if (branch) await useIncomingStore.getState().dismiss(targetDeployment.fileId, branch)
      } else {
        await useIncomingStore.getState().load()
      }
      onApplied()
      onOpenChange(false)
    } else {
      setError(result.error || 'Error applying changes')
    }
    setApplying(false)
  }

  const canApply =
    !!selectedCommitHash &&
    !applying &&
    !loadingPreview &&
    (mode === 'merge' ? !!preview && !preview.upToDate && unresolved === 0 : !!diffContent)

  if (!open) return null

  const noSources = sourceDeployments.length === 0 && remoteSources.length === 0

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/60" onClick={() => onOpenChange(false)} />
      <div className="relative w-full max-w-4xl max-h-[90vh] mx-4 bg-background border border-border rounded-xl shadow-2xl flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border shrink-0">
          <div className="flex items-center gap-2">
            <GitMerge className="w-5 h-5 text-primary" />
            <h2 className="text-sm font-semibold">{t('actions.applyFromTitle')}</h2>
          </div>
          <button onClick={() => onOpenChange(false)} className="p-1 rounded-lg hover:bg-secondary transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          <div className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{tc('labels.target', { defaultValue: 'Target' })}:</span>{' '}
            {formatDeploymentLabel(targetDeployment)}
          </div>

          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1.5">
              {t('actions.selectSourceDeployment')}
            </label>
            {noSources ? (
              <div className="px-3 py-2 text-xs text-muted-foreground bg-secondary rounded-lg border border-border">
                {t('merge.noSources')}
              </div>
            ) : (
              <select
                value={source}
                onChange={(e) => handleSourceChange(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-secondary rounded-lg border border-border focus:ring-1 focus:ring-primary focus:border-primary outline-none"
              >
                <option value="">·</option>
                {sourceDeployments.length > 0 && (
                  <optgroup label={t('merge.thisMachine')}>
                    {sourceDeployments.map((d) => (
                      <option key={d.id} value={`${LOCAL}${d.id}`}>
                        {formatDeploymentLabel(d)}
                        {d.description ? ` (${d.description})` : ''}
                      </option>
                    ))}
                  </optgroup>
                )}
                {remoteSources.length > 0 && (
                  <optgroup label={t('merge.otherMachines')}>
                    {remoteSources.map((s) => (
                      <option key={s.ref} value={`${REMOTE}${s.ref}`}>
                        {formatRemoteLabel(s)}
                        {s.description ? ` (${s.description})` : ''}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            )}
          </div>

          {source && (
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">
                {t('actions.selectSourceCommit')}
              </label>
              {loadingCommits ? (
                <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {tc('labels.loading')}
                </div>
              ) : commits.length === 0 ? (
                <div className="px-3 py-2 text-xs text-muted-foreground bg-secondary rounded-lg border border-border">
                  {tc('labels.noData')}
                </div>
              ) : (
                <select
                  value={selectedCommitHash}
                  onChange={(e) => setSelectedCommitHash(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-secondary rounded-lg border border-border focus:ring-1 focus:ring-primary focus:border-primary outline-none font-mono"
                >
                  {commits.map((c) => (
                    <option key={c.hash} value={c.hash}>
                      {formatCommitLabel(c)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {selectedCommitHash && (
            <div className="grid grid-cols-2 gap-2" role="radiogroup">
              {(['merge', 'replace'] as const).map((m) => {
                const Icon = m === 'merge' ? GitMerge : Replace
                return (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={mode === m}
                    onClick={() => setMode(m)}
                    className={cn(
                      'text-left p-3 rounded-lg border transition-colors',
                      mode === m ? 'border-primary bg-primary/10' : 'border-border hover:bg-secondary'
                    )}
                  >
                    <div className="flex items-center gap-1.5 text-sm font-medium">
                      <Icon className={cn('w-4 h-4', mode === m ? 'text-primary' : 'text-muted-foreground')} />
                      {m === 'merge' ? t('merge.modeMerge') : t('merge.modeReplace')}
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      {m === 'merge' ? t('merge.modeMergeHint') : t('merge.modeReplaceHint')}
                    </p>
                  </button>
                )
              })}
            </div>
          )}

          {selectedCommitHash && loadingPreview && (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" />
              {tc('labels.loading')}
            </div>
          )}

          {mode === 'replace' && selectedCommitHash && !loadingPreview && (
            diffContent ? (
              <DiffViewer unifiedDiff={diffContent} format="line-by-line" />
            ) : !error ? (
              <div className="text-center py-8 text-sm text-muted-foreground border border-dashed border-border rounded-lg">
                {t('actions.noDiffAvailable')}
              </div>
            ) : null
          )}

          {mode === 'merge' && preview && !loadingPreview && (
            <div className="space-y-3">
              {preview.upToDate ? (
                <div className="flex items-center gap-2 p-3 text-xs rounded-lg bg-emerald-500/10 text-emerald-500">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  {t('merge.upToDate')}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    {preview.summary.conflict > 0 && (
                      <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-500">
                        {t('merge.summaryConflict', { count: preview.summary.conflict })}
                      </span>
                    )}
                    {preview.summary.merged > 0 && (
                      <span className="px-2 py-0.5 rounded bg-primary/15 text-primary">
                        {t('merge.summaryMerged', { count: preview.summary.merged })}
                      </span>
                    )}
                    {preview.summary.theirs > 0 && (
                      <span className="px-2 py-0.5 rounded bg-secondary text-foreground">
                        {t('merge.summaryTheirs', { count: preview.summary.theirs, label: preview.theirsLabel })}
                      </span>
                    )}
                    {preview.summary.ours > 0 && (
                      <span className="px-2 py-0.5 rounded bg-secondary text-muted-foreground">
                        {t('merge.summaryOurs', { count: preview.summary.ours })}
                      </span>
                    )}
                  </div>

                  {preview.fastForward && (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Info className="w-3.5 h-3.5 shrink-0" />
                      {t('merge.fastForward', { label: preview.theirsLabel })}
                    </div>
                  )}

                  {conflicts.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold">{t('merge.conflicts')}</h3>
                      {conflicts.map((file) => (
                        <MergeConflictEditor
                          key={file.path}
                          file={file}
                          resolution={resolutions[file.path]}
                          oursLabel={preview.oursLabel}
                          theirsLabel={preview.theirsLabel}
                          canDelete={isBundle}
                          onChange={(r) => setResolutions((prev) => ({ ...prev, [file.path]: r }))}
                        />
                      ))}
                    </div>
                  )}

                  {preview.diff && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowResult((v) => !v)}
                        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                      >
                        {showResult ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        {t('merge.showResult')}
                      </button>
                      {showResult && (
                        <div className="mt-2">
                          <DiffViewer unifiedDiff={preview.diff} format="line-by-line" />
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {error && <div className="p-3 text-xs text-destructive bg-destructive/10 rounded-lg select-text">{error}</div>}
        </div>

        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-border shrink-0">
          {mode === 'merge' && unresolved > 0 && (
            <span className="text-xs text-amber-500 mr-auto">{t('merge.pendingConflicts', { count: unresolved })}</span>
          )}
          <button
            onClick={() => onOpenChange(false)}
            className="px-4 py-2 text-sm rounded-lg hover:bg-secondary transition-colors"
          >
            {tc('actions.cancel')}
          </button>
          <button
            onClick={handleApply}
            disabled={!canApply}
            className="px-4 py-2 text-sm bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {applying ? tc('labels.loading') : mode === 'merge' ? t('merge.apply') : t('merge.replace')}
          </button>
        </div>
      </div>
    </div>
  )
}
