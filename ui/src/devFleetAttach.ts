/**
 * An existing machine the owner attaches over SSH: every name the page reads, in one place.
 *
 * Kiro Crew's `ssh_attach` lane. The owner types an SSH destination on the page; Kiro
 * Crew runs one preflight over the owner's own ssh and the machine becomes a host this
 * app lists. `backend/hosts_attach.py` holds the backend's copy of these names, a test
 * holds the two equal, and a contract test holds them to Kiro Crew's code.
 *
 * Who: the owner, on Kiro Crew's own owner routes (from this page, or from a chat after
 * the owner's yes there). Detach never deletes, stops or changes the machine; "Also
 * delete the host pods folder" removes that one folder and nothing else.
 */
import { appName } from './appName'
import { DevFleetApiError, callAttachRoute } from './devFleetApi'
import { i18nT } from './i18n'

export const ATTACH_LANE = 'ssh_attach'
export const ROW_ATTACH = 'attach'
export const ROW_REMOVAL = 'removal'
export const REMOVAL_DETACH = 'detach'
export const ATTACH_ROUTE = '/api/hosts/attached'
export const BODY_KEYS = ['app', 'destination', 'port', 'label', 'acknowledged', 'notice', 'notice_id', 'page_app'] as const
export const REFUSALS = [
  'invalid_destination', 'invalid_port', 'unknown_app', 'not_owner', 'app_token',
  'target_not_granted', 'attach_limit_reached', 'already_attached', 'not_acknowledged',
  'not_this_app', 'unknown_host', 'ssh_config_unreadable',
  'pod_key_not_used', 'owner_must_read',
] as const
export const PREFLIGHT_ERRORS = [
  'host_key_unknown', 'host_key_changed', 'auth_failed', 'cannot_reach',
  'proxy_tool_missing', 'ssh_missing', 'ssh_failed', 'control_wedged',
  'platform_unsupported', 'transport_timed_out', 'no_answer', 'host_not_ready',
  'no_tools', 'no_python',
] as const
export const DRIVERS = ['installed', 'bootstrap', 'none'] as const
export const HOST_KEYS = [
  'destination', 'port', 'remote_user', 'hostname', 'host_key_checked', 'via_proxy', 'attached_at', 'preflight',
  'key_acknowledged', 'key_delivered', 'key_remove_pending', 'key_remove_error',
] as const
/** Kiro Crew's word for a remote user it could not name, in its sentences. */
export const NO_USER = 'the ssh user'
/**
 * The two risk sentences by Kiro Crew's ids, and this app's own translation of each: the
 * page cannot read Kiro Crew's catalogue, so it carries Kiro Crew's sentences under the same
 * ids (a test holds the English to Kiro Crew's). The key acknowledgment counts by the id alone.
 */
export const NOTICE_KEYS: Readonly<Record<string, string>> = {
  attach_notice: 'pages.coreNotices.attach_notice',
  attach_key_notice: 'pages.coreNotices.attach_key_notice',
}
/** A key acknowledgment a Shared Crew teammate answered: the check ran, nothing was acknowledged. */
export const OWNER_MUST_READ = 'owner_must_read'

/** The sentence the owner reads: this app's translation under its id, else Kiro Crew's English as it came. */
export function noticeText(id: string, user: string, english: string): string {
  const key = NOTICE_KEYS[id]
  return key ? i18nT(key, { user: user || NO_USER }) : english
}

/** A risk sentence as Kiro Crew names it: its English, its id and the user it fills in. */
export interface Notice { text: string; id: string; user: string }

function noticeOf(b: Record<string, unknown> | undefined): Notice | undefined {
  if (!b || (!str(b.notice) && !str(b.notice_id))) return undefined
  const params = isObj(b.notice_params) ? b.notice_params : {}
  return { text: str(b.notice), id: str(b.notice_id), user: str(params.user) || str(b.remote_user) }
}
export const PREFLIGHT_KEYS = [
  'ok', 'code', 'platform', 'arch', 'driver', 'driver_reason', 'missing', 'warnings', 'checked_at',
  'reached', 'tool_paths', 'missing_command',
] as const
/** The tools a preflight says it found, and where: `non_login`, `login` or `''` (not found). */
export const TOOL_NAMES = ['git', 'node', 'npm', 'kirocrew', 'python'] as const
export const LIMIT_KEYS = ['max_attached_per_app', 'attached'] as const

