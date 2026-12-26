/**
 * The hosts rail on the left of the page: the machines pods run on, with this
 * computer always first, the Add host entry, and the pod sign-in entry. What
 * the gateway lists comes through `devFleetHosts.ts`; a gateway without those
 * routes leaves only this computer.
 *
 * A remote host shows where its launch is (the step it is on), that it is
 * online, that it is up but not signed in (the saved key's hand-over failed,
 * with the reason), or its one-line error, and when Kiro Crew removes it. Its
 * count is the pods Dev Fleet runs there.
 *
 * A host waiting for the owner's code sign-in shows the code and its link on its row,
 * read from Kiro Crew's own route on the owner's session, with the time left (Kiro Crew
 * keeps one code for 150 seconds). When nobody approved it in time the host is up and not
 * signed in, and **Show a new code** asks Kiro Crew for another.
 *
 * A launch Kiro Crew proved made nothing reads "Nothing created", counts for nothing,
 * and Remove drops it at once. A host whose removal keeps failing says so with the whole
 * reason in Details and, once Kiro Crew allows it, **Forget** for the owner (before
 * then, from when). After a forget the rail lists what may still be in the cloud, to
 * copy and check by hand.
 */
import { useEffect, useState } from 'react'
import { Btn, ErrorNotice } from './host/ui'
import { ChevronRight, Cloud, KeyRound, Monitor, Plus, Server, X } from 'lucide-react'
import { i18nT } from './i18n'
import { fmtNumber, fmtRelative } from './host/format'
import { MAX_SLOT_SENTENCE, reasonSummary, splitReason } from './devFleetReason'
import { OwnerMustRead, PreflightView } from './DevFleetPageAttach'
import { NOT_ACKNOWLEDGED, NOT_THIS_APP, checkAttached, noticeText, type Notice, type Preflight } from './devFleetAttach'
import {
  SIGNIN_WAIT_MS, activeStep, fetchHostSignInCode, hostPhase, hostTone, offersHostLogin, restartHostSignIn,
  type HostSignInCode, type HostSignInRefusal, type Host, type HostPhase, type HostStep, type HostTone, type SignInState,
} from './devFleetHosts'

const TONE_COLOR: Record<HostTone, string> = {
  ok: 'var(--ok)', warn: 'var(--warn)', danger: 'var(--danger)', muted: 'var(--muted)',
}
const PHASE_LABEL: Record<HostPhase, (status: string) => string> = {
  online: () => i18nT('pages.devFleetPage.host_online'),
  online_unsigned: () => i18nT('pages.devFleetPage.host_up_unsigned'),
  unreachable: () => i18nT('pages.devFleetPage.pod_state_unknown'),
  removing: () => i18nT('pages.devFleetPage.host_removing_state'),
  removal_failed: () => i18nT('pages.devFleetPage.host_removal_failed'),
  nothing_created: () => i18nT('pages.devFleetPage.host_nothing_created'),
  starting: () => i18nT('pages.devFleetPage.host_starting'),
  needs_sign_in: () => i18nT('pages.devFleetPage.host_needs_sign_in'),
  stopped: () => i18nT('pages.devFleetPage.host_stopped'),
  failed: () => i18nT('pages.devFleetPage.host_failed'),
  cancelled: () => i18nT('pages.devFleetPage.host_cancelled'),
  // A status the page does not know is shown as the gateway wrote it.
  unknown: (status) => status,
}
const STEP_LABEL: Record<string, () => string> = {
  preflight: () => i18nT('pages.devFleetPage.step_preflight'),
  provision: () => i18nT('pages.devFleetPage.step_provision'),
  signin: () => i18nT('pages.devFleetPage.step_signin'),
  connect: () => i18nT('pages.devFleetPage.step_connect'),
}
/** A launch step in the reader's language; a step the page does not know keeps Kiro Crew's label. */
export const stepLabel = (s: HostStep): string => (STEP_LABEL[s.key] ? STEP_LABEL[s.key]() : s.label || s.key)

export function KindIcon({ kind, size = 15 }: { kind: string; size?: number }) {
  const props = { size, className: 'lucide-inline', 'aria-hidden': true as const, style: { flex: 'none' } }
  // From the lane's kind as Kiro Crew reports it: this computer, Kiro Crew's built-in
  // cloud lane, and a neutral server for any other lane an edition or the owner adds.
  if (kind === 'local') return <Monitor {...props} />
  if (kind === 'aws_ec2' || kind === 'ec2') return <Cloud {...props} />
  return <Server {...props} />
}

