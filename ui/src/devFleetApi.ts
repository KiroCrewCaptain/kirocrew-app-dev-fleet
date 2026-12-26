/**
 * Dev Fleet API client, over the host's permission-scoped client (`useAppApi`).
 *
 * Most routes are served by the SPAWNED backend, reverse-proxied at
 * `/apps/dev-fleet/api/...`, which this app's `permissions.api` declares. Two are
 * served by the gateway process itself under `/api/apps/dev-fleet/...`: `pod-token`
 * mints a pod's dashboard token, which the pod refuses to issue to the sandboxed
 * backend, and `create-release-worktree` checks out the newest stable tag, which
 * must run at a strict tier with credentials bind-masked: only a gateway-driven
 * spawn gets that. `postGateway` targets that namespace.
 *
 * Make live, Restore installed build, Restart and pod sign-in are Kiro Crew's own
 * routes, which name no app: `CUTOVER_PATH` (the live-target cutover) and `RESTORE_PATH`
 * (its way back), both the machine owner's alone,
 * `RESTART_PATH` (the restart Settings → About uses) and `SIGN_IN_PATH` /
 * `SIGN_IN_REMOVE_PATH` (how pods sign in, and the key they use). `postHost` and
 * `getHost` send them with the page's session. The built-in's compiled page called its routes as dashboard
 * code; this bundle calls them through the scoped client, which admits only what
 * `permissions.api` declares, each of the two by its exact entry.
 *
 * A refusal is a `DevFleetApiError` carrying the status, the raw body and the
 * backend's own sentence (`{"error": ...}`), so the page can tell a state to act
 * on (the sync single-flight 409) from a failure to report.
 */
import type { AppApi } from '@kirocrew/app-sdk'
import { i18nT } from './i18n'
import { appBase, appName, gatewayBase } from './appName'

let bound: AppApi | null = null

/** Bind the host's scoped client. The root component calls it on every render. */
export function bindAppApi(api: AppApi): void {
  bound = api
}

function client(): AppApi {
  if (!bound) throw new Error('Dev Fleet API used before the page bound the host client')
  return bound
}

export class DevFleetApiError extends Error {
  readonly status: number
  readonly body: string
  /** The refusal came from an access proxy in front of the gateway, not the gateway. */
  readonly edgeChallenge: boolean
  constructor(status: number, message: string, body: string, edgeChallenge = false) {
    super(message)
    this.name = 'DevFleetApiError'
    this.status = status
    this.body = body
    this.edgeChallenge = edgeChallenge
  }
}

const HTML_DOCUMENT_START = /^<(?:!doctype\s|html[\s>])/i
const looksLikeHtmlDocument = (body: string): boolean => HTML_DOCUMENT_START.test(body.trim())

/**
 * An access proxy's sign-in page: a 401/403 whose body is an HTML document. The
 * dashboard's own client also reads the content type; the host's scoped-client
 * error carries only the status and the body, so the body decides here.
 */
const isEdgeChallenge = (status: number, body: string): boolean =>
  (status === 401 || status === 403) && looksLikeHtmlDocument(body)

/** The dashboard's `friendlyErrText` / `statusErrText` order, for this app's refusals. */
function messageOf(status: number, body: string): string {
  if (isEdgeChallenge(status, body)) return i18nT('api.client.proxy_challenge_reload')
  const trimmed = body.trim()
  try {
    const parsed = JSON.parse(trimmed) as { error?: unknown; detail?: unknown; message?: unknown }
    for (const field of [parsed?.error, parsed?.detail, parsed?.message]) {
      if (typeof field === 'string' && field) return field
    }
  } catch { /* not JSON */ }
  if (trimmed && !looksLikeHtmlDocument(trimmed)) return body
  return (status === 502 || status === 503) && looksLikeHtmlDocument(body)
    ? i18nT('api.client.server_temporarily_unavailable_http_status', { status })
    : `HTTP ${status}`
}