export const attachCheckPath = (jobId: string) => `${ATTACH_ROUTE}/${encodeURIComponent(jobId)}/check`
export const attachDetachPath = (jobId: string) => `${ATTACH_ROUTE}/${encodeURIComponent(jobId)}/detach`

/** What one preflight found: the platform, whether pods can run, and what is missing. */
export interface Preflight {
  ok: boolean; platform: string; arch: string
  /** What is missing, one sentence each: the first shows, the rest are under Details. */
  missing: string[]
  /** How pods run there: Kiro Crew installed on the host, bootstrapped from the sent checkout, or none. */
  driver: string
  /** Why Kiro Crew chose that driver, in its words. */
  driverReason: string
  /** Why it could not run or what it found (`host_key_unknown`, `host_not_ready`, ...), `''` when ready. */
  code: string
  checkedAt: number
  /** Details only: the host job answered (`null`: not said), and where each tool was found (`null`: not said). */
  reached?: boolean | null
  toolPaths?: Record<string, string> | null
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

export function parsePreflight(v: unknown): Preflight | null {
  if (!isObj(v) || !Object.keys(v).length) return null
  const code = str(v.code)
  const driver = str(v.driver)
  return {
    ok: v.ok === true, platform: str(v.platform), arch: str(v.arch),
    missing: Array.isArray(v.missing) ? v.missing.filter((m): m is string => typeof m === 'string' && !!m) : [],
    driver: (DRIVERS as readonly string[]).includes(driver) ? driver : '',
    driverReason: str(v.driver_reason),
    code: (PREFLIGHT_ERRORS as readonly string[]).includes(code) ? code : (code ? 'host_failed' : ''),
    checkedAt: typeof v.checked_at === 'number' ? v.checked_at * 1000 : 0,
    reached: typeof v.reached === 'boolean' ? v.reached : null,
    toolPaths: isObj(v.tool_paths)
      ? Object.fromEntries(TOOL_NAMES.map((t) => [t, ['non_login', 'login'].includes(str((v.tool_paths as Record<string, unknown>)[t])) ? str((v.tool_paths as Record<string, unknown>)[t]) : '']))
      : null,
  }
}

/** A preflight's Details lines that say how it ran: reached, and where each tool was found. */
export function preflightFacts(p: Preflight): string[] {
  return [
    p.reached == null ? '' : `reached: ${p.reached ? 'yes' : 'no'}`,
    p.toolPaths ? `tool_paths: ${TOOL_NAMES.map((t) => `${t}=${p.toolPaths?.[t] || '-'}`).join(' ')}` : '',
  ].filter(Boolean)
}

/** The one command the owner runs in their own terminal to accept an unknown host key. */
export function hostKeyCommand(destination: string, port: number): string {
  return `ssh ${port ? `-p ${port} ` : ''}${destination} true`
}

/** An attach's answer: the host and its first preflight, or the refusal. */
export type AttachResult =
  | { ok: true; jobId: string; preflight: Preflight | null; remoteUser: string; keyAcknowledged?: boolean
    /** Someone other than the machine's owner answered the key acknowledgment: the sentence to show the owner. */
    ownerMustRead?: Notice }
  | { ok: false; code: string; error: string; remoteUser?: string; notice?: Notice }

/** The refusal an attach without `acknowledged` gets: what the page shows first. */
export const NOT_ACKNOWLEDGED = 'not_acknowledged'
export const NOT_THIS_APP = 'not_this_app'

function refusal(e: unknown): { ok: false; code: string; error: string; remoteUser?: string; notice?: Notice } {
  if (e instanceof DevFleetApiError) {
    try {
      const b = JSON.parse(e.body) as Record<string, unknown>
      // Kiro Crew's risk sentence for this host and its id: the owner reads it, the page sends the id back.
      return { ok: false, code: str(b?.code) || `http_${e.status}`, error: str(b?.error) || e.message, remoteUser: str(b?.remote_user), notice: isObj(b) ? noticeOf(b) : undefined }
    } catch { return { ok: false, code: `http_${e.status}`, error: e.message } }
  }
  return { ok: false, code: (e as { name?: unknown })?.name === 'AppApiPermissionError' ? 'not_approved' : 'failed', error: e instanceof Error ? e.message : String(e) }
}

function answer(b: unknown): AttachResult {
  // An attach answers `job_id`; a check answers the host view, whose `job_id` it is.
  const host = isObj(b) && isObj(b.host) ? b.host : {}
  const jobId = isObj(b) ? str(b.job_id) || str(host.job_id) : ''
  if (!isObj(b) || !jobId) return { ok: false, code: 'unreadable', error: '' }
  const facts = isObj(host.attach) ? host.attach : {}
  return {
    ok: true, jobId, preflight: parsePreflight(b.preflight), remoteUser: str(b.remote_user) || str(facts.remote_user),
    keyAcknowledged: typeof b.key_acknowledged === 'boolean' ? b.key_acknowledged : typeof facts.key_acknowledged === 'boolean' ? facts.key_acknowledged : undefined,
    ownerMustRead: b[OWNER_MUST_READ] ? noticeOf(b) : undefined,
  }
}

/**
 * Attach *destination* for this app. Sent first without `acknowledged`, Kiro Crew answers
 * `not_acknowledged` with the remote user its ssh configuration resolves (no connect); the
 * dialog shows the risk line with that user, and only then sends `acknowledged: true`.
 */
export async function attachHost(destination: string, port: number, label: string, acknowledged: boolean, notice?: Notice): Promise<AttachResult> {
  try {
    const body: Record<string, unknown> = { app: appName(), destination, page_app: appName() }
    if (acknowledged) body.acknowledged = true
    // The sentence the owner read: its id, which Kiro Crew acknowledges by, and its English,
    // which a Kiro Crew before the ids compared (a newer one ignores it).
    if (acknowledged && notice?.id) body.notice_id = notice.id
    if (acknowledged && notice?.text) body.notice = notice.text
    if (port) body.port = port
    if (label) body.label = label
    return answer(await callAttachRoute(ATTACH_ROUTE, 'POST', body))
  } catch (e) { return refusal(e) }
}

/** Run the preflight of an attached host again (after the owner accepted its key). */
export async function checkAttached(jobId: string, keyNotice?: Notice): Promise<AttachResult> {
  // With the key sentence the owner read: let the host receive the pods' Kiro API key.
  const body: Record<string, unknown> = { app: appName(), page_app: appName() }
  if (keyNotice) {
    body.acknowledged = true
    if (keyNotice.id) body.notice_id = keyNotice.id
    if (keyNotice.text) body.notice = keyNotice.text
  }
  try { return answer(await callAttachRoute(attachCheckPath(jobId), 'POST', body)) } catch (e) { return refusal(e) }
}

/** Kiro Crew's sentence (`{user}` in it) with the host's remote user, as Kiro Crew fills it. */
export const riskSentence = (template: string, user: string): string => template.replace('{user}', user || NO_USER)

/** Detach a host: the machine and its files stay; `clean` also deletes the host pods folder. */
export async function detachHost(jobId: string, clean: boolean): Promise<{ ok: true; leftBehind: string } | { ok: false; code: string; error: string }> {
  try {
    const b = await callAttachRoute<{ detached?: unknown; left_behind?: unknown }>(attachDetachPath(jobId), 'POST', { app: appName(), clean, page_app: appName() })
    if (!isObj(b) || b.detached !== true) return { ok: false, code: 'unreadable', error: '' }
    return { ok: true, leftBehind: Array.isArray(b.left_behind) ? b.left_behind.filter((x) => typeof x === 'string').join('\n') : str(b.left_behind) }
  } catch (e) { return refusal(e) }
}
