/**
 * The client seam for hosts and pod sign-in: the only place that knows their
 * paths and shapes.
 *
 * Hosts are served by Dev Fleet's own routes in the GATEWAY process, which reach
 * Kiro Crew's `ctx.hosts` (the `hosts` App Kit level) and `ctx.aws_profiles`:
 *
 *   GET  /api/apps/dev-fleet/hosts         -> HostsWire (one `ctx.hosts.overview()`)
 *   POST /api/apps/dev-fleet/hosts         <- LaunchRequest, -> { ok, host }
 *   POST /api/apps/dev-fleet/hosts/remove  <- { job_id },     -> { ok, host }
 *   POST /api/apps/dev-fleet/host-pod      <- { job_id, name, verb: 'status' | 'logs' | 'close' }
 *   GET  /api/apps/dev-fleet/aws-profiles?registered=1  -> { registered }  (Add host opens)
 *   GET  /api/apps/dev-fleet/aws-profiles  -> { registered, unregistered }  (Register…)
 *   POST /api/apps/dev-fleet/aws-profiles  <- { name, region }, -> { ok, added }
 *
 * A pod on a remote host (the `hosts.pod` App Kit level) starts, restarts, stops and opens
 * through the pod buttons' own gateway routes with a `host`; its state and log
 * come from `host-pod`.
 *
 * Whether this computer has a Kiro API key saved (so Add host can offer to sign
 * a new host in with it) is `limits.has_saved_key`, which core answers with the
 * host list: presence only, never the key.
 *
 * Pod sign-in is Kiro Crew's own route, called on the owner's own session:
 *
 *   GET  /api/pods/sign-in         -> { mode, has_key }
 *   POST /api/pods/sign-in         <- { mode, key? }, -> { ok, mode, has_key }
 *   POST /api/pods/sign-in/remove  -> { ok, mode: 'host', has_key: false }
 *
 * The API key is typed here and sent straight to that core route. It never
 * passes through Dev Fleet's backend or its gateway routes, and no route returns
 * it: the page only learns whether one is saved.
 *
 * A gateway without a route answers 404. A route this app's grant does not cover
 * yet (an update whose new entries wait for the owner's approval) is refused by
 * the host's scoped client before it is sent. Both read as "not available", with
 * the reason, so the page says what is missing. Any other failure is an error
 * the caller shows.
 */
import { parsePreflight, type Preflight } from './devFleetAttach'
import { registerModuleStateReset } from './host/moduleStateReset'
import {
  DevFleetApiError, SIGN_IN_PATH, SIGN_IN_REMOVE_PATH, getGateway, getHost, postGateway, postHost, postHostForget, postHostSignIn,
} from './devFleetApi'

/** The id this computer has in every host list. */
export const LOCAL_HOST_ID = 'local'

/**
 * How often the host list and a remote pod's state are read: every 5 s while a
 * launch or a remote provision is in flight, otherwise every 60 s, and never
 * from a hidden tab. Each host-list read is several Security Event Log rows in
 * Kiro Crew, and each remote pod read is one Run Command on the host.
 */
export const HOSTS_LAUNCH_POLL_MS = 5_000
export const HOSTS_IDLE_POLL_MS = 60_000
/**
 * How long after a start its outcome stays a chip on the row: the start re-reads the
 * pod at once, so the read that ends it is the next poll, at least this much later.
 */
export const REMOTE_FACT_HOLD_MS = 3_000

/** How long Kiro Crew shows one host sign-in code (`cloud/login.SIGNIN_WAIT_SECONDS`). */
export const SIGNIN_WAIT_MS = 150_000

/** Why a route cannot be used: an older Kiro Crew, or a grant the owner has not approved. */
export type Missing = 'old_gateway' | 'not_approved'

/** One launch step; `detail` is its sub-phase as Kiro Crew words it, `''` when it sends none. */
export interface HostStep { key: string; label: string; state: string; detail: string }

/** One size's machine, as the lane row names it (`shapes`): its type, vCPUs and memory. */
export interface SizeShape { machine: string; vcpu: number; memoryGb: number }

