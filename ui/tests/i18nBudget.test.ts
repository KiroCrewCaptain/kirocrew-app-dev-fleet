/**
 * A ratchet on how much the page says, so the text stays short.
 *
 *  - the English catalog holds at most 11,210 characters: 11,034 of the app's own text
 *    (raised from 10,627 for the way back to the installed build, from 10,541 for the yes before a Windows pod's data is deleted, from 10,310 for the states the page did not say: a found checkout that is
 *    not fetched until chosen, an attached machine that cannot run pods, the pods a
 *    detach stops, a failed launch that still bills, and a chosen host not in the list;
 *    from 10,280 for a running pod left running with settings for its next start,
 *    from 10,200 for the head commit a fork's confirm names and the line shown
 *    when it cannot be read, from 9,850 for an existing machine attached over SSH, from 9,500 for the
 *    checkout choice, a host being removed, and what a remote start sent) plus exactly
 *    the 176 characters of Kiro Crew's two attach risk sentences (`pages.coreNotices`),
 *    which are core's words carried under core's ids, not the app's;
 *  - no string is longer than 80 characters, except a tooltip or a Details
 *    body (a key ending in `tip` or `details`) or one of Kiro Crew's sentences
 *    (`pages.coreNotices`), which may hold 200;
 *  - every locale has the English key set;
 *  - a locale holds at most 1.3 times the English characters (0.8 times for
 *    Japanese, Korean and Chinese).
 *
 * Lower the numbers when the text shrinks. Raise them only with a reason.
 */
import { describe, expect, it } from 'vitest'
import { CATALOGS } from '../src/i18n'

type Tree = { [key: string]: string | Tree }

const EN_TOTAL = 11034 + 176
const LINE = 80
const LONG = 200
const RATIO = 1.3
const CJK_RATIO = 0.8
const CJK = new Set(['ja', 'ko', 'zh-CN'])
const PLURAL = /_(zero|one|two|few|many|other)$/
const LONG_KEY = /(tip|details)$|^pages\.coreNotices\./

function flat(tree: Tree, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  for (const [k, v] of Object.entries(tree)) {
    if (typeof v === 'string') out[prefix + k] = v
    else flat(v, prefix + k + '.', out)
  }
  return out
}

const total = (cat: Record<string, string>) => Object.values(cat).reduce((n, s) => n + [...s].length, 0)
const bases = (cat: Record<string, string>) => [...new Set(Object.keys(cat).map((k) => k.replace(PLURAL, '')))].sort()
const tooLong = (cat: Record<string, string>) =>
  Object.entries(cat)
    .filter(([k, s]) => [...s].length > (LONG_KEY.test(k.replace(PLURAL, '')) ? LONG : LINE))
    .map(([k, s]) => `${k} (${[...s].length})`)

const en = flat(CATALOGS.en as Tree)
const enTotal = total(en)

describe('i18n text budget', () => {
  it(`English holds at most ${EN_TOTAL} characters`, () => {
    expect(enTotal).toBeLessThanOrEqual(EN_TOTAL)
  })

  for (const locale of Object.keys(CATALOGS)) {
    const cat = flat(CATALOGS[locale] as Tree)

    it(`${locale} has no string over ${LINE} characters, or ${LONG} for a tip or details`, () => {
      expect(tooLong(cat)).toEqual([])
    })

    if (locale === 'en') continue

    it(`${locale} has the English key set`, () => {
      expect(bases(cat)).toEqual(bases(en))
    })

    const ratio = CJK.has(locale) ? CJK_RATIO : RATIO
    it(`${locale} holds at most ${ratio} times the English characters`, () => {
      expect(total(cat)).toBeLessThanOrEqual(Math.floor(enTotal * ratio))
    })
  }
})
