/**
 * The Dev Fleet page's React-free model: the fleet payload types, the sync
 * step-marker protocol and its failure tail, the restart identity handshake and
 * its route-independent watcher, the provision progress model, the prune
 * verdict and status labels, the Switch back dismissal receipt and the small
 * formatters the rows use.
 */
import { i18nT } from './i18n'
import { rawHealth } from './devFleetApi'
import { registerModuleStateReset } from './host/moduleStateReset'
import { appStorageKey } from './appName'

const UNDO_DISMISSED_STORAGE_KEY = (): string => appStorageKey('undo-dismissed')

export function readDismissedUndoKey(): string | null {
  try { return window.sessionStorage.getItem(UNDO_DISMISSED_STORAGE_KEY()) }
  catch { return null }
}

export function persistDismissedUndoKey(key: string | null): void {
  try {
    if (key == null) window.sessionStorage.removeItem(UNDO_DISMISSED_STORAGE_KEY())
    else window.sessionStorage.setItem(UNDO_DISMISSED_STORAGE_KEY(), key)
  } catch { /* sessionStorage can be unavailable in hardened browsers */ }
}

/* ─── Constants ─── */
export const POLL_MS = 12000
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/* ─── Sync step marker protocol ─── */
// The backend tags each of its 5 sync steps ("::step::3::npm ci") so the UI can
// name the step in flight and keep the markers out of the log panel. Progress is
// deliberately NOT quantified: the steps differ in duration by more than an
// order of magnitude and vary with network and cache state, so a percentage
// derived from the step index reads as precision the backend does not have — it
// stalls in one band, then jumps. An indeterminate spinner plus the step name
// and elapsed time is the honest signal.
const STEP_MARKER_RE = /^::step::(\d+)::(.+)$/
// The tail of a FAILED step's stderr, re-emitted by the sync runner under its own
// marker. It exists because output ORDER in the runner's single pipe is not
// evidence: a child block-buffers stdout to a pipe and writes stderr unbuffered,
// so the stdout buffer flushes at EXIT -- after the diagnostic. A refused
// `git merge --ff-only` therefore ENDS with `Updating <old>..<new>`, so a bare
// "last output line" rule names that progress line as the reason Pull+Build
// failed. These markers name the failure from the stream diagnostics arrive on.
const STEPERR_MARKER_RE = /^::steperr::(\d+)::([\s\S]*)$/
// The failure diagnosis arrives on the run as `cause`, derived by the gateway
// from the exit code -- never parsed out of this stream, which also carries
// worktree-controlled build output. `::steperr::` does NOT change that: it is
// the raw log tail, rendered as such, and never sets `lastIsCause`.

export function filterStepMarkers(lines: string[]): string[] {
  // Both markers are protocol. `::steperr::` lines are also DUPLICATES -- the
  // runner already streamed each stderr line into the log -- so dropping them
  // keeps the log panel a faithful transcript rather than one with its tail
  // repeated.
  return lines.filter((l) => !STEP_MARKER_RE.test(l) && !STEPERR_MARKER_RE.test(l))
}

/**
 * The failure text for a finished sync OR provision run, from its output alone.
 *
 * Both runners emit the same `::steperr::` markers for the step that failed, so
 * the two failure notices are named by one rule rather than two.
 *
 * Prefers the failing step's stderr tail (`::steperr::`) over the last output
 * line. The last line is only a good guess when the failing process wrote
 * nothing to stdout: npm prints its diagnosis FIRST and its "a complete log of
 * this run can be found in ..." pointer LAST, and git prints `Updating a..b` to
 * stdout before a refused fast-forward errors on stderr -- so in both cases the
 * final line is the least informative one produced. Falls back to that last-line
 * rule for a run from a gateway that emits no `::steperr::` markers.
 */