export interface Host {
  id: string
  /** Kiro Crew's launch job id; `''` for this computer. */
  jobId: string
  /** `local` for this computer, else the provider id (`aws_ec2`, ...). */
  kind: string
  name: string
  providerId: string
  profile: string
  region: string
  sizeKey: string
  /** `pending` | `running` | `awaiting_signin` | `done` | `failed` | `cancelled`, or `online` for this computer. */
  status: string
  steps: HostStep[]
  live: boolean
  /** One line, redacted by Kiro Crew. */
  error: string
  /** Epoch milliseconds when Kiro Crew removes the host, or 0. */
  expiresAt: number
  /** Epoch milliseconds when the launch started, or 0. */
  createdAt: number
  /** The pods Dev Fleet runs on the host, by worktree name (the `hosts.pod` level). */
  podNames: string[]
  pods: number
  /** Set by the page: every status read of this host's pods failed, so "Online" is not known. */
  unreachable?: boolean
  /** From the last host list read: this one could not be read, so its state is not known. */
  readFailed: boolean
  /** `api_key`, `skip`, `device_code`, or `''` when the gateway does not say. */
  signIn: string
  /** Up, but the hand-over of the saved key failed: `error` says why. */
  signinFailed: boolean
  /** A removal was asked and the lane has not confirmed it yet. */
  removing: boolean
  /** Epoch milliseconds when the removal was asked, or 0. */
  removalRequestedAt: number
  /** Kiro Crew's tag for the host, as it sent it. */
  tag: string
  /** Signed in to Kiro, whichever way; `null` where Kiro Crew does not say. */
  signedIn: boolean | null
  /** A sign-in code waits for the owner (`awaiting_signin`). */
  awaitingOwnerSignin: boolean
  /** Epoch milliseconds when the code now waiting stops working, or 0. */
  signinExpiresAt: number
  /** Nobody approved the code in time: up, not signed in; the page can show a new code. */
  signinLapsed: boolean
  /** The pod key went along with the hand-over; `null` where Kiro Crew does not say. */
  podKeySent: boolean | null
  /** How many removal passes failed; Kiro Crew retries on its own. */
  removalFailures: number
  /** Kiro Crew proved the launch made nothing in the cloud: not live, counted for nothing. */
  createdNothing: boolean
  /** The whole error, for Details; `''` when `error` says it all. */
  errorDetail: string
  /** Epoch milliseconds from when the owner may forget a host whose removal keeps failing, or 0. */
  forgetAllowedAt: number
  /** Epoch milliseconds when Kiro Crew tries a failed removal again, or 0. */
  removalNextTryAt: number
  /** Kiro Crew's counting rule (false during a preflight); `null` where it does not say. */
  countsAgainstLimit: boolean | null
  /** Which failure `error` carries: `removal`, `launch` or `''`. */
  errorSource: string
  /** Whether this host's lane carries pods, and whether it bills: the backend's one answer (`lane_facts`). */
  carriesPods: boolean
  bills: boolean
  /** A machine the owner attached (`devFleetAttach`): detached, never deleted, on removal. */
  attached: boolean
  /** Why the host takes no pod, from Kiro Crew's data (`pods_refusal`), or `''`. */
  podsRefusal: string
  /** Whether Kiro Crew signs this host in at all (a launch's `signin` step); `false`: no code, no state. */
  signsIn: boolean
  /** What removing it does, as Kiro Crew says (`removal`): `detach` keeps the machine. */
  removal: 'detach' | 'delete'
  preflight: Preflight | null
  /** The user pods run as there, when Kiro Crew says; and whether ssh checks its host key. */
  remoteUser: string
  hostKeyChecked: boolean
  /** The SSH port of an attached host; 0 for the default. */
  port: number
  /** The pods' Kiro API key on an attached host: the owner acknowledged it here (`null`: not said),
   * its removal is still to run and why the last try failed, and Kiro Crew's key sentence for it. */
  keyAcknowledged: boolean | null
  keyRemovePending: boolean
  keyRemoveError: string
  keyNotice: string
  /** The key sentence's id and the user it names (`''`: a Kiro Crew without ids). */
  keyNoticeId: string
  keyNoticeUser: string
  /** What a failed removal may have left in the cloud, by name, in Kiro Crew's order (`may_remain`). */
  mayRemain: [string, string][]
}

/**
 * What a lane's `profile` is: one of the owner's AWS profiles, or a machine name that
 * Kiro Crew puts `prefix` before; the whole name must fullmatch `rule`, and the app's
 * part has `maxChars` characters (`null` when the lane does not say, `0` when none fits).
 */
export type ProfileNeed =
  | { kind: 'aws_profile' }
  | { kind: 'name'; prefix: string; rule: string; maxChars: number | null }

/** One lane. `carriesPods` and `bills` are the backend's one answer (`hosts_seam.lane_facts`). */
export interface Provider {
  id: string; kind: string; label: string; shortLabel: string; profile: ProfileNeed; apiKeySignIn: boolean; carriesPods: boolean; bills: boolean
  /** The sizes this lane takes, and its default; the owner's limits when the row gives none. */
  sizes: string[]; defaultSize: string
  /** A lane of machines the owner attaches over SSH, not one that launches them. */
  attach: boolean
  /** Kiro Crew's two risk sentences for the lane (`{user}` in them): pods sign in another way, or with the pods' Kiro API key; and their ids. */
  notice: string
  keyNotice: string
  noticeId: string
  keyNoticeId: string
  /** What removing one of its hosts does (`removal`). */
  removal: 'detach' | 'delete'
  /** What its machines are billed for, and each size's machine; `null` when the row does not say. */
  billing: string[] | null
  shapes: Record<string, SizeShape> | null
  /** How long Kiro Crew keeps a pod's status read on this lane, in seconds; 0 when it does not say. */
  statusCacheSecs: number
}

export interface HostLimits {
  maxLive: number; lifetimeHours: number; sizes: string[]; live: number; maxPodsPerHost: number
  /** Attached machines: their own limit and count, never mixed with launched hosts. */
  maxAttached: number; attached: number
  /** This computer's `.env` holds a Kiro API key Kiro Crew accepts (presence only). */
  hasSavedKey: boolean
  /** Pods here sign in with a saved key, and it goes along with an `api_key` launch; `null` where Kiro Crew does not say. */
  hasSavedPodKey: boolean | null
}

export interface HostCapabilities {
  launch: boolean
  registerProfile: boolean
  /** A machine the owner already has: no seam in Kiro Crew yet. */
  ssh: boolean
  systems: string[]
  /** Pods on a remote host (the `hosts.pod` App Kit level). */
  remotePods: boolean
  /** `ctx.hosts.launch` takes `sign_in`: a new host can sign in with the saved key. */
  apiKeySignIn: boolean
}

export interface AwsProfile { name: string; region: string; isDefault: boolean }

export type HostsState =
  | { available: false; missing: Missing }
  | {
    available: true
    hosts: Host[]
    providers: Provider[]
    limits: HostLimits | null
    capabilities: HostCapabilities
    /** Why nothing but this computer is listed, in the gateway's words, or null. */
    unavailable: { code: string; error: string } | null
  }

/** `host_login` only on a Kiro Crew whose sign-in route reports it (`usable.host_login`). */
export type SignInMode = 'host' | 'api_key' | 'host_login'

/** Why a mode would leave a pod signed out, as the page words it. */
export type ModeReason = '' | 'no_key' | 'locked' | 'host_not_signed_in' | 'no_lend_grant' | 'preview_only' | 'not_allowed' | 'needs_newer' | 'unknown'

/** Whether a mode will sign a pod in: `null` when Kiro Crew does not say. */
export interface ModeStatus { usable: boolean | null; reason: ModeReason }

