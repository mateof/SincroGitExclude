import { spawn } from 'child_process'
import { accessSync, constants, existsSync, mkdtempSync, openSync, readSync, closeSync, readdirSync, rmSync } from 'fs'
import { dirname, join } from 'path'
import type { UpdateBlocker } from '../../shared/update-types'

export const PRODUCT_NAME = 'SincroGitExclude'
export const DOWNLOAD_PREFIX = 'sge-update-'

const INSTALL_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'try {',
  '  $app = Get-Process -Id ([int]$env:SGE_PID) -ErrorAction SilentlyContinue',
  '  if ($app) { $null = $app.WaitForExit([int]$env:SGE_WAIT_MS) }',
  "  $setup = Start-Process -FilePath $env:SGE_INSTALLER -ArgumentList '/S', '--updated' -PassThru",
  '  $null = $setup.Handle',
  '  $setup.WaitForExit()',
  '  if ($setup.ExitCode -ne 0) { Set-Content -LiteralPath $env:SGE_FAILURE -Value $setup.ExitCode }',
  '} catch {',
  '  Set-Content -LiteralPath $env:SGE_FAILURE -Value $_.Exception.Message',
  '}',
  'Remove-Item -LiteralPath $env:SGE_DIR -Recurse -Force -ErrorAction SilentlyContinue',
  'if ($env:SGE_APP) { Start-Process -FilePath $env:SGE_APP }'
].join('\n')

export function uninstallerOf(execPath: string): string {
  return join(dirname(execPath), `Uninstall ${PRODUCT_NAME}.exe`)
}

export function windowsUpdateBlocker(input: { packaged: boolean; execPath: string }): UpdateBlocker | null {
  if (!input.packaged) return 'development'
  if (!existsSync(uninstallerOf(input.execPath))) return 'not-installed'
  try {
    accessSync(dirname(input.execPath), constants.W_OK)
  } catch {
    return 'not-writable'
  }
  return null
}

export function createDownloadDir(tempDir: string): string {
  return mkdtempSync(join(tempDir, DOWNLOAD_PREFIX))
}

export function removeStaleDownloads(tempDir: string): void {
  for (const entry of readdirSync(tempDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(DOWNLOAD_PREFIX)) continue
    try {
      rmSync(join(tempDir, entry.name), { recursive: true, force: true })
    } catch {
      continue
    }
  }
}

export function assertWindowsExecutable(path: string): void {
  const fd = openSync(path, 'r')
  try {
    const head = Buffer.alloc(2)
    readSync(fd, head, 0, 2, 0)
    if (head.toString('latin1') !== 'MZ') throw new Error('The download is not a Windows installer')
  } finally {
    closeSync(fd)
  }
}

export interface InstallerLaunch {
  pid: number
  installer: string
  downloadDir: string
  app: string
  failureFile: string
  waitMs?: number
}

export function installerCommand(input: InstallerLaunch, systemRoot = process.env.SystemRoot ?? 'C:\\Windows') {
  return {
    command: join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-WindowStyle',
      'Hidden',
      '-EncodedCommand',
      Buffer.from(INSTALL_SCRIPT, 'utf16le').toString('base64')
    ],
    env: {
      SGE_PID: String(input.pid),
      SGE_INSTALLER: input.installer,
      SGE_DIR: input.downloadDir,
      SGE_APP: input.app,
      SGE_FAILURE: input.failureFile,
      SGE_WAIT_MS: String(input.waitMs ?? 60_000)
    }
  }
}

export function spawnInstaller(input: InstallerLaunch): void {
  const { command, args, env } = installerCommand(input)
  const child = spawn(command, args, {
    cwd: dirname(input.downloadDir),
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, ...env }
  })
  child.unref()
}
