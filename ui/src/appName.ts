/**
 * The name this app is installed under: THE one place the page spells it.
 *
 * The host hands the page its record (`useAppInfo().name`), which the root component
 * binds before any child renders. Every route, query key and storage key the page
 * uses is built from it, so a copy installed under another name shares none of them.
 * Before the bind, and for a name that is not a valid app name, the manifest's name
 * is used. `tests/test_dev_fleet_app_name.py` fails when the literal appears anywhere
 * else in `ui/src`.
 */

/** The manifest's `name`: the fallback until the host names the app. */
export const DEFAULT_APP_NAME = 'dev-fleet'

const VALID = /^[a-z0-9][a-z0-9-]{0,63}$/

let current = DEFAULT_APP_NAME

/** Take the host's name for this app; anything that is not a valid name is ignored. */
export function bindAppName(value: unknown): void {
  current = typeof value === 'string' && VALID.test(value) ? value : DEFAULT_APP_NAME
}

/** The name the host installed this app under. */
export function appName(): string {
  return current
}

/** The app's own backend, behind the gateway's proxy. */
export const appBase = (): string => `/apps/${current}/api`

/** The routes the gateway serves for this app (its hook routes). */
export const gatewayBase = (): string => `/api/apps/${current}`

/** This app's entry on the Apps page. */
export const appDetailPath = (): string => `/apps/detail/${current}`

/** A React Query key in this app's own namespace (the host may share one client). */
export const appQueryKey = (...parts: unknown[]): unknown[] => [current, ...parts]

/** A browser storage key in this app's own namespace. */
export const appStorageKey = (suffix: string): string => `kc-${current}-${suffix}`