/** The facts Kiro Crew's sign-in route answers behind `usable`, when it answers them. */
export interface SignInFacts {
  usable: Partial<Record<SignInMode, boolean>>
  hostSignedIn: boolean | null
  lendPreview: boolean | null
  lendGrant: boolean | null
  hostLoginAllowed: boolean | null
  hostLoginLocked: boolean | null
}

export type SignInState =
  | { available: false; missing: Missing }
  | {
    available: true; mode: SignInMode; hasKey: boolean
    /** What Kiro Crew says about each mode, or null on one that says nothing. */
    facts: SignInFacts | null
  }

/** How a new host signs in to Kiro. */
export type HostSignIn = 'api_key' | 'device_code' | 'skip'

export interface LaunchRequest {
  provider_id: string
  profile: string
  region: string
  size_key: string
  label: string
  ttl_hours: number
  /**
   * `api_key` only to a gateway that takes it (`capabilities.apiKeySignIn`);
   * `device_code` leaves the host waiting for the owner's sign-in.
   */
  sign_in?: HostSignIn
}

/** A pod on a remote host, as `host-pod` reads it. */
export interface RemotePodState {
  status: string
  health: number
  /** The pod's port on the host, or 0 when Kiro Crew does not say. */
  port: number
  /** `starting` | `receiving` | `fetching` | `provisioning` | `up` | `failed`. */
  phase: string
  commit: string
  error: string
  inFlight: boolean
  /** Kiro Crew reported it will not come up (`failed`). */
  failed: boolean
  /** Why Kiro Crew judged the job failed: `job_gone`, `phase_timed_out`, `job_stopped`, or `''`. */
  failureKind: string
  /** The pod went down under a status read: `host_restarted` or `pod_stopped` (Start pod starts it again), or `''`. */
  gone: string
  /** On an attached host: the pods' key arrived (`null`: not said), Kiro Crew's code and sentence, and why it did not arrive. */
  keyDelivered?: boolean | null
  signInCode?: string
  signInNote?: string
  keyError?: string
  /** The host job's last log lines, for Details. */
  logTail: string
  /** How the pod on the host signed in and why it is signed out, as its own `pod status` says. */
  signIn: string | null
  signInProblem: string | null
  /** Only on a host that sends no `phase_since`: on its way up, but its phase has not
   *  moved for longer than the bound, or its host job is not running. */
  stuck: boolean
  stuckReason: string
  /** Seconds this gateway has seen the pod in its current phase. */
  phaseSecs: number
  /** The last send this gateway made of the pod (`undefined` when none since it started). */
  send?: RemoteSend
  /** When this page read the state (epoch ms): a send's chip fades into Details after it. */
  readAt: number
}

export interface ProfileChoices { registered: AwsProfile[]; unregistered: string[] | null }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : [])
const pairs = (v: unknown): [string, string][] =>
  Object.entries(isObj(v) ? v : {}).flatMap(([k, x]) => (str(x) ? [[k, str(x)] as [string, string]] : []))

function parseShapes(v: unknown): Record<string, SizeShape> | null {
  if (!isObj(v)) return null
  return Object.fromEntries(Object.entries(v).flatMap(([size, x]) =>
    isObj(x) ? [[size, { machine: str(x.machine), vcpu: num(x.vcpu), memoryGb: num(x.memory_gb) }]] : []))
}

function parseHost(h: unknown): Host | null {
  if (!isObj(h) || !str(h.id)) return null
  const steps = (Array.isArray(h.steps) ? h.steps : []).flatMap((s) =>
    isObj(s) && str(s.key) ? [{ key: str(s.key), label: str(s.label), state: str(s.state), detail: str(s.detail) }] : [])
  // Whether Kiro Crew signs this host in at all, as the backend reads it from Kiro Crew's
  // view (`hosts_seam.host_view`): `false` for an attached machine, which then has no code
  // and no sign-in state to show.
  const waiting = h.awaiting_owner_signin === true || str(h.status) === 'awaiting_signin'
  const signsIn = h.signs_in !== false
  return {
    readFailed: h.read_failed === true,
    id: str(h.id),
    jobId: str(h.job_id),
    kind: str(h.kind) || 'remote',
    name: str(h.name) || str(h.id),
    providerId: str(h.provider_id),
    profile: str(h.profile),
    region: str(h.region),
    sizeKey: str(h.size_key),
    status: str(h.status),
    steps,
    live: h.live === true,
    error: str(h.error),
    expiresAt: num(h.expires_at) * 1000,
    createdAt: num(h.created_at) * 1000,
    podNames: strings(h.pod_names),
    pods: strings(h.pod_names).length,
    signIn: signsIn ? str(h.sign_in) : '',
    signinFailed: h.signin_failed === true,
    removing: h.removing === true,
    removalRequestedAt: num(h.removal_requested_at) * 1000,
    tag: str(h.tag),
    signedIn: signsIn && typeof h.signed_in === 'boolean' ? h.signed_in : null,
    awaitingOwnerSignin: signsIn && waiting,
    signinExpiresAt: num(h.signin_expires_at) * 1000,
    signinLapsed: signsIn && h.signin_lapsed === true,
    podKeySent: typeof h.pod_key_sent === 'boolean' ? h.pod_key_sent : null,
    removalFailures: Math.max(0, Math.floor(num(h.removal_failures))),
    createdNothing: h.created_nothing === true,
    errorDetail: str(h.error_detail),
    forgetAllowedAt: num(h.forget_allowed_at) * 1000,
    removalNextTryAt: num(h.removal_next_try_at) * 1000,
    countsAgainstLimit: typeof h.counts_against_limit === 'boolean' ? h.counts_against_limit : null,
    errorSource: str(h.error_source),
    // The backend's answer only; not said reads as no pods and billed.
    carriesPods: h.carries_pods === true,
    bills: h.bills !== false,
    attached: h.attached === true,
    removal: h.removal === 'detach' ? 'detach' : 'delete',
    podsRefusal: str(h.pods_refusal),
    signsIn,
    preflight: parsePreflight(h.preflight),
    remoteUser: str(h.remote_user),
    hostKeyChecked: h.host_key_checked !== false,
    port: typeof h.port === 'number' && Number.isInteger(h.port) ? h.port : 0,
    keyAcknowledged: typeof h.key_acknowledged === 'boolean' ? h.key_acknowledged : null,
    keyRemovePending: h.key_remove_pending === true,
    keyRemoveError: str(h.key_remove_error),
    keyNotice: str(h.key_notice),
    keyNoticeId: str(h.key_notice_id),
    keyNoticeUser: isObj(h.notice_params) ? str(h.notice_params.user) : '',
    mayRemain: pairs(h.may_remain),
  }
}

