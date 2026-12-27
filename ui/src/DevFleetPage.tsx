/**
 * Dev Fleet — worktree management page ported to the Kiro Crew SPA.
 * Manages git worktrees, pod instances, hosts, syncing, pruning, and rebasing.
 *
 * The layout: a hosts rail on the left (this computer, other hosts, Add host,
 * Pod sign-in); on the right the toolbar, the main checkout strip, "Pods on
 * <host>" and "Branches".
 *
 * This file is the page's import path. It keeps the page's state, effects and
 * actions (their poll loops and toasts, and the page assigns the notification
 * bus's module state), that bus, the log-window merge and the relative-time
 * label. The owners beside it take new work for their part:
 * devFleetPageModel.ts (types and React-free logic), DevFleetPageMenus.tsx (row
 * menus and confirms), DevFleetPageRow.tsx (a row's parts), DevFleetPageList.tsx
 * (the toolbar, the main strip and the row lists), DevFleetPageHosts.tsx (the
 * hosts rail), DevFleetPageHostDialogs.tsx (Add host and Pod sign-in),
 * DevFleetPagePrune.tsx (the prune dialogs), DevFleetPageNotices.tsx (the
 * notices above the layout) and DevFleetPageStyles.ts (the layout's CSS). The
 * hosts and sign-in routes are reached only through devFleetHosts.ts.
 */
import { useState, useRef, useCallback, useEffect, type CSSProperties, type ReactNode } from 'react'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { Btn, EmptyState, ContentSkeleton, PageHeader, Modal, ErrorNotice } from './host/ui'
import { useChatLauncher, useNotify } from '@kirocrew/app-sdk'
import { Server, LoaderCircle } from 'lucide-react'
import * as api from './devFleetApi'
import { DevFleetApiError } from './devFleetApi'
import { appQueryKey } from './appName'
import { ELSEWHERE_CODES, codeSentence } from './devFleetCodes'
import { restartExhaustedNotice } from './host/backendStatus'
import { registerModuleStateReset } from './host/moduleStateReset'

import { i18nT } from './i18n'
import { compareText, fmtNumber, fmtRelative, fmtUnit } from './host/format'
import {
  countStages,
  readDismissedUndoKey, persistDismissedUndoKey, POLL_MS, sleep, syncFailureTail,
  _activeSyncPolls, awaitGatewayBackGlobal, sortRows, type Worktree, type UndoTarget,
  type FleetData, type SyncRun, type ProvRun, type RebaseResult, type PruneDialog, type PruneProgress,
  type SortKey, limitsNotEnforced,
} from './devFleetPageModel'
import { DevFleetPruneReview, DevFleetPruneProgress } from './DevFleetPagePrune'
import { DevFleetPageNotices, DevFleetStandingNotes, standingNoteCount, type StandingNotes } from './DevFleetPageNotices'
import { DevFleetMainStrip, DevFleetRowLists, DevFleetToolbar, type DevFleetListCtx } from './DevFleetPageList'
import { DevFleetHostRail, mayRemainText, type Forgotten } from './DevFleetPageHosts'
import { AddHostDialog, CheckoutDialog, PodSignInDialog } from './DevFleetPageHostDialogs'
import { fetchFetchBases, setFetchBases } from './devFleetCheckout'
import { MovedSourcesStrip, SourcePickerDialog, type SourcePreset } from './DevFleetPageSources'
import { ReasonText, outcomeToast, reasonSummary, remoteFailureReason } from './devFleetReason'
import { DEV_FLEET_CSS } from './DevFleetPageStyles'
import {
  fetchHosts, remoteRow, fetchRemotePod, closeRemoteLink, hostHasPodRoom, hostTakesPods, fetchRemotePodLogs, fetchSignIn, hostsPollMs, remotePodPollMs, podPhaseWord, type PodPhaseWord, type RemotePodState, removeHost as removeHostCall, forgetHost as forgetHostCall, remotePodRead, podIsOnHost, LOCAL_HOST_ID, type Host,
  remoteSendOf, type RemoteSend,
} from './devFleetHosts'
import { detachHost } from './devFleetAttach'
export { gatewayRecovered, pruneVerdictLabel, PRUNE_STATUS_META } from './devFleetPageModel'
/* ─── Notification helper ─── */
// The host's notifier (`useNotify`), bound by the page on every render. The
// built-in wrote each notice into the dashboard's notification store; a bundle
// reaches the host only through the App SDK, whose notifier shows it there.
let _hostNotify: ((message: string, opts?: { type?: 'info' | 'success' | 'error' }) => void) | null = null

type Toast = { id: number; msg: string; type: 'success' | 'error' | 'info' }
const _toastListeners = new Set<(t: Toast) => void>()
// Error fan-out. A toast auto-dismisses in 7s and used to be the ONLY report
// ~30 catch sites in this file make of a failed pod / remove / rebase / prune /
// restart — so errors now go here instead, and the page keeps the latest
// failure in view (through ErrorNotice, with the agent hand-off) until it is
// dismissed. Routing on `type` inside `notify` gives every existing site the
// in-page surface without touching them; success/info keep the toast.
const _actionErrorListeners = new Set<(msg: string) => void>()
// The latest failure also lives here, outside the component: a background
// poll (Pull+Build, provision) can fail while the page is unmounted, when no
// listener is registered. The page seeds its notice from this on mount and
// clears it on dismiss, so a failure that landed while the user was elsewhere
// is still on the page when they come back, not only in the notification bell.
let _lastActionError: string | null = null

let _toastSeq = 1

/**
 * Test seam: the latest-error slot, the toast counter, the bound host notifier and the
 * dismissal receipt are module/browser state. The two listener sets are not: each
 * mounted page removes its own listener when it unmounts.
 */
export function __resetDevFleetNoticesForTests(): void {
  _lastActionError = null
  _toastSeq = 1
  _hostNotify = null
  persistDismissedUndoKey(null)
}
registerModuleStateReset(__resetDevFleetNoticesForTests)

function notify(msg: string, opts?: { type?: 'success' | 'error' | 'info' }) {
  const t: Toast = { id: _toastSeq++, msg, type: opts?.type || 'info' }
  if (t.type === 'error') {
    _lastActionError = msg
    _actionErrorListeners.forEach((fn) => fn(msg))
  } else _toastListeners.forEach((fn) => fn(t))
  if (!_hostNotify) return
  try { _hostNotify(msg, { type: opts?.type === 'error' ? 'error' : opts?.type === 'success' ? 'success' : 'info' }) }
  catch { /* the host notifier is best-effort; the page keeps its own surfaces */ }
}

// The /api/run endpoint returns only the last ~60 output lines (server-side
// tail). Long provisions scroll early lines out of that window, so we
// accumulate client-side: merge each polled window into the running buffer by
// finding the longest suffix of the buffer that is also a prefix of the new
// window, then appending only the non-overlapping remainder. Robust to the
// window sliding forward between polls; the only unrecoverable case is output
// that scrolls more than a full window between two polls -- detected via zero
// overlap and surfaced with a visible LOG_GAP_MARKER line (documented in
// dev-fleet.md as an honest limitation).
export const LOG_GAP_MARKER = '[\u2026 lines missed \u2026]'
/** How long the row shows the page's own pod action's answer while the fleet disagrees. */
const ACT_HOLD_MS = 60_000

export function mergeLogWindow(buffer: string[], window: string[]): string[] {
  if (!window.length) return buffer
  if (!buffer.length) return window.slice()
  const max = Math.min(buffer.length, window.length)
  let overlap = 0
  for (let k = max; k > 0; k--) {
    let match = true
    for (let i = 0; i < k; i++) {
      if (buffer[buffer.length - k + i] !== window[i]) { match = false; break }
    }
    if (match) { overlap = k; break }
  }
  if (overlap === 0) {
    // Zero overlap with a non-empty buffer means the server's tail window slid
    // completely past what we last saw -- lines were (or may have been) missed.
    // Insert a visible gap marker so the panel never overstates completeness.
    return buffer.concat([LOG_GAP_MARKER], window)
  }
  return buffer.concat(window.slice(overlap))
}

/** The UPDATED column's age, worded by the active locale. A timestamp ahead of
 *  this clock reads "now", as it always has, rather than "in 5m". */
function relTime(epoch: number | null | undefined): string {
  if (!epoch) return ''
  return fmtRelative(Math.min(epoch * 1000, Date.now()))
}

/* ═══════════ Main component ═══════════ */
/**
 * Whether the page's tab is visible. The host list and remote pod reads stop
 * while it is hidden: each is Security Event Log rows in Kiro Crew, and a
 * remote read is a Run Command on the host.
 */
function usePageVisible(): boolean {
  const read = () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
  const [visible, setVisible] = useState(read)
  useEffect(() => {
    const on = () => setVisible(read())
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])
  return visible
}

function ToastHost() {
  const [toasts, setToasts] = useState<Toast[]>([])
  useEffect(() => {
    const on = (t: Toast) => {
      setToasts((ts) => [...ts, t])
      window.setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== t.id)), 4000)
    }
    _toastListeners.add(on)
    return () => { _toastListeners.delete(on) }
  }, [])
  if (!toasts.length) return null
  return (
    <div role="status" aria-live="polite" className="fixed top-safe-offset-3.5" style={{ left: '50%', transform: 'translateX(-50%)', zIndex: 9997, display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'center', pointerEvents: 'none' } as CSSProperties}>
      {toasts.map((t) => (
        <div key={t.id} style={{ background: 'var(--card)', color: 'var(--text)', border: '1px solid ' + (t.type === 'error' ? 'var(--danger)' : t.type === 'success' ? 'var(--ok)' : 'var(--border)'), borderRadius: 8, padding: '7px 14px', fontSize: 12.5, boxShadow: '0 4px 14px rgba(0,0,0,0.25)', maxWidth: 'min(520px, calc(100vw - 24px))' } as CSSProperties}>
          {t.msg}
        </div>
      ))}
    </div>
  )
}