export function syncFailureTail(out: string[]): string {
  const stderrTail = out
    .map((l) => STEPERR_MARKER_RE.exec(l)?.[2])
    // Blank texts are dropped, not merely trimmed away later: the runner only
    // ever emits non-blank lines, so a `::steperr::0::` with nothing after it can
    // only be a step printing the marker itself — and an all-blank tail would
    // resolve to `''`, which `ErrorNotice` renders as NOTHING. That would let a
    // build script hide the failure notice, which is a bigger gift than the
    // verbatim-output echo it already had.
    .filter((t): t is string => !!t && !!t.trim())
  if (stderrTail.length) return stderrTail.join('\n')
  // The fallback must exclude BOTH markers, not just `::step::`. A run whose only
  // `::steperr::` lines were blank (the forgery above) leaves them as the last
  // lines of the output, and a fallback that skipped only step markers would
  // then render the raw marker as the failure text.
  return [...out].reverse().find(
    (l) => l?.trim() && !STEP_MARKER_RE.test(l) && !STEPERR_MARKER_RE.test(l),
  ) || ''
}

/* ─── Restart identity handshake ─── */
// The cutover (POST /api/gateway/live-target/cutover) returns the unit's start
// identity captured BEFORE the bounce; the restart (POST /api/restart) names none,
// so the page reads it first (`gatewayStartId`). GET /apps/dev-fleet/api/health
// reports the CURRENT one. (It must be the /api/ path: the gateway only proxies /apps/dev-fleet/api/*
// to the backend -- the bare /health is the gateway's own internal liveness
// poll and never reaches the browser.) The UI holds "Restarting — reconnecting"
// until it observes a DIFFERENT identity, so a 200 from the OLD process still
// winding down never counts as recovered (the re-click trap this prevents). A
// restart that re-execs in place keeps the identity; the dashboard reloads the tab
// itself once the gateway is back, on the `restarting` step that restart pushes.
const RESTART_TIMEOUT_MS = 60000

// Recovered iff we captured an identity AND the gateway now reports a different
// one. A null captured id (platform can't report identity) or a null/absent
// current id is NOT recovery — the caller degrades or keeps waiting.
export function gatewayRecovered(
  capturedId: string | null | undefined,
  currentId: string | null | undefined,
): boolean {
  if (capturedId == null || currentId == null) return false
  return String(currentId) !== String(capturedId)
}

/* ─── Route-independent restart watcher ─── */
// The restart alive-poll is decoupled from the DevFleetPage React lifecycle so
// navigating away during the ~6-min build+restart phase does not silently kill
// the poll. An AbortController scoped to the active restart (not to the
// component mount) controls cancellation; the only way to abort is an explicit
// user cancel or a new restart superseding the current one.
let _restartAc: AbortController | null = null

// Run IDs with a sync-poll loop currently in flight, tracked at MODULE scope so
// it survives component unmount/remount. The build poll deliberately outlives
// the DevFleet page (a ~6-min build must still auto-restart if the user leaves),
// so a naive remount would start a SECOND poll for the same run — two loops that
// both see `done` and both fire the restart POST. This registry lets a remount
// detect the in-flight poll and skip re-starting one. Cleared when the loop ends.
export const _activeSyncPolls = new Set<string>()

/** Test seam: stop a restart watcher an earlier test left waiting and forget its in-flight sync runs. */
export function __resetDevFleetModelForTests(): void {
  _restartAc?.abort()
  _restartAc = null
  _activeSyncPolls.clear()
}
registerModuleStateReset(__resetDevFleetModelForTests)


/**
 * Poll the gateway's health endpoint until it comes back with a different
 * start_id, then reload the page. Route-independent: survives React unmount.
 */
