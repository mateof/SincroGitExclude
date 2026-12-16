import { useTranslation } from 'react-i18next'
import { Cloud } from 'lucide-react'
import { remoteOf, useSyncStore } from '@/stores/sync-store'

interface SyncRemoteSelectProps {
  value: string | null
  onChange: (remoteId: string | null) => void
  original?: string | null
}

export function SyncRemoteSelect({ value, onChange, original }: SyncRemoteSelectProps) {
  const { t } = useTranslation('files')
  const config = useSyncStore((s) => s.config)
  if (!config || config.remotes.length === 0) return null

  const known = remoteOf(config, value)
  const previous = remoteOf(config, original)
  const changed = original !== undefined && original !== value

  return (
    <div>
      <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1.5">
        <Cloud className="w-3.5 h-3.5" />
        {t('syncRemote.label')}
      </label>
      <select
        value={known ? known.id : ''}
        onChange={(e) => onChange(e.target.value || null)}
        className="w-full px-3 py-2 text-sm bg-secondary rounded-lg border border-border focus:ring-1 focus:ring-primary focus:border-primary outline-none"
      >
        <option value="">{t('syncRemote.none')}</option>
        {config.remotes.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </select>
      {known && (original === undefined || changed) && (
        <p className="text-[11px] text-muted-foreground mt-1">{t('syncRemote.uploadWarning', { name: known.name })}</p>
      )}
      {changed && previous && (
        <p className="text-[11px] text-muted-foreground mt-1">{t('syncRemote.leaveWarning', { name: previous.name })}</p>
      )}
    </div>
  )
}
