import { app, net } from 'electron'
import log from 'electron-log'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { pushEvent } from '../events'
import type { UpdateCapability, UpdateState } from '../../shared/update-types'
import { downloadAsset, type FetchLike } from './download'
import { bundlePathOf, createStageDir, removeAppTree, removeStaleStages, stageFromImage, updateBlocker } from './mac-bundle'
import { assertNewerVersion, assetSuffixFor, releaseApiUrl, selectMacAsset, selectWindowsAsset, type GithubRelease, type UpdateAsset } from './release'
import { spawnSwap } from './swap'
import {
  assertWindowsExecutable,
  createDownloadDir,
  removeStaleDownloads,
  spawnInstaller,
  windowsUpdateBlocker
} from './windows-installer'

const PROGRESS_INTERVAL_MS = 200
const IDLE: UpdateState = { phase: 'idle', version: null, received: 0, total: 0, installFailed: false }

export class UpdateService {
  private state: UpdateState = IDLE
  private staged: string | null = null
  private stageDir: string | null = null
  private abort: AbortController | null = null
  private readonly fetcher: FetchLike = (url, init) => net.fetch(url, init)

  constructor() {
    if (process.platform !== 'win32') return
    try {
      removeStaleDownloads(app.getPath('temp'))
    } catch (error) {
      log.warn('Could not clear old update downloads:', error)
    }
  }

  capability(): UpdateCapability {
    const blocker =
      process.platform === 'win32'
        ? windowsUpdateBlocker({ packaged: app.isPackaged, execPath: process.execPath })
        : updateBlocker({ platform: process.platform, packaged: app.isPackaged, execPath: process.execPath })
    const arch = app.runningUnderARM64Translation ? 'arm64' : process.arch
    return { supported: blocker === null, blocker, platform: process.platform, assetSuffix: assetSuffixFor(process.platform, arch) }
  }

  current(): UpdateState {
    if (existsSync(this.failureFile())) {
      rmSync(this.failureFile(), { force: true })
      log.warn('The last update could not replace the app')
      this.state = { ...this.state, installFailed: true }
    }
    return this.state
  }

  async download(version: string): Promise<UpdateState> {
    const { blocker } = this.capability()
    if (blocker) throw new Error(`The app cannot update itself here (${blocker})`)
    if (this.state.phase === 'ready' && this.state.version === version) return this.state
    if (this.state.phase !== 'idle' && this.state.phase !== 'ready') throw new Error('An update is already in progress')
    assertNewerVersion(app.getVersion(), version)

    const bundle = bundlePathOf(process.execPath)
    if (process.platform !== 'win32' && !bundle) throw new Error('The app cannot update itself here (development)')
    this.discardStage()
    const abort = new AbortController()
    this.abort = abort
    this.setState({ ...IDLE, phase: 'downloading', version })
    if (process.platform === 'win32' || !bundle) return this.downloadWindows(version, abort)
    const work = mkdtempSync(join(app.getPath('temp'), 'sge-update-'))
    try {
      const arch = app.runningUnderARM64Translation ? 'arm64' : process.arch
      const asset = selectMacAsset(await this.fetchRelease(version, abort.signal), version, arch)
      const image = join(work, 'update.dmg')
      await this.fetchAsset(asset, image, abort.signal)
      removeStaleStages(bundle)
      this.stageDir = createStageDir(bundle)
      const mountPoint = join(work, 'mount')
      mkdirSync(mountPoint)
      const staged = await stageFromImage(image, this.stageDir, mountPoint, { version, arch })
      abort.signal.throwIfAborted()
      this.staged = staged
      this.setState({ ...IDLE, phase: 'ready', version, received: asset.size, total: asset.size })
      log.info(`Update ${version} verified and ready to install`)
      return this.state
    } catch (error) {
      this.discardStage()
      this.setState(IDLE)
      if (abort.signal.aborted) return this.state
      throw error
    } finally {
      this.abort = null
      rmSync(work, { recursive: true, force: true })
    }
  }

  private async downloadWindows(version: string, abort: AbortController): Promise<UpdateState> {
    try {
      const asset = selectWindowsAsset(await this.fetchRelease(version, abort.signal), version)
      this.stageDir = createDownloadDir(app.getPath('temp'))
      const installer = join(this.stageDir, `SincroGitExclude-${version}-setup.exe`)
      await this.fetchAsset(asset, installer, abort.signal)
      assertWindowsExecutable(installer)
      abort.signal.throwIfAborted()
      this.staged = installer
      this.setState({ ...IDLE, phase: 'ready', version, received: asset.size, total: asset.size })
      log.info(`Update ${version} downloaded and verified`)
      return this.state
    } catch (error) {
      this.discardStage()
      this.setState(IDLE)
      if (abort.signal.aborted) return this.state
      throw error
    } finally {
      this.abort = null
    }
  }

  private async fetchAsset(asset: UpdateAsset, target: string, signal: AbortSignal): Promise<void> {
    const version = asset.version
    let last = 0
    await downloadAsset(this.fetcher, asset, target, signal, (received) => {
      const now = Date.now()
      if (now - last < PROGRESS_INTERVAL_MS && received < asset.size) return
      last = now
      this.setState({ ...IDLE, phase: 'downloading', version, received, total: asset.size })
    })
    this.setState({ ...IDLE, phase: 'verifying', version, received: asset.size, total: asset.size })
  }

  cancel(): UpdateState {
    this.abort?.abort()
    return this.state
  }

  install(): UpdateState {
    if (this.state.phase !== 'ready' || !this.staged) throw new Error('There is no update ready to install')
    const target = process.platform === 'win32' ? process.execPath : bundlePathOf(process.execPath)
    if (!target) throw new Error('There is no update ready to install')
    log.info(`Installing update ${this.state.version}`)
    rmSync(this.failureFile(), { force: true })
    if (process.platform === 'win32' && this.stageDir) {
      spawnInstaller({
        pid: process.pid,
        installer: this.staged,
        downloadDir: this.stageDir,
        app: target,
        failureFile: this.failureFile()
      })
    } else {
      spawnSwap({ pid: process.pid, target, staged: this.staged, failureFile: this.failureFile() })
    }
    this.setState({ ...this.state, phase: 'installing' })
    setTimeout(() => app.quit(), 300)
    return this.state
  }

  dispose(): void {
    if (this.state.phase === 'installing') return
    this.abort?.abort()
    this.discardStage()
  }

  private async fetchRelease(version: string, signal: AbortSignal): Promise<GithubRelease> {
    const response = await this.fetcher(releaseApiUrl(version), {
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      headers: { Accept: 'application/vnd.github+json' }
    })
    if (!response.ok) throw new Error(`Could not read the release (HTTP ${response.status})`)
    return (await response.json()) as GithubRelease
  }

  private failureFile(): string {
    return join(app.getPath('userData'), 'update-failed')
  }

  private discardStage(): void {
    const dir = this.stageDir
    this.stageDir = null
    this.staged = null
    if (!dir) return
    try {
      if (process.platform === 'win32') rmSync(dir, { recursive: true, force: true })
      else removeAppTree(dir)
    } catch (error) {
      log.warn('Could not remove the downloaded update:', error)
    }
  }

  private setState(state: UpdateState): void {
    this.state = state
    pushEvent('update:state', state)
  }
}
