/**
 * The right side of the page: the toolbar with its summary line, the main
 * checkout strip, and the two row lists ("Pods on <host>" and "Branches").
 * Each feature row shows its stage, its pull request and its age, leads with
 * the one action its stage needs, and keeps the rest in its menu. What a row
 * draws under itself (a failed rebase, the provision log, the detail panel)
 * is here too.
 */
import { type CSSProperties, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { Btn, Badge, Clickable, ContentSkeleton, ErrorNotice, InfoTip, SearchInput, SimpleSelect } from './host/ui'
import { ChevronRight, Ellipsis, GitBranch, LoaderCircle, RefreshCw, Server, Tag, Trash2, AlertTriangle } from 'lucide-react'
import { i18nT } from './i18n'
import { fmtBytes, fmtNumber, fmtRelative } from './host/format'
import {
  filterStepMarkers, fmtElapsed, podHealthy, prView, stageOf, STAGE_ORDER, type FleetData, type PrView, type ProvRun,
  type RebaseResult, type SortKey, type Stage, type SyncRun, type UndoTarget, type Worktree,
} from './devFleetPageModel'
import {
  DetailPanel, DevFleetProvStepper, DevFleetRowActions, DevFleetSyncStepper, PodReadout, ProvLogPre, iconLabel,
} from './DevFleetPageRow'
import { MenuBtn } from './DevFleetPageMenus'
import type { RemoteSend } from './devFleetHosts'
import { wholeNoteNumbers, type FetchBases } from './devFleetCheckout'
import { ReasonText } from './devFleetReason'

/** What the lists read from the page and the actions they call. */
export interface DevFleetListCtx {
  fleet: FleetData | undefined
  /** The sign-in mode set for pods (`pods.sign_in`), when read; a pod on another one says so in its chip's title. */
  podSignInMode?: string
  busy: Record<string, boolean>
  prov: Record<string, ProvRun | null>
  provLogOpen: Record<string, boolean>
  expanded: Record<string, boolean>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  detail: Record<string, any>
  detailLoading: Record<string, boolean>
  podLogs: Record<string, string>
  podLogsLoading: Record<string, boolean>
  syncRun: SyncRun | null
  syncLogOpen: boolean
  setSyncLogOpen: Dispatch<SetStateAction<boolean>>
  dismissSync: (rid?: string) => void
  dismissProv: (name: string) => Promise<void>
  toggleProvLog: (name: string) => void
  rebaseResult: Record<string, RebaseResult>
  dismissRebaseResult: (name: string) => void
  gatewayMutating: boolean
  liveStateUnknown: boolean
  stagedWorktree: Worktree | null
  liveWorktree: Worktree | null
  podsAvailable: boolean
  /**
   * The remote host chosen in the rail, by name; unset for this computer. On a host a row's
   * primary action is Start pod whatever is built here: the host builds the pod itself.
   */
  onHost?: string
  /** Why the chosen host takes no pod, as Kiro Crew's data says (`pods_refusal`); `''` when it does. */
  hostNoPods?: string
  /** The pods could not be read: a row's pod state is unknown, so it offers no pod start. */
  stateUnknown?: boolean
  act: (name: string, kind: string) => Promise<void>
  /** Close the link Open made to a pod on a remote host, without stopping it. */
  closeRemoteLink?: (name: string) => void
  launchQa: (name: string) => void
  provision: (name: string) => Promise<void>
  syncMain: () => Promise<void>
  rebaseWorktree: (name: string) => Promise<void>
  restartGateway: () => Promise<void>
  makeLive: (w: Worktree | UndoTarget, opts?: { undo?: boolean }) => Promise<void>
  /** A restore waits on a manual restart: Kiro Crew refuses an in-place restart until then. */
  restorePending?: boolean
  toggleExpand: (name: string) => Promise<void>
  removeByName: (w: Worktree) => Promise<void>
  removeWorktree: (name: string, d: Worktree) => Promise<void>
  loadPodLogs: (name: string) => Promise<void>
  relTime: (epoch: number | null | undefined) => string
  /** Open the owner's Change dialog for the checkout. */
  changeCheckout?: () => void
  /** Whether remote starts from this checkout fetch missing old versions first; `undefined` when unknown. */
  fetchBases?: FetchBases
  setFetchBasesOn?: (on: boolean) => void
}

/* ─── Stage and pull-request labels ─── */
const STAGE_COLOR: Record<Stage, string> = {
  running: 'var(--ok)', ready: 'var(--info)', not_built: 'var(--muted)', merged: 'var(--aim)',
}
// Literal keys so the catalog checks see each one.
const STAGE_LABEL: Record<Stage, () => string> = {
  running: () => i18nT('pages.devFleetPage.stage_running'),
  ready: () => i18nT('pages.devFleetPage.stage_ready'),
  not_built: () => i18nT('pages.devFleetPage.stage_not_built'),
  merged: () => i18nT('pages.devFleetPage.stage_merged'),
}
const PR_LABEL: Record<PrView, () => string> = {
  open: () => i18nT('pages.devFleetPage.pr_state_open'),
  draft: () => i18nT('pages.devFleetPage.pr_state_draft'),
  closed: () => i18nT('pages.devFleetPage.pr_state_closed'),
  merged: () => i18nT('pages.devFleetPage.pr_state_merged'),
  unknown: () => '\u2026',
}
const PR_VARIANT: Record<PrView, string> = { open: 'ok', draft: 'warn', closed: 'err', merged: 'aim', unknown: 'warn' }

const Dot = ({ color }: { color: string }) => <span className="dfl-dot" style={{ background: color }} aria-hidden />

/** Why a running pod booted signed out, by the CLI's code (the tool's `pod_sign_in.SIGN_IN_PROBLEMS`). */
const SIGN_IN_PROBLEM: Record<string, () => string> = {
  locked: () => i18nT('pages.devFleetPage.pod_problem_locked'),
  not_allowed: () => i18nT('pages.devFleetPage.pod_problem_not_allowed'),
  no_lend_grant: () => i18nT('pages.devFleetPage.pod_problem_no_lend_grant'),
  no_host_gateway: () => i18nT('pages.devFleetPage.pod_problem_no_host_gateway'),
  host_not_signed_in: () => i18nT('pages.devFleetPage.pod_problem_host_not_signed_in'),
}

function stageHint(w: Worktree, stage: Stage, podsAvailable: boolean): string {
  if (stage === 'running') {
    return podHealthy(w)
      ? i18nT('pages.devFleetPage.qa_pod_is_running_click_open_to_use_it')
      : i18nT('pages.devFleetPage.qa_pod_is_running_but_failing_its_health_check')
  }
  if (stage === 'ready' && w.pod_process === 'died') return i18nT('pages.devFleetPage.pod_process_died_hint')
  if (stage === 'ready') {
    return podsAvailable
      ? i18nT('pages.devFleetPage.stage_ready_hint')
      : i18nT('pages.devFleetPage.built_but_pods_cannot_run_on_this_host_preview_i')
  }
  if (stage === 'not_built') return i18nT('pages.devFleetPage.no_venv_ui_build_yet_provision_builds_this_workt')
  return i18nT('pages.devFleetPage.pr_merged')
}

/** How a running pod signed in, as a chip: the same on this computer and on a host. */
/** A pod on another host, as a row here says it: its last status read's word. */
const ELSEWHERE_PHASE: Record<string, () => string> = {
  running: () => i18nT('pages.devFleetPage.stage_running'),
  starting: () => i18nT('pages.devFleetPage.host_starting'),
  failed: () => i18nT('pages.devFleetPage.failed'),
  stopped: () => i18nT('pages.devFleetPage.host_stopped'),
  reading: () => i18nT('pages.devFleetPage.pod_reading'),
  unknown: () => i18nT('pages.devFleetPage.pod_state_unknown'),
}
const SIGN_IN_CHIP: Record<string, () => string> = {
  host: () => i18nT('pages.devFleetPage.pod_sign_in_host'),
  api_key: () => i18nT('pages.devFleetPage.pod_sign_in_api_key'),
  host_login: () => i18nT('pages.devFleetPage.pod_sign_in_host_login'),
  none: () => i18nT('pages.devFleetPage.pod_sign_in_none'),
}

/**
 * What a remote start sent, in the row's Details: nothing (the host already has the
 * commit, or public main has it), or the pack, its size and the seconds per step. A pack
 * sent whole because objects were missing here is one sentence, its note in Details.
 */
/**
 * What a row names below its own: its branch, or on no branch (git's `HEAD`) the short
 * commit it is on; `''` when that is the row's name.
 */
export function branchText(w: Worktree): string {
  if (w.branch && w.branch !== 'HEAD') return w.branch === w.name ? '' : w.branch
  return (w.remote_commit || w.head || '').slice(0, 7)
}

/** The one fact a remote pod row shows at rest beside its state: what its last start sent. */
function remoteFact(s: RemoteSend | undefined): string {
  if (!s) return ''
  if (s.outcome === 'already_running') return i18nT('pages.devFleetPage.already_running')
  if (s.outcome === 'rebuilding') return i18nT('pages.devFleetPage.rebuilding')
  return s.mode === 'present' || s.mode === 'github'
    ? i18nT('pages.devFleetPage.nothing_sent')
    : i18nT('pages.devFleetPage.sent_size', { size: fmtBytes(s.bytes) })
}

/**
 * Everything a remote pod row knows beyond its state, in ONE closed Details: the phase,
 * the commit it shipped and what stayed behind, what the last start sent (pack, size,
 * seconds per step), why a pack went whole with its command, the Fetch first switch beside
 * that note, the open link, and a failure's own lines.
 */
function RemotePodDetails({ w, c, failure }: { w: Worktree; c: DevFleetListCtx; failure?: string }) {
  const s = w.remote_send
  const fb = c.fetchBases
  const onFetch = c.setFetchBasesOn
  const numbers = s?.note ? wholeNoteNumbers(s.note) : null
  const offer = !!numbers && !!fb?.supported && !fb.on && !!onFetch
  const secs = s ? fmtNumber(Math.round(s.seconds * 10) / 10) : ''
  const line = !s ? '' : s.mode === 'present'
    ? i18nT('pages.devFleetPage.remote_sent_nothing')
    : s.mode === 'github'
      ? i18nT('pages.devFleetPage.remote_sent_public')
      : [s.pack === 'thin' ? i18nT('pages.devFleetPage.remote_sent_thin') : s.pack === 'whole' ? i18nT('pages.devFleetPage.remote_sent_whole') : '',
        i18nT('pages.devFleetPage.remote_sent', { size: fmtBytes(s.bytes), s: secs })].filter(Boolean).join(' \u00b7 ')
  const steps = s ? Object.entries(s.timings).map(([k, v]) => `${k} ${fmtNumber(v)} s`).join(' \u00b7 ') : ''
  return (
    <details className="dfl-details dfl-line2 dfl-rowdetails" data-testid={`fleet-remote-details-${w.name}`}>
      <summary>{i18nT('pages.devFleetPage.reason_details')}</summary>
      <div className="dfl-line2 dfl-wrap" data-testid={`fleet-remote-shipped-${w.name}`}>
        {/* What the last start did, once it is no longer beside the state. */}
        {s && !w.remote_send_fresh ? <span className="dfl-mut" data-testid={`fleet-remote-fact-details-${w.name}`}>{remoteFact(s)}</span> : null}
        {w.remote_phase ? <span className="dfl-mut">{i18nT('pages.devFleetPage.remote_row_phase', { phase: w.remote_phase })}</span> : null}
        {w.remote_commit ? <span className="dfl-mut" style={{ fontFamily: 'ui-monospace, monospace' }}>{i18nT('pages.devFleetPage.remote_row_commit', { commit: w.remote_commit.slice(0, 7) })}</span> : null}
        {w.remote_dirty === true ? <span className="dfl-mut" style={{ color: 'var(--warn)' }}>{i18nT('pages.devFleetPage.remote_row_dirty')}</span> : null}
        {w.remote_dirty === false ? <span className="dfl-mut">{i18nT('pages.devFleetPage.remote_row_clean')}</span> : null}
      </div>
      {s ? (
        <div className="dfl-line2 dfl-wrap" data-testid={`fleet-remote-send-${w.name}`}>
          <span className="dfl-mut" data-testid={`fleet-remote-send-line-${w.name}`}>{line}</span>
          {steps ? <span className="dfl-mut" data-testid={`fleet-remote-send-steps-${w.name}`}>{steps}</span> : null}
        </div>
      ) : null}
      {s?.note ? (
        <div className="dfl-line2 dfl-wrap">
          <span className="dfl-mut" role="note" data-testid={`fleet-remote-pack-note-${w.name}`}>
            <ReasonText text={`${i18nT('pages.devFleetPage.remote_pack_whole')}\n${s.note}`} />
          </span>
          {offer && numbers ? (
            <span data-testid={`fleet-fetch-bases-offer-${w.name}`}>
              <Btn onClick={() => onFetch?.(true)}>{i18nT('pages.devFleetPage.fetch_bases_offer')}</Btn>{' '}
              <span className="dfl-mut">{i18nT('pages.devFleetPage.fetch_bases_what', { n: fmtNumber(numbers.n), mib: numbers.mib })}</span>
            </span>
          ) : null}
        </div>
      ) : null}
      {s?.note && fb?.on && onFetch ? (
        <div className="dfl-line2" data-testid={`fleet-fetch-bases-on-${w.name}`}>
          <span className="dfl-mut">{i18nT('pages.devFleetPage.fetch_bases_on')}</span>
          <button type="button" className="dfl-link" onClick={() => onFetch(false)}>{i18nT('pages.devFleetPage.turn_off')}</button>
        </div>
      ) : null}
      {w.remote_link_expires && c.closeRemoteLink ? (
        <div className="dfl-line2" data-testid={`fleet-remote-link-${w.name}`}>
          <span className="dfl-mut">{i18nT('pages.devFleetPage.remote_link_open', { when: fmtRelative(w.remote_link_expires) })}</span>
          <button type="button" className="dfl-link" onClick={() => c.closeRemoteLink?.(w.name)}>{i18nT('pages.devFleetPage.close_link')}</button>
        </div>
      ) : null}
      {failure ? <pre className="dfl-details-pre" data-testid={`provision-error-details-${w.name}`}>{failure}</pre> : null}
    </details>
  )
}

/** A remote pod's one state at the right of its row, with its timer and its one fact. */
function RemoteState({ w, pr, c }: { w: Worktree; pr: ProvRun; c: DevFleetListCtx }) {
  // One chip at rest: a failed state is one; a fresh start's fact shows only beside a running one.
  const fact = w.remote_send_fresh && !pr.failed ? remoteFact(w.remote_send) : ''
  return (
    <div className="dfl-wide dfl-remote-state">
      {pr.failed ? (
        <span className="dfl-tag" data-tone={pr.stuck ? 'warn' : 'danger'} data-testid={`fleet-remote-state-${w.name}`}>{pr.stuck ? pr.title : i18nT('pages.devFleetPage.failed')}</span>
      ) : (
        <span className="dfl-stage" data-testid={`fleet-remote-state-${w.name}`}>
          <LoaderCircle size={12} className="lucide-inline animate-spin" style={{ color: 'var(--accent)' }} aria-hidden />
          {i18nT('pages.devFleetPage.provisioning')}
          <span className="dfl-mut" style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtElapsed(Date.now() - pr.startedAt)}</span>
        </span>
      )}
      {fact ? <span className="dfl-tag" data-testid={`fleet-remote-fact-${w.name}`}>{fact}</span> : null}
      {/* A pod that went down under it (the host restarted, the pod stopped) starts again here. */}
      {pr.failed && pr.gone ? <Btn onClick={() => { void c.act(w.name, 'up') }} disabled={!!c.hostNoPods} title={c.hostNoPods || undefined}>{i18nT('pages.devFleetPage.start_pod')}</Btn> : null}
      {pr.failed ? <Btn onClick={() => { void c.dismissProv(w.name) }}>{i18nT('pages.devFleetPage.dismiss')}</Btn> : null}
    </div>
  )
}