function parseNeed(v: unknown): ProfileNeed {
  if (!isObj(v) || v.kind === undefined || v.kind === 'aws_profile') return { kind: 'aws_profile' }
  const room = typeof v.max_chars === 'number' && Number.isInteger(v.max_chars) && v.max_chars >= 0 ? v.max_chars : v.max_chars === null ? null : 0
  return { kind: 'name', prefix: str(v.prefix), rule: str(v.rule), maxChars: str(v.rule) ? room : 0 }
}

/**
 * Whether *part* is a machine name the lane takes: within its room, and the whole
 * name (prefix and part) matching its rule. A rule this browser cannot compile is
 * left to Kiro Crew, which checks it again on the launch.
 */
export function nameFits(need: ProfileNeed, part: string): boolean {
  if (need.kind !== 'name') return true
  if (!part || need.maxChars === 0 || (need.maxChars !== null && part.length > need.maxChars)) return false
  try {
    return new RegExp(`^(?:${need.rule})$`).test(need.prefix + part)
  } catch {
    return true
  }
}

/**
 * A machine name the lane takes, so a name lane needs no typing: `host-` and a short
 * random part, tried with and without the hyphen and in upper case, each cut to the
 * lane's room; the first that fits wins, and `''` when none does. *token* is for tests.
 */
export function suggestName(need: ProfileNeed, token = Math.random().toString(36).slice(2, 8)): string {
  if (need.kind !== 'name' || need.maxChars === 0) return ''
  const cut = (s: string) => (need.maxChars === null ? s : s.slice(0, need.maxChars))
  const tries = [`host-${token}`, `host${token}`, token, `HOST-${token.toUpperCase()}`, `HOST${token.toUpperCase()}`]
  return tries.map(cut).find((s) => nameFits(need, s)) ?? ''
}

function parseProfiles(v: unknown): AwsProfile[] {
  return (Array.isArray(v) ? v : []).flatMap((p) =>
    isObj(p) && str(p.name) ? [{ name: str(p.name), region: str(p.region), isDefault: p.default === true }] : [])
}

/** The `GET /hosts` body, or "not available" when it is not that shape. */
export function parseHosts(body: unknown): HostsState {
  if (!isObj(body) || !Array.isArray(body.hosts) || !isObj(body.capabilities)) return { available: false, missing: 'old_gateway' }
  const caps = body.capabilities
  const lim = isObj(body.limits) ? body.limits : null
  const gone = isObj(body.unavailable) ? body.unavailable : null
  return {
    available: true,
    hosts: body.hosts.map(parseHost).filter((h): h is Host => !!h),
    providers: (Array.isArray(body.providers) ? body.providers : []).flatMap((p) =>
      isObj(p) && str(p.id)
        ? [((sizes: string[]) => ({
          id: str(p.id), kind: str(p.kind), label: str(p.label) || str(p.id), shortLabel: str(p.short_label) || str(p.label) || str(p.id),
          profile: parseNeed(p.profile), apiKeySignIn: p.api_key_sign_in === true,
          carriesPods: p.carries_pods === true,
          bills: p.bills !== false,
          sizes,
          defaultSize: sizes.includes(str(p.default_size)) ? str(p.default_size) : sizes[0] ?? '',
          attach: p.attach === true,
          notice: str(p.notice),
          keyNotice: str(p.key_notice),
          noticeId: str(p.notice_id),
          keyNoticeId: str(p.key_notice_id),
          removal: p.removal === 'detach' ? 'detach' as const : 'delete' as const,
          billing: Array.isArray(p.billing) ? strings(p.billing) : null,
          shapes: parseShapes(p.shapes),
          statusCacheSecs: Math.max(0, num(p.status_cache_secs)),
        }))(Array.isArray(p.sizes) ? strings(p.sizes) : strings(lim?.sizes))]
        : []),
    limits: lim ? {
      maxLive: num(lim.max_live_per_app), lifetimeHours: num(lim.lifetime_hours), sizes: strings(lim.sizes),
      live: num(lim.live), maxPodsPerHost: num(lim.max_pods_per_host), hasSavedKey: lim.has_saved_key === true,
      maxAttached: num(lim.max_attached_per_app), attached: num(lim.attached),
      hasSavedPodKey: typeof lim.has_saved_pod_key === 'boolean' ? lim.has_saved_pod_key : null,
    } : null,
    capabilities: {
      launch: caps.launch === true,
      registerProfile: caps.register_profile === true,
      ssh: caps.ssh === true,
      systems: strings(caps.systems),
      remotePods: caps.remote_pods === true,
      apiKeySignIn: caps.api_key_sign_in === true,
    },
    unavailable: gone && str(gone.error) ? { code: str(gone.code), error: str(gone.error) } : null,
  }
}

