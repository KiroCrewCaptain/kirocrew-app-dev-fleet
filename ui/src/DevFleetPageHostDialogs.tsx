/**
 * The two dialogs the hosts rail opens: Add host and Pod sign-in. Both are
 * driven by what the gateway reports (`devFleetHosts.ts`). On a gateway without
 * those routes, each dialog opens, says in one line what is missing, and keeps
 * its action disabled.
 *
 * Add host is one step from an AWS profile (see `AddHostDialog`). What the lane's
 * `profile` is comes from its row: an AWS profile (registered, or one this computer
 * has, which Add host registers), or a machine name, shown after the prefix Kiro Crew
 * adds and held to the lane's length and rule. Size, name and lifetime are Options,
 * closed, with the defaults chosen. Then how the host signs in to Kiro, one of three:
 * this computer's saved Kiro API key (offered where the gateway takes `sign_in`, the
 * lane's row says `api_key_sign_in` and `limits.has_saved_key`; the default then),
 * a code the owner approves once the host is up (the host waits at
 * `awaiting_signin`, and the rail's Show sign-in code shows it), or not signed in.
 *
 * Pod sign-in offers two choices: **This computer's Kiro Crew sign-in** (`host_login`,
 * which the owner's own request turns on the first time) and **Kiro API key**. Each says
 * from Kiro Crew's `usable` whether it will really sign a pod in and, when not, the one
 * thing to do: sign in on this computer (with a re-check), type a key, approve the lend
 * grant on the Apps page, or nothing (locked by this build). The old `host` mode is never
 * offered: saved, it reads "not set up". On a Kiro Crew that does not report `usable`
 * the two choices are this computer's sign-in as before (`host`) and the key, and the
 * dialog says what the first needs (`signInModeStatus`).
 *
 * The API key is typed into a password field and sent once, straight to Kiro
 * Crew's own pod sign-in route; it is never shown again: the route only says
 * whether one is saved.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Btn, ErrorNotice, InfoTip, Modal } from './host/ui'
import { i18nT } from './i18n'
import { appDetailPath, appStorageKey } from './appName'
import { chooseCheckout, fetchCheckoutChoices, type CheckoutChoices } from './devFleetCheckout'
import { ReasonText, reasonSummary } from './devFleetReason'
import { fmtNumber } from './host/format'
import { AttachHostDialog } from './DevFleetPageAttach'
import {
  awaitPreflight, railLiveCount, fetchProfileChoices, fetchRegisteredProfiles, launchHost, nameFits, registerProfile, removeHost, removeSignInKey, suggestName,
  offersHostLogin, saveSignIn, signInModeStatus,
  type AwsProfile, type HostSignIn, type HostsState, type Missing, type ModeReason,
  type SignInMode, type SignInState, type SizeShape,
} from './devFleetHosts'

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** How a checkout came to be in use when it is the owner's own choice (backend `OWNER_SOURCES`). */
export const OWNER_SOURCES = ['env', 'chosen', 'config']

/* ─── Change checkout ─── */
/**
 * The owner picks the checkout the app acts on: one it found (the one in use, the folder
 * Kiro Crew runs from, ones chosen before), or a typed path. Kiro Crew checks the path and
 * keeps the choice in this app's sealed record; only the owner's page reaches it. Choosing
 * the folder Kiro Crew runs from is allowed, with its one risk line at the choice.
 */
