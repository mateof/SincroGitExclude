import { readFileSync } from 'fs'
import { posix, win32 } from 'path'

export interface ObsidianEnv {
  platform: NodeJS.Platform
  home: string
  appData?: string
  xdgConfigHome?: string
}

export function obsidianConfigCandidates(env: ObsidianEnv): string[] {
  if (env.platform === 'win32') {
    const appData = env.appData || win32.join(env.home, 'AppData', 'Roaming')
    return [win32.join(appData, 'obsidian', 'obsidian.json')]
  }
  if (env.platform === 'darwin') {
    return [posix.join(env.home, 'Library', 'Application Support', 'obsidian', 'obsidian.json')]
  }
  const config = env.xdgConfigHome || posix.join(env.home, '.config')
  return [
    posix.join(config, 'obsidian', 'obsidian.json'),
    posix.join(env.home, '.var', 'app', 'md.obsidian.Obsidian', 'config', 'obsidian', 'obsidian.json'),
    posix.join(env.home, 'snap', 'obsidian', 'current', '.config', 'obsidian', 'obsidian.json')
  ]
}

export function parseVaultPaths(json: string): string[] {
  const data = JSON.parse(json) as { vaults?: Record<string, { path?: unknown }> }
  return Object.values(data.vaults ?? {})
    .map((v) => v?.path)
    .filter((p): p is string => typeof p === 'string' && p.length > 0)
}

export function readRegisteredVaults(candidates: string[], read: (path: string) => string = (p) => readFileSync(p, 'utf8')): string[] | null {
  let found: string[] | null = null
  for (const candidate of candidates) {
    try {
      found = [...(found ?? []), ...parseVaultPaths(read(candidate))]
    } catch {
      continue
    }
  }
  return found
}

function comparable(path: string, platform: NodeJS.Platform): string {
  const p = platform === 'win32' ? path.replace(/\//g, '\\') : path
  const sep = platform === 'win32' ? '\\' : '/'
  const trimmed = p.length > 1 && p.endsWith(sep) && !/^[A-Za-z]:\\$/.test(p) ? p.slice(0, -1) : p
  return platform === 'win32' || platform === 'darwin' ? trimmed.toLowerCase() : trimmed
}

export function vaultContaining(target: string, vaults: string[], platform: NodeJS.Platform): string | null {
  const sep = platform === 'win32' ? '\\' : '/'
  const t = comparable(target, platform)
  let best: string | null = null
  for (const vault of vaults) {
    const v = comparable(vault, platform)
    const inside = t === v || t.startsWith(v.endsWith(sep) ? v : v + sep)
    if (inside && (best === null || v.length > comparable(best, platform).length)) best = vault
  }
  return best
}

export function obsidianEnv(home: string): ObsidianEnv {
  return {
    platform: process.platform,
    home,
    appData: process.env.APPDATA,
    xdgConfigHome: process.env.XDG_CONFIG_HOME
  }
}

export function openUrl(target: string): string {
  return `obsidian://open?path=${encodeURIComponent(target)}`
}

const TEXT = {
  es: {
    message: 'Esta carpeta todavía no es un vault de Obsidian',
    detail: (folder: string) =>
      `Obsidian solo abre carpetas que ya tiene registradas como vault.\n\nEn Obsidian elige «Abrir carpeta como vault» y selecciona:\n${folder}\n\nDespués, «Abrir en Obsidian» funcionará desde aquí.`,
    open: 'Abrir Obsidian',
    copy: 'Copiar ruta',
    cancel: 'Cancelar'
  },
  en: {
    message: 'This folder is not an Obsidian vault yet',
    detail: (folder: string) =>
      `Obsidian only opens folders it already knows as vaults.\n\nIn Obsidian choose "Open folder as vault" and select:\n${folder}\n\nAfter that, "Open in Obsidian" will work from here.`,
    open: 'Open Obsidian',
    copy: 'Copy path',
    cancel: 'Cancel'
  }
}

export function notRegisteredText(folder: string, locale: string) {
  const t = locale.toLowerCase().startsWith('es') ? TEXT.es : TEXT.en
  return { message: t.message, detail: t.detail(folder), buttons: [t.open, t.copy, t.cancel] }
}

export const CHOOSE_VAULT_URL = 'obsidian://choose-vault'