/** The `GET /api/pods/sign-in` body, or "not available" when it is not that shape. */
export function parseSignIn(body: unknown): SignInState {
  if (!isObj(body) || (body.mode !== 'host' && body.mode !== 'api_key' && body.mode !== 'host_login')) return { available: false, missing: 'old_gateway' }
  const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)
  let facts: SignInFacts | null = null
  if (isObj(body.usable)) {
    const usable: Partial<Record<SignInMode, boolean>> = {}
    for (const m of ['host', 'api_key', 'host_login'] as const) if (typeof body.usable[m] === 'boolean') usable[m] = body.usable[m] as boolean
    facts = {
      usable, hostSignedIn: bool(body.host_signed_in), lendPreview: bool(body.lend_preview), lendGrant: bool(body.lend_grant),
      hostLoginAllowed: bool(body.host_login_allowed), hostLoginLocked: bool(body.host_login_locked),
    }
  }
  return { available: true, mode: body.mode, hasKey: body.has_key === true, facts }
}

/** Whether this Kiro Crew offers `host_login` (pods borrow this computer's sign-in by the owner's choice). */
export const offersHostLogin = (state: SignInState | undefined): boolean =>
  !!state?.available && typeof state.facts?.usable.host_login === 'boolean'

/**
 * Whether *mode* will sign a pod in, THE one place the page decides it (the
 * backend's `pod_sign_in.mode_status`). Kiro Crew's own per-mode status is read
 * first; without it the key mode works exactly when a key is saved, and whether
 * this computer's sign-in reaches a pod is unknown (`null`).
 */
export function signInModeStatus(state: SignInState | undefined, mode: SignInMode): ModeStatus {
  if (!state?.available) return { usable: null, reason: '' }
  const f = state.facts
  const ok = f?.usable[mode]
  if (f && typeof ok === 'boolean') {
    if (ok) return { usable: true, reason: '' }
    // The backend's `pod_sign_in._why_not`, in the same order.
    const reason: ModeReason = mode === 'api_key' ? 'no_key'
      : mode === 'host' ? 'preview_only'
        : f.hostLoginLocked ? 'locked'
          : f.hostSignedIn === false ? 'host_not_signed_in'
            : f.lendGrant === false ? 'no_lend_grant'
              : f.hostLoginAllowed !== true ? 'not_allowed'
                : 'unknown'
    return { usable: false, reason }
  }
  // An older Kiro Crew answers `{mode, has_key}` only.
  if (mode === 'api_key') return { usable: state.hasKey, reason: state.hasKey ? '' : 'no_key' }
  if (mode === 'host_login') return { usable: false, reason: 'needs_newer' }
  return { usable: null, reason: '' }
}

/** Why a route cannot be used, or null when the failure is one to show. */
function missingOf(e: unknown): Missing | null {
  if (e instanceof DevFleetApiError && (e.status === 404 || e.status === 405)) return 'old_gateway'
  // The host's scoped client refuses a path the approved grant does not cover.
  if ((e as { name?: unknown })?.name === 'AppApiPermissionError') return 'not_approved'
  return null
}

export async function fetchHosts(): Promise<HostsState> {
  try {
    return parseHosts(await getGateway('/hosts'))
  } catch (e) {
    const missing = missingOf(e)
    if (missing) return { available: false, missing }
    throw e
  }
}

export async function fetchSignIn(): Promise<SignInState> {
  try {
    return parseSignIn(await getHost(SIGN_IN_PATH))
  } catch (e) {
    const missing = missingOf(e)
    if (missing) return { available: false, missing }
    throw e
  }
}

/** The owner's registered AWS profiles, from the registry alone: Add host reads it when it opens. */
export async function fetchRegisteredProfiles(): Promise<AwsProfile[]> {
  const body = await getGateway('/aws-profiles?registered=1')
  return parseProfiles(isObj(body) ? body.registered : null)
}

export async function fetchProfileChoices(): Promise<ProfileChoices> {
  const body = await getGateway('/aws-profiles')
  return {
    registered: parseProfiles(isObj(body) ? body.registered : null),
    unregistered: isObj(body) && Array.isArray(body.unregistered) ? strings(body.unregistered) : null,
  }
}

export function parseRemotePod(body: unknown): RemotePodState {
  const b = isObj(body) ? body : {}
  const phase = str(b.phase)
  return {
    readAt: Date.now(),
    status: str(b.status) || 'down',
    health: num(b.health),
    phase,
    commit: str(b.commit),
    error: str(b.error),
    // An older backend sends no `in_flight`: the phase alone decides then.
    inFlight: typeof b.in_flight === 'boolean' ? b.in_flight : ['starting', 'receiving', 'fetching', 'provisioning', 'key_wait'].includes(phase),
    failed: b.failed === true || phase === 'failed',
    failureKind: ['job_gone', 'phase_timed_out', 'job_stopped'].includes(str(b.failure_kind)) ? str(b.failure_kind) : '',
    gone: ['host_restarted', 'pod_stopped'].includes(str(b.gone)) ? str(b.gone) : '',
    keyDelivered: typeof b.key_delivered === 'boolean' ? b.key_delivered : null,
    signInCode: str(b.sign_in_code), signInNote: str(b.sign_in_note), keyError: str(b.key_error),
    logTail: str(b.log_tail),
    signIn: str(b.sign_in) || null,
    signInProblem: str(b.sign_in_problem) || null,
    port: Number.isInteger(b.port) && (b.port as number) > 0 ? b.port as number : 0,
    stuck: b.stuck === true,
    stuckReason: str(b.stuck_reason),
    phaseSecs: num(b.phase_secs),
    // The last send this gateway made of the pod, whoever started it.
    send: isObj(b.send) ? remoteSendOf(b.send) : undefined,
  }
}

/** Failed status reads in a row, by `<job_id>/<name>`; a read that answers clears it. */
const READ_MISSES = new Map<string, number>()
/** Reads that fail in a row before the last good answer stops standing for the pod. */
export const MISSES_BEFORE_UNKNOWN = 2
registerModuleStateReset(() => READ_MISSES.clear())

/** A pod on a remote host: its state (one Run Command on the host). */
export async function fetchRemotePod(jobId: string, name: string): Promise<RemotePodState> {
  const key = jobId + '/' + name
  try {
    const s = parseRemotePod(await postGateway('/host-pod', { job_id: jobId, name, verb: 'status' }))
    READ_MISSES.delete(key)
    return s
  } catch (e) {
    READ_MISSES.set(key, (READ_MISSES.get(key) ?? 0) + 1)
    throw e
  }
}