const podCount = (n: number) => i18nT('pages.devFleetPage.host_pods', { count: n, n: fmtNumber(n) })
const podCountOf = (n: number, max: number) => i18nT('pages.devFleetPage.host_pods_of_max', { n: fmtNumber(n), max: fmtNumber(max) })

/**
 * The second line of a remote host: its state in words, with the step a launch is on and
 * how long it has run ("Starting: Provisioning, 6 min"), or what else a person needs
 * (the retry count, when it goes, that the pod key went along). A failed host's reason
 * is its first sentence here; the rest is in Details under the row. A lapsed code is said
 * only when there is no reason.
 */
function hostLine(h: Host, phase: HostPhase, statusText: string, now: number): string {
  const step = activeStep(h)
  if (phase === 'starting') {
    if (!step) return statusText
    // The step's sub-phase where Kiro Crew sends one ("Installing Kiro Crew on the host"), else its name.
    const what = step.detail || stepLabel(step)
    const elapsed = h.createdAt > 0 ? i18nT('pages.devFleetPage.host_elapsed_min', { n: fmtNumber(Math.max(1, Math.round((now - h.createdAt) / 60_000))) }) : ''
    return elapsed
      ? i18nT('pages.devFleetPage.host_state_step', { state: statusText, step: what, elapsed })
      : i18nT('pages.devFleetPage.host_state_step_only', { state: statusText, step: what })
  }
  if (phase === 'removing' && h.removalRequestedAt > 0) {
    return i18nT('pages.devFleetPage.host_removing_for', { n: fmtNumber(Math.max(0, Math.round((now - h.removalRequestedAt) / 1000))) })
  }
  const parts = [statusText]
  // Up but not signed in: when it goes comes before the reason, which may be long.
  const goes = h.expiresAt > 0 ? i18nT('pages.devFleetPage.host_removed_when', { when: fmtRelative(h.expiresAt) }) : ''
  if (phase === 'online_unsigned') parts.push(goes)
  if (phase === 'removal_failed') {
    // Said whether or not Kiro Crew gave a reason: the count and when it tries again.
    parts.push(i18nT('pages.devFleetPage.host_removal_retry', { n: fmtNumber(h.removalFailures) }))
    if (h.removalNextTryAt > now) parts.push(i18nT('pages.devFleetPage.host_removal_next', { when: fmtRelative(h.removalNextTryAt) }))
  }
  else if ((phase === 'failed' || phase === 'online_unsigned') && h.error) parts.push(reasonSummary(h.error, MAX_SLOT_SENTENCE))
  // A failed launch that left a machine running: it bills until it is removed.
  if (phase === 'failed' && (h.live || h.countsAgainstLimit === true)) parts.push(i18nT('pages.devFleetPage.host_failed_still_bills'))
  else if (phase === 'online_unsigned' && h.signinLapsed && !h.error) parts.push(i18nT('pages.devFleetPage.host_code_lapsed'))
  if (h.podKeySent === true && (phase === 'online' || phase === 'online_unsigned')) parts.push(i18nT('pages.devFleetPage.host_pod_key_sent'))
  if (phase === 'online') parts.push(goes)
  return parts.filter(Boolean).join(' \u00b7 ')
}

/**
 * A waiting host's code and link, with the time left, or "Show a new code" once it lapsed.
 * The code is read from Kiro Crew's own route on the owner's session, once per code.
 */
