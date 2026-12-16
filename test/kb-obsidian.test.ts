import { describe, it, expect } from 'vitest'
import {
  obsidianConfigCandidates,
  openUrl,
  parseVaultPaths,
  readRegisteredVaults,
  vaultContaining
} from '../src/main/kb/obsidian'

describe('obsidianConfigCandidates', () => {
  it('reads obsidian.json from APPDATA on Windows', () => {
    expect(obsidianConfigCandidates({ platform: 'win32', home: 'C:\\Users\\jatoc', appData: 'C:\\Users\\jatoc\\AppData\\Roaming' })).toEqual([
      'C:\\Users\\jatoc\\AppData\\Roaming\\obsidian\\obsidian.json'
    ])
  })

  it('falls back to AppData\\Roaming under the home folder when APPDATA is missing', () => {
    expect(obsidianConfigCandidates({ platform: 'win32', home: 'C:\\Users\\jatoc' })).toEqual([
      'C:\\Users\\jatoc\\AppData\\Roaming\\obsidian\\obsidian.json'
    ])
  })

  it('reads obsidian.json from Application Support on macOS', () => {
    expect(obsidianConfigCandidates({ platform: 'darwin', home: '/Users/me' })).toEqual([
      '/Users/me/Library/Application Support/obsidian/obsidian.json'
    ])
  })

  it('also looks at the Flatpak and Snap installs on Linux', () => {
    expect(obsidianConfigCandidates({ platform: 'linux', home: '/home/me' })).toEqual([
      '/home/me/.config/obsidian/obsidian.json',
      '/home/me/.var/app/md.obsidian.Obsidian/config/obsidian/obsidian.json',
      '/home/me/snap/obsidian/current/.config/obsidian/obsidian.json'
    ])
  })
})

describe('registered vaults', () => {
  it('lists the vault paths of obsidian.json and skips entries without a path', () => {
    const json = JSON.stringify({ vaults: { a: { path: 'C:\\Users\\jatoc\\Notes', ts: 1 }, b: { ts: 2 } } })
    expect(parseVaultPaths(json)).toEqual(['C:\\Users\\jatoc\\Notes'])
  })

  it('returns null when Obsidian has no config so the link is still tried', () => {
    expect(
      readRegisteredVaults(['/missing'], () => {
        throw new Error('ENOENT')
      })
    ).toBeNull()
  })

  it('returns an empty list when Obsidian is installed but knows no vault', () => {
    expect(readRegisteredVaults(['/obsidian.json'], () => '{"vaults":{}}')).toEqual([])
  })
})

describe('vaultContaining', () => {
  it('reports a Windows folder that Obsidian never opened as not registered', () => {
    expect(vaultContaining('C:\\Users\\jatoc\\Documents\\KB', ['C:\\Users\\jatoc\\Notes'], 'win32')).toBeNull()
  })

  it('matches Windows paths ignoring case and slash direction', () => {
    expect(vaultContaining('C:\\Users\\jatoc\\Documents\\KB\\inbox\\a.md', ['c:/users/jatoc/documents/kb'], 'win32')).toBe(
      'c:/users/jatoc/documents/kb'
    )
  })

  it('does not take a sibling folder with the same prefix for the vault', () => {
    expect(vaultContaining('/home/me/KB-old/a.md', ['/home/me/KB'], 'linux')).toBeNull()
  })

  it('picks the most specific vault when vaults are nested', () => {
    expect(vaultContaining('/Users/me/KB/team/a.md', ['/Users/me/KB', '/Users/me/KB/team/'], 'darwin')).toBe('/Users/me/KB/team/')
  })

  it('accepts a vault registered at the root of a drive', () => {
    expect(vaultContaining('D:\\KB', ['D:\\'], 'win32')).toBe('D:\\')
  })
})

describe('openUrl', () => {
  it('encodes the Windows path as the path parameter', () => {
    expect(openUrl('C:\\Users\\jatoc\\Documents\\KB')).toBe('obsidian://open?path=C%3A%5CUsers%5Cjatoc%5CDocuments%5CKB')
  })
})
