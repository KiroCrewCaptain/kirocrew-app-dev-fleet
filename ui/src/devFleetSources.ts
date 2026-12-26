/**
 * The client seam for "New pod from a source": the only place that knows its
 * routes and shapes. Every route is the GATEWAY's own (`gateway_source_routes.py`),
 * the owner's alone:
 *
 *   GET  /api/apps/dev-fleet/source-list      -> SourceList
 *   GET  /api/apps/dev-fleet/source-list?pr=  -> { ok, pr: PrRow | null }, one the list does not hold
 *   POST /api/apps/dev-fleet/source-pod       <- { source, host?, stop_after?, confirm_fork?, confirm_head?, confirm_reset? }, -> { ok, job }
 *     (a fork's pull request starts only with its number and the head commit the confirm named)
 *   GET  /api/apps/dev-fleet/source-pod?id=   -> { ok, job }
 *   GET  /api/apps/dev-fleet/source-moved     -> { ok, moved: [{ name, source, at, now }] }
 *
 * A source is spelled as the `pod_source_up` tool spells it: `main`, `nightly`,
 * `insider`, `stable`, `lts`, `<kind>:<version>`, `branch:<name>`, `pr:<n>`,
 * `commit:<oid>` or `channel:<id>[:<version>]`.
 */
import { getGateway, postGateway } from './devFleetApi'

export type StopAfter = 'worktree' | 'build' | 'start'
export const STOP_AFTER: StopAfter[] = ['worktree', 'build', 'start']

export interface VersionRow { version: string; commit: string }
/** `commit` is the pull request's head commit as gh read it, `''` when it could not. */
export interface PrRow { number: number; title: string; author: string; head: string; commit: string; fork: boolean }
export interface ChannelRow {
  id: string; label: string; remote: string; versions: string[]; error: string; ownerOnly: boolean; pinned: boolean
}
export interface SourceList {
  remote: string
  /** Every built-in channel's pod runs from source: what that means, once. */
  note: string
  main: { name: string; commit: string }
  nightly: { available: boolean; label: string; commit: string; built: string; note: string }
  insider: VersionRow[]
  insiderNewest: string
  stable: VersionRow[]
  stableNewest: string
  lts: VersionRow[]
  older: { stable: number; insider: number }
  branches: { name: string; commit: string }[]
  /** `null` when the GitHub CLI cannot list them. */
  prs: PrRow[] | null
  channels: ChannelRow[]
  channelProblems: string[]
  /** The worktree a source already made, by its spelling. */
  existing: Record<string, string>
}

export interface SourceStep { key: string; state: string }
export interface SourceJob {
  id: string; source: string; host: string; stopAfter: string; status: string; steps: SourceStep[]
  name: string; label: string; commit: string; updated: boolean; code: string; error: string; detail: string
  port: number | null
}
export interface MovedSource { name: string; source: string; at: string; now: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
/** A full commit id, or `''`: a fork's confirm names the whole commit it starts. */
const oid = (v: unknown): string => (typeof v === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v) ? v : '')
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const versions = (v: unknown): VersionRow[] =>
  arr(v).flatMap((r) => (isObj(r) && str(r.version) ? [{ version: str(r.version), commit: str(r.commit) }] : []))

const prRows = (v: unknown): PrRow[] => arr(v).flatMap((p) => (isObj(p) && typeof p.number === 'number'
  ? [{ number: p.number, title: str(p.title), author: str(p.author), head: str(p.head), commit: oid(p.commit), fork: p.fork !== false }]
  : []))