function StageLabel({ w, podsAvailable, unknown, onHost }: { w: Worktree; podsAvailable: boolean; unknown?: boolean; onHost?: string }) {
  // On a host what is built here does not matter: the host builds the pod.
  const local = stageOf(w)
  const stage: Stage = onHost && local === 'not_built' ? 'ready' : local
  if (w.remote_reading === 'host_removing') {
    return (
      <span className="dfl-stage" data-testid={`fleet-remote-host-removing-${w.name}`}>
        <Dot color="var(--muted)" />{i18nT('pages.devFleetPage.pod_host_removing')}
      </span>
    )
  }
  if (w.remote_reading) {
    // A pod on a host whose first status read has not landed: neutral, one word, and on a
    // lane that keeps its reads the longest that wait can be ("Reading · ≤ 10 min").
    const word = i18nT(w.remote_reading === 'unread' ? 'pages.devFleetPage.pod_state_unknown' : 'pages.devFleetPage.pod_reading')
    const upTo = w.remote_reading === 'pending' && w.remote_read_keep
      ? `\u2264 ${i18nT('pages.devFleetPage.host_elapsed_min', { n: fmtNumber(Math.max(1, Math.ceil(w.remote_read_keep / 60))) })}`
      : ''
    return (
      <span className="dfl-stage" title={i18nT(w.remote_reading === 'unread' ? 'pages.devFleetPage.pod_state_unknown_hint' : 'pages.devFleetPage.pod_reading')} data-testid={`fleet-remote-reading-${w.name}`}>
        <Dot color="var(--muted)" />{word}{upTo ? <span className="dfl-mut" data-testid={`fleet-remote-reading-up-to-${w.name}`}>{upTo}</span> : null}
      </span>
    )
  }
  if (unknown && stage === 'ready') {
    return (
      <span className="dfl-stage" title={i18nT('pages.devFleetPage.pod_state_unknown_hint')} data-testid={`fleet-state-unknown-${w.name}`}>
        <Dot color="var(--muted)" />{i18nT('pages.devFleetPage.pod_state_unknown')}
      </span>
    )
  }
  const sick = stage === 'running' && !podHealthy(w)
  const died = stage === 'ready' && w.pod_process === 'died'
  return (
    <span className="dfl-stage" title={onHost && local === 'not_built' ? i18nT('pages.devFleetPage.source_remote_builds', { host: onHost }) : stageHint(w, stage, podsAvailable)} data-testid={died ? `fleet-pod-died-${w.name}` : undefined}>
      <Dot color={sick || died ? 'var(--danger)' : STAGE_COLOR[stage]} />
      {sick ? i18nT('pages.devFleetPage.stage_unhealthy') : died ? i18nT('pages.devFleetPage.pod_process_died') : STAGE_LABEL[stage]()}
    </span>
  )
}

