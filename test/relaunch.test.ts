import { describe, it, expect, afterEach } from 'vitest'
import { spawn, spawnSync } from 'child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { reopenArguments } from '../src/main/relaunch'
import { describeError } from '../src/main/utils/errors'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function fakeOpener(): { opener: string; log: string } {
  const dir = mkdtempSync(join(tmpdir(), 'sge-relaunch-'))
  dirs.push(dir)
  const log = join(dir, 'opened')
  const opener = join(dir, 'open')
  writeFileSync(opener, `#!/bin/sh\nprintf '%s\\n' "$@" > "${log}"\n`)
  chmodSync(opener, 0o755)
  return { opener, log }
}

describe.skipIf(process.platform === 'win32')('reopen through LaunchServices', () => {
  it('waits for the old process to exit before opening the bundle as a new instance', async () => {
    const { opener, log } = fakeOpener()
    const oldApp = spawn('/bin/sh', ['-c', 'sleep 0.6'])
    const reopen = spawn('/bin/sh', reopenArguments(oldApp.pid!, '/Applications/My App.app', opener))

    await new Promise((r) => setTimeout(r, 250))
    expect(existsSync(log)).toBe(false)

    await new Promise((r) => reopen.on('exit', r))
    expect(readFileSync(log, 'utf-8')).toBe('-n\n/Applications/My App.app\n')
  })

  it('opens the bundle at once when the old process is already gone', () => {
    const { opener, log } = fakeOpener()
    const gone = spawnSync('/bin/sh', ['-c', 'exit 0'])
    spawnSync('/bin/sh', reopenArguments(gone.pid, '/Applications/SincroGitExclude.app', opener))
    expect(readFileSync(log, 'utf-8')).toBe('-n\n/Applications/SincroGitExclude.app\n')
  })
})

describe('describeError on connection failures', () => {
  const refused =
    "git ls-remote failed (128): fatal: unable to access 'https://nas.local/sge.git/': Failed to connect to nas.local port 443 after 2 ms: Couldn't connect to server"

  it('points to the macOS Local Network permission when a connection fails instantly', () => {
    expect(describeError(new Error(refused), 'darwin')).toContain('Privacy & Security → Local Network')
  })

  it('keeps the message as it is on other systems, where that permission does not exist', () => {
    expect(describeError(new Error(refused), 'linux')).toBe(refused)
  })
})
