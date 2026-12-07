import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { join } from 'path'

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

import { execGit } from '../src/main/git/git-exec'
import {
  detectIncoming,
  IncomingStore,
  incomingNotificationText,
  isMergedInto,
  type IncomingChange,
  type RemoteDeploymentInfo
} from '../src/main/sync/incoming'
import { createFixture, createInternalRepo, git, writeFile, type Fixture } from './helpers/git-fixture'

let fx: Fixture

beforeEach(() => {
  fx = createFixture()
})

afterEach(() => fx.cleanup())

const laptop: RemoteDeploymentInfo = {
  branch: 'deploy-laptop',
  machineId: 'm2',
  machineName: 'laptop',
  repoPath: '/work/project-x',
  relativePath: '.env'
}

async function remoteCommit(branch: string, content: string, from?: string): Promise<string> {
  const start = from ?? `refs/remotes/sge/${branch}`
  await git(fx.repo, 'checkout', '-q', '--detach', start)
  writeFile(fx.repo, 'content', content)
  await execGit(['add', '-A'], { cwd: fx.repo })
  await git(fx.repo, 'commit', '-q', '-m', content)
  const hash = await git(fx.repo, 'rev-parse', 'HEAD')
  await git(fx.repo, 'update-ref', `refs/remotes/sge/${branch}`, hash)
  await git(fx.repo, 'checkout', '-q', 'master')
  return hash
}

async function remoteHeads(): Promise<Map<string, string>> {
  const raw = await git(fx.repo, 'for-each-ref', '--format=%(refname:lstrip=3) %(objectname)', 'refs/remotes/sge/')
  return new Map(raw.split('\n').filter(Boolean).map((line) => line.split(' ') as [string, string]))
}

function detect(before: Map<string, string>, after: Map<string, string>, deployments = new Map([[laptop.branch, laptop]])) {
  return detectIncoming({
    repo: fx.repo,
    fileId: 'f1',
    fileName: '.env',
    before,
    after,
    deployments,
    now: '2026-12-07T08:00:00.000Z'
  })
}

describe('detectIncoming', () => {
  it('counts the commits a pull brought on a deployment of another machine', async () => {
    await createInternalRepo(fx.repo, { content: 'A=1\n' }, 'deploy-mine')
    await remoteCommit('deploy-laptop', 'A=2\n', 'master')
    const before = await remoteHeads()
    await remoteCommit('deploy-laptop', 'A=3\n')
    await remoteCommit('deploy-laptop', 'A=4\n')

    const [found] = await detect(before, await remoteHeads())

    expect(found).toMatchObject({ fileId: 'f1', branch: 'deploy-laptop', machineName: 'laptop', commits: 2 })
    expect(found.ref).toBe('refs/remotes/sge/deploy-laptop')
  })

  it('reports a deployment that appeared on another machine with the commits this machine lacks', async () => {
    await createInternalRepo(fx.repo, { content: 'A=1\n' }, 'deploy-mine')
    await remoteCommit('deploy-laptop', 'A=2\n', 'master')

    const [found] = await detect(new Map(), await remoteHeads())

    expect(found.commits).toBe(1)
  })

  it('ignores branches that are not deployments of other machines, such as this machine own pushed branches', async () => {
    await createInternalRepo(fx.repo, { content: 'A=1\n' }, 'deploy-mine')
    await remoteCommit('deploy-mine', 'A=2\n', 'deploy-mine')

    expect(await detect(new Map(), await remoteHeads())).toEqual([])
  })

  it('ignores commits this machine already has in one of its branches', async () => {
    const shared = await createInternalRepo(fx.repo, { content: 'A=1\n' }, 'deploy-mine')
    await git(fx.repo, 'update-ref', 'refs/remotes/sge/deploy-laptop', shared)

    expect(await detect(new Map(), await remoteHeads())).toEqual([])
  })
})

describe('isMergedInto', () => {
  it('treats a notice as handled once a local deployment merged that commit', async () => {
    await createInternalRepo(fx.repo, { content: 'A=1\n' }, 'deploy-mine')
    const theirs = await remoteCommit('deploy-laptop', 'A=2\n', 'master')
    expect(await isMergedInto(fx.repo, theirs, ['deploy-mine'])).toBe(false)

    await git(fx.repo, 'checkout', '-q', 'deploy-mine')
    await git(fx.repo, 'merge', '-q', '--no-edit', theirs)
    await git(fx.repo, 'checkout', '-q', 'master')

    expect(await isMergedInto(fx.repo, theirs, ['deploy-mine'])).toBe(true)
  })
})

describe('IncomingStore', () => {
  function sample(commits: number, head: string, since: string): IncomingChange {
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
      head,
      since,
      updatedAt: since
    }
  }

  it('adds up commits from several pulls until the person deals with them, keeping when it started', () => {
    const store = new IncomingStore(join(fx.root, 'incoming.json'))
    store.record([sample(2, 'h1', '2026-12-07T08:00:00Z')])
    const [merged] = store.record([sample(1, 'h2', '2026-12-07T09:00:00Z')])
    expect(merged).toMatchObject({ commits: 3, head: 'h2', since: '2026-12-07T08:00:00Z', updatedAt: '2026-12-07T09:00:00Z' })
  })

  it('dismisses one branch or every notice of a file', () => {
    const store = new IncomingStore(join(fx.root, 'incoming.json'))
    store.record([sample(1, 'h1', 'now'), { ...sample(1, 'h3', 'now'), branch: 'deploy-desktop' }])
    expect(store.dismiss('f1', 'deploy-laptop')).toBe(true)
    expect(store.read().map((c) => c.branch)).toEqual(['deploy-desktop'])
    expect(store.dismiss('f1')).toBe(true)
    expect(store.read()).toEqual([])
    expect(store.dismiss('f1')).toBe(false)
  })

  it('starts empty when the file is missing or damaged', () => {
    const path = join(fx.root, 'incoming.json')
    expect(new IncomingStore(path).read()).toEqual([])
    writeFile(fx.root, 'incoming.json', '{not json')
    expect(new IncomingStore(path).read()).toEqual([])
  })
})

describe('incomingNotificationText', () => {
  const one: IncomingChange = {
    fileId: 'f1',
    fileName: '.env',
    branch: 'b',
    ref: 'r',
    machineId: 'm',
    machineName: 'laptop',
    repoPath: '/p',
    relativePath: '.env',
    commits: 2,
    head: 'h',
    since: 's',
    updatedAt: 's'
  }

  it('names the machine and the file when there is a single notice', () => {
    expect(incomingNotificationText([one], 'es-ES')).toBe('2 commits nuevos de laptop para .env')
    expect(incomingNotificationText([{ ...one, commits: 1 }], 'en-US')).toBe('1 new commit from laptop for .env')
  })

  it('counts files when several arrive at once', () => {
    expect(incomingNotificationText([one, { ...one, fileId: 'f2' }], 'es')).toBe(
      'Hay cambios nuevos de otras máquinas en 2 ficheros'
    )
  })
})