function PrPill({ w }: { w: Worktree }) {
  const view = prView(w)
  if (!view) return <span className="dfl-mut" style={{ opacity: 0.5 }}>{'\u2014'}</span>
  const word = PR_LABEL[view]()
  const text = w.pr?.number ? i18nT('pages.devFleetPage.pr_number_state', { number: String(w.pr.number), state: word }) : word
  // The cell clips the pill rather than letting it run into the next column.
  const pill = <Badge variant={PR_VARIANT[view]} style={{ whiteSpace: 'nowrap', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }}>{text}</Badge>
  const title = w.pr?.title || text
  return w.pr?.url
    ? <a className="dfl-pr" href={w.pr.url} target="_blank" rel="noopener noreferrer" title={title} style={{ textDecoration: 'none' }}>{pill}</a>
    : <span className="dfl-pr" title={title}>{pill}</span>
}

/** The live, live-unverified and restart-pending badges a row or the main strip wears. */
function LiveBadges({ w, c }: { w: Worktree; c: DevFleetListCtx }) {
  const cmd = c.fleet?.manual_restart || 'kirocrew restart'
  return (
    <>
      {/* live_verified false: the pointer names this row but a packaged gateway
          cannot confirm it runs this checkout, so the badge asks, not asserts,
          and the reason is visible text rather than a hover-only tooltip. */}
      {w.is_live ? (c.fleet?.live_verified === false
        ? <>
            <Badge variant="warn" className="text-[10px] px-1.5 py-0" title={i18nT('pages.devFleetPage.marked_live_but_this_install_cant_confirm_it')}>{i18nT('pages.devFleetPage.live_unverified')}</Badge>
            <span className="text-[10px] text-muted" data-testid="fleet-live-unverified-reason" style={{ overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: '1 1 0%', whiteSpace: 'nowrap' } as CSSProperties}>{i18nT('pages.devFleetPage.marked_live_but_this_install_cant_confirm_it')}</span>
          </>
        : <Badge variant="aim" className="text-[10px] px-1.5 py-0" title={i18nT('pages.devFleetPage.the_live_gateway_on_this_port_runs_from_this_che')}>{i18nT('pages.devFleetPage.live')}</Badge>) : null}
      {/* A staged cutover outlives the toast that announced it. */}
      {w.is_staged ? <Badge variant="warn" className="text-[10px] px-1.5 py-0" title={c.stagedWorktree?.name === w.name
        ? i18nT('pages.devFleetPage.cutover_staged_run_cmd_to_finish_or_cancel', { cmd })
        : i18nT('pages.devFleetPage.cutover_staged_run_the_restart_command_to_finish', { cmd })}>{i18nT('pages.devFleetPage.restart_pending')}</Badge> : null}
    </>
  )
}