function HostSignInCodeBlock({ host, onChanged }: { host: Host; onChanged?: () => void }) {
  const job = host.jobId || host.id
  const [got, setGot] = useState<HostSignInCode | HostSignInRefusal | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const waiting = host.awaitingOwnerSignin
  useEffect(() => {
    if (!waiting) { setGot(null); return }
    let live = true
    fetchHostSignInCode(job).then((r) => { if (live) setGot(r) })
    return () => { live = false }
  }, [job, waiting, host.signinExpiresAt])
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [waiting])

  async function newCode() {
    setBusy(true)
    const refused = await restartHostSignIn(job)
    setBusy(false)
    if (refused) setGot(refused)
    onChanged?.()
  }

  const code = got && 'url' in got ? got : null
  const refused = got && !('url' in got) ? got : null
  const until = host.signinExpiresAt || (code?.shownAt ? code.shownAt + SIGNIN_WAIT_MS : 0)
  const left = until ? Math.max(0, Math.ceil((until - now) / 1000)) : null
  const refusalText = !refused ? '' : refused.code === 'signin_already_complete'
    ? i18nT('pages.devFleetPage.host_code_signed_in')
    : refused.code === 'no_signin_pending'
      ? i18nT('pages.devFleetPage.host_code_not_waiting')
      : refused.error || i18nT('pages.devFleetPage.host_code_unreadable')
  return (
    <div className="dfl-codebox" data-testid={`fleet-host-code-${host.id}`}>
      {waiting && code ? (
        <>
          <span className="dfl-mut" style={{ whiteSpace: 'normal' }}>{i18nT('pages.devFleetPage.host_code_help')}</span>
          <span className="dfl-code" data-testid="host-code-value">{code.code}</span>
          <a href={code.url} target="_blank" rel="noopener noreferrer" data-testid="host-code-link">{i18nT('pages.devFleetPage.host_code_open')}</a>
          {left !== null ? (
            <span className="dfl-mut" role="timer" data-testid="host-code-left">
              {left > 0 ? i18nT('pages.devFleetPage.host_code_left', { n: fmtNumber(left) }) : i18nT('pages.devFleetPage.host_code_ran_out')}
            </span>
          ) : null}
        </>
      ) : null}
      {waiting && !got ? <span className="dfl-mut" role="status">{'\u2026'}</span> : null}
      {refused ? (
        <span className="dfl-mut" style={{ whiteSpace: 'normal' }} data-testid="host-code-refused">
          {refusalText}{' '}
          <a href="/settings/instances" target="_blank" rel="noopener noreferrer" data-testid="host-code-settings">{i18nT('pages.devFleetPage.host_code_settings')}</a>
        </span>
      ) : null}
      {!waiting ? (
        <Btn onClick={() => { void newCode() }} disabled={busy} aria-busy={busy} data-testid="host-code-new">
          <KeyRound size={13} className="lucide-inline" aria-hidden /> {i18nT('pages.devFleetPage.host_code_new')}
        </Btn>
      ) : null}
    </div>
  )
}

/** A remote host's second line; a launch's or a removal's elapsed time moves while it is on screen. */
function HostLineText({ h, phase, statusText, tone }: { h: Host; phase: HostPhase; statusText: string; tone: HostTone }) {
  const [now, setNow] = useState(() => Date.now())
  const tick = phase === 'starting' ? 15_000 : phase === 'removing' ? 5_000 : phase === 'removal_failed' ? 30_000 : 0
  useEffect(() => {
    if (!tick) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), tick)
    return () => clearInterval(t)
  }, [tick])
  return <span className="dfl-hsub" data-tone={tone} data-testid={`fleet-host-line-${h.id}`}>{hostLine(h, phase, statusText, now)}</span>
}

/**
 * An attached host's Details: its preflight (the one sentence, the host-key command, the
 * lax-key line), never at rest, and Check again, which runs Kiro Crew's preflight again on
 * its own route and shows the new one here.
 */
