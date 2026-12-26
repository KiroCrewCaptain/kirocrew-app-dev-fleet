/**
 * Add host, "Existing machine": one SSH destination (an optional port in Options), one
 * risk line, Add host. Nothing is billed, sized or timed. Kiro Crew runs one preflight;
 * the dialog shows its platform, whether pods can run, and one sentence for what is
 * missing, the rest in Details. An unknown host key gives the one command the owner runs
 * in their own terminal, and Check again. From a chat, `pod_host_add` attaches only after the
 * owner's yes there.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Btn, ErrorNotice, Modal } from './host/ui'
import { i18nT } from './i18n'
import { fmtNumber } from './host/format'
import { NOT_ACKNOWLEDGED, NOT_THIS_APP, attachHost, checkAttached, hostKeyCommand, noticeText, preflightFacts, riskSentence, type AttachResult, type Notice, type Preflight } from './devFleetAttach'

/** How long after the last keystroke the page asks who pods would run as. */
export const LOOKUP_PAUSE_MS = 700

/** What the destination field takes, as Kiro Crew checks it (`validate_ssh_host`). */
export function destinationOk(v: string): boolean {
  return v.length > 0 && v.length <= 255 && !v.startsWith('-') && (v.match(/@/g) ?? []).length <= 1
    && v.split('@').every((s) => /^[A-Za-z0-9._-]+$/.test(s))
}


/** A preflight in a few chips, one sentence for what is missing and the rest in Details. */
export function PreflightView({ p, destination, port, testId, keyNotChecked, inDetails }: {
  p: Preflight; destination: string; port: number; testId: string; keyNotChecked?: boolean
  /** Already inside a Details (the rail row's): the rest shows as lines, not a second Details. */
  inDetails?: boolean
}) {
  const [first, ...rest] = p.missing
  const details = [
    ...rest,
    p.driver ? `driver: ${p.driver}${p.driverReason ? ` (${p.driverReason})` : ''}` : '',
    p.code ? p.code : '',
    ...preflightFacts(p),
    keyNotChecked ? i18nT('pages.devFleetPage.key_not_checked_details') : '',
  ].filter(Boolean)
  return (
    <div className="dfl-preflight" data-testid={testId}>
      <div className="dfl-line2 dfl-wrap" style={{ paddingLeft: 0 }}>
        {p.platform ? <span className="dfl-tag">{[p.platform, p.arch].filter(Boolean).join(' ')}</span> : null}
        <span className="dfl-tag" data-tone={p.ok ? 'ok' : 'warn'}>{i18nT(p.ok ? 'pages.devFleetPage.can_run_pods' : 'pages.devFleetPage.cannot_run_pods')}</span>
      </div>
      {first ? <p className="dfl-warnline" style={{ paddingLeft: 0, margin: '6px 0 0' }} role="note">{first}</p> : null}
      {p.code === 'host_key_unknown' ? (
        <div className="dfl-line2 dfl-wrap" style={{ paddingLeft: 0 }} data-testid={`${testId}-key`}>
          <span className="dfl-mut">{i18nT('pages.devFleetPage.run_in_terminal')}</span>
          <code className="dfl-cmd" data-testid={`${testId}-command`}>{hostKeyCommand(destination, port)}</code>
          <button type="button" className="dfl-link" onClick={() => { void navigator.clipboard?.writeText(hostKeyCommand(destination, port)) }}>{i18nT('pages.devFleetPage.copy')}</button>
        </div>
      ) : null}
      {details.length && inDetails ? <pre className="dfl-details-pre">{details.join('\n')}</pre> : null}
      {details.length && !inDetails ? (
        <details className="dfl-details">
          <summary>{i18nT('pages.devFleetPage.reason_details')}</summary>
          <pre className="dfl-details-pre">{details.join('\n')}</pre>
        </details>
      ) : null}
    </div>
  )
}