/** A failed or conflicting rebase, as its own block under the row. */
function RebaseFailure({ w, c }: { w: Worktree; c: DevFleetListCtx }) {
  const rr = c.rebaseResult[w.name]
  if (!rr || rr.kind === 'ok') return null
  return (
    <div style={{ margin: '0 0 10px' }}>
      <ErrorNotice message={rr.text} askAgent onDismiss={() => c.dismissRebaseResult(w.name)} testId={`rebase-error-${w.name}`} />
    </div>
  )
}

const actionProps = (w: Worktree, c: DevFleetListCtx) => ({
  w, fleet: c.fleet, busy: c.busy, rebaseResult: c.rebaseResult, syncRun: c.syncRun,
  gatewayMutating: c.gatewayMutating, liveStateUnknown: c.liveStateUnknown, stagedWorktree: c.stagedWorktree,
  liveWorktree: c.liveWorktree, dismissRebaseResult: c.dismissRebaseResult, act: c.act, launchQa: c.launchQa,
  provision: c.provision, syncMain: c.syncMain, rebaseWorktree: c.rebaseWorktree,
  restartGateway: c.restartGateway, makeLive: c.makeLive, restorePending: !!c.restorePending,
  podsAvailable: c.podsAvailable,
  removeByName: c.removeByName, onHost: c.onHost, hostNoPods: c.hostNoPods,
})