/**
 * What a remote pod's read says now: its state, or `undefined` with `failed` once reads
 * keep failing. One failed read keeps the last answer; from the second in a row the
 * answer is no longer the pod's, and the row and the rail say its state is unknown.
 */
export function remotePodRead(jobId: string, name: string, q: { data?: RemotePodState; error?: unknown }): { data?: RemotePodState; failed: boolean } {
  if (!q.error) return { data: q.data, failed: false }
  if (!q.data || (READ_MISSES.get(jobId + '/' + name) ?? 0) >= MISSES_BEFORE_UNKNOWN) return { data: undefined, failed: true }
  return { data: q.data, failed: false }
}

/** A pod on a remote host: its log tail, then the host job's own log. */
export async function fetchRemotePodLogs(jobId: string, name: string): Promise<string> {
  const b = await postGateway<{ logs?: string; job_log?: string }>('/host-pod', { job_id: jobId, name, verb: 'logs', lines: 100 })
  return [b?.logs, b?.job_log].filter((s) => typeof s === 'string' && s).join('\n')
}

/** The host list's poll interval, or false to stop: see `HOSTS_LAUNCH_POLL_MS`. */
export function hostsPollMs(state: HostsState | undefined, remoteInFlight: boolean, visible: boolean): number | false {
  if (!visible || !state?.available) return false
  return state.hosts.some(hostInProgress) || remoteInFlight ? HOSTS_LAUNCH_POLL_MS : HOSTS_IDLE_POLL_MS
}

/** What a pod on another host is doing, as a row elsewhere says it: from its last status
 *  read, never assumed running. */
export type PodPhaseWord = 'running' | 'starting' | 'failed' | 'stopped' | 'reading' | 'unknown'
export function podPhaseWord(s: RemotePodState | undefined, readFailed: boolean): PodPhaseWord {
  if (!s) return readFailed ? 'unknown' : 'reading'
  if (s.failed || s.status === 'failed') return 'failed'
  if (s.status === 'up' && !s.inFlight) return s.stuck ? 'unknown' : 'running'
  if (s.inFlight || s.stuck) return 'starting'
  return 'stopped'
}

/** A remote pod's poll interval, or false to stop. After a failed read it is read again
 *  soon, so a pod whose reads keep failing reads unknown in seconds (`remotePodRead`). */
export function remotePodPollMs(state: RemotePodState | undefined, visible: boolean, lastFailed = false): number | false {
  if (!visible) return false
  return !state || state.inFlight || lastFailed ? HOSTS_LAUNCH_POLL_MS : HOSTS_IDLE_POLL_MS
}

interface Reply { ok?: boolean; error?: string }

/** Throws the gateway's own sentence when it refuses. */
function check(r: Reply | undefined, fallback: string): void {
  if (!r || r.ok !== true) throw new Error(r?.error || fallback)
}

/** Starts a launch; answers the new host's id (or `''` when the gateway did not name it). */
export async function launchHost(req: LaunchRequest, fallbackError: string): Promise<string> {
  const r = await postGateway<Reply & { host?: { id?: unknown } }>('/hosts', req)
  check(r, fallbackError)
  return typeof r?.host?.id === 'string' ? r.host.id : ''
}

/** Removes a host Dev Fleet launched: Kiro Crew DELETES the machine. */
export async function removeHost(jobId: string, fallbackError: string): Promise<void> {
  check(await postGateway<Reply>('/hosts/remove', { job_id: jobId }), fallbackError)
}

export async function registerProfile(name: string, region: string, fallbackError: string): Promise<void> {
  check(await postGateway<Reply>('/aws-profiles', { name, region }), fallbackError)
}

/**
 * Saves the pod sign-in on Kiro Crew's own route. `key` is sent only when the
 * owner typed a new one, and only to that route.
 */
export async function saveSignIn(mode: SignInMode, key: string | null, fallbackError: string): Promise<void> {
  check(await postHost<Reply>(SIGN_IN_PATH, key ? { mode, key } : { mode }), fallbackError)
}

/** A waiting host's sign-in code, as Kiro Crew shows it on its Remote Crew card. */
export interface HostSignInCode { url: string; code: string; shownAt: number }

/** Why a host's code cannot be shown: signed in already, not waiting, or another reason. */
export type HostSignInRefusal = { code: string; error: string }

function refusalOf(e: unknown): HostSignInRefusal {
  if (e instanceof DevFleetApiError) {
    try {
      const b = JSON.parse(e.body) as { code?: unknown; error?: unknown }
      return { code: str(b?.code) || `http_${e.status}`, error: str(b?.error) || e.message }
    } catch { return { code: `http_${e.status}`, error: e.message } }
  }
  return { code: (e as { name?: unknown })?.name === 'AppApiPermissionError' ? 'not_approved' : 'failed', error: e instanceof Error ? e.message : String(e) }
}

