/**
 * Dev Fleet beside another app that drives the same pods, worktrees and live target.
 *
 * Those belong to the computer, so an answer that says something else already did what
 * the action asked (`already_running`, `already_stopped`, `already_gone`, a stage
 * another tab changed, a provision running elsewhere) reads as an ordinary info toast,
 * never as a failure this page caused, and the page reads the state fresh after it.
 * Also: core's real names for a remote pod that failed and a host being removed, the
 * one place the page spells its app name, and an info icon beside its text.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { screen, waitFor, fireEvent, within, render } from '@testing-library/react'
import { renderWithProviders } from './helpers'
import { stubNotify } from './stubs/app-sdk'

import DevFleetPage, { __resetDevFleetNoticesForTests } from '../src/DevFleetPage'
import { appBase, appDetailPath, appName, appQueryKey, appStorageKey, bindAppName, gatewayBase } from '../src/appName'
import { parseHosts, parseRemotePod } from '../src/devFleetHosts'
import { remoteFailureReason } from '../src/devFleetReason'
import { DevFleetHostRail } from '../src/DevFleetPageHosts'

type Body = Record<string, unknown> | unknown[] | null
type Handler = (u: string, opts?: RequestInit) => Response | null

const res = (body: Body, status = 200) => new Response(JSON.stringify(body), { status })
const nowSec = () => Math.floor(Date.now() / 1000)
const MAIN_ROW = { name: 'main', is_main: true, running: false, has_dist: true, behind: 0, branch: 'main', is_live: true, path: '/w/main' }
const readyRow = (over: Record<string, unknown> = {}) => ({
  name: 'wt-a', is_main: false, running: false, has_dist: true, behind: 0,
  branch: 'feat/a', path: '/w/wt-a', last_updated_at: nowSec(), ...over,
})
const fleetOf = (...worktrees: Record<string, unknown>[]) => ({ base_branch: 'main', worktrees })

function installFetch(fleet: Body, handler?: Handler) {
  const fleetReads: string[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation((url, opts) => {
    const u = typeof url === 'string' ? url : url instanceof URL ? url.toString() : (url as Request).url
    const custom = handler?.(u, opts as RequestInit | undefined)
    if (custom) return Promise.resolve(custom)
    if (u.includes('/fleet')) { fleetReads.push(u); return Promise.resolve(res(fleet)) }
    if (u.includes('/disk')) return Promise.resolve(res({ total_mb: 1024 }))
    return Promise.resolve(res({}))
  })
  return fleetReads
}
const isPost = (opts?: RequestInit) => String(opts?.method || '').toUpperCase() === 'POST'
const renderPage = () => renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
const waitForRow = async (name: string) => { await waitFor(() => expect(screen.getByText(name)).toBeInTheDocument(), { timeout: 4000 }) }
const errorToasts = () => stubNotify.mock.calls.filter(([, o]) => o?.type === 'error')

beforeEach(() => {
  vi.restoreAllMocks()
  vi.useFakeTimers({ shouldAdvanceTime: true })
  __resetDevFleetNoticesForTests()
  stubNotify.mockReset()
  bindAppName('dev-fleet')
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  bindAppName('dev-fleet')
})

describe('an action something else already did reads as info', () => {
  it('Start pod on a pod started elsewhere: Already running, no restart', async () => {
    installFetch(fleetOf(MAIN_ROW, readyRow()), (u, opts) =>
      u.endsWith('/api/apps/dev-fleet/pod-up') && isPost(opts) ? res({ ok: true, code: 'already_running', name: 'wt-a', checkout: '/w/wt-a' }) : null)
    renderPage()
    await waitForRow('wt-a')
    fireEvent.click(screen.getByRole('button', { name: 'Start pod' }))
    await waitFor(() => expect(stubNotify).toHaveBeenCalledWith('Already running', { type: 'info' }))
    expect(errorToasts()).toEqual([])
  })

  it('Stop pod on a pod stopped elsewhere: Already stopped', async () => {
    installFetch(fleetOf(MAIN_ROW, readyRow({ running: true, health: 200, port: 7781 })), (u, opts) =>
      u.endsWith('/api/apps/dev-fleet/pod-down') && isPost(opts) ? res({ ok: true, error: null, code: 'already_stopped' }) : null)
    renderPage()
    await waitForRow('wt-a')
    fireEvent.click(screen.getByLabelText('More actions'))
    fireEvent.click(within(await screen.findByRole('menu')).getByText('Stop pod'))
    const dialog = await screen.findByRole('dialog').catch(() => null)
    if (dialog) fireEvent.click(within(dialog).getByRole('button', { name: /Stop/ }))
    await waitFor(() => expect(stubNotify).toHaveBeenCalledWith('Already stopped', { type: 'info' }))
    expect(errorToasts()).toEqual([])
  })

  it('Remove on a worktree removed elsewhere: Already removed, and the fleet is read fresh', async () => {
    const reads = installFetch(fleetOf(MAIN_ROW, readyRow()), (u, opts) => {
      if (u.includes('/worktree/remove') && isPost(opts)) return res({ ok: true, code: 'already_gone', error: null })
      if (u.includes('/worktree?name=')) return res({ branch: 'feat/a', own_commits: 0, real_dirty: false })
      return null
    })
    renderPage()
    await waitForRow('wt-a')
    fireEvent.click(screen.getByLabelText('Expand'))
    await waitFor(() => expect(screen.getByText('Remove')).toBeInTheDocument(), { timeout: 4000 })
    fireEvent.click(screen.getByText('Remove'))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(stubNotify).toHaveBeenCalledWith('Already removed', { type: 'info' }))
    await waitFor(() => expect(reads.some((u) => u.includes('fresh=1'))).toBe(true))
    expect(errorToasts()).toEqual([])
  })

  it('a remove another actor\'s pod blocks reads as one sentence, not the page\'s failure words', async () => {
    installFetch(fleetOf(MAIN_ROW, readyRow()), (u, opts) => {
      if (u.includes('/worktree/remove') && isPost(opts)) {
        return res({ ok: false, code: 'pod_elsewhere', error: "refusing: pod 'review-x' runs from this worktree and was not started for it -- stop it first" })
      }
      if (u.includes('/worktree?name=')) return res({ branch: 'feat/a', own_commits: 0, real_dirty: false })
      return null
    })
    renderPage()
    await waitForRow('wt-a')
    fireEvent.click(screen.getByLabelText('Expand'))
    await waitFor(() => expect(screen.getByText('Remove')).toBeInTheDocument(), { timeout: 4000 })
    fireEvent.click(screen.getByText('Remove'))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(errorToasts().map(([m]) => m)).toEqual([
      "refusing: pod 'review-x' runs from this worktree and was not started for it -- stop it first",
    ]))
  })

  it('a stage another tab changed: Changed elsewhere, no error banner, fleet read fresh', async () => {
    const FLEET = {
      gateway_service_active: true,
      worktrees: [{ name: 'main', is_main: true, running: false, has_dist: true, behind: 0, is_live: false, path: '/wt/main' }],
    }
    const reads = installFetch(FLEET, (u, opts) =>
      u.includes('/api/gateway/live-target/cutover') && isPost(opts)
        ? res({ ok: false, code: 'already_live', error: 'main is already live' })
        : null)
    renderPage()
    await waitFor(() => expect(screen.getAllByText('main').length).toBeGreaterThan(0))
    const before = reads.filter((u) => u.includes('fresh=1')).length
    fireEvent.click(screen.getByText('Make live').closest('button') as HTMLButtonElement)
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /Make live/i }))
    await waitFor(() => expect(stubNotify).toHaveBeenCalledWith('Changed elsewhere', { type: 'info' }))
    await waitFor(() => expect(reads.filter((u) => u.includes('fresh=1')).length).toBeGreaterThan(before))
    expect(errorToasts()).toEqual([])
    expect(screen.queryByTestId('devfleet-action-error')).toBeNull()
  })
})

describe('a provision another app or a terminal runs', () => {
  it('reads Building elsewhere, leaves no failed stepper, and reads the fleet fresh', async () => {
    const unbuilt = readyRow({ name: 'wt-new', has_dist: false, path: '/w/new' })
    const reads = installFetch(fleetOf(MAIN_ROW, unbuilt), (u, opts) => {
      if (u.includes('/pod/provision') && isPost(opts)) return res({ ok: true, run_id: 'prov-1' })
      if (u.includes('/run?id=prov-1')) {
        return res({ status: 'done', exit_code: 1, code: 'provision_elsewhere', output: ['pod: another provision of wt-new is already running; wait for it to finish, then run it again'] })
      }
      return null
    })
    renderPage()
    await waitForRow('wt-new')
    fireEvent.click(screen.getByText('Provision'))
    await waitFor(() => expect(stubNotify).toHaveBeenCalledWith('Building elsewhere', { type: 'info' }), { timeout: 6000 })
    expect(screen.queryByTestId('provision-error-wt-new')).toBeNull()
    expect(errorToasts()).toEqual([])
    await waitFor(() => expect(reads.some((u) => u.includes('fresh=1'))).toBe(true))
  })
})

describe('core\'s names for a remote pod and a host', () => {
  it('a job core judged dead reads one short sentence, its error and log tail in Details', () => {
    const s = parseRemotePod({
      phase: 'failed', failed: true, failure_kind: 'job_gone',
      error: 'job_gone: the host job ended during fetching without finishing', log_tail: 'step 3/5\nnpm ERR! exit 1',
    })
    expect(s.failureKind).toBe('job_gone')
    const why = remoteFailureReason(s)
    expect(why.summary).toBe('Host job ended.')
    expect(why.details).toContain('job_gone: the host job ended during fetching')
    expect(why.details).toContain('npm ERR! exit 1')
    expect(remoteFailureReason(parseRemotePod({ phase: 'failed', failure_kind: 'phase_timed_out', error: 'phase_timed_out: x' })).summary).toBe('Step timed out.')
    expect(remoteFailureReason(parseRemotePod({ phase: 'failed', failure_kind: 'job_stopped', error: 'job_stopped: y' })).summary).toBe('Host job stopped.')
  })

  it('there is no stale or dead phase', () => {
    expect(parseRemotePod({ phase: 'stale' }).failed).toBe(false)
    expect(parseRemotePod({ phase: 'dead' }).failed).toBe(false)
    expect(parseRemotePod({ phase: 'failed' }).failed).toBe(true)
  })

  it('a removing host counts the seconds since the removal was asked', async () => {
    const now = Date.now()
    const state = parseHosts({
      hosts: [{ id: 'h4', job_id: 'h4', kind: 'aws_ec2', name: 'old-host', status: 'done', live: true, removing: true, removal_requested_at: (now - 42_000) / 1000, tag: 't', steps: [], pod_names: [] }],
      providers: [], limits: { max_live_per_app: 2, lifetime_hours: 4, sizes: [], live: 1, max_pods_per_host: 3 },
      capabilities: { launch: true, register_profile: false, ssh: false, systems: [], remote_pods: true, api_key_sign_in: false }, unavailable: null,
    })
    const hosts = state.available ? state.hosts.filter((h) => h.kind !== 'local') : []
    expect(hosts[0].removalRequestedAt).toBeGreaterThan(0)
    expect(hosts[0].tag).toBe('t')
    render(
      <DevFleetHostRail localId="local" localPods={null} remotes={hosts} hostsError={null} selected="local"
        onSelect={() => {}} onAddHost={() => {}} onRemoveHost={() => {}} removing={{}}
        signIn={{ available: false, missing: 'old_gateway' }} onSignIn={() => {}} maxPodsPerHost={3} />,
    )
    expect(screen.getByTestId('fleet-host-line-h4')).toHaveTextContent(/^Removing, 4[2-3] s$/)
  })
})

describe('the app name, from the one source', () => {
  it('names every route, query key, storage key and link from the host\'s name', () => {
    bindAppName('my-fleet')
    expect(appName()).toBe('my-fleet')
    expect(appBase()).toBe('/apps/my-fleet/api')
    expect(gatewayBase()).toBe('/api/apps/my-fleet')
    expect(appDetailPath()).toBe('/apps/detail/my-fleet')
    expect(appQueryKey('fleet')).toEqual(['my-fleet', 'fleet'])
    expect(appStorageKey('undo-dismissed')).toBe('kc-my-fleet-undo-dismissed')
  })

  it('ignores a name that is not a valid app name', () => {
    bindAppName('../x')
    expect(appName()).toBe('dev-fleet')
    bindAppName(undefined)
    expect(appName()).toBe('dev-fleet')
  })

  it('reads its own routes under the bound name', async () => {
    bindAppName('my-fleet')
    const urls: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const u = typeof url === 'string' ? url : (url as Request).url
      urls.push(u)
      return Promise.resolve(res(u.includes('/fleet') ? fleetOf(MAIN_ROW) : {}))
    })
    renderPage()
    await waitFor(() => expect(urls.some((u) => u.startsWith('/apps/my-fleet/api/fleet'))).toBe(true))
    expect(urls.filter((u) => u.includes('/apps/dev-fleet/'))).toEqual([])
  })
})