/** What a `checkout_mismatch` refusal names: its sentence and the two checkouts. */
export interface CheckoutConflict { error: string; here: string; other: string }
let onCheckoutConflict: ((c: CheckoutConflict) => void) | null = null
/** The page's listener for an action refused because two parts name different checkouts. */
export function setCheckoutConflictListener(fn: ((c: CheckoutConflict) => void) | null): void {
  onCheckoutConflict = fn
}

function reportConflict(status: number, body: string): void {
  if (status !== 409 || !onCheckoutConflict) return
  try {
    const b = JSON.parse(body) as { code?: unknown; error?: unknown; checkouts?: { here?: unknown; other?: unknown } }
    if (b?.code !== 'checkout_mismatch') return
    const s = (v: unknown) => (typeof v === 'string' ? v : '')
    onCheckoutConflict({ error: s(b.error), here: s(b.checkouts?.here), other: s(b.checkouts?.other) })
  } catch { /* not JSON */ }
}

function translate(e: unknown): never {
  const err = e as { name?: string; status?: unknown; body?: unknown }
  if (err && err.name === 'AppApiError' && typeof err.status === 'number') {
    const body = typeof err.body === 'string' ? err.body : ''
    reportConflict(err.status, body)
    throw new DevFleetApiError(err.status, messageOf(err.status, body), body, isEdgeChallenge(err.status, body))
  }
  throw e
}

/** The header every action carries with the checkout the page shows (backend `checkout_resolution`). */
export const CHECKOUT_HEADER = 'X-Dev-Fleet-Checkout'
let shownCheckout = ''
/**
 * The main checkout the page shows (the fleet's `main_repo`). Each request that acts
 * sends it, and the gateway and the backend refuse `checkout_mismatch` when it is not
 * theirs, so a click never acts on another checkout than the one on screen.
 */
export function setShownCheckout(path: string | null | undefined): void {
  shownCheckout = typeof path === 'string' ? path : ''
}

