import { posix } from 'path'
import { basenameNoExt, isNotePath } from '../../shared/kb/wikilink'
import { LinkResolver } from './index/resolver'

export interface LinkSpot {
  start: number
  end: number
  kind: 'wiki' | 'markdown'
  embed: boolean
  target: string
  angle: boolean
}

const WIKI = /(!?)\[\[([^[\]\n]+?)\]\]/g
const MARKDOWN = /(!?)\[[^\]\n]*\]\((<[^>\n]+>|[^)\s]+)(?:\s+"[^"\n]*")?\)/g
const EXTERNAL = /^([a-z][a-z0-9+.-]*:|#|\/\/)/i

function codeRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  let fenceStart: number | null = null
  let offset = 0
  for (const line of text.split('\n')) {
    const end = offset + line.length
    if (/^\s*(```|~~~)/.test(line)) {
      if (fenceStart === null) fenceStart = offset
      else {
        ranges.push([fenceStart, end])
        fenceStart = null
      }
    } else if (fenceStart === null) {
      for (const m of line.matchAll(/`[^`]*`/g)) ranges.push([offset + m.index!, offset + m.index! + m[0].length])
    }
    offset = end + 1
  }
  if (fenceStart !== null) ranges.push([fenceStart, text.length])
  return ranges
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function findLinkSpots(text: string): LinkSpot[] {
  const code = codeRanges(text)
  const inCode = (at: number): boolean => code.some(([a, b]) => at >= a && at < b)
  const spots: LinkSpot[] = []
  for (const m of text.matchAll(WIKI)) {
    if (inCode(m.index!)) continue
    const innerStart = m.index! + m[1].length + 2
    const inner = m[2]
    const cut = inner.search(/\\\||\||#/)
    const raw = cut < 0 ? inner : inner.slice(0, cut)
    const target = raw.trim()
    if (!target) continue
    const start = innerStart + (raw.length - raw.trimStart().length)
    spots.push({ start, end: start + target.length, kind: 'wiki', embed: m[1] === '!', target, angle: false })
  }
  for (const m of text.matchAll(MARKDOWN)) {
    if (inCode(m.index!)) continue
    const url = m[2]
    const angle = url.startsWith('<')
    const inner = angle ? url.slice(1, -1) : url
    if (EXTERNAL.test(inner)) continue
    const hash = inner.indexOf('#')
    const rawPath = hash >= 0 ? inner.slice(0, hash) : inner
    if (!rawPath) continue
    const start = m.index! + m[0].lastIndexOf('](' + url) + 2 + (angle ? 1 : 0)
    spots.push({
      start,
      end: start + rawPath.length,
      kind: 'markdown',
      embed: m[1] === '!',
      target: angle ? rawPath : decodeSafe(rawPath),
      angle
    })
  }
  return spots.sort((a, b) => a.start - b.start)
}

export function wikiTargetFor(dest: string, fromVault: string, resolver: LinkResolver): string {
  const name = dest.slice(dest.lastIndexOf('/') + 1)
  const short = isNotePath(name) ? basenameNoExt(name) : name
  if (resolver.hasUniqueName(dest) && resolver.resolve(short, fromVault) === dest) return short
  return isNotePath(dest) ? dest.slice(0, -3) : dest
}

export function markdownTargetFor(dest: string, fromVault: string, angle: boolean): string {
  let rel = posix.relative(posix.dirname(fromVault), dest)
  if (!rel.includes('/')) rel = `./${rel}`
  return angle ? rel : rel.split('/').map((part) => (part === '.' || part === '..' ? part : encodeURIComponent(part))).join('/')
}

export interface RewriteInput {
  beforeFrom: string
  afterFrom: string
  before: LinkResolver
  after: LinkResolver
  map: (resolvedBefore: string) => string | null
}

export function rewriteLinks(text: string, input: RewriteInput): { text: string; changed: number } {
  const edits: Array<{ spot: LinkSpot; replacement: string }> = []
  for (const spot of findLinkSpots(text)) {
    const resolved = input.before.resolve(spot.target, input.beforeFrom)
    if (!resolved) continue
    const wanted = input.map(resolved)
    if (!wanted || input.after.resolve(spot.target, input.afterFrom) === wanted) continue
    const replacement =
      spot.kind === 'wiki' ? wikiTargetFor(wanted, input.afterFrom, input.after) : markdownTargetFor(wanted, input.afterFrom, spot.angle)
    edits.push({ spot, replacement })
  }
  let out = text
  for (const { spot, replacement } of [...edits].reverse()) {
    out = out.slice(0, spot.start) + replacement + out.slice(spot.end)
  }
  return { text: out, changed: edits.length }
}

export interface PathMove {
  from: string
  to: string
}

export function resolverAfterMoves(paths: Iterable<string>, moves: PathMove[]): LinkResolver {
  const gone = new Set(moves.map((m) => m.from))
  const resolver = new LinkResolver()
  for (const p of paths) if (!gone.has(p)) resolver.add(p)
  for (const m of moves) resolver.add(m.to)
  return resolver
}

export function resolverAfterMove(paths: Iterable<string>, from: string, to: string): LinkResolver {
  return resolverAfterMoves(paths, [{ from, to }])
}

export function freePath(wanted: string, taken: (path: string) => boolean): string {
  if (!taken(wanted)) return wanted
  const slash = wanted.lastIndexOf('/')
  const dir = wanted.slice(0, slash + 1)
  const name = wanted.slice(slash + 1)
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  for (let n = 1; ; n++) {
    const candidate = `${dir}${stem} ${n}${ext}`
    if (!taken(candidate)) return candidate
  }
}