function AttachedHostDetails({ h, onChecked, podsUseKey }: { h: Host; onChecked?: () => void; podsUseKey?: boolean }) {
  const [pre, setPre] = useState<Preflight | null>(h.preflight)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Kiro Crew's key sentence for this host: the lane's, or the one its check answered.
  const fromHost = (): Notice | undefined => (h.keyNotice || h.keyNoticeId ? { text: h.keyNotice, id: h.keyNoticeId, user: h.keyNoticeUser || h.remoteUser } : undefined)
  const [keyNotice, setKeyNotice] = useState<Notice | undefined>(fromHost)
  const [acked, setAcked] = useState(false)
  const [mustRead, setMustRead] = useState<Notice | undefined>(undefined)
  useEffect(() => { setPre(h.preflight) }, [h.preflight])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setKeyNotice(fromHost()) }, [h.keyNotice, h.keyNoticeId, h.keyNoticeUser])
  // A host attached before pods used the key: the owner reads the sentence, then lets it receive the key.
  const offerKey = !!podsUseKey && h.keyAcknowledged === false && !acked && !!keyNotice
  async function check(notice?: Notice) {
    setBusy(true)
    setError('')
    setMustRead(undefined)
    const r = await checkAttached(h.jobId || h.id, notice)
    setBusy(false)
    // A teammate's answer: the check ran, the key is not acknowledged; the owner must answer it.
    if (r.ok) { if (r.preflight) setPre(r.preflight); if (notice) { if (r.ownerMustRead) setMustRead(r.ownerMustRead); else setAcked(true) } onChecked?.() }
    else if (r.code === NOT_ACKNOWLEDGED && r.notice) setKeyNotice(r.notice)
    else setError(r.code === NOT_THIS_APP ? i18nT('pages.devFleetPage.host_other_app') : r.error || r.code)
  }
  return (
    <details className="dfl-details dfl-hdetails" data-testid={`fleet-host-attach-details-${h.id}`}>
      <summary>{i18nT('pages.devFleetPage.reason_details')}</summary>
      {pre ? <PreflightView p={pre} destination={h.profile} port={h.port} testId={`fleet-host-preflight-${h.id}`} keyNotChecked={!h.hostKeyChecked} inDetails /> : null}
      {h.keyRemovePending ? <pre className="dfl-details-pre" data-testid={`fleet-host-key-remove-${h.id}`}>{[i18nT('pages.devFleetPage.key_remove_pending'), h.keyRemoveError].filter(Boolean).join(': ')}</pre> : null}
      {offerKey && keyNotice ? <p className="dfl-note" role="note" style={{ paddingLeft: 0 }} data-testid={`fleet-host-key-notice-${h.id}`}>{noticeText(keyNotice.id, keyNotice.user, keyNotice.text)}</p> : null}
      {mustRead ? <OwnerMustRead n={mustRead} testId={`fleet-host-owner-must-read-${h.id}`} /> : null}
      <div className="dfl-line2" style={{ paddingLeft: 0 }}>
        <Btn onClick={() => { void check() }} disabled={busy} aria-busy={busy} data-testid={`fleet-host-check-${h.id}`}>{i18nT('pages.devFleetPage.sign_in_recheck')}</Btn>
        {offerKey ? <Btn onClick={() => { void check(keyNotice) }} disabled={busy} aria-busy={busy} data-testid={`fleet-host-key-ack-${h.id}`}>{i18nT('pages.devFleetPage.key_acknowledge')}</Btn> : null}
      </div>
      {error ? <p className="dfl-warnline" role="alert" style={{ paddingLeft: 0 }} data-testid={`fleet-host-check-error-${h.id}`}>{error}</p> : null}
    </details>
  )
}

/** **Forget** once Kiro Crew allows it, else from when; the time moves while it is on screen. */
function ForgetAction({ h, busy, onForget }: { h: Host; busy: boolean; onForget: (h: Host) => void }) {
  const [now, setNow] = useState(() => Date.now())
  const waiting = h.forgetAllowedAt > now
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(t)
  }, [waiting])
  if (!waiting) {
    return (
      <Btn onClick={() => onForget(h)} disabled={busy} aria-busy={busy} data-testid={`fleet-host-forget-${h.id}`}>
        {i18nT('pages.devFleetPage.host_forget')}
      </Btn>
    )
  }
  return <span className="dfl-hsub" data-testid={`fleet-host-forget-at-${h.id}`}>{i18nT('pages.devFleetPage.host_forget_at', { when: fmtRelative(h.forgetAllowedAt) })}</span>
}

/** A forgotten host's names in the cloud, one per line, with the one line on cost. */
export interface Forgotten { name: string; mayRemain: [string, string][]; bills?: boolean }

/**
 * What a failed removal may have left in the cloud, from Kiro Crew's `may_remain`: one
 * `name: value` line each, then its own sentence for deleting them by hand.
 */
export function mayRemainText(names: [string, string][]): string {
  const byHand = names.find(([k]) => k === 'delete_by_hand')?.[1] ?? ''
  return [...names.filter(([k]) => k !== 'delete_by_hand').map(([k, v]) => `${k}: ${v}`), byHand].filter(Boolean).join('\n')
}

