import { describe, it, expect, vi } from 'vitest'

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

import { AutoSync, nextDelayMs, normalizeInterval, type AutoSyncDeps } from '../src/main/sync/auto-sync'
import type { IncomingChange } from '../src/main/sync/incoming'

const MIN = 60_000

function change(commits = 2): IncomingChange {
  return {
    fileId: 'f1',
    fileName: '.env',
    branch: 'deploy-laptop',
    ref: 'refs/remotes/sge/deploy-laptop',
    machineId: 'm2',
    machineName: 'laptop',
    repoPath: '/work/project-x',
    relativePath: '.env',
    commits,
    head: 'abc',
    since: '2026-12-07T08:00:00.000Z',
    updatedAt: '2026-12-07T08:00:00.000Z'
  }
}

function harness(overrides: Partial<AutoSyncDeps> = {}) {
  const timers: Array<{ fn: () => void; ms: number }> = []
  const calls: string[] = []
  const incoming: IncomingChange[][] = []
  let dataChanged = 0
  let clock = new Date('2026-12-07T08:00:00.000Z').getTime()
  const config = {
    remotes: [{ id: 'sge', url: 'git@nas:sge.git' }] as Array<{ id: string; url: string }>,
    autoIntervalMin: 15
  }
  const deps: AutoSyncDeps = {
    config: () => config,
    pull: async (id) => {
      calls.push(`pull ${id}`)
      return { created: 0, updated: 0, fastForwarded: 0, incoming: [], conflicts: [], errors: [] }
    },
    push: async (id) => {
      calls.push(`push ${id}`)
      return { pushed: 0, conflicts: [], errors: [] }
    },
    isBusyError: (e) => e instanceof Error && e.message === 'busy',
    describe: (e) => (e as Error).message,
    onStatus: () => {},
    onIncoming: (c) => incoming.push(c),
    onDataChanged: () => dataChanged++,
    now: () => new Date(clock),
    setTimer: (fn, ms) => {
      timers.push({ fn, ms })
      return timers.length as unknown as ReturnType<typeof setTimeout>
    },
    clearTimer: () => {},
    ...overrides
  }
  const auto = new AutoSync(deps)
  return {
    auto,
    timers,
    calls,
    incoming,
    config,
    data: () => dataChanged,
    advance: (minutes: number) => {
      clock += minutes * MIN
    }
  }
}

describe('nextDelayMs', () => {
  it('waits one interval while everything works', () => {
    expect(nextDelayMs(15, 0)).toBe(15 * MIN)
  })

  it('spaces retries out after failures so an unreachable remote is not hammered', () => {
    expect(nextDelayMs(15, 1)).toBe(30 * MIN)
    expect(nextDelayMs(15, 2)).toBe(60 * MIN)
    expect(nextDelayMs(15, 10)).toBe(120 * MIN)
  })

  it('never waits more than four hours, unless the interval itself is longer', () => {
    expect(nextDelayMs(60, 5)).toBe(240 * MIN)
    expect(nextDelayMs(180, 5)).toBe(240 * MIN)
  })
})

describe('normalizeInterval', () => {
  it('accepts only the intervals offered in the settings', () => {
    expect(normalizeInterval(30)).toBe(30)
    expect(normalizeInterval(0)).toBe(0)
    expect(normalizeInterval(7)).toBeNull()
    expect(normalizeInterval('15')).toBeNull()
  })
})