/* ─── One feature row ─── */
function Row({ w, c }: { w: Worktree; c: DevFleetListCtx }) {
  const open = !!c.expanded[w.name]
  const pr = c.prov[w.name]
  const behind = w.behind ?? 0
  const detail = c.detail[w.name]
  // A remote pod that failed or may be stuck: one sentence, the rest in the row's Details.
  const remoteFailure = w.remote_host && pr?.failed
    ? { sentence: pr.reason?.summary || pr.lines[0] || pr.title || '', details: pr.reason?.details ?? '' }
    : null
  return (
    <li className="dfl-item" data-testid={`fleet-row-${w.name}`} data-stage={stageOf(w)}>
      <div className="dfl-row">
        <div className="dfl-namecell">
          <div className="dfl-line">
            <Clickable
              className="dfl-expand"
              aria-label={open ? i18nT('pages.devFleetPage.collapse') : i18nT('pages.devFleetPage.expand')}
              aria-expanded={open}
              onClick={() => { void c.toggleExpand(w.name) }}
            >
              <ChevronRight size={14} className="lucide-inline" aria-hidden style={{ color: 'var(--muted)', flex: 'none', transform: open ? 'rotate(90deg)' : 'none', transition: 'transform .12s' }} />
              <span className="dfl-name">{w.name}</span>
            </Clickable>
            {w.dirty ? <span title={i18nT('pages.devFleetPage.uncommitted_changes')} style={{ color: 'var(--warn)' }}>{'\u2022'}<span className="dfl-sr">{i18nT('pages.devFleetPage.uncommitted_changes')}</span></span> : null}
            <LiveBadges w={w} c={c} />
            {w.runs_elsewhere ? <span className="dfl-tag" data-testid={`fleet-runs-elsewhere-${w.name}`}
              data-tone={w.runs_elsewhere.some((e) => e.phase === 'failed') ? 'warn' : undefined}>
              {w.runs_elsewhere.map((e) => i18nT('pages.devFleetPage.remote_phase', { host: e.host, phase: ELSEWHERE_PHASE[e.phase]() })).join(' \u00b7 ')}</span> : null}
          </div>
          {/* The branch when it is not the row's name, and a running pod's port and readout. */}
          {branchText(w) || w.running ? (
            <div className="dfl-line2">
              {branchText(w) ? <span className="dfl-sub" data-testid={`fleet-branch-${w.name}`}>{branchText(w)}</span> : null}
              {w.running && w.port ? <span className="dfl-mut" style={{ fontFamily: 'ui-monospace, monospace' }}>:{w.port}</span> : null}
              {w.running ? <PodReadout r={w.pod_resources} /> : null}
              {/* One chip at rest on a remote row: a fresh start's fact, else the sign-in. */}
              {w.running && w.pod_sign_in && SIGN_IN_CHIP[w.pod_sign_in] && !(w.remote_host && w.remote_send_fresh)
                ? <span className="dfl-tag" data-tone={w.pod_sign_in === 'none' ? 'warn' : undefined} data-testid={`fleet-sign-in-mode-${w.name}`}
                  title={w.pod_sign_in_note || (c.podSignInMode && c.podSignInMode !== w.pod_sign_in && SIGN_IN_CHIP[c.podSignInMode]
                    ? i18nT('pages.devFleetPage.pod_sign_in_differs_tip', { mode: SIGN_IN_CHIP[c.podSignInMode]() }) : undefined)}>{SIGN_IN_CHIP[w.pod_sign_in]()}</span>
                : null}
            </div>
          ) : null}
          {remoteFailure ? (
            <div className="dfl-line2 dfl-warnline" role="alert" data-testid={`provision-error-${w.name}`}>{remoteFailure.sentence}</div>
          ) : null}
          {w.remote_host ? <RemotePodDetails w={w} c={c} failure={remoteFailure?.details} /> : null}
          {w.running && w.pod_sign_in_problem && SIGN_IN_PROBLEM[w.pod_sign_in_problem] ? (
            <div className="dfl-line2 dfl-warnline" role="note" data-testid={`fleet-sign-in-problem-${w.name}`}>
              {SIGN_IN_PROBLEM[w.pod_sign_in_problem]()}
            </div>
          ) : null}
          {w.summary ? <div className="dfl-sub" title={w.summary} style={{ paddingLeft: 20, fontFamily: 'inherit' }}>{w.summary}</div> : null}
        </div>
        {pr && w.remote_host ? <RemoteState w={w} pr={pr} c={c} /> : pr ? (
          <div className="dfl-wide">
            <DevFleetProvStepper w={w} prov={c.prov} provLogOpen={c.provLogOpen} dismissProv={c.dismissProv} toggleProvLog={c.toggleProvLog} />
          </div>
        ) : (
          <>
            <div className="dfl-facts">
              <StageLabel w={w} podsAvailable={c.podsAvailable} unknown={c.stateUnknown} onHost={c.onHost} />
              {c.fleet?.prs === false ? null : <PrPill w={w} />}
              {w.remote_host ? (
                <span className="dfl-clip">{w.remote_send_fresh && remoteFact(w.remote_send) ? <span className="dfl-tag" data-testid={`fleet-remote-fact-${w.name}`}>{remoteFact(w.remote_send)}</span> : null}</span>
              ) : (
                <span className="dfl-mut dfl-clip" title={[behind > 0 ? i18nT('pages.devFleetPage.commits_behind_main_2', { count: behind }) : i18nT('pages.devFleetPage.up_to_date_with_main'), c.fleet?.main_repo_inferred ? i18nT('pages.devFleetPage.not_fetched') : ''].filter(Boolean).join(' \u00b7 ')}>
                  {behind > 0 ? <span style={{ marginRight: 8 }}>{'\u2193'}{fmtNumber(behind)}</span> : null}{c.relTime(w.last_updated_at)}
                </span>
              )}
            </div>
            <div className="dfl-acts"><DevFleetRowActions {...actionProps(w, c)} /></div>
          </>
        )}
      </div>
      <div className="dfl-extra">
        <RebaseFailure w={w} c={c} />
        {pr && c.provLogOpen[w.name] ? <ProvLogPre lines={pr.lines || []} streaming={pr.status === 'running' || pr.status === 'starting'} /> : null}
        {open && c.detailLoading[w.name] && !detail ? <ContentSkeleton rows={3} /> : null}
        {open && detail ? (
          <div className="dfl-detail">
            {detail.error
              // Read failure of the row's detail fetch — nothing typed, hand-off on.
              ? <ErrorNotice message={detail.error} askAgent testId={`worktree-detail-error-${w.name}`} />
              : <DetailPanel w={w} d={w.remote_host ? { ...detail, pod_running: w.running, pod_port: w.remote_port ?? null } : detail} busy={c.busy} refreshing={!!c.detailLoading[w.name]} onRemove={() => c.removeWorktree(w.name, { ...w, ...detail })} onLoadLogs={() => c.loadPodLogs(w.name)} logs={c.podLogs[w.name]} logsLoading={c.podLogsLoading[w.name]} />}
          </div>
        ) : null}
      </div>
    </li>
  )
}

