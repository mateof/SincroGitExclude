import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, Image, LoaderCircle, Paperclip, Share2, TriangleAlert, Users, X } from 'lucide-react'
import { kbCall, useKbStore } from '@/stores/kb-store'
import type { KbMoveResult, KbNoteView, KbSharePlan, KbSpace } from '../../../../shared/kb/types'

function fileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function defaultTarget(spaces: KbSpace[], current: string): string {
  return (
    spaces.find((s) => s.id !== current && s.shared)?.id ?? spaces.find((s) => s.id !== current)?.id ?? current
  )
}

export function ShareNoteDialog({ note, onClose }: { note: KbNoteView; onClose: () => void }) {
  const { t } = useTranslation('kb')
  const spaces = useKbStore((s) => s.spaces)
  const [toSpaceId, setToSpaceId] = useState(() => defaultTarget(spaces, note.spaceId))
  const [toPath, setToPath] = useState(() => fileName(note.path))
  const [withAttachments, setWithAttachments] = useState(false)
  const [plan, setPlan] = useState<KbSharePlan | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [moving, setMoving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const ordered = useMemo(
    () => [...spaces].sort((a, b) => Number(b.shared) - Number(a.shared) || a.name.localeCompare(b.name)),
    [spaces]
  )
  const target = spaces.find((s) => s.id === toSpaceId)
  const nameOf = (id: string): string => spaces.find((s) => s.id === id)?.name ?? id

  useEffect(() => {
    if (!toPath.trim()) {
      setPlan(null)
      return
    }
    let cancelled = false
    setLoading(true)
    const timer = setTimeout(() => {
      kbCall<KbSharePlan>('kb:move-preview', note.spaceId, note.path, toSpaceId, toPath.trim(), withAttachments)
        .then((p) => {
          if (cancelled) return
          setPlan(p)
          setPreviewError(null)
        })
        .catch((e: Error) => {
          if (cancelled) return
          setPlan(null)
          setPreviewError(e.message)
        })
        .finally(() => !cancelled && setLoading(false))
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [toSpaceId, toPath, withAttachments, note.spaceId, note.path])

  const move = async (): Promise<void> => {
    setMoving(true)
    setError(null)
    try {
      const result = await kbCall<KbMoveResult>(
        'kb:move-note',
        note.spaceId,
        note.path,
        toSpaceId,
        toPath.trim(),
        note.hash,
        undefined,
        withAttachments && (plan?.attachments.length ?? 0) > 0
      )
      const store = useKbStore.getState()
      await Promise.all([store.loadTree(note.spaceId), toSpaceId !== note.spaceId ? store.loadTree(toSpaceId) : null])
      await store.openNote(result.spaceId, result.path)
      onClose()
    } catch (e) {
      setError((e as Error).message)
      setMoving(false)
    }
  }

  const updatedNotes = plan?.linksUpdated ?? []
  const updatedLinks = updatedNotes.reduce((n, u) => n + u.count, 0) + (plan?.ownLinksUpdated ?? 0)
  const canMove = !!plan && !plan.exists && !moving && !loading

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="fixed inset-0 bg-black/50" onClick={onClose} />
      <div className="relative bg-card border border-border rounded-xl shadow-xl w-full max-w-xl mx-4 max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Share2 className="w-4 h-4" />
            {t('share.title', { name: note.title })}
          </h2>
          <button onClick={onClose} className="p-1 rounded hover:bg-secondary text-muted-foreground">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto text-xs">
          <p className="text-muted-foreground">{t('share.intro')}</p>

          <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
            <div>
              <label htmlFor="share-space" className="font-medium text-muted-foreground mb-1.5 block">
                {t('share.space')}
              </label>
              <select
                id="share-space"
                value={toSpaceId}
                onChange={(e) => setToSpaceId(e.target.value)}
                className="w-full px-2 py-1.5 bg-secondary border border-border rounded-md outline-none focus:ring-1 focus:ring-primary"
              >
                {ordered.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id === note.spaceId ? t('share.sameSpace', { name: s.name }) : s.shared ? t('share.sharedSpace', { name: s.name }) : s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="share-path" className="font-medium text-muted-foreground mb-1.5 block">
                {t('share.path')}
              </label>
              <input
                id="share-path"
                value={toPath}
                onChange={(e) => setToPath(e.target.value)}
                spellCheck={false}
                className="w-full px-2.5 py-1.5 font-mono bg-secondary border border-border rounded-md outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">{t('share.pathHint')}</p>

          {loading && !plan && (
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
              {t('share.checking')}
            </p>
          )}
          {previewError && <p className="text-destructive">{previewError}</p>}

          {plan && (
            <div className="space-y-3">
              {plan.exists && <p className="text-destructive">{t('share.exists', { path: plan.toPath })}</p>}

              {target && toSpaceId !== note.spaceId && (
                <p className={`flex items-start gap-1.5 ${plan.targetShared ? 'text-muted-foreground' : 'text-warning'}`}>
                  <Users className="w-3.5 h-3.5 shrink-0 mt-px" />
                  {plan.targetShared ? t('share.visibleTo', { name: target.name }) : t('share.notShared', { name: target.name })}
                </p>
              )}

              <div>
                <p className="font-medium">
                  {updatedLinks === 0 ? t('share.noLinksToUpdate') : t('share.linksToUpdate', { count: updatedLinks })}
                </p>
                {updatedNotes.length > 0 && (
                  <ul className="mt-1 space-y-0.5 text-muted-foreground max-h-28 overflow-y-auto">
                    {updatedNotes.map((n) => (
                      <li key={`${n.spaceId}/${n.path}`} className="truncate">
                        {n.title} <span className="opacity-70">· {nameOf(n.spaceId)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {plan.brokenBacklinks.length > 0 && (
                <div className="p-2.5 rounded-lg border border-warning/30 bg-warning/10 text-warning space-y-1">
                  <p className="font-medium">{t('share.otherVault', { count: plan.brokenBacklinks.length })}</p>
                  <ul className="space-y-0.5 max-h-28 overflow-y-auto">
                    {plan.brokenBacklinks.map((n) => (
                      <li key={`${n.spaceId}/${n.path}`} className="truncate">
                        {n.title}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {plan.attachments.length > 0 && (
                <div className="p-2.5 rounded-lg border border-border bg-secondary/40 space-y-1.5">
                  <p className="font-medium flex items-start gap-1.5">
                    <Paperclip className="w-3.5 h-3.5 shrink-0 mt-px" />
                    {t('share.attachments', { count: plan.attachments.length })}
                  </p>
                  <ul className="space-y-0.5 max-h-28 overflow-y-auto text-muted-foreground">
                    {plan.attachments.map((a) => (
                      <li key={`${a.spaceId}/${a.path}`} className="break-all font-mono text-[11px]">
                        {a.path} → {a.toPath}
                      </li>
                    ))}
                  </ul>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={withAttachments} onChange={(e) => setWithAttachments(e.target.checked)} />
                    {t('share.moveAttachments', { count: plan.attachments.length })}
                  </label>
                </div>
              )}

              {plan.leaks.length > 0 && (
                <div className="p-2.5 rounded-lg border border-warning/30 bg-warning/10 space-y-1.5">
                  <p className="font-medium text-warning flex items-start gap-1.5">
                    <TriangleAlert className="w-3.5 h-3.5 shrink-0 mt-px" />
                    {t('share.leaks', { count: plan.leaks.length, name: target?.name ?? '' })}
                  </p>
                  <ul className="space-y-0.5 max-h-36 overflow-y-auto">
                    {plan.leaks.map((l) => (
                      <li key={`${l.toSpaceId}/${l.toPath}`} className="flex items-center gap-1.5 min-w-0">
                        {l.embed ? <Image className="w-3 h-3 shrink-0" /> : <FileText className="w-3 h-3 shrink-0" />}
                        <span className="truncate">{l.toTitle}</span>
                        <span className="text-muted-foreground shrink-0">· {nameOf(l.toSpaceId)}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="text-muted-foreground">{t('share.leaksHint')}</p>
                </div>
              )}
            </div>
          )}

          {error && <p className="text-destructive">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 px-4 py-3 border-t border-border">
          <button onClick={onClose} className="px-3 py-1.5 text-xs rounded-lg hover:bg-secondary">
            {t('share.cancel')}
          </button>
          <button
            onClick={() => void move()}
            disabled={!canMove}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
          >
            {moving ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Share2 className="w-3.5 h-3.5" />}
            {toSpaceId === note.spaceId ? t('share.moveHere') : t('share.move', { name: target?.name ?? '' })}
          </button>
        </div>
      </div>
    </div>
  )
}
