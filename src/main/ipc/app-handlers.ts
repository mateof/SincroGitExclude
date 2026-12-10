import { describeError, isCloudSyncedPath } from '../utils/errors'
import { ipcMain, dialog, shell, app, BrowserWindow } from 'electron'
import { existsSync, readdirSync, statSync, mkdirSync, cpSync, writeFileSync, unlinkSync, rmSync } from 'fs'
import { join, dirname, basename, relative, sep, isAbsolute } from 'path'
import { homedir } from 'os'
import { isWebEvent } from './channel-registry'
import {
  APP_DATA_DIR,
  DEFAULT_DATA_DIR,
  CONFIG_FILE_PATH,
  DB_PATH,
  FILES_DIR
} from '../app-paths'
import { closeDb } from '../database/connection'
import { bundlePathOf } from '../update/mac-bundle'
import { reopenThroughLaunchServices } from '../relaunch'
import log from 'electron-log'

const WEB_MODE_RELAUNCH_ERROR =
  'Esta operacion reinicia la aplicacion y solo puede hacerse desde la ventana de escritorio.'

function relaunchApp(): void {
  closeDb()
  if (app.isPackaged) {
    const bundle = process.platform === 'darwin' ? bundlePathOf(process.execPath) : null
    if (bundle) reopenThroughLaunchServices(process.pid, bundle)
    else app.relaunch()
  }
  BrowserWindow.getAllWindows().forEach((w) => w.destroy())
  app.exit(0)
}

/**
 * Walk up from a file path to find the nearest parent directory that contains .git
 */
function findGitRoot(filePath: string): string | null {
  let dir = dirname(filePath)
  const root = dir.split(sep)[0] + sep // e.g. "D:\"

  while (dir !== root) {
    if (existsSync(join(dir, '.git'))) {
      return dir
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }

  // Check root too
  if (existsSync(join(dir, '.git'))) {
    return dir
  }
  return null
}

/**
 * Recursively list all files in a directory (skipping .git)
 */
function listFilesRecursive(dirPath: string): string[] {
  const results: string[] = []
  const pending = [dirPath]
  while (pending.length > 0) {
    const current = pending.pop()!
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name === '.git') continue
      const fullPath = join(current, entry.name)
      if (entry.isDirectory()) pending.push(fullPath)
      else results.push(fullPath)
    }
  }
  return results.sort()
}

/**
 * Given a list of selected paths (files and/or directories), classify them as
 * a single file or a bundle, resolve git info, and return a SelectItemsResult.
 * Used by both the native dialog handler and the drag-and-drop handler.
 */
function resolveItems(
  selectedPaths: string[],
  singleDirSelected: boolean
): {
  success: boolean
  data?: Record<string, unknown>
  error?: string
} {
  const allFiles: string[] = []
  let hasDirectory = false

  for (const p of selectedPaths) {
    const stat = statSync(p)
    if (stat.isDirectory()) {
      hasDirectory = true
      allFiles.push(...listFilesRecursive(p))
    } else {
      allFiles.push(p)
    }
  }

  if (allFiles.length === 0) {
    return { success: false, error: 'No files found' }
  }

  // Single file selected → type 'file'
  if (allFiles.length === 1 && !hasDirectory) {
    const filePath = allFiles[0]
    const fileName = basename(filePath)
    const gitRoot = findGitRoot(filePath)

    return {
      success: true,
      data: {
        type: 'file' as const,
        fileName,
        filePath,
        repoPath: gitRoot,
        fileRelativePath: gitRoot
          ? relative(gitRoot, filePath).replace(/\\/g, '/')
          : null
      }
    }
  }

  // Multiple files or directory → type 'bundle'
  const parts = allFiles.map((p) => p.replace(/\\/g, '/').split('/'))
  let commonParts = [...parts[0]]
  for (let i = 1; i < parts.length; i++) {
    let j = 0
    while (
      j < commonParts.length &&
      j < parts[i].length &&
      commonParts[j] === parts[i][j]
    ) {
      j++
    }
    commonParts = commonParts.slice(0, j)
  }

  const basePath =
    singleDirSelected
      ? selectedPaths[0]
      : commonParts.join('/')

  const relativePaths = allFiles.map((fp) =>
    relative(basePath, fp).replace(/\\/g, '/')
  )

  const gitRoot = findGitRoot(allFiles[0])
  let repoPath: string | null = null
  let baseRelativePath: string | null = null

  if (gitRoot) {
    repoPath = gitRoot
    baseRelativePath = relative(gitRoot, basePath).replace(/\\/g, '/')
    if (baseRelativePath === '') baseRelativePath = '.'
  }

  const folderName = basePath.replace(/\\/g, '/').split('/').pop() || 'bundle'

  return {
    success: true,
    data: {
      type: 'bundle' as const,
      folderName,
      filePaths: allFiles,
      basePath,
      relativePaths,
      repoPath,
      baseRelativePath
    }
  }
}