/* ─── The main checkout strip ─── */
/** The primary checkout: its badges, Pull+Build and the gateway's own actions. */
export function DevFleetMainStrip({ w, c }: { w: Worktree | undefined; c: DevFleetListCtx }) {
  if (!w) return null
  const base = c.fleet?.base_branch
  // The primary checkout can be left parked on a feature branch. Requires
  // base_branch in the payload so an absent field can never false-flag a repo
  // whose base is not literally "main".
  const parked = !!base && !!w.branch && w.branch !== base
  return (
    <section className="dfl-main" aria-label={w.name} data-testid="fleet-main-strip">
      <div className="dfl-main-id">
        <span className="dfl-name">{w.name}</span>
        {parked
          ? <Badge variant="warn" className="text-[10px] px-1.5 py-0" title={i18nT('pages.devFleetPage.the_primary_checkout_is_on_branch_not_base', { branch: w.branch ?? '', base: base ?? '' })}>{i18nT('pages.devFleetPage.parked_on_branch', { branch: w.branch ?? '' })}</Badge>
          : <span className="dfl-mut" title={i18nT('pages.devFleetPage.the_primary_checkout_this_fleet_is_discovered_fr')}>{i18nT('pages.devFleetPage.main')}</span>}
        <LiveBadges w={w} c={c} />
        {(w.behind ?? 0) > 0 ? <span className="dfl-mut" title={i18nT('pages.devFleetPage.commits_behind_main_2', { count: w.behind ?? 0 })}>{'\u2193'}{fmtNumber(w.behind ?? 0)}</span> : null}
        {/* A checkout nobody chose is not fetched: its count is from the last fetch. */}
        {(w.behind ?? 0) > 0 && c.fleet?.main_repo_inferred ? <span className="dfl-tag" data-testid="fleet-main-not-fetched">{i18nT('pages.devFleetPage.not_fetched')}</span> : null}
        <span className="dfl-mut">{c.relTime(w.last_updated_at)}</span>
        {c.fleet?.main_repo ? (
          <>
            <span className="dfl-sub dfl-path" title={c.fleet.main_repo} data-testid="fleet-main-path">{c.fleet.main_repo}</span>
            {/* The owner picks another checkout here, in one step (`CheckoutDialog`). */}
            {c.changeCheckout ? <button type="button" className="dfl-link" onClick={c.changeCheckout} aria-haspopup="dialog" data-testid="fleet-checkout-change">{i18nT('pages.devFleetPage.change')}</button> : null}
          </>
        ) : null}
      </div>
      {c.syncRun
        ? <div className="dfl-main-wide"><DevFleetSyncStepper syncRun={c.syncRun} syncLogOpen={c.syncLogOpen} setSyncLogOpen={c.setSyncLogOpen} dismissSync={c.dismissSync} /></div>
        : <div className="dfl-main-acts"><DevFleetRowActions {...actionProps(w, c)} /></div>}
      {c.syncRun && c.syncLogOpen ? (
        <pre className="dfl-log dfl-main-wide" style={{ margin: 0 }}>{filterStepMarkers(c.syncRun.lines || []).join('\n') || i18nT('pages.devFleetPage.no_output_yet')}</pre>
      ) : null}
    </section>
  )
}