export function CheckoutDialog({ open, onClose, onChosen }: {
  open: boolean
  onClose: () => void
  /** Saved: *current* is the checkout now in use. */
  onChosen: (current: string) => void
}) {
  const uid = useId()
  const [choices, setChoices] = useState<CheckoutChoices | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const [picked, setPicked] = useState('')
  const [typed, setTyped] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    let live = true
    setReadError(null)
    fetchCheckoutChoices()
      .then((c) => { if (live) { setChoices(c); setPicked(c.current) } })
      .catch((e: unknown) => { if (live) setReadError(errText(e)) })
    return () => { live = false }
  }, [open])
  const path = typed.trim() || picked
  const own = !!choices?.ownSource && path === choices.ownSource
  // A checkout Dev Fleet only found is a suggestion: saving it as it is makes it the owner's.
  const ownerChose = OWNER_SOURCES.includes(choices?.source ?? '')
  async function save() {
    if (!path || saving) return
    setSaving(true)
    setError(null)
    const r = await chooseCheckout(path)
    setSaving(false)
    if (r.ok) { onChosen(r.current); onClose() } else setError(r.error)
  }
  return (
    <Modal open={open} onClose={onClose} title={i18nT('pages.devFleetPage.checkout_set_label')} maxWidth={560}
      footer={<>
        <Btn onClick={onClose}>{i18nT('pages.devFleetPage.cancel')}</Btn>
        <Btn primary onClick={() => { void save() }} disabled={!path || saving || (path === choices?.current && ownerChose)} aria-busy={saving} data-testid="checkout-save">{i18nT('pages.devFleetPage.save')}</Btn>
      </>}>
      {readError ? <ErrorNotice title={i18nT('pages.devFleetPage.checkout_set_label')} message={readError} variant="inline" /> : null}
      {choices?.envOverride ? <p className="dfl-note" role="note" data-testid="checkout-env-override">{i18nT('pages.devFleetPage.checkout_env_override')}</p> : null}
      {choices ? (
        <fieldset className="dfl-fs" data-testid="checkout-choices">
          <legend className="dfl-sr">{i18nT('pages.devFleetPage.checkout_set_label')}</legend>
          {choices.checkouts.map((c) => (
            <label key={c.path} className="dfl-opt" data-testid={`checkout-choice-${c.kinds.join('-')}`}>
              <input type="radio" name={`${uid}-checkout`} value={c.path} checked={!typed.trim() && picked === c.path}
                onChange={() => { setPicked(c.path); setTyped(''); setError(null) }} />
              <span className="dfl-path" title={c.path}>{c.path}</span>
              {c.kinds.includes('own_source') ? <span className="dfl-tag" data-tone="warn" data-testid="checkout-own-mark">{i18nT('pages.devFleetPage.checkout_own_risk')}</span> : null}
            </label>
          ))}
        </fieldset>
      ) : null}
      <label style={{ display: 'block', marginTop: 10 }}>
        <span className="dfl-fld">{i18nT('pages.devFleetPage.checkout_path')}</span>
        <input className="dfl-inp" value={typed} onChange={(e) => { setTyped(e.target.value); setError(null) }}
          autoComplete="off" spellCheck={false} data-testid="checkout-path" />
      </label>
      {own && typed.trim() ? <p className="dfl-note" role="note" data-testid="checkout-own-risk">{i18nT('pages.devFleetPage.checkout_own_risk')}</p> : null}
      {error ? <div className="dfl-note" role="alert" data-testid="checkout-error"><ReasonText text={error} /></div> : null}
    </Modal>
  )
}

/** One line saying what the gateway lacks, tied to the disabled action. */
function Unavailable({ id, text }: { id: string; text: string }) {
  return <p className="dfl-note" id={id} role="note" data-testid="fleet-needs-newer">{text}</p>
}

/** A size with its machine's vCPUs and memory where the lane row gives them (`shapes`): "light · 4 vCPU · 16 GB". */
function sizeLabel(size: string, shape: SizeShape | undefined): string {
  return [
    size,
    shape?.vcpu ? i18nT('pages.devFleetPage.size_vcpu', { n: fmtNumber(shape.vcpu) }) : '',
    shape?.memoryGb ? i18nT('pages.devFleetPage.size_gb', { n: fmtNumber(shape.memoryGb) }) : '',
  ].filter(Boolean).join(' \u00b7 ')
}