export async function awaitGatewayBackGlobal(capturedId: string | null): Promise<'reloaded' | 'timeout' | 'aborted'> {
  _restartAc?.abort()
  const ac = new AbortController()
  _restartAc = ac

  const deadline = Date.now() + RESTART_TIMEOUT_MS
  await sleep(3000)
  while (Date.now() < deadline) {
    if (ac.signal.aborted) return 'aborted'
    try {
      if (capturedId == null) {
        await fetch('/', { signal: AbortSignal.timeout(3000) })
        window.location.reload()
        return 'reloaded'
      }
      // Through the host's scoped client, which throws its `AppApiError` on a
      // non-2xx: a 404 there is the built-in's "backend gone" reload case.
      const res = await rawHealth(AbortSignal.timeout(3000))
      const j = (await res.json().catch(() => null)) as { start_id?: string | null } | null
      if (gatewayRecovered(capturedId, j?.start_id)) { window.location.reload(); return 'reloaded' }
    } catch (e) {
      const status = (e as { name?: string; status?: unknown })?.name === 'AppApiError'
        ? (e as { status: unknown }).status
        : undefined
      if (status === 404) { window.location.reload(); return 'reloaded' }
      /* otherwise the gateway is down mid-bounce */
    }
    await sleep(2000)
  }
  return 'timeout'
}

/* ─── Provision progress model ─── */
// The last non-blank output line — the "current activity" shown inline.
// `::steperr::` markers are protocol, not activity: they are skipped so the
// poll that observes them while the run is still `running` does not promote a
// raw marker as the current step.
export function lastLine(lines: string[] | undefined): string {
  if (!lines) return ''
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]
    if (l?.trim() && !STEPERR_MARKER_RE.test(l)) return l
  }
  return ''
}

// Coarse phase tag derived from provision.py's markers ("[provision] creating
// venv …" then "[provision] building dist …"). Scans newest→oldest so the tag
// reflects the current step; returns null when nothing recognizable is in view.
export function provPhase(lines: string[] | undefined): string | null {
  if (!lines) return null
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = (lines[i] || '').toLowerCase()
    if (l.includes('building dist') || l.includes('npm run build') || l.includes('vite') || l.includes('tsc ')) return 'dist'
    if (l.includes('creating venv') || l.includes('pip install') || l.includes('venv')) return 'venv'
  }
  return null
}

/**
 * Map a machine prune verdict code to a human-readable reason. Used both for
 * candidate rows and for surfacing WHY a kept row was not pruned. Exported so
 * the mapping can be unit-tested directly.
 */
export function pruneVerdictLabel(code?: string): string {
  switch (code) {
    case 'merged': return i18nT('pages.devFleetPage.pr_merged')
    case 'closed': return i18nT('pages.devFleetPage.pr_closed_not_on_main')
    case 'closed_dirty': return i18nT('pages.devFleetPage.pr_closed_uncommitted_changes')
    case 'closed_new_commits': return i18nT('pages.devFleetPage.pr_closed_but_branch_has_newer_commits')
    case 'closed_unverified': return i18nT('pages.devFleetPage.pr_closed_but_verification_unavailable_retry')
    case 'empty': return i18nT('pages.devFleetPage.no_commits_stale')
    case 'merged_dirty': return i18nT('pages.devFleetPage.pr_merged_uncommitted_changes')
    case 'fresh': return i18nT('pages.devFleetPage.created_recently')
    case 'active': return i18nT('pages.devFleetPage.pr_open_or_unmerged_commits')
    case 'merged_new_commits': return i18nT('pages.devFleetPage.pr_merged_but_new_commits_pushed_after_merge')
    case 'merged_unverified': return i18nT('pages.devFleetPage.pr_merged_but_verification_unavailable_retry')
    case 'dirty_check_failed': return i18nT('pages.devFleetPage.git_status_failed')
    default: return code || ''
  }
}

// Per-item prune status -> visual kind, driving the checklist's icon and badge.
export const PRUNE_STATUS_META: Record<string, { kind: 'idle' | 'spin' | 'done' | 'failed' }> = {
  pending: { kind: 'idle' },
  verifying: { kind: 'spin' },
  stopping_pod: { kind: 'spin' },
  removing: { kind: 'spin' },
  done: { kind: 'done' },
  failed: { kind: 'failed' },
}

