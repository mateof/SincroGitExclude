import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs'
import { join, dirname, basename, resolve } from 'path'
import { homedir } from 'os'
import { execFileSync } from 'child_process'
import log from 'electron-log'

export interface ExcludeEntry {
  pattern: string
  managedByApp: boolean
  deploymentId: string | null
  lineNumber: number
  rawLine: string
}

function findGitBinary(): string {
  if (process.platform === 'darwin') {
    const candidates = [
      '/opt/homebrew/bin/git',
      '/usr/local/bin/git',
      '/usr/bin/git'
    ]
    for (const p of candidates) {
      if (existsSync(p)) return p
    }
  }
  return 'git'
}

export class GitExcludeService {
  getExcludePath(repoPath: string): string {
    try {
      const resolved = execFileSync(findGitBinary(), ['rev-parse', '--git-path', 'info/exclude'], {
        cwd: repoPath,
        encoding: 'utf-8',
        timeout: 5000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
      }).trim()
      if (resolved) return resolve(repoPath, resolved)
    } catch {
      return join(repoPath, '.git', 'info', 'exclude')
    }
    return join(repoPath, '.git', 'info', 'exclude')
  }

  isGitRepo(repoPath: string): boolean {
    return existsSync(join(repoPath, '.git'))
  }

  requireGitRepo(repoPath: string): void {
    if (!this.isGitRepo(repoPath)) {
      throw new Error(`${repoPath} is not a git repository, so it has no exclude or .gitignore to edit`)
    }
  }

  async isExcluded(repoPath: string, fileRelativePath: string): Promise<boolean> {
    if (!this.isGitRepo(repoPath)) return false
    const excludePath = this.getExcludePath(repoPath)
    if (!existsSync(excludePath)) return false

    const content = readFileSync(excludePath, 'utf-8')
    const normalized = fileRelativePath.replace(/\\/g, '/')
    return content.split('\n').some((line) => {
      const trimmed = line.trim()
      return trimmed === normalized || trimmed === '/' + normalized
    })
  }

  async addExclusion(
    repoPath: string,
    fileRelativePath: string,
    deploymentId?: string
  ): Promise<void> {
    this.requireGitRepo(repoPath)
    const excludePath = this.getExcludePath(repoPath)
    const normalized = fileRelativePath.replace(/\\/g, '/')

    // Check if already excluded
    if (await this.isExcluded(repoPath, fileRelativePath)) {
      return
    }

    mkdirSync(dirname(excludePath), { recursive: true })

    let content = ''
    if (existsSync(excludePath)) {
      content = readFileSync(excludePath, 'utf-8')
    }

    if (content.length > 0 && !content.endsWith('\n')) {
      content += '\n'
    }

    const marker = deploymentId
      ? `# SincroGitExclude [${deploymentId}]`
      : '# SincroGitExclude managed'

    content += `${marker}\n${normalized}\n`
    writeFileSync(excludePath, content, 'utf-8')
    log.info(`Added exclusion for ${normalized} in ${repoPath}`)
  }

  listEntries(repoPath: string): ExcludeEntry[] {
    if (!this.isGitRepo(repoPath)) return []
    const excludePath = this.getExcludePath(repoPath)
    if (!existsSync(excludePath)) return []

    const content = readFileSync(excludePath, 'utf-8')
    const lines = content.split('\n')
    const entries: ExcludeEntry[] = []
    let pendingMarker: { managedByApp: true; deploymentId: string | null } | null = null

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i]
      const trimmed = raw.trim()
      if (!trimmed) {
        pendingMarker = null
        continue
      }
      if (trimmed.startsWith('#')) {
        // Match "# SincroGitExclude [<id>]" or "# SincroGitExclude managed"
        const idMatch = trimmed.match(/^# SincroGitExclude \[(.+?)\]\s*$/)
        if (idMatch) {
          pendingMarker = { managedByApp: true, deploymentId: idMatch[1] }
        } else if (trimmed === '# SincroGitExclude managed') {
          pendingMarker = { managedByApp: true, deploymentId: null }
        } else {
          pendingMarker = null
        }
        continue
      }
      entries.push({
        pattern: trimmed,
        managedByApp: pendingMarker?.managedByApp ?? false,
        deploymentId: pendingMarker?.deploymentId ?? null,
        lineNumber: i,
        rawLine: raw
      })
      pendingMarker = null
    }

