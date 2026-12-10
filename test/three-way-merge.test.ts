import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { execGit } from '../src/main/git/git-exec'
import {
  commitMerge,
  hasConflictMarkers,
  listTree,
  planMerge,
  resolvePlan,
  type MergePlan,
  type Resolution
} from '../src/main/git/three-way-merge'
import { createFixture, createInternalRepo, git, writeFile, type Fixture } from './helpers/git-fixture'

const LABELS = { ours: 'this machine', theirs: 'laptop' }

let fx: Fixture

beforeEach(() => {
  fx = createFixture()
})

afterEach(() => fx.cleanup())

async function commitOn(branch: string, files: Record<string, string | null>, message = 'change'): Promise<string> {
  await git(fx.repo, 'checkout', '-q', branch)
  for (const [path, content] of Object.entries(files)) {
    if (content === null) await git(fx.repo, 'rm', '-q', path)
    else writeFile(fx.repo, path, content)
  }
  await execGit(['add', '-A'], { cwd: fx.repo })
  await git(fx.repo, 'commit', '-q', '-m', message)
  return git(fx.repo, 'rev-parse', 'HEAD')
}

async function twoMachines(files: Record<string, string>): Promise<void> {
  await createInternalRepo(fx.repo, files, 'deploy-mine')
  await git(fx.repo, 'branch', 'deploy-theirs', 'deploy-mine')
}

function byPath(plan: MergePlan, path: string) {
  const file = plan.files.find((f) => f.path === path)
  if (!file) throw new Error(`missing ${path}`)
  return file
}

async function show(rev: string, path: string): Promise<string> {
  return (await execGit(['show', `${rev}:${path}`], { cwd: fx.repo })).stdout.toString('utf-8')
}