/**
 * Catalog KEY for each prune status's chip label — kept in its own flat table,
 * beside PRUNE_STATUS_META (add a status to both).
 *
 * Keys, not strings: this is module scope, evaluated once at import, so an
 * `i18nT()` call here would freeze the boot language. `pruneStatusLabel()` does
 * the lookup during render. Flat `Record` of full literal keys indexed inline at
 * the `i18nT()` call, because that is the form `scripts/check-i18n-keys.mjs` can
 * resolve statically. `removing` / `failed` reuse the keys this page already
 * ships for those two words rather than adding duplicates.
 */
const PRUNE_STATUS_LABEL_KEY: Record<string, string> = {
  pending: 'pages.devFleetPage.pending',
  verifying: 'pages.devFleetPage.verifying',
  stopping_pod: 'pages.devFleetPage.stopping_pod',
  removing: 'pages.devFleetPage.removing',
  done: 'pages.devFleetPage.removed',
  failed: 'pages.devFleetPage.failed',
}

/** Localised chip label for a prune status, falling back to the `pending` copy for
 *  the same reason the caller falls back to its meta — the status arrives from the
 *  /api/run poll, so an unrecognised value must still render something.
 *
 *  `hasOwnProperty`, not `in`: a status of `toString` would otherwise resolve to an
 *  inherited Object.prototype member and hand a function to i18next. */
export function pruneStatusLabel(status: string): string {
  return Object.prototype.hasOwnProperty.call(PRUNE_STATUS_LABEL_KEY, status)
    ? i18nT(PRUNE_STATUS_LABEL_KEY[status])
    : i18nT(PRUNE_STATUS_LABEL_KEY.pending)
}

export function fmtElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}

// Colour for the memory readout as the pod approaches its cgroup MemoryMax.
// Crossing MemoryMax is an OOM kill, so the readout shifts warn -> danger as
// the ratio climbs. No ceiling (mem_max absent) -> neutral, since there is
// nothing to be close to.
export function memColor(current: number | null | undefined, max: number | null | undefined): string {
  if (current == null || max == null || max <= 0) return 'var(--muted)'
  const ratio = current / max
  if (ratio >= 0.9) return 'var(--danger)'
  if (ratio >= 0.75) return 'var(--warn)'
  return 'var(--muted)'
}

export interface PodResources {
  mem_current?: number | null
  mem_max?: number | null
  cpu_pct?: number | null
  tasks?: number | null
  home_bytes?: number | null
}

interface FleetTotals {
  pod_home_bytes?: number | null
  orphan_pods?: number | null
}