/** The rail: hosts, Add host and pod sign-in. */
export function DevFleetHostRail({
  localId, localPods, remotes, hostsError, selected, onSelect, onAddHost, onRemoveHost, removing, signIn, onSignIn, maxPodsPerHost = 0,
  onSignInChanged, onForgetHost, forgotten, onDismissForgotten,
}: {
  /** The id this computer has in the gateway's list, or the page's own. */
  localId: string
  /** Running pods on this computer, from the fleet; null when the fleet could not list them. */
  localPods: number | null
  /** Every host but this computer. */
  remotes: Host[]
  hostsError: string | null
  selected: string
  onSelect: (id: string) => void
  onAddHost: () => void
  onRemoveHost: (h: Host) => void
  removing: Record<string, boolean>
  signIn: SignInState | undefined
  onSignIn: () => void
  /** The most pods a remote host takes, when the gateway runs pods there; 0 otherwise. */
  maxPodsPerHost?: number
  /** A host's code sign-in moved on (a new code was asked for): read the hosts again. */
  onSignInChanged?: () => void
  /** The owner forgets a host whose removal keeps failing; none offers no Forget. */
  onForgetHost?: (h: Host) => void
  /** What the last forget said may still be in the cloud. */
  forgotten?: Forgotten | null
  onDismissForgotten?: () => void
}) {
  // "…" until the first read answers, so a working gateway never flashes "Set up".
  const signInLabel = !signIn
    ? '\u2026'
    : signIn.available
      ? i18nT(signIn.mode === 'api_key' ? 'pages.devFleetPage.sign_in_api_key' : signIn.mode === 'host_login' ? 'pages.devFleetPage.sign_in_host_login' : offersHostLogin(signIn) ? 'pages.devFleetPage.sign_in_not_set_up' : 'pages.devFleetPage.sign_in_host')
      : i18nT('pages.devFleetPage.set_up')
  return (
    <aside className="dfl-rail" aria-labelledby="dfl-hosts-title" data-testid="fleet-host-rail">
      <h2 className="dfl-lab" id="dfl-hosts-title">{i18nT('pages.devFleetPage.hosts')}</h2>
      <ul className="dfl-hosts">
        <li className="dfl-hostrow" data-testid="fleet-host-local">
          <button type="button" className="dfl-host" aria-pressed={selected === localId} onClick={() => onSelect(localId)}>
            <span className="dfl-hlead"><span className="dfl-dot" style={{ background: TONE_COLOR.ok }} aria-hidden /><KindIcon kind="local" /></span>
            <span className="dfl-hname">
              <span className="dfl-hn">{i18nT('pages.devFleetPage.this_computer')}</span>
              <span className="dfl-hsub">{localPods === null ? i18nT('pages.devFleetPage.host_pods_unknown') : podCount(localPods)}</span>
            </span>
          </button>
        </li>
        {remotes.map((h) => {
          const phase = hostPhase(h)
          const tone = hostTone(phase)
          const statusText = PHASE_LABEL[phase](h.status)
          const count = phase === 'nothing_created' ? '' : maxPodsPerHost ? podCountOf(h.pods, maxPodsPerHost) : podCount(h.pods)
          // Kiro Crew's own sentence (`error`) first, then the provider's whole text
          // (`error_detail`) under it; each is scrubbed by the backend.
          const both = (h.errorDetail && h.errorDetail !== h.error ? [h.error, h.errorDetail] : [h.error]).filter(Boolean).join('\n\n')
          const failedDetails = phase === 'removal_failed' || phase === 'nothing_created'
            ? both
            : (phase === 'failed' || phase === 'online_unsigned') && h.error ? (h.errorDetail ? both : splitReason(h.error, MAX_SLOT_SENTENCE).details) : ''
          return (
            <li className="dfl-hostrow" key={h.id} data-testid={`fleet-host-${h.id}`} data-phase={phase} data-removable={h.removing ? undefined : ''}>
              <button type="button" className="dfl-host" aria-pressed={selected === h.id} onClick={() => onSelect(h.id)} title={h.name}>
                <span className="dfl-hlead"><span className="dfl-dot" style={{ background: TONE_COLOR[tone] }} aria-hidden /><KindIcon kind={h.kind} /></span>
                <span className="dfl-hname">
                  {/* The name is the thing to read: it wraps, never cut. */}
                  <span className="dfl-hn">{h.name}</span>
                  <HostLineText h={h} phase={phase} statusText={statusText} tone={tone} />
                  {count ? <span className="dfl-hsub">{count}</span> : null}
                  {h.attached && h.preflight && !h.preflight.ok
                    ? <span className="dfl-tag" data-tone="warn" data-testid={`fleet-host-not-ready-${h.id}`}>{i18nT('pages.devFleetPage.not_ready')}</span>
                    : null}
                  {/* The pods' Kiro API key is still to be removed from it: why, in the chip's title. */}
                  {h.attached && h.keyRemovePending
                    ? <span className="dfl-tag" data-tone="warn" title={h.keyRemoveError || undefined} data-testid={`fleet-host-key-pending-${h.id}`}>{i18nT('pages.devFleetPage.key_remove_pending')}</span>
                    : null}
                </span>
              </button>
              {/* A host already being removed is not offered Remove again. */}
              {h.removing ? null : (
                <button
                  type="button" className="dfl-x"
                  aria-label={i18nT(h.removal === 'detach' ? 'pages.devFleetPage.detach_host_name' : 'pages.devFleetPage.remove_host_name', { name: h.name })}
                  title={i18nT(h.removal === 'detach' ? 'pages.devFleetPage.detach_host_name' : 'pages.devFleetPage.remove_host_name', { name: h.name })}
                  disabled={!!removing[h.id]}
                  onClick={() => onRemoveHost(h)}
                >
                  <X size={14} className="lucide-inline" aria-hidden />
                </button>
              )}
              {phase === 'removal_failed' && h.forgetAllowedAt > 0 && onForgetHost ? (
                <div className="dfl-codebox" data-testid={`fleet-host-forget-row-${h.id}`}>
                  <ForgetAction h={h} busy={!!removing[h.id]} onForget={onForgetHost} />
                </div>
              ) : null}
              {h.attached && !h.removing ? <AttachedHostDetails h={h} onChecked={onSignInChanged} podsUseKey={!!signIn?.available && signIn.mode === 'api_key' && signIn.hasKey} /> : null}
              {failedDetails ? (
                <details className="dfl-details dfl-hdetails" data-testid={`fleet-host-details-${h.id}`}>
                  <summary>{i18nT('pages.devFleetPage.reason_details')}</summary>
                  <pre className="dfl-details-pre">{failedDetails}</pre>
                </details>
              ) : null}
              {(phase === 'needs_sign_in' || (phase === 'online_unsigned' && h.signinLapsed)) && !h.removing
                ? <HostSignInCodeBlock host={h} onChanged={onSignInChanged} />
                : null}
            </li>
          )
        })}
      </ul>
      {forgotten ? (
        <div className="dfl-note" role="status" data-testid="fleet-host-forgotten">
          {forgotten.bills !== false ? <span>{i18nT('pages.devFleetPage.host_may_remain')}</span> : null}
          <pre className="dfl-details-pre" data-testid="fleet-host-may-remain">{mayRemainText(forgotten.mayRemain)}</pre>
          <Btn onClick={() => onDismissForgotten?.()}>{i18nT('pages.devFleetPage.dismiss')}</Btn>
        </div>
      ) : null}
      {hostsError ? (
        <div style={{ marginTop: 8 }}>
          <ErrorNotice title={i18nT('pages.devFleetPage.hosts_unavailable')} message={hostsError} variant="inline" testId="fleet-hosts-error" />
        </div>
      ) : null}
      <button type="button" className="dfl-add" onClick={onAddHost} aria-haspopup="dialog">
        <Plus size={14} className="lucide-inline" aria-hidden />{i18nT('pages.devFleetPage.add_host')}
      </button>
      <h2 className="dfl-lab dfl-lab-gap" id="dfl-sign-in-title">{i18nT('pages.devFleetPage.pod_sign_in')}</h2>
      <button type="button" className="dfl-host" onClick={onSignIn} aria-haspopup="dialog" aria-describedby="dfl-sign-in-title" data-testid="fleet-sign-in-open">
        <KeyRound size={15} className="lucide-inline" aria-hidden style={{ flex: 'none' }} />
        <span className="dfl-hname">{signInLabel}</span>
        <small><ChevronRight size={14} className="lucide-inline" aria-hidden /></small>
      </button>
    </aside>
  )
}
