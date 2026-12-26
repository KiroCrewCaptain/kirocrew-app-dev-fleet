/**
 * Failed hosts on the rail and in Add host: a launch Kiro Crew proved made nothing, a
 * removal that keeps failing (Details, and Forget for the owner), and a preflight
 * refusal. Each runs against a gateway body with Kiro Crew's newer keys
 * (`created_nothing`, `error_detail`, `forget_allowed_at`) and one without them.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { screen, waitFor, fireEvent, within } from '@testing-library/react'
import { renderWithProviders } from './helpers'

import DevFleetPage, { __resetDevFleetNoticesForTests } from '../src/DevFleetPage'
import { PREFLIGHT_POLL_MS, parseHosts, preflightRefusal } from '../src/devFleetHosts'

type Body = Record<string, unknown> | unknown[] | null
type Call = { url: string; method: string; body: unknown }
type Handler = (u: string, method: string, body: unknown) => Response | null

const res = (body: Body, status = 200) => new Response(JSON.stringify(body), { status })
const nowSec = () => Math.floor(Date.now() / 1000)
const JOB = 'a1b2c3d4e5f6'
const NEW = '0f0f0f0f0f0f'
const HOSTS_URL = '/api/apps/dev-fleet/hosts'
const REMOVE_URL = '/api/apps/dev-fleet/hosts/remove'
const PROFILES_URL = '/api/apps/dev-fleet/aws-profiles?registered=1'
const FORGET_URL = `/api/cloud/launch/${JOB}/forget`
const PREFLIGHT = 'This AWS profile is not allowed ec2:DescribeVpcs, which a launch needs. Ask the account\'s administrator to allow it. Nothing was created in the cloud, so nothing is billing.'
const DENIED = 'AccessDenied: not authorized to perform cloudformation:DeleteStack on the stack kirocrew-ec2-kc-app-x'

const MAIN = { name: 'main', is_main: true, running: false, has_dist: true, behind: 0, branch: 'main', is_live: true, path: '/w/main' }
const FLEET = { base_branch: 'main', worktrees: [MAIN] }

const host = (over: Record<string, unknown> = {}) => ({
  id: JOB, job_id: JOB, kind: 'aws_ec2', provider_id: 'aws_ec2', name: 'build-1', profile: 'default',
  region: 'us-east-1', size_key: 'light', status: 'done', live: true, error: '', steps: [],
  expires_at: nowSec() + 3600, pod_names: [], pods: 0, sign_in: 'skip', signin_failed: false, carries_pods: true, bills: true, ...over,
})
const nothing = (newer: boolean, over: Record<string, unknown> = {}) => host({
  status: 'failed', live: false, error: PREFLIGHT,
  steps: [{ key: 'preflight', label: 'Preflight', state: 'failed' }, { key: 'provision', label: 'Provisioning', state: 'pending' }],
  ...(newer ? { created_nothing: true } : {}), ...over,
})
const failing = (newer: boolean, over: Record<string, unknown> = {}) => host({
  removing: true, removal_failures: 2, removal_requested_at: nowSec() - 900,
  ...(newer ? { error_detail: DENIED, forget_allowed_at: nowSec() - 300 } : {}), ...over,
})
const hostsBody = (hosts: unknown[], limits: Record<string, unknown> = {}) => ({
  hosts: [{ id: 'local', job_id: '', kind: 'local', name: 'This computer', status: 'online', live: true, steps: [], pod_names: [] }, ...hosts],
  providers: [{ id: 'aws_ec2', kind: 'ec2', label: 'New EC2 machine', profile: { kind: 'aws_profile' }, api_key_sign_in: false }],
  limits: { max_live_per_app: 2, lifetime_hours: 4, sizes: ['light'], live: 0, max_pods_per_host: 3, has_saved_key: false, ...limits },
  capabilities: { launch: true, register_profile: false, ssh: false, systems: ['linux'], remote_pods: true, api_key_sign_in: true },
  unavailable: null,
})

function install(handler?: Handler) {
  const calls: Call[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation((url, opts) => {
    const u = typeof url === 'string' ? url : url instanceof URL ? url.toString() : (url as Request).url
    const method = String((opts as RequestInit | undefined)?.method || 'GET').toUpperCase()
    const raw = (opts as RequestInit | undefined)?.body
    const body = typeof raw === 'string' ? JSON.parse(raw) : undefined
    calls.push({ url: u, method, body })
    const custom = handler?.(u, method, body)
    if (custom) return Promise.resolve(custom)
    if (u.includes('/fleet')) return Promise.resolve(res(FLEET))
    if (u.includes('/disk')) return Promise.resolve(res({ total_mb: 1024 }))
    if (u.endsWith('/api/pods/sign-in')) return Promise.resolve(res({ mode: 'host', has_key: false }))
    if (u.endsWith(PROFILES_URL)) return Promise.resolve(res({ ok: true, registered: [{ name: 'default', region: 'us-east-1', default: true }] }))
    return Promise.resolve(res({}))
  })
  return calls
}

/** A gateway whose host list is *list()*, read fresh on every GET. */
const listing = (list: () => unknown[], extra?: Handler, limits?: Record<string, unknown>): Handler => (u, m, b) => {
  const custom = extra?.(u, m, b)
  if (custom) return custom
  if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody(list(), limits))
  return null
}

