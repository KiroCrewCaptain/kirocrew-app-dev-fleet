/**
 * "New pod from a source": one picker for every channel, version, branch and
 * pull request, and the one progress display of the chain that follows (source,
 * worktree, build, pod on the host chosen in the rail). The gateway does each step
 * (`devFleetSources.ts`); this dialog only chooses and shows.
 *
 * Insider and stable list the current and the previous release line; an older
 * version is started by typing it (`stable:0.9.0`). A pull request from another
 * repository is marked, and Start waits for a confirm that names its author. One the
 * list does not hold is read by its number first, so it is confirmed the same way. A
 * source that already has a worktree is offered as "Update and rebuild": the
 * gateway moves it fast-forward only and refuses, with the reason, when it has
 * local changes or its own commits. A Windows pod cannot restart, so updating one
 * that runs stops at a button that says it deletes the pod's data.
 *
 * The strip of moved sources (`MovedSourcesStrip`) names each worktree whose
 * source moved on the remote since, with "Pull and rebuild".
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Badge, Btn, ErrorNotice, InfoTip, Modal, SearchInput } from './host/ui'
import { CircleCheck, CircleDashed, CircleX, GitBranch, GitPullRequest, LoaderCircle, MinusCircle, RefreshCw, Tag } from 'lucide-react'
import { i18nT } from './i18n'
import { useSourceJob } from './useSourceJob'
import { codeSentence } from './devFleetCodes'
import { fmtNumber } from './host/format'
import {
  RESET_NEEDS_YES, STOP_AFTER, fetchMoved, fetchPr, fetchSources, startSource, typedSpelling,
  type MovedSource, type PrRow, type SourceJob, type SourceList, type StartRequest, type StopAfter,
} from './devFleetSources'

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))
/** Versions of a configured channel listed before the reader types one. */
const CHANNEL_ROWS = 10
/** Branches and pull requests listed before the reader narrows them. */
const LIST_ROWS = 60

interface Entry {
  spelling: string
  /** The spelling an existing worktree is recorded under, when it differs. */
  key?: string
  title: string
  sub?: string
  group: string
  icon: ReactNode
  pr?: PrRow
  ownerOnly?: string
  disabled?: boolean
}

export interface SourcePreset { source?: string; stopAfter?: StopAfter; autoStart?: boolean }

const GROUP = {
  channels: () => i18nT('pages.devFleetPage.source_group_channels'),
  insider: () => i18nT('pages.devFleetPage.source_group_insider'),
  stable: () => i18nT('pages.devFleetPage.source_group_stable'),
  lts: () => i18nT('pages.devFleetPage.source_group_lts'),
  configured: () => i18nT('pages.devFleetPage.source_group_configured'),
  prs: () => i18nT('pages.devFleetPage.source_group_prs'),
  branches: () => i18nT('pages.devFleetPage.source_group_branches'),
}

const STEP_LABEL: Record<string, () => string> = {
  resolve: () => i18nT('pages.devFleetPage.source_step_resolve'),
  fetch: () => i18nT('pages.devFleetPage.source_step_fetch'),
  worktree: () => i18nT('pages.devFleetPage.source_step_worktree'),
  build: () => i18nT('pages.devFleetPage.source_step_build'),
  start: () => i18nT('pages.devFleetPage.source_step_start'),
}
const STATE_LABEL: Record<string, () => string> = {
  pending: () => i18nT('pages.devFleetPage.source_state_pending'),
  active: () => i18nT('pages.devFleetPage.source_state_active'),
  done: () => i18nT('pages.devFleetPage.source_state_done'),
  skipped: () => i18nT('pages.devFleetPage.source_state_skipped'),
  failed: () => i18nT('pages.devFleetPage.source_state_failed'),
}

const STOP_LABEL: Record<StopAfter, () => string> = {
  worktree: () => i18nT('pages.devFleetPage.source_stop_worktree'),
  build: () => i18nT('pages.devFleetPage.source_stop_build'),
  start: () => i18nT('pages.devFleetPage.source_stop_start'),
}