export function parseSourceList(b: unknown): SourceList {
  const o = isObj(b) ? b : {}
  const main = isObj(o.main) ? o.main : {}
  const night = isObj(o.nightly) ? o.nightly : {}
  const older = isObj(o.older) ? o.older : {}
  const existing: Record<string, string> = {}
  if (isObj(o.existing)) for (const [k, v] of Object.entries(o.existing)) if (typeof v === 'string') existing[k] = v
  return {
    remote: str(o.remote),
    note: str(o.note),
    main: { name: str(main.name) || 'main', commit: str(main.commit) },
    nightly: { available: night.available === true, label: str(night.label), commit: str(night.commit), built: str(night.built), note: str(night.note) },
    insider: versions(o.insider),
    insiderNewest: str(o.insider_newest),
    stable: versions(o.stable),
    stableNewest: str(o.stable_newest),
    lts: versions(o.lts),
    older: { stable: typeof older.stable === 'number' ? older.stable : 0, insider: typeof older.insider === 'number' ? older.insider : 0 },
    branches: arr(o.branches).flatMap((r) => (isObj(r) && str(r.name) ? [{ name: str(r.name), commit: str(r.commit) }] : [])),
    prs: Array.isArray(o.prs) ? prRows(o.prs) : null,
    channels: arr(o.channels).flatMap((c) => (isObj(c) && str(c.id)
      ? [{
        id: str(c.id), label: str(c.label) || str(c.id), remote: str(c.remote),
        versions: arr(c.versions).filter((v): v is string => typeof v === 'string'),
        error: str(c.error), ownerOnly: c.owner_only === true, pinned: c.pinned === true,
      }]
      : [])),
    channelProblems: arr(o.channel_problems).filter((v): v is string => typeof v === 'string'),
    existing,
  }
}

export function parseJob(b: unknown): SourceJob | null {
  if (!isObj(b) || !str(b.id)) return null
  return {
    id: str(b.id), source: str(b.source), host: str(b.host) || 'local', stopAfter: str(b.stop_after), status: str(b.status),
    steps: arr(b.steps).flatMap((s) => (isObj(s) && str(s.key) ? [{ key: str(s.key), state: str(s.state) }] : [])),
    name: str(b.name), label: str(b.label), commit: str(b.commit), updated: b.updated === true,
    code: str(b.code), error: str(b.error), detail: str(b.detail), port: typeof b.port === 'number' ? b.port : null,
  }
}

export async function fetchSources(): Promise<SourceList> {
  const b = await getGateway<{ ok?: boolean; error?: string }>('/source-list')
  if (!isObj(b) || b.ok !== true) throw new Error(str((b as { error?: unknown })?.error) || 'source list failed')
  return parseSourceList(b)
}

/** One pull request the list does not hold, or null when the GitHub CLI cannot read it. */
export async function fetchPr(number: string): Promise<PrRow | null> {
  const b = await getGateway<{ pr?: unknown }>(`/source-list?pr=${encodeURIComponent(number)}`)
  return prRows([b?.pr])[0] ?? null
}

export interface StartRequest {
  source: string; host?: string; stop_after: StopAfter; confirm_fork?: number; confirm_head?: string
  /** The yes to stopping a running Windows pod, which deletes its data, to update it. */
  confirm_reset?: true
}

/** A job that stopped for that yes. */
export const RESET_NEEDS_YES = 'pod_reset_needs_yes'

/** Start a source chain; the gateway answers at once with the job to poll. */
export async function startSource(req: StartRequest, fallback: string): Promise<SourceJob> {
  const b = await postGateway<{ ok?: boolean; error?: string; job?: unknown }>('/source-pod', req)
  const j = b?.ok ? parseJob(b.job) : null
  if (!j) throw new Error(b?.error || fallback)
  return j
}

export async function fetchSourceJob(id: string): Promise<SourceJob> {
  const b = await getGateway<{ ok?: boolean; error?: string; job?: unknown }>(`/source-pod?id=${encodeURIComponent(id)}`)
  const j = b?.ok ? parseJob(b.job) : null
  if (!j) throw new Error(b?.error || 'source job unreadable')
  return j
}

export async function fetchMoved(): Promise<MovedSource[]> {
  const b = await getGateway<{ ok?: boolean; moved?: unknown }>('/source-moved')
  return arr(b?.moved).flatMap((m) => (isObj(m) && str(m.name) && str(m.source)
    ? [{ name: str(m.name), source: str(m.source), at: str(m.at), now: str(m.now) }]
    : []))
}

/** What a typed text reads as, the way the gateway reads it: a bare number is a PR. */
export function typedSpelling(text: string): string {
  const t = text.trim()
  if (/^#?[1-9][0-9]{0,8}$/.test(t)) return `pr:${t.replace(/^#/, '')}`
  return t
}