/* ─── Types ─── */
export interface IssueRef { number: number; url?: string | null }
export interface TicketRef { id: string; url?: string | null }
interface PrInfo { number?: number; state?: string; url?: string; isDraft?: boolean; title?: string }
export interface Worktree {
  name: string; branch?: string; is_main?: boolean; running?: boolean
  /** The checked-out commit, short (`git rev-parse HEAD`), for a row on no branch. */
  head?: string
  has_dist?: boolean; dirty?: boolean; port?: number; health?: number; behind?: number
  last_updated_at?: number
  pr?: PrInfo | null; shipped?: boolean
  issues?: IssueRef[]; tickets?: TicketRef[]; summary?: string | null
  own_commits?: number; real_dirty?: boolean; is_live?: boolean; is_staged?: boolean; legacy?: boolean
  // Breakdown of what makes the tree dirty, from the detail payload. A tree
  // whose only dirt is untracked files (dirty_tracked === false) is removable
  // by discarding them; one with modified tracked files is not.
  dirty_tracked?: boolean | null; dirty_untracked?: number; dirty_untracked_paths?: string[]
  path?: string
  provision_run_id?: string | null
  // Per-pod system resources (running pods on Linux only); absent otherwise.
  pod_resources?: PodResources | null
  // `died` on a host with no systemd: the pod's process went away without a stop (a
  // crash, a kill, a container restart). Start pod starts it again.
  pod_process?: string | null
  /** Why a running pod booted signed out (`pod ls --json`'s `sign_in_problem`), or null. */
  pod_sign_in_problem?: string | null
  /** How a running pod's last boot signed in (`host`, `api_key`, `host_login`, `none`), or null. */
  pod_sign_in?: string | null
  /** Kiro Crew's sentence for a remote pod's sign-in (an attached host's `sign_in_note`). */
  pod_sign_in_note?: string
  // Set by the page on a row shown under a remote host: its pod runs there, and
  // when the link Open made to it closes (epoch ms), while one is open.
  remote_host?: string
  /** The other hosts with a pod of this worktree, each with what its last status read says; unset when none. */
  runs_elsewhere?: { host: string; phase: 'running' | 'starting' | 'failed' | 'stopped' | 'reading' | 'unknown' }[]
  remote_link_expires?: number
  /** On a remote host: the phase its pod is in, the commit it was shipped, and whether uncommitted changes stayed behind. */
  remote_phase?: string
  remote_commit?: string
  remote_dirty?: boolean
  /** On a remote host: its pod's first status read has not landed yet (or could not be made), or the host is being removed. */
  remote_reading?: 'pending' | 'unread' | 'host_removing'
  /** On a remote host: how long, in seconds, its lane keeps a pod's status read, where Kiro Crew says. */
  remote_read_keep?: number
  /** On a remote host: the pod's port there, when Kiro Crew says. */
  remote_port?: number
  /** On a remote host: what the start sent (`remotePods.up`'s answer). */
  remote_send?: import('./devFleetHosts').RemoteSend
  /** The last send is this page's own start and no status read came after it. */
  remote_send_fresh?: boolean
}
export interface UndoTarget { name: string; path: string }
/**
 * The host's pod backend, from the gateway: `{ backend: 'detached', not_enforced }` on a
 * Linux host with no systemd, whose pods have no memory, CPU or task limit and are not
 * restarted after a crash; `{}` with a service manager; absent or null while unknown.
 */
export interface PodBackend { backend?: string; not_enforced?: string[] }
/** Whether the host's pods run with no limit enforced (the detached backend). */
export const limitsNotEnforced = (b: PodBackend | null | undefined): boolean => b?.backend === 'detached'
export interface FleetData { pod_backend?: PodBackend | null; /** Why this refresh could not list the running pods, or null. */ pods_unreadable?: string | null; worktrees: Worktree[]; error?: string; needs_setup?: boolean; main_repo?: string; main_repo_inferred?: boolean; base_branch?: string; /** Whether pull requests can be read (a GitHub remote); `false` hides the PR slot. */ prs?: boolean; sync_run_id?: string; build_pending?: boolean; gateway_service_active?: boolean; gateway_service_reason?: string | null; pods_available?: boolean; pods_unavailable_reason?: string | null; serving_install_reason?: string | null; staged_target?: string | null; staged_cancel_available?: boolean; undo_target?: UndoTarget | null; live_state_known?: boolean; live_verified?: boolean; live_target_pinned?: boolean; restore_restart_pending?: boolean; manual_restart?: string; fleet_totals?: FleetTotals }
// `lastIsCause` distinguishes the two things `last` can hold. A gateway-composed
// diagnosis is decision-critical prose ending in the action to take, so it must
// not render in the muted 11.5px monospace the raw log tail uses.
export interface SyncRun { rid: string; status: 'running' | 'done' | 'error'; lines: string[]; startedAt: number; exit?: number | null; last?: string; lastIsCause?: boolean; stepLabel?: string }
// Provision run state: the FULL output is kept (not just the last
// line) so the expandable log panel can show everything, and a failed run
// persists (failed=true) until the user dismisses it rather than vanishing.
export interface ProvRun {
  rid?: string; status: 'starting' | 'running' | 'done' | 'failed'; lines: string[]; startedAt: number; exit?: number | null; failed?: boolean; done?: boolean
  /** The notice's title when it is not a provision (a remote pod that failed or may be stuck). */
  title?: string
  /** A remote pod that may be stuck (not judged failed): its state reads so. */
  stuck?: boolean
  /** A failure's one sentence and its Details, when they are not read from `lines`. */
  reason?: { summary: string; details: string }
  /** A remote pod that went down under a status read: the row offers Start pod beside Dismiss. */
  gone?: boolean
}
export interface RebaseResult { kind: 'ok' | 'conflict' | 'error'; text: string }

