import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getLocale: () => 'en' },
  safeStorage: { isEncryptionAvailable: () => false },
  BrowserWindow: { getAllWindows: () => [] }
}))

const db = vi.hoisted(() => ({ spaces: [] as Array<Record<string, unknown>>, audit: [] as unknown[][] }))
vi.mock('../src/main/database/connection', () => ({
  getDb: () => ({
    prepare: (sql: string) => ({
      all: () => db.spaces,
      get: (id: string) => db.spaces.find((s) => s.id === id),
      run: (...args: unknown[]) => {
        if (sql.includes('INSERT INTO kb_audit')) db.audit.push(args)
        return { changes: 1 }
      }
    })
  })
}))

import { KbService } from '../src/main/kb/kb-service'
import { hashContent } from '../src/main/kb/index/space-index'

let root: string
let kb: KbService

const space = (id: string, localPath: string, parentId: string | null, shared: boolean) => ({
  id,
  name: id,
  local_path: localPath,
  parent_id: parentId,
  backend: 'none',
  backend_config: '{}',
  sync_interval_min: 0,
  sync_on_write: 0,
  auto_commit_external: 0,
  agent_write: 1,
  review_before_push: 0,
  shared: shared ? 1 : 0,
  encrypted: 0,
  last_sync_at: null,
  last_sync_status: null,
  created_at: id
})