/* ─── The two lists ─── */
function Section({ id, icon, title, rows, empty, c, after, action, unknown }: {
  id: string; icon: ReactNode; title: string; rows: Worktree[]; empty: string; c: DevFleetListCtx; after?: ReactNode
  /** A control at the end of the heading. */
  action?: ReactNode
  /** The list could not be read: no count, and no empty line that would read as an answer. */
  unknown?: boolean
}) {
  return (
    <section aria-labelledby={id}>
      <div className="dfl-sec-row">
        <h2 className="dfl-sec" id={id}>{icon}{title}{unknown ? null : <span className="dfl-count">{fmtNumber(rows.length)}</span>}</h2>
        {action}
      </div>
      {rows.length === 0 && unknown ? null : (
        <div className="dfl-panel">
          {rows.length === 0
            ? <div className="dfl-empty">{empty}</div>
            : <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{rows.map((w) => <Row key={w.name} w={w} c={c} />)}</ul>}
        </div>
      )}
      {after}
    </section>
  )
}

/** "Pods on <host>" above "Branches", each a list of rows. */
export function DevFleetRowLists({ pods, branches, hostLabel, filtered, legacyCount, showLegacy, toggleLegacy, c, podsCtx, branchesCtx, note, podsNote, podsError, onNewPod }: {
  pods: Worktree[]
  branches: Worktree[]
  /** "this computer", or a remote host's name. */
  hostLabel: string | null
  filtered: boolean
  legacyCount: number
  showLegacy: boolean
  toggleLegacy: () => void
  c: DevFleetListCtx
  /** The pods section's own context: a remote host's pods carry their phase as a provision strip. */
  podsCtx?: DevFleetListCtx
  /** The branches section's own context: no Start pod on a remote host that takes no pods. */
  branchesCtx?: DevFleetListCtx
  /** One line above the sections, such as why the chosen host takes no pods now. */
  note?: string | null
  /** One line under the pods heading, such as that this host enforces no pod limit. */
  podsNote?: string | null
  /** Why the running pods could not be listed (the raw reason), so "no pod" is not read as an answer. */
  podsError?: string | null
  /** Open "New pod from a source"; its button is at the Branches heading. */
  onNewPod?: () => void
}) {
  const noMatch = i18nT('pages.devFleetPage.no_branch_matches')
  const legacy = legacyCount > 0 ? (
    <button type="button" className="dfl-legacy" onClick={toggleLegacy} aria-pressed={showLegacy} title={i18nT('pages.devFleetPage.worktrees_created_under_a_previous_repository_na')}>
      {showLegacy ? i18nT('pages.devFleetPage.hide_legacy_worktrees', { n: legacyCount }) : i18nT('pages.devFleetPage.legacy_worktrees_hidden_show', { n: legacyCount })}
    </button>
  ) : null
  return (
    <>
      {note ? <p className="dfl-note" role="note" data-testid="fleet-host-not-ready">{note}</p> : null}
      {podsError ? (
        <p className="dfl-note" role="alert" data-testid="fleet-pods-unreadable">
          <ReasonText text={podsError} testId="fleet-pods-unreadable-reason" render={(reason) => i18nT('pages.devFleetPage.pods_unreadable', { reason })} />
        </p>
      ) : null}
      {podsNote ? (
        <p className="dfl-statusline" data-testid="fleet-pods-not-enforced">
          <span className="dfl-tag" data-tone="warn">{podsNote}</span>
          <span className="dfl-tip"><InfoTip label={podsNote} text={i18nT('pages.devFleetPage.pods_limits_tip')} /></span>
        </p>
      ) : null}
      <Section
        id="dfl-pods-title" c={podsCtx ?? c} rows={pods}
        icon={<Server size={14} className="lucide-inline" aria-hidden />}
        title={hostLabel == null ? i18nT('pages.devFleetPage.pods_on_this_computer') : i18nT('pages.devFleetPage.pods_on_host', { host: hostLabel })}
        empty={filtered ? noMatch : i18nT('pages.devFleetPage.no_pod_running')}
        unknown={!!podsError}
      />
      <Section
        id="dfl-branches-title" c={branchesCtx ?? c} rows={branches}
        icon={<GitBranch size={14} className="lucide-inline" aria-hidden />}
        title={i18nT('pages.devFleetPage.branches')}
        action={onNewPod ? (
          <Btn primary onClick={onNewPod} aria-haspopup="dialog" data-testid="fleet-new-pod-source">
            {iconLabel(<GitBranch size={13} className="lucide-inline" aria-hidden />, i18nT('pages.devFleetPage.new_pod_from_source'))}
          </Btn>
        ) : null}
        empty={filtered ? noMatch : i18nT('pages.devFleetPage.nothing_under_the_worktrees_root_yet')}
        after={legacy}
      />
    </>
  )
}