export type PruneDialog = { candidates: { name: string; code?: string; unmerged_commits?: boolean }[]; kept: { name: string; code?: string; dirty?: boolean; dirty_tracked?: boolean | null; dirty_untracked?: number; dirty_untracked_paths?: string[] }[]; scanned: number }
export type PruneProgress = { names: string[]; items: Record<string, { status: string; error?: string | null; code?: string }>; done: number; total: number; running: boolean }

/* ─── Stage: the one word a feature row is filed under ─── */
// A running pod outranks everything; a merged PR files a row under Merged
// whether or not it is built, because the next step there is removing it.
export type Stage = 'running' | 'ready' | 'not_built' | 'merged'
export const STAGE_ORDER: readonly Stage[] = ['running', 'ready', 'not_built', 'merged']

const prStateOf = (w: Worktree) => String(w.pr?.state || '').toUpperCase()

/**
 * The summary's counts by stage for the place in view. *onHost* is the names of the pods
 * that run on the chosen remote host, or `null` for this computer: there a worktree runs
 * when its pod runs on that host, and is otherwise ready (the host builds it) or merged.
 */
export function countStages(rows: Worktree[], onHost: Set<string> | null): Record<Stage, number> {
  const out = Object.fromEntries(STAGE_ORDER.map((s) => [s, 0])) as Record<Stage, number>
  for (const w of rows) {
    if (!onHost) { out[stageOf(w)] += 1; continue }
    const local = stageOf({ ...w, running: false })
    out[onHost.has(w.name) ? 'running' : local === 'merged' ? 'merged' : 'ready'] += 1
  }
  return out
}

export function stageOf(w: Worktree): Stage {
  if (w.running) return 'running'
  if (prStateOf(w) === 'MERGED') return 'merged'
  return w.has_dist ? 'ready' : 'not_built'
}

/** 2xx/3xx answers, and 401/403 (serving but auth-gated): the pod is up
 *  (pod/runtime_client.py's health() contract; anonymous probes get 403). */
export function podHealthy(w: Worktree): boolean {
  return !!w.health && ((w.health >= 200 && w.health < 400) || w.health === 401 || w.health === 403)
}

/** The PR state a row shows. `unknown` is a state the UI does not model. */
export type PrView = 'open' | 'draft' | 'closed' | 'merged' | 'unknown'
export function prView(w: Worktree): PrView | null {
  if (!w.pr) return null
  const s = prStateOf(w)
  if (s === 'MERGED') return 'merged'
  if (s === 'DRAFT' || w.pr.isDraft) return 'draft'
  if (s === 'OPEN') return 'open'
  if (s === 'CLOSED') return 'closed'
  return 'unknown'
}

// Secondary key of the status sort: active work (open, then draft) floats up
// and finished work (closed, then merged) sinks within its stage.
const PR_RANK: Record<PrView | 'none', number> = { open: 0, draft: 1, none: 2, unknown: 2, closed: 3, merged: 4 }

export type SortKey = 'status' | 'recent' | 'name' | 'behind'

/** Order feature rows for `sortBy`; ties fall back to the name. */
export function sortRows(rows: Worktree[], sortBy: SortKey, compareText: (a: string, b: string) => number): Worktree[] {
  const stageRank = (w: Worktree) => STAGE_ORDER.indexOf(stageOf(w))
  const prRank = (w: Worktree) => PR_RANK[prView(w) ?? 'none']
  return [...rows].sort((a, b) => {
    const byName = compareText(a.name, b.name)
    if (sortBy === 'name') return byName
    if (sortBy === 'recent') return ((b.last_updated_at || 0) - (a.last_updated_at || 0)) || byName
    if (sortBy === 'behind') return ((b.behind || 0) - (a.behind || 0)) || byName
    return (stageRank(a) - stageRank(b)) || (prRank(a) - prRank(b)) || byName
  })
}
