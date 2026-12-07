import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { CloudDownload, GitMerge, X } from 'lucide-react'
import { useIncomingStore } from '@/stores/incoming-store'
import type { Deployment } from '@/types'

interface IncomingBannerProps {
  fileId: string
  deployments: Deployment[]
  onBring: (deployment: Deployment) => void
}

export function IncomingBanner({ fileId, deployments, onBring }: IncomingBannerProps) {
  const { t, i18n } = useTranslation('deployments')
  const all = useIncomingStore((s) => s.changes)
  const changes = useMemo(() => all.filter((c) => c.fileId === fileId), [all, fileId])
  const dismiss = useIncomingStore((s) => s.dismiss)

  if (changes.length === 0) return null

  const targets = deployments.filter((d) => d.isActive && !d.hasChanges)
  const single = targets.length === 1 ? targets[0] : null

  return (
    <div className="mb-4 rounded-xl border border-primary/30 bg-primary/5 p-3">
      <div className="flex items-start gap-2">
        <CloudDownload className="w-4 h-4 text-primary shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0 space-y-1.5">
          <p className="text-xs font-medium">{t('incoming.title')}</p>
          <ul className="space-y-1">
            {changes.map((c) => (
              <li key={c.branch} className="flex items-center gap-2 text-xs">
                <span className="flex-1 min-w-0 truncate">
                  {t('incoming.item', { count: c.commits, machine: c.machineName })}
                  <span className="text-muted-foreground">
                    {' · '}
                    {c.repoPath.split(/[/\\]/).slice(-1)[0]}/{c.relativePath}
                    {' · '}
                    {new Date(c.updatedAt).toLocaleString(i18n.language, { dateStyle: 'short', timeStyle: 'short' })}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void dismiss(c.fileId, c.branch)}
                  className="p-1 rounded hover:bg-secondary text-muted-foreground hover:text-foreground"
                  data-tooltip={t('incoming.dismiss')}
                  aria-label={t('incoming.dismiss')}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-muted-foreground">
            {single ? t('incoming.hintSingle') : t('incoming.hintMany')}
          </p>
        </div>
        {single && (
          <button
            type="button"
            onClick={() => onBring(single)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 shrink-0"
          >
            <GitMerge className="w-3.5 h-3.5" />
            {t('incoming.bring')}
          </button>
        )}
      </div>
    </div>
  )
}
