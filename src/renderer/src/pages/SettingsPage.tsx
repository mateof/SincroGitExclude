import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useFileStore } from '@/stores/file-store'
import { useUIStore } from '@/stores/ui-store'
import type { IpcResult } from '@/types'
import { DataDirChangeDialog } from '@/components/settings/DataDirChangeDialog'
import { UpdateChecker } from '@/components/settings/UpdateChecker'
import { LogViewer } from '@/components/settings/LogViewer'
import { WebServerSettings } from '@/components/settings/WebServerSettings'
import { SyncSettings } from '@/components/settings/SyncSettings'
import { McpSettings } from '@/components/settings/McpSettings'
import { KnowledgeSettings } from '@/components/settings/KnowledgeSettings'
import {
  Globe,
  Download,
  Upload,
  FolderOpen,
  CheckCircle2,
  AlertCircle,
  Info,
  GitBranch,
  Tags,
  Trash2,
  Sun,
  Moon,
  Database,
  FolderArchive,
  RotateCcw,
  ExternalLink,
  Camera,
  ScrollText,
  SlidersHorizontal,
  Bot,
  BookOpen,
  type LucideIcon
} from 'lucide-react'
import { usePreferencesStore } from '@/stores/preferences-store'
import { useUpdateStore } from '@/stores/update-store'

const SECTIONS: Array<{ id: string; icon: LucideIcon }> = [
  { id: 'general', icon: SlidersHorizontal },
  { id: 'data', icon: Database },
  { id: 'sync', icon: GitBranch },
  { id: 'web', icon: Globe },
  { id: 'mcp', icon: Bot },
  { id: 'knowledge', icon: BookOpen },
  { id: 'about', icon: Info }
]
const SECTION_KEY = 'settingsSection'

function initialSection(): string {
  if (useUpdateStore.getState().reveal) return 'about'
  const stored = localStorage.getItem(SECTION_KEY)
  return SECTIONS.some((s) => s.id === stored) ? stored! : 'general'
}

