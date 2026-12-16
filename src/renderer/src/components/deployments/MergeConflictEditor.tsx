import { useTranslation } from 'react-i18next'
import { CheckCircle2, CircleAlert, FileWarning } from 'lucide-react'
import { cn } from '@/lib/utils'
import { hasConflictMarkers, type MergePreviewFile, type MergeResolution } from '@/types'

interface MergeConflictEditorProps {
  file: MergePreviewFile
  resolution: MergeResolution | undefined
  oursLabel: string
  theirsLabel: string
  canDelete: boolean
  onChange: (resolution: MergeResolution) => void
}

export function isResolved(resolution: MergeResolution | undefined): boolean {
  if (!resolution) return false
  if (resolution.take) return true
  return resolution.content !== undefined && !hasConflictMarkers(resolution.content)
}

function choiceClass(active: boolean): string {
  return cn(
    'px-2.5 py-1 text-xs rounded-md border transition-colors',
    active
      ? 'border-primary bg-primary/15 text-primary'
      : 'border-border hover:bg-secondary text-muted-foreground hover:text-foreground'
  )
}

export function MergeConflictEditor({
  file,
  resolution,
  oursLabel,
  theirsLabel,
  canDelete,
  onChange
}: MergeConflictEditorProps) {
  const { t } = useTranslation('deployments')
  const resolved = isResolved(resolution)
  const set = (take: MergeResolution['take']): void => onChange({ path: file.path, take })
  const write = (content: string): void => onChange({ path: file.path, content })

  return (
    <div className="border border-border rounded-lg overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 bg-secondary/50 border-b border-border">
        <FileWarning className="w-3.5 h-3.5 text-amber-500 shrink-0" />
        <span className="font-mono text-xs truncate flex-1 select-text">{file.path}</span>
        <span
          className={cn(
            'inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded',
            resolved ? 'bg-emerald-500/15 text-emerald-500' : 'bg-amber-500/15 text-amber-500'
          )}
        >
          {resolved ? <CheckCircle2 className="w-3 h-3" /> : <CircleAlert className="w-3 h-3" />}
          {resolved ? t('merge.resolved') : t('merge.pending')}
        </span>
      </div>

      <div className="p-3 space-y-2">
        {file.conflict === 'content' && (
          <>
            <p className="text-xs text-muted-foreground">{t('merge.conflictContent')}</p>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={choiceClass(false)} onClick={() => write(file.ours ?? '')}>
                {t('merge.useMine', { label: oursLabel })}
              </button>
              <button type="button" className={choiceClass(false)} onClick={() => write(file.theirs ?? '')}>
                {t('merge.useTheirs', { label: theirsLabel })}
              </button>
              <button type="button" className={choiceClass(false)} onClick={() => write(file.merged ?? '')}>
                {t('merge.reset')}
              </button>
            </div>
            <textarea
              value={resolution?.content ?? file.merged ?? ''}
              onChange={(e) => write(e.target.value)}
              spellCheck={false}
              rows={Math.min(18, Math.max(6, (resolution?.content ?? file.merged ?? '').split('\n').length + 1))}
              className="w-full px-3 py-2 text-xs font-mono bg-background rounded-md border border-border focus:ring-1 focus:ring-primary focus:border-primary outline-none select-text resize-y"
            />
          </>
        )}

        {file.conflict === 'binary' && (
          <>
            <p className="text-xs text-muted-foreground">{t('merge.conflictBinary')}</p>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={choiceClass(resolution?.take === 'ours')} onClick={() => set('ours')}>
                {t('merge.useMine', { label: oursLabel })}
              </button>
              <button type="button" className={choiceClass(resolution?.take === 'theirs')} onClick={() => set('theirs')}>
                {t('merge.useTheirs', { label: theirsLabel })}
              </button>
            </div>
          </>
        )}

        {file.conflict === 'deletedByUs' && (
          <>
            <p className="text-xs text-muted-foreground">{t('merge.conflictDeletedByUs', { label: theirsLabel })}</p>
            <div className="flex flex-wrap gap-1.5">
              {canDelete && (
                <button type="button" className={choiceClass(resolution?.take === 'delete')} onClick={() => set('delete')}>
                  {t('merge.keepDeleted')}
                </button>
              )}
              <button type="button" className={choiceClass(resolution?.take === 'theirs')} onClick={() => set('theirs')}>
                {t('merge.restoreTheirs', { label: theirsLabel })}
              </button>
            </div>
          </>
        )}

        {file.conflict === 'deletedByThem' && (
          <>
            <p className="text-xs text-muted-foreground">{t('merge.conflictDeletedByThem', { label: theirsLabel })}</p>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={choiceClass(resolution?.take === 'ours')} onClick={() => set('ours')}>
                {t('merge.keepMine')}
              </button>
              {canDelete && (
                <button type="button" className={choiceClass(resolution?.take === 'delete')} onClick={() => set('delete')}>
                  {t('merge.deleteIt')}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