export function registerAppHandlers(): void {
  ipcMain.handle('dialog:select-directory', async () => {
    const win = BrowserWindow.getFocusedWindow()
    if (!win) return null

    const result = await dialog.showOpenDialog(win, {
      properties: ['openDirectory']
    })

    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle('dialog:select-file', async (_, filters?: Electron.FileFilter[]) => {
    const win = BrowserWindow.getFocusedWindow()
    if (!win) return null

    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: filters || [{ name: 'All Files', extensions: ['*'] }]
    })

    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle('dialog:save-file', async (_, defaultName: string) => {
    const win = BrowserWindow.getFocusedWindow()
    if (!win) return null

    const result = await dialog.showSaveDialog(win, {
      defaultPath: defaultName,
      filters: [{ name: 'ZIP Archive', extensions: ['zip'] }]
    })

    if (result.canceled || !result.filePath) return null
    return result.filePath
  })

  // Given a full file path, resolve its filename, git repo root, and relative path
  ipcMain.handle('dialog:resolve-file-info', async (_, filePath: string) => {
    try {
      const fileName = basename(filePath)
      const gitRoot = findGitRoot(filePath)

      if (!gitRoot) {
        return {
          success: true,
          data: {
            fileName,
            fullPath: filePath,
            repoPath: null,
            fileRelativePath: null
          }
        }
      }

      const relPath = relative(gitRoot, filePath).replace(/\\/g, '/')

      return {
        success: true,
        data: {
          fileName,
          fullPath: filePath,
          repoPath: gitRoot,
          fileRelativePath: relPath
        }
      }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  // Select multiple files
  ipcMain.handle('dialog:select-files', async () => {
    const win = BrowserWindow.getFocusedWindow()
    if (!win) return null

    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'All Files', extensions: ['*'] }]
    })

    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths
  })

  // Select files and/or folders inside a repo, return patterns relative to repoPath.
  // Directories get trailing '/'. Anything outside the repo is reported separately.
  ipcMain.handle('dialog:select-exclude-targets', async (_, repoPath: string) => {
    const win = BrowserWindow.getFocusedWindow()
    if (!win) return null

    const result = await dialog.showOpenDialog(win, {
      defaultPath: repoPath,
      properties: ['openFile', 'openDirectory', 'multiSelections']
    })
    if (result.canceled || result.filePaths.length === 0) return null

    const patterns: string[] = []
    const outsideRepo: string[] = []
    for (const absPath of result.filePaths) {
      const rel = relative(repoPath, absPath).replace(/\\/g, '/')
      // isAbsolute catches a different drive letter on Windows: relative()
      // returns the whole path unchanged there, with no leading '..' to spot
      if (rel.startsWith('..') || isAbsolute(rel) || rel === '' || rel === '.') {
        outsideRepo.push(absPath)
        continue
      }
      let pattern = rel
      try {
        if (statSync(absPath).isDirectory()) {
          pattern = rel + '/'
        }
      } catch {
        // ignore stat errors, keep raw rel
      }
      patterns.push(pattern)
    }

    return { patterns, outsideRepo }
  })

  // Select a folder and return its contents
  ipcMain.handle('dialog:select-folder-contents', async () => {
    const win = BrowserWindow.getFocusedWindow()
    if (!win) return null

    const result = await dialog.showOpenDialog(win, {
      properties: ['openDirectory']
    })

    if (result.canceled || result.filePaths.length === 0) return null

    const folderPath = result.filePaths[0]
    try {
      const files = listFilesRecursive(folderPath)
      return { folderPath, files }
    } catch (error) {
      return null
    }
  })

  // Resolve bundle info: given file paths and base, compute relative paths and detect git repo
  ipcMain.handle(
    'dialog:resolve-bundle-info',
    async (_, filePaths: string[], basePath: string) => {
      try {
        const relativePaths = filePaths.map((fp) =>
          relative(basePath, fp).replace(/\\/g, '/')
        )
        const gitRoot = findGitRoot(filePaths[0])

        let repoPath: string | null = null
        let baseRelativePath: string | null = null

        if (gitRoot) {
          repoPath = gitRoot
          baseRelativePath = relative(gitRoot, basePath).replace(/\\/g, '/')
          if (baseRelativePath === '') baseRelativePath = '.'
        }

        return {
          success: true,
          data: {
            basePath,
            filePaths,
            relativePaths,
            repoPath,
            baseRelativePath
          }
        }
      } catch (error) {
        return { success: false, error: describeError(error) }
      }
    }
  )

  // Resolve deploy target: given a full path (file or directory), find git root + relative path
  ipcMain.handle('dialog:resolve-deploy-target', async (_, targetPath: string) => {
    try {
      const stat = statSync(targetPath)
      const isDir = stat.isDirectory()

      // For directories, start searching from the dir itself; for files, from its parent
      let dir = isDir ? targetPath : dirname(targetPath)
      const root = dir.split(sep)[0] + sep
      let gitRoot: string | null = null

      while (true) {
        if (existsSync(join(dir, '.git'))) {
          gitRoot = dir
          break
        }
        const parent = dirname(dir)
        if (parent === dir) break
        dir = parent
      }

      return {
        success: true,
        data: {
          fullPath: targetPath,
          isDirectory: isDir,
          repoPath: gitRoot,
          relativePath: gitRoot ? (relative(gitRoot, targetPath).replace(/\\/g, '/') || '.') : null
        }
      }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  // Unified selection: single dialog that auto-detects file vs folder vs multiple
  ipcMain.handle('dialog:select-items', async (_, defaultPath?: string) => {
    const win = BrowserWindow.getFocusedWindow()
    if (!win) return null

    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'openDirectory', 'multiSelections'],
      filters: [{ name: 'All Files', extensions: ['*'] }],
      defaultPath: defaultPath || undefined
    })

    if (result.canceled || result.filePaths.length === 0) return null

    try {
      const hasDirectory =
        result.filePaths.length === 1 && statSync(result.filePaths[0]).isDirectory()
      return resolveItems(result.filePaths, hasDirectory)
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  // Resolve items from drag-and-drop paths (same logic as dialog:select-items but without dialog)
  ipcMain.handle('dialog:resolve-items', async (_, paths: string[]) => {
    if (!paths || paths.length === 0) return { success: false, error: 'No paths provided' }

    try {
      const hasDirectory =
        paths.length === 1 && existsSync(paths[0]) && statSync(paths[0]).isDirectory()
      return resolveItems(paths, hasDirectory)
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  // ---------------------------------------------------------------------------
  // Remote browsing. Browser clients have no native dialogs, so they walk the
  // server's filesystem through fs:browse and then feed the chosen paths into
  // the same pure resolvers the drag-and-drop path already uses.
  // ---------------------------------------------------------------------------

  /** Filesystem roots: drive letters on Windows, '/' elsewhere. */
  function listRoots(): string[] {
    if (process.platform !== 'win32') return ['/']
    const drives: string[] = []
    for (let code = 65; code <= 90; code++) {
      const drive = `${String.fromCharCode(code)}:\\`
      try {
        if (existsSync(drive)) drives.push(drive)
      } catch {
        // drive not ready (empty card reader, disconnected network drive)
      }
    }
    return drives.length > 0 ? drives : ['C:\\']
  }

  ipcMain.handle('fs:browse', async (_, dirPath?: string) => {
    try {
      const target = dirPath && dirPath.trim() ? dirPath : homedir()

      if (!existsSync(target)) {
        return { success: false, error: `La ruta no existe: ${target}` }
      }
      if (!statSync(target).isDirectory()) {
        return { success: false, error: `No es una carpeta: ${target}` }
      }

      const entries: Array<{
        name: string
        path: string
        isDirectory: boolean
        isGitRepo: boolean
      }> = []

      for (const entry of readdirSync(target, { withFileTypes: true })) {
        const fullPath = join(target, entry.name)
        let isDirectory = entry.isDirectory()
        // Symlinks report as neither file nor directory until resolved
        if (entry.isSymbolicLink()) {
          try {
            isDirectory = statSync(fullPath).isDirectory()
          } catch {
            continue // broken link
          }
        }
        entries.push({
          name: entry.name,
          path: fullPath.replace(/\\/g, '/'),
          isDirectory,
          isGitRepo: isDirectory && existsSync(join(fullPath, '.git'))
        })
      }

      // Folders first, then files, each alphabetically and case-insensitively
      entries.sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
      })

      const parent = dirname(target)

      return {
        success: true,
        data: {
          path: target.replace(/\\/g, '/'),
          parent: parent === target ? null : parent.replace(/\\/g, '/'),
          isGitRepo: existsSync(join(target, '.git')),
          entries,
          roots: listRoots().map((r) => r.replace(/\\/g, '/')),
          home: homedir().replace(/\\/g, '/')
        }
      }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  /**
   * Pure half of 'dialog:select-exclude-targets': turns already-chosen absolute
   * paths into exclude patterns relative to the repo.
   */
  ipcMain.handle('dialog:resolve-exclude-targets', async (_, repoPath: string, paths: string[]) => {
    if (!paths || paths.length === 0) return null

    const patterns: string[] = []
    const outsideRepo: string[] = []

    for (const absPath of paths) {
      const rel = relative(repoPath, absPath).replace(/\\/g, '/')
      // isAbsolute catches a different drive letter on Windows: relative()
      // returns the whole path unchanged there, with no leading '..' to spot
      if (rel.startsWith('..') || isAbsolute(rel) || rel === '' || rel === '.') {
        outsideRepo.push(absPath)
        continue
      }
      let pattern = rel
      try {
        if (statSync(absPath).isDirectory()) {
          pattern = rel + '/'
        }
      } catch {
        // ignore stat errors, keep raw rel
      }
      patterns.push(pattern)
    }

    return { patterns, outsideRepo }
  })

  /** Pure half of 'dialog:select-folder-contents'. */
  ipcMain.handle('dialog:resolve-folder-contents', async (_, folderPath: string) => {
    try {
      if (!existsSync(folderPath) || !statSync(folderPath).isDirectory()) return null
      return { folderPath, files: listFilesRecursive(folderPath) }
    } catch {
      return null
    }
  })

  // Open a path in the system file explorer (highlights the item)
  ipcMain.handle('shell:show-in-folder', async (_, targetPath: string) => {
    try {
      shell.showItemInFolder(targetPath)
      return { success: true }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  // Check if a directory contains existing application data
  ipcMain.handle('app:check-data-exists', async (_, dirPath: string) => {
    try {
      const hasDb = existsSync(join(dirPath, 'sincrogitexclude.db'))
      const filesPath = join(dirPath, 'files')
      const hasFiles = existsSync(filesPath) && readdirSync(filesPath).length > 0
      return { success: true, data: { hasData: hasDb || hasFiles, hasDb, hasFiles } }
    } catch {
      return { success: true, data: { hasData: false, hasDb: false, hasFiles: false } }
    }
  })

  // Get current data paths
  ipcMain.handle('app:get-paths', async () => {
    return {
      success: true,
      data: {
        dbPath: DB_PATH,
        filesDir: FILES_DIR,
        appDataDir: APP_DATA_DIR,
        defaultDataDir: DEFAULT_DATA_DIR,
        isCustom: APP_DATA_DIR !== DEFAULT_DATA_DIR,
        // SQLite is unreliable on cloud-synced folders: the sync client
        // rewrites the -wal/-shm files under the running connection and
        // operations start failing with "disk I/O error"
        isCloudSynced: isCloudSyncedPath(APP_DATA_DIR),
        appVersion: app.getVersion()
      }
    }
  })

  // Open a directory in the system file explorer
  ipcMain.handle('app:open-path', async (_, dirPath: string) => {
    try {
      await shell.openPath(dirPath)
      return { success: true }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  // Change the data directory location
  ipcMain.handle('app:change-data-dir', async (event, newDir: string, mode: string) => {
    // relaunchApp() destroys every window and calls app.exit(0), which also
    // kills the web server: a browser client would lose the connection with no
    // way to bring it back. Refuse over HTTP instead of hiding the button only.
    if (isWebEvent(event)) {
      return { success: false, error: WEB_MODE_RELAUNCH_ERROR }
    }
    try {
      if (!existsSync(newDir) || !statSync(newDir).isDirectory()) {
        return { success: false, error: 'Invalid directory' }
      }

      mkdirSync(join(newDir, 'files'), { recursive: true })
      mkdirSync(join(newDir, 'temp'), { recursive: true })

      if (mode === 'transfer') {
        if (existsSync(DB_PATH)) {
          cpSync(DB_PATH, join(newDir, 'sincrogitexclude.db'))
          const walPath = DB_PATH + '-wal'
          const shmPath = DB_PATH + '-shm'
          if (existsSync(walPath)) cpSync(walPath, join(newDir, 'sincrogitexclude.db-wal'))
          if (existsSync(shmPath)) cpSync(shmPath, join(newDir, 'sincrogitexclude.db-shm'))
        }
        if (existsSync(FILES_DIR)) {
          cpSync(FILES_DIR, join(newDir, 'files'), { recursive: true })
        }
      } else if (mode === 'fresh') {
        // Remove existing data at target so the app starts clean
        const targetDb = join(newDir, 'sincrogitexclude.db')
        if (existsSync(targetDb)) unlinkSync(targetDb)
        if (existsSync(targetDb + '-wal')) unlinkSync(targetDb + '-wal')
        if (existsSync(targetDb + '-shm')) unlinkSync(targetDb + '-shm')
        const targetFiles = join(newDir, 'files')
        if (existsSync(targetFiles)) {
          rmSync(targetFiles, { recursive: true })
          mkdirSync(targetFiles, { recursive: true })
        }
      }
      // mode === 'keep' → use existing data at target

      writeFileSync(CONFIG_FILE_PATH, JSON.stringify({ dataDir: newDir }, null, 2))
      log.info(`Data directory changed to: ${newDir} (mode: ${mode})`)

      relaunchApp()
      return { success: true }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  // Open external URL in default browser
  ipcMain.handle('shell:open-external', async (_, url: string) => {
    try {
      await shell.openExternal(url)
      return { success: true }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })

  // Reset data directory to default
  ipcMain.handle('app:reset-data-dir', async (event, mode: string) => {
    if (isWebEvent(event)) {
      return { success: false, error: WEB_MODE_RELAUNCH_ERROR }
    }
    try {
      if (mode === 'transfer') {
        mkdirSync(join(DEFAULT_DATA_DIR, 'files'), { recursive: true })
        if (existsSync(DB_PATH)) {
          cpSync(DB_PATH, join(DEFAULT_DATA_DIR, 'sincrogitexclude.db'))
          const walPath = DB_PATH + '-wal'
          const shmPath = DB_PATH + '-shm'
          if (existsSync(walPath)) cpSync(walPath, join(DEFAULT_DATA_DIR, 'sincrogitexclude.db-wal'))
          if (existsSync(shmPath)) cpSync(shmPath, join(DEFAULT_DATA_DIR, 'sincrogitexclude.db-shm'))
        }
        if (existsSync(FILES_DIR)) {
          cpSync(FILES_DIR, join(DEFAULT_DATA_DIR, 'files'), { recursive: true })
        }
      } else if (mode === 'fresh') {
        // Remove existing data at default location so the app starts clean
        const defaultDb = join(DEFAULT_DATA_DIR, 'sincrogitexclude.db')
        if (existsSync(defaultDb)) unlinkSync(defaultDb)
        if (existsSync(defaultDb + '-wal')) unlinkSync(defaultDb + '-wal')
        if (existsSync(defaultDb + '-shm')) unlinkSync(defaultDb + '-shm')
        const defaultFiles = join(DEFAULT_DATA_DIR, 'files')
        if (existsSync(defaultFiles)) {
          rmSync(defaultFiles, { recursive: true })
          mkdirSync(defaultFiles, { recursive: true })
        }
      }
      // mode === 'keep' → use existing data at default location

      if (existsSync(CONFIG_FILE_PATH)) {
        unlinkSync(CONFIG_FILE_PATH)
      }
      log.info(`Data directory reset to default (mode: ${mode})`)

      relaunchApp()
      return { success: true }
    } catch (error) {
      return { success: false, error: describeError(error) }
    }
  })
}
