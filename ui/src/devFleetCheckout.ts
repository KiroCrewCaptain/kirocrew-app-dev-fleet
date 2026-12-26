/**
 * The owner's choice of checkout, and of fetching the old file versions a partial clone
 * lacks before a remote start, on the gateway's owner-only routes (`checkout`,
 * `fetch-bases`; backend `gateway_checkout_routes`). Both are kept in this app's sealed
 * record, which only the gateway writes; an agent tool writes it only after the owner's yes
 * in the chat (`pod_fleet`).
 */
import { DevFleetApiError, getGateway, postGateway } from './devFleetApi'

/** One checkout the Change dialog offers: its path and what it is. */
export interface CheckoutChoice { path: string; kinds: string[] }

/** What the Change dialog offers (`GET checkout`). */
export interface CheckoutChoices {
  current: string
  source: string
  chosen: string
  /** `KIROCREW_DEVFLEET_REPO` was set at Kiro Crew's start, and wins over a choice. */
  envOverride: boolean
  /** The folder Kiro Crew runs from, as its main checkout, or `''`. */
  ownSource: string
  checkouts: CheckoutChoice[]
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

export async function fetchCheckoutChoices(): Promise<CheckoutChoices> {
  const b = (await getGateway('/checkout')) as Record<string, unknown>
  const rows = Array.isArray(b?.checkouts) ? b.checkouts : []
  return {
    current: str(b?.current),
    source: str(b?.source),
    chosen: str(b?.chosen),
    envOverride: b?.env_override === true,
    ownSource: str(b?.own_source),
    checkouts: rows.flatMap((r) => {
      const o = r as { path?: unknown; kinds?: unknown }
      return str(o?.path) ? [{ path: str(o.path), kinds: Array.isArray(o.kinds) ? o.kinds.filter((k): k is string => typeof k === 'string') : [] }] : []
    }),
  }
}

/** The body of a refusal the gateway answered, or the thrown error's text. */
function refusal(e: unknown): { ok: false; code: string; error: string } {
  if (e instanceof DevFleetApiError) {
    try {
      const b = JSON.parse(e.body) as { code?: unknown; error?: unknown }
      return { ok: false, code: str(b?.code) || `http_${e.status}`, error: str(b?.error) || e.message }
    } catch { return { ok: false, code: `http_${e.status}`, error: e.message } }
  }
  return { ok: false, code: 'failed', error: e instanceof Error ? e.message : String(e) }
}

/** Store the owner's choice (`null` clears it); answers the checkout now in use, or why not. */
export async function chooseCheckout(path: string | null): Promise<{ ok: true; current: string } | { ok: false; code: string; error: string }> {
  try {
    const b = (await postGateway('/checkout', { path })) as { ok?: unknown; current?: unknown }
    return { ok: true, current: str(b?.current) }
  } catch (e) {
    return refusal(e)
  }
}

/** Whether a remote start from the current checkout fetches missing old versions first. */
export interface FetchBases { checkout: string; on: boolean; supported: boolean }

const parseFetch = (b: unknown): FetchBases => {
  const o = (b ?? {}) as { checkout?: unknown; on?: unknown; supported?: unknown }
  return { checkout: str(o.checkout), on: o.on === true, supported: o.supported === true }
}

export async function fetchFetchBases(): Promise<FetchBases> {
  return parseFetch(await getGateway('/fetch-bases'))
}

export async function setFetchBases(on: boolean): Promise<FetchBases> {
  return parseFetch(await postGateway('/fetch-bases', { on }))
}

/**
 * The numbers of a "sent whole" note about missing old versions: how many, and about how
 * many MiB (Kiro Crew's own words, `lacks <n> earlier file version(s)` and `about <x> MiB`).
 */
export function wholeNoteNumbers(note: string): { n: number; mib: string } | null {
  const n = /lacks (\d+) earlier file version/.exec(note)
  const mib = /about ([\d.]+) MiB/.exec(note)
  return n && mib ? { n: Number(n[1]), mib: mib[1] } : null
}