/** A row of mutually exclusive choices, as native radio buttons. */
function Segmented<T extends string>({ legend, name, value, onChange, options, disabled }: {
  legend: string; name: string; value: T; onChange: (v: T) => void; options: { v: T; label: string; title?: string }[]; disabled?: boolean
}) {
  return (
    <fieldset className="dfl-fs" disabled={disabled}>
      <legend className="dfl-fld">{legend}</legend>
      <div className="dfl-seg">
        {options.map((o) => (
          <label key={o.v} title={o.title || undefined}>
            <input type="radio" name={name} value={o.v} checked={value === o.v} onChange={() => onChange(o.v)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** A labelled field; *tip* is an info icon on the label's own line, right after it. */
function Field({ label, tip, children }: { label: string; tip?: ReactNode; children: ReactNode }) {
  return <label style={{ display: 'block', minWidth: 0 }}><span className="dfl-fld">{label}{tip ? <span className="dfl-tip">{tip}</span> : null}</span>{children}</label>
}

/** One choice in the profile select: a registered profile, or one this computer has that is not yet. */
interface ProfileEntry { name: string; region: string; isNew: boolean; isDefault: boolean }

/** The profile the owner launched from last, kept in this app's own storage. */
const LAST_PROFILE_KEY = (): string => appStorageKey('last-profile')
function readLastProfile(): string {
  try { return window.localStorage.getItem(LAST_PROFILE_KEY()) || '' } catch { return '' }
}
function keepLastProfile(name: string): void {
  try { window.localStorage.setItem(LAST_PROFILE_KEY(), name) } catch { /* storage can be unavailable */ }
}

/** What a missing route means, as the dialogs say it. */
const missingText = (m: Missing, what: 'hosts' | 'sign_in'): string =>
  m === 'not_approved'
    ? i18nT(what === 'hosts' ? 'pages.devFleetPage.hosts_not_approved' : 'pages.devFleetPage.sign_in_not_approved')
    : i18nT(what === 'hosts' ? 'pages.devFleetPage.hosts_need_newer' : 'pages.devFleetPage.sign_in_needs_newer')

/* ─── Add host ─── */
/**
 * One step from an AWS profile: pick it (preselected when there is one, or the last
 * used) and press Add host. The select lists the registered profiles, then this
 * computer's other ones marked new; a new one is registered by Add host itself,
 * just before the launch. The region sits beside the select, from the profile. Size,
 * name and lifetime wait in a closed Options section with the defaults chosen, and
 * the sign-in is one line per choice that can work now.
 *
 * After the launch starts the dialog waits for its preflight (`awaitPreflight`, at most
 * 30 s) with the new host kept off the rail. A preflight Kiro Crew refused with nothing
 * made (a profile not allowed a read the launch needs) says why in one sentence under
 * the profile select, and the host is removed at once: nothing reaches the rail.
 */
export function AddHostDialog({ open, onClose, hosts, hostsError, onAdded, onLaunched, onProfileRegistered }: {
  open: boolean
  onClose: () => void
  hosts: HostsState | undefined
  hostsError: string | null
  /** The launch started; *hostId* is the new host's id, or `''`. */
  onAdded: (hostId: string, attached?: { canRunPods: boolean }) => void
  /** The launch was asked and its preflight runs: keep *hostId* off the rail until `onAdded`. */
  onLaunched?: (hostId: string) => void
  onProfileRegistered: (name: string) => void
}) {
  const uid = useId()
  const ready = hosts?.available ? hosts : null
  // The lanes that launch a machine; a lane of machines the owner already has is the
  // "Existing machine" kind, offered when Kiro Crew lists one.
  const providers = (ready?.providers ?? []).filter((p) => !p.attach)
  const attachLane = (ready?.providers ?? []).find((p) => p.attach)
  const [kind, setKind] = useState<'new' | 'existing'>('new')
  const limits = ready?.limits ?? null
  const canLaunch = !!ready?.capabilities.launch && !ready.unavailable && providers.length > 0
  const canRegister = !!ready?.capabilities.registerProfile
  // The launch this dialog started and waits on is not counted (its preflight decides).
  const [launchedId, setLaunchedId] = useState('')
  // Kiro Crew's count, but never more than the hosts the rail shows: a launch it counts
  // for a moment during its preflight does not make the limit "reached".
  const liveCount = limits ? Math.min(limits.live, railLiveCount(ready?.hosts ?? [], launchedId)) : 0
  const atLimit = !!limits && limits.maxLive > 0 && liveCount >= limits.maxLive
  const maxHours = limits?.lifetimeHours || 0

  const [providerId, setProviderId] = useState('')
  const [profile, setProfile] = useState('')
  const [region, setRegion] = useState('')
  const [regionEdited, setRegionEdited] = useState(false)
  const [size, setSize] = useState('')
  const [label, setLabel] = useState('')
  const [hours, setHours] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [registerError, setRegisterError] = useState<string | null>(null)
  const [preflightError, setPreflightError] = useState<string | null>(null)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const [signInChoice, setSignInChoice] = useState<HostSignIn | ''>('')
  const [registered, setRegistered] = useState<AwsProfile[]>([])
  const [local, setLocal] = useState<string[] | null>(null)
  const [profilesError, setProfilesError] = useState<string | null>(null)
  const [profilesRead, setProfilesRead] = useState(false)
  const [localRead, setLocalRead] = useState(false)
  const [machineName, setMachineName] = useState('')
  const [nameEdited, setNameEdited] = useState(false)

  const keyCapable = !!ready?.capabilities.apiKeySignIn
  const chosenProvider = providers.find((p) => p.id === providerId)
  const need = chosenProvider?.profile ?? { kind: 'aws_profile' as const }
  const wantsProfiles = canLaunch && providers.some((p) => p.profile.kind === 'aws_profile')
  // Read when the dialog opens, never on the rail's poll: the registry first, then (where
  // the owner may register one) the names this computer's AWS CLI reports.
  useEffect(() => {
    if (!open || !wantsProfiles) return
    let live = true
    setProfilesError(null)
    fetchRegisteredProfiles()
      .then((p) => { if (live) { setRegistered(p); setProfilesRead(true) } })
      .catch((e: unknown) => { if (live) { setProfilesError(errText(e)); setProfilesRead(true) } })
    if (canRegister) {
      fetchProfileChoices()
        .then((c) => { if (live) { setLocal(c.unregistered); setLocalRead(true) } })
        .catch(() => { if (live) { setLocal(null); setLocalRead(true) } })
    }
    return () => { live = false }
  }, [open, wantsProfiles, canRegister])

  const known = new Set(registered.map((p) => p.name))
  const entries: ProfileEntry[] = [
    ...registered.map((p) => ({ name: p.name, region: p.region, isNew: false, isDefault: p.isDefault })),
    ...(canRegister ? (local ?? []).filter((n) => !known.has(n)).map((n) => ({ name: n, region: '', isNew: true, isDefault: false })) : []),
  ]
  const chosen = entries.find((p) => p.name === profile)

  // Each choice starts from what the gateway lists, once it is known.
  const firstProvider = providers[0]?.id ?? ''
  const last = readLastProfile()
  const firstProfile = entries.length === 1
    ? entries[0].name
    : (entries.find((p) => p.name === last) ?? entries.find((p) => p.isDefault) ?? entries[0])?.name ?? ''
  // The lane's own sizes and default (the owner's limits when its row gives none).
  const laneSizes = chosenProvider?.sizes ?? limits?.sizes ?? []
  const firstSize = chosenProvider?.defaultSize || laneSizes[0] || ''
  useEffect(() => { if (!providerId && firstProvider) setProviderId(firstProvider) }, [providerId, firstProvider])
  useEffect(() => { if (!profile && firstProfile) setProfile(firstProfile) }, [profile, firstProfile])
  useEffect(() => { if (!regionEdited) setRegion(chosen?.region ?? '') }, [chosen?.name, chosen?.region, regionEdited])
  // Each lane starts at its own default; a size chosen within the lane stays.
  useEffect(() => { if (firstSize) setSize(firstSize) }, [providerId, firstSize])
  useEffect(() => { if (!hours && maxHours) setHours(String(maxHours)) }, [hours, maxHours])
  useEffect(() => { if (open) { setError(null); setRegisterError(null); setPreflightError(null) } }, [open])

  const offerKey = keyCapable && !!chosenProvider?.apiKeySignIn && !!limits?.hasSavedKey
  // The saved key when it is offered, else signed out, until the owner picks.
  const signInMode: HostSignIn = signInChoice === 'api_key' && !offerKey ? 'skip' : signInChoice || (offerKey ? 'api_key' : 'skip')
  const byName = need.kind === 'name'
  const nameOk = byName && nameFits(need, machineName.trim())
  // A name lane gets a name that fits, until the owner types one.
  useEffect(() => { if (byName && !nameEdited) setMachineName(suggestName(need)) }, [providerId, byName, nameEdited]) // eslint-disable-line react-hooks/exhaustive-deps
  const profileOk = byName ? nameOk : !!chosen
  const ttl = Number(hours)
  const ttlOk = Number.isFinite(ttl) && ttl > 0 && (!maxHours || ttl <= maxHours)
  const canSubmit = canLaunch && !atLimit && !submitting && !!providerId && !!size && profileOk && ttlOk

  async function submit(e?: FormEvent) {
    e?.preventDefault()
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    setRegisterError(null)
    setPreflightError(null)
    try {
      if (!byName && chosen?.isNew) {
        // A profile this computer has and Kiro Crew does not know yet: Add host registers
        // it first, with the region shown, as the owner's own request.
        try {
          await registerProfile(chosen.name, region.trim(), i18nT('pages.devFleetPage.register_profile_failed'))
        } catch (err) {
          setRegisterError(errText(err))
          return
        }
        setRegistered((r) => [...r, { name: chosen.name, region: region.trim(), isDefault: false }])
        onProfileRegistered(chosen.name)
      }
      const hostId = await launchHost(
        {
          provider_id: providerId, profile: byName ? machineName.trim() : profile, region: region.trim(), size_key: size, label: label.trim(), ttl_hours: ttl,
          ...(keyCapable || signInMode === 'device_code' ? { sign_in: signInMode } : {}),
        },
        i18nT('pages.devFleetPage.add_host_failed'),
      )
      if (!byName) keepLastProfile(profile)
      if (hostId) {
        setLaunchedId(hostId)
        onLaunched?.(hostId)
        const refused = await awaitPreflight(hostId)
        if (refused && mounted.current) {
          // Nothing was made: the host goes at once, and the reason stays here.
          setPreflightError(reasonSummary(refused) || i18nT('pages.devFleetPage.add_host_failed'))
          await removeHost(hostId, '').catch(() => undefined)
          return
        }
      }
      onAdded(hostId)
      onClose()
    } catch (err) {
      setError(errText(err))
    } finally {
      setSubmitting(false)
    }
  }

  const noteId = `${uid}-note`
  const why = !hosts
    ? null
    : !hosts.available
      ? missingText(hosts.missing, 'hosts')
      : hosts.unavailable?.error ?? (!providers.length ? i18nT('pages.devFleetPage.hosts_need_newer') : null)
  const disabled = !canLaunch || submitting
  // With no profile to offer, one line says why: none anywhere, none listable, or none registered.
  const noProfiles = !byName && profilesRead && !profilesError && !entries.length && (!canRegister || localRead)
    ? i18nT(!canRegister ? 'pages.devFleetPage.no_aws_profiles' : local === null ? 'pages.devFleetPage.profiles_cannot_list' : 'pages.devFleetPage.no_aws_profiles_anywhere')
    : null
  // What the lane bills, as its row lists it (`billing`); the one sentence where the row does not say.
  const billing = chosenProvider?.billing
  const summary = [
    billing
      ? (billing.length ? i18nT('pages.devFleetPage.billed_for', { what: billing.map((b) => b.replace(/_/g, ' ')).join(', ') }) : '')
      : chosenProvider?.bills !== false ? i18nT('pages.devFleetPage.add_host_billed') : '',
    limits ? i18nT('pages.devFleetPage.host_count_of_max', { live: fmtNumber(liveCount), max: fmtNumber(limits.maxLive) }) : '',
    limits?.lifetimeHours ? i18nT('pages.devFleetPage.removed_after_h', { hours: fmtNumber(limits.lifetimeHours) }) : '',
  ].filter(Boolean).join(' \u00b7 ')
  const optionValues = [size, ttlOk ? i18nT('pages.devFleetPage.hours_short', { n: fmtNumber(ttl) }) : '', label.trim()].filter(Boolean).join(' \u00b7 ')
  const kindSwitch = attachLane ? (
    <Segmented legend={i18nT('pages.devFleetPage.host_kind')} name={`${uid}-kind`} value={kind} onChange={setKind}
      options={[{ v: 'new', label: i18nT('pages.devFleetPage.new_machine') }, { v: 'existing', label: i18nT('pages.devFleetPage.existing_machine') }]} />
  ) : null
  if (attachLane && kind === 'existing') {
    // Attached machines have their own limit and count, never mixed with launched ones.
    const attachedNow = (ready?.hosts ?? []).filter((h) => h.attached && !h.removing).length
    const max = limits?.maxAttached ?? 0
    return (
      <AttachHostDialog open={open} onClose={onClose} kindSwitch={kindSwitch}
        limitLine={max ? i18nT('pages.devFleetPage.host_count_of_max', { live: fmtNumber(Math.max(attachedNow, limits?.attached ?? 0)), max: fmtNumber(max) }) : ''}
        atLimit={!!max && Math.max(attachedNow, limits?.attached ?? 0) >= max}
        onAttached={(id, canRunPods) => onAdded(id, { canRunPods })} notice={attachLane.notice} noticeId={attachLane.noticeId} />
    )
  }
  return (
    <Modal open={open} onClose={onClose} title={i18nT('pages.devFleetPage.add_host')} maxWidth={500}
      footer={<>
        <Btn onClick={onClose}>{i18nT('pages.devFleetPage.cancel')}</Btn>
        <Btn primary onClick={() => { void submit() }} disabled={!canSubmit} aria-busy={submitting} aria-describedby={why ? noteId : undefined}>{i18nT('pages.devFleetPage.add_host')}</Btn>
      </>}>
      {canLaunch ? <p className="text-sm text-muted" style={{ margin: '0 0 10px' }} data-testid="fleet-host-limits">{summary}</p> : null}
      <form onSubmit={submit} noValidate>
        {kindSwitch}
        {providers.length > 1 ? (
          <Segmented legend={i18nT('pages.devFleetPage.provider')} name={`${uid}-provider`} value={providerId} onChange={setProviderId}
            options={providers.map((p) => ({ v: p.id, label: p.shortLabel || p.label }))} disabled={disabled} />
        ) : null}
        {canLaunch ? (
          <fieldset className="dfl-fs" disabled={submitting}>
            <legend className="dfl-sr">{chosenProvider?.label}</legend>
            {byName ? (
              <Field
                label={i18nT('pages.devFleetPage.machine_name')}
                tip={need.maxChars === 0 ? null : <span data-testid="fleet-host-name-rule"><InfoTip label={i18nT('pages.devFleetPage.machine_name')} text={i18nT('pages.devFleetPage.machine_name_rule', { prefix: need.prefix, max: need.maxChars === null ? '—' : fmtNumber(need.maxChars) })} /></span>}
              >
                <span className="dfl-prow">
                  <span className="dfl-prefixed" data-testid="fleet-host-machine-name">
                    {need.prefix ? <span className="dfl-prefix" aria-hidden>{need.prefix}</span> : null}
                    <input className="dfl-inp" value={machineName} onChange={(e) => { setMachineName(e.target.value); setNameEdited(true) }}
                      maxLength={need.maxChars ?? undefined} disabled={need.maxChars === 0} autoComplete="off" spellCheck={false} required
                      aria-invalid={!!machineName.trim() && !nameOk}
                      aria-label={need.prefix ? i18nT('pages.devFleetPage.machine_name_after', { prefix: need.prefix }) : undefined} />
                  </span>
                </span>
              </Field>
            ) : (
              <div>
                <span className="dfl-fld" id={`${uid}-profile`}>{i18nT('pages.devFleetPage.aws_profile')}</span>
                <span className="dfl-prow">
                  <select className="dfl-inp" value={chosen ? profile : ''} onChange={(e) => { setProfile(e.target.value); setRegisterError(null); setPreflightError(null) }} required
                    aria-labelledby={`${uid}-profile`} disabled={!entries.length}>
                    {!chosen ? <option value="" disabled>{'\u2026'}</option> : null}
                    {entries.map((p) => (
                      <option key={p.name} value={p.name}>{p.isNew ? `${p.name} (${i18nT('pages.devFleetPage.profile_new')})` : p.name}</option>
                    ))}
                  </select>
                  {chosen?.isNew ? <span className="dfl-tag" data-tone="ok" data-testid="fleet-profile-new">{i18nT('pages.devFleetPage.profile_new')}</span> : null}
                  <input className="dfl-inp dfl-inp-sm" value={region} onChange={(e) => { setRegion(e.target.value); setRegionEdited(true) }}
                    placeholder={i18nT('pages.devFleetPage.region_placeholder')} aria-label={i18nT('pages.devFleetPage.region')}
                    title={i18nT('pages.devFleetPage.region')} autoComplete="off" spellCheck={false} />
                </span>
              </div>
            )}
            {byName && need.maxChars === 0 ? (
              <p className="dfl-statusline" data-testid="fleet-host-name-rule">
                <span className="dfl-tag" data-tone="danger">{i18nT('pages.devFleetPage.machine_name_none_fits')}</span>
              </p>
            ) : null}
            {preflightError ? (
              <p className="dfl-note" role="alert" data-testid="add-host-preflight">{preflightError}</p>
            ) : null}
            {!byName && registerError ? (
              <div className="dfl-note" role="alert" data-testid="register-profile-error">
                <ReasonText text={registerError} testId="register-profile-error-reason" />
              </div>
            ) : null}
            {!byName && profilesError ? <div style={{ marginTop: 10 }}><ErrorNotice title={i18nT('pages.devFleetPage.profiles_unavailable')} message={profilesError} variant="inline" /></div> : null}
            {noProfiles ? <p className="dfl-note" role="note" data-testid="fleet-no-profiles">{noProfiles}</p> : null}
            <fieldset className="dfl-fs" style={{ marginTop: 12 }} data-testid="fleet-host-sign-in">
              <legend className="dfl-fld">{i18nT('pages.devFleetPage.host_sign_in_legend')}</legend>
              {offerKey ? (
                <label className="dfl-opt" data-testid="fleet-host-sign-in-key">
                  <input type="radio" name={`${uid}-signin`} value="api_key" checked={signInMode === 'api_key'} onChange={() => setSignInChoice('api_key')} aria-label={i18nT('pages.devFleetPage.host_sign_in_with_key')} />
                  <span>{i18nT('pages.devFleetPage.host_sign_in_with_key')}</span>
                  {limits?.hasSavedPodKey != null ? (
                    <span className="dfl-tag" data-tone={limits.hasSavedPodKey ? 'ok' : undefined} data-testid="fleet-host-pod-key">
                      {i18nT(limits.hasSavedPodKey ? 'pages.devFleetPage.host_pods_signed_in_too' : 'pages.devFleetPage.host_pods_not_signed_in')}
                    </span>
                  ) : null}
                </label>
              ) : null}
              <label className="dfl-opt" data-testid="fleet-host-sign-in-code">
                <input type="radio" name={`${uid}-signin`} value="device_code" checked={signInMode === 'device_code'} onChange={() => setSignInChoice('device_code')} aria-label={i18nT('pages.devFleetPage.host_sign_in_with_code')} />
                <span>{i18nT('pages.devFleetPage.host_sign_in_with_code')}</span>
              </label>
              <label className="dfl-opt" data-testid="fleet-host-sign-in-skip">
                <input type="radio" name={`${uid}-signin`} value="skip" checked={signInMode === 'skip'} onChange={() => setSignInChoice('skip')} aria-label={i18nT('pages.devFleetPage.host_sign_in_skip')} />
                <span>{i18nT('pages.devFleetPage.host_sign_in_skip')}</span>
              </label>
            </fieldset>
            <details className="dfl-options" data-testid="fleet-host-options">
              <summary>
                <span>{i18nT('pages.devFleetPage.host_options')}</span>
                <span className="dfl-options-sum" data-testid="fleet-host-options-values">{optionValues}</span>
              </summary>
              {laneSizes.length ? (
                <Segmented legend={i18nT('pages.devFleetPage.size')} name={`${uid}-size`} value={size} onChange={setSize}
                  options={laneSizes.map((v) => ({ v, label: sizeLabel(v, chosenProvider?.shapes?.[v]), title: chosenProvider?.shapes?.[v]?.machine }))} />
              ) : null}
              <div className="dfl-grid2">
                <Field label={i18nT('pages.devFleetPage.host_label')}>
                  <input className="dfl-inp" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} autoComplete="off" spellCheck={false} />
                </Field>
                <Field label={i18nT('pages.devFleetPage.lifetime_hours')}>
                  <input className="dfl-inp" type="number" min={1} max={maxHours || undefined} step={1} value={hours} onChange={(e) => setHours(e.target.value)} aria-invalid={!ttlOk} />
                </Field>
              </div>
            </details>
          </fieldset>
        ) : null}
      </form>
      {atLimit && canLaunch ? <p className="dfl-note" role="note" data-testid="fleet-host-limit-reached">{i18nT('pages.devFleetPage.host_limit_reached')}</p> : null}
      {why && !hostsError ? <Unavailable id={noteId} text={why} /> : null}
      {hostsError ? <div style={{ marginTop: 12 }}><ErrorNotice title={i18nT('pages.devFleetPage.hosts_unavailable')} message={hostsError} variant="inline" /></div> : null}
      {error ? <div style={{ marginTop: 12 }}><ErrorNotice message={error} variant="inline" testId="add-host-error" /></div> : null}
    </Modal>
  )
}

const REASON_TEXT: Partial<Record<ModeReason, () => string>> = {
  locked: () => i18nT('pages.devFleetPage.sign_in_reason_locked'),
  host_not_signed_in: () => i18nT('pages.devFleetPage.sign_in_reason_not_signed_in'),
  no_lend_grant: () => i18nT('pages.devFleetPage.sign_in_reason_no_lend'),
  not_allowed: () => i18nT('pages.devFleetPage.sign_in_reason_not_allowed'),
  unknown: () => i18nT('pages.devFleetPage.sign_in_reason_unknown'),
}
/** A choice that saving cannot fix: Save stays off while it is chosen. */
const BLOCKING: ModeReason[] = ['locked', 'host_not_signed_in', 'no_lend_grant', 'needs_newer', 'unknown']

/** One true line on whether a choice will sign a pod in, and the one thing to do when not. */
function ModeStatusLine({ signIn, mode, id, onRecheck }: {
  signIn: SignInState | undefined; mode: SignInMode; id: string; onRecheck?: () => void
}) {
  const s = signInModeStatus(signIn, mode)
  let text: string
  let action: ReactNode = null
  if (mode === 'api_key') text = i18nT(s.usable ? 'pages.devFleetPage.sign_in_key_works' : 'pages.devFleetPage.sign_in_key_missing')
  else if (mode === 'host') text = i18nT('pages.devFleetPage.sign_in_host_needs')
  else if (s.usable) text = i18nT('pages.devFleetPage.sign_in_host_works')
  else {
    text = (REASON_TEXT[s.reason] ?? REASON_TEXT.unknown!)()
    if (s.reason === 'host_not_signed_in' && onRecheck) {
      action = <button type="button" className="dfl-legacy" onClick={onRecheck} data-testid="fleet-sign-in-recheck">{i18nT('pages.devFleetPage.sign_in_recheck')}</button>
    } else if (s.reason === 'no_lend_grant') {
      action = <a href={appDetailPath()} data-testid="fleet-sign-in-apps">{i18nT('pages.devFleetPage.sign_in_open_apps')}</a>
    }
  }
  return (
    <span className="dfl-opt-sub" id={id} data-testid={`fleet-sign-in-status-${mode}`} data-usable={s.usable === null ? 'unknown' : String(s.usable)}>
      <span className="dfl-tag" data-tone={s.usable === true ? 'ok' : s.usable === false ? 'warn' : undefined}>{text}</span>{action ? <> {action}</> : null}
    </span>
  )
}

/* ─── Pod sign-in ─── */
export function PodSignInDialog({ open, onClose, signIn, signInError, onSaved, onRecheck }: {
  open: boolean
  onClose: () => void
  signIn: SignInState | undefined
  signInError: string | null
  onSaved: (what: 'saved' | 'key_removed') => void
  /** Read the pod sign-in again (after signing this computer in). */
  onRecheck?: () => void
}) {
  const uid = useId()
  const available = !!signIn?.available
  const savedMode: SignInMode | null = signIn?.available ? signIn.mode : null
  const hasKey = !!(signIn?.available && signIn.hasKey)
  // A Kiro Crew that reports `usable` offers `host_login`; the old `host` is then never a choice.
  const reports = offersHostLogin(signIn)
  const choices: SignInMode[] = reports ? ['host_login', 'api_key'] : ['host', 'api_key']
  const first = savedMode && choices.includes(savedMode) ? savedMode : null
  const [mode, setMode] = useState<SignInMode | null>(first)
  const [key, setKey] = useState('')
  const [replacing, setReplacing] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Each opening starts from what is saved, with an empty key field.
  useEffect(() => {
    if (!open) return
    setMode(first)
    setKey('')
    setReplacing(false)
    setError(null)
  }, [open, first])

  const typingKey = mode === 'api_key' && (!hasKey || replacing)
  const changed = mode !== null && (mode !== savedMode || (mode === 'api_key' && !!key.trim()))
  const blocked = mode === 'host_login' && BLOCKING.includes(signInModeStatus(signIn, 'host_login').reason)
  const canSave = available && !submitting && changed && !blocked && !(typingKey && !key.trim())

  async function run(action: () => Promise<void>, what: 'saved' | 'key_removed') {
    setSubmitting(true)
    setError(null)
    try {
      await action()
      setKey('')
      onSaved(what)
      onClose()
    } catch (err) {
      setError(errText(err))
    } finally {
      setSubmitting(false)
    }
  }

  function save(e?: FormEvent) {
    e?.preventDefault()
    if (!canSave || !mode) return
    const typed = mode === 'api_key' ? key.trim() : ''
    // Sent by this page, on the owner's own session, straight to Kiro Crew: the first
    // `host_login` from the owner is what turns it on; Dev Fleet's backend never sends it.
    void run(() => saveSignIn(mode, typed || null, i18nT('pages.devFleetPage.sign_in_failed')), 'saved')
  }

  const label = (m: SignInMode) => i18nT(m === 'api_key' ? 'pages.devFleetPage.sign_in_api_key' : m === 'host_login' ? 'pages.devFleetPage.sign_in_host_login' : 'pages.devFleetPage.sign_in_host')
  const noteId = `${uid}-note`
  const why = signIn && !signIn.available ? missingText(signIn.missing, 'sign_in') : null
  const oldHost = reports && savedMode === 'host'
  const preview = signIn?.available && signIn.facts?.lendPreview === true
  return (
    <Modal open={open} onClose={onClose} title={i18nT('pages.devFleetPage.pod_sign_in')} maxWidth={480}
      footer={<>
        <Btn onClick={onClose}>{i18nT('pages.devFleetPage.cancel')}</Btn>
        <Btn primary onClick={() => save()} disabled={!canSave} aria-busy={submitting} aria-describedby={why ? noteId : undefined}>{i18nT('pages.devFleetPage.save')}</Btn>
      </>}>
      <p className="text-sm text-muted" style={{ margin: '0 0 12px' }}>{i18nT('pages.devFleetPage.sign_in_help')}</p>
      {oldHost ? (
        <p className="dfl-note" role="note" data-testid="fleet-sign-in-not-set-up" style={{ marginTop: 0, marginBottom: 12 }}>
          {i18nT(preview ? 'pages.devFleetPage.sign_in_old_host_on' : 'pages.devFleetPage.sign_in_old_host_off')}
        </p>
      ) : null}
      <form onSubmit={save} noValidate>
        <fieldset className="dfl-fs" disabled={submitting}>
          <legend className="dfl-sr">{i18nT('pages.devFleetPage.pod_sign_in')}</legend>
          {choices.map((m) => (
            <label key={m} className="dfl-opt" data-testid={`fleet-sign-in-mode-${m}`}>
              <input type="radio" name={`${uid}-mode`} value={m} checked={mode === m} onChange={() => setMode(m)} aria-label={label(m)} aria-describedby={`${uid}-st-${m}`} />
              <span>{label(m)}{savedMode === m ? ` \u00b7 ${i18nT('pages.devFleetPage.sign_in_in_effect')}` : ''}
                <ModeStatusLine signIn={signIn} mode={m} id={`${uid}-st-${m}`} onRecheck={onRecheck} /></span>
            </label>
          ))}
        </fieldset>
        {mode === 'api_key' && hasKey && !replacing ? (
          <div className="dfl-keyrow" data-testid="fleet-api-key-saved">
            <span style={{ marginRight: 'auto' }}>{i18nT('pages.devFleetPage.api_key_saved')}</span>
            <Btn type="button" onClick={() => setReplacing(true)} disabled={submitting}>{i18nT('pages.devFleetPage.replace_key')}</Btn>
            <Btn type="button" danger onClick={() => { void run(() => removeSignInKey(i18nT('pages.devFleetPage.sign_in_failed')), 'key_removed') }} disabled={submitting}>{i18nT('pages.devFleetPage.remove_key')}</Btn>
          </div>
        ) : null}
        {typingKey ? (
          <Field label={i18nT('pages.devFleetPage.api_key')}>
            <input className="dfl-inp" type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} disabled={!available || submitting} required />
          </Field>
        ) : null}
      </form>
      {why && !signInError ? <Unavailable id={noteId} text={why} /> : null}
      {signInError ? <div style={{ marginTop: 12 }}><ErrorNotice title={i18nT('pages.devFleetPage.sign_in_unavailable')} message={signInError} variant="inline" /></div> : null}
      {error ? <div style={{ marginTop: 12 }}><ErrorNotice message={error} variant="inline" testId="sign-in-error" /></div> : null}
    </Modal>
  )
}