const tagIcon = <Tag size={13} className="lucide-inline" aria-hidden />
const branchIcon = <GitBranch size={13} className="lucide-inline" aria-hidden />
const prIcon = <GitPullRequest size={13} className="lucide-inline" aria-hidden />

const prEntry = (p: PrRow): Entry => ({
  spelling: `pr:${p.number}`, key: p.fork ? `pr:${p.number}` : `branch:${p.head}`, title: `#${p.number} ${p.title}`,
  sub: i18nT('pages.devFleetPage.source_pr_by', { author: p.author || '\u2014' }), group: GROUP.prs(), icon: prIcon, pr: p,
})
/** The number in a pull request's spelling, or `''`. */
const prNumber = (spelling: string): string => /^pr:\s*#?([1-9][0-9]{0,8})$/.exec(spelling)?.[1] ?? ''

/** Every row the picker offers, from the gateway's list, in the order it shows them. */
export function sourceEntries(list: SourceList): Entry[] {
  const out: Entry[] = []
  const ch = GROUP.channels()
  out.push({ spelling: 'main', title: 'main', sub: i18nT('pages.devFleetPage.source_main_sub', { commit: list.main.commit.slice(0, 7) }), group: ch, icon: branchIcon })
  out.push(list.nightly.available
    ? { spelling: 'nightly', title: 'nightly', sub: i18nT('pages.devFleetPage.source_nightly_sub', { commit: list.nightly.commit.slice(0, 7), built: list.nightly.built || '\u2014' }), group: ch, icon: tagIcon }
    : { spelling: 'nightly', title: 'nightly', sub: list.nightly.note, group: ch, icon: tagIcon, disabled: true })
  const newest = (kind: string, v: string) => (kind === 'insider' && !v.includes('-') ? `stable:${v}` : `${kind}:${v}`)
  if (list.insiderNewest) out.push({ spelling: 'insider', key: newest('insider', list.insiderNewest), title: 'insider', sub: i18nT('pages.devFleetPage.source_newest', { version: list.insiderNewest }), group: ch, icon: tagIcon })
  if (list.stableNewest) out.push({ spelling: 'stable', key: `stable:${list.stableNewest}`, title: 'stable', sub: i18nT('pages.devFleetPage.source_newest', { version: list.stableNewest }), group: ch, icon: tagIcon })
  if (list.lts.length) out.push({ spelling: 'lts', key: `lts:${list.lts[0].version}`, title: 'lts', sub: i18nT('pages.devFleetPage.source_newest', { version: list.lts[0].version }), group: ch, icon: tagIcon })
  for (const [kind, rows] of [['insider', list.insider], ['stable', list.stable], ['lts', list.lts]] as const) {
    for (const r of rows) out.push({ spelling: `${kind}:${r.version}`, title: `v${r.version}`, sub: r.commit.slice(0, 7), group: GROUP[kind](), icon: tagIcon })
  }
  for (const c of list.channels) {
    const ownerOnly = c.ownerOnly ? i18nT('pages.devFleetPage.source_owner_only_remote', { remote: c.remote }) : undefined
    const sub = c.error || (c.pinned
      ? i18nT('pages.devFleetPage.source_channel_pinned', { label: c.label })
      : c.versions.length ? i18nT('pages.devFleetPage.source_newest', { version: c.versions[0] }) : i18nT('pages.devFleetPage.source_channel_empty'))
    out.push({ spelling: `channel:${c.id}`, title: c.label, sub, group: GROUP.configured(), icon: tagIcon, ownerOnly, disabled: !!c.error || !c.versions.length })
    if (!c.pinned) {
      for (const v of c.versions.slice(1, CHANNEL_ROWS)) out.push({ spelling: `channel:${c.id}:${v}`, title: `${c.label} ${v}`, group: GROUP.configured(), icon: tagIcon, ownerOnly })
    }
  }
  for (const p of list.prs ?? []) out.push(prEntry(p))
  for (const b of list.branches) out.push({ spelling: `branch:${b.name}`, title: b.name, sub: b.commit.slice(0, 7), group: GROUP.branches(), icon: branchIcon })
  return out
}