const write = (rel: string, content: string) => {
  const full = join(root, rel)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content)
}
const read = (rel: string) => readFileSync(join(root, rel), 'utf-8')

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sge-kb-move-'))
  write('Inbox.md', '# Inbox\n\nSee [[Proyectos/Cliente X/Arquitectura]] and [arch](Proyectos/Cliente%20X/Arquitectura.md).\n')
  write('Proyectos/Cliente X/Arquitectura.md', '# Arquitectura\n\nCosts in [[Presupuesto]], picture ![](./diagrama.png), guide [[Guía]].\n')
  write('Proyectos/Cliente X/Presupuesto.md', '# Presupuesto\n\nPrivate numbers.\n')
  write('Proyectos/Cliente X/diagrama.png', 'png')
  write('Equipo/Guía.md', '# Guía\n\nTeam guide.\n')
  db.spaces = [space('personal', root, null, false), space('team', join(root, 'Equipo'), 'personal', true)]
  db.audit = []
  kb = new KbService()
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('sharing a note in a nested team space', () => {
  it('previews the links it fixes and what stays outside the team space without writing anything', async () => {
    const plan = await kb.previewMove('personal', 'Proyectos/Cliente X/Arquitectura.md', 'team', 'Arquitectura.md')
    expect(plan).toMatchObject({ toPath: 'Arquitectura.md', exists: false, sameVault: true, targetShared: true, ownLinksUpdated: 1 })
    expect(plan.linksUpdated).toEqual([{ spaceId: 'personal', path: 'Inbox.md', title: 'Inbox', count: 2 }])
    expect(plan.leaks.map((l) => [l.toSpaceId, l.toPath, l.embed])).toEqual([
      ['personal', 'Proyectos/Cliente X/Presupuesto.md', false],
      ['personal', 'Proyectos/Cliente X/diagrama.png', true]
    ])
    expect(plan.attachments).toEqual([{ spaceId: 'personal', path: 'Proyectos/Cliente X/diagrama.png', toPath: 'diagrama.png' }])
    expect(plan.attachmentsIncluded).toBe(false)
    expect(existsSync(join(root, 'Equipo/Arquitectura.md'))).toBe(false)
  })

  it('only moves the attachments the note alone uses when asked, and keeps their links working', async () => {
    const hash = hashContent(read('Proyectos/Cliente X/Arquitectura.md'))
    const plan = await kb.previewMove('personal', 'Proyectos/Cliente X/Arquitectura.md', 'team', 'Arquitectura.md', true)
    expect(plan.leaks.map((l) => l.toPath)).toEqual(['Proyectos/Cliente X/Presupuesto.md'])
    const result = await kb.moveNote(
      'personal',
      'Proyectos/Cliente X/Arquitectura.md',
      'team',
      'Arquitectura.md',
      hash,
      { source: 'ui' },
      true
    )
    expect(result.attachmentsMoved).toBe(1)
    expect(existsSync(join(root, 'Proyectos/Cliente X/diagrama.png'))).toBe(false)
    expect(read('Equipo/diagrama.png')).toBe('png')
    expect(read('Equipo/Arquitectura.md')).toBe('# Arquitectura\n\nCosts in [[Presupuesto]], picture ![](./diagrama.png), guide [[Guía]].\n')
    expect(await kb.resolveLink('team', 'Arquitectura.md', './diagrama.png')).toEqual({ spaceId: 'team', path: 'diagrama.png' })
  })

  it('leaves the attachments that other notes also use where they are', async () => {
    write('Inbox.md', '# Inbox\n\n![](Proyectos/Cliente%20X/diagrama.png)\n')
    await kb.reindex('personal')
    const plan = await kb.previewMove('personal', 'Proyectos/Cliente X/Arquitectura.md', 'team', 'Arquitectura.md', true)
    expect(plan.attachments).toEqual([])
    expect(plan.leaks.map((l) => l.toPath)).toContain('Proyectos/Cliente X/diagrama.png')
  })

  it('gives a moved attachment a free name when the destination already has one', async () => {
    write('Equipo/diagrama.png', 'other')
    await kb.reindex('team')
    const plan = await kb.previewMove('personal', 'Proyectos/Cliente X/Arquitectura.md', 'team', 'Arquitectura.md', true)
    expect(plan.attachments.map((a) => a.toPath)).toEqual(['diagrama 1.png'])
  })

  it('moves the note, keeps every link working and audits each change', async () => {
    const hash = hashContent(read('Proyectos/Cliente X/Arquitectura.md'))
    const result = await kb.moveNote('personal', 'Proyectos/Cliente X/Arquitectura.md', 'team', 'Arquitectura.md', hash, { source: 'ui' })
    expect(result).toMatchObject({ spaceId: 'team', path: 'Arquitectura.md', linksUpdated: 3 })
    expect(existsSync(join(root, 'Proyectos/Cliente X/Arquitectura.md'))).toBe(false)
    expect(read('Equipo/Arquitectura.md')).toBe(
      '# Arquitectura\n\nCosts in [[Presupuesto]], picture ![](../Proyectos/Cliente%20X/diagrama.png), guide [[Guía]].\n'
    )
    expect(read('Inbox.md')).toBe('# Inbox\n\nSee [[Arquitectura]] and [arch](Equipo/Arquitectura.md).\n')
    expect(db.audit.map((a) => [a[3], a[4]])).toEqual([
      ['team', 'Arquitectura.md'],
      ['personal', 'Proyectos/Cliente X/Arquitectura.md'],
      ['personal', 'Inbox.md']
    ])
    expect(await kb.resolveLink('personal', 'Inbox.md', 'Arquitectura')).toEqual({ spaceId: 'team', path: 'Arquitectura.md' })
  })

  it('refuses to move a note that changed since it was read or onto an existing note', async () => {
    await expect(
      kb.moveNote('personal', 'Proyectos/Cliente X/Arquitectura.md', 'team', 'Arquitectura.md', 'stale', { source: 'ui' })
    ).rejects.toThrow(/changed since it was read/)
    const hash = hashContent(read('Proyectos/Cliente X/Arquitectura.md'))
    await expect(
      kb.moveNote('personal', 'Proyectos/Cliente X/Arquitectura.md', 'team', 'Guía.md', hash, { source: 'ui' })
    ).rejects.toThrow(/already exists/)
    expect(existsSync(join(root, 'Proyectos/Cliente X/Arquitectura.md'))).toBe(true)
  })

  it('does not let a note land in a nested space through the parent', async () => {
    await expect(kb.previewMove('personal', 'Inbox.md', 'personal', 'Equipo/Inbox.md')).rejects.toThrow(/belongs to another space/)
  })

  it('lists the links of a shared space that point outside it', async () => {
    write('Equipo/Plan.md', '# Plan\n\nBased on [[Presupuesto]] and [[Guía]].\n')
    await kb.reindex('team')
    expect((await kb.leaks('team')).map((l) => [l.path, l.toPath])).toEqual([['Plan.md', 'Proyectos/Cliente X/Presupuesto.md']])
  })
})

describe('writing notes', () => {
  it('does not send the previous content back to the caller, only to the audit', async () => {
    const result = await kb.appendToNote('personal', 'Inbox.md', 'More.', hashContent(read('Inbox.md')), { source: 'mcp' })
    expect(result).not.toHaveProperty('before')
    expect(Object.keys(result).sort()).toEqual(['hashAfter', 'hashBefore', 'path'])
    expect(Buffer.isBuffer(db.audit[0][7])).toBe(true)
  })
})