export default function DevFleetPage() {
  _hostNotify = useNotify()
  const { openChat } = useChatLauncher()
  const queryClient = useQueryClient()

  /* ─── react-query: fleet data ─── */
  const { data: fleet, isLoading: loading, error: fleetError } = useQuery<FleetData>({
    queryKey: appQueryKey('fleet'),
    queryFn: () => api.get<FleetData>('/fleet'),
    refetchInterval: POLL_MS,
    refetchOnMount: 'always',
  })

  // Every action carries the checkout shown here; a refusal naming another one is
  // shown once, with both checkouts in its Details (`devFleetApi.setShownCheckout`).
  useEffect(() => { api.setShownCheckout(fleet?.main_repo) }, [fleet?.main_repo])
  const [checkoutConflict, setCheckoutConflict] = useState<api.CheckoutConflict | null>(null)
  useEffect(() => {
    api.setCheckoutConflictListener(setCheckoutConflict)
    return () => api.setCheckoutConflictListener(null)
  }, [])

  /* ─── react-query: disk data ─── */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: disk, isError: diskFailed, error: diskError } = useQuery<any>({
    queryKey: appQueryKey('disk'),
    queryFn: () => api.get('/disk'),
    refetchInterval: 30000,
  })

  // Hosts and pod sign-in are read only once the fleet itself was read: the
  // rail sits beside the rows, and a setup or error state shows neither. A
  // gateway without these routes answers "not available" (devFleetHosts.ts),
  // and the hosts list stops polling. Each read is a few Security Event Log
  // rows in Kiro Crew, so the list is read every 5 s only while a launch or a
  // remote provision runs, every 60 s otherwise, and never from a hidden tab
  // (`hostsPollMs`).
  const fleetReadable = !!fleet && !fleetError && !fleet.error && !fleet.needs_setup
  const pageVisible = usePageVisible()
  const remoteInFlightRef = useRef(false)
  const { data: hostsState, error: hostsQueryError } = useQuery({
    queryKey: appQueryKey('hosts'),
    queryFn: fetchHosts,
    enabled: fleetReadable,
    refetchInterval: (query) => hostsPollMs(query.state.data, remoteInFlightRef.current, pageVisible),
    refetchIntervalInBackground: false,
    retry: 1,
  })
  // Whether remote starts from this checkout fetch the old versions a partial clone
  // lacks first: the owner's own answer, read where remote pods can run at all.
  const { data: fetchBases } = useQuery({
    queryKey: appQueryKey('fetch-bases', fleet?.main_repo ?? ''),
    queryFn: fetchFetchBases,
    enabled: fleetReadable && !!hostsState?.available && hostsState.capabilities.remotePods,
    retry: 0,
  })
  const setFetchBasesOn = (on: boolean) => {
    void setFetchBases(on)
      .then(() => queryClient.invalidateQueries({ queryKey: appQueryKey('fetch-bases') }))
      .catch((e: unknown) => notify((e as Error)?.message || String(e), { type: 'error' }))
  }
  const { data: signInState, error: signInQueryError } = useQuery({
    queryKey: appQueryKey('sign-in'),
    queryFn: fetchSignIn,
    enabled: fleetReadable,
    retry: 1,
  })

  // When the fleet backend is unreachable, the gateway may already know WHY: its
  // health supervisor records a backend that is repeatedly failing to restart on
  // the app list. Read it only in that failed state (the common case needs no
  // extra request) so the banner below can name the restart-exhausted condition
  // and the toggle-to-retry action instead of the generic "unavailable".
  const fleetBackendDown = !!fleetError
  const { data: devFleetAppStatus, error: appStatusError } = useQuery({
    queryKey: appQueryKey('app-backend-status'),
    queryFn: async () => {
      return (await api.backendStatus()) as Parameters<typeof restartExhaustedNotice>[1]
    },
    enabled: fleetBackendDown,
    refetchInterval: POLL_MS,
    // This is a best-effort enrichment of an already-failed state, not a
    // load-bearing fetch: do not retry it. A prompt error lets the banner fall
    // back to the generic notice (carrying the fetch error) instead of masking a
    // failed refresh with a stale cached diagnosis.
    retry: false,
  })

  // Latest failed action (see `_actionErrorListeners`). Cleared by its own
  // dismiss only — a later success does not erase it, because the failure it
  // names may be a different worktree's.
  const [actionError, setActionError] = useState<string | null>(() => _lastActionError)
  const actionErrorRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const on = (msg: string) => setActionError(msg)
    _actionErrorListeners.add(on)
    return () => { _actionErrorListeners.delete(on) }
  }, [])
  const dismissActionError = useCallback(() => { _lastActionError = null; setActionError(null) }, [])
  // The notice lives at the top of a long, scrolling list while the click that
  // failed may be far below it — bring it into view so the failure is not read
  // as a dead click. (Replaces what the viewport-anchored toast used to do.)
  useEffect(() => {
    if (actionError) actionErrorRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [actionError])

  // Every call below happens right after a user-initiated mutation (or the
  // Refresh menu item), so the fleet has to be REBUILT rather than
  // re-read: a plain refetch hits the backend's stale-while-revalidate cache,
  // which serves the PRE-mutation snapshot and only rebuilds behind it — so a
  // pruned worktree would keep rendering until that rebuild lands. `fresh=1`
  // forces the rebuild and the backend coalesces concurrent ones onto a single
  // build. Falls back to a plain invalidate if the fresh fetch fails.
  const refetchFleetFresh = useCallback(async () => {
    try {
      const data = await api.get<FleetData>('/fleet?fresh=1')
      if (data) queryClient.setQueryData(appQueryKey('fleet'), data)
      else queryClient.invalidateQueries({ queryKey: appQueryKey('fleet') })
    } catch {
      queryClient.invalidateQueries({ queryKey: appQueryKey('fleet') })
    }
  }, [queryClient])
  const invalidateFleet = useCallback(() => { void refetchFleetFresh() }, [refetchFleetFresh])
  const invalidateAll = useCallback(() => {
    void refetchFleetFresh()
    queryClient.invalidateQueries({ queryKey: appQueryKey('disk') })
  }, [refetchFleetFresh, queryClient])

  const [busy, setBusy] = useState<Record<string, boolean>>({})
  // "New pod from a source": open with what to preselect, or null. "Create worktree
  // from latest stable" is this picker on `stable`, stopped after the worktree.
  const [picker, setPicker] = useState<SourcePreset | null>(null)
  // The answer of the page's own Start, Stop or Restart on this computer, shown on the
  // row until a fleet read agrees with it or ACT_HOLD_MS pass: a read just after a start
  // can still list the pod as down.
  const [acted, setActed] = useState<Record<string, { running: boolean; port?: number; at: number }>>({})
  useEffect(() => {
    // Each fleet read drops the answers it agrees with, and those held long enough.
    setActed((a) => {
      const keep: typeof a = {}
      for (const [name, v] of Object.entries(a)) {
        const w = fleet?.worktrees?.find((x) => x.name === name)
        if (w && !!w.running !== v.running && Date.now() - v.at <= ACT_HOLD_MS) keep[name] = v
      }
      return Object.keys(keep).length === Object.keys(a).length ? a : keep
    })
  }, [fleet])
  // Read the moved sources again after each chain and each fleet refresh the page asks for.
  const [movedReads, setMovedReads] = useState(0)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [detail, setDetail] = useState<Record<string, any>>({})
  const [detailLoading, setDetailLoading] = useState<Record<string, boolean>>({})
  const [prov, setProv] = useState<Record<string, ProvRun | null>>({})
  const [provLogOpen, setProvLogOpen] = useState<Record<string, boolean>>({})
  const provDoneTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const [rebaseResult, setRebaseResult] = useState<Record<string, RebaseResult>>({})
  // A failed restart is the one error on this page that carries an instruction
  // rather than just a symptom. Toasts are pointer-events:none and self-dismiss,
  // so they cannot be selected or copied and a long message vanishes mid-read —
  // keep the text on the page until it is dealt with.
  const [gatewayError, setGatewayError] = useState<string | null>(null)
  // A restore no manager could restart cleared the pointer while this gateway still
  // runs the worktree. The local flag bridges the gap until the fleet payload's
  // restore_restart_pending (server state, cleared by the restart) takes over; the ×
  // on the reminder hides it for this page load.
  const [restoreStaged, setRestoreStaged] = useState(false)
  const [restoreDismissed, setRestoreDismissed] = useState(false)
  const [restoreRestartCmd, setRestoreRestartCmd] = useState<string | null>(null)
  // Kiro Crew's own sentence for finishing this host's restore: on a desktop-app host
  // it says to quit the app first, which the generic reminder cannot know. Held for
  // this page load only; after a reload the reminder falls back to the generic text.
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null)
  const restorePending = restoreStaged || fleet?.restore_restart_pending === true
  useEffect(() => {
    // Server state takes over once it says pending, and a read that says nothing is
    // pinned and nothing pending means the restart already ran (the owner may restart
    // before any read reported pending). A read from before the restore says pinned.
    const nothingPending = fleet?.live_target_pinned === false && fleet?.restore_restart_pending === false
    if (fleet?.restore_restart_pending === true || nothingPending) setRestoreStaged(false)
  }, [fleet?.restore_restart_pending, fleet?.live_target_pinned])
  // Dismissal is scoped to one current→previous pair. A later Make Live changes
  // the key and automatically reveals the new banner without persisting UI-only
  // state into the keystone live-target pointer.
  const [dismissedUndoKey, setDismissedUndoKey] = useState<string | null>(readDismissedUndoKey)
  const [podLogs, setPodLogs] = useState<Record<string, string>>({})
  const [podLogsLoading, setPodLogsLoading] = useState<Record<string, boolean>>({})
  const rebaseTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const [q, setQ] = useState('')
  const [sortBy, setSortBy] = useState<SortKey>('status')
  const [showLegacy, setShowLegacy] = useState(false)
  // The host whose pods the right side lists, and the two rail dialogs.
  const [selectedHost, setSelectedHost] = useState<string | null>(null)
  // Hosts this page launched, by id: when the launch ends, the rail selects the host so
  // the result (its state, then its pods) is on screen without a click.
  const [launchedHere, setLaunchedHere] = useState<string[]>([])
  // Hosts kept off the rail: one whose preflight Add host still waits for or refused,
  // and one that made nothing and was removed (it goes at once, with no Removing).
  const [offRail, setOffRail] = useState<string[]>([])
  // When Kiro Crew said a forget becomes possible, by host, where it said so.
  const [forgetAt, setForgetAt] = useState<Record<string, number>>({})
  const [forgotten, setForgotten] = useState<Forgotten | null>(null)
  // What each remote start answered, by `<job_id>/<name>`: the commit it shipped and
  // whether uncommitted changes stayed behind.
  const [remoteShipped, setRemoteShipped] = useState<Record<string, { commit: string; dirty: boolean; send?: RemoteSend; at?: number }>>({})
  useEffect(() => {
    if (!launchedHere.length || !hostsState?.available) return
    const ended = hostsState.hosts.find((h) => launchedHere.includes(h.id) && (hostTakesPods(h) || ['done', 'failed', 'cancelled'].includes(h.status)))
    if (!ended) return
    setSelectedHost(ended.id)
    setLaunchedHere((l) => l.filter((id) => id !== ended.id))
  }, [hostsState, launchedHere])
  /** The remote host chosen in the rail, or null for this computer. */
  const chosenRemote: Host | null = selectedHost && hostsState?.available
    ? hostsState.hosts.find((h) => h.id === selectedHost && h.kind !== 'local') ?? null
    : null
  const remoteHostId = (): string | null => (chosenRemote ? chosenRemote.jobId || chosenRemote.id : null)
  const remotePodsOn = !!(hostsState?.available && hostsState.capabilities.remotePods)
  const maxPodsPerHost = remotePodsOn && hostsState?.available ? hostsState.limits?.maxPodsPerHost ?? 0 : 0
  // Each pod Dev Fleet runs on the chosen remote host: its state, read every 5 s
  // while it is on its way up and every 60 s once it is up or failed, only
  // while the tab is visible (`remotePodPollMs`).
  const remotePodNames = chosenRemote && remotePodsOn ? chosenRemote.podNames : []
  const remotePodReads = useQueries({
    queries: remotePodNames.map((podName) => ({
      queryKey: appQueryKey('host-pod', remoteHostId(), podName),
      queryFn: () => fetchRemotePod(remoteHostId() as string, podName),
      refetchInterval: (query: { state: { data?: RemotePodState; error?: unknown } }) => remotePodPollMs(query.state.data, pageVisible, !!query.state.error),
      refetchIntervalInBackground: false,
      retry: false,
    })),
  })
  const remotePods: Record<string, RemotePodState | undefined> = {}
  const remotePodUnread: Record<string, boolean> = {}
  remotePodNames.forEach((podName, i) => {
    // Reads that keep failing do not leave the last good answer standing (`remotePodRead`).
    const r = remotePodRead(remoteHostId() as string, podName, remotePodReads[i] ?? {})
    remotePods[podName] = r.data
    remotePodUnread[podName] = r.failed
  })
  remoteInFlightRef.current = Object.values(remotePods).some((s) => !s || s.inFlight)
  // The pods on every other remote host, read the same way (the same query per pod), so a
  // row and the rail say what each is doing there, not that it runs.
  const otherPodKeys = remotePodsOn && hostsState?.available
    ? hostsState.hosts.filter((h) => h.kind !== 'local' && h.id !== chosenRemote?.id && !h.removing)
      .flatMap((h) => h.podNames.map((podName) => ({ job: h.jobId || h.id, podName })))
    : []
  const otherPodReads = useQueries({
    queries: otherPodKeys.map(({ job, podName }) => ({
      queryKey: appQueryKey('host-pod', job, podName),
      queryFn: () => fetchRemotePod(job, podName),
      refetchInterval: (query: { state: { data?: RemotePodState; error?: unknown } }) => remotePodPollMs(query.state.data, pageVisible, !!query.state.error),
      refetchIntervalInBackground: false,
      retry: false,
    })),
  })
  const podRead: Record<string, { data?: RemotePodState; failed: boolean }> = {}
  otherPodKeys.forEach(({ job, podName }, i) => {
    podRead[job + '/' + podName] = remotePodRead(job, podName, otherPodReads[i] ?? {})
  })
  const chosenJob = remoteHostId()
  if (chosenJob) for (const podName of remotePodNames) podRead[chosenJob + '/' + podName] = { data: remotePods[podName], failed: remotePodUnread[podName] }
  // When a remote launch's phase was first seen, for the provision strip's clock.
  const remoteStartedRef = useRef<Record<string, number>>({})
  const [remoteDismissed, setRemoteDismissed] = useState<Record<string, boolean>>({})
  // The links Open made to remote pods, by `<job_id>/<name>`: when each closes (epoch ms).
  const [openLinks, setOpenLinks] = useState<Record<string, number>>({})
  const linkKey = (jobId: string, name: string) => jobId + '/' + name
  const forgetLink = (jobId: string, name: string) => setOpenLinks((l) => { const n = { ...l }; delete n[linkKey(jobId, name)]; return n })
  async function closeLink(name: string) {
    const host = remoteHostId()
    if (!host) return
    try {
      await closeRemoteLink(host, name)
      forgetLink(host, name)
      notify(i18nT('pages.devFleetPage.link_closed', { name }), { type: 'success' })
    } catch (e: unknown) { notify((e as Error)?.message || String(e), { type: 'error' }) }
  }
  const [addHostOpen, setAddHostOpen] = useState(false)
  const [checkoutOpen, setCheckoutOpen] = useState(false)
  const [signInOpen, setSignInOpen] = useState(false)
  // The standing-notes panel: `null` until the user toggles it, which means
  // "open while the serving-install warning is present".
  const [notesOpenPref, setNotesOpenPref] = useState<boolean | null>(null)
  const [syncRun, setSyncRun] = useState<SyncRun | null>(null)
  const [syncLogOpen, setSyncLogOpen] = useState(false)
  const syncAttachedRef = useRef(false)
  // Provision run ids already being tracked (started locally or reattached),
  // so the fleet-driven reattach below never starts a second poll loop for a
  // run this session is already polling.
  const provAttachedRef = useRef<Set<string>>(new Set())
  // Synchronous per-worktree in-flight guard for the provision() entry point.
  // React state updates are asynchronous: setProv({ status: 'starting' })
  // does not disable the Provision button until the next render commit.
  // A rapid double-click therefore sends two POST requests before any re-render.
  // This ref is checked and set BEFORE the first `await`, so the second click
  // in the same render turn is blocked synchronously rather than racing the DOM.
  const provInFlightRef = useRef<Set<string>>(new Set())
  // Poll-loop lifecycle: loops exit when the component unmounts or a run is
  // explicitly dismissed — otherwise navigation would leak up-to-900-request
  // closures, and dismissing the stepper would be undone by the next tick.
  const pollAliveRef = useRef(true)
  const cancelledRunsRef = useRef<Set<string>>(new Set())
  useEffect(() => { pollAliveRef.current = true; return () => { pollAliveRef.current = false } }, [])
  function dismissSync(rid?: string) {
    if (rid) cancelledRunsRef.current.add(rid)
    setSyncRun(null); setSyncLogOpen(false)
  }
  async function dismissProv(name: string) {
    const rid = prov[name]?.rid
    if (rid) {
      try {
        await api.post('/pod/provision/dismiss', { name, run_id: rid })
      } catch (e: unknown) {
        notify((e as Error)?.message || String(e), { type: 'error' })
        return
      }
    }
    // The POST above is awaited, so a REPLACEMENT provision can fail and
    // reattach to this worktree while the dismiss is in flight. Clear only the
    // strip the user actually dismissed: if `rid` moved underneath us a newer
    // failure is on screen, and deleting it would hide that run (and its log)
    // until the next reload.
    let stale = false
    setProv((p) => {
      if (p[name]?.rid !== rid) { stale = true; return p }
      const n = { ...p }; delete n[name]; return n
    })
    if (stale) return
    clearTimeout(provDoneTimersRef.current[name])
    setProvLogOpen((o) => { const n = { ...o }; delete n[name]; return n })
    invalidateFleet()
  }
  function toggleProvLog(name: string) { setProvLogOpen((o) => ({ ...o, [name]: !o[name] })) }
  const [confirmReq, setConfirmReq] = useState<{ title: string; desc: ReactNode; confirmLabel?: string; cancelLabel?: string; danger?: boolean; width?: number; resolve: (v: boolean) => void } | null>(null)
  const [restarting, setRestarting] = useState(false)
  // A cutover is dangerous BEFORE `restarting` goes true: makeLive() awaits the
  // cutover POST, and that request stages the live-target pointer and issues the
  // daemon-reload. A Restart fired inside that window can tear the gateway down
  // between the write and the reload, leaving persisted and loaded unit state
  // inconsistent. `restarting` only covers the wait AFTER the POST returns, so
  // every global action predicate must also honour an in-flight cutover on ANY
  // row (the busy flag is per-worktree, the hazard is process-wide).
  const makeLivePending = Object.entries(busy).some(([k, v]) => v && k.endsWith(':makelive'))
  const gatewayMutating = restarting || makeLivePending
  // The gateway could not report which checkout is live or staged (see the notice
  // above the rows). With no row marked live, the "not live" guard on Make live would
  // otherwise offer a cutover on every row — the already-live one included — chosen
  // against a state nobody knows. Make live is disabled for the whole outage; the
  // notice's Ask-the-agent hand-off is the recovery path.
  const liveStateUnknown = fleet?.live_state_known === false
  // The worktree a cutover is staged onto (live-target pointer written, gateway
  // not yet restarted into it), but only while the backend would ACCEPT the
  // pointer-only cancel: on a drivable host the cutover refuses it
  // (staged_cutover_pending), so offering the control there would promise a
  // cancel that never happens. staged_cancel_available comes from the same
  // predicate the backend's cancel branch uses; absent (older backend) fails
  // closed to the pre-cancel-control behaviour. Non-null exactly while the
  // live row should offer "Cancel staged cutover".
  const stagedWorktree = fleet?.staged_cancel_available === true
    ? (fleet?.worktrees || []).find((x) => x.is_staged && !x.is_live) || null
    : null
  // The row the cancel actually posts (re-confirming it as the live target
  // is the cancel). Needed by the staged row's co-located menu item.
  const liveWorktree = stagedWorktree
    ? (fleet?.worktrees || []).find((x) => x.is_live && x.path) || null
    : null
  // ANY pending stage, cancellable or not: a restart boots the staged
  // checkout, so the restart confirm must say so — that hazard does not
  // depend on whether the pointer-only cancel is available.
  const pendingStage = (fleet?.worktrees || []).find((x) => x.is_staged && !x.is_live) || null
  const [pruneDialog, setPruneDialog] = useState<PruneDialog | null>(null)
  const [pruneSelected, setPruneSelected] = useState<Set<string>>(new Set())
  const [pruneForceSelected, setPruneForceSelected] = useState<Set<string>>(new Set())
  const [pruneProgress, setPruneProgress] = useState<PruneProgress | null>(null)
  const askConfirm = (title: string, desc: ReactNode, opts?: { confirmLabel?: string; cancelLabel?: string; danger?: boolean; width?: number }) => new Promise<boolean>((resolve) => setConfirmReq({ title, desc, ...(opts || {}), resolve }))
  const settleConfirm = (val: boolean) => setConfirmReq((c) => { if (c) c.resolve(val); return null })

  const setFlag = (k: string, v: boolean) => setBusy((b) => ({ ...b, [k]: v }))

  function showRebaseResult(name: string, res: RebaseResult) {
    setRebaseResult((m) => ({ ...m, [name]: res }))
    clearTimeout(rebaseTimersRef.current[name])
    rebaseTimersRef.current[name] = setTimeout(() => setRebaseResult((m) => { const n = { ...m }; delete n[name]; return n }), res.kind === 'ok' ? 15000 : 60000)
  }
  function dismissRebaseResult(name: string) { clearTimeout(rebaseTimersRef.current[name]); setRebaseResult((m) => { const n = { ...m }; delete n[name]; return n }) }

  /* ─── Sync reattach on page load ─── */
  useEffect(() => {
    if (!fleet?.sync_run_id || syncAttachedRef.current) return
    if (syncRun?.rid === fleet.sync_run_id) return // already tracking this run
    syncAttachedRef.current = true
    const rid = fleet.sync_run_id
    api.get<{ status?: string; output?: string[]; exit_code?: number; started?: number; step_label?: string; cause?: string }>('/run?id=' + rid)
      .then((run) => {
        if (!run) return
        const t0 = run.started ? run.started * 1000 : Date.now()
        const out = run.output || []
        // Same preference as the two poll paths: a reported cause outranks the
        // step's stderr tail, which outranks the last output line. Missing it
        // here meant a page RELOAD after a failed build showed the uninformative
        // line even though the diagnosis was stored on the run.
        const last = run.cause || syncFailureTail(out)
        if (run.status === 'running') {
          setSyncRun({ rid, status: 'running', lines: out, startedAt: t0, stepLabel: run.step_label })
          pollSyncRun(rid, t0)
        } else if (run.status === 'done' || run.status === 'timeout') {
          // Show the completed/failed result so user sees it on revisit
          const okRun = run.exit_code === 0
          setSyncRun({ rid, status: okRun ? 'done' : 'error', lines: out, startedAt: t0, exit: run.exit_code, last, lastIsCause: Boolean(run.cause) })
        }
      })
      .catch(() => { /* run endpoint unreachable — nothing to reattach */ })
  }, [fleet?.sync_run_id]) // eslint-disable-line react-hooks/exhaustive-deps

  /* ─── Provision reattach on page load ─── */
  // The fleet payload carries a provision_run_id per worktree while a
  // provision is running or after it failed (mirrors sync_run_id). On mount,
  // rehydrate the stepper/log for each: a running run resumes polling, a
  // failed run restores the persisted failure state with the log expanded.
  useEffect(() => {
    for (const w of fleet?.worktrees || []) {
      const rid = w.provision_run_id
      if (!rid || provAttachedRef.current.has(rid)) continue
      provAttachedRef.current.add(rid)
      const name = w.name
      api.get<{ status?: string; output?: string[]; exit_code?: number; started?: number }>('/run?id=' + rid)
        .then((run) => {
          if (!run) {
            // Nothing usable came back — allow a later fleet refetch to retry.
            provAttachedRef.current.delete(rid)
            return
          }
          const t0 = run.started ? run.started * 1000 : Date.now()
          const lines = run.output || []
          if (run.status === 'running') {
            setProv((p) => ({ ...p, [name]: { rid, status: 'running', lines, startedAt: t0 } }))
            void pollProvisionRun(name, rid, t0, lines)
          } else if (run.exit_code !== 0) {
            // Only unsuccessful runs are exposed by the backend, but guard
            // anyway: a successful run has nothing to reattach.
            setProv((p) => ({ ...p, [name]: { rid, status: 'failed', failed: true, lines, startedAt: t0, exit: run.exit_code ?? null } }))
            setProvLogOpen((o) => ({ ...o, [name]: true }))
          }
        })
        .catch(() => {
          // Transient failure (gateway restart mid-request, network blip):
          // un-dedupe so the next fleet refetch can attempt the reattach
          // again instead of permanently orphaning the run id.
          provAttachedRef.current.delete(rid)
        })
    }
  }, [fleet?.worktrees]) // eslint-disable-line react-hooks/exhaustive-deps

  /* ─── Tick for elapsed counter ─── */
  const [, setTick] = useState(0)
  // Elapsed counter ticks while a sync OR any provision is actively running.
  const provTicking = Object.values(prov).some((p) => !!p && (p.status === 'running' || p.status === 'starting'))
  useEffect(() => {
    if ((!syncRun || syncRun.status !== 'running') && !provTicking) return
    const t = setInterval(() => setTick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [syncRun?.status, provTicking]) // eslint-disable-line react-hooks/exhaustive-deps

  async function pollSyncRun(rid: string, startedAt: number) {
    // A poll for this run is already in flight (it outlived a previous mount of
    // this page, which is intended — the build's auto-restart must not be lost
    // to navigation). Starting a second loop here would race it: both would see
    // `done` and both would fire the restart POST. Skip — but start a
    // lightweight state relay so this mount's UI stays updated.
    if (_activeSyncPolls.has(rid)) {
      _syncStateRelay(rid, startedAt)
      return
    }
    _activeSyncPolls.add(rid)
    try {
      await _pollSyncRunLoop(rid, startedAt)
    } finally {
      _activeSyncPolls.delete(rid)
    }
  }

  // Lightweight relay: polls /run to keep THIS mount's syncRun state in sync
  // while the primary poll (from a prior mount) handles the auto-restart logic.
  // Exits when the run finishes, the component unmounts, or the run is dismissed.
  async function _syncStateRelay(rid: string, startedAt: number) {
    for (let i = 0; i < 900; i++) {
      await sleep(2000)
      if (!pollAliveRef.current) return
      if (cancelledRunsRef.current.has(rid)) return
      let run: { status?: string; output?: string[]; exit_code?: number; started?: number; step_label?: string; cause?: string } | null = null
      try { run = await api.get('/run?id=' + rid) } catch { continue }
      if (!run) continue
      const t0 = run.started ? run.started * 1000 : startedAt
      const out = run.output || []
      const last = run.cause || syncFailureTail(out)
      if (run.status === 'done' || run.status === 'timeout') {
        const okRun = run.exit_code === 0
        setSyncRun({ rid, status: okRun ? 'done' : 'error', lines: out, startedAt: t0, exit: run.exit_code, last, lastIsCause: Boolean(run.cause) })
        return
      }
      setSyncRun({ rid, status: 'running', lines: out, startedAt: t0, last, lastIsCause: Boolean(run.cause), stepLabel: run.step_label })
    }
  }

  async function _pollSyncRunLoop(rid: string, startedAt: number) {
    for (let i = 0; i < 900; i++) {
      await sleep(2000)
      // Explicit dismissal aborts the poll entirely. Component unmount
      // (navigate-away) does NOT: the build can take ~6 min, and the whole
      // point of this loop is to auto-restart the gateway when the build
      // finishes — a restart the user must not lose by leaving the page. So we
      // keep polling and still issue the restart after unmount; the React state
      // setters below are safe no-ops once the component is gone.
      if (cancelledRunsRef.current.has(rid)) return
      let run: { status?: string; output?: string[]; exit_code?: number; started?: number; step_label?: string; cause?: string } | null = null
      let gone = false
      try { run = await api.get('/run?id=' + rid) } catch (e) {
        // 404 = the gateway restarted and dropped the run registry — the run
        // is unrecoverable; freezing the bar forever was a real user trap.
        if ((e as { status?: number })?.status === 404) gone = true
        else continue
      }
      if (gone || !run) {
        if (gone) {
          setSyncRun({ rid, status: 'error', lines: [], startedAt, last: i18nT('pages.devFleetPage.gateway_restarted_mid_sync_run_lost_check_git_st') })
          setFlag('__syncmain', false)
          notify(i18nT('pages.devFleetPage.gateway_restarted_mid_sync_run_lost_check_git_st'), { type: 'error' })
          return
        }
        continue
      }
      const out = run.output || []
      const t0 = run.started ? run.started * 1000 : startedAt
      // Prefer the cause a step reported, then the failing step's stderr tail,
      // then the last output line -- see `syncFailureTail` for why the last line
      // is the worst of the three.
      const last = run.cause || syncFailureTail(out)
      if (run.status === 'done' || run.status === 'timeout') {
        const okRun = run.exit_code === 0
        setSyncRun({ rid, status: okRun ? 'done' : 'error', lines: out, startedAt: t0, exit: run.exit_code, last, lastIsCause: Boolean(run.cause) })
        setFlag('__syncmain', false)
        if (okRun) {
          // Auto-restart the gateway when the service is drivable — the build
          // just updated static/dist on the live checkout, so applying it only
          // needs a bounce. Skip the confirm dialog since the user already
          // explicitly started Pull+Build knowing it updates their live code.
          // The restart POST fires even after unmount (navigate-away during the
          // build): losing it would strand the user on a stale gateway. The
          // route-independent awaitGatewayBackGlobal handles the reload.
          // Not while a restore waits on a manual restart: Kiro Crew refuses every
          // in-place restart then (code restore_pending).
          if (fleet?.gateway_service_active && !restorePending) {
            notify(i18nT('pages.devFleetPage.build_finished_restarting_gateway'), { type: 'success' })
            setRestarting(true)
            setGatewayError(null)
            requestRestart()
              .then(async (r) => {
                if (!r.ok) {
                  const msg = r.error || i18nT('pages.devFleetPage.restart_failed')
                  notify(msg, { type: 'error' })
                  setGatewayError(msg)
                  setRestarting(false)
                } else {
                  await awaitGatewayBack(r.startId)
                }
              })
              .catch((e: unknown) => {
                const msg = `${i18nT('pages.devFleetPage.restart_failed')}: ${(e as Error)?.message || String(e)}`
                notify(msg, { type: 'error' })
                setGatewayError(msg)
                setRestarting(false)
              })
          } else {
            notify(i18nT('pages.devFleetPage.synced_restart_gateway_to_apply_the_new_build'), { type: 'success' })
          }
        }
        // With a named cause the detail is already a self-sufficient sentence
        // ending in the action to take, so prefixing it with "(exit 41)" adds a
        // reserved code that means nothing outside this codebase. Only the raw
        // log-tail fallback still carries the code, where it is the only
        // machine-readable thing the toast has.
        else if (run.cause) notify(`${i18nT('pages.devFleetPage.pull_build_failed')}: ${run.cause}`, { type: 'error' })
        else notify(i18nT('pages.devFleetPage.pull_build_failed_exit_code_detail', { code: run.exit_code, detail: last }), { type: 'error' })
        invalidateFleet()
        return
      }
      setSyncRun({ rid, status: 'running', lines: out, startedAt: t0, last, lastIsCause: Boolean(run.cause), stepLabel: run.step_label })
    }
    setSyncRun((s) => (s && s.rid === rid ? { ...s, status: 'error', last: i18nT('pages.devFleetPage.sync_timed_out') } : s))
    setFlag('__syncmain', false)
  }

  async function toggleExpand(name: string) {
    const open = !expanded[name]; setExpanded((e) => ({ ...e, [name]: open }))
    if (open && !detailLoading[name]) {
      setDetailLoading((d) => ({ ...d, [name]: true }))
      try { const dd = await api.get('/worktree?name=' + encodeURIComponent(name)); setDetail((d) => ({ ...d, [name]: dd })) }
      catch (e: unknown) { setDetail((d) => ({ ...d, [name]: { error: (e as Error)?.message || String(e) } })) }
      finally { setDetailLoading((d) => ({ ...d, [name]: false })) }
    }
  }

  /** Read the host list and the remote pods' state again. */
  function invalidateRemote() {
    queryClient.invalidateQueries({ queryKey: appQueryKey('hosts') })
    queryClient.invalidateQueries({ queryKey: appQueryKey('host-pod') })
  }

  async function act(name: string, kind: string) {
    const flag = name + ':' + kind; setFlag(flag, true)
    try {
      if (kind === 'open') {
        // Open synchronously while browser user-activation is still valid,
        // then point the window at the pod URL once the token arrives.
        // Sever opener immediately — pod frontend is worktree code under
        // test and must not be able to navigate the live dashboard tab.
        const w = window.open('about:blank', '_blank')
        if (w) w.opener = null
        // Minted by the GATEWAY: the pod refuses a mint from the sandboxed
        // backend (member_owner_token_refused). An auth refusal there is a
        // non-2xx that throws, so close the blank tab before reporting it.
        // On a remote host the gateway opens a local forward to the pod
        // (`ctx.hosts.pod_open`); the link closes after 2 hours or when the pod stops.
        const host = remoteHostId()
        let r: { ok?: boolean; url?: string; error?: string; forward?: boolean } | undefined
        try { r = await api.postGateway<{ ok?: boolean; url?: string; error?: string; forward?: boolean }>('/pod-token', host ? { name, host } : { name }) }
        catch (e: unknown) { w?.close(); throw e }
        if (r?.ok && r.url) {
          if (w) w.location.href = r.url; else window.open(r.url, '_blank', 'noopener')
          if (r.forward && host) {
            const expires = typeof (r as { expires_at?: unknown }).expires_at === 'number' && (r as { expires_at: number }).expires_at > 0
              ? (r as { expires_at: number }).expires_at * 1000 : Date.now() + 2 * 3600_000
            setOpenLinks((l) => ({ ...l, [linkKey(host, name)]: expires }))
            notify(i18nT('pages.devFleetPage.pod_open_forward', { name, host: chosenRemote?.name ?? host }), { type: 'info' })
          }
        }
        else { w?.close(); notify(reasonSummary(r?.error) || i18nT('pages.devFleetPage.token_mint_failed'), { type: 'error' }) }
      }
      else if (kind === 'up') {
        notify(i18nT('pages.devFleetPage.starting_pod_for_name_can_take_1_min', { name }), { type: 'info' })
        // The host chosen in the rail goes with the start; the gateway decides
        // whether a pod may run there (one place: hosts_seam.pod_host_refusal).
        const host = remoteHostId()
        if (host && chosenRemote && !hostHasPodRoom(chosenRemote, maxPodsPerHost, name)) {
          // Refused here, before the call, with the words the tool uses.
          notify(i18nT('pages.devFleetPage.host_pod_limit', { n: fmtNumber(chosenRemote.podNames.length), max: fmtNumber(maxPodsPerHost) }), { type: 'error' })
        } else if (host) {
          // A remote start ships the worktree's HEAD and returns at once; the
          // host builds it, and the row shows the phase until it is up.
          const r = await api.postGateway<{ ok?: boolean; error?: string; commit?: string; dirty?: boolean; mode?: string; pack_note?: string; outcome?: string }>('/pod-up', { name, host })
          if (r?.ok && r.outcome === 'already_running') {
            // An ordinary outcome: it runs that commit; nothing was sent or restarted.
            setRemoteShipped((m) => ({ ...m, [linkKey(host, name)]: { commit: String(r.commit || ''), dirty: r.dirty === true, send: remoteSendOf(r), at: Date.now() } }))
            notify(i18nT('pages.devFleetPage.already_running'), { type: 'info' })
          } else if (r?.ok) {
            remoteStartedRef.current[name] = Date.now()
            setRemoteShipped((m) => ({ ...m, [linkKey(host, name)]: { commit: String(r.commit || ''), dirty: r.dirty === true, send: remoteSendOf(r), at: Date.now() } }))
            if (chosenRemote && selectedHost !== chosenRemote.id) setSelectedHost(chosenRemote.id)
            setRemoteDismissed((d) => ({ ...d, [name]: false }))
            notify(i18nT('pages.devFleetPage.pod_starting_on_host', { name, host: chosenRemote?.name ?? host, commit: (r.commit || '').slice(0, 7) }), { type: 'success' })
            if (r.dirty) notify(i18nT('pages.devFleetPage.pod_dirty_not_shipped', { name }), { type: 'info' })
          } else notify(reasonSummary(r?.error) || i18nT('pages.devFleetPage.pod_start_failed'), { type: 'error' })
          invalidateRemote()
        } else {
          const r = await api.postGateway<{ ok?: boolean; error?: string; code?: string; port?: unknown }>('/pod-up', { name })
          const t = outcomeToast(r, i18nT('pages.devFleetPage.pod_up_name', { name }), i18nT('pages.devFleetPage.pod_start_failed')); notify(t.text, { type: t.type })
          if (r?.ok) setActed((a) => ({ ...a, [name]: { running: true, port: typeof r.port === 'number' ? r.port : undefined, at: Date.now() } }))
          invalidateFleet()
        }
      }
      else if (kind === 'down') { const host = remoteHostId(); const r = await api.postGateway<{ ok?: boolean; error?: string; code?: string }>('/pod-down', host ? { name, host } : { name }); const t = outcomeToast(r, i18nT('pages.devFleetPage.stopped_name', { name }), i18nT('pages.devFleetPage.failed')); notify(t.text, { type: t.type }); if (host) { if (r?.ok) forgetLink(host, name); invalidateRemote() } else { if (r?.ok) setActed((a) => ({ ...a, [name]: { running: false, at: Date.now() } })); invalidateFleet() } }
      else if (kind === 'restart') { const host = remoteHostId(); const r = await api.postGateway<{ ok?: boolean; error?: string; code?: string }>('/pod-restart', host ? { name, host } : { name }); const t = outcomeToast(r, i18nT('pages.devFleetPage.restarted_name', { name }), i18nT('pages.devFleetPage.failed')); notify(t.text, { type: t.type }); if (host) invalidateRemote(); else { if (r?.ok) setActed((a) => ({ ...a, [name]: { running: true, at: Date.now() } })); invalidateFleet() } }
    } catch (e: unknown) {
      // A 409 whose code is an ordinary outcome (another process holds the checkout, the
      // host lost the commits and Kiro Crew sent again) reads as info, not a failure.
      let code = ''
      if (e instanceof DevFleetApiError) { try { code = String((JSON.parse(e.body) as { code?: unknown })?.code ?? '') } catch { /* not JSON */ } }
      notify((e as Error)?.message || String(e), { type: ELSEWHERE_CODES.has(code) ? 'info' : 'error' })
    }
    finally { setFlag(flag, false) }
  }

  function launchQa(name: string) {
    const prompt =
      `Dev Fleet QA for worktree '${name}'. ` +
      'Steps: (1) load the pod-e2e skill (it manages pod lifecycle); ' +
      '(2) ensure the pod is up for this worktree; ' +
      '(3) run the pod-e2e QA suite (backend API + Playwright frontend) against that pod; ' +
      '(4) record a short demo video of the pod dashboard with the feature-demo-recording skill; ' +
      '(5) deliver the video and a concise pass/fail summary. English only.'
    openChat({ message: prompt, autoSend: true })
  }

  // Poll a single provision run to completion, accumulating the server's
  // sliding 60-line output window into a full client-side buffer
  // (mergeLogWindow) so the "full log" panel keeps early output. Shared by a
  // fresh provision and by reattaching to an already-in-flight run; a
  // reattach passes the lines it already fetched as `seed` so fast output
  // between that fetch and the first poll can only produce a visible gap
  // marker, never a silently dropped prefix.
  async function pollProvisionRun(name: string, rid: string, startedAt: number, seed: string[] = []) {
    let acc: string[] = seed.slice()
    for (let i = 0; i < 900; i++) {
      await sleep(2000)
      if (!pollAliveRef.current) return
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let run: any = null; try { run = await api.get('/run?id=' + rid) } catch { continue }
      if (!run) continue
      acc = mergeLogWindow(acc, run.output || [])
      const lines = acc
      if (run.status === 'done' && run.code === 'provision_elsewhere') {
        // Another app, chat or terminal is building this worktree now: not a failure.
        notify(codeSentence(run.code) || i18nT('pages.devFleetPage.provision_failed'), { type: 'info' })
        setProv((p) => { const n = { ...p }; delete n[name]; return n })
        invalidateFleet()
        return
      }
      if (run.status === 'done') {
        const ok = run.exit_code === 0
        notify(ok ? i18nT('pages.devFleetPage.provisioned') : i18nT('pages.devFleetPage.provision_failed_exit_code', { code: run.exit_code }), { type: ok ? 'success' : 'error' })
        if (ok) {
          // Flash a brief green "Provisioned", then clear. The
          // fleet refetch flips the row to its built state in the meantime.
          setProv((p) => ({ ...p, [name]: { rid, status: 'done', done: true, lines, startedAt, exit: 0 } }))
          invalidateFleet()
          provDoneTimersRef.current[name] = setTimeout(() => {
            setProv((p) => { const n = { ...p }; delete n[name]; return n })
            setProvLogOpen((o) => { const n = { ...o }; delete n[name]; return n })
          }, 2500)
        } else {
          // FAILURE PERSISTENCE: keep the run, auto-expand the log, hold until
          // the user dismisses it — a multi-minute failed provision must not
          // vanish into an empty row.
          setProv((p) => ({ ...p, [name]: { rid, status: 'failed', failed: true, lines, startedAt, exit: run.exit_code } }))
          setProvLogOpen((o) => ({ ...o, [name]: true }))
          invalidateFleet()
        }
        return
      }
      if (run.status !== 'running') {
        notify(run.status === 'timeout' ? i18nT('pages.devFleetPage.provision_timed_out') : i18nT('pages.devFleetPage.provision_failed_status', { status: run.status }), { type: 'error' })
        setProv((p) => ({ ...p, [name]: { rid, status: 'failed', failed: true, lines: lines.length ? lines : [i18nT('pages.devFleetPage.provision_failed_status', { status: run.status })], startedAt, exit: run.exit_code ?? null } }))
        setProvLogOpen((o) => ({ ...o, [name]: true }))
        invalidateFleet()
        return
      }
      setProv((p) => ({ ...p, [name]: { rid, status: 'running', lines, startedAt } }))
    }
    // Poll budget exhausted (e.g. run id lost across a gateway restart): keep
    // the failed marker + accumulated log so the user has something to act on.
    notify(i18nT('pages.devFleetPage.provision_polling_timed_out_check_pod_logs'), { type: 'error' })
    setProv((p) => ({ ...p, [name]: { rid, status: 'failed', failed: true, lines: acc.length ? acc : [i18nT('pages.devFleetPage.provision_polling_timed_out_check_pod_logs')], startedAt, exit: null } }))
    setProvLogOpen((o) => ({ ...o, [name]: true }))
    invalidateFleet()
  }

  async function provision(name: string) {
    // Synchronous guard: blocks re-entry before React re-renders the button into
    // its disabled state. A rapid double-click fires both event handlers in the
    // same render turn (before any setState takes effect), so checking React state
    // here would NOT catch the second click.  provInFlightRef is updated
    // synchronously and persists across renders, so it reliably blocks the second
    // invocation whether it arrives in the same turn or in a later one while the
    // request is still awaited. The finally block releases the guard after the
    // request/polling lifecycle exits; remounting creates a fresh ref.
    if (provInFlightRef.current.has(name)) {
      // The first invocation already owns the API request, polling, and UI state.
      // Returning here prevents both a duplicate POST and a second poll loop.
      return
    }
    provInFlightRef.current.add(name)
    const startedAt = Date.now()
    clearTimeout(provDoneTimersRef.current[name])
    setProvLogOpen((o) => { const n = { ...o }; delete n[name]; return n })
    setProv((p) => ({ ...p, [name]: { status: 'starting', lines: [], startedAt } }))
    try {
      const r = await api.post<{ ok?: boolean; run_id?: string }>('/pod/provision', { name })
      // The single-flight guard replies {ok:false, run_id:<in-flight rid>} when
      // a provision for this checkout is already running — that is NOT a
      // failure. Reattach to the existing run instead of rendering a false red
      // "Provision failed" state. Only a response with no run id to attach to
      // is a genuine failure.
      if (!r?.run_id) {
        notify(i18nT('pages.devFleetPage.provision_failed_to_start'), { type: 'error' })
        setProv((p) => ({ ...p, [name]: { status: 'failed', failed: true, lines: [i18nT('pages.devFleetPage.provision_failed_to_start')], startedAt, exit: null } }))
        setProvLogOpen((o) => ({ ...o, [name]: true }))
        return
      }
      // A poll loop for this run may already exist (the fleet-driven reattach
      // effect attaches to in-flight runs); never start a second one.
      if (provAttachedRef.current.has(r.run_id)) return
      provAttachedRef.current.add(r.run_id)
      await pollProvisionRun(name, r.run_id, startedAt)
    } catch (e: unknown) {
      const msg = (e as Error)?.message || String(e)
      notify(msg, { type: 'error' })
      setProv((p) => ({ ...p, [name]: { status: 'failed', failed: true, lines: [msg], startedAt, exit: null } }))
      setProvLogOpen((o) => ({ ...o, [name]: true }))
    } finally {
      // Release the per-name guard so a retry after failure or dismissal can
      // re-enter.  pollProvisionRun already owns its completion lifecycle;
      // this only gates the entry point.
      provInFlightRef.current.delete(name)
    }
  }

  async function removeWorktree(name: string, d: Worktree) {
    if (d?.is_main) { notify(i18nT('pages.devFleetPage.cannot_remove_the_main_worktree'), { type: 'error' }); return }
    const shipped = !!d?.shipped; const empty = d && d.own_commits === 0 && d.real_dirty === false
    // Dirt that is ONLY untracked files is session scratch (probe scripts,
    // capture harnesses, notes). The backend refuses both plain and forced
    // removal while any dirt remains, so without naming those files and asking
    // to discard them the row is a dead end. Tracked modifications never take
    // this path — they are unfinished work and stay protected.
    //
    // The paths list is capped by the server, so a discard is only offered when
    // it is COMPLETE: consent has to cover the whole set, and the server rejects
    // a partial one. Offering it on a truncated list would promise something the
    // backend refuses.
    const paths = d?.dirty_untracked_paths ?? []
    const untrackedOnly = d?.dirty_tracked === false && (d?.dirty_untracked ?? 0) > 0
      && paths.length === d?.dirty_untracked
    const files = paths.join(', ')
    // The discard line is ADDITIVE, never a replacement. A worktree can carry
    // unmerged commits AND a stray probe script at the same time, and this
    // removal still sends force — so telling the user only about the scratch
    // would describe a permanent branch deletion as harmless cleanup. The
    // stake-naming warning stays; the discard sentence is appended to it.
    const base = shipped ? i18nT('pages.devFleetPage.pr_merged_safe_to_remove_runs_git_worktree_remov') : empty ? i18nT('pages.devFleetPage.empty_worktree_cannot_be_undone') : i18nT('pages.devFleetPage.has_unmerged_work_removing_deletes_permanently')
    const desc = untrackedOnly
      ? base + ' ' + i18nT('pages.devFleetPage.discard_untracked_files', { count: d?.dirty_untracked ?? 0, files })
      : base
    const ok = await askConfirm(i18nT('pages.devFleetPage.remove_name', { name }), desc, { confirmLabel: shipped || empty ? i18nT('pages.devFleetPage.remove') : i18nT('pages.devFleetPage.delete_anyway'), danger: true })
    if (!ok) return
    setFlag(name + ':remove', true)
    try {
      const r = await api.post<{ ok?: boolean; error?: string; code?: string }>('/worktree/remove', { name, force: !shipped && !empty, discard_untracked_paths: untrackedOnly ? paths : undefined })
      const t = outcomeToast(r, i18nT('pages.devFleetPage.removed_name', { name }), i18nT('pages.devFleetPage.failed'))
      // A refusal the page has no words for keeps the backend's whole sentence.
      notify(t.type === 'error' && !r?.code ? (r?.error || t.text) : t.text, { type: t.type })
      if (r?.ok) invalidateAll()
    }
    catch (e: unknown) { notify((e as Error)?.message || String(e), { type: 'error' }) }
    finally { setFlag(name + ':remove', false) }
  }

  // Normalize a failed POST /sync into the shape the caller below already
  // handles. The single-flight refusal is an HTTP 409 whose body names the run
  // already in flight, so it arrives as a thrown error and never as a returned
  // body — which is what left the `!ok && run_id` branch below unreachable.
  // Every other status is a real failure carrying its message.
  function syncPostFailure(e: unknown): { ok: false; run_id?: string; code?: string; error: string } {
    let rid: unknown
    let code: unknown
    if (e instanceof DevFleetApiError && e.status === 409) {
      try { ({ run_id: rid, code } = JSON.parse(e.body) as { run_id?: unknown; code?: unknown }) } catch { /* not JSON */ }
    }
    return {
      ok: false,
      run_id: typeof rid === 'string' && rid ? rid : undefined,
      code: typeof code === 'string' && code ? code : undefined,
      error: (e as Error)?.message || String(e),
    }
  }

  async function syncMain() {
    setFlag('__syncmain', true)
    try {
      const r = await api.post<{ ok?: boolean; run_id?: string; code?: string; error?: string }>('/sync', {}).catch(syncPostFailure)
      if (!r?.ok && r?.run_id) {
        // Sync already running — reattach to the in-flight run instead of erroring.
        // A second press is a user who cannot see the run, so an error toast would
        // leave them exactly where they started. `startedAt` is provisional: the
        // poll loop recomputes elapsed from the run's own `started` on its first
        // tick, and it refuses a second loop for a rid already being polled.
        setSyncRun({ rid: r.run_id, status: 'running', lines: [], startedAt: Date.now() })
        pollSyncRun(r.run_id, Date.now())
        return
      }
      if (!r?.ok || !r.run_id) {
        // Another process's Pull+Build is an ordinary outcome; a refusal says why.
        const ordinary = !!r?.code && ELSEWHERE_CODES.has(r.code)
        notify((ordinary ? reasonSummary(r?.error) : r?.error) || i18nT('pages.devFleetPage.pull_build_failed_to_start'), { type: ordinary ? 'info' : 'error' })
        setFlag('__syncmain', false)
        return
      }
      setSyncRun({ rid: r.run_id, status: 'running', lines: [], startedAt: Date.now() })
      pollSyncRun(r.run_id, Date.now())
    } catch (e: unknown) { notify((e as Error)?.message || String(e), { type: 'error' }); setFlag('__syncmain', false) }
  }

  async function rebaseWorktree(name: string) {
    const ok = await askConfirm(i18nT('pages.devFleetPage.rebase_name', { name }), i18nT('pages.devFleetPage.fetches_latest_main_and_replays_refused_if_dirty'), { confirmLabel: i18nT('pages.devFleetPage.rebase') })
    if (!ok) return; setFlag(name + ':rebase', true)
    try {
      const r = await api.post<{ ok?: boolean; head?: string; ahead?: number; behind?: number; conflict?: boolean; error?: string }>('/rebase', { name })
      if (r?.ok) { const txt = i18nT('pages.devFleetPage.rebased_head', { head: (r.head || '?').slice(0, 7) }); showRebaseResult(name, { kind: 'ok', text: txt }); notify(txt, { type: 'success' }) }
      else if (r?.conflict) { showRebaseResult(name, { kind: 'conflict', text: i18nT('pages.devFleetPage.conflicts_aborted') }); notify(i18nT('pages.devFleetPage.rebase_conflicts'), { type: 'error' }) }
      else { showRebaseResult(name, { kind: 'error', text: r?.error || i18nT('pages.devFleetPage.rebase_failed') }); notify(r?.error || i18nT('pages.devFleetPage.rebase_failed'), { type: 'error' }) }
      invalidateFleet()
    } catch (e: unknown) { notify((e as Error)?.message || String(e), { type: 'error' }) }
    finally { setFlag(name + ':rebase', false) }
  }

  async function pruneShipped() {
    setFlag('__prune', true)
    try {
      const r = await api.get<{ ok?: boolean; candidates?: { name: string; code?: string; unmerged_commits?: boolean }[]; kept?: { name: string; code?: string; dirty?: boolean; dirty_tracked?: boolean | null; dirty_untracked?: number; dirty_untracked_paths?: string[] }[]; scanned?: number; error?: string }>('/prune-candidates')
      if (!r || r.ok === false) { notify(r?.error || i18nT('pages.devFleetPage.prune_preview_failed'), { type: 'error' }); return }
      const cands = r.candidates || []
      const kept = r.kept || []
      if (!cands.length && !kept.length) { notify(i18nT('pages.devFleetPage.nothing_to_prune'), { type: 'info' }); return }
      setPruneSelected(new Set(cands.map((c: { name: string }) => c.name)))
      setPruneForceSelected(new Set())
      setPruneDialog({ candidates: cands, kept, scanned: r.scanned || 0 })
    } catch (e: unknown) { notify((e as Error)?.message || String(e), { type: 'error' }) }
    finally { setFlag('__prune', false) }
  }

  async function pruneExecute(rawNames: string[], rawForceNames: string[] = [], discardPaths: Record<string, string[]> = {}) {
    // Mirror the backend's order-preserving dedup: a duplicate would render
    // duplicate checklist rows and inflate the total for a batch the server
    // processes once.
    const names = Array.from(new Set(rawNames))
    const forceNames = Array.from(new Set(rawForceNames))
    // Rows whose only dirt is untracked scratch, each carrying the exact file
    // list that was displayed. Sent as its own field rather than folded into
    // force: it authorizes discarding those specific files and nothing more,
    // the server re-checks that the set is unchanged, and it refuses outright
    // if a tracked file is modified.
    const discardNames = Object.keys(discardPaths)
    const allNames = Array.from(new Set([...names, ...forceNames, ...discardNames]))
    if (!allNames.length) { notify(i18nT('pages.devFleetPage.nothing_selected'), { type: 'info' }); return }
    setPruneDialog(null)
    const seed: Record<string, { status: string; error?: string | null }> =
      Object.fromEntries(allNames.map((n) => [n, { status: 'pending', error: null }]))
    setPruneProgress({ names: allNames, items: seed, done: 0, total: allNames.length, running: true })
    try {
      // A rejected run ("prune already running") comes back ok:false with
      // HTTP 200 — starting the poll loop anyway would track the OTHER run's
      // items and render every row as a misleading "Pending".
      const start = await api.post<{ ok?: boolean; error?: string }>('/prune-run', { names, force_names: forceNames, discard_untracked_paths: discardPaths })
      if (!start || start.ok === false) {
        notify(start?.error || i18nT('pages.devFleetPage.prune_failed_to_start'), { type: 'error' })
        setPruneProgress(null)
        return
      }
      for (let i = 0; i < 400; i++) {
        await sleep(1500)
        if (!pollAliveRef.current) return
        let st: { running?: boolean; done?: number; items?: Record<string, { status?: string; error?: string | null }> } | null = null
        try { st = await api.get('/prune-status') } catch { continue }
        if (!st) continue
        // Rebuild the item map in the ORIGINAL selection order over the FULL
        // regular-plus-forced set: the checklist, denominator, and success
        // tally must all cover every name the backend tracks, forced worktrees
        // included. Counting over ``names`` alone drops the forced worktrees
        // from the denominator and the tally, restoring the ``1/0`` counter and
        // the false failure toast. Fall back to the pending seed for any name
        // the backend has not populated yet.
        const raw = st.items || {}
        const backendTotal = Object.keys(raw).length || allNames.length
        const items: Record<string, { status: string; error?: string | null }> =
          Object.fromEntries(allNames.map((n) => [n, {
            status: raw[n]?.status || 'pending',
            error: raw[n]?.error ?? null,
          }]))
        const running = st.running !== false && (st.done || 0) < backendTotal
        if (!running) {
          // A name the backend never tracked (filtered server-side, e.g. the
          // worktree vanished between preview and execute) must terminate as
          // an explained failure, not sit "Pending" in a finished checklist.
          for (const n of allNames) {
            if (!raw[n]) items[n] = { status: 'failed', error: i18nT('pages.devFleetPage.prune_not_processed') }
          }
        }
        setPruneProgress({ names: allNames, items, done: st.done || 0, total: allNames.length, running })
        if (!running) {
          const removed = allNames.filter((n) => items[n]?.status === 'done').length
          const failed = allNames.filter((n) => items[n]?.status === 'failed').length
          notify(removed > 0
            ? (failed > 0
              ? i18nT('pages.devFleetPage.pruned_worktrees_some_failed', { count: removed, failed })
              : i18nT('pages.devFleetPage.pruned_worktrees', { count: removed }))
            : i18nT('pages.devFleetPage.prune_failed_count', { count: failed }), { type: removed > 0 ? 'success' : 'error' })
          invalidateAll()
          setTimeout(() => setPruneProgress(null), 5000)
          return
        }
      }
      setPruneProgress(null)  // poll budget exhausted without completion
    } catch (e: unknown) {
      notify((e as Error)?.message || String(e), { type: 'error' })
      setPruneProgress(null)
    }
  }

  // Poll until the gateway reports a start identity DIFFERENT from the one
  // captured before the restart, then hard-reload into the fresh process.
  // Delegates to the route-independent global watcher so navigating away during
  // the build phase does not kill the restart poll. The component still manages
  // the overlay state; the global promise resolves even if the component unmounts.
  async function awaitGatewayBack(capturedId: string | null): Promise<void> {
    const result = await awaitGatewayBackGlobal(capturedId)
    if (result === 'reloaded') return
    if (result === 'aborted') return
    // timeout
    setRestarting(false)
    const timedOut = i18nT('pages.devFleetPage.gateway_did_not_come_back_within_60s_reload_the')
    notify(timedOut, { type: 'error' })
    setGatewayError(timedOut)
  }

  // Kiro Crew's own restart (`POST /api/restart`), the one Settings → About uses.
  // It answers before it re-execs and names no start identity, so the one to wait
  // past is read from the backend first. Kiro Crew refuses it while a worktree
  // removal runs (the restart would cut its `git worktree remove` mid-way), and the
  // page says so in its own words.
  async function requestRestart(): Promise<{ ok: boolean; error?: string; startId: string | null }> {
    const startId = await api.gatewayStartId()
    try {
      const r = await api.postHost<{ ok?: boolean; error?: string }>(api.RESTART_PATH, {})
      return { ok: r?.ok === true, error: r?.error, startId }
    } catch (e: unknown) {
      if (!api.restartHeldByRemoval(e)) throw e
      return { ok: false, error: i18nT('pages.devFleetPage.restart_waits_for_removal'), startId }
    }
  }

  async function restartGateway() {
    const ok = await askConfirm(i18nT('pages.devFleetPage.restart_gateway_2'),
      // With a stage pending, a restart COMPLETES the cutover: the gateway
      // comes back on the staged checkout, the opposite of the cancel that
      // sits beside this control. The confirm must say which code comes up.
      pendingStage
        ? i18nT('pages.devFleetPage.restarting_completes_the_pending_cutover_boots', { staged: pendingStage.name })
        : i18nT('pages.devFleetPage.applies_the_last_pull_build_the_dashboard_will_b'),
      { confirmLabel: i18nT('pages.devFleetPage.restart') })
    if (!ok) return
    setRestarting(true)
    setGatewayError(null)
    try {
      const r = await requestRestart()
      if (!r.ok) {
        const msg = r.error || i18nT('pages.devFleetPage.restart_failed')
        notify(msg, { type: 'error' }); setGatewayError(msg); setRestarting(false); return
      }
      // Wait for the NEW process (a different start identity), not "a 200 came
      // back" — see gatewayRecovered.
      await awaitGatewayBack(r.startId)
    } catch (e: unknown) {
      // Bare transport text ("Failed to fetch") says nothing on its own, and this
      // lands in a persistent banner — lead with what failed.
      const msg = `${i18nT('pages.devFleetPage.restart_failed')}: ${(e as Error)?.message || String(e)}`
      notify(msg, { type: 'error' }); setGatewayError(msg); setRestarting(false)
    }
  }

  async function makeLive(w: Worktree | UndoTarget, opts?: { undo?: boolean }) {
    const undoing = opts?.undo === true
    // Only the already-live row is blocked. Main is a valid target when it is
    // NOT live (after a cutover to a feature worktree, this is the way back).
    // The live row is a valid target too while a cutover is staged onto another
    // worktree: re-confirming the running checkout as the live target is how
    // the stage is cancelled (the backend re-pins the pointer; nothing
    // restarts), and it is the only cancel the dashboard can offer.
    const cancellingStage = !undoing && !!('is_live' in w && w.is_live) && !!stagedWorktree
    if ('is_live' in w && w.is_live && !cancellingStage) return
    if (!w.path) { notify(i18nT('pages.devFleetPage.cannot_resolve_worktree_path_for_name', { name: w.name }), { type: 'error' }); return }
    // The dialog must not promise an automatic restart on a host where Dev Fleet
    // cannot drive the service: there the cutover only STAGES, and the operator
    // finishes it by hand. Keyed off the same signal the backend uses to decide,
    // so the copy cannot drift from what actually happens.
    const canRestart = fleet?.gateway_service_active === true
    const ok = await askConfirm(
      undoing
        ? i18nT('pages.devFleetPage.undo_to_name', { name: w.name })
        : cancellingStage
          ? i18nT('pages.devFleetPage.cancel_staged_cutover_2')
          : i18nT('pages.devFleetPage.make_name_live', { name: w.name }),
      cancellingStage
        ? i18nT('pages.devFleetPage.keeps_name_the_live_target_and_discards_the_stag', { name: w.name, staged: stagedWorktree?.name ?? '' })
        // Kiro Crew accepts any operator-owned worktree root, so the person confirms
        // the full path it will run, not only the row's name.
        : <>
            {undoing
              ? canRestart
                ? i18nT('pages.devFleetPage.switches_the_live_dashboard_back_to_name_and_restarts', { name: w.name })
                : i18nT('pages.devFleetPage.stages_name_as_the_live_target_to_finish_the_undo', { name: w.name, cmd: fleet?.manual_restart || 'kirocrew restart' })
              : canRestart
                ? i18nT('pages.devFleetPage.swaps_the_code_behind_the_live_dashboard_to_this')
                : i18nT('pages.devFleetPage.stages_the_code_behind_the_live_dashboard_manual', { cmd: fleet?.manual_restart || 'kirocrew restart' })}
            <span className="mt-2 block break-all select-text" data-testid="make-live-target-path">
              {i18nT('pages.devFleetPage.make_live_runs_path', { path: w.path })}
            </span>
          </>,
      undoing
        ? { confirmLabel: i18nT('pages.devFleetPage.undo_to_name', { name: w.name }) }
        : cancellingStage
          ? { confirmLabel: i18nT('pages.devFleetPage.cancel_staged_cutover'), cancelLabel: i18nT('pages.devFleetPage.keep_cutover') }
          : { confirmLabel: i18nT('pages.devFleetPage.make_live') })
    if (!ok) return
    setFlag(w.name + ':makelive', true)
    try {
      const r = await api.postHost<{
        ok?: boolean; error?: string; code?: string; start_id?: string | null
        staged_only?: boolean; cancelled?: boolean; notice?: string
      }>(api.CUTOVER_PATH, cancellingStage && stagedWorktree?.path
        // Bind the cancel to the stage the operator confirmed: the backend
        // refuses (stage_changed) if another tab re-staged between the dialog
        // and this POST, instead of silently discarding a stage never seen.
        ? { path: w.path, expected_staged: stagedWorktree.path }
        : undoing
          ? { path: w.path, undo: true }
          : { path: w.path })
      if (!r?.ok && r?.code && ELSEWHERE_CODES.has(r.code)) {
        // The live target belongs to the computer: another tab, app or terminal moved
        // it (or is moving it) since the page read it. An ordinary outcome, read fresh.
        notify(codeSentence(r.code) || reasonSummary(r.error), { type: 'info' })
        setFlag(w.name + ':makelive', false)
        invalidateFleet()
        return
      }
      if (!r?.ok) {
        // Same treatment as a failed restart: this branch surfaces
        // restart_detached's message, which names a remedy the operator has to
        // act on — useless in a 7s toast.
        const msg = r?.error || i18nT(undoing
          ? 'pages.devFleetPage.undo_make_live_failed'
          : 'pages.devFleetPage.make_live_failed')
        notify(msg, { type: 'error' }); setGatewayError(msg); setFlag(w.name + ':makelive', false); return
      }
      // Any accepted cutover pins the pointer again, so a pending restore's
      // instruction no longer applies (the server's flag already says so).
      setRestoreStaged(false)
      // Stage cancelled: the pointer is re-pinned at the running checkout and
      // no process is coming or going, so the restart overlay and the identity
      // handshake must both be skipped — waiting would strand the user on the
      // 60s timeout for a restart that never happens.
      if (r.cancelled) {
        if (r.notice) notify(r.notice, { type: 'info' })
        setFlag(w.name + ':makelive', false)
        invalidateFleet()
        return
      }
      // Staged, not bounced: this gateway is not a service Dev Fleet can
      // restart, so the operator finishes the cutover with the command the
      // backend names in `notice`. There is no replacement process coming, so
      // the restart overlay and the identity handshake must be skipped — waiting
      // would strand the user on a 60s timeout and bury the one instruction they
      // need.
      if (r.staged_only) {
        if (r.notice) notify(r.notice, { type: 'info' })
        setFlag(w.name + ':makelive', false)
        invalidateFleet()
        return
      }
      // Gateway is restarting into the new worktree — reuse the restart overlay
      // and the SAME identity handshake (a cutover is a restart into different
      // code, with the identical early-200 hazard). awaitGatewayBack reloads on
      // a fresh identity; only its timeout path returns here.
      setRestarting(true)
      await awaitGatewayBack(r.start_id ?? null)
      setFlag(w.name + ':makelive', false)
    } catch (e: unknown) {
      const operation = i18nT(undoing
        ? 'pages.devFleetPage.undo_make_live_failed'
        : 'pages.devFleetPage.make_live_failed')
      const msg = `${operation}: ${(e as Error)?.message || String(e)}`
      notify(msg, { type: 'error' }); setGatewayError(msg); setRestarting(false); setFlag(w.name + ':makelive', false)
    }
  }

  // The way back from Make live to the build the installer put on this host.
  // Persistent (not the dismissible Switch back banner) because Undo only goes one
  // level back, to a checkout, and never to a wheel install. Same restart handshake
  // as a cutover; '<key>:makelive' so every other gateway control locks while it runs.
  // A refusal is Kiro Crew's English sentence, so it follows the localized line, as the
  // failures caught below already do.
  const restoreFailure = (error?: string) => {
    const failed = i18nT('pages.devFleetPage.restore_installed_build_failed')
    return error ? `${failed}: ${error}` : failed
  }

  async function restoreInstalled() {
    // Ask the gateway how it would restart (dry run, nothing written) so the confirm
    // text matches what happens: a foreground gateway reports itself as active but is
    // never restarted by the restore.
    let canRestart = false
    // 'none': a cutover was staged and never ran, so this dashboard already runs the
    // installed build and the restore only clears the live target.
    let clearOnly = false
    try {
      const plan = await api.postHost<{ ok?: boolean; error?: string; plan?: { restart?: string } }>(
        api.RESTORE_PATH, { dry_run: true })
      if (!plan?.ok) {
        const msg = restoreFailure(plan?.error)
        notify(msg, { type: 'error' }); setGatewayError(msg); return
      }
      canRestart = plan.plan?.restart === 'service'
      clearOnly = plan.plan?.restart === 'none'
    } catch (e: unknown) {
      const msg = `${i18nT('pages.devFleetPage.restore_installed_build_failed')}: ${(e as Error)?.message || String(e)}`
      notify(msg, { type: 'error' }); setGatewayError(msg); return
    }
    // Without a managed restart the click only releases the worktree, so the dialog
    // takes the button's words as its title instead of promising the whole restore.
    const label = i18nT(canRestart || clearOnly
      ? 'pages.devFleetPage.restore_installed_build'
      : 'pages.devFleetPage.restore_installed_build_stop_worktree')
    const ok = await askConfirm(label,
      canRestart
        ? i18nT('pages.devFleetPage.restore_installed_build_confirm_restart')
        : clearOnly
          ? i18nT('pages.devFleetPage.restore_installed_build_confirm_clear')
          : i18nT('pages.devFleetPage.restore_installed_build_confirm_manual', { cmd: fleet?.manual_restart || 'kirocrew restart' }),
      { confirmLabel: label })
    if (!ok) return
    const flag = 'restore-installed:makelive'
    setFlag(flag, true)
    setGatewayError(null)
    try {
      const r = await api.postHost<{
        ok?: boolean; error?: string; start_id?: string | null; staged_only?: boolean; notice?: string
        manual_restart?: string; cleared_only?: boolean
      }>(api.RESTORE_PATH, {})
      if (!r?.ok) {
        const msg = restoreFailure(r?.error)
        notify(msg, { type: 'error' }); setGatewayError(msg); setFlag(flag, false); return
      }
      if (r.cleared_only) {
        // Nothing restarts and nothing waits on a restart: the row goes with the pin.
        if (r.notice) notify(r.notice, { type: 'success' })
        setFlag(flag, false)
        invalidateFleet()
        return
      }
      if (r.staged_only) {
        setRestoreDismissed(false)
        setRestoreRestartCmd(r.manual_restart ?? null)
        setRestoreNotice(r.notice || null)
        setRestoreStaged(true)
        setFlag(flag, false)
        invalidateFleet()
        return
      }
      setRestarting(true)
      await awaitGatewayBack(r.start_id ?? null)
      setFlag(flag, false)
    } catch (e: unknown) {
      const msg = `${i18nT('pages.devFleetPage.restore_installed_build_failed')}: ${(e as Error)?.message || String(e)}`
      notify(msg, { type: 'error' }); setGatewayError(msg); setRestarting(false); setFlag(flag, false)
    }
  }

  async function loadPodLogs(name: string) {
    setPodLogsLoading((l) => ({ ...l, [name]: true }))
    try {
      const host = remoteHostId()
      if (host) {
        const text = await fetchRemotePodLogs(host, name)
        setPodLogs((l) => ({ ...l, [name]: text || i18nT('pages.devFleetPage.logs_empty') }))
        return
      }
      const r = await api.get<{ ok?: boolean; logs?: string; error?: string }>('/pod/logs?name=' + encodeURIComponent(name) + '&n=100')
      if (r?.ok) setPodLogs((l) => ({ ...l, [name]: r.logs || i18nT('pages.devFleetPage.logs_empty') }))
      else notify(r?.error || i18nT('pages.devFleetPage.failed_to_load_logs'), { type: 'error' })
    } catch (e: unknown) { notify((e as Error)?.message || String(e), { type: 'error' }) }
    finally { setPodLogsLoading((l) => ({ ...l, [name]: false })) }
  }

  /* ─── Render ─── */
  const now = Date.now()
  const wts = (fleet?.worktrees || []).map((w) => {
    const a = acted[w.name]
    if (!a || w.is_main || now - a.at > ACT_HOLD_MS || !!w.running === a.running) return w
    // `pod up` answers once the pod passes its health check, so a start reads healthy.
    return a.running ? { ...w, running: true, health: w.health || 200, port: w.port ?? a.port } : { ...w, running: false }
  })
  const undoTarget = fleet?.undo_target?.path ? fleet.undo_target : null
  const undoCurrent = undoTarget ? wts.find((w) => w.is_live && w.path) || null : null
  const undoKey = undoCurrent && undoTarget
    ? JSON.stringify([undoCurrent.path, undoTarget.path])
    : null
  const showUndoBanner = !!undoKey && dismissedUndoKey !== undoKey
  // A dismissal covers exactly one completed cutover. The moment the fleet
  // reports a different pair -- or none, because Switch back consumed the
  // history or another cutover overwrote it -- the receipt is spent. Without
  // this, "feature -> main, dismiss, back to main, feature again" recreates the
  // same path pair and the new cutover's banner would inherit the old dismissal.
  // Only a loaded, non-errored fleet payload can spend it: a reload must not
  // wipe the receipt before the fleet arrives, and an undo target whose live
  // row has not resolved yet is unknown, not different.
  useEffect(() => {
    if (dismissedUndoKey == null || !fleet || fleetError || fleet.error) return
    if (undoTarget && !undoCurrent) return
    if (undoKey !== dismissedUndoKey) {
      setDismissedUndoKey(null)
      persistDismissedUndoKey(null)
    }
  }, [dismissedUndoKey, fleet, fleetError, undoKey, undoTarget, undoCurrent])
  const error = fleetError ? (fleetError as Error).message : fleet?.error || null
  // Whether pods can run on this host. Default TRUE when the field is absent so
  // a dashboard talking to an older dev-fleet backend keeps its pod controls.
  const podsAvailable = fleet?.pods_available !== false
  const podsReason = fleet?.pods_unavailable_reason || null
  // Why Restart / Make live are unavailable, when they are. Rendered rather
  // than swallowed: hiding these controls with no explanation is what left a
  // macOS user with a successful Pull+Build and no way to apply it. Server-
  // provided prose, same as podsReason.
  const gatewayReason = fleet?.gateway_service_active === false
    ? (fleet?.gateway_service_reason || null)
    : null
  // Why the code being managed is not the code being run, when they differ.
  // Rendered ABOVE the other two notices because it explains them: an older
  // serving install is also what makes the Restart eligibility and the staged
  // bundle wrong, so reading those first sends you down the wrong trail.
  const servingReason = fleet?.serving_install_reason || null
  const isDiscoveryError = !fleetError && !!fleet?.error
  // Its own state, not an error: the backend found no Kiro Crew checkout to
  // manage, which on a first run is simply a question nobody has answered yet.
  const needsSetup = !fleetError && !!fleet?.needs_setup
  // Either way the fleet is UNKNOWN, so the same chrome is wrong: counts would
  // assert numbers nobody measured, and the row actions have nothing to act on.
  // A rejected fleet read is the same unknown: "Worktrees (0)" beside a
  // "Backend unavailable" notice would claim a measurement that never happened.
  const noFleet = needsSetup || isDiscoveryError || !!fleetError
  const ql = q.trim().toLowerCase()
  const matchesRow = (w: Worktree) => !ql || (w.name + ' ' + (w.branch || '')).toLowerCase().includes(ql)
  const mainRow = wts.find((w) => w.is_main)
  const legacyAll = wts.filter((w) => !w.is_main && w.legacy)
  const others = sortRows(wts.filter((w) => !w.is_main && matchesRow(w) && (showLegacy || !w.legacy)), sortBy, compareText)

  // Hosts: this computer is always first. The backend's own entry for it (kind
  // `local`) only lends its id; its pods are counted from the fleet.
  // The last read failed: the hosts it listed stay on the rail, their state no longer known.
  const hostList: Host[] = hostsState?.available
    ? (hostsQueryError ? hostsState.hosts.map((h) => (h.kind === 'local' ? h : { ...h, readFailed: true })) : hostsState.hosts)
    : []
  const localId = hostList.find((h) => h.kind === 'local')?.id ?? LOCAL_HOST_ID
  const remotes = hostList
    .filter((h) => h.kind !== 'local' && !offRail.includes(h.id))
    .map((h) => (forgetAt[h.id] ? { ...h, forgetAllowedAt: forgetAt[h.id] } : h))
    // Every status read of its pods failed: the host's "Online" is not known any more.
    .map((h) => (h.podNames.length && h.podNames.every((n) => podRead[(h.jobId || h.id) + '/' + n]?.failed) ? { ...h, unreachable: true } : h))
  const selectedRemote = selectedHost && selectedHost !== localId ? remotes.find((h) => h.id === selectedHost) ?? null : null
  // The host chosen in the rail is not in the list just read: its side stays empty with a
  // note, never this computer's pods, so a Stop or a Remove there cannot land here.
  const lostHost = !!selectedHost && selectedHost !== localId && !selectedRemote
  const hostId = selectedRemote?.id ?? localId
  const localPods = wts.filter((w) => !w.is_main && w.running && podIsOnHost(w, localId, localId)).length
  const remoteNames = new Set(remotePodNames)
  // The counters are the place in view: on a host, a worktree runs when its pod runs THERE,
  // and one with no pod there is ready (the host builds it), as each row's stage reads.
  const stageCounts = countStages(wts.filter((w) => !w.is_main && (showLegacy || !w.legacy)), selectedRemote ? remoteNames : null)
  // On a host whose pods are detached processes (no systemd) nothing enforces a pod's
  // ceiling, so none is shown as if it held; the pods section says so once.
  const notEnforced = limitsNotEnforced(fleet?.pod_backend)
  // Pods can run here but this refresh could not list them (a relay the owner has not
  // approved yet, a CLI that gave no answer): say so, and count them as unknown, not 0.
  const podsUnreadable = podsAvailable ? (fleet?.pods_unreadable || null) : null
  const unceiled = (w: Worktree): Worktree => (notEnforced && w.pod_resources ? { ...w, pod_resources: { ...w.pod_resources, mem_max: null } } : w)
  // How long Kiro Crew keeps a pod's status read on the host's lane, where its row says: the
  // longest a first read can wait there.
  const readKeep = selectedRemote && hostsState?.available ? hostsState.providers.find((p) => p.id === selectedRemote.providerId)?.statusCacheSecs ?? 0 : 0
  const pods = selectedRemote
    ? others.filter((w) => remoteNames.has(w.name)).map((w) => ({ ...remoteRow(w, remotePods[w.name], selectedRemote.name, openLinks[linkKey(selectedRemote.jobId || selectedRemote.id, w.name)] ?? 0, remoteShipped[linkKey(selectedRemote.jobId || selectedRemote.id, w.name)], remotePodUnread[w.name], selectedRemote.removing, hostsState?.available ? hostsState.limits?.hasSavedPodKey === true : false), remote_read_keep: readKeep || undefined }))
    : others.filter((w) => w.running && podIsOnHost(w, hostId, localId)).map(unceiled)
  // The other hosts a pod of a worktree runs on, by name: a row says so, whichever host is chosen.
  const localName = hostList.find((h) => h.kind === 'local')?.name ?? ''
  const elsewhere = (w: Worktree): { host: string; phase: PodPhaseWord }[] | undefined => {
    const on = remotes.filter((h) => h.id !== hostId && h.podNames.includes(w.name))
      .map((h) => { const r = podRead[(h.jobId || h.id) + '/' + w.name]; return { host: h.name, phase: podPhaseWord(r?.data, !!r?.failed) } })
    if (selectedRemote && w.running && podIsOnHost(w, localId, localId)) on.unshift({ host: localName || i18nT('pages.devFleetPage.this_computer'), phase: 'running' })
    return on.length ? on : undefined
  }
  const branches = (selectedRemote
    // On a host a row is that worktree with no pod THERE: its pod on this computer is
    // not this row's (Open, the port and the readout are for the chosen host only).
    ? others.filter((w) => !remoteNames.has(w.name)).map((w) => ({ ...w, running: false, port: undefined, health: undefined, pod_resources: undefined }))
    // By name: a pod row may be a copy (`unceiled`), not the worktree object itself.
    : others.filter((w) => !pods.some((p) => p.name === w.name))
  ).map((w) => { const on = elsewhere(others.find((o) => o.name === w.name) ?? w); return on ? { ...w, runs_elsewhere: on } : w })
  // Start pod is offered on a remote host only while it is up and not being removed.
  const remoteReady = !selectedRemote || hostTakesPods(selectedRemote)
  // A remote pod on its way up, or failed, shows as a provision strip.
  const remoteProv: Record<string, ProvRun | null> = {}
  for (const [podName, s] of Object.entries(remotePods)) {
    if (!s || remoteDismissed[podName]) continue
    const started = remoteStartedRef.current[podName] ?? (remoteStartedRef.current[podName] = Date.now())
    const mins = fmtNumber(Math.floor(s.phaseSecs / 60))
    if (s.failed) {
      // Kiro Crew judged the job dead or stuck: one short sentence per kind, and its own
      // error and the job's log tail under Details.
      const why = remoteFailureReason(s)
      remoteProv[podName] = { status: 'failed', failed: true, exit: null, title: i18nT('pages.devFleetPage.remote_failed'), lines: why.details.split('\n'), reason: why, startedAt: started, gone: !!s.gone }
    }
    else if (s.stuck) remoteProv[podName] = { status: 'failed', failed: true, stuck: true, exit: null, title: i18nT('pages.devFleetPage.remote_stuck_title'), lines: [i18nT(s.stuckReason === 'job_not_running' ? 'pages.devFleetPage.remote_stuck_job' : 'pages.devFleetPage.remote_stuck_phase', { phase: s.phase, n: mins })], startedAt: started }
    else if (s.inFlight) remoteProv[podName] = { status: 'running', lines: [i18nT('pages.devFleetPage.remote_phase', { phase: s.phase, host: selectedRemote?.name ?? '' })], startedAt: started }
  }
  const errMessage = (e: unknown) => (e ? (e instanceof Error ? e.message : String(e)) : null)
  const hostsQueryMessage = errMessage(hostsQueryError)
  // A list the gateway could not read (its hosts kept, each marked) says so on the rail.
  const hostsError = hostsQueryMessage
    || (hostsState?.available && hostsState.unavailable && hostsState.unavailable.code !== 'hosts_need_newer_kiro_crew'
      ? hostsState.unavailable.error : null)
  const signInError = errMessage(signInQueryError)

  async function removeHost(h: Host) {
    // What the act does is Kiro Crew's `removal`: a detach keeps the machine.
    if (h.removal === 'detach') { await detachAttached(h); return }
    if (h.createdNothing) {
      // Nothing to delete: no confirm, and it leaves the rail at once.
      setOffRail((l) => [...l, h.id])
      try {
        await removeHostCall(h.jobId || h.id, i18nT('pages.devFleetPage.remove_host_failed'))
      } catch (e: unknown) {
        setOffRail((l) => l.filter((id) => id !== h.id))
        notify((e as Error)?.message || String(e), { type: 'error' })
      }
      queryClient.invalidateQueries({ queryKey: appQueryKey('hosts') })
      return
    }
    const ok = await askConfirm(i18nT('pages.devFleetPage.remove_name', { name: h.name }), i18nT('pages.devFleetPage.remove_host_desc'), { confirmLabel: i18nT('pages.devFleetPage.remove_host'), danger: true })
    if (!ok) return
    setFlag('host:' + h.id, true)
    try {
      await removeHostCall(h.jobId || h.id, i18nT('pages.devFleetPage.remove_host_failed'))
      notify(i18nT('pages.devFleetPage.host_removing', { name: h.name }), { type: 'success' })
      // The host stays listed as removing until Kiro Crew confirms the machine is gone.
      queryClient.invalidateQueries({ queryKey: appQueryKey('hosts') })
    } catch (e: unknown) { notify((e as Error)?.message || String(e), { type: 'error' }) }
    finally { setFlag('host:' + h.id, false) }
  }
  /** Detach a machine the owner attached: it and its files stay; one box also deletes the host pods folder. */
  async function detachAttached(h: Host) {
    const clean = { on: false }
    const ok = await askConfirm(i18nT('pages.devFleetPage.detach_host_name', { name: h.name }), (
      <span data-testid="fleet-detach-confirm">
        <span style={{ display: 'block' }}>{i18nT('pages.devFleetPage.detach_keeps')}</span>
        {/* Kiro Crew stops the pods Dev Fleet runs there before it lets the machine go. */}
        {h.podNames.length ? <span style={{ display: 'block' }} data-testid="fleet-detach-stops-pods">{i18nT('pages.devFleetPage.detach_stops_pods', { count: h.podNames.length })}</span> : null}
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
          <input type="checkbox" onChange={(e) => { clean.on = e.target.checked }} data-testid="fleet-detach-clean" />
          {i18nT('pages.devFleetPage.also_delete_pods_folder')}
        </label>
      </span>
    ), { confirmLabel: i18nT('pages.devFleetPage.detach') })
    if (!ok) return
    setFlag('host:' + h.id, true)
    const r = await detachHost(h.jobId || h.id, clean.on)
    setFlag('host:' + h.id, false)
    // Kiro Crew's own sentence for what is left on the machine (or that nothing was made there).
    if (r.ok) notify([i18nT('pages.devFleetPage.host_detached', { name: h.name }), r.leftBehind].filter(Boolean).join('. '), { type: 'success' })
    else notify(r.code === 'not_this_app' ? i18nT('pages.devFleetPage.host_other_app') : r.error || r.code, { type: 'error' })
    queryClient.invalidateQueries({ queryKey: appQueryKey('hosts') })
  }
  /** The owner forgets a host whose removal keeps failing; the names left in the cloud stay on the rail. */
  async function forgetHost(h: Host) {
    // What may still cost money, by name, where Kiro Crew says (`may_remain`).
    const left = mayRemainText(h.mayRemain)
    const desc = h.bills || left
      ? <>{h.bills ? i18nT('pages.devFleetPage.host_may_remain') : null}{left ? <span className="dfl-details-pre" style={{ display: 'block', whiteSpace: 'pre-wrap', marginTop: 6 }} data-testid="fleet-forget-may-remain">{left}</span> : null}</>
      : ''
    const ok = await askConfirm(i18nT('pages.devFleetPage.host_forget'), desc, { confirmLabel: i18nT('pages.devFleetPage.host_forget'), danger: true })
    if (!ok) return
    setFlag('host:' + h.id, true)
    const r = await forgetHostCall(h.jobId || h.id)
    setFlag('host:' + h.id, false)
    if (r.ok) {
      setOffRail((l) => [...l, h.id])
      // The forget answer's names, else the row's own (`may_remain`), so the list is never empty when Kiro Crew named any.
      setForgotten({ name: h.name, mayRemain: r.mayRemain.length ? r.mayRemain : h.mayRemain, bills: h.bills })
    } else {
      if (r.forgetAllowedAt) setForgetAt((m) => ({ ...m, [h.id]: r.forgetAllowedAt }))
      notify(r.error || i18nT('pages.devFleetPage.host_not_forgotten'), { type: 'error' })
    }
    queryClient.invalidateQueries({ queryKey: appQueryKey('hosts') })
  }
  const hostBusy = Object.fromEntries(Object.entries(busy).filter(([k]) => k.startsWith('host:')).map(([k, v]) => [k.slice(5), v]))

  /** Remove from a row whose detail is not loaded yet: the confirm text depends
   *  on what the detail says (shipped, empty, untracked scratch). */
  async function removeByName(w: Worktree) {
    let dd = detail[w.name]
    if (!dd || dd.error) {
      try { dd = await api.get('/worktree?name=' + encodeURIComponent(w.name)); setDetail((d) => ({ ...d, [w.name]: dd })) }
      catch (e: unknown) { notify((e as Error)?.message || String(e), { type: 'error' }); return }
    }
    await removeWorktree(w.name, { ...w, ...dd })
  }

  // Same whole-GB figure as before, with the digits and the unit in the
  // reader's language.
  const diskGb = disk?.total_mb != null ? fmtUnit(disk.total_mb / 1024, 'gigabyte', { maximumFractionDigits: 0 }) : '\u2026'

  const standingNotes: StandingNotes = {
    servingReason,
    podsUnavailable: !podsAvailable,
    podsReason,
    gatewayReason,
    inferredRepo: !noFleet && fleet?.main_repo_inferred && fleet.main_repo ? fleet.main_repo : null,
    onChooseRepo: () => setCheckoutOpen(true),
  }
  const noteCount = standingNoteCount(standingNotes)
  const notesOpen = notesOpenPref ?? !!servingReason
  const NOTES_ID = 'dfl-standing-notes'

  const listCtx: DevFleetListCtx = {
    podSignInMode: signInState?.available ? signInState.mode : undefined,
    fleet, busy, prov, provLogOpen, expanded, detail, detailLoading, podLogs, podLogsLoading, syncRun, syncLogOpen,
    setSyncLogOpen, dismissSync, dismissProv, toggleProvLog, rebaseResult, dismissRebaseResult, gatewayMutating,
    liveStateUnknown, stagedWorktree, liveWorktree, podsAvailable, act, launchQa, provision, syncMain,
    rebaseWorktree, restartGateway, makeLive, toggleExpand, removeByName, removeWorktree, loadPodLogs, relTime,
    restorePending, changeCheckout: () => setCheckoutOpen(true), fetchBases, setFetchBasesOn,
  }
  // A remote host chosen in the rail: Start pod is offered while that host takes pods,
  // whatever this computer can run or has built (the host builds the pod). A gateway
  // that cannot run pods on a host refuses the start itself (one place).
  const hostCtx: DevFleetListCtx = { ...listCtx, onHost: selectedRemote?.name, podsAvailable: remoteReady, hostNoPods: selectedRemote?.podsRefusal || '' }

  const hasToolbar = !!fleet && !needsSetup && !error && wts.length > 0
  let body: ReactNode
  if (loading && !fleet) body = <ContentSkeleton rows={5} />
  else if (needsSetup) body = (
    <div role="region" aria-labelledby="devfleet-setup-title" data-testid="devfleet-needs-setup" style={{ marginTop: 14, padding: 24, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--card)' }}>
      <h2 id="devfleet-setup-title" style={{ margin: 0, fontWeight: 600, fontSize: 15 }}>{i18nT('pages.devFleetPage.no_checkout_found')}</h2>
      {/* One step: choose it here (the README says where else it is read from). */}
      <div style={{ marginTop: 10 }}>
        <Btn primary onClick={() => setCheckoutOpen(true)} data-testid="devfleet-setup-choose">{i18nT('pages.devFleetPage.checkout_set_label')}</Btn>
      </div>
    </div>
  )
  // Both branches are read failures of the fleet itself (a backend {error}
  // body, or the request rejecting) — nothing on this page is typed, so the
  // hand-off is on. `title` keeps the two failure modes distinguishable.
  else if (error) {
    // When the gateway knows the backend is repeatedly failing to restart, say
    // so with the toggle-to-retry action instead of the generic "unavailable".
    const statusErrText = appStatusError instanceof Error ? appStatusError.message : appStatusError ? String(appStatusError) : ''
    // When the status refresh itself FAILED, do not show a (possibly stale)
    // cached restart-exhausted diagnosis: React Query keeps the last `data`
    // alongside the new `error`, so suppress the exhausted branch and fall to the
    // generic notice below, which carries the status-fetch error so it is not
    // swallowed (errors-use-error-notice).
    const exhausted = statusErrText
      ? null
      : restartExhaustedNotice(i18nT('apps.devFleet.manifest.display_name'), devFleetAppStatus)
    // The status probe only runs because the fleet read already failed, so its
    // own failure shares that root cause and rides the SAME ErrorNotice rather
    // than a second one. Like `error` itself, its message is a backend/exception
    // string rendered verbatim, not localized copy.
    const backendMessage = statusErrText ? `${error} (${statusErrText})` : error
    body = (
      <div style={{ marginTop: 14 }}>
        {isDiscoveryError
          ? <>
            <ErrorNotice title={i18nT('pages.devFleetPage.discovery_error')} message={error} askAgent testId="fleet-discovery-error" />
            {/* The sentence names Change: it is here, beside it. */}
            <div style={{ marginTop: 8 }}>
              <Btn onClick={() => setCheckoutOpen(true)} aria-haspopup="dialog" data-testid="fleet-discovery-change">{i18nT('pages.devFleetPage.change')}</Btn>
            </div>
          </>
          : exhausted
            ? <ErrorNotice title={exhausted.title} message={exhausted.message} askAgent testId="fleet-backend-restart-exhausted" />
            : <ErrorNotice title={i18nT('pages.devFleetPage.backend_unavailable')} message={backendMessage} askAgent testId="fleet-backend-error" />}
      </div>
    )
  }
  else if (!wts.length) body = <EmptyState icon={<Server size={28} className="lucide-inline" />} title={i18nT('pages.devFleetPage.no_worktrees_found')} subtitle={i18nT('pages.devFleetPage.nothing_under_the_worktrees_root_yet')} />
  else body = (
    <>
      {/* Worktrees are discovered from git independently of the live-target
          pointer, so a gateway that cannot report which checkout is live still
          yields rows. Rendering those rows with no badge would read as "nothing
          is live", so the unknown state is an error notice above the rows. Its
          copy ends by naming the hand-off, so the link goes below it (#10831). */}
      {checkoutConflict ? (
        <div className="dfl-note" role="alert" style={{ marginTop: 12 }} data-testid="fleet-checkout-conflict">
          <ReasonText text={checkoutConflict.error} testId="fleet-checkout-conflict-reason" />
          <Btn onClick={() => setCheckoutConflict(null)}>{i18nT('pages.devFleetPage.dismiss')}</Btn>
        </div>
      ) : null}
      {fleet?.live_state_known === false && (
        <div style={{ marginTop: 12 }}>
          <ErrorNotice
            title={i18nT('pages.devFleetPage.live_state_unknown')}
            message={i18nT('pages.devFleetPage.live_state_unknown_help')}
            askAgent
            actionPlacement="below"
            testId="fleet-live-state-unknown"
          />
        </div>
      )}
      <div className="dfl-two">
        <DevFleetHostRail
          localId={localId} localPods={podsUnreadable ? null : localPods} remotes={remotes} hostsError={hostsError}
          selected={lostHost && selectedHost ? selectedHost : hostId} onSelect={(id) => setSelectedHost(id === localId ? null : id)}
          onAddHost={() => setAddHostOpen(true)} onRemoveHost={(h) => { void removeHost(h) }} removing={hostBusy}
          signIn={signInState} onSignIn={() => setSignInOpen(true)} maxPodsPerHost={maxPodsPerHost}
          onSignInChanged={() => { queryClient.invalidateQueries({ queryKey: appQueryKey('hosts') }) }}
          onForgetHost={(h) => { void forgetHost(h) }} forgotten={forgotten} onDismissForgotten={() => setForgotten(null)}
        />
        <div style={{ minWidth: 0 }}>
          <DevFleetToolbar
            q={q} setQ={setQ} sortBy={sortBy} setSortBy={setSortBy} total={wts.length} shown={others.length}
            pruneBusy={!!busy['__prune']} pruneShipped={pruneShipped} loading={loading}
            invalidateAll={() => { invalidateAll(); setMovedReads((n) => n + 1) }} onNewPod={(p) => setPicker(p ?? {})} stageCounts={stageCounts}
            diskGb={diskGb} diskFailed={diskFailed} fleet={fleet}
            noteCount={noteCount} notesOpen={notesOpen} notesId={NOTES_ID}
            toggleNotes={() => setNotesOpenPref(!notesOpen)}
          />
          {notesOpen ? <DevFleetStandingNotes notes={standingNotes} id={NOTES_ID} /> : null}
          <DevFleetMainStrip w={mainRow} c={listCtx} />
          <MovedSourcesStrip refresh={movedReads} onPull={(m) => setPicker({ source: m.source, stopAfter: 'start', autoStart: true })} />
          <DevFleetRowLists
            pods={lostHost ? [] : pods} branches={lostHost ? [] : branches} hostLabel={selectedRemote ? selectedRemote.name : null}
            podsCtx={selectedRemote ? { ...hostCtx, prov: { ...listCtx.prov, ...remoteProv }, dismissProv: async (n: string) => { if (n in remoteProv) setRemoteDismissed((d) => ({ ...d, [n]: true })); else await listCtx.dismissProv(n) }, closeRemoteLink: (n: string) => { void closeLink(n) } } : undefined}
            branchesCtx={selectedRemote
              ? hostCtx
              : podsUnreadable ? { ...listCtx, podsAvailable: false, stateUnknown: true } : undefined}
            note={lostHost ? i18nT('pages.devFleetPage.host_not_listed') : selectedRemote && !remoteReady
              ? i18nT(
                // Being removed, or failing to be: say that, never "not online yet".
                selectedRemote.removing
                  ? selectedRemote.removalFailures > 0 ? 'pages.devFleetPage.host_removal_failed_note' : 'pages.devFleetPage.host_removing_note'
                  : selectedRemote.status === 'failed' ? 'pages.devFleetPage.host_failed_note' : 'pages.devFleetPage.host_not_ready_note',
                { host: selectedRemote.name })
              : null}
            podsNote={!selectedRemote && notEnforced && podsAvailable ? i18nT('pages.devFleetPage.pods_limits_not_enforced') : null}
            podsError={!selectedRemote && podsUnreadable ? podsUnreadable : null}
            onNewPod={() => setPicker({})}
            filtered={!!ql} legacyCount={legacyAll.length} showLegacy={showLegacy}
            toggleLegacy={() => setShowLegacy((v) => !v)} c={listCtx}
          />
        </div>
      </div>
    </>
  )

  const confirmDialog = (
    <Modal open={!!confirmReq} onClose={() => settleConfirm(false)} title={confirmReq?.title ?? ''} maxWidth={confirmReq?.width || 400} footer={<><Btn onClick={() => settleConfirm(false)}>{confirmReq?.cancelLabel || i18nT('pages.devFleetPage.cancel')}</Btn><Btn primary={!confirmReq?.danger} danger={!!confirmReq?.danger} onClick={() => settleConfirm(true)}>{confirmReq?.confirmLabel || i18nT('pages.devFleetPage.confirm')}</Btn></>}>
      <p className="text-sm text-muted m-0">{confirmReq?.desc}</p>
    </Modal>
  )

  const pruneReviewDialog = pruneDialog && <DevFleetPruneReview
    fleet={fleet} pruneDialog={pruneDialog} setPruneDialog={setPruneDialog} pruneSelected={pruneSelected}
    setPruneSelected={setPruneSelected} pruneForceSelected={pruneForceSelected}
    setPruneForceSelected={setPruneForceSelected} askConfirm={askConfirm} pruneExecute={pruneExecute}
  />

  const pruneProgressModal = pruneProgress && <DevFleetPruneProgress
    pruneProgress={pruneProgress} setPruneProgress={setPruneProgress}
  />

  return (
    <>
      <style>{DEV_FLEET_CSS}</style>
      {confirmDialog}
      <ToastHost />
      {pruneReviewDialog}
      {pruneProgressModal}
      {checkoutOpen && <CheckoutDialog
        open onClose={() => setCheckoutOpen(false)}
        onChosen={(current) => {
          // Every read is for the old checkout now: the page reads its whole model again.
          api.setShownCheckout(current)
          setCheckoutConflict(null)
          void queryClient.invalidateQueries()
        }}
      />}
      {addHostOpen && <AddHostDialog
        open onClose={() => setAddHostOpen(false)} hosts={hostsState} hostsError={hostsQueryMessage}
        onLaunched={(hostId) => {
          setOffRail((l) => [...l, hostId])
          queryClient.invalidateQueries({ queryKey: appQueryKey('hosts') })
        }}
        onAdded={(hostId, attached) => {
          setOffRail((l) => l.filter((id) => id !== hostId))
          // An existing machine is attached, not launched; its check decides what is said.
          if (!attached) notify(i18nT('pages.devFleetPage.host_launch_started'), { type: 'success' })
          else if (attached.canRunPods) notify(i18nT('pages.devFleetPage.host_attached'), { type: 'success' })
          else notify(i18nT('pages.devFleetPage.host_attached_no_pods'), { type: 'error' })
          if (hostId) setLaunchedHere((l) => [...l, hostId])
          queryClient.invalidateQueries({ queryKey: appQueryKey('hosts') })
        }}
        onProfileRegistered={(name) => {
          notify(i18nT('pages.devFleetPage.profile_registered', { name }), { type: 'success' })
          queryClient.invalidateQueries({ queryKey: appQueryKey('hosts') })
        }}
      />}
      {picker && <SourcePickerDialog
        open onClose={() => setPicker(null)} preset={picker}
        host={selectedRemote ? (selectedRemote.jobId || selectedRemote.id) : null}
        hostLabel={selectedRemote ? selectedRemote.name : i18nT('pages.devFleetPage.this_computer')}
        onEnded={(j) => {
          notify(j.status === 'done'
            ? i18nT('pages.devFleetPage.source_ended_ok', { name: j.name || j.source })
            : (codeSentence(j.code) || j.error || i18nT('pages.devFleetPage.source_start_failed')), { type: j.status === 'done' ? 'success' : 'error' })
          invalidateAll()
          if (selectedRemote) queryClient.invalidateQueries({ queryKey: appQueryKey('hosts') })
          setMovedReads((n) => n + 1)
        }}
      />}
      {signInOpen && <PodSignInDialog
        open onClose={() => setSignInOpen(false)} signIn={signInState} signInError={signInError}
        onRecheck={() => { queryClient.invalidateQueries({ queryKey: appQueryKey('sign-in') }) }}
        onSaved={(what) => {
          notify(i18nT(what === 'key_removed' ? 'pages.devFleetPage.api_key_removed' : 'pages.devFleetPage.sign_in_saved'), { type: 'success' })
          queryClient.invalidateQueries({ queryKey: appQueryKey('sign-in') })
        }}
      />}
      {restarting && (
        <div role="alert" aria-busy="true" style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)', color: 'var(--text)' }}>
          <LoaderCircle size={32} className="lucide-inline animate-spin" />
          <p style={{ marginTop: 16, fontSize: 16, fontWeight: 600 }}>{i18nT('pages.devFleetPage.restarting_reconnecting')}</p>
          <p style={{ fontSize: 12, color: 'var(--muted)' }}>{i18nT('pages.devFleetPage.waiting_for_the_new_gateway_process_the_page_rel')}</p>
        </div>
      )}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div className="flex-1 min-w-0 flex flex-col min-h-0">
          <PageHeader title={i18nT('pages.devFleetPage.dev_fleet')} />
          <div className="dfl flex-1 overflow-y-auto px-4 md:px-6 pb-8 min-h-0">
            <DevFleetPageNotices
              diskFailed={diskFailed} diskError={diskError} actionError={actionError}
              actionErrorRef={actionErrorRef} dismissActionError={dismissActionError}
              gatewayError={gatewayError} setGatewayError={setGatewayError}
              setDismissedUndoKey={setDismissedUndoKey} gatewayMutating={gatewayMutating}
              makeLive={makeLive} pinned={fleet?.live_target_pinned === true}
              restoreInstalled={restoreInstalled} restorePending={restorePending}
              restoreDismissed={restoreDismissed} setRestoreDismissed={setRestoreDismissed}
              restartCmd={fleet?.manual_restart || restoreRestartCmd || 'kirocrew restart'}
              restoreNotice={restoreNotice}
              undoTarget={undoTarget} undoCurrent={undoCurrent} undoKey={undoKey}
              showUndoBanner={showUndoBanner} noFleet={noFleet}
            />
            {/* Without the toolbar (setup, errors, an empty fleet) there is no
                chip, so the notes show open above the body. */}
            {!hasToolbar ? <div style={{ marginTop: 4 }}><DevFleetStandingNotes notes={standingNotes} id={NOTES_ID} /></div> : null}
            {body}
          </div>
        </div>
      </div>
    </>
  )
}