function withCheckout(opts?: RequestInit): RequestInit | undefined {
  const method = String(opts?.method || 'GET').toUpperCase()
  if (!shownCheckout || method === 'GET' || method === 'HEAD') return opts
  const headers = new Headers(opts?.headers)
  headers.set(CHECKOUT_HEADER, encodeURIComponent(shownCheckout))
  return { ...opts, headers }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function request<T = any>(path: string, opts?: RequestInit, base: string = appBase()): Promise<T> {
  try {
    return await client().request<T>(base + path, { credentials: 'same-origin', ...withCheckout(opts) })
  } catch (e) {
    return translate(e)
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function get<T = any>(path: string): Promise<T> {
  return request<T>(path)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function post<T = any>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** GET a route the GATEWAY process serves (`/api/apps/dev-fleet/...`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getGateway<T = any>(path: string): Promise<T> {
  return request<T>(path, undefined, gatewayBase())
}

/** POST to a route the GATEWAY process serves (`/api/apps/dev-fleet/...`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function postGateway<T = any>(path: string, body: unknown): Promise<T> {
  return request<T>(
    path,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    gatewayBase(),
  )
}

/** The gateway's live-target cutover: Make live, its staged cancel and its undo. */
export const CUTOVER_PATH = '/api/gateway/live-target/cutover'
/** The gateway's way back from a cutover to the installed build. */
export const RESTORE_PATH = '/api/gateway/live-target/restore'
/** Kiro Crew's own restart, the one Settings → About uses. */
export const RESTART_PATH = '/api/restart'
/**
 * Kiro Crew's pod sign-in: the saved mode, and the Kiro API key pods sign in with.
 * The page sends the key here, on the owner's own session, and nowhere else.
 */
export const SIGN_IN_PATH = '/api/pods/sign-in'
/** Removes the saved pod key; Kiro Crew then sets the mode back to `host`. */
export const SIGN_IN_REMOVE_PATH = '/api/pods/sign-in/remove'

/**
 * Kiro Crew's own sign-in of a launched host that waits at `awaiting_signin`
 * (`POST /api/cloud/launch/<job>/signin` shows its code, `.../signin/restart` asks for
 * a new one). The page calls them on the owner's own session; the code never passes
 * through Dev Fleet's backend or a tool. `permissions.api` declares the launch
 * sign-in entry, whose wildcard segment covers the job id.
 */
export function hostSignInPath(jobId: string, restart = false): string {
  return `/api/cloud/launch/${encodeURIComponent(jobId)}/signin${restart ? '/restart' : ''}`
}

/** POST to a launched host's sign-in route (`hostSignInPath`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function postHostSignIn<T = any>(jobId: string, restart = false): Promise<T> {
  return request<T>('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }, hostSignInPath(jobId, restart))
}

/**
 * Kiro Crew's own forget of a launched host whose removal keeps failing
 * (`POST /api/cloud/launch/<job>/forget`). Owner only: the page calls it on the owner's
 * own session; an app token gets 403 `cloud_owner_only`, so a chat forgets a host only
 * through Kiro Crew's own owner action, after the owner's yes there. Its `permissions.api` entry puts a `*` where the job id is, and
 * Kiro Crew reads that `*` as exactly one path segment, so it admits this route alone.
 */
export function hostForgetPath(jobId: string): string {
  return `/api/cloud/launch/${encodeURIComponent(jobId)}/forget`
}

/** POST to a launched host's forget route (`hostForgetPath`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function postHostForget<T = any>(jobId: string): Promise<T> {
  return request<T>('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }, hostForgetPath(jobId))
}

/**
 * Kiro Crew's owner routes for a machine the owner attaches over SSH (`devFleetAttach`
 * names them). The page calls them on the owner's own session; `permissions.api`
 * declares `=/api/hosts/attached` and one entry each for a host's check and detach (a `*`
 * standing for its job id).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function callAttachRoute<T = any>(path: string, method: 'POST', body?: unknown): Promise<T> {
  return request<T>(
    '',
    { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) },
    path,
  )
}

type HostPath = typeof CUTOVER_PATH | typeof RESTORE_PATH | typeof RESTART_PATH | typeof SIGN_IN_PATH | typeof SIGN_IN_REMOVE_PATH

/** GET one of Kiro Crew's own routes (`SIGN_IN_PATH`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getHost<T = any>(path: typeof SIGN_IN_PATH): Promise<T> {
  return request<T>('', undefined, path)
}

/** POST to one of Kiro Crew's own routes (`CUTOVER_PATH`, `RESTART_PATH`, the sign-in ones). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function postHost<T = any>(path: HostPath, body: unknown): Promise<T> {
  return request<T>(
    '',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    path,
  )
}

/**
 * The live gateway's start identity as the backend reports it now, or null when it
 * cannot be read. `POST /api/restart` names none, so a restart reads it first and
 * waits for a different one (`awaitGatewayBackGlobal`).
 */
export async function gatewayStartId(): Promise<string | null> {
  try {
    const j = await get<{ start_id?: unknown }>('/health')
    const id = j?.start_id
    return typeof id === 'string' || typeof id === 'number' ? String(id) : null
  } catch {
    return null
  }
}

/**
 * Whether a refused restart was Kiro Crew waiting out a worktree removal: it answers
 * `POST /api/restart` with 409 `removal_in_progress` while one runs, since the restart
 * would cut its `git worktree remove` mid-way.
 */
export function restartHeldByRemoval(e: unknown): boolean {
  if (!(e instanceof DevFleetApiError) || e.status !== 409) return false
  try {
    return (JSON.parse(e.body) as { code?: unknown })?.code === 'removal_in_progress'
  } catch {
    return false
  }
}

/** The backend's restart-handshake health (`/apps/dev-fleet/api/health`), unparsed. */
export function rawHealth(signal: AbortSignal): Promise<Response> {
  return client().raw(`${appBase()}/health`, { credentials: 'same-origin', signal })
}

/** This app's backend status from the host's app list, or null when it cannot be read. */
export async function backendStatus(): Promise<unknown> {
  const apps = await request<Array<{ name?: string; backend_status?: unknown }>>('', undefined, '/api/apps')
  const self = Array.isArray(apps) ? apps.find((a) => a.name === appName()) : undefined
  return self?.backend_status ?? null
}
