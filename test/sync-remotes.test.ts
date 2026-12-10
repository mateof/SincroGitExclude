import { describe, it, expect, vi } from 'vitest'
import { join } from 'path'

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('electron', async () => {
  const { tmpdir } = await import('os')
  return { app: { getPath: () => tmpdir() } }
})

import {
  FIRST_REMOTE_ID,
  metaRepoFor,
  newRemoteId,
  parseSyncConfig,
  remoteNameFromUrl,
  resolveRemoteId,
  type SyncConfig
} from '../src/main/sync/sync-config'
import { metaDeployments, type DeploymentRow } from '../src/main/sync/sync-engine'
import { describeSyncDestination } from '../src/main/sync/sync-approval'

const BASE: SyncConfig = {
  machineId: 'machine-1',
  machineName: 'mac',
  remotes: [],
  defaultRemoteId: FIRST_REMOTE_ID,
  autoIntervalMin: 15
}

describe('parseSyncConfig', () => {
  it('turns the single remote of older versions into the first remote, keeping its history', () => {
    const config = parseSyncConfig(
      {
        remoteUrl: 'https://gitea.example.com/me/SincroGitExcludeData.git',
        machineId: 'abc',
        machineName: 'MacPro',
        lastPushAt: '2026-12-07T07:50:25.000Z',
        lastPullAt: null
      },
      BASE
    )
    expect(config.remotes).toEqual([
      {
        id: FIRST_REMOTE_ID,
        name: 'SincroGitExcludeData',
        url: 'https://gitea.example.com/me/SincroGitExcludeData.git',
        lastPushAt: '2026-12-07T07:50:25.000Z',
        lastPullAt: null
      }
    ])
    expect(config).toMatchObject({ machineId: 'abc', machineName: 'MacPro', defaultRemoteId: FIRST_REMOTE_ID })
  })

  it('starts without remotes when an older version had no URL configured', () => {
    expect(parseSyncConfig({ remoteUrl: '' }, BASE).remotes).toEqual([])
  })

  it('keeps the first remote id for files of older versions, so they sync once a remote is added', () => {
    expect(parseSyncConfig({}, BASE).defaultRemoteId).toBe(FIRST_REMOTE_ID)
    expect(newRemoteId([])).toBe(FIRST_REMOTE_ID)
  })

  it('drops remotes with unsafe or repeated ids, since the id becomes part of a folder name', () => {
    const config = parseSyncConfig(
      {
        remotes: [
          { id: 'sge', name: 'Team', url: 'git@team:sge.git' },
          { id: '../evil', name: 'x', url: 'git@x:y.git' },
          { id: 'sge', name: 'Copy', url: 'git@copy:y.git' },
          { id: 'rabc12345', url: 'git@me:personal.git' }
        ]
      },
      BASE
    )
    expect(config.remotes.map((r) => [r.id, r.name])).toEqual([
      ['sge', 'Team'],
      ['rabc12345', 'personal']
    ])
  })

  it('accepts null as the remote of new files, so new files are not uploaded anywhere', () => {
    expect(parseSyncConfig({ remotes: [], defaultRemoteId: null }, BASE).defaultRemoteId).toBeNull()
  })
})

describe('remote ids and folders', () => {
  it('keeps the existing metadata folder for the first remote and gives the rest their own', () => {
    expect(metaRepoFor('sge', '/data')).toBe(join('/data', 'sync-meta.git'))
    expect(metaRepoFor('r1a2b3c4d', '/data')).toBe(join('/data', 'sync-meta-r1a2b3c4d.git'))
  })

  it('creates new ids that do not collide with existing ones', () => {
    const id = newRemoteId(['sge'])
    expect(id).toMatch(/^r[0-9a-f]{8}$/)
  })

  it('names a remote after its repository', () => {
    expect(remoteNameFromUrl('git@github.com:me/team-secrets.git')).toBe('team-secrets')
    expect(remoteNameFromUrl('https://nas.local/git/personal/')).toBe('personal')
  })
})

describe('resolveRemoteId', () => {
  it('uses the only remote when none is named', () => {
    expect(resolveRemoteId(undefined, [{ id: 'sge' }])).toBe('sge')
  })

  it('asks which one when there are several, instead of guessing where to upload', () => {
    expect(() => resolveRemoteId(undefined, [{ id: 'sge' }, { id: 'r1' }])).toThrow(/Say which remote: sge, r1/)
  })

  it('asks for a remote first when there is none', () => {
    expect(() => resolveRemoteId(undefined, [])).toThrow(/Add a sync remote first/)
  })
})

describe('metaDeployments', () => {
  const row = (id: string, fileId: string, repo: string): DeploymentRow => ({
    id,
    file_id: fileId,
    branch_name: `deploy-${id}`,
    repo_path: repo,
    file_relative_path: '.env',
    description: null,
    is_active: 1
  })

  it('publishes only the deployments of the files of that remote, so a team never sees paths of personal projects', () => {
    const rows = [row('a', 'team-file', '/work/api'), row('b', 'personal-file', '/home/me/side-project')]
    const published = metaDeployments(rows, new Set(['team-file']))
    expect(published.map((d) => d.repoPath)).toEqual(['/work/api'])
  })

  it('writes Windows paths with forward slashes', () => {
    expect(metaDeployments([row('a', 'f', 'C:\\repos\\api')], new Set(['f']))[0].repoPath).toBe('C:/repos/api')
  })
})

describe('describeSyncDestination', () => {
  it('says which file goes where and that it cannot be taken back', () => {
    const text = describeSyncDestination(
      { action: 'assignFile', fileName: '.env de api', remoteName: 'Equipo', url: 'git@team:sge.git' },
      'es-ES'
    )
    expect(text.message).toBe('Un asistente quiere sincronizar un fichero con otro remoto')
    expect(text.detail).toContain('Fichero: .env de api')
    expect(text.detail).toContain('URL: git@team:sge.git')
    expect(text.detail).toContain('no se puede retirar')
  })

  it('shows the old and the new URL when an assistant changes it', () => {
    const text = describeSyncDestination(
      { action: 'changeUrl', remoteName: 'Personal', from: 'git@a:x.git', url: 'git@b:x.git' },
      'en'
    )
    expect(text.detail).toContain('Before: git@a:x.git')
    expect(text.detail).toContain('URL: git@b:x.git')
  })
})
