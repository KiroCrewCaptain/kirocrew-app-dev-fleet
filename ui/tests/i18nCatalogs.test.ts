/**
 * The 12 catalogs stay in step with each other and with the source.
 *
 *  - every key the source names (as a full literal, the form `i18nT` is called
 *    with) is in the English catalog;
 *  - every page key in the English catalog is named by the source, so a removed
 *    control takes its strings with it;
 *  - every locale has the English keys, the same placeholders, and each plural
 *    form its language uses.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'
import { CATALOGS } from '../src/i18n'

type Tree = { [key: string]: string | Tree }

const SRC = resolve(__dirname, '..', 'src')
const PLURAL = /_(zero|one|two|few|many|other)$/
const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g

function flat(tree: Tree, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  for (const [k, v] of Object.entries(tree)) {
    if (typeof v === 'string') out[prefix + k] = v
    else flat(v, prefix + k + '.', out)
  }
  return out
}

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) sources(p, out)
    else if (/\.tsx?$/.test(name)) out.push(readFileSync(p, 'utf8'))
  }
  return out
}

const en = flat(CATALOGS.en as Tree)
const base = (k: string) => k.replace(PLURAL, '')
const enBases = new Set(Object.keys(en).map(base))
const used = new Set(sources(SRC).flatMap((text) => [...text.matchAll(/['"`]((?:pages|apps|api)\.[A-Za-z]+\.[\w.]+)['"`]/g)].map((m) => m[1])))
const placeholders = (s: string) => [...new Set([...s.matchAll(PLACEHOLDER)].map((m) => m[1]))].sort()

describe('i18n catalogs', () => {
  it('hold every key the source names', () => {
    expect([...used].filter((k) => !enBases.has(k)).sort()).toEqual([])
  })

  it('hold no page key the source no longer names', () => {
    const page = [...enBases].filter((k) => k.startsWith('pages.devFleetPage.'))
    expect(page.filter((k) => !used.has(k)).sort()).toEqual([])
  })

  for (const locale of Object.keys(CATALOGS).filter((l) => l !== 'en')) {
    it(`${locale} has every English key with the same placeholders and its plural forms`, () => {
      const cat = flat(CATALOGS[locale] as Tree)
      const bases = new Set(Object.keys(cat).map(base))
      expect([...enBases].filter((k) => !bases.has(k)).sort(), 'missing').toEqual([])
      expect([...bases].filter((k) => !enBases.has(k)).sort(), 'extra').toEqual([])
      const wrong = Object.keys(en).filter((k) => !PLURAL.test(k) && placeholders(cat[k] ?? '').join() !== placeholders(en[k]).join())
      expect(wrong, 'placeholders').toEqual([])
      const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories
      const pluralBases = [...new Set(Object.keys(en).filter((k) => PLURAL.test(k)).map(base))]
      const lacking = pluralBases.flatMap((b) => categories.filter((c) => !(`${b}_${c}` in cat)).map((c) => `${b}_${c}`))
      expect(lacking, 'plural forms').toEqual([])
    })

    it(`${locale} names the Make live button by its own label`, () => {
      const cat = flat(CATALOGS[locale] as Tree)
      const k = 'pages.devFleetPage.'
      expect(cat[k + 'restore_installed_build_confirm_clear']).toContain(cat[k + 'make_live'])
    })
  }
})