function matches(e: Entry, q: string): boolean {
  if (!q) return true
  return `${e.spelling} ${e.title} ${e.sub ?? ''}`.toLowerCase().includes(q)
}

function StepIcon({ state }: { state: string }) {
  const p = { size: 14, className: 'lucide-inline', 'aria-hidden': true as const }
  if (state === 'done') return <CircleCheck {...p} style={{ color: 'var(--ok)' }} />
  if (state === 'failed') return <CircleX {...p} style={{ color: 'var(--danger)' }} />
  if (state === 'active') return <LoaderCircle {...p} className="lucide-inline animate-spin" />
  if (state === 'skipped') return <MinusCircle {...p} style={{ color: 'var(--muted)' }} />
  return <CircleDashed {...p} style={{ color: 'var(--muted)' }} />
}

/** The chain's steps as one list, then how it ended. */
export function SourceProgress({ job }: { job: SourceJob }) {
  return (
    <div data-testid="source-progress">
      <p className="text-sm" style={{ margin: '0 0 8px' }}>
        {i18nT('pages.devFleetPage.source_job_head', { source: job.label || job.source, host: job.host === 'local' ? i18nT('pages.devFleetPage.this_computer') : job.host })}
      </p>
      <ol className="dfl-steps" aria-label={i18nT('pages.devFleetPage.source_steps')}>
        {job.steps.map((s) => (
          <li key={s.key} data-state={s.state} data-testid={`source-step-${s.key}`}>
            <StepIcon state={s.state} />
            <span>{STEP_LABEL[s.key] ? STEP_LABEL[s.key]() : s.key}</span>
            <span className="dfl-mut">{STATE_LABEL[s.state] ? STATE_LABEL[s.state]() : s.state}</span>
          </li>
        ))}
      </ol>
      {job.status === 'failed'
        ? <div style={{ marginTop: 10 }}><ErrorNotice message={codeSentence(job.code) || job.error || job.code} variant="inline" testId="source-job-error" /></div>
        : null}
      {job.status === 'done' ? (
        <p className="dfl-note" role="status" data-testid="source-job-done">
          {job.steps[job.steps.length - 1]?.state === 'done'
            ? i18nT('pages.devFleetPage.source_done_up', { name: job.name })
            : i18nT('pages.devFleetPage.source_done_stopped', { name: job.name })}
          {job.detail ? ` ${job.detail}` : ''}
        </p>
      ) : null}
    </div>
  )
}