export function SettingsPage() {
  const { t, i18n } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const { tags, loadTags, deleteTag, loadFiles } = useFileStore()
  const { theme, setTheme, isWebMode } = useUIStore()
  const { preferences, update: updatePreferences } = usePreferencesStore()
  const { autoExclude, snapshotsEnabled } = preferences
  const [confirmDeleteTagId, setConfirmDeleteTagId] = useState<string | null>(null)
  const [exportLoading, setExportLoading] = useState(false)
  const [paths, setPaths] = useState<{ dbPath: string; filesDir: string; appDataDir: string; defaultDataDir: string; isCustom: boolean; isCloudSynced: boolean; appVersion: string } | null>(null)
  const [changeDirOpen, setChangeDirOpen] = useState(false)
  const [newDir, setNewDir] = useState('')
  const [targetHasData, setTargetHasData] = useState(false)
  const [isResetDialog, setIsResetDialog] = useState(false)
  const [logsOpen, setLogsOpen] = useState(false)
  const [section, setSection] = useState(initialSection)
  const reveal = useUpdateStore((s) => s.reveal)

  useEffect(() => {
    if (reveal) setSection('about')
  }, [reveal])

  const openSection = (id: string): void => {
    setSection(id)
    localStorage.setItem(SECTION_KEY, id)
  }
  const hide = (id: string): string => (section === id ? '' : ' hidden')

  useEffect(() => {
    loadTags()
    window.api.invoke<IpcResult<{ dbPath: string; filesDir: string; appDataDir: string; defaultDataDir: string; isCustom: boolean; isCloudSynced: boolean; appVersion: string }>>('app:get-paths').then((r) => {
      if (r.success && r.data) setPaths(r.data)
    })
  }, [loadTags])

  const handleDeleteTag = async (id: string) => {
    if (confirmDeleteTagId !== id) {
      setConfirmDeleteTagId(id)
      setTimeout(() => setConfirmDeleteTagId(null), 3000)
      return
    }
    await deleteTag(id)
    await loadFiles()
    setConfirmDeleteTagId(null)
  }
  const [importLoading, setImportLoading] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const handleLanguageChange = (lang: string) => {
    i18n.changeLanguage(lang)
    localStorage.setItem('language', lang)
  }

  const handleAutoExcludeChange = (value: boolean) => {
    updatePreferences({ autoExclude: value })
  }

  const handleSnapshotsChange = (value: boolean) => {
    updatePreferences({ snapshotsEnabled: value })
  }

  const handleChangeDir = async () => {
    const dir = await window.api.selectDirectory()
    if (!dir) return

    const check = await window.api.invoke<IpcResult<{ hasData: boolean }>>('app:check-data-exists', dir)
    setNewDir(dir)
    setTargetHasData(check.success && check.data?.hasData === true)
    setIsResetDialog(false)
    setChangeDirOpen(true)
  }

  const handleResetDir = async () => {
    if (!paths) return
    const check = await window.api.invoke<IpcResult<{ hasData: boolean }>>('app:check-data-exists', paths.defaultDataDir)
    setNewDir(paths.defaultDataDir)
    setTargetHasData(check.success && check.data?.hasData === true)
    setIsResetDialog(true)
    setChangeDirOpen(true)
  }

  const handleExport = async () => {
    const outputPath = await window.api.saveFile(
      `sincrogitexclude-backup-${new Date().toISOString().split('T')[0]}.zip`
    )
    if (!outputPath) return

    setExportLoading(true)
    setMessage(null)

    const result = await window.api.invoke<IpcResult>('export:all', outputPath)

    setExportLoading(false)
    if (result.success) {
      setMessage({ type: 'success', text: t('export.success') })
    } else {
      setMessage({ type: 'error', text: result.error || t('export.error') })
    }
  }

  const handleImport = async () => {
    const filePath = await window.api.selectFile([
      { name: 'ZIP Archive', extensions: ['zip'] }
    ])
    if (!filePath) return

    setImportLoading(true)
    setMessage(null)

    // First validate
    const validateResult = await window.api.invoke<IpcResult>('import:validate', filePath)
    if (!validateResult.success) {
      setImportLoading(false)
      setMessage({ type: 'error', text: validateResult.error || t('import.invalidArchive') })
      return
    }

    // Then execute
    const execResult = await window.api.invoke<IpcResult>('import:execute', filePath)

    setImportLoading(false)
    if (execResult.success) {
      setMessage({ type: 'success', text: t('import.success') })
      // Reload files
      window.location.reload()
    } else {
      setMessage({ type: 'error', text: execResult.error || t('import.error') })
    }
  }

  return (
    <div className="@container flex flex-wrap items-start min-h-full">
      <nav
        aria-label={t('title')}
        className="sticky top-0 z-10 basis-full @3xl:basis-56 shrink-0 flex @3xl:flex-col gap-1 overflow-x-auto p-2 @3xl:p-4 @3xl:pt-6 bg-background/95 backdrop-blur border-b @3xl:border-b-0 @3xl:border-r border-border @3xl:min-h-full"
      >
        <h1 className="hidden @3xl:block text-xs font-semibold uppercase tracking-wide text-muted-foreground px-2.5 mb-2">{t('title')}</h1>
        {SECTIONS.map(({ id, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => openSection(id)}
            aria-current={section === id ? 'page' : undefined}
            className={`inline-flex items-center gap-2 shrink-0 px-2.5 py-1.5 text-sm rounded-lg transition-colors text-left ${
              section === id ? 'bg-primary/10 text-primary font-medium' : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
            }`}
          >
            <Icon className="w-4 h-4 shrink-0" />
            {t(`sections.${id}`)}
          </button>
        ))}
      </nav>

      <div className="space-y-6 basis-full @3xl:basis-0 flex-1 min-w-0 max-w-3xl p-6 @3xl:px-8">
        <h2 className="text-xl font-bold">{t(`sections.${section}`)}</h2>
        {/* Theme */}
        <div className={`bg-card border border-border rounded-xl p-4${hide('general')}`}>
          <div className="flex items-center gap-2 mb-3">
            {theme === 'dark' ? (
              <Moon className="w-4 h-4 text-muted-foreground" />
            ) : (
              <Sun className="w-4 h-4 text-muted-foreground" />
            )}
            <h3 className="text-sm font-semibold">{t('theme.label')}</h3>
          </div>
          <p className="text-xs text-muted-foreground mb-3">{t('theme.description')}</p>
          <div className="flex gap-2">
            <button
              onClick={() => setTheme('dark')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-sm rounded-lg transition-colors ${
                theme === 'dark'
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary hover:bg-muted'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              {t('theme.dark')}
            </button>
            <button
              onClick={() => setTheme('light')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-sm rounded-lg transition-colors ${
                theme === 'light'
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary hover:bg-muted'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              {t('theme.light')}
            </button>
          </div>
        </div>

        {/* Language */}
        <div className={`bg-card border border-border rounded-xl p-4${hide('general')}`}>
          <div className="flex items-center gap-2 mb-3">
            <Globe className="w-4 h-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">{t('language.label')}</h3>
          </div>
          <p className="text-xs text-muted-foreground mb-3">{t('language.description')}</p>
          <div className="flex gap-2">
            <button
              onClick={() => handleLanguageChange('en')}
              className={`px-4 py-2 text-sm rounded-lg transition-colors ${
                i18n.language === 'en'
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary hover:bg-muted'
              }`}
            >
              English
            </button>
            <button
              onClick={() => handleLanguageChange('es')}
              className={`px-4 py-2 text-sm rounded-lg transition-colors ${
                i18n.language === 'es'
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary hover:bg-muted'
              }`}
            >
              Español
            </button>
          </div>
        </div>

        {/* Git Exclude */}
        <div className={`bg-card border border-border rounded-xl p-4${hide('general')}`}>
          <div className="flex items-center gap-2 mb-3">
            <GitBranch className="w-4 h-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">{t('autoExclude.label')}</h3>
          </div>
          <p className="text-xs text-muted-foreground mb-3">{t('autoExclude.description')}</p>
          <div className="flex gap-2">
            <button
              onClick={() => handleAutoExcludeChange(true)}
              className={`px-4 py-2 text-sm rounded-lg transition-colors ${
                autoExclude
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary hover:bg-muted'
              }`}
            >
              {t('autoExclude.enabled')}
            </button>
            <button
              onClick={() => handleAutoExcludeChange(false)}
              className={`px-4 py-2 text-sm rounded-lg transition-colors ${
                !autoExclude
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary hover:bg-muted'
              }`}
            >
              {t('autoExclude.disabled')}
            </button>
          </div>
        </div>

        {/* Snapshots */}
        <div className={`bg-card border border-border rounded-xl p-4${hide('general')}`}>
          <div className="flex items-center gap-2 mb-3">
            <Camera className="w-4 h-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">{t('snapshots.label')}</h3>
          </div>
          <p className="text-xs text-muted-foreground mb-3">{t('snapshots.description')}</p>
          <div className="flex gap-2">
            <button
              onClick={() => handleSnapshotsChange(true)}
              className={`px-4 py-2 text-sm rounded-lg transition-colors ${
                snapshotsEnabled
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary hover:bg-muted'
              }`}
            >
              {t('snapshots.enabled')}
            </button>
            <button
              onClick={() => handleSnapshotsChange(false)}
              className={`px-4 py-2 text-sm rounded-lg transition-colors ${
                !snapshotsEnabled
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary hover:bg-muted'
              }`}
            >
              {t('snapshots.disabled')}
            </button>
          </div>
        </div>

        {/* Application Data */}
        {paths && (
          <div className={`bg-card border border-border rounded-xl p-4${hide('data')}`}>
            <div className="flex items-center gap-2 mb-1">
              <Database className="w-4 h-4 text-muted-foreground" />
              <h3 className="text-sm font-semibold">{t('appData.label')}</h3>
              {paths.isCustom && (
                <span className="text-[10px] px-1.5 py-0.5 bg-primary/10 text-primary rounded-full">
                  {t('appData.customLocation')}
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground mb-3">{t('appData.description')}</p>

            {paths.isCloudSynced && (
              <div className="flex items-start gap-2 p-3 mb-3 bg-warning/10 border border-warning/30 rounded-lg text-xs text-warning">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{t('appData.cloudSyncWarning')}</span>
              </div>
            )}

            <div className="space-y-2 mb-3">
              {/* Database path */}
              <div className="flex items-center gap-2">
                <Database className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                <span className="text-xs text-muted-foreground shrink-0">{t('appData.database')}:</span>
                <span className="text-xs font-mono truncate flex-1" title={paths.dbPath}>{paths.dbPath}</span>
                {/* Desktop only: opens on the server's machine */}
                {!isWebMode && (
                  <button
                    onClick={() => window.api.invoke('app:open-path', paths.appDataDir)}
                    className="p-1 rounded hover:bg-secondary transition-colors shrink-0"
                    title={t('appData.openFolder')}
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-muted-foreground" />
                  </button>
                )}
              </div>

              {/* Files path */}
              <div className="flex items-center gap-2">
                <FolderArchive className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                <span className="text-xs text-muted-foreground shrink-0">{t('appData.files')}:</span>
                <span className="text-xs font-mono truncate flex-1" title={paths.filesDir}>{paths.filesDir}</span>
                {/* Desktop only: opens on the server's machine */}
                {!isWebMode && (
                  <button
                    onClick={() => window.api.invoke('app:open-path', paths.filesDir)}
                    className="p-1 rounded hover:bg-secondary transition-colors shrink-0"
                    title={t('appData.openFolder')}
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-muted-foreground" />
                  </button>
                )}
              </div>
            </div>

            {/* Changing the data dir relaunches the app, which would kill the web
                server and the browser session — app-handlers refuses it too */}
            <div className={`flex gap-2 ${isWebMode ? 'hidden' : ''}`}>
              <button
                onClick={handleChangeDir}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-secondary rounded-lg hover:bg-muted transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                {t('appData.changeLocation')}
              </button>
              {paths.isCustom && (
                <button
                  onClick={handleResetDir}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm rounded-lg transition-colors bg-secondary hover:bg-muted"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {t('appData.resetLocation')}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Web access */}
        <div className={hide('web')}><WebServerSettings /></div>

        <div className={hide('sync')}><SyncSettings /></div>

        <div className={hide('mcp')}><McpSettings /></div>

        <div className={hide('knowledge')}><KnowledgeSettings /></div>

        {/* Tags Management */}
        <div className={`bg-card border border-border rounded-xl p-4${hide('general')}`}>
          <div className="flex items-center gap-2 mb-3">
            <Tags className="w-4 h-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">{t('tags.label')}</h3>
          </div>
          <p className="text-xs text-muted-foreground mb-3">{t('tags.description')}</p>

          {tags.length === 0 ? (
            <p className="text-xs text-muted-foreground italic">{t('tags.empty')}</p>
          ) : (
            <div className="space-y-1.5">
              {tags.map((tag) => (
                <div
                  key={tag.id}
                  className="flex items-center gap-2 px-3 py-1.5 bg-secondary/50 rounded-lg group"
                >
                  <span
                    className="w-3 h-3 rounded-full shrink-0"
                    style={{ backgroundColor: tag.color }}
                  />
                  <span className="text-sm flex-1">{tag.name}</span>
                  <span className="text-[10px] text-muted-foreground">
                    {tag.fileCount === 1
                      ? t('tags.fileCount_one', { count: tag.fileCount })
                      : t('tags.fileCount_other', { count: tag.fileCount ?? 0 })}
                  </span>
                  <button
                    onClick={() => handleDeleteTag(tag.id)}
                    className={`p-1 rounded transition-colors shrink-0 ${
                      confirmDeleteTagId === tag.id
                        ? 'bg-destructive text-destructive-foreground'
                        : 'opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive hover:bg-destructive/10'
                    }`}
                    title={tc('actions.delete')}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Export */}
        <div className={`bg-card border border-border rounded-xl p-4${hide('data')}`}>
          <div className="flex items-center gap-2 mb-3">
            <Download className="w-4 h-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">{t('export.label')}</h3>
          </div>
          <p className="text-xs text-muted-foreground mb-3">{t('export.description')}</p>
          <button
            onClick={handleExport}
            disabled={exportLoading}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-secondary rounded-lg hover:bg-muted transition-colors disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            {exportLoading ? '...' : tc('actions.export')}
          </button>
        </div>

        {/* Import */}
        <div className={`bg-card border border-border rounded-xl p-4${hide('data')}`}>
          <div className="flex items-center gap-2 mb-3">
            <Upload className="w-4 h-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">{t('import.label')}</h3>
          </div>
          <p className="text-xs text-muted-foreground mb-3">{t('import.description')}</p>
          <button
            onClick={handleImport}
            disabled={importLoading}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-secondary rounded-lg hover:bg-muted transition-colors disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            {importLoading ? '...' : tc('actions.import')}
          </button>
        </div>

        {/* Logs */}
        <div className={`bg-card border border-border rounded-xl p-4${hide('about')}`}>
          <div className="flex items-center gap-2 mb-3">
            <ScrollText className="w-4 h-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">{t('logs.label')}</h3>
          </div>
          <p className="text-xs text-muted-foreground mb-3">{t('logs.description')}</p>
          <button
            onClick={() => setLogsOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-secondary rounded-lg hover:bg-muted transition-colors"
          >
            <ScrollText className="w-3.5 h-3.5" />
            {t('logs.open')}
          </button>
        </div>

        {/* About */}
        <div className={`bg-card border border-border rounded-xl p-4${hide('about')}`}>
          <div className="flex items-center gap-2 mb-3">
            <Info className="w-4 h-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">{t('about.label')}</h3>
          </div>
          <div className="text-xs text-muted-foreground space-y-1 mb-3">
            <p>{t('about.version')}: {paths?.appVersion ?? '...'}</p>
            <p>Electron + React + TypeScript</p>
            <a
              href="https://github.com/mateof/SincroGitExclude"
              onClick={(e) => {
                e.preventDefault()
                window.api.invoke('shell:open-external', 'https://github.com/mateof/SincroGitExclude')
              }}
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              <ExternalLink className="w-3 h-3" />
              {t('about.github')}
            </a>
          </div>
          {paths && <UpdateChecker currentVersion={paths.appVersion} />}
        </div>

        {/* Message */}
        {message && section === 'data' && (
          <div
            className={`flex items-center gap-2 p-3 rounded-lg text-xs ${
              message.type === 'success'
                ? 'bg-success/10 text-success'
                : 'bg-destructive/10 text-destructive'
            }`}
          >
            {message.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            {message.text}
          </div>
        )}
      </div>

      {createPortal(<LogViewer open={logsOpen} onOpenChange={setLogsOpen} />, document.body)}

      {createPortal(
        <DataDirChangeDialog
          open={changeDirOpen}
          onOpenChange={setChangeDirOpen}
          targetDir={newDir}
          targetHasData={targetHasData}
          isReset={isResetDialog}
        />,
        document.body
      )}
    </div>
  )
}
