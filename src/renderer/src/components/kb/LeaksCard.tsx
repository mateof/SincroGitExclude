import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, Image, ShieldCheck, TriangleAlert } from 'lucide-react'
import { kbCall, useKbStore } from '@/stores/kb-store'
import type { KbLeak, KbSpace } from '../../../../shared/kb/types'

export function LeaksCard({ space }: { space: KbSpace }) {
  const { t } = useTranslation('kb')
  const tree = useKbStore((s) => s.trees[space.id])
  const spaces = useKbStore((s) => s.spaces)
  const openNote = useKbStore((s) => s.openNote)
  const [leaks, setLeaks] = useState<KbLeak[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => {
      kbCall<KbLeak[]>('kb:leaks', space.id)
        .then((data) => {
          if (cancelled) return
          setLeaks(data)
          setError(null)
        })
        .catch((e: Error) => !cancelled && setError(e.message))
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [space.id, tree])

  const byNote = useMemo(() => {
    const groups = new Map<string, KbLeak[]>()
    for (const leak of leaks ?? []) groups.set(leak.path, [...(groups.get(leak.path) ?? []), leak])
    return [...groups.entries()]
  }, [leaks])

  const nameOf = (id: string): string => spaces.find((s) => s.id === id)?.name ?? id

  if (error) return null
  if (leaks === null) return null

  return (
    <div className="kb-card">
      <div className="kb-card-title">
        {leaks.length === 0 ? <ShieldCheck className="w-4 h-4 text-success" /> : <TriangleAlert className="w-4 h-4 text-warning" />}
        {t('leaks.title')}
      </div>
      {leaks.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t('leaks.none')}</p>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{t('leaks.intro', { count: byNote.length })}</p>
          <ul className="space-y-2 max-h-64 overflow-y-auto">
            {byNote.map(([path, items]) => (
              <li key={path} className="text-xs">
                <button type="button" onClick={() => void openNote(space.id, path)} className="font-medium hover:text-primary text-left break-all">
                  {path}
                </button>
                <ul className="mt-0.5 ml-3 space-y-0.5 text-muted-foreground">
                  {items.map((l) => (
                    <li key={`${l.toSpaceId}/${l.toPath}`} className="flex items-center gap-1.5 min-w-0">
                      {l.embed ? <Image className="w-3 h-3 shrink-0" /> : <FileText className="w-3 h-3 shrink-0" />}
                      <span className="truncate">{l.toTitle}</span>
                      <span className="shrink-0 opacity-70">· {nameOf(l.toSpaceId)}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-muted-foreground">{t('leaks.hint')}</p>
        </div>
      )}
    </div>
  )
}