/** A key acknowledgment someone other than the machine's owner answered: not an error, one line and the sentence. */
export function OwnerMustRead({ n, testId }: { n: Notice; testId: string }) {
  return (
    <p className="dfl-note" role="status" style={{ paddingLeft: 0 }} data-testid={testId}>
      {i18nT('pages.devFleetPage.owner_must_read')} {noticeText(n.id, n.user, n.text)}
    </p>
  )
}

export function AttachHostDialog({ open, onClose, kindSwitch, limitLine, atLimit, onAttached, notice = '', noticeId = '' }: {
  open: boolean
  onClose: () => void
  /** The New / Existing machine control, as the launch form shows it. */
  kindSwitch: ReactNode
  /** "n of max", the attached machines' own count. */
  limitLine: string
  atLimit: boolean
  /** A host was attached, or checked again: whether its check says it can run pods. */
  onAttached: (jobId: string, canRunPods: boolean) => void
  /** Kiro Crew's risk sentence on the lane's row (`{user}` in it), shown until its attach route names the one for this host. */
  notice?: string
  noticeId?: string
}) {
  const [destination, setDestination] = useState('')
  const [port, setPort] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<AttachResult | null>(null)
  // The host once attached: a later check that fails is shown under it, never instead of it.
  const [attachedRes, setAttachedRes] = useState<AttachResult | null>(null)
  // Kiro Crew names who pods would run as when asked without `acknowledged`
  // (`not_acknowledged`, resolved from the owner's ssh configuration, no connect). The page
  // asks once per destination and port, when the owner leaves the field, presses Enter or
  // stops typing; the risk line then names that user, and one Add host sends
  // `acknowledged: true` for exactly that destination and port.
  const [seen, setSeen] = useState<{ key: string; user: string; notice?: Notice } | null>(null)
  const asked = useRef('')
  const portN = port.trim() ? Number(port) : 0
  const portOk = !port.trim() || (Number.isInteger(portN) && portN > 0 && portN < 65536)
  const dest = destination.trim()
  const key = `${dest}:${portN}`
  const valid = destinationOk(dest) && portOk
  // The line shown belongs to one destination and port: any other key reads it as unseen.
  const shown = seen?.key === key ? seen : null
  const attached = attachedRes?.ok ? attachedRes : null
  const canSubmit = !attached && !atLimit && !submitting && valid && !!shown
  useEffect(() => { if (!open) { setResult(null); setAttachedRes(null); setSubmitting(false); setSeen(null); asked.current = '' } }, [open])

  async function lookUp() {
    if (!open || !valid || attached || atLimit || asked.current === key) return
    const want = key
    asked.current = want
    setResult(null)
    const r = await attachHost(dest, portN, '', false)
    if (asked.current !== want) return
    if (!r.ok && r.code === NOT_ACKNOWLEDGED) setSeen({ key: want, user: r.remoteUser ?? '', notice: r.notice })
    else {
      // A refusal (a bad destination, the limit) is shown; asking again needs a change.
      setResult(r)
      if (r.ok) { setAttachedRes(r); onAttached(r.jobId, r.preflight?.ok === true); if (r.preflight?.ok) onClose() }
    }
  }
  // A short pause after typing stops counts as leaving the field.
  useEffect(() => {
    if (!open || !valid) return
    const t = setTimeout(() => { void lookUp() }, LOOKUP_PAUSE_MS)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, open, valid])

  async function run(call: () => Promise<AttachResult>) {
    setSubmitting(true)
    try {
      const r = await call()
      setResult(r)
      if (r.ok) {
        setAttachedRes(r)
        onAttached(r.jobId, r.preflight?.ok === true)
        if (r.preflight?.ok) onClose()
      }
    } finally { setSubmitting(false) }
  }
  /** The one acknowledged call: only for the destination and port whose line is on screen. */
  function attachShown() {
    if (!canSubmit || !shown) return
    void run(() => attachHost(dest, portN, '', true, shown.notice))
  }
  const waitTitle = valid && !shown && !attached ? i18nT('pages.devFleetPage.attach_user_tip') : undefined
  return (
    <Modal open={open} onClose={onClose} title={i18nT('pages.devFleetPage.add_host')} maxWidth={500}
      footer={<>
        <Btn onClick={onClose}>{attached ? i18nT('pages.devFleetPage.close') : i18nT('pages.devFleetPage.cancel')}</Btn>
        {attached && !attached.preflight?.ok
          ? <Btn primary onClick={() => { void run(() => checkAttached(attached.jobId)) }} disabled={submitting} aria-busy={submitting}>{i18nT('pages.devFleetPage.sign_in_recheck')}</Btn>
          : <Btn primary onClick={attachShown} disabled={!canSubmit} title={waitTitle} aria-busy={submitting} data-testid="fleet-attach-submit">{i18nT('pages.devFleetPage.add_host')}</Btn>}
      </>}>
      {limitLine ? <p className="text-sm text-muted" style={{ margin: '0 0 10px' }} data-testid="fleet-host-limits">{limitLine}</p> : null}
      <form onSubmit={(e) => { e.preventDefault(); if (shown) attachShown(); else void lookUp() }} noValidate>
        {kindSwitch}
        <fieldset className="dfl-fs" disabled={submitting || !!attached}>
          <label style={{ display: 'block', minWidth: 0 }}>
            <span className="dfl-fld">{i18nT('pages.devFleetPage.ssh_destination')}</span>
            <input className="dfl-inp" value={destination} onChange={(e) => setDestination(e.target.value)} onBlur={() => { void lookUp() }} placeholder={i18nT('pages.devFleetPage.ssh_destination_placeholder')}
              maxLength={255} autoComplete="off" spellCheck={false} required aria-invalid={!!dest && !destinationOk(dest)} data-testid="fleet-attach-destination" />
          </label>
          <details className="dfl-options" data-testid="fleet-attach-options">
            <summary><span>{i18nT('pages.devFleetPage.host_options')}</span><span className="dfl-options-sum">{portN ? fmtNumber(portN, { useGrouping: false }) : ''}</span></summary>
            <label style={{ display: 'block', minWidth: 0, maxWidth: 160 }}>
              <span className="dfl-fld">{i18nT('pages.devFleetPage.ssh_port')}</span>
              <input className="dfl-inp" type="number" min={1} max={65535} step={1} value={port} onChange={(e) => setPort(e.target.value)} onBlur={() => { void lookUp() }} aria-invalid={!portOk} data-testid="fleet-attach-port" />
            </label>
          </details>
        </fieldset>
        {/* Kiro Crew's sentence for this host (the longer one names the pods' Kiro API key), in the
            owner's language under its id; an id this app does not know shows Kiro Crew's English. */}
        <p className="dfl-note" role="note" data-testid="fleet-attach-risk">{shown?.notice
          ? noticeText(shown.notice.id, shown.notice.user || shown.user, shown.notice.text)
          : notice || noticeId ? noticeText(noticeId, attached?.remoteUser || shown?.user || '', riskSentence(notice, attached?.remoteUser || shown?.user || '')) : ''}</p>
        {attached?.ownerMustRead ? <OwnerMustRead n={attached.ownerMustRead} testId="fleet-attach-owner-must-read" /> : null}
        {attached?.preflight ? (
          <PreflightView p={attached.preflight} destination={dest} port={portN} testId="fleet-attach-preflight" />
        ) : null}
        {result && !result.ok ? (
          <div style={{ marginTop: 10 }}><ErrorNotice message={result.code === NOT_THIS_APP ? i18nT('pages.devFleetPage.host_other_app') : result.error || result.code} variant="inline" testId="fleet-attach-error" /></div>
        ) : null}
      </form>
    </Modal>
  )
}