/* ─── Toolbar and summary ─── */
/** Filter, sort, Prune merged and the More actions menu, then one summary line. */
export function DevFleetToolbar({
  q, setQ, sortBy, setSortBy, total, shown, pruneBusy, pruneShipped, loading, invalidateAll,
  onNewPod, stageCounts, diskGb, diskFailed, fleet, noteCount, notesOpen, notesId, toggleNotes,
}: {
  q: string
  setQ: (v: string) => void
  sortBy: SortKey
  setSortBy: (v: SortKey) => void
  total: number
  shown: number
  pruneBusy: boolean
  pruneShipped: () => Promise<void>
  loading: boolean
  invalidateAll: () => void
  /** Open "New pod from a source", optionally on one source and step. */
  onNewPod: (preset?: { source: string; stopAfter: 'worktree' | 'build' | 'start' }) => void
  stageCounts: Record<Stage, number>
  diskGb: string
  diskFailed: boolean
  fleet: FleetData | undefined
  /** Standing notes behind the chip; no chip when there are none. */
  noteCount: number
  notesOpen: boolean
  notesId: string
  toggleNotes: () => void
}) {
  const totals = fleet?.fleet_totals
  const podHome = totals?.pod_home_bytes
  const orphans = totals?.orphan_pods
  const showTotals = podHome != null || (orphans != null && orphans > 0)
  return (
    <>
      <div className="dfl-tools">
        <div className="dfl-search">
          <SearchInput placeholder={i18nT('pages.devFleetPage.filter_worktrees')} value={q} onChange={(e: { target: EventTarget }) => setQ((e.target as HTMLInputElement).value)} aria-label={i18nT('pages.devFleetPage.filter_worktrees_2')} />
        </div>
        <span className="dfl-mut" aria-live="polite">{q.trim()
          ? i18nT('pages.devFleetPage.rows_filtered_count', { count: total, shown: fmtNumber(shown), n: fmtNumber(total) })
          : i18nT('pages.devFleetPage.rows_count', { count: total, n: fmtNumber(total) })}</span>
        <SimpleSelect
          options={['status', 'recent', 'name', 'behind']}
          optionLabels={[
            i18nT('pages.devFleetPage.sort_status'),
            i18nT('pages.devFleetPage.sort_recent'),
            i18nT('pages.devFleetPage.sort_name'),
            i18nT('pages.devFleetPage.sort_behind'),
          ]}
          value={sortBy}
          onChange={setSortBy}
          aria-label={i18nT('pages.devFleetPage.sort_worktrees')}
          style={{ flexShrink: 0 }}
        />
        {/* The merged-scan runs git per worktree, so the glyph becomes a spinner
            and the label names the read-only scan while it runs: nothing is
            deleted until the review dialog is confirmed. */}
        <Btn danger={!pruneBusy} onClick={pruneShipped} disabled={pruneBusy} aria-busy={pruneBusy}>{iconLabel(pruneBusy ? <LoaderCircle className="lucide-inline animate-spin" aria-hidden /> : <Trash2 size={13} className="lucide-inline" aria-hidden />, i18nT(pruneBusy ? 'pages.devFleetPage.scanning_merged' : 'pages.devFleetPage.prune_merged'))}</Btn>
        {noteCount > 0 ? (
          <button
            type="button" className="dfl-chip" data-tone="warn" data-testid="fleet-notes-chip"
            aria-expanded={notesOpen} aria-controls={notesOpen ? notesId : undefined} onClick={toggleNotes}
          >
            <AlertTriangle size={13} className="lucide-inline" aria-hidden style={{ color: 'var(--warn)' }} />
            {i18nT('pages.devFleetPage.notes_count', { count: noteCount, n: fmtNumber(noteCount) })}
          </button>
        ) : null}
        <MenuBtn
          testId="fleet-toolbar-more"
          busy={false}
          trigger={iconLabel(<Ellipsis size={14} className="lucide-inline" aria-hidden />, i18nT('pages.devFleetPage.more_actions'))}
          items={[
            { label: i18nT('pages.devFleetPage.refresh'), icon: <RefreshCw size={13} className="shrink-0 text-muted" aria-hidden="true" />, onClick: () => invalidateAll(), disabled: loading, hint: i18nT('pages.devFleetPage.refresh_fleet'), testId: 'fleet-toolbar-refresh' },
            {
              // One entry of the source picker: stable, stopped after the worktree.
              label: i18nT('pages.devFleetPage.create_release_worktree'),
              icon: <Tag size={13} className="shrink-0 text-muted" aria-hidden="true" />,
              onClick: () => onNewPod({ source: 'stable', stopAfter: 'worktree' }),
            },
          ]}
        />
      </div>
      <div className="dfl-sum" data-testid="fleet-summary">
        {STAGE_ORDER.map((s) => (
          <span key={s} className="dfl-legend" data-testid={`fleet-count-${s}`}>
            <Dot color={STAGE_COLOR[s]} />{STAGE_LABEL[s]()} <b>{fmtNumber(stageCounts[s])}</b>
          </span>
        ))}
        {/* "—", not "…", when the /disk read failed: "…" reads as still measuring. */}
        <span className="dfl-legend">{i18nT('pages.devFleetPage.disk_worktrees')} <b>{diskFailed ? '\u2014' : diskGb}</b></span>
        {/* Pod-home disk and orphan pod homes, each only when the host measured it. */}
        {showTotals ? (
          <span data-testid="fleet-totals" className="dfl-legend" style={{ gap: 14 }}>
            {podHome != null ? (
              <span title={i18nT('pages.devFleetPage.total_disk_used_by_running_pod_homes')}>
                {i18nT('pages.devFleetPage.pod_home_disk', { value: fmtBytes(podHome) })}
              </span>
            ) : null}
            {orphans != null && orphans > 0 ? (
              <span title={i18nT('pages.devFleetPage.pod_homes_left_on_disk_with_no_live_pod')} style={{ color: 'var(--warn)' }}>
                <AlertTriangle size={12} className="lucide-inline" aria-hidden /> {i18nT('pages.devFleetPage.orphan_pods_label', { value: orphans })}
              </span>
            ) : null}
          </span>
        ) : null}
      </div>
    </>
  )
}