const renderPage = () => renderWithProviders(<DevFleetPage />)
const rowEl = (id = JOB) => screen.queryByTestId(`fleet-host-${id}`)

beforeEach(() => {
  vi.restoreAllMocks()
  vi.useFakeTimers({ shouldAdvanceTime: true })
  __resetDevFleetNoticesForTests()
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('a launch that made nothing', () => {
  it('reads "Nothing created", keeps the reason in Details and counts for nothing', async () => {
    install(listing(() => [nothing(true)]))
    renderPage()
    const b = await screen.findByRole('button', { name: /^build-1/ })
    expect(rowEl()).toHaveAttribute('data-phase', 'nothing_created')
    expect(screen.getByTestId(`fleet-host-line-${JOB}`)).toHaveTextContent(/^Nothing created$/)
    expect(b).not.toHaveTextContent('pods')
    expect(screen.getByTestId(`fleet-host-details-${JOB}`)).toHaveTextContent('Nothing was created in the cloud')
    fireEvent.click(screen.getByRole('button', { name: 'Add host' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add host' }))
    expect(dialog.getByTestId('fleet-host-limits')).toHaveTextContent('· 0 of 2 ·')
  })

  it('without the key it is a failed host, as before', async () => {
    install(listing(() => [nothing(false)]))
    renderPage()
    await screen.findByRole('button', { name: /^build-1/ })
    expect(rowEl()).toHaveAttribute('data-phase', 'failed')
    expect(screen.getByTestId(`fleet-host-line-${JOB}`)).toHaveTextContent(/^Failed · This AWS profile/)
  })

  it('Remove drops it at once: no confirm, no Removing', async () => {
    // The list still names it: the rail drops it on the removal, not on the next read.
    const calls = install(listing(() => [nothing(true)], (u, m) => (u.endsWith(REMOVE_URL) && m === 'POST'
      ? res({ ok: true, removed: true, host: { ...nothing(true), removed_at: nowSec() } })
      : null)))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Remove host build-1' }))
    await waitFor(() => expect(rowEl()).toBeNull())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('Removing build-1')).toBeNull()
    expect(calls.filter((c) => c.url.endsWith(REMOVE_URL)).map((c) => c.body)).toEqual([{ job_id: JOB }])
  })

  it('without the key Remove asks first, as before', async () => {
    install(listing(() => [nothing(false)]))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Remove host build-1' }))
    expect(await screen.findByRole('dialog', { name: 'Remove “build-1”?' })).toBeInTheDocument()
  })
})

describe('a removal that keeps failing', () => {
  it('says so in one line, with the whole reason in Details and Forget', async () => {
    install(listing(() => [failing(true)]))
    renderPage()
    await screen.findByRole('button', { name: /^build-1/ })
    expect(screen.getByTestId(`fleet-host-line-${JOB}`)).toHaveTextContent(/^Removal failed · tries: 2$/)
    expect(screen.getByTestId(`fleet-host-details-${JOB}`)).toHaveTextContent(DENIED)
    expect(screen.getByTestId(`fleet-host-forget-${JOB}`)).toHaveTextContent('Forget')
  })

  it('with no reason from Kiro Crew says the count and the next try, and shows no empty Details', async () => {
    install(listing(() => [failing(true, { error: '', error_detail: '', removal_failures: 3, removal_next_try_at: nowSec() + 300 })]))
    renderPage()
    await screen.findByRole('button', { name: /^build-1/ })
    expect(screen.getByTestId(`fleet-host-line-${JOB}`)).toHaveTextContent(/^Removal failed · tries: 3 · next in [45]m$/)
    expect(screen.queryByTestId(`fleet-host-details-${JOB}`)).toBeNull()
    expect(rowEl()?.querySelector('details')).toBeNull()
  })

  it('a next try that has passed is not shown', async () => {
    install(listing(() => [failing(false, { error: '', removal_failures: 1, removal_next_try_at: nowSec() - 5 })]))
    renderPage()
    await screen.findByRole('button', { name: /^build-1/ })
    expect(screen.getByTestId(`fleet-host-line-${JOB}`)).toHaveTextContent(/^Removal failed · tries: 1$/)
    expect(screen.queryByTestId(`fleet-host-details-${JOB}`)).toBeNull()
  })

  it('before its time says from when, and offers no Forget', async () => {
    install(listing(() => [failing(true, { forget_allowed_at: nowSec() + 480 })]))
    renderPage()
    await screen.findByRole('button', { name: /^build-1/ })
    expect(screen.getByTestId(`fleet-host-forget-at-${JOB}`)).toHaveTextContent(/^Forget in [78]m$/)
    expect(screen.queryByTestId(`fleet-host-forget-${JOB}`)).toBeNull()
  })

  it('without the newer keys there is no Forget, and Details holds the error', async () => {
    install(listing(() => [failing(false, { error: 'the stack did not delete' })]))
    renderPage()
    await screen.findByRole('button', { name: /^build-1/ })
    expect(screen.queryByTestId(`fleet-host-forget-row-${JOB}`)).toBeNull()
    expect(screen.getByTestId(`fleet-host-details-${JOB}`)).toHaveTextContent('the stack did not delete')
  })

  it('Forget asks, calls Kiro Crew on the owner\'s session, and lists what may remain', async () => {
    let listed = [failing(true)]
    const mayRemain = { provider_id: 'aws_ec2', profile: 'default', region: 'us-east-1', tag: 'kc-app-x', instance_id: 'i-0abc', stack: 'kirocrew-ec2-kc-app-x', role: '', instance_profile: '' }
    const calls = install(listing(() => listed, (u, m) => {
      if (u.endsWith(FORGET_URL) && m === 'POST') { listed = []; return res({ deleted: JOB, forgotten: true, may_remain: mayRemain }) }
      return null
    }))
    renderPage()
    fireEvent.click(await screen.findByTestId(`fleet-host-forget-${JOB}`))
    const dialog = within(await screen.findByRole('dialog', { name: 'Forget' }))
    expect(dialog.getByText('These may still cost money.')).toBeInTheDocument()
    fireEvent.click(dialog.getByRole('button', { name: 'Forget' }))
    const list = await screen.findByTestId('fleet-host-may-remain')
    expect(list.textContent).toBe('provider_id: aws_ec2\nprofile: default\nregion: us-east-1\ntag: kc-app-x\ninstance_id: i-0abc\nstack: kirocrew-ec2-kc-app-x')
    expect(screen.getByTestId('fleet-host-forgotten')).toHaveTextContent('These may still cost money.')
    expect(rowEl()).toBeNull()
    // One POST on Kiro Crew's own route, no DELETE anywhere, nothing through this app's backend.
    expect(calls.filter((c) => c.url.includes('/api/cloud/launch/')).map((c) => [c.method, c.url])).toEqual([['POST', FORGET_URL]])
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByTestId('fleet-host-forgotten')).toBeNull()
  })

  it('a forget refused as too early shows from when Kiro Crew says', async () => {
    install(listing(() => [failing(true)], (u, m) => (u.endsWith(FORGET_URL) && m === 'POST'
      ? res({ error: 'this launch may have left a machine or a crew', code: 'launch_job_kept', forget_allowed_at: nowSec() + 600 }, 409)
      : null)))
    renderPage()
    fireEvent.click(await screen.findByTestId(`fleet-host-forget-${JOB}`))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Forget' })).getByRole('button', { name: 'Forget' }))
    expect(await screen.findByTestId(`fleet-host-forget-at-${JOB}`)).toHaveTextContent(/^Forget in (9|10)m$/)
    expect(rowEl()).not.toBeNull()
  })
})

describe('a preflight refusal in Add host', () => {
  const open = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Add host' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add host' }))
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Add host' })).toBeEnabled())
    return dialog
  }
  const launching = (after: (reads: number) => unknown[]) => {
    let launched = false
    let reads = 0
    return listing(() => (launched ? after(++reads) : []), (u, m) => {
      if (u.endsWith(HOSTS_URL) && m === 'POST') { launched = true; return res({ ok: true, host: { id: NEW, job_id: NEW } }) }
      if (u.endsWith(REMOVE_URL) && m === 'POST') return res({ ok: true, removed: true, host: { id: NEW } })
      return null
    })
  }

  it('says the missing permission under the profile select, removes the host, and adds nothing', async () => {
    const calls = install(launching(() => [nothing(true, { id: NEW, job_id: NEW, name: 'new-1' })]))
    renderPage()
    const dialog = await open()
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    const why = await dialog.findByTestId('add-host-preflight')
    expect(why.textContent).toBe('This AWS profile is not allowed ec2:DescribeVpcs, which a launch needs.')
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith(REMOVE_URL)).map((c) => c.body)).toEqual([{ job_id: NEW }]))
    expect(screen.getByRole('dialog', { name: 'Add host' })).toBeInTheDocument()
    // The rail read the list since the launch, and the host is still kept off it.
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith(HOSTS_URL) && c.method === 'GET').length).toBeGreaterThanOrEqual(3))
    await vi.advanceTimersByTimeAsync(100)
    expect(rowEl(NEW)).toBeNull()
    expect(screen.queryByText('Launch started (~10 min)')).toBeNull()
  })

  it('a refusal made only of logger records says the host could not be added, not the records', async () => {
    const logs = '2026-12-21 01:10:02,331 WARNING kiro_crew.cloud.preflight: probe\n2026-12-21 01:10:02,332 INFO kiro_crew.cloud: done'
    install(launching(() => [nothing(true, { id: NEW, job_id: NEW, name: 'new-1', error: logs })]))
    renderPage()
    const dialog = await open()
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    expect((await dialog.findByTestId('add-host-preflight')).textContent).toBe('Could not add the host')
  })

  it('a view that counts a host the rail does not have shows no limit sentence', async () => {
    install(listing(() => [], undefined, { live: 1, max_live_per_app: 1 }))
    renderPage()
    const dialog = await open()
    expect(dialog.queryByTestId('fleet-host-limit-reached')).toBeNull()
    expect(dialog.getByTestId('fleet-host-limits')).toHaveTextContent('· 0 of 1 ·')
    expect(dialog.getByRole('button', { name: 'Add host' })).toBeEnabled()
  })

  it('a preflight refusal while Kiro Crew counts the launch shows the refusal alone', async () => {
    let launched = false
    install(listing(() => (launched ? [nothing(true, { id: NEW, job_id: NEW, name: 'new-1', status: 'running', live: true, created_nothing: false, steps: [{ key: 'preflight', label: 'Preflight', state: 'active' }] })] : []),
      (u, m) => {
        if (u.endsWith(HOSTS_URL) && m === 'POST') { launched = true; return res({ ok: true, host: { id: NEW, job_id: NEW } }) }
        if (u.endsWith(REMOVE_URL) && m === 'POST') return res({ ok: true, removed: true, host: { id: NEW } })
        return null
      }, { live: 1, max_live_per_app: 1 }))
    renderPage()
    const dialog = await open()
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    // While its preflight runs, the launch is listed and Kiro Crew counts it: no limit sentence.
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Add host' })).toHaveAttribute('aria-busy', 'true'))
    await vi.advanceTimersByTimeAsync(100)
    expect(dialog.queryByTestId('fleet-host-limit-reached')).toBeNull()
  })

  it("counts from Kiro Crew's counts_against_limit where the view carries it", async () => {
    // A launch in its preflight: listed and live, but Kiro Crew does not count it.
    install(listing(() => [host({ status: 'running', live: true, counts_against_limit: false })], undefined, { live: 1, max_live_per_app: 1 }))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Add host' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add host' }))
    expect(await dialog.findByTestId('fleet-host-limits')).toHaveTextContent('· 0 of 1 ·')
    expect(dialog.queryByTestId('fleet-host-limit-reached')).toBeNull()
  })

  it('a limit the hosts on the rail reach is still said', async () => {
    install(listing(() => [host()], undefined, { live: 1, max_live_per_app: 1 }))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Add host' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add host' }))
    expect(await dialog.findByTestId('fleet-host-limit-reached')).toHaveTextContent('Host limit reached. Remove one first.')
  })

  it('without the key a preflight failure stays on the rail as a failed host', async () => {
    const calls = install(launching(() => [nothing(false, { id: NEW, job_id: NEW, name: 'new-1' })]))
    renderPage()
    const dialog = await open()
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add host' })).toBeNull())
    await waitFor(() => expect(rowEl(NEW)).toHaveAttribute('data-phase', 'failed'))
    expect(calls.some((c) => c.url.endsWith(REMOVE_URL))).toBe(false)
  })

  it('keeps the new host off the rail while its preflight runs, then closes', async () => {
    const step = (state: string) => [host({ id: NEW, job_id: NEW, name: 'new-1', status: 'running', steps: [{ key: 'preflight', label: 'Preflight', state }] })]
    const calls = install(launching((reads) => step(reads < 3 ? 'active' : 'done')))
    renderPage()
    const dialog = await open()
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Add host' })).toHaveAttribute('aria-busy', 'true'))
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith(HOSTS_URL) && c.method === 'GET').length).toBeGreaterThanOrEqual(3))
    await vi.advanceTimersByTimeAsync(100)
    expect(rowEl(NEW)).toBeNull()
    await vi.advanceTimersByTimeAsync(PREFLIGHT_POLL_MS + 100)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add host' })).toBeNull())
    await waitFor(() => expect(rowEl(NEW)).not.toBeNull())
  })

  it('decides from the host alone', () => {
    const one = (h: Record<string, unknown>) => {
      const parsed = parseHosts(hostsBody([h]))
      if (!parsed.available) throw new Error('not parsed')
      return parsed.hosts[1]
    }
    expect(preflightRefusal(one(nothing(true)))).toBe(PREFLIGHT)
    expect(preflightRefusal(one(nothing(false)))).toBe('')
    expect(preflightRefusal(one(host({ status: 'running', steps: [{ key: 'preflight', label: '', state: 'active' }] })))).toBeNull()
    expect(preflightRefusal(one(host({ status: 'pending', steps: [] })))).toBe('')
    expect(preflightRefusal(undefined)).toBe('')
  })
})