    return entries
  }

  async addManualExclusion(repoPath: string, pattern: string): Promise<void> {
    const trimmed = pattern.trim()
    if (!trimmed) throw new Error('Pattern cannot be empty')
    if (trimmed.includes('\n')) throw new Error('Pattern cannot contain newlines')
    this.requireGitRepo(repoPath)

    const excludePath = this.getExcludePath(repoPath)
    mkdirSync(dirname(excludePath), { recursive: true })

    let content = ''
    if (existsSync(excludePath)) {
      content = readFileSync(excludePath, 'utf-8')
    }
    if (content.length > 0 && !content.endsWith('\n')) {
      content += '\n'
    }
    content += `# SincroGitExclude [manual]\n${trimmed}\n`
    writeFileSync(excludePath, content, 'utf-8')
    log.info(`Added manual exclusion ${trimmed} in ${repoPath}`)
  }

  async removeExclusionByLine(
    repoPath: string,
    lineNumber: number,
    expectedPattern: string
  ): Promise<void> {
    const excludePath = this.getExcludePath(repoPath)
    if (!existsSync(excludePath)) return

    const content = readFileSync(excludePath, 'utf-8')
    const lines = content.split('\n')

    if (lineNumber < 0 || lineNumber >= lines.length) {
      throw new Error('Exclude file changed externally — line out of range')
    }
    if (lines[lineNumber].trim() !== expectedPattern.trim()) {
      throw new Error('Exclude file changed externally — pattern mismatch')
    }

    const toRemove = new Set<number>([lineNumber])
    // Remove preceding SincroGitExclude marker if present
    if (lineNumber > 0 && lines[lineNumber - 1].trim().startsWith('# SincroGitExclude')) {
      toRemove.add(lineNumber - 1)
    }

    const filtered = lines.filter((_, i) => !toRemove.has(i))
    writeFileSync(excludePath, filtered.join('\n'), 'utf-8')
    log.info(`Removed exclusion at line ${lineNumber} (${expectedPattern}) from ${repoPath}`)
  }

  async removeExclusion(
    repoPath: string,
    fileRelativePath: string,
    deploymentId?: string
  ): Promise<void> {
    if (!this.isGitRepo(repoPath)) return
    const excludePath = this.getExcludePath(repoPath)
    if (!existsSync(excludePath)) return

    const content = readFileSync(excludePath, 'utf-8')
    const normalized = fileRelativePath.replace(/\\/g, '/')
    const lines = content.split('\n')
    const filtered: string[] = []

    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim()

      // Skip our marker comment + the pattern line
      if (
        trimmed.startsWith('# SincroGitExclude') &&
        i + 1 < lines.length &&
        (lines[i + 1].trim() === normalized || lines[i + 1].trim() === '/' + normalized)
      ) {
        i++ // Skip the pattern line too
        continue
      }

      // Skip standalone pattern matches (without marker)
      if (trimmed === normalized || trimmed === '/' + normalized) {
        continue
      }

      filtered.push(lines[i])
    }

    writeFileSync(excludePath, filtered.join('\n'), 'utf-8')
    log.info(`Removed exclusion for ${normalized} from ${repoPath}`)
  }

  async addExclusions(
    repoPath: string,
    filePaths: string[],
    deploymentId: string
  ): Promise<void> {
    for (const fp of filePaths) {
      await this.addExclusion(repoPath, fp, deploymentId)
    }
  }

  async removeExclusions(
    repoPath: string,
    filePaths: string[],
    deploymentId: string
  ): Promise<void> {
    for (const fp of filePaths) {
      await this.removeExclusion(repoPath, fp, deploymentId)
    }
  }

  // --- .gitignore methods ---

  isInGitIgnore(repoPath: string, fileRelativePath: string): boolean {
    const gitignorePath = join(repoPath, '.gitignore')
    if (!existsSync(gitignorePath)) return false

    const content = readFileSync(gitignorePath, 'utf-8')
    const normalized = fileRelativePath.replace(/\\/g, '/').replace(/^\/+/, '')

    return content.split('\n').some((line) => {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('!')) return false
      const clean = trimmed.replace(/^\/+/, '').replace(/\/+$/, '')
      const normalClean = normalized.replace(/\/+$/, '')
      return clean === normalClean
    })
  }

  addToGitIgnore(
    repoPath: string,
    fileRelativePath: string,
    deploymentId?: string
  ): void {
    this.requireGitRepo(repoPath)
    const gitignorePath = join(repoPath, '.gitignore')
    const normalized = fileRelativePath.replace(/\\/g, '/')

    if (this.isInGitIgnore(repoPath, fileRelativePath)) return

    let content = ''
    if (existsSync(gitignorePath)) {
      content = readFileSync(gitignorePath, 'utf-8')
    }

    if (content.length > 0 && !content.endsWith('\n')) {
      content += '\n'
    }

    const marker = deploymentId
      ? `# SincroGitExclude [${deploymentId}]`
      : '# SincroGitExclude managed'

    content += `${marker}\n${normalized}\n`
    writeFileSync(gitignorePath, content, 'utf-8')
    log.info(`Added ${normalized} to .gitignore in ${repoPath}`)
  }

  removeFromGitIgnore(
    repoPath: string,
    fileRelativePath: string
  ): void {
    const gitignorePath = join(repoPath, '.gitignore')
    if (!existsSync(gitignorePath)) return

    const content = readFileSync(gitignorePath, 'utf-8')
    const normalized = fileRelativePath.replace(/\\/g, '/').replace(/^\/+/, '')
    const lines = content.split('\n')
    const filtered: string[] = []

    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim()

      // Skip our marker comment + the pattern line
      if (
        trimmed.startsWith('# SincroGitExclude') &&
        i + 1 < lines.length
      ) {
        const nextClean = lines[i + 1].trim().replace(/^\/+/, '').replace(/\/+$/, '')
        const normalClean = normalized.replace(/\/+$/, '')
        if (nextClean === normalClean) {
          i++ // Skip the pattern line too
          continue
        }
      }

      // Skip standalone pattern matches (without marker)
      const lineClean = trimmed.replace(/^\/+/, '').replace(/\/+$/, '')
      const normalClean = normalized.replace(/\/+$/, '')
      if (lineClean === normalClean && !trimmed.startsWith('#')) {
        continue
      }

      filtered.push(lines[i])
    }

    writeFileSync(gitignorePath, filtered.join('\n'), 'utf-8')
    log.info(`Removed ${normalized} from .gitignore in ${repoPath}`)
  }

  private getGlobalExcludePath(): string | null {
    // Try git config first (works cross-platform, git expands ~ on all OS)
    try {
      const result = execFileSync(findGitBinary(), ['config', '--global', 'core.excludesFile'], {
        encoding: 'utf-8',
        timeout: 5000
      }).trim()
      if (result) {
        // Expand ~ manually in case git doesn't (some Windows builds)
        const expanded = result.startsWith('~')
          ? join(homedir(), result.slice(1))
          : result
        if (existsSync(expanded)) return expanded
      }
    } catch {
      // Not configured — fall through to defaults
    }

    // XDG default (works on Linux, macOS, and Windows)
    const xdgDefault = join(homedir(), '.config', 'git', 'ignore')
    if (existsSync(xdgDefault)) return xdgDefault

    return null
  }

  async isGloballyExcluded(fileRelativePath: string): Promise<boolean> {
    const globalPath = this.getGlobalExcludePath()
    if (!globalPath) return false

    try {
      const content = readFileSync(globalPath, 'utf-8')
      const normalized = fileRelativePath.replace(/\\/g, '/')
      const fileName = basename(normalized)

      return content.split('\n').some((line) => {
        const trimmed = line.trim()
        // Skip comments and empty lines
        if (!trimmed || trimmed.startsWith('#')) return false
        // Remove leading / or ! (negation not fully supported, just skip)
        if (trimmed.startsWith('!')) return false
        const pattern = trimmed.replace(/^\/+/, '')

        // Exact match against filename or full relative path
        if (pattern === fileName || pattern === normalized) return true

        // Glob pattern matching (e.g. *.env, *.log, .env*)
        const regex = new RegExp(
          '^' +
            pattern
              .replace(/[.+^${}()|[\]\\]/g, '\\$&')
              .replace(/\*/g, '.*')
              .replace(/\?/g, '.') +
            '$'
        )
        return regex.test(fileName) || regex.test(normalized)
      })
    } catch (err) {
      log.warn('Could not read global exclude file:', err)
      return false
    }
  }
}