describe('planMerge', () => {
  it('merges edits to different lines of the same .env without conflicts', async () => {
    await twoMachines({ '.env': 'A=1\nB=1\nC=1\n' })
    await commitOn('deploy-mine', { '.env': 'A=2\nB=1\nC=1\n' })
    await commitOn('deploy-theirs', { '.env': 'A=1\nB=1\nC=3\n' })

    const plan = await planMerge(fx.repo, 'deploy-mine', 'deploy-theirs', LABELS)

    expect(byPath(plan, '.env').status).toBe('merged')
    expect(byPath(plan, '.env').result!.toString()).toBe('A=2\nB=1\nC=3\n')
  })

  it('reports a content conflict with labelled markers when both sides change the same line', async () => {
    await twoMachines({ '.env': 'TOKEN=old\n' })
    await commitOn('deploy-mine', { '.env': 'TOKEN=mine\n' })
    await commitOn('deploy-theirs', { '.env': 'TOKEN=theirs\n' })

    const file = byPath(await planMerge(fx.repo, 'deploy-mine', 'deploy-theirs', LABELS), '.env')

    expect(file.status).toBe('conflict')
    expect(file.conflict).toBe('content')
    const text = file.result!.toString()
    expect(text).toContain('<<<<<<< this machine')
    expect(text).toContain('>>>>>>> laptop')
    expect(hasConflictMarkers(text)).toBe(true)
  })

  it('takes the side that changed when only one machine touched a file', async () => {
    await twoMachines({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
    await commitOn('deploy-mine', { 'a.txt': 'a mine\n' })
    await commitOn('deploy-theirs', { 'b.txt': 'b theirs\n', 'c.txt': 'new\n' })

    const plan = await planMerge(fx.repo, 'deploy-mine', 'deploy-theirs', LABELS)

    expect(byPath(plan, 'a.txt').status).toBe('ours')
    expect(byPath(plan, 'b.txt').status).toBe('theirs')
    expect(byPath(plan, 'c.txt').status).toBe('theirs')
    expect(plan.files.some((f) => f.status === 'conflict')).toBe(false)
  })

  it('flags a file deleted on one machine and edited on the other as a conflict', async () => {
    await twoMachines({ 'a.txt': 'a\n', 'keep.txt': 'k\n' })
    await commitOn('deploy-mine', { 'a.txt': null })
    await commitOn('deploy-theirs', { 'a.txt': 'edited\n' })

    const file = byPath(await planMerge(fx.repo, 'deploy-mine', 'deploy-theirs', LABELS), 'a.txt')

    expect(file.status).toBe('conflict')
    expect(file.conflict).toBe('deletedByUs')
  })

  it('never tries a text merge on binary files changed on both sides', async () => {
    await twoMachines({ 'key.bin': 'x\0base' })
    await commitOn('deploy-mine', { 'key.bin': 'x\0mine' })
    await commitOn('deploy-theirs', { 'key.bin': 'x\0theirs' })

    const file = byPath(await planMerge(fx.repo, 'deploy-mine', 'deploy-theirs', LABELS), 'key.bin')

    expect(file.conflict).toBe('binary')
    expect(file.binary).toBe(true)
  })

  it('says there is nothing to bring when the other commit is already part of this history', async () => {
    await twoMachines({ '.env': 'A=1\n' })
    const plan = await planMerge(fx.repo, 'deploy-mine', 'deploy-theirs', LABELS)
    expect(plan.upToDate).toBe(true)
  })

  it('detects a fast-forward when this deployment has nothing new', async () => {
    await twoMachines({ '.env': 'A=1\n' })
    await commitOn('deploy-theirs', { '.env': 'A=2\n' })
    const plan = await planMerge(fx.repo, 'deploy-mine', 'deploy-theirs', LABELS)
    expect(plan.fastForward).toBe(true)
    expect(byPath(plan, '.env').status).toBe('theirs')
  })
})

describe('resolvePlan', () => {
  async function conflicted(): Promise<MergePlan> {
    await twoMachines({ '.env': 'TOKEN=old\n' })
    await commitOn('deploy-mine', { '.env': 'TOKEN=mine\n' })
    await commitOn('deploy-theirs', { '.env': 'TOKEN=theirs\n' })
    return planMerge(fx.repo, 'deploy-mine', 'deploy-theirs', LABELS)
  }

  it('refuses to finish while a conflict has no resolution', async () => {
    const plan = await conflicted()
    expect(() => resolvePlan(plan, new Map())).toThrow(/Resolve the conflicts first: \.env/)
  })

  it('refuses a resolution that still contains conflict markers', async () => {
    const plan = await conflicted()
    const resolutions = new Map<string, Resolution>([['.env', { content: byPath(plan, '.env').result! }]])
    expect(() => resolvePlan(plan, resolutions)).toThrow(/conflict markers/)
  })

  it('refuses resolutions for files that are not in the merge', async () => {
    const plan = await conflicted()
    const resolutions = new Map<string, Resolution>([
      ['.env', { take: 'ours' }],
      ['other.txt', { take: 'theirs' }]
    ])
    expect(() => resolvePlan(plan, resolutions)).toThrow(/not part of the merge: other\.txt/)
  })

  it('accepts taking one side or writing the content by hand', async () => {
    const plan = await conflicted()
    expect(resolvePlan(plan, new Map([['.env', { take: 'theirs' }]])).get('.env')!.toString()).toBe('TOKEN=theirs\n')
    expect(
      resolvePlan(plan, new Map([['.env', { content: Buffer.from('TOKEN=both\n') }]])).get('.env')!.toString()
    ).toBe('TOKEN=both\n')
  })
})

describe('commitMerge', () => {
  it('records both parents so the next merge starts from the merged state', async () => {
    await twoMachines({ '.env': 'A=1\nM=0\nB=1\n' })
    await commitOn('deploy-mine', { '.env': 'A=2\nM=0\nB=1\n' })
    const theirs = await commitOn('deploy-theirs', { '.env': 'A=1\nM=0\nB=3\n' })
    await git(fx.repo, 'checkout', '-q', 'master')

    const plan = await planMerge(fx.repo, 'deploy-mine', 'deploy-theirs', LABELS)
    const { commit, changed } = await commitMerge(fx.repo, 'deploy-mine', plan, resolvePlan(plan, new Map()), 'merge')

    expect(changed).toEqual(['.env'])
    expect(await git(fx.repo, 'rev-parse', 'deploy-mine')).toBe(commit)
    expect((await git(fx.repo, 'rev-list', '--parents', '-n', '1', commit)).split(' ')).toEqual([commit, plan.ours, theirs])
    expect(await show(commit, '.env')).toBe('A=2\nM=0\nB=3\n')

    await commitOn('deploy-mine', { '.env': 'A=9\nM=0\nB=3\n' })
    const again = await planMerge(fx.repo, 'deploy-mine', 'deploy-theirs', LABELS)
    expect(again.upToDate).toBe(true)
  })

  it('does not bring the same conflict back after the other machine keeps working', async () => {
    await twoMachines({ '.env': 'TOKEN=old\nM=0\nX=1\n' })
    await commitOn('deploy-mine', { '.env': 'TOKEN=mine\nM=0\nX=1\n' })
    await commitOn('deploy-theirs', { '.env': 'TOKEN=theirs\nM=0\nX=1\n' })
    await git(fx.repo, 'checkout', '-q', 'master')
    const first = await planMerge(fx.repo, 'deploy-mine', 'deploy-theirs', LABELS)
    await commitMerge(fx.repo, 'deploy-mine', first, resolvePlan(first, new Map([['.env', { take: 'ours' }]])), 'merge')

    await commitOn('deploy-theirs', { '.env': 'TOKEN=theirs\nM=0\nX=2\n' })
    const second = await planMerge(fx.repo, 'deploy-mine', 'deploy-theirs', LABELS)

    expect(byPath(second, '.env').status).toBe('merged')
    expect(byPath(second, '.env').result!.toString()).toBe('TOKEN=mine\nM=0\nX=2\n')
  })

  it('removes files deleted by the merge and keeps the rest of the tree', async () => {
    await twoMachines({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
    await commitOn('deploy-mine', { 'b.txt': 'b2\n' })
    await commitOn('deploy-theirs', { 'a.txt': null })
    await git(fx.repo, 'checkout', '-q', 'master')

    const plan = await planMerge(fx.repo, 'deploy-mine', 'deploy-theirs', LABELS)
    const { commit, removed } = await commitMerge(fx.repo, 'deploy-mine', plan, resolvePlan(plan, new Map()), 'merge')

    expect(removed).toEqual(['a.txt'])
    expect([...(await listTree(fx.repo, commit)).keys()]).toEqual(['b.txt'])
  })

  it('refuses to move the branch when it changed after the preview', async () => {
    await twoMachines({ '.env': 'A=1\n' })
    await commitOn('deploy-theirs', { '.env': 'A=2\n' })
    const plan = await planMerge(fx.repo, 'deploy-mine', 'deploy-theirs', LABELS)
    await commitOn('deploy-mine', { 'late.txt': 'x\n' })
    await git(fx.repo, 'checkout', '-q', 'master')

    await expect(commitMerge(fx.repo, 'deploy-mine', plan, resolvePlan(plan, new Map()), 'merge')).rejects.toThrow()
  })
})