export function SourcePickerDialog({ open, onClose, host, hostLabel, preset, onEnded }: {
  open: boolean
  onClose: () => void
  /** The host chosen in the rail; null for this computer. */
  host: string | null
  hostLabel: string
  preset?: SourcePreset
  /** The chain ended: the page reads the fleet again. */
  onEnded: (j: SourceJob) => void
}) {
  const uid = useId()
  const [list, setList] = useState<SourceList | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [pick, setPick] = useState<string>(preset?.source ?? '')
  const [stopAfter, setStopAfter] = useState<StopAfter>(preset?.stopAfter ?? 'start')
  const [forkOk, setForkOk] = useState(false)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const [started, setStarted] = useState<SourceJob | null>(null)
  const autoStarted = useRef(false)
  const sent = useRef<StartRequest | null>(null)
  const job = useSourceJob(started, onEnded)

  useEffect(() => {
    if (!open) return
    let live = true
    setListError(null)
    fetchSources().then((l) => { if (live) setList(l) }).catch((e: unknown) => { if (live) setListError(errText(e)) })
    return () => { live = false }
  }, [open])

  const entries = useMemo(() => (list ? sourceEntries(list) : []), [list])
  const ql = q.trim().toLowerCase()
  const shown = entries.filter((e) => matches(e, ql))
  const typed = ql ? typedSpelling(q) : ''
  const typedEntry: Entry | null = typed && !entries.some((e) => e.spelling === typed)
    ? { spelling: typed, title: i18nT('pages.devFleetPage.source_use_typed', { text: typed }), group: '', icon: <RefreshCw size={13} className="lucide-inline" aria-hidden /> }
    : null
  const listed = entries.find((e) => e.spelling === pick)
  // A pull request the list does not hold: `undefined` until read, `null` when gh cannot read it.
  const unlisted = (list || listError) && !listed ? prNumber(pick) : ''
  const [onePr, setOnePr] = useState<PrRow | null | undefined>(undefined)
  useEffect(() => {
    setOnePr(undefined)
    if (!open || !unlisted) return
    let live = true
    fetchPr(unlisted).catch(() => null).then((p) => { if (live) setOnePr(p?.number === Number(unlisted) ? p : null) })
    return () => { live = false }
  }, [open, unlisted])
  const readPr = unlisted && onePr?.number === Number(unlisted) ? onePr : null
  const chosen = listed ?? (readPr ? { ...prEntry(readPr), spelling: pick } : pick ? { spelling: pick, title: pick, group: '', icon: null } as Entry : null)
  /** Nothing says yet whose code it is, so it cannot start. */
  const prUnread = !!prNumber(pick) && !chosen?.pr
  const fork = chosen?.pr?.fork ? chosen.pr : null
  const existing = chosen && list ? list.existing[chosen.key ?? chosen.spelling] : undefined
  const canStart = !!chosen && !chosen.disabled && !starting && !job && !prUnread && (!fork || (forkOk && !!fork.commit))

  async function start() {
    if (!chosen || prUnread || (fork && (!forkOk || !fork.commit))) return
    await send({
      source: chosen.spelling, stop_after: stopAfter,
      ...(host ? { host } : {}), ...(fork ? { confirm_fork: fork.number, confirm_head: fork.commit } : {}),
    })
  }

  async function send(req: StartRequest) {
    sent.current = req
    setStarting(true)
    setStartError(null)
    try {
      const j = await startSource(req, i18nT('pages.devFleetPage.source_start_failed'))
      setStarted(j)
    } catch (e) {
      setStartError(errText(e))
    } finally {
      setStarting(false)
    }
  }

  // "Pull and rebuild" opens the dialog on its source and starts it at once: a pull request
  // once it is read, and a fork's not at all, which waits for its confirm. Another pick
  // while it is read gives that up.
  useEffect(() => {
    if (open && preset?.autoStart && preset.source && !autoStarted.current && (!prUnread || pick !== preset.source)) {
      autoStarted.current = true
      if (!fork && pick === preset.source) void start()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, preset?.autoStart, preset?.source, prUnread, pick])

  // A yes is to one commit: another pick, or a new head, asks again.
  useEffect(() => { setForkOk(false) }, [pick, fork?.commit])

  const groups: [string, Entry[]][] = []
  for (const e of shown) {
    const last = groups[groups.length - 1]
    if (last && last[0] === e.group) last[1].push(e); else groups.push([e.group, [e]])
  }
  const capped = (g: string, rows: Entry[]) => (g === GROUP.branches() || g === GROUP.prs() ? rows.slice(0, LIST_ROWS) : rows)

  const startLabel = existing
    ? i18nT('pages.devFleetPage.source_update_rebuild')
    : stopAfter === 'start' ? i18nT('pages.devFleetPage.source_start') : stopAfter === 'build' ? i18nT('pages.devFleetPage.source_build') : i18nT('pages.devFleetPage.source_make_worktree')

  return (
    <Modal open={open} onClose={onClose} title={i18nT('pages.devFleetPage.new_pod_from_source')} maxWidth={640}
      footer={<>
        <Btn onClick={onClose}>{job ? i18nT('pages.devFleetPage.close') : i18nT('pages.devFleetPage.cancel')}</Btn>
        {job ? null : <Btn primary onClick={() => { void start() }} disabled={!canStart} aria-busy={starting} data-testid="source-start">{startLabel}</Btn>}
        {job?.status === 'failed' && job.code === RESET_NEEDS_YES ? (
          <Btn danger disabled={starting} aria-busy={starting} data-testid="source-reset"
            onClick={() => { if (sent.current) void send({ ...sent.current, confirm_reset: true }) }}>
            {i18nT('pages.devFleetPage.source_reset_go')}
          </Btn>
        ) : null}
      </>}>
      {job ? <>
        <SourceProgress job={job} />
        {startError ? <div style={{ marginTop: 10 }}><ErrorNotice message={startError} variant="inline" testId="source-start-error" /></div> : null}
      </> : (
        <>
          <p className="text-sm text-muted" style={{ margin: '0 0 10px' }} data-testid="source-where">
            {i18nT('pages.devFleetPage.source_help', { host: hostLabel })}
          </p>
          <SearchInput placeholder={i18nT('pages.devFleetPage.source_search')} value={q}
            onChange={(e: { target: EventTarget }) => setQ((e.target as HTMLInputElement).value)}
            aria-label={i18nT('pages.devFleetPage.source_search')} />
          {listError ? <div style={{ marginTop: 10 }}><ErrorNotice title={i18nT('pages.devFleetPage.source_list_failed')} message={listError} variant="inline" testId="source-list-error" /></div> : null}
          {!list && !listError ? <p className="dfl-note" role="status">{'\u2026'}</p> : null}
          <div className="dfl-picker" role="radiogroup" aria-label={i18nT('pages.devFleetPage.source_choose')}>
            {typedEntry ? <PickRow e={typedEntry} uid={uid} pick={pick} setPick={setPick} /> : null}
            {groups.map(([g, rows]) => (
              <div key={g} role="group" aria-label={g}>
                <div className="dfl-pick-h">{g}</div>
                {capped(g, rows).map((e) => <PickRow key={e.spelling} e={e} uid={uid} pick={pick} setPick={setPick} />)}
                {capped(g, rows).length < rows.length
                  ? <p className="dfl-mut" style={{ margin: '4px 10px' }}>{i18nT('pages.devFleetPage.source_more_rows', { n: fmtNumber(rows.length - LIST_ROWS) })}</p>
                  : null}
              </div>
            ))}
            {list && (list.older.stable > 0 || list.older.insider > 0) ? (
              <p className="dfl-mut" style={{ margin: '6px 10px', whiteSpace: 'normal' }} data-testid="source-older">
                {i18nT('pages.devFleetPage.source_older', { stable: fmtNumber(list.older.stable), insider: fmtNumber(list.older.insider) })}
              </p>
            ) : null}
            {list && list.prs === null ? <p className="dfl-mut" style={{ margin: '6px 10px', whiteSpace: 'normal' }}>{i18nT('pages.devFleetPage.source_no_gh')}</p> : null}
          </div>
          {list?.channelProblems.map((p) => <p key={p} className="dfl-note" role="note" data-testid="source-channel-problem">{i18nT('pages.devFleetPage.source_channel_skipped', { reason: p })}</p>)}
          <fieldset className="dfl-fs" style={{ marginTop: 12 }}>
            <legend className="dfl-fld">{i18nT('pages.devFleetPage.source_stop_after')}</legend>
            <div className="dfl-seg">
              {STOP_AFTER.map((s) => (
                <label key={s}>
                  <input type="radio" name={`${uid}-stop`} value={s} checked={stopAfter === s} onChange={() => setStopAfter(s)} />
                  <span>{STOP_LABEL[s]()}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {host && stopAfter !== 'worktree' ? <p className="dfl-note" role="note">{i18nT('pages.devFleetPage.source_remote_builds', { host: hostLabel })}</p> : null}
          {existing ? <p className="dfl-note" role="note" data-testid="source-existing">{i18nT('pages.devFleetPage.source_existing', { name: existing })}</p> : null}
          {chosen?.ownerOnly ? <p className="dfl-note" role="note">{chosen.ownerOnly}</p> : null}
          {fork && fork.commit ? (
            <label className="dfl-opt" style={{ marginTop: 12 }} data-testid="source-fork-confirm">
              <input type="checkbox" checked={forkOk} onChange={(e) => setForkOk(e.target.checked)} />
              <span>{i18nT('pages.devFleetPage.source_fork_confirm', { number: String(fork.number), author: fork.author || '\u2014', commit: fork.commit.slice(0, 12) })}</span>
            </label>
          ) : null}
          {(fork && !fork.commit) || (unlisted && onePr === null) ? (
            <p className="dfl-note" role="note" data-testid="source-fork-no-head">
              {i18nT('pages.devFleetPage.source_fork_no_head', { number: fork ? String(fork.number) : unlisted })}
              {list && list.prs === null ? ` ${i18nT('pages.devFleetPage.source_no_gh')}` : null}
            </p>
          ) : null}
          <p className="dfl-note" role="note" data-testid="source-build-note">
            {i18nT('pages.devFleetPage.source_build_note')}
            <span className="dfl-tip"><InfoTip label={i18nT('pages.devFleetPage.source_build_note')} text={i18nT('pages.devFleetPage.source_build_tip')} /></span>
          </p>
          {startError ? <div style={{ marginTop: 10 }}><ErrorNotice message={startError} variant="inline" testId="source-start-error" /></div> : null}
        </>
      )}
    </Modal>
  )
}

function PickRow({ e, uid, pick, setPick }: { e: Entry; uid: string; pick: string; setPick: (s: string) => void }) {
  return (
    <label className="dfl-pick" data-disabled={e.disabled ? '' : undefined} data-testid={`source-row-${e.spelling}`}>
      <input type="radio" name={`${uid}-src`} value={e.spelling} checked={pick === e.spelling} disabled={e.disabled} onChange={() => setPick(e.spelling)} />
      <span className="dfl-pick-i" aria-hidden>{e.icon}</span>
      <span className="dfl-pick-t">
        <span className="dfl-pick-n">{e.title}</span>
        {e.sub ? <span className="dfl-pick-s">{e.sub}</span> : null}
      </span>
      {e.pr?.fork ? <Badge variant="warn">{i18nT('pages.devFleetPage.source_fork')}</Badge> : null}
    </label>
  )
}

/** The worktrees whose source moved on the remote since they were made, each with Pull and rebuild. */
export function MovedSourcesStrip({ refresh, onPull }: { refresh: number; onPull: (m: MovedSource) => void }) {
  const [moved, setMoved] = useState<MovedSource[]>([])
  useEffect(() => {
    let live = true
    fetchMoved().then((m) => { if (live) setMoved(m) }).catch(() => { if (live) setMoved([]) })
    return () => { live = false }
  }, [refresh])
  if (!moved.length) return null
  return (
    <div className="dfl-notes" data-testid="source-moved">
      {moved.map((m) => (
        <div key={m.name} className="dfl-note-item" data-tone="warn">
          <RefreshCw size={13} className="lucide-inline" aria-hidden />
          <span className="dfl-note-text" style={{ marginRight: 'auto' }}>
            {i18nT('pages.devFleetPage.source_moved', { name: m.name, source: m.source, at: m.at.slice(0, 7), now: m.now.slice(0, 7) })}
          </span>
          <Btn onClick={() => onPull(m)} data-testid={`source-pull-${m.name}`}>{i18nT('pages.devFleetPage.source_pull_rebuild')}</Btn>
        </div>
      ))}
    </div>
  )
}
