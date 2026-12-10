import { describe, it, expect } from 'vitest'
import { LinkResolver } from '../src/main/kb/index/resolver'
import { findLinkSpots, freePath, markdownTargetFor, resolverAfterMove, rewriteLinks, wikiTargetFor } from '../src/main/kb/share-note'

const vault = [
  'Inbox.md',
  'Proyectos/Cliente X/Presupuesto.md',
  'Proyectos/Cliente X/Arquitectura.md',
  'Proyectos/Cliente X/diagrama.png',
  'Otra/Arquitectura.md',
  'Equipo/Guía.md'
]

const moveArchitecture = () => {
  const from = 'Proyectos/Cliente X/Arquitectura.md'
  const to = 'Equipo/Arquitectura del servicio.md'
  return { from, to, before: new LinkResolver(vault), after: resolverAfterMove(vault, from, to) }
}

describe('finding links in a note', () => {
  it('finds wikilinks, embeds and relative markdown links with their exact position', () => {
    const text = 'See [[Presupuesto#Total|el total]] and ![[diagrama.png]] or [doc](../Otra/Arquitectura.md#Intro).'
    const spots = findLinkSpots(text)
    expect(spots.map((s) => [s.kind, s.embed, s.target, text.slice(s.start, s.end)])).toEqual([
      ['wiki', false, 'Presupuesto', 'Presupuesto'],
      ['wiki', true, 'diagrama.png', 'diagrama.png'],
      ['markdown', false, '../Otra/Arquitectura.md', '../Otra/Arquitectura.md']
    ])
  })

  it('ignores links inside code, external addresses and links to a heading of the same note', () => {
    const text = '```\n[[Hidden]]\n```\n`[[Inline]]` [web](https://example.com) [mail](mailto:a@b.c) [[#Heading]] [top](#top)'
    expect(findLinkSpots(text)).toEqual([])
  })

  it('decodes encoded markdown paths and keeps angle brackets raw', () => {
    const spots = findLinkSpots('[a](Cliente%20X/Nota.md) [b](<Cliente X/Nota.md>)')
    expect(spots.map((s) => [s.target, s.angle])).toEqual([
      ['Cliente X/Nota.md', false],
      ['Cliente X/Nota.md', true]
    ])
  })
})

describe('choosing the new link text', () => {
  it('uses the short name when it is unique and the full path when it is not', () => {
    const resolver = new LinkResolver(vault)
    expect(wikiTargetFor('Equipo/Guía.md', 'Inbox.md', resolver)).toBe('Guía')
    expect(wikiTargetFor('Otra/Arquitectura.md', 'Inbox.md', resolver)).toBe('Otra/Arquitectura')
    expect(wikiTargetFor('Proyectos/Cliente X/diagrama.png', 'Inbox.md', resolver)).toBe('diagrama.png')
  })

  it('writes markdown links relative to the note and encodes spaces', () => {
    expect(markdownTargetFor('Proyectos/Cliente X/diagrama.png', 'Equipo/Nota.md', false)).toBe('../Proyectos/Cliente%20X/diagrama.png')
    expect(markdownTargetFor('Equipo/Guía.md', 'Equipo/Nota.md', true)).toBe('./Guía.md')
  })
})

describe('moving a note keeps every link pointing where it pointed', () => {
  it('updates links to the moved note that would break and leaves the ones that still resolve', () => {
    const { from, to, before, after } = moveArchitecture()
    const text = 'A [[Proyectos/Cliente X/Arquitectura]] B [[Arquitectura del servicio]] C [x](Arquitectura.md) D [[Inbox]]'
    const result = rewriteLinks(text, {
      beforeFrom: 'Proyectos/Cliente X/Presupuesto.md',
      afterFrom: 'Proyectos/Cliente X/Presupuesto.md',
      before,
      after,
      map: (resolved) => (resolved === from ? to : null)
    })
    expect(result.text).toBe(
      'A [[Arquitectura del servicio]] B [[Arquitectura del servicio]] C [x](../../Equipo/Arquitectura%20del%20servicio.md) D [[Inbox]]'
    )
    expect(result.changed).toBe(2)
  })

  it('fixes the relative links inside the moved note itself', () => {
    const { from, to, before, after } = moveArchitecture()
    const text = 'Cost in [[Presupuesto]], picture ![](./diagrama.png), the other [[Otra/Arquitectura]], [self](#top)'
    const result = rewriteLinks(text, {
      beforeFrom: from,
      afterFrom: to,
      before,
      after,
      map: (resolved) => (resolved === from ? to : resolved)
    })
    expect(result.text).toBe(
      'Cost in [[Presupuesto]], picture ![](../Proyectos/Cliente%20X/diagrama.png), the other [[Otra/Arquitectura]], [self](#top)'
    )
  })

  it('changes nothing when no link pointed to the moved note', () => {
    const { from, to, before, after } = moveArchitecture()
    const text = 'Only [[Inbox]] and [[Guía]]'
    expect(
      rewriteLinks(text, { beforeFrom: 'Inbox.md', afterFrom: 'Inbox.md', before, after, map: (r) => (r === from ? to : null) })
    ).toEqual({ text, changed: 0 })
  })
})

describe('naming a moved file', () => {
  it('keeps the name when it is free and numbers it before the extension when it is not', () => {
    const taken = new Set(['Equipo/logo.png', 'Equipo/logo 1.png', 'README'])
    expect(freePath('Equipo/diagrama.png', (p) => taken.has(p))).toBe('Equipo/diagrama.png')
    expect(freePath('Equipo/logo.png', (p) => taken.has(p))).toBe('Equipo/logo 2.png')
    expect(freePath('README', (p) => taken.has(p))).toBe('README 1')
  })
})