describe('AutoSync', () => {
  it('pulls before pushing, so shared branches are fast-forwarded before they are pushed', async () => {
    const h = harness()
    await h.auto.run()
    expect(h.calls).toEqual(['pull sge', 'push sge'])
  })

  it('does nothing and schedules nothing without remotes or with the interval off', async () => {
    const h = harness()
    h.config.autoIntervalMin = 0
    h.auto.start()
    await h.auto.run()
    expect(h.calls).toEqual([])
    expect(h.timers).toEqual([])
    expect(h.auto.getStatus()).toMatchObject({ enabled: false, nextRunAt: null })
  })

  it('reports new commits from other machines and asks the window to reload', async () => {
    const h = harness({
      pull: async () => ({ created: 0, updated: 0, fastForwarded: 0, incoming: [change()], conflicts: [], errors: [] })
    })
    await h.auto.run()
    expect(h.incoming).toEqual([[change()]])
    expect(h.data()).toBe(1)
  })

  it('stays quiet when a pull brings nothing new', async () => {
    const h = harness()
    await h.auto.run()
    expect(h.incoming).toEqual([])
    expect(h.data()).toBe(0)
  })

  it('keeps the last error of a remote and skips it until its backoff is over', async () => {
    let attempts = 0
    const h = harness({
      pull: async () => {
        attempts++
        throw new Error('Failed to connect to nas port 443')
      }
    })
    await h.auto.run()
    expect(h.auto.getStatus().remotes.sge).toMatchObject({
      failures: 1,
      lastError: 'Failed to connect to nas port 443',
      retryAfter: '2026-12-07T08:30:00.000Z'
    })
    h.advance(15)
    await h.auto.run()
    expect(attempts).toBe(1)
    h.advance(15)
    await h.auto.run()
    expect(attempts).toBe(2)
    expect(h.auto.getStatus().remotes.sge.failures).toBe(2)
  })

  it('keeps syncing the other remotes when one cannot be reached', async () => {
    const h = harness({
      pull: async (id) => {
        h.calls.push(`pull ${id}`)
        if (id === 'team') throw new Error('VPN is off')
        return { created: 0, updated: 0, fastForwarded: 0, incoming: [], conflicts: [], errors: [] }
      }
    })
    h.config.remotes = [
      { id: 'team', url: 'git@team:sge.git' },
      { id: 'sge', url: 'git@nas:sge.git' }
    ]
    await h.auto.run()
    h.advance(15)
    await h.auto.run()
    expect(h.calls).toEqual(['pull team', 'pull sge', 'push sge', 'pull sge', 'push sge'])
    expect(h.auto.getStatus().remotes.sge.lastError).toBeNull()
    expect(h.auto.getStatus().remotes.team.lastError).toBe('VPN is off')
  })

  it('forgets the status of a remote once it is removed', async () => {
    const h = harness()
    await h.auto.run()
    h.config.remotes = []
    h.auto.reschedule()
    expect(h.auto.getStatus().remotes).toEqual({})
  })

  it('retries every remote right away after waking from sleep', async () => {
    let fail = true
    const h = harness({
      pull: async () => {
        if (fail) throw new Error('offline')
        return { created: 0, updated: 0, fastForwarded: 0, incoming: [], conflicts: [], errors: [] }
      }
    })
    await h.auto.run()
    fail = false
    h.auto.onResume()
    await h.auto.run()
    expect(h.auto.getStatus().remotes.sge).toMatchObject({ failures: 0, lastError: null, retryAfter: null })
  })

  it('does not push when the pull failed', async () => {
    const h = harness({
      pull: async () => {
        throw new Error('offline')
      }
    })
    await h.auto.run()
    expect(h.calls).toEqual([])
  })

  it('clears the error after the next good run', async () => {
    let fail = true
    const h = harness({
      pull: async () => {
        if (fail) throw new Error('offline')
        return { created: 0, updated: 0, fastForwarded: 0, incoming: [], conflicts: [], errors: [] }
      }
    })
    await h.auto.run()
    fail = false
    h.advance(30)
    await h.auto.run()
    expect(h.auto.getStatus().remotes.sge).toMatchObject({ failures: 0, lastError: null })
    expect(h.timers.at(-1)!.ms).toBe(15 * MIN)
  })

  it('retries a minute later without counting a failure when a manual sync is running', async () => {
    const h = harness({
      pull: async () => {
        throw new Error('busy')
      }
    })
    await h.auto.run()
    expect(h.auto.getStatus().remotes.sge).toMatchObject({ failures: 0, lastError: null })
    expect(h.timers.at(-1)!.ms).toBe(MIN)
  })

  it('counts conflicts and per-file errors of the last run so the settings can show them', async () => {
    const h = harness({
      push: async () => ({ pushed: 1, conflicts: [{}], errors: [{}, {}] })
    })
    await h.auto.run()
    expect(h.auto.getStatus().remotes.sge.lastIssues).toBe(3)
  })

  it('runs soon after the app starts and after waking from sleep', () => {
    const h = harness()
    h.auto.start()
    h.auto.onResume()
    expect(h.timers.map((t) => t.ms)).toEqual([30_000, 15_000])
  })

  it('stops scheduling after dispose', () => {
    const h = harness()
    h.auto.dispose()
    h.auto.start()
    expect(h.timers).toEqual([])
  })
})