/** The code a host waiting at `awaiting_signin` shows, on the owner's own session. */
export async function fetchHostSignInCode(jobId: string): Promise<HostSignInCode | HostSignInRefusal> {
  try {
    const b = await postHostSignIn<{ signin?: unknown }>(jobId)
    const s = isObj(b) && isObj(b.signin) ? b.signin : null
    if (s && str(s.code) && /^https:\/\//.test(str(s.url))) return { url: str(s.url), code: str(s.code), shownAt: num(s.shown_at) * 1000 }
    return { code: 'unreadable', error: '' }
  } catch (e) {
    return refusalOf(e)
  }
}

/** Ask Kiro Crew for a new code for a waiting host. */
export async function restartHostSignIn(jobId: string): Promise<HostSignInRefusal | null> {
  try {
    await postHostSignIn(jobId, true)
    return null
  } catch (e) {
    return refusalOf(e)
  }
}

/** Removes the saved pod key; Kiro Crew then sets the mode back to `host`. */
export async function removeSignInKey(fallbackError: string): Promise<void> {
  check(await postHost<Reply>(SIGN_IN_REMOVE_PATH, {}), fallbackError)
}

/** How often, and for how long, Add host reads a new host while its preflight runs. */
export const PREFLIGHT_POLL_MS = 1_500
export const PREFLIGHT_WAIT_MS = 30_000

/**
 * Whether a new host's preflight refused it: `null` while it runs, `''` once it passed
 * (or the lane has none, or the launch moved past it), else Kiro Crew's reason. Only a
 * failure Kiro Crew proved made nothing (`createdNothing`) is a refusal; any other failure
 * stays on the rail as a failed host.
 */
export function preflightRefusal(h: Host | undefined): string | null {
  if (!h) return ''
  if (h.createdNothing && h.status === 'failed') return h.error
  const step = h.steps.find((s) => s.key === 'preflight')
  if (!step || !['pending', 'running'].includes(h.status)) return ''
  return step.state === 'pending' || step.state === 'active' ? null : ''
}

/** Reads the hosts until *jobId*'s preflight is decided (`preflightRefusal`), or the wait ends (`''`). */
export async function awaitPreflight(jobId: string, pollMs = PREFLIGHT_POLL_MS, waitMs = PREFLIGHT_WAIT_MS): Promise<string> {
  const until = Date.now() + waitMs
  for (;;) {
    let verdict: string | null = ''
    try {
      const state = await fetchHosts()
      verdict = state.available ? preflightRefusal(state.hosts.find((h) => h.id === jobId || h.jobId === jobId)) : ''
    } catch { verdict = '' }
    if (verdict !== null || Date.now() + pollMs > until) return verdict ?? ''
    await new Promise((r) => setTimeout(r, pollMs))
  }
}

/** What a forget answered: what may still be in the cloud, or why it was refused. */
export type ForgetResult =
  | { ok: true; mayRemain: [string, string][] }
  | { ok: false; code: string; error: string; forgetAllowedAt: number }

/**
 * Forgets a host whose removal keeps failing, on Kiro Crew's own route and the owner's
 * session. Kiro Crew stops tracking it although it may still exist; `mayRemain` names
 * what to check by hand. Refused before its time (`launch_job_kept`, with when).
 */
export async function forgetHost(jobId: string): Promise<ForgetResult> {
  try {
    const b = await postHostForget<{ forgotten?: unknown; may_remain?: unknown }>(jobId)
    if (!isObj(b) || b.forgotten !== true) return { ok: false, code: 'unreadable', error: '', forgetAllowedAt: 0 }
    return { ok: true, mayRemain: pairs(b.may_remain) }
  } catch (e) {
    let at = 0
    if (e instanceof DevFleetApiError) {
      try { at = num((JSON.parse(e.body) as { forget_allowed_at?: unknown })?.forget_allowed_at) * 1000 } catch { /* not JSON */ }
    }
    return { ok: false, ...refusalOf(e), forgetAllowedAt: at }
  }
}

/** Where a host is in its life, as the rail reads it out. */
export type HostPhase = 'online' | 'online_unsigned' | 'unreachable' | 'starting' | 'needs_sign_in' | 'removing' | 'removal_failed' | 'nothing_created' | 'stopped' | 'failed' | 'cancelled' | 'unknown'

export function hostPhase(h: Host): HostPhase {
  if (h.kind === 'local') return 'online'
  // The list could not be read: what it said last is no longer known to stand.
  if (h.readFailed) return 'unreachable'
  if (h.createdNothing) return 'nothing_created'
  if (h.removing) return h.removalFailures > 0 ? 'removal_failed' : 'removing'
  if (h.awaitingOwnerSignin) return 'needs_sign_in'
  if (h.status === 'done' && h.live && (h.signinLapsed || h.signedIn === false) && h.signIn !== 'skip' && h.signIn !== '') return 'online_unsigned'
  switch (h.status) {
    case 'pending': case 'running': return 'starting'
    case 'awaiting_signin': return 'needs_sign_in'
    case 'done': return !h.live ? 'stopped' : h.signinFailed ? 'online_unsigned' : h.unreachable ? 'unreachable' : 'online'
    case 'failed': return 'failed'
    case 'cancelled': return 'cancelled'
    default: return 'unknown'
  }
}

/**
 * How many of *hosts* count against the app's host limit as the rail shows them: up or on
 * their way, not one that made nothing, and not *except* (a launch whose preflight Add
 * host still waits for). Kiro Crew's `limits.live` can count a launch for a moment
 * before its preflight decides; the page never says the limit is reached on that alone.
 */
export function railLiveCount(hosts: Host[], except = ''): number {
  // Kiro Crew's own rule where it gives one; else up or on its way, and made something.
  // Attached machines count against their own limit, never this one.
  return hosts.filter((h) => h.kind !== 'local' && !h.attached && (h.countsAgainstLimit ?? (h.live && !h.createdNothing)) && !(except && (h.id === except || h.jobId === except))).length
}

/** Whether a host is still being launched or removed, so the list is read again soon. */
export const hostInProgress = (h: Host): boolean => h.removing || ['pending', 'running', 'awaiting_signin'].includes(h.status)

/** Whether a host takes a pod start: its lane carries pods, and it is up and not being removed. */
export const hostTakesPods = (h: Host): boolean => h.kind === 'local' || (h.carriesPods && !h.removing && h.status === 'done' && h.live)

/** Whether a remote host has room for one more pod; `true` when the limit is unknown. */
export const hostHasPodRoom = (h: Host, maxPodsPerHost: number, name: string): boolean =>
  !maxPodsPerHost || h.podNames.includes(name) || h.podNames.length < maxPodsPerHost

/** Close the link Open made to a remote pod, without stopping the pod. */
export async function closeRemoteLink(jobId: string, name: string): Promise<boolean> {
  const b = await postGateway<{ ok?: boolean; closed?: boolean; error?: string }>('/host-pod', { job_id: jobId, name, verb: 'close' })
  if (!b?.ok) throw new Error(b?.error || 'close failed')
  return b.closed === true
}

/** The step a launch is on, if any. */
export const activeStep = (h: Host): HostStep | undefined => h.steps.find((s) => s.state === 'active')

/** How the rail colours a host's phase. */
export type HostTone = 'ok' | 'warn' | 'danger' | 'muted'
const TONES: Record<HostPhase, HostTone> = {
  online: 'ok', online_unsigned: 'warn', unreachable: 'warn', starting: 'warn', removing: 'muted', removal_failed: 'danger', nothing_created: 'muted', needs_sign_in: 'warn', failed: 'danger', stopped: 'muted', cancelled: 'muted', unknown: 'muted',
}
export const hostTone = (p: HostPhase): HostTone => TONES[p]

/**
 * A worktree row as it shows on a remote host: running while its pod is up or
 * on its way up there, with the host's health and no local port (the pod's
 * port is on the host; Open reaches it through a forward).
 */
export function remoteRow<W extends object>(
  w: W, s: RemotePodState | undefined, hostName: string, linkExpiresAt = 0,
  shipped?: { commit: string; dirty: boolean; send?: RemoteSend; at?: number }, readFailed = false, hostRemoving = false,
  podKeySaved = false,
): W {
  // A pod that is up and reports no sign-in while the owner saved a key for pods: it
  // runs from a commit that cannot take one, so it is signed out (as its chat says).
  const unreported = !!s && s.status === 'up' && !s.inFlight && !s.signIn && podKeySaved
  return {
    ...w, running: s ? s.status === 'up' || s.inFlight || s.stuck : true, health: s?.health ?? 0, port: undefined, pod_resources: undefined,
    // Until its first status read lands the row says it is being read, never a failure.
    // A host being removed takes no read: its pods say that, not "state unknown".
    remote_reading: hostRemoving ? 'host_removing' : s ? undefined : readFailed ? 'unread' : 'pending',
    // The pods' key on an attached host: the status's word wins over the start's (the key
    // arrives after it). No key, and none on its way: the pod there starts signed out, and
    // Kiro Crew's sentence says why.
    pod_sign_in: keyOf(s, shipped?.send).signedOut || unreported ? 'none' : s?.signIn ?? undefined,
    remote_port: s?.port || undefined,
    pod_sign_in_note: keyOf(s, shipped?.send).note || undefined,
    pod_sign_in_problem: s?.signInProblem ?? undefined,
    remote_host: hostName, remote_link_expires: linkExpiresAt || undefined,
    remote_phase: s?.phase || undefined,
    remote_commit: s?.commit || shipped?.commit || undefined,
    remote_dirty: shipped?.dirty,
    // The gateway's record of the last send wins: an agent may have sent since this page did.
    remote_send: s?.send ?? shipped?.send,
    // What this page's own start sent shows beside the state only until the next status
    // read lands (the poll after the read the start itself asked for); then in Details alone.
    remote_send_fresh: !!shipped?.send && !!shipped.at && (!s || s.readAt < shipped.at + REMOTE_FACT_HOLD_MS),
  }
}

/** How a remote pod signs in with the pods' key, from its status, else from its start. */
function keyOf(s: RemotePodState | undefined, shipped: RemoteSend | undefined): { signedOut: boolean; note: string } {
  const send = s?.send ?? shipped
  const delivered = s?.keyDelivered ?? send?.keyDelivered ?? null
  const code = (s?.keyDelivered != null ? s.signInCode : send?.signInCode) ?? ''
  const note = (s?.keyDelivered != null ? s.signInNote : '') || send?.signInNote || ''
  return { signedOut: delivered === false && code !== 'pod_key_pending', note }
}

/**
 * Whether a running worktree's pod is on `hostId`. The fleet payload names no
 * host yet, so a pod with no `host` is on this computer (`localId`).
 */
export function podIsOnHost(w: object, hostId: string, localId: string): boolean {
  const host = (w as { host?: unknown }).host
  const on = typeof host === 'string' && host ? host : localId
  return on === hostId
}

/** What a remote start sent: the mode, the pack, the size, the seconds, and why a pack went whole. */
export interface RemoteSend {
  mode: string; pack: string; bytes: number; seconds: number; timings: Record<string, number>; note: string
  /** What the start did to the pod: `starting`, `already_running` (nothing sent, not restarted) or `rebuilding`. */
  outcome: string
  /** On an attached host: whether the pods' key was carried there (`null`: not said), Kiro Crew's code and sentence. */
  keyDelivered?: boolean | null
  signInCode?: string
  signInNote?: string
}
/** A remote start's answer as the row keeps it. */
export function remoteSendOf(r: { mode?: unknown; pack?: unknown; sent_bytes?: unknown; seconds?: unknown; timings?: unknown; pack_note?: unknown; outcome?: unknown; key_delivered?: unknown; sign_in_code?: unknown; sign_in_note?: unknown } | null | undefined): RemoteSend | undefined {
  if (!r || typeof r.mode !== 'string' || !r.mode) return undefined
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
  const timings: Record<string, number> = {}
  if (r.timings && typeof r.timings === 'object') for (const [k, v] of Object.entries(r.timings as Record<string, unknown>)) if (n(v) || v === 0) timings[k] = n(v)
  return { mode: r.mode, pack: typeof r.pack === 'string' ? r.pack : '', bytes: n(r.sent_bytes), seconds: n(r.seconds), timings, note: typeof r.pack_note === 'string' ? r.pack_note : '', outcome: typeof r.outcome === 'string' && r.outcome ? r.outcome : 'starting',
    keyDelivered: typeof r.key_delivered === 'boolean' ? r.key_delivered : null, signInCode: typeof r.sign_in_code === 'string' ? r.sign_in_code : '', signInNote: typeof r.sign_in_note === 'string' ? r.sign_in_note : '' }
}
