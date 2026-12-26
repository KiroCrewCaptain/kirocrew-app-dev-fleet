/**
 * Pods on a remote host (Kiro Crew's `ctx.hosts.pod*`, App Kit level 105), a new
 * host signed in with this computer's saved Kiro API key, and the polling rule.
 * The gateway routes are faked with the contracts the core branches state.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { screen, waitFor, fireEvent, within } from '@testing-library/react'
import { renderWithProviders } from './helpers'
import { stubLocale } from './stubs/app-sdk'

import { REMOTE_FACT_HOLD_MS, remoteRow } from '../src/devFleetHosts'
import { branchText } from '../src/DevFleetPageList'
import type { Worktree } from '../src/devFleetPageModel'
import DevFleetPage, { __resetDevFleetNoticesForTests } from '../src/DevFleetPage'
import {
  HOSTS_IDLE_POLL_MS, HOSTS_LAUNCH_POLL_MS, hostTakesPods, hostsPollMs, parseHosts, parseRemotePod, remotePodPollMs, suggestName,
} from '../src/devFleetHosts'

type Body = Record<string, unknown> | unknown[] | null
type Call = { url: string; method: string; body: unknown }
type Handler = (u: string, method: string, body: unknown) => Response | null

const res = (body: Body, status = 200) => new Response(JSON.stringify(body), { status })
const nowSec = () => Math.floor(Date.now() / 1000)
const JOB = 'a1b2c3d4e5f6'
const HOSTS_URL = '/api/apps/dev-fleet/hosts'
const HOST_POD_URL = '/api/apps/dev-fleet/host-pod'
const PROFILES_URL = '/api/apps/dev-fleet/aws-profiles?registered=1'

const MAIN = { name: 'main', is_main: true, running: false, has_dist: true, behind: 0, branch: 'main', is_live: true, path: '/w/main' }
const row = (name: string, over: Record<string, unknown> = {}) => ({
  name, is_main: false, running: false, has_dist: true, behind: 0, branch: 'feat/' + name, path: '/w/' + name,
  last_updated_at: nowSec(), ...over,
})
const FLEET = { base_branch: 'main', worktrees: [MAIN, row('feat-a'), row('feat-b'), row('local-pod', { running: true, health: 200, port: 7781 })] }

const host = (over: Record<string, unknown> = {}) => ({
  id: JOB, job_id: JOB, kind: 'aws_ec2', provider_id: 'aws_ec2', name: 'build-1', profile: 'default',
  region: 'us-east-1', size_key: 'light', status: 'done', live: true, error: '', steps: [],
  expires_at: nowSec() + 3600, pod_names: ['feat-a'], pods: 1, sign_in: 'api_key', signin_failed: false, carries_pods: true, bills: true, ...over,
})
const hostsBody = (hosts: unknown[], caps: Record<string, unknown> = {}, limits: Record<string, unknown> = {}, providers?: unknown[]) => ({
  hosts: [{ id: 'local', job_id: '', kind: 'local', name: 'This computer', status: 'online', live: true, steps: [], pod_names: [] }, ...hosts],
  providers: providers ?? [{ id: 'aws_ec2', kind: 'ec2', label: 'New EC2 machine', profile: { kind: 'aws_profile' }, api_key_sign_in: true }],
  limits: { max_live_per_app: 2, lifetime_hours: 4, sizes: ['light'], live: hosts.length, max_pods_per_host: 3, has_saved_key: true, ...limits },
  capabilities: { launch: true, register_profile: true, ssh: false, systems: ['linux'], remote_pods: true, api_key_sign_in: true, ...caps },
  unavailable: null,
})
const podState = (phase: string, over: Record<string, unknown> = {}) => ({
  ok: true, host: JOB, name: 'feat-a', status: phase === 'up' ? 'up' : 'down', health: phase === 'up' ? 200 : 0,
  phase, commit: '0123456789abcdef', error: '', in_flight: !['up', 'failed'].includes(phase), ...over,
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

const renderPage = () => renderWithProviders(<DevFleetPage />)
const section = (title: RegExp | string) => {
  const heading = screen.getByRole('heading', { name: title })
  return within(heading.closest('section') as HTMLElement)
}
const rowOf = (name: string) => screen.getByTestId(`fleet-row-${name}`)
const setVisibility = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.useFakeTimers({ shouldAdvanceTime: true })
  __resetDevFleetNoticesForTests()
  setVisibility('visible')
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  setVisibility('visible')
})

describe('the polling rule', () => {
  const parsed = (hosts: unknown[]) => parseHosts(hostsBody(hosts))

  it('reads the host list every 5 s only while a launch or a remote provision is in flight', () => {
    expect(hostsPollMs(parsed([host()]), false, true)).toBe(HOSTS_IDLE_POLL_MS)
    expect(hostsPollMs(parsed([host({ status: 'running' })]), false, true)).toBe(HOSTS_LAUNCH_POLL_MS)
    expect(hostsPollMs(parsed([host()]), true, true)).toBe(HOSTS_LAUNCH_POLL_MS)
  })

  it('never reads from a hidden tab, or from a gateway without the routes', () => {
    expect(hostsPollMs(parsed([host({ status: 'running' })]), true, false)).toBe(false)
    expect(hostsPollMs({ available: false, missing: 'old_gateway' }, true, true)).toBe(false)
    expect(remotePodPollMs(parseRemotePod(podState('fetching')), false)).toBe(false)
  })

  it('reads a remote pod every 5 s on its way up and every 60 s after', () => {
    expect(remotePodPollMs(parseRemotePod(podState('provisioning')), true)).toBe(HOSTS_LAUNCH_POLL_MS)
    expect(remotePodPollMs(parseRemotePod(podState('up')), true)).toBe(HOSTS_IDLE_POLL_MS)
    expect(remotePodPollMs(parseRemotePod(podState('failed')), true)).toBe(HOSTS_IDLE_POLL_MS)
  })

  it('stops the page reading hosts while the tab is hidden, and reads again when it shows', async () => {
    const calls = install((u, m) => (u.endsWith(HOSTS_URL) && m === 'GET' ? res(hostsBody([host({ status: 'running', pod_names: [] })])) : null))
    renderPage()
    await screen.findByRole('button', { name: /^build-1/ })
    const reads = () => calls.filter((c) => c.url.endsWith(HOSTS_URL)).length
    await vi.advanceTimersByTimeAsync(HOSTS_LAUNCH_POLL_MS + 100)
    await waitFor(() => expect(reads()).toBeGreaterThanOrEqual(2))
    setVisibility('hidden')
    await vi.advanceTimersByTimeAsync(100)
    const hiddenAt = reads()
    await vi.advanceTimersByTimeAsync(HOSTS_IDLE_POLL_MS * 2)
    expect(reads()).toBe(hiddenAt)
    setVisibility('visible')
    await vi.advanceTimersByTimeAsync(HOSTS_LAUNCH_POLL_MS + 100)
    await waitFor(() => expect(reads()).toBeGreaterThan(hiddenAt))
    // The 5 s interval runs again, not only the one read on showing.
    const shownAt = reads()
    await vi.advanceTimersByTimeAsync(HOSTS_LAUNCH_POLL_MS * 2 + 200)
    await waitFor(() => expect(reads()).toBeGreaterThanOrEqual(shownAt + 2))
  })
})

describe('pods on a remote host', () => {
  const withRemote = (phase: string, extra?: Handler, hostOver: Record<string, unknown> = {}): Handler => (u, m, b) => {
    const custom = extra?.(u, m, b)
    if (custom) return custom
    if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host(hostOver)]))
    if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') return res(podState(phase))
    return null
  }

  it("lists the chosen host's pods, and shows a remote build as a provision strip", async () => {
    const calls = install(withRemote('provisioning'))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    const pods = section(/^Pods on build-1/)
    // One state with its timer at rest; the phase is in the row's Details.
    await waitFor(() => expect(pods.getByTestId('fleet-remote-state-feat-a')).toHaveTextContent(/^Provisioning\d+:\d\d$/))
    expect(pods.queryByText('On build-1: provisioning')).toBeNull()
    expect(pods.getByTestId('fleet-remote-shipped-feat-a')).toHaveTextContent('phase: provisioning')
    expect(pods.queryByText('local-pod')).toBeNull()
    expect(section(/^Branches/).getByText('feat-b')).toBeInTheDocument()
    expect(calls.find((c) => c.url.endsWith(HOST_POD_URL))?.body).toEqual({ job_id: JOB, name: 'feat-a', verb: 'status' })
  })

  it('shows a failed remote start with its error', async () => {
    install(withRemote('failed', (u, _m, b) => (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status'
      ? res(podState('failed', { error: 'fetch_failed: github.com could not be reached' })) : null)))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    expect(await screen.findByTestId('provision-error-feat-a')).toHaveTextContent('github.com could not be reached')
  })

  it('opens an up pod through a local forward and says when the link closes', async () => {
    const calls = install(withRemote('up', (u, m) => (u.endsWith('/pod-token') && m === 'POST'
      ? res({ ok: true, url: 'http://127.0.0.1:41234/?token=pod-token-test-placeholder', forward: true, open_hours: 2, expires_at: 0 }) : null)))
    vi.spyOn(window, 'open').mockReturnValue(null)
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    const r = await waitFor(() => rowOf('feat-a'))
    await waitFor(() => expect(r).toHaveAttribute('data-stage', 'running'))
    fireEvent.click(within(r).getByRole('button', { name: 'Open' }))
    await waitFor(() => expect(screen.getByText('feat-a opened on build-1 (2 h link)')).toBeInTheDocument())
    expect(calls.find((c) => c.url.endsWith('/pod-token'))?.body).toEqual({ name: 'feat-a', host: JOB })
    expect(document.body.textContent).not.toContain('pod-token-test-placeholder')
  })

  it('stops a remote pod on its host', async () => {
    const calls = install(withRemote('up', (u, m) => (u.endsWith('/pod-down') && m === 'POST' ? res({ ok: true, outcome: 'stopped' }) : null)))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    const r = rowOf('feat-a')
    await waitFor(() => expect(r).toHaveAttribute('data-stage', 'running'))
    fireEvent.click(within(r).getByRole('button', { name: 'More actions' }))
    fireEvent.click(await screen.findByText('Stop pod'))
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/pod-down'))).toBe(true))
    expect(calls.find((c) => c.url.endsWith('/pod-down'))?.body).toEqual({ name: 'feat-a', host: JOB })
  })

  it('starts a pod on the chosen host and says a dirty tree was not shipped', async () => {
    const calls = install(withRemote('fetching', (u, m) => (u.endsWith('/pod-up') && m === 'POST'
      ? res({ ok: true, host: JOB, name: 'feat-b', commit: '0123456789abcdef', mode: 'bundle', sent_bytes: 10, phase: 'fetching', dirty: true }) : null)))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    fireEvent.click(within(rowOf('feat-b')).getByRole('button', { name: 'Start pod' }))
    await waitFor(() => expect(screen.getByText('Starting feat-b on build-1 (0123456)')).toBeInTheDocument())
    expect(screen.getByText('Uncommitted changes in feat-b not shipped')).toBeInTheDocument()
    expect(calls.find((c) => c.url.endsWith('/pod-up'))?.body).toEqual({ name: 'feat-b', host: JOB })
  })

  it('reads the logs panel from the host', async () => {
    const calls = install(withRemote('up', (u, m, b) => {
      if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'logs') return res({ ok: true, logs: 'remote booted', job_log: 'job fetched' })
      if (u.includes('/worktree?name=feat-a') && m === 'GET') return res({ name: 'feat-a', pod_running: false })
      return null
    }))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    await waitFor(() => expect(rowOf('feat-a')).toHaveAttribute('data-stage', 'running'))
    fireEvent.click(within(rowOf('feat-a')).getByRole('button', { name: 'Expand' }))
    fireEvent.click(await within(rowOf('feat-a')).findByRole('button', { name: /Load pod logs/ }))
    await waitFor(() => expect(within(rowOf('feat-a')).getByText(/remote booted/)).toBeInTheDocument())
    expect(calls.find((c) => c.url.endsWith(HOST_POD_URL) && (c.body as { verb?: string }).verb === 'logs')?.body).toEqual({ job_id: JOB, name: 'feat-a', verb: 'logs', lines: 100 })
  })

  it('reads no remote pod on a gateway below level 105', async () => {
    const calls = install((u, m) => (u.endsWith(HOSTS_URL) && m === 'GET' ? res(hostsBody([host({ pod_names: [] })], { remote_pods: false })) : null))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    expect(section(/^Pods on build-1/).getByText('No pod running.')).toBeInTheDocument()
    expect(calls.some((c) => c.url.endsWith(HOST_POD_URL))).toBe(false)
  })

  it('shows a host whose sign-in hand-over failed as up, not signed in, with the reason', async () => {
    install(withRemote('up', undefined, {
      pod_names: [], signin_failed: true, error: 'The host refused the key: its Kiro Crew is too old.',
      steps: [{ key: 'signin', label: 'Sign in', state: 'failed' }],
    }))
    renderPage()
    const b = await screen.findByRole('button', { name: /^build-1/ })
    // When it goes stays in view ahead of the reason.
    expect(b).toHaveTextContent(/Up, not signed in · removed in (59m|1h) · The host refused the key: its Kiro Crew is too old\./)
    expect(screen.getByTestId(`fleet-host-${JOB}`)).toHaveAttribute('data-phase', 'online_unsigned')
  })

  it('leaves the lapsed code out when the host has a reason', async () => {
    install(withRemote('up', undefined, {
      pod_names: [], sign_in: 'device_code', signed_in: false, signin_skipped: false, signin_lapsed: true,
      error: 'The host refused the sign-in.', steps: [{ key: 'signin', label: 'Sign in', state: 'skipped' }],
    }))
    renderPage()
    const line = await screen.findByTestId(`fleet-host-line-${JOB}`)
    expect(line).toHaveTextContent('The host refused the sign-in.')
    expect(line).not.toHaveTextContent('Code expired')
    // A new code is still offered under the row.
    expect(screen.getByTestId('host-code-new')).toBeInTheDocument()
  })

  it('shows a failed launch with one short sentence of its account error, the whole of it in Details', async () => {
    const account = "An IAM policy named 'kirocrew-ec2-boundary' already exists in this AWS account, but its contents " +
      'differ from what this version of Kiro Crew needs, so it is not used. Delete that policy (or ask your AWS admin to) ' +
      'and retry: Kiro Crew then creates it again, or names the admin step that does. The EC2 stack kc-2e2e15 was never ' +
      'created, so it is not billing.'
    install((u, m) => (u.endsWith(HOSTS_URL) && m === 'GET'
      ? res(hostsBody([host({ status: 'failed', live: false, pod_names: [], pods: 0, error: account,
        steps: [{ key: 'provision', label: 'Provision', state: 'failed' }] })])) : null))
    renderPage()
    const b = await screen.findByRole('button', { name: /^build-1/ })
    expect(screen.getByTestId(`fleet-host-${JOB}`)).toHaveAttribute('data-phase', 'failed')
    // The row says one short sentence; the whole error is in Details under it.
    const line = screen.getByTestId(`fleet-host-line-${JOB}`)
    expect(line).toHaveTextContent("Failed · An IAM policy named 'kirocrew-ec2-boundary' already exists in this AWS account\u2026")
    expect((line.textContent || '').replace(/^Failed · /, '').length).toBeLessThanOrEqual(90)
    expect(line).not.toHaveTextContent('Delete that policy')
    const details = screen.getByTestId(`fleet-host-details-${JOB}`)
    expect(details).not.toHaveAttribute('open')
    expect(details).toHaveTextContent(account)
    expect(b.querySelector('.dfl-hn')).toHaveTextContent('build-1')
  })

  it('keeps a running host on one line', async () => {
    install((u, m) => (u.endsWith(HOSTS_URL) && m === 'GET' ? res(hostsBody([host()])) : null))
    renderPage()
    const b = await screen.findByRole('button', { name: /^build-1/ })
    expect((b.querySelector('.dfl-hsub') as HTMLElement).hasAttribute('data-wrap')).toBe(false)
  })
})

describe('signing a new host in with the saved key', () => {
  const withHosts = (saved: boolean, caps: Record<string, unknown> = {}, laneSignsIn = true): Handler => (u, m) => {
    if (u.endsWith(HOSTS_URL) && m === 'GET') {
      return res(hostsBody([host({ pod_names: [] })], caps, { has_saved_key: saved },
        [{ id: 'aws_ec2', kind: 'ec2', label: 'New EC2 machine', profile: { kind: 'aws_profile' }, api_key_sign_in: laneSignsIn }]))
    }
    if (u.endsWith(HOSTS_URL) && m === 'POST') return res({ ok: true, host: host() })
    return null
  }
  const open = async () => {
    await screen.findByRole('button', { name: /^build-1/ })
    fireEvent.click(screen.getByRole('button', { name: 'Add host' }))
    return within(await screen.findByRole('dialog', { name: 'Add host' }))
  }
  const launched = (calls: Call[]) => calls.find((c) => c.method === 'POST' && c.url.endsWith(HOSTS_URL))?.body as Record<string, unknown> | undefined

  it('offers the saved key, on by default, when a key is saved here', async () => {
    const calls = install(withHosts(true))
    renderPage()
    const dialog = await open()
    const key = await dialog.findByRole('radio', { name: 'Sign in with API key' })
    expect(key).toBeChecked()
    expect(dialog.getByRole('radio', { name: 'Sign in with a code' })).not.toBeChecked()
    expect(dialog.getByRole('radio', { name: 'Leave signed out' })).not.toBeChecked()
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    await waitFor(() => expect(launched(calls)?.sign_in).toBe('api_key'))
  })

  it('leaves it signed out when the owner picks that', async () => {
    const calls = install(withHosts(true))
    renderPage()
    const dialog = await open()
    fireEvent.click(await dialog.findByRole('radio', { name: 'Leave signed out' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    await waitFor(() => expect(launched(calls)?.sign_in).toBe('skip'))
  })

  it('signs it in with a code the owner approves later', async () => {
    const calls = install(withHosts(true))
    renderPage()
    const dialog = await open()
    fireEvent.click(await dialog.findByRole('radio', { name: 'Sign in with a code' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    await waitFor(() => expect(launched(calls)?.sign_in).toBe('device_code'))
  })

  it('does not offer the key with no key saved, or on a lane that cannot take it', async () => {
    for (const [saved, lane] of [[false, true], [true, false]] as const) {
      vi.restoreAllMocks()
      const calls = install(withHosts(saved, {}, lane))
      const view = renderPage()
      const dialog = await open()
      await waitFor(() => expect(calls.some((c) => c.url.endsWith(PROFILES_URL))).toBe(true))
      expect(dialog.queryByRole('radio', { name: 'Sign in with API key' })).toBeNull()
      expect(dialog.getByRole('radio', { name: 'Leave signed out' })).toBeChecked()
      expect(dialog.getByTestId('fleet-host-sign-in-skip')).toHaveTextContent('Leave signed out')
      fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
      await waitFor(() => expect(launched(calls)?.sign_in).toBe('skip'))
      view.unmount()
    }
  })

  it('sends no sign_in to a gateway that does not take it, and never reads /api/kas-bundle', async () => {
    const calls = install(withHosts(true, { api_key_sign_in: false }))
    renderPage()
    const dialog = await open()
    await waitFor(() => expect(calls.some((c) => c.url.endsWith(PROFILES_URL))).toBe(true))
    expect(dialog.queryByRole('radio', { name: 'Sign in with API key' })).toBeNull()
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    await waitFor(() => expect(launched(calls)).toBeDefined())
    expect(launched(calls)).not.toHaveProperty('sign_in')
    expect(calls.some((c) => c.url.includes('/api/kas-bundle'))).toBe(false)
  })
})

describe('a lane that takes a machine name', () => {
  const NAME_LANE = { id: 'crew_lane', kind: 'crew', label: 'Crew lane', api_key_sign_in: false,
    profile: { kind: 'name', prefix: 'app-dev-fleet-', rule: '[a-z0-9-]{1,40}', max_chars: 26 } }
  const withLane = (lane: Record<string, unknown>): Handler => (u, m) => {
    if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host({ pod_names: [] })], {}, {}, [lane]))
    if (u.endsWith(HOSTS_URL) && m === 'POST') return res({ ok: true, host: host() })
    return null
  }
  const open = async () => {
    await screen.findByRole('button', { name: /^build-1/ })
    fireEvent.click(screen.getByRole('button', { name: 'Add host' }))
    return within(await screen.findByRole('dialog', { name: 'Add host' }))
  }

  it('asks for a name after the prefix, held to the room and the rule, and reads no AWS profile', async () => {
    const calls = install(withLane(NAME_LANE))
    renderPage()
    const dialog = await open()
    const box = dialog.getByTestId('fleet-host-machine-name')
    expect(box).toHaveTextContent('app-dev-fleet-')
    const input = within(box).getByRole('textbox')
    expect(input).toHaveAttribute('maxLength', '26')
    expect(dialog.queryByRole('combobox', { name: 'AWS profile' })).toBeNull()
    expect(dialog.getByTestId('fleet-host-name-rule')).toHaveTextContent('After app-dev-fleet-, up to 26 characters')
    const add = dialog.getByRole('button', { name: 'Add host' })
    fireEvent.change(input, { target: { value: 'Bad Name' } })
    expect(add).toBeDisabled()
    fireEvent.change(input, { target: { value: 'build-2' } })
    expect(add).not.toBeDisabled()
    fireEvent.click(add)
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith(HOSTS_URL))?.body).toMatchObject({ provider_id: 'crew_lane', profile: 'build-2' }))
    expect(calls.some((c) => c.url.endsWith(PROFILES_URL))).toBe(false)
  })

  it('offers no launch on a lane where no name fits', async () => {
    install(withLane({ ...NAME_LANE, profile: { ...NAME_LANE.profile, max_chars: 0 } }))
    renderPage()
    const dialog = await open()
    const rule = dialog.getByTestId('fleet-host-name-rule')
    expect(rule).toHaveTextContent('No name fits this lane')
    expect(rule.querySelector('.dfl-tag')).toHaveAttribute('data-tone', 'danger')
    expect(within(dialog.getByTestId('fleet-host-machine-name')).getByRole('textbox')).toBeDisabled()
    expect(dialog.getByRole('button', { name: 'Add host' })).toBeDisabled()
  })
})

describe('a failed launch', () => {
  it('stays listed with its reason and a Remove, counts nothing, and takes no Start pod', async () => {
    install((u, m) => (u.endsWith(HOSTS_URL) && m === 'GET'
      ? res(hostsBody([host({ status: 'failed', live: false, pod_names: [], pods: 0, error: 'The account refused the launch.' })], {}, { live: 0 }))
      : null))
    renderPage()
    const b = await screen.findByRole('button', { name: /^build-1/ })
    expect(b).toHaveTextContent('The account refused the launch.')
    expect(screen.getByRole('button', { name: 'Remove host build-1' })).toBeInTheDocument()
    fireEvent.click(b)
    expect(screen.getByTestId('fleet-host-not-ready')).toHaveTextContent('build-1 failed. Remove it in the rail.')
    expect(within(rowOf('feat-b')).queryByRole('button', { name: 'Start pod' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add host' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add host' }))
    expect(dialog.getByTestId('fleet-host-limits')).toHaveTextContent('· 0 of 2 ·')
  })
})

describe('removal confirmed by the lane, the pod limit, and closing a link', () => {
  const withHost = (over: Record<string, unknown>, extra?: Handler, phase = 'up'): Handler => (u, m, b) => {
    const custom = extra?.(u, m, b)
    if (custom) return custom
    if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host(over)]))
    if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') return res(podState(phase))
    return null
  }

  it('shows a removing host, offers no second Remove, and no Start pod on it', async () => {
    install(withHost({ removing: true, pod_names: [] }))
    renderPage()
    const b = await screen.findByRole('button', { name: /^build-1/ })
    expect(b).toHaveTextContent('Removing')
    expect(screen.getByTestId(`fleet-host-${JOB}`)).toHaveAttribute('data-phase', 'removing')
    expect(screen.queryByRole('button', { name: 'Remove host build-1' })).toBeNull()
    fireEvent.click(b)
    expect(screen.getByTestId('fleet-host-not-ready')).toBeInTheDocument()
    expect(within(rowOf('feat-b')).queryByRole('button', { name: 'Start pod' })).toBeNull()
  })

  it('says a failed removal will be retried, with the count', async () => {
    install(withHost({ removing: true, removal_failures: 2, pod_names: [] }))
    renderPage()
    const b = await screen.findByRole('button', { name: /^build-1/ })
    expect(b).toHaveTextContent('Removal failed · tries: 2')
    expect(screen.getByTestId(`fleet-host-${JOB}`)).toHaveAttribute('data-phase', 'removal_failed')
  })

  it('shows the pods out of the limit and refuses a start past it before the call', async () => {
    const calls = install(withHost({ pod_names: ['feat-a', 'x1', 'x2'], pods: 3 }))
    renderPage()
    const b = await screen.findByRole('button', { name: /^build-1/ })
    expect(b).toHaveTextContent('3 of 3 pods')
    fireEvent.click(b)
    fireEvent.click(within(rowOf('feat-b')).getByRole('button', { name: 'Start pod' }))
    await waitFor(() => expect(screen.getByText(/^Host full \(3 of 3 pods\)$/)).toBeInTheDocument())
    expect(calls.some((c) => c.url.endsWith('/pod-up'))).toBe(false)
  })

  it('offers Close link only while a link is open, and keeps the pod running', async () => {
    const calls = install(withHost({}, (u, m, b) => {
      if (u.endsWith('/pod-token') && m === 'POST') return res({ ok: true, url: 'http://127.0.0.1:41234/?token=pod-token-test-placeholder', forward: true, open_hours: 2, expires_at: nowSec() + 7200 })
      if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'close') return res({ ok: true, closed: true })
      return null
    }))
    vi.spyOn(window, 'open').mockReturnValue(null)
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    await waitFor(() => expect(rowOf('feat-a')).toHaveAttribute('data-stage', 'running'))
    expect(screen.queryByTestId('fleet-remote-link-feat-a')).toBeNull()
    fireEvent.click(within(rowOf('feat-a')).getByRole('button', { name: 'Open' }))
    const link = await screen.findByTestId('fleet-remote-link-feat-a')
    // When it closes is ahead, said as such, never "now".
    expect(link).toHaveTextContent(/Link open, closes in \d+\s?h/)
    fireEvent.click(within(link).getByRole('button', { name: 'Close link' }))
    await waitFor(() => expect(screen.getByText('Link to feat-a closed')).toBeInTheDocument())
    expect(screen.queryByTestId('fleet-remote-link-feat-a')).toBeNull()
    expect(calls.find((c) => (c.body as { verb?: string } | undefined)?.verb === 'close')?.body).toEqual({ job_id: JOB, name: 'feat-a', verb: 'close' })
    expect(calls.some((c) => c.url.endsWith('/pod-down'))).toBe(false)
  })
})

describe('a host that waits for the owner\'s code sign-in', () => {
  const SIGNIN_URL = `/api/cloud/launch/${JOB}/signin`
  const waitingHost = (over: Record<string, unknown> = {}) => host({
    status: 'awaiting_signin', live: false, pod_names: [], sign_in: 'device_code',
    awaiting_owner_signin: true, signin_waiting_since: nowSec(), signin_expires_at: nowSec() + 150, signed_in: false, ...over,
  })
  const handler = (h: unknown, signin: () => Response): Handler => (u, m) => {
    if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([h]))
    if (u.endsWith(SIGNIN_URL) && m === 'POST') return signin()
    if (u.endsWith(`${SIGNIN_URL}/restart`) && m === 'POST') return res({ job: {} }, 202)
    return null
  }

  it('shows the code, its link and the time left on the host\'s row, from Kiro Crew\'s own route', async () => {
    const calls = install(handler(waitingHost(), () => res({ signin: { url: 'https://view.example.com/device', code: 'ABCD-EFGH', ports: [], shown_at: nowSec() } })))
    renderPage()
    const rail = await screen.findByTestId(`fleet-host-${JOB}`)
    expect(rail).toHaveAttribute('data-phase', 'needs_sign_in')
    expect(rail).toHaveTextContent('Waiting for your sign-in')
    const box = within(rail)
    expect(await box.findByTestId('host-code-value')).toHaveTextContent('ABCD-EFGH')
    expect(box.getByTestId('host-code-link')).toHaveAttribute('href', 'https://view.example.com/device')
    expect(box.getByTestId('host-code-left').textContent).toMatch(/^1[45]\d s left$/)
    await vi.advanceTimersByTimeAsync(10_000)
    await waitFor(() => expect(Number(box.getByTestId('host-code-left').textContent?.split(' ')[0])).toBeLessThan(145))
    expect(box.queryByTestId('host-code-new')).toBeNull()
    // The code comes from Kiro Crew's own route on the page's session, never through Dev Fleet's routes.
    expect(calls.filter((c) => c.url.endsWith(SIGNIN_URL) && c.method === 'POST')).toHaveLength(1)
    expect(calls.some((c) => c.url.startsWith('/api/apps/dev-fleet/') && /signin/.test(c.url))).toBe(false)
  })

  it('after the wait reads up, not signed in, and shows a new code on request', async () => {
    const lapsed = host({ status: 'done', live: true, pod_names: [], sign_in: 'device_code', signed_in: false,
      signin_skipped: false, signin_lapsed: true, awaiting_owner_signin: false, steps: [{ key: 'signin', label: 'Sign in', state: 'skipped' }] })
    const calls = install(handler(lapsed, () => res({ error: 'x', code: 'no_signin_pending' }, 409)))
    renderPage()
    const rail = await screen.findByTestId(`fleet-host-${JOB}`)
    expect(rail).toHaveAttribute('data-phase', 'online_unsigned')
    expect(rail).toHaveTextContent('Up, not signed in')
    expect(rail).toHaveTextContent('Code expired')
    fireEvent.click(within(rail).getByTestId('host-code-new'))
    await waitFor(() => expect(calls.some((c) => c.url.endsWith(`${SIGNIN_URL}/restart`) && c.method === 'POST')).toBe(true))
    expect(calls.some((c) => c.url.endsWith(SIGNIN_URL) && c.method === 'POST')).toBe(false)
  })

  it.each([
    ['signin_already_complete', 'Already signed in.'],
    ['no_signin_pending', 'No sign-in pending.'],
  ])('says %s plainly and links to the Remote Crew card', async (code, text) => {
    install(handler(waitingHost(), () => res({ error: 'x', code }, 409)))
    renderPage()
    const rail = within(await screen.findByTestId(`fleet-host-${JOB}`))
    expect(await rail.findByTestId('host-code-refused')).toHaveTextContent(text)
    expect(rail.getByTestId('host-code-settings')).toHaveAttribute('href', '/settings/instances')
  })

  it('reads signed_in, and says when the pod key went along', async () => {
    install(handler(host({ sign_in: 'api_key', signed_in: true, pod_key_sent: true, pod_names: [] }), () => res({})))
    renderPage()
    const rail = await screen.findByTestId(`fleet-host-${JOB}`)
    expect(rail).toHaveAttribute('data-phase', 'online')
    expect(rail).toHaveTextContent('pod key sent')
  })
})

describe('pod sign-in: two choices, each saying whether it works', () => {
  const open = async () => {
    fireEvent.click(await screen.findByTestId('fleet-sign-in-open'))
    return within(await screen.findByRole('dialog', { name: 'Pod sign-in' }))
  }
  const CORE = {
    mode: 'host', has_key: false, host_login_allowed: false, host_signed_in: true, lend_preview: false,
    lend_grant: true, host_login_locked: false, lend_usable: false,
    usable: { host: false, api_key: false, host_login: false },
  }
  const withCore = (state: Record<string, unknown>, post?: (b: unknown) => Response): Handler => (u, m, b) => {
    if (!u.endsWith('/api/pods/sign-in')) return null
    return m === 'POST' && post ? post(b) : res(state)
  }

  it('on a Kiro Crew without these keys offers this computer\'s sign-in as before and the key', async () => {
    install()
    renderPage()
    const dialog = await open()
    expect(dialog.getByTestId('fleet-sign-in-mode-host')).toHaveTextContent('in effect')
    expect(dialog.getByTestId('fleet-sign-in-status-host')).toHaveTextContent('Needs sign-in and the preview')
    expect(dialog.getByTestId('fleet-sign-in-status-host')).toHaveAttribute('data-usable', 'unknown')
    expect(dialog.getByTestId('fleet-sign-in-status-api_key')).toHaveTextContent('No key saved')
    expect(dialog.queryByTestId('fleet-sign-in-mode-host_login')).toBeNull()
  })

  it('never offers the old host mode, and says a saved one is not set up', async () => {
    install(withCore(CORE))
    renderPage()
    const dialog = await open()
    expect(dialog.queryByTestId('fleet-sign-in-mode-host')).toBeNull()
    expect(dialog.getAllByRole('radio').map((r) => r.getAttribute('value'))).toEqual(['host_login', 'api_key'])
    expect(dialog.getAllByRole('radio').every((r) => !(r as HTMLInputElement).checked)).toBe(true)
    expect(dialog.getByTestId('fleet-sign-in-not-set-up')).toHaveTextContent('Not set up: pods start signed out.')
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(screen.getByTestId('fleet-sign-in-open')).toHaveTextContent('Not set up')
  })

  it.each([
    ['not signed in on this computer', { host_signed_in: false }, 'Sign in on this computer', 'fleet-sign-in-recheck', true],
    ['locked by this build', { host_login_locked: true }, 'Locked by this build', null, true],
    ['the lend grant missing', { lend_grant: false }, 'Approve in Apps', 'fleet-sign-in-apps', true],
    ['not turned on yet', {}, 'Save to turn on', null, false],
  ])('this computer\'s sign-in, %s, says the one thing to do', async (_l, over, text, action, blocked) => {
    install(withCore({ ...CORE, ...over }))
    renderPage()
    const dialog = await open()
    const status = dialog.getByTestId('fleet-sign-in-status-host_login')
    expect(status).toHaveTextContent(text)
    expect(status).toHaveAttribute('data-usable', 'false')
    expect(status.querySelector('.dfl-tag')).toHaveAttribute('data-tone', 'warn')
    if (action) expect(within(status).getByTestId(action)).toBeInTheDocument()
    fireEvent.click(dialog.getByRole('radio', { name: "This computer's Kiro Crew sign-in" }))
    expect(dialog.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', blocked)
  })

  it('checks again after the owner signs this computer in', async () => {
    let signedIn = false
    const calls = install((u) => (u.endsWith('/api/pods/sign-in')
      ? res({ ...CORE, host_signed_in: signedIn, usable: { ...CORE.usable } })
      : null))
    renderPage()
    const dialog = await open()
    signedIn = true
    const before = calls.filter((c) => c.url.endsWith('/api/pods/sign-in')).length
    fireEvent.click(dialog.getByTestId('fleet-sign-in-recheck'))
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/api/pods/sign-in')).length).toBeGreaterThan(before))
    await waitFor(() => expect(dialog.getByTestId('fleet-sign-in-status-host_login')).toHaveTextContent('Save to turn on'))
  })

  it('works when usable, and marks the mode in effect', async () => {
    install(withCore({ ...CORE, mode: 'host_login', host_login_allowed: true, has_key: true, usable: { host: false, api_key: true, host_login: true } }))
    renderPage()
    const dialog = await open()
    expect(dialog.getByTestId('fleet-sign-in-mode-host_login')).toHaveTextContent('in effect')
    for (const mode of ['host_login', 'api_key']) {
      const status = dialog.getByTestId(`fleet-sign-in-status-${mode}`)
      expect(status).toHaveTextContent('Works')
      expect(status.querySelector('.dfl-tag')).toHaveAttribute('data-tone', 'ok')
    }
    expect(screen.getByTestId('fleet-sign-in-open')).toHaveTextContent("This computer's Kiro Crew sign-in")
  })

  it('the first turn-on is the owner\'s browser\'s request, straight to Kiro Crew; the app backend never sends it', async () => {
    const calls = install(withCore(CORE, () => res({ ...CORE, ok: true, mode: 'host_login', host_login_allowed: true, usable: { ...CORE.usable, host_login: true } })))
    renderPage()
    const dialog = await open()
    fireEvent.click(dialog.getByRole('radio', { name: "This computer's Kiro Crew sign-in" }))
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/api/pods/sign-in'))?.body).toEqual({ mode: 'host_login' }))
    // Only Kiro Crew's own route carries it: no Dev Fleet route (backend or gateway) does.
    const ours = calls.filter((c) => c.url.includes('/apps/dev-fleet/') && JSON.stringify(c.body ?? '').includes('host_login'))
    expect(ours).toEqual([])
  })

  it('with no key saved, choosing the key asks for it', async () => {
    install(withCore(CORE))
    renderPage()
    const dialog = await open()
    expect(dialog.getByTestId('fleet-sign-in-status-api_key')).toHaveTextContent('No key saved')
    fireEvent.click(dialog.getByRole('radio', { name: 'Kiro API key' }))
    expect(dialog.getByLabelText('API key')).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()
  })
})

describe('Add host says whether pods on the new host are signed in too', () => {
  const openAdd = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Add host' }))
    return within(await screen.findByRole('dialog', { name: 'Add host' }))
  }
  it.each([
    [true, 'Pods on it signed in too'],
    [false, 'Pods on it not signed in'],
  ])('has_saved_pod_key %s', async (value, text) => {
    install((u, m) => (u.endsWith(HOSTS_URL) && m === 'GET' ? res(hostsBody([], {}, { has_saved_pod_key: value })) : null))
    renderPage()
    const dialog = await openAdd()
    expect(await dialog.findByTestId('fleet-host-pod-key')).toHaveTextContent(text)
  })
  it('says nothing on a Kiro Crew that does not say', async () => {
    install((u, m) => (u.endsWith(HOSTS_URL) && m === 'GET' ? res(hostsBody([])) : null))
    renderPage()
    const dialog = await openAdd()
    await dialog.findByTestId('fleet-host-sign-in-key')
    expect(dialog.queryByTestId('fleet-host-pod-key')).toBeNull()
  })
})

describe('Add host on a computer with no AWS profile', () => {
  it('says one true line', async () => {
    install((u, m) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([]))
      if (u.endsWith(PROFILES_URL)) return res({ ok: true, registered: [] })
      if (u.endsWith('/api/apps/dev-fleet/aws-profiles')) return res({ ok: true, registered: [], unregistered: [] })
      return null
    })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Add host' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add host' }))
    await waitFor(() => expect(dialog.getAllByTestId('fleet-no-profiles')).toHaveLength(1))
    expect(dialog.getByTestId('fleet-no-profiles')).toHaveTextContent('No AWS profiles. Run aws configure first.')
    expect(dialog.queryByText('All profiles registered')).toBeNull()
  })
})

describe('round 13: a remote pod while it is read, its sign-in, and a failed host\'s one sentence', () => {
  it('reads "Reading" until the first status lands, never Unhealthy, then the real state', async () => {
    const gate: { open: () => void } = { open: () => {} }
    const held = new Promise<void>((r) => { gate.open = r })
    install((u, m, b) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host()]))
      if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') {
        // The first status read is still on its way.
        return held.then(() => res(podState('up', { sign_in: 'api_key', sign_in_problem: null }))) as unknown as Response
      }
      return null
    })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    const reading = await screen.findByTestId('fleet-remote-reading-feat-a')
    expect(reading).toHaveTextContent('Reading')
    expect(within(rowOf('feat-a')).queryByText('Unhealthy')).toBeNull()
    gate.open()
    await waitFor(() => expect(screen.queryByTestId('fleet-remote-reading-feat-a')).toBeNull())
    expect(within(rowOf('feat-a')).queryByText('Unhealthy')).toBeNull()
    // How the pod on the host is signed in: the same chip a pod on this computer gets.
    expect(screen.getByTestId('fleet-sign-in-mode-feat-a')).toHaveTextContent('API key')
  })

  it('a pod on a host that booted signed out says why, as a pod here does', async () => {
    install((u, m, b) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host()]))
      if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') {
        return res(podState('up', { sign_in: 'host_login', sign_in_problem: 'host_not_signed_in' }))
      }
      return null
    })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    expect(await screen.findByTestId('fleet-sign-in-problem-feat-a')).toHaveTextContent('Signed out: sign in on this computer')
    expect(screen.getByTestId('fleet-sign-in-mode-feat-a')).toHaveTextContent('This computer')
  })

  it('holds a long, multi-clause failure reason to one short sentence on the rail, the rest in Details', async () => {
    const long = 'IAM role creation failed: An error occurred (AccessDenied) when calling the CreateRole operation: '
      + 'the caller is not authorized to perform iam:CreateRole on resource role/kirocrew-ec2 because no identity-based policy allows the iam:CreateRole action, '
      + 'and the permissions boundary of the caller denies it as well\nRollback: the stack was deleted\nRetry after the owner grants the role'
    install((u, m) => (u.endsWith(HOSTS_URL) && m === 'GET'
      ? res(hostsBody([host({ status: 'failed', live: false, pod_names: [], pods: 0, error: long })], {}, { live: 0 }))
      : null))
    renderPage()
    const line = await screen.findByTestId(`fleet-host-line-${JOB}`)
    const shown = line.textContent || ''
    expect(shown.startsWith('Failed · IAM role creation failed')).toBe(true)
    const reason = shown.replace(/^Failed · /, '')
    expect(reason.length).toBeLessThanOrEqual(90)
    expect(reason.endsWith('\u2026')).toBe(true)
    expect(shown).not.toContain('Rollback')
    const details = screen.getByTestId(`fleet-host-details-${JOB}`)
    expect(details).not.toHaveAttribute('open')
    expect(details).toHaveTextContent('Retry after the owner grants the role')
  })
})

describe('Add host is one step from one AWS profile', () => {
  it('with one kind shows no kind control, preselects the one profile, and launches on Add host', async () => {
    const calls = install((u, m) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([]))
      if (u.endsWith(HOSTS_URL) && m === 'POST') return res({ ok: true, host: host() })
      return null
    })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Add host' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add host' }))
    expect(dialog.queryByRole('radio', { name: 'New EC2 machine' })).toBeNull()
    expect(dialog.queryByText('Kind of host')).toBeNull()
    await waitFor(() => expect(dialog.getByLabelText('AWS profile')).toHaveValue('default'))
    expect(dialog.getByLabelText('Region')).toHaveValue('us-east-1')
    // The saved key first, one line each.
    expect(dialog.getByRole('radio', { name: 'Sign in with API key' })).toBeChecked()
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith(HOSTS_URL))).toBe(true))
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith(HOSTS_URL))?.body).toEqual({
      provider_id: 'aws_ec2', profile: 'default', region: 'us-east-1', size_key: 'light', label: '', ttl_hours: 4, sign_in: 'api_key',
    })
  })

  it('preselects the profile launched from last when there are several', async () => {
    localStorage.setItem('kc-dev-fleet-last-profile', 'e2e')
    install((u, m) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([]))
      if (u.endsWith(PROFILES_URL)) return res({ ok: true, registered: [{ name: 'default', region: 'us-east-1', default: true }, { name: 'e2e', region: 'eu-west-1', default: false }] })
      return null
    })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Add host' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add host' }))
    await waitFor(() => expect(dialog.getByLabelText('AWS profile')).toHaveValue('e2e'))
    expect(dialog.getByLabelText('Region')).toHaveValue('eu-west-1')
  })
})

describe('the page\'s own pod action', () => {
  it('shows a started pod until the fleet read agrees', async () => {
    const calls = install((u, m) => (u.endsWith('/api/apps/dev-fleet/pod-up') && m === 'POST' ? res({ ok: true, port: 7790 }) : null))
    renderPage()
    const branches = await waitFor(() => section(/Branches/))
    fireEvent.click(within(branches.getByTestId('fleet-row-feat-b')).getByRole('button', { name: 'Start pod' }))
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/pod-up'))).toBe(true))
    // The fleet still lists it as down; the row shows the start's answer.
    await waitFor(() => expect(section(/Pods on this computer/).getByTestId('fleet-row-feat-b')).toBeInTheDocument())
  })
})

describe('round 8: the host row, the launch result on screen, a remote pod\'s state', () => {
  it('shows a launching host\'s full name, then its state, step and elapsed time, then the pod count', async () => {
    const long = 'he2e2-shots-a-rather-long-host-label'
    install((u, m) => (u.endsWith(HOSTS_URL) && m === 'GET'
      ? res(hostsBody([host({ name: long, status: 'running', live: false, pod_names: [], created_at: nowSec() - 6 * 60,
        steps: [{ key: 'preflight', label: 'Preflight', state: 'done' }, { key: 'provision', label: 'Provisioning', state: 'active' }] })]))
      : null))
    renderPage()
    const row = await screen.findByTestId(`fleet-host-${JOB}`)
    const name = row.querySelector('.dfl-hn') as HTMLElement
    expect(name.textContent).toBe(long)
    expect(screen.getByTestId(`fleet-host-line-${JOB}`)).toHaveTextContent('Starting: Provisioning, 6 min')
    // The count has its own line, so the name and the state get the row's width.
    const subs = [...row.querySelectorAll('.dfl-hsub')].map((s) => s.textContent)
    expect(subs).toEqual(['Starting: Provisioning, 6 min', '0 of 3 pods'])
    expect(row).toHaveAttribute('data-removable')
  })

  it('this computer\'s name is never shortened by its label', async () => {
    install((u) => (u.includes('/fleet') ? res({ ...FLEET, pods_unreadable: 'the pod CLI gave no answer' }) : null))
    renderPage()
    const local = await screen.findByTestId('fleet-host-local')
    expect(local.querySelector('.dfl-hn')?.textContent).toBe('This computer')
    expect(local.querySelector('.dfl-hsub')?.textContent).toBe('pods unknown')
  })

  it('selects a host the page launched once its launch ends, so its result is on screen', async () => {
    let state: 'running' | 'done' = 'running'
    const calls = install((u, m) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') {
        return res(hostsBody(state === 'running'
          ? [host({ status: 'running', live: false, pod_names: [] })]
          : [host({ status: 'done', live: true, pod_names: [] })]))
      }
      if (u.endsWith(HOSTS_URL) && m === 'POST') return res({ ok: true, host: host({ status: 'pending', pod_names: [] }) })
      return null
    })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Add host' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add host' }))
    await waitFor(() => expect(calls.some((c) => c.url.endsWith(PROFILES_URL))).toBe(true))
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith(HOSTS_URL))).toBe(true))
    expect(screen.getByRole('button', { name: /^build-1/ })).toHaveAttribute('aria-pressed', 'false')
    state = 'done'
    await vi.advanceTimersByTimeAsync(HOSTS_LAUNCH_POLL_MS + 100)
    await waitFor(() => expect(screen.getByRole('button', { name: /^build-1/ })).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByRole('heading', { name: /^Pods on build-1/ })).toBeInTheDocument()
  })

  it('a remote pod\'s row shows its phase, the commit it was shipped and that uncommitted changes stayed behind', async () => {
    let started = false
    install((u, m, b) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host({ pod_names: started ? ['feat-b'] : [] })]))
      if (u.endsWith('/pod-up') && m === 'POST') {
        started = true
        return res({ ok: true, host: JOB, name: 'feat-b', commit: '0123456789abcdef', mode: 'bundle', sent_bytes: 10, phase: 'fetching', dirty: true })
      }
      if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') return res(podState('fetching', { name: 'feat-b', commit: '' }))
      return null
    })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    fireEvent.click(within(rowOf('feat-b')).getByRole('button', { name: 'Start pod' }))
    const shipped = await screen.findByTestId('fleet-remote-shipped-feat-b', {}, { timeout: 8000 })
    await waitFor(() => expect(screen.getByTestId('fleet-remote-shipped-feat-b')).toHaveTextContent('phase: fetching'), { timeout: 8000 })
    expect(shipped).toHaveTextContent('shipped 0123456')
    expect(shipped).toHaveTextContent('uncommitted not shipped')
  })

  it.each([
    ['a phase that has not moved', { stuck: true, stuck_reason: 'phase_unchanged', phase_secs: 31 * 60, in_flight: false }, 'fetching for 31 min, no change.'],
    ['the host job not running', { stuck: true, stuck_reason: 'job_not_running', phase_secs: 5 * 60, in_flight: false }, 'fetching for 5 min; host job stopped.'],
  ])('says a remote pod may be stuck: %s', async (_l, over, text) => {
    install((u, m, b) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host()]))
      if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') return res(podState('fetching', over))
      return null
    })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    const notice = await screen.findByTestId('provision-error-feat-a')
    expect(screen.getByTestId('fleet-remote-state-feat-a')).toHaveTextContent('Pod may be stuck')
    expect(notice).toHaveTextContent(text)
    expect(notice).not.toHaveTextContent('On build-1: fetching')
  })

  it('reads a job Kiro Crew judged dead as failed: one sentence, its error and log in Details', async () => {
    install((u, m, b) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host()]))
      if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') {
        return res(podState('failed', {
          in_flight: false, failed: true, failure_kind: 'job_gone',
          error: '2026-12-21 08:00:00,123 WARNING kiro_crew.cloud: retry\njob_gone: the host job ended during fetching',
          log_tail: 'step 3/5\nnpm ERR! exit 1',
        }))
      }
      return null
    })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    const notice = await screen.findByTestId('provision-error-feat-a')
    // One sentence; the state reads Failed; the rest in the row's one closed Details.
    expect(notice).toHaveTextContent('Host job ended.')
    expect(notice).not.toHaveTextContent('WARNING')
    expect(screen.getByTestId('fleet-remote-state-feat-a')).toHaveTextContent('Failed')
    const details = screen.getByTestId('provision-error-details-feat-a')
    expect(details.closest('details')).not.toHaveAttribute('open')
    expect(details).toHaveTextContent('job_gone: the host job ended during fetching')
    expect(details).toHaveTextContent('npm ERR! exit 1')
  })
})


describe('core\'s attach keys: a pod gone under a status read, the pods\' key, the preflight', () => {
  const NOTE = 'No Kiro API key was carried to this machine, so the pod starts signed out. It never uses this machine\'s own Kiro Crew sign-in.'

  it.each([
    ['host_restarted', 'The host restarted since the pod went up, so the pod is not running. Start it again.'],
    ['pod_stopped', 'The pod stopped running on the host. Start it again.'],
  ])('reads %s as Failed, in its own sentence, and offers Start pod', async (code, sentence) => {
    install((u, m, b) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host()]))
      if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') {
        // The backend's answer: its sentence for the code (``remote_pods._worded``), and ``gone``.
        return res(podState('failed', { in_flight: false, failed: true, failure_kind: '', gone: code, error: sentence }))
      }
      return null
    })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    const notice = await screen.findByTestId('provision-error-feat-a')
    expect(notice).toHaveTextContent(sentence.split('. ')[0])
    expect(screen.getByTestId('fleet-remote-state-feat-a')).toHaveTextContent('Failed')
    expect(within(rowOf('feat-a')).getByRole('button', { name: /Start pod/ })).not.toBeDisabled()
  })

  it('a pod whose key was not carried reads Signed out, with Kiro Crew\'s sentence as the title', async () => {
    install((u, m, b) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host()]))
      if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') {
        return res(podState('up', {
          sign_in: 'host',
          send: { mode: 'bundle', pack: 'thin', sent_bytes: 9, seconds: 1, timings: {}, pack_note: '', outcome: 'starting',
            key_delivered: false, sign_in_code: 'pod_key_not_carried', sign_in_note: NOTE },
        }))
      }
      return null
    })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    const chip = await screen.findByTestId('fleet-sign-in-mode-feat-a')
    expect(chip).toHaveTextContent('Signed out')
    expect(chip).toHaveAttribute('title', NOTE)
  })

  it('a key on its way is not signed out; the status\'s arrival and its failure win over the start', () => {
    const w = { name: 'feat-a' } as unknown as Worktree
    const send = { mode: 'bundle', pack: '', bytes: 0, seconds: 0, timings: {}, note: '', outcome: 'starting', keyDelivered: false, signInCode: 'pod_key_pending', signInNote: 'goes sealed' }
    const waiting = remoteRow(w, { ...parseRemotePod(podState('key_wait', { sign_in: 'api_key' })), send }, 'build-1') as Worktree
    expect(waiting.pod_sign_in).toBe('api_key')
    expect(waiting.running).toBe(true)
    const arrived = remoteRow(w, { ...parseRemotePod(podState('up', { sign_in: 'api_key', key_delivered: true, sign_in_code: '', sign_in_note: 'signs in with it' })), send }, 'build-1') as Worktree
    expect(arrived.pod_sign_in_note).toBe('signs in with it')
    expect(arrived.pod_sign_in).toBe('api_key')
    const lost = remoteRow(w, { ...parseRemotePod(podState('up', { key_delivered: false, sign_in_code: 'pod_key_not_carried', sign_in_note: 'signed out', key_error: 'key_wait_timed_out' })), send }, 'build-1') as Worktree
    expect(lost.pod_sign_in).toBe('none')
    expect(lost.pod_sign_in_note).toBe('signed out')
  })

  it('a carried key leaves the pod\'s own sign-in, and the sentence stays the title', () => {
    const w = { name: 'feat-a' } as unknown as Worktree
    const send = { mode: 'bundle', pack: '', bytes: 0, seconds: 0, timings: {}, note: '', outcome: 'starting', keyDelivered: true, signInNote: 'carried' }
    const row = remoteRow(w, { ...parseRemotePod(podState('up', { sign_in: 'api_key' })), send }, 'build-1') as Worktree
    expect(row.pod_sign_in).toBe('api_key')
    expect(row.pod_sign_in_note).toBe('carried')
    const old = remoteRow(w, parseRemotePod(podState('up', { sign_in: 'api_key' })), 'build-1') as Worktree
    expect(old.pod_sign_in).toBe('api_key')
    expect(old.pod_sign_in_note).toBeUndefined()
  })
})


describe('a second lane, read from its own row', () => {
  const OTHER = { id: 'other_lane', kind: 'other', label: 'Other lane', api_key_sign_in: false, carries_pods: false, bills: false,
    profile: { kind: 'name', prefix: 'df-', rule: '[a-z0-9-]{1,30}', max_chars: 12 } }
  const BUILTIN = { id: 'aws_ec2', kind: 'ec2', label: 'New EC2 machine', profile: { kind: 'aws_profile' }, api_key_sign_in: true, carries_pods: true, bills: true }
  const open = async () => {
    await screen.findByRole('button', { name: /^build-1/ })
    fireEvent.click(screen.getByRole('button', { name: 'Add host' }))
    return within(await screen.findByRole('dialog', { name: 'Add host' }))
  }

  it('reads whether a host takes pods from its lane, never from its being online', () => {
    const state = parseHosts(hostsBody([host(), host({ id: 'b2', job_id: 'b2', provider_id: 'other_lane', carries_pods: false, bills: false })], {}, {}, [BUILTIN, OTHER]))
    if (!state.available) throw new Error('not available')
    const [local, onBuiltin, onOther] = state.hosts
    expect([hostTakesPods(local), hostTakesPods(onBuiltin), hostTakesPods(onOther)]).toEqual([true, true, false])
    expect(onOther.bills).toBe(false)
    expect(state.providers.map((p) => [p.id, p.carriesPods, p.bills])).toEqual([['aws_ec2', true, true], ['other_lane', false, false]])
    // A row that says nothing reads as no pods and billed.
    const bare = parseHosts(hostsBody([host({ carries_pods: undefined, bills: undefined })]))
    if (!bare.available) throw new Error('not available')
    expect([bare.hosts[1].carriesPods, bare.hosts[1].bills]).toEqual([false, true])
  })

  it('suggests a machine name that fits the lane, or none', () => {
    const need = { kind: 'name' as const, prefix: 'df-', rule: '[a-z0-9-]{1,30}', maxChars: 12 }
    expect(suggestName(need, 'k3x9q2')).toBe('host-k3x9q2')
    expect(suggestName({ ...need, prefix: 'df', rule: '[a-z0-9]{1,30}' }, 'k3x9q2')).toBe('hostk3x9q2')
    expect(suggestName({ ...need, prefix: '', rule: '[A-Z-]{1,30}' }, 'kxq')).toBe('HOST-KXQ')
    expect(suggestName({ ...need, maxChars: 6 }, 'k3x9q2')).toBe('host-k')
    expect(suggestName({ ...need, maxChars: 0 }, 'k3x9q2')).toBe('')
    expect(suggestName({ kind: 'aws_profile' }, 'k3x9q2')).toBe('')
  })

  it('shows the billed line only for a lane that bills, and fills in a name that fits', async () => {
    install((u, m) => (u.endsWith(HOSTS_URL) && m === 'GET' ? res(hostsBody([host({ pod_names: [] })], {}, {}, [BUILTIN, OTHER])) : null))
    renderPage()
    const dialog = await open()
    expect(dialog.getByTestId('fleet-host-limits')).toHaveTextContent('Billed machine in your account')
    fireEvent.click(dialog.getByRole('radio', { name: 'Other lane' }))
    expect(dialog.getByTestId('fleet-host-limits')).not.toHaveTextContent('Billed machine')
    const input = within(dialog.getByTestId('fleet-host-machine-name')).getByRole('textbox') as HTMLInputElement
    expect(input.value).toMatch(/^host-[a-z0-9]{1,7}$/)
    expect(dialog.getByRole('button', { name: 'Add host' })).not.toBeDisabled()
  })
})

describe('a checkout with no pull request data', () => {
  it('shows no PR slot on any row', async () => {
    install((u) => (u.includes('/fleet') ? res({ ...FLEET, prs: false }) : null))
    renderPage()
    await screen.findByTestId('fleet-row-feat-a')
    expect(within(rowOf('feat-a')).queryByText('\u2014')).toBeNull()
  })

  it('keeps the slot where pull requests can be read', async () => {
    install((u) => (u.includes('/fleet') ? res({ ...FLEET, prs: true }) : null))
    renderPage()
    await screen.findByTestId('fleet-row-feat-a')
    expect(within(rowOf('feat-a')).getByText('\u2014')).toBeInTheDocument()
  })
})

describe('the row follows the chosen host', () => {
  const onHost = (status: Record<string, unknown>, fleet = FLEET): Handler => (u, m, b) => {
    if (u.includes('/fleet')) return res(fleet)
    if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host()]))
    if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') return res({ ok: true, host: JOB, name: 'feat-a', health: 0, error: '', ...status })
    return null
  }
  const choose = async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
  }

  it('offers Start pod for a worktree not built here, and no local build', async () => {
    install(onHost({ status: 'up', phase: 'up' }, { ...FLEET, worktrees: [MAIN, row('feat-a'), row('feat-b', { has_dist: false })] }))
    await choose()
    const r = within(await waitFor(() => rowOf('feat-b')))
    expect(r.getByRole('button', { name: 'Start pod' })).toBeInTheDocument()
    expect(r.queryByRole('button', { name: 'Provision' })).toBeNull()
    expect(r.getByText('Ready')).toHaveAttribute('title', 'build-1 builds it')
  })

  it('offers Start pod on a pod row whose pod there is down', async () => {
    install(onHost({ status: 'down', phase: 'down', in_flight: false }, { ...FLEET, worktrees: [MAIN, row('feat-a', { has_dist: false }), row('feat-b')] }))
    await choose()
    await waitFor(() => expect(within(rowOf('feat-a')).getByRole('button', { name: 'Start pod' })).toBeInTheDocument())
    expect(within(rowOf('feat-a')).queryByRole('button', { name: 'Provision' })).toBeNull()
  })

  it('says where else a pod of the worktree runs, and offers Start pod here, not Open', async () => {
    install(onHost({ status: 'up', phase: 'up' }))
    await choose()
    const r = within(await waitFor(() => rowOf('local-pod')))
    expect(r.getByTestId('fleet-runs-elsewhere-local-pod')).toHaveTextContent('On This computer: Running')
    expect(r.getByRole('button', { name: 'Start pod' })).toBeInTheDocument()
    expect(r.queryByRole('button', { name: /^Open/ })).toBeNull()
  })

  it('on this computer, a row says which host runs its pod', async () => {
    install(onHost({ status: 'up', phase: 'up' }))
    renderPage()
    await waitFor(() => expect(within(rowOf('feat-a')).getByTestId('fleet-runs-elsewhere-feat-a')).toHaveTextContent('On build-1: Running'))
    expect(within(rowOf('feat-b')).queryByTestId('fleet-runs-elsewhere-feat-b')).toBeNull()
  })

  it('on this computer, a row says a failed pod on a host failed, not that it runs', async () => {
    install(onHost({ status: 'failed', phase: 'failed', in_flight: false, failed: true, error: 'timed_out' }))
    renderPage()
    await waitFor(() => expect(within(rowOf('feat-a')).getByTestId('fleet-runs-elsewhere-feat-a')).toHaveTextContent('On build-1: Failed'))
  })

  it('a host whose pod reads all fail is not shown Online', async () => {
    install((u, m, b) => {
      if (u.includes('/fleet')) return res(FLEET)
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host()]))
      if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') return res({ ok: false, code: 'host_failed', error: 'The host call did not complete.' }, 409)
      return null
    })
    renderPage()
    await waitFor(() => expect(within(rowOf('feat-a')).getByTestId('fleet-runs-elsewhere-feat-a')).toHaveTextContent('On build-1: State unknown'))
    const rail = screen.getByTestId('fleet-host-rail')
    expect(within(rail).queryByText(/^Online/)).toBeNull()
    expect(within(rail).getByText(/State unknown/)).toBeInTheDocument()
  })

  it('shows what the last send was, present included, whoever started the pod', async () => {
    install(onHost({ status: 'up', phase: 'up', send: { mode: 'present', pack: '', sent_bytes: 0, seconds: 4.1, timings: { check: 0.3 }, pack_note: '' } }))
    await choose()
    expect((await screen.findByTestId('fleet-remote-send-line-feat-a')).textContent).toBe('Already on the host')
    // A send this page did not just make is in Details only: no chip at rest.
    expect(screen.queryByTestId('fleet-remote-fact-feat-a')).toBeNull()
    expect(screen.getByTestId('fleet-remote-fact-details-feat-a')).toHaveTextContent('Nothing sent')
  })
})

describe('a remote pod row at rest', () => {
  /** The texts a reader sees: none inside a closed Details but its own summary. */
  const atRest = (root: HTMLElement): string[] => {
    const out: string[] = []
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const s = (n.textContent || '').trim()
      if (!s) continue
      let hidden = false
      for (let d = n.parentElement?.closest('details') ?? null; d; d = d.parentElement?.closest('details') ?? null) {
        const sum = d.querySelector(':scope > summary')
        if (!d.open && !(sum && sum.contains(n.parentElement))) { hidden = true; break }
      }
      if (!hidden) out.push(s)
    }
    return out
  }
  const WHOLE = 'sent whole (900 bytes): this partial clone lacks 35 earlier file version(s) a thin bundle deltas against (such as a.py). Fetching them once, about 2.4 MiB before compression, makes the next one thin.'
  const at = (status: Record<string, unknown>): Handler => (u, m, b) => {
    if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host()]))
    if (u.endsWith('/api/apps/dev-fleet/fetch-bases') && m === 'GET') return res({ ok: true, checkout: '/w/main', on: true, supported: true })
    if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') {
      return res({ ok: true, host: JOB, name: 'feat-a', health: 0, error: '', commit: '0123456789abcdef',
        send: { mode: 'bundle', pack: 'whole', sent_bytes: 900, seconds: 1.2, timings: { build: 0.4, send: 0.8 }, pack_note: WHOLE }, ...status })
    }
    return null
  }
  const rowAtRest = async (status: Record<string, unknown>, settled: (texts: string[]) => boolean) => {
    install(at(status))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    let texts: string[] = []
    await waitFor(() => { texts = atRest(rowOf('feat-a')); expect(settled(texts)).toBe(true) })
    return texts
  }

  it('while it builds: its name, branch, Details, one state with its timer, and no chip', async () => {
    const texts = await rowAtRest({ status: 'down', phase: 'provisioning', in_flight: true }, (t) => t.includes('Provisioning'))
    expect(texts.map((s) => s.replace(/^\d+:\d\d$/, '<timer>'))).toEqual(['feat-a', 'feat/feat-a', 'Details', 'Provisioning', '<timer>'])
  })

  it('once up: its name, branch, Details, Running, its PR and Open; the last send is in Details', async () => {
    const texts = await rowAtRest({ status: 'up', phase: 'up', health: 200 }, (t) => t.includes('Running'))
    expect(texts).toEqual(['feat-a', 'feat/feat-a', 'Details', 'Running', '\u2014', 'Open'])
    // The send facts, the note with its command and the Fetch first switch are there, closed.
    const details = screen.getByTestId('fleet-remote-details-feat-a')
    expect(details).not.toHaveAttribute('open')
    expect(within(details).getByTestId('fleet-fetch-bases-on-feat-a')).toBeInTheDocument()
    expect(within(details).getByTestId('fleet-remote-send-line-feat-a')).toHaveTextContent('whole pack')
  })
})

describe('a remote pod row after a start, the counters and the sign-in chip', () => {
  const withPod = (status: Record<string, unknown>, upAnswer: Record<string, unknown> = {}, podsThere: string[] = ['feat-a']): Handler => (u, m, b) => {
    if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host({ pod_names: podsThere })]))
    if (u.endsWith('/api/pods/sign-in')) return res({ mode: 'api_key', has_key: true })
    if (u.endsWith('/pod-up') && m === 'POST') { if (!podsThere.includes('feat-b')) podsThere.push('feat-b'); return res({ ok: true, host: JOB, name: 'feat-b', commit: '0123456789abcdef', mode: 'present', pack: '', sent_bytes: 0, outcome: 'already_running', status: 'up', port: 18801, health: 200, ...upAnswer }) }
    if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') {
      return res({ ok: true, host: JOB, name: (b as { name?: string }).name, health: 200, error: '', commit: '0123456789abcdef', status: 'up', phase: 'up', sign_in: 'host', ...status })
    }
    return null
  }

  it('shows a fresh start\'s outcome as the one chip, then moves it into Details at the next status read', async () => {
    install(withPod({}, {}, ['feat-a']))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    fireEvent.click(within(rowOf('feat-b')).getByRole('button', { name: 'Start pod' }))
    // The row moves from Branches to the host's pods: read it afresh.
    expect(await screen.findByTestId('fleet-remote-fact-feat-b')).toHaveTextContent('Already running')
    // One chip at rest: the sign-in chip waits while the fact is beside the state.
    expect(within(rowOf('feat-b')).queryByTestId('fleet-sign-in-mode-feat-b')).toBeNull()
    // The rule the row reads: a status read that lands after the hold ends the chip.
    const shipped = { commit: 'c', dirty: false, send: { mode: 'present', pack: '', bytes: 0, seconds: 0, timings: {}, note: '', outcome: 'already_running' }, at: 1_000 }
    const state = (readAt: number) => ({ ...parseRemotePod({ status: 'up', phase: 'up', health: 200 }), readAt })
    expect(remoteRow<Worktree>({ name: 'x' }, state(1_000 + 50), 'h', 0, shipped).remote_send_fresh).toBe(true)
    expect(remoteRow<Worktree>({ name: 'x' }, state(1_000 + REMOTE_FACT_HOLD_MS + 1), 'h', 0, shipped).remote_send_fresh).toBe(false)
    expect(remoteRow<Worktree>({ name: 'x' }, state(9_999), 'h', 0, { ...shipped, at: undefined }).remote_send_fresh).toBe(false)
  })

  it('says in its title when a pod signs in another way than pods are set to', async () => {
    install(withPod({}))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    const chip = await within(rowOf('feat-a')).findByTestId('fleet-sign-in-mode-feat-a')
    expect(chip).toHaveTextContent('Host sign-in')
    await waitFor(() => expect(chip).toHaveAttribute('title', 'Pods are set to API key'))
  })

  it('counts the place in view: on a host, its pods run and the rest are ready', async () => {
    install(withPod({}, {}, ['feat-a', 'feat-b']))
    renderPage()
    await screen.findByRole('button', { name: /^build-1/ })
    // This computer: one pod runs here (local-pod).
    await waitFor(() => expect(screen.getByTestId('fleet-count-running')).toHaveTextContent('1'))
    fireEvent.click(screen.getByRole('button', { name: /^build-1/ }))
    // On the host: its two pods run there; local-pod has none there and reads ready.
    await waitFor(() => expect(screen.getByTestId('fleet-count-running')).toHaveTextContent('2'))
    expect(screen.getByTestId('fleet-count-ready')).toHaveTextContent('1')
    expect(screen.getByTestId('fleet-count-not_built')).toHaveTextContent('0')
  })
})

describe('a row on no branch', () => {
  it('names the short commit where git says HEAD, and the branch otherwise', () => {
    expect(branchText({ name: 'w', branch: 'HEAD', head: '0123456' })).toBe('0123456')
    expect(branchText({ name: 'w', branch: 'HEAD', remote_commit: 'abcdef0123456789' })).toBe('abcdef0')
    expect(branchText({ name: 'w', branch: 'feat/x', head: '0123456' })).toBe('feat/x')
    expect(branchText({ name: 'w', branch: 'w' })).toBe('')
  })
})

describe('Add host reads each lane from its row', () => {
  const EC2 = { id: 'aws_ec2', kind: 'ec2', label: 'AWS EC2 in your own account', short_label: 'EC2', profile: { kind: 'aws_profile' },
    api_key_sign_in: false, carries_pods: true, bills: true, sizes: ['light', 'balanced'], default_size: 'balanced' }
  const OTHER = { id: 'other_lane', kind: 'other', label: 'Another lane', short_label: 'Other', api_key_sign_in: false, carries_pods: false, bills: false,
    profile: { kind: 'name', prefix: 'df-', rule: '[a-z0-9-]{1,30}', max_chars: 12 }, sizes: ['tiny'], default_size: 'tiny' }
  const open = async () => {
    await screen.findByRole('button', { name: /^build-1/ })
    fireEvent.click(screen.getByRole('button', { name: 'Add host' }))
    return within(await screen.findByRole('dialog', { name: 'Add host' }))
  }

  it('uses the short label and the lane\'s own sizes and default', async () => {
    const calls = install((u, m) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host({ pod_names: [] })], {}, { sizes: ['light', 'balanced', 'power'] }, [EC2, OTHER]))
      if (u.endsWith(HOSTS_URL) && m === 'POST') return res({ ok: true, host: host() })
      return null
    })
    renderPage()
    const dialog = await open()
    expect(dialog.getByRole('radio', { name: 'EC2' })).toBeChecked()
    expect(dialog.getByRole('radio', { name: 'balanced' })).toBeChecked()
    expect(dialog.queryByRole('radio', { name: 'power' })).toBeNull()
    fireEvent.click(dialog.getByRole('radio', { name: 'Other' }))
    expect(dialog.getByRole('radio', { name: 'tiny' })).toBeChecked()
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.endsWith(HOSTS_URL))?.body).toMatchObject({ provider_id: 'other_lane', size_key: 'tiny' }))
  })
})

describe('an existing machine, attached over SSH', () => {
  // Kiro Crew's two risk sentences (``attach_engine``), word for word.
  const NOTICE = "A pod there runs as {user} and can read and change that user's files."
  const KEY_NOTICE = "A pod there runs as {user}, can read and change that user's files, and receives the pods' Kiro API key."
  const ATTACH = { id: 'ssh_attach', kind: 'ssh_attach', label: 'A machine you already have (SSH)', short_label: 'SSH', notice: NOTICE, key_notice: KEY_NOTICE,
    pods: { send: true, open: true }, carries_pods: true, bills: false, sizes: [], default_size: '', attach: true, removal: 'detach' }
  const EC2 = { id: 'aws_ec2', kind: 'ec2', label: 'New EC2 machine', profile: { kind: 'aws_profile' }, api_key_sign_in: true, carries_pods: true, bills: true }
  const ATTACHED = host({ id: 'ab12ab12ab12', job_id: 'ab12ab12ab12', kind: 'ssh_attach', provider_id: 'ssh_attach', name: 'dev-box', profile: 'dev-box',
    size_key: '', region: '', expires_at: 0, pod_names: [], pods: 0, bills: false, attached: true, removal: 'detach', remote_user: 'dev', host_key_checked: false,
    preflight: { ok: false, platform: 'Linux', arch: 'x86_64', driver: 'bootstrap', driver_reason: 'no Kiro Crew there', missing: ['Install Node.js 20 or newer.', 'Install git 2.25 or newer.'] } })
  const ATTACH_URL = '/api/hosts/attached'
  const open = async () => {
    await screen.findByRole('button', { name: /^build-1/ })
    fireEvent.click(screen.getByRole('button', { name: 'Add host' }))
    return within(await screen.findByRole('dialog', { name: 'Add host' }))
  }
  const withAttach = (answer: (body: unknown) => Response): Handler => (u, m, b) => {
    if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host({ pod_names: [] }), ATTACHED], {}, { max_attached_per_app: 3, attached: 1 }, [EC2, ATTACH]))
    if (u.endsWith(ATTACH_URL) && m === 'POST') return answer(b)
    // Kiro Crew's shapes: a check answers the host view (its job_id inside) and the preflight.
    if (u.includes(ATTACH_URL + '/') && u.endsWith('/check') && m === 'POST') return res({ ok: true, host: { job_id: 'cd34cd34cd34', attach: { remote_user: 'dev' } }, preflight: { ok: true, platform: 'Linux' } })
    if (u.includes(ATTACH_URL + '/') && u.endsWith('/detach') && m === 'POST') return res({ ok: true, detached: true, pods_stopped: [], pods_left: [], cleaned: true, left_behind: 'Nothing this product made is left on the host.' })
    return null
  }

  it('offers two kinds, and Existing machine is one field, a port in Options and one risk line; nothing billed, sized or timed', async () => {
    install(withAttach(() => res({})))
    renderPage()
    const dialog = await open()
    expect(dialog.getByRole('radio', { name: 'New machine' })).toBeChecked()
    // The attach lane is not one of the launch lanes.
    expect(dialog.queryByRole('radio', { name: 'SSH' })).toBeNull()
    fireEvent.click(dialog.getByRole('radio', { name: 'Existing machine' }))
    const d = within(await screen.findByRole('dialog', { name: 'Add host' }))
    expect(d.getByTestId('fleet-attach-destination')).toHaveAttribute('placeholder', 'alias or user@host')
    expect(d.getByTestId('fleet-attach-options')).not.toHaveAttribute('open')
    expect(d.getByTestId('fleet-attach-risk')).toHaveTextContent("A pod there runs as the ssh user and can read and change that user's files.")
    expect(d.getByTestId('fleet-host-limits')).toHaveTextContent('1 of 3')
    expect(d.queryByText(/Billed/)).toBeNull()
    expect(d.queryByRole('radio', { name: 'light' })).toBeNull()
    expect(d.queryByLabelText(/Lifetime/i)).toBeNull()
  })

  /** Kiro Crew's attach route: `not_acknowledged` with the user for an unacknowledged call. */
  const attachRoute = (bodies: unknown[], userOf: (dest: string) => string = () => 'dev', key = false, id = '') => (b: unknown) => {
    bodies.push(b)
    const body = b as { acknowledged?: unknown; destination?: string }
    const user = userOf(String(body.destination))
    // A Kiro Crew with the ids names the sentence by id and its user; one before them sends the English alone.
    const ids = id ? { notice_id: id, notice_params: { user } } : {}
    if (!body.acknowledged) return res({ ok: false, code: 'not_acknowledged', error: 'show the owner', remote_user: user, notice: (key ? KEY_NOTICE : NOTICE).replace('{user}', user), ...ids }, 400)
    return res({ ok: true, job_id: 'cd34cd34cd34', remote_user: userOf(String(body.destination)),
      preflight: { ok: false, platform: 'Linux', arch: 'aarch64', code: 'host_key_unknown', missing: ["This host's key is not known yet."] } }, 201)
  }
  const existing = async () => {
    const dialog = await open()
    fireEvent.click(dialog.getByRole('radio', { name: 'Existing machine' }))
    return within(await screen.findByRole('dialog', { name: 'Add host' }))
  }
  const acked = (bodies: unknown[]) => bodies.filter((b) => (b as { acknowledged?: unknown }).acknowledged === true)

  it('asks who pods run as when the owner leaves the field, then one press attaches; Check again after the preflight', async () => {
    const bodies: unknown[] = []
    const calls = install(withAttach(attachRoute(bodies)))
    renderPage()
    const d = await existing()
    const add = d.getByTestId('fleet-attach-submit')
    fireEvent.change(d.getByTestId('fleet-attach-destination'), { target: { value: '-oProxyCommand=x' } })
    fireEvent.blur(d.getByTestId('fleet-attach-destination'))
    expect(add).toBeDisabled()
    expect(bodies).toEqual([])
    fireEvent.change(d.getByTestId('fleet-attach-port'), { target: { value: '2222' } })
    fireEvent.change(d.getByTestId('fleet-attach-destination'), { target: { value: 'dev@box.example.com' } })
    // While the user is unknown, Add host is off and says why.
    expect(add).toBeDisabled()
    expect(add).toHaveAttribute('title', 'Waiting for the SSH user')
    fireEvent.blur(d.getByTestId('fleet-attach-destination'))
    await waitFor(() => expect(d.getByTestId('fleet-attach-risk')).toHaveTextContent("A pod there runs as dev and can read and change that user's files."))
    expect(bodies).toEqual([{ app: 'dev-fleet', destination: 'dev@box.example.com', page_app: 'dev-fleet', port: 2222 }])
    expect(add).toBeEnabled()
    expect(add).not.toHaveAttribute('title')
    fireEvent.click(add)
    await waitFor(() => expect(bodies).toHaveLength(2))
    // The sentence the owner read goes back with the yes.
    expect(bodies[1]).toEqual({ app: 'dev-fleet', destination: 'dev@box.example.com', page_app: 'dev-fleet', acknowledged: true, port: 2222,
      notice: "A pod there runs as dev and can read and change that user's files." })
    const pre = await d.findByTestId('fleet-attach-preflight')
    expect(pre).toHaveTextContent('Linux aarch64')
    expect(pre).toHaveTextContent('Cannot run pods')
    expect(pre).toHaveTextContent("This host's key is not known yet.")
    expect(d.getByTestId('fleet-attach-preflight-command')).toHaveTextContent('ssh -p 2222 dev@box.example.com true')
    fireEvent.click(d.getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/api/hosts/attached/cd34cd34cd34/check') && c.method === 'POST')).toBe(true))
  })

  it('asks once a short pause after typing stops, and asks only once for the same address', async () => {
    const bodies: unknown[] = []
    install(withAttach(attachRoute(bodies)))
    renderPage()
    const d = await existing()
    fireEvent.change(d.getByTestId('fleet-attach-destination'), { target: { value: 'box' } })
    await waitFor(() => expect(d.getByTestId('fleet-attach-submit')).toBeEnabled(), { timeout: 3000 })
    fireEvent.blur(d.getByTestId('fleet-attach-destination'))
    fireEvent.submit(d.getByTestId('fleet-attach-destination').closest('form') as HTMLFormElement)
    await waitFor(() => expect(acked(bodies)).toHaveLength(1))
    expect(bodies.filter((b) => !(b as { acknowledged?: unknown }).acknowledged)).toHaveLength(1)
  })

  it('resets the line when the address or port changes, and asks again for the new one', async () => {
    const bodies: unknown[] = []
    install(withAttach(attachRoute(bodies, (dest) => (dest === 'a@one' ? 'one' : 'two'))))
    renderPage()
    const d = await existing()
    const field = d.getByTestId('fleet-attach-destination')
    fireEvent.change(field, { target: { value: 'a@one' } })
    fireEvent.blur(field)
    await waitFor(() => expect(d.getByTestId('fleet-attach-risk')).toHaveTextContent('A pod there runs as one '))
    fireEvent.change(field, { target: { value: 'b@two' } })
    expect(d.getByTestId('fleet-attach-risk')).toHaveTextContent('A pod there runs as the ssh user ')
    expect(d.getByTestId('fleet-attach-submit')).toBeDisabled()
    fireEvent.blur(field)
    await waitFor(() => expect(d.getByTestId('fleet-attach-risk')).toHaveTextContent('A pod there runs as two '))
    // The port is part of what was shown: a new port is a new line too.
    fireEvent.change(d.getByTestId('fleet-attach-port'), { target: { value: '2200' } })
    expect(d.getByTestId('fleet-attach-risk')).toHaveTextContent('A pod there runs as the ssh user ')
    expect(d.getByTestId('fleet-attach-submit')).toBeDisabled()
    expect(acked(bodies)).toEqual([])
  })

  it('never sends acknowledged for an address whose line was not shown', async () => {
    const bodies: unknown[] = []
    install(withAttach(attachRoute(bodies, (dest) => (dest === 'a@one' ? 'one' : 'two'))))
    renderPage()
    const d = await existing()
    const field = d.getByTestId('fleet-attach-destination')
    fireEvent.change(field, { target: { value: 'a@one' } })
    fireEvent.blur(field)
    await waitFor(() => expect(d.getByTestId('fleet-attach-submit')).toBeEnabled())
    // A new address, pressed at once (no blur, no pause): nothing acknowledged goes out.
    fireEvent.change(field, { target: { value: 'b@two' } })
    fireEvent.click(d.getByTestId('fleet-attach-submit'))
    fireEvent.submit(field.closest('form') as HTMLFormElement)
    await waitFor(() => expect(d.getByTestId('fleet-attach-risk')).toHaveTextContent('A pod there runs as two '))
    expect(acked(bodies)).toEqual([])
    fireEvent.click(d.getByTestId('fleet-attach-submit'))
    await waitFor(() => expect(acked(bodies)).toHaveLength(1))
    expect(acked(bodies)[0]).toMatchObject({ destination: 'b@two', acknowledged: true })
  })

  it('shows an attached host with its name, state and pods, Not ready, and the rest in Details', async () => {
    install(withAttach(() => res({})))
    renderPage()
    const row = within(await screen.findByTestId('fleet-host-ab12ab12ab12'))
    expect(row.getByTestId('fleet-host-not-ready-ab12ab12ab12')).toHaveTextContent('Not ready')
    expect(row.queryByText(/removed in/i)).toBeNull()
    const details = row.getByTestId('fleet-host-attach-details-ab12ab12ab12')
    expect(details).not.toHaveAttribute('open')
    expect(details).toHaveTextContent('Install Node.js 20 or newer.')
    expect(details).toHaveTextContent("Your ssh configuration does not check this host's key.")
    expect(details).toHaveTextContent('driver: bootstrap (no Kiro Crew there)')
    expect(row.getByRole('button', { name: 'Detach dev-box' })).toBeInTheDocument()
  })

  it('names the act by what Kiro Crew says removing does, not by the lane', async () => {
    // A host on the attach lane whose removal deletes reads Remove; Kiro Crew decides.
    install((u, m) => u.endsWith(HOSTS_URL) && m === 'GET'
      ? res(hostsBody([host({ pod_names: [] }), { ...ATTACHED, attached: false, removal: 'delete' }], {}, {}, [EC2, ATTACH])) : null)
    renderPage()
    const row = within(await screen.findByTestId('fleet-host-ab12ab12ab12'))
    expect(row.getByRole('button', { name: 'Remove host dev-box' })).toBeInTheDocument()
    expect(row.queryByRole('button', { name: 'Detach dev-box' })).toBeNull()
  })

  it('says a host attached for another app in its own words', async () => {
    install((u, m, b) => {
      if (u.endsWith('/detach') && m === 'POST') return res({ ok: false, code: 'not_this_app', error: 'the host is attached for another app' }, 403)
      return withAttach(() => res({}))(u, m, b)
    })
    renderPage()
    fireEvent.click(within(await screen.findByTestId('fleet-host-ab12ab12ab12')).getByRole('button', { name: 'Detach dev-box' }))
    await screen.findByTestId('fleet-detach-confirm')
    fireEvent.click(screen.getByRole('button', { name: 'Detach' }))
    expect(await screen.findByText('Attached for another app')).toBeInTheDocument()
  })

  // An attached host as the backend shapes it from Kiro Crew's view: no steps, so no sign-in;
  // the launch record's default fields (`device_code`, never detected) still ride along.
  const CORE_ATTACHED = { ...ATTACHED, steps: [], sign_in: 'device_code', signed_in: false, signin_lapsed: true, awaiting_owner_signin: false, signs_in: false }

  it('never shows sign-in code controls on a host Kiro Crew does not sign in', async () => {
    install((u, m) => u.endsWith(HOSTS_URL) && m === 'GET' ? res(hostsBody([{ ...CORE_ATTACHED, preflight: { ok: true, platform: 'Linux', driver: 'installed', missing: [] } }], {}, {}, [EC2, ATTACH])) : null)
    renderPage()
    const row = within(await screen.findByTestId('fleet-host-ab12ab12ab12'))
    expect(screen.getByTestId('fleet-host-ab12ab12ab12')).toHaveAttribute('data-phase', 'online')
    expect(row.queryByTestId('fleet-host-code-ab12ab12ab12')).toBeNull()
    expect(row.queryByText('Show a new code')).toBeNull()
    expect(row.queryByText(/Code expired/i)).toBeNull()
  })

  it('keeps the code controls on a launched host whose code lapsed', async () => {
    install((u, m) => u.endsWith(HOSTS_URL) && m === 'GET'
      ? res(hostsBody([host({ sign_in: 'device_code', signed_in: false, signin_lapsed: true, steps: [{ key: 'signin', label: 'Sign in', state: 'skipped' }] })])) : null)
    renderPage()
    const row = within(await screen.findByTestId(`fleet-host-${JOB}`))
    expect(row.getByText('Show a new code')).toBeInTheDocument()
  })

  it('offers Start pod on a host that cannot run pods only switched off, with the reason as its title', async () => {
    const why = 'This host cannot run pods yet: Install Python 3.12 or newer.'
    const calls = install((u, m) => u.endsWith(HOSTS_URL) && m === 'GET'
      ? res(hostsBody([{ ...CORE_ATTACHED, pods_refusal: why, preflight: { ok: false, platform: 'Linux', driver: 'none', missing: ['Install Python 3.12 or newer.'] } }], {}, {}, [EC2, ATTACH])) : null)
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^dev-box/ }))
    const start = await within(rowOf('feat-b')).findByRole('button', { name: 'Start pod' })
    expect(start).toBeDisabled()
    expect(start).toHaveAttribute('title', why)
    fireEvent.click(start)
    expect(calls.some((c) => c.url.endsWith('/pod-up'))).toBe(false)
    // At rest the reason is not a sentence on the page: only the title and the Details.
    expect(screen.queryByText(why)).toBeNull()
  })

  it('checks an attached host again from its Details and shows the new preflight', async () => {
    const calls = install((u, m, b) => {
      if (u.endsWith('/api/hosts/attached/ab12ab12ab12/check') && m === 'POST') return res({ ok: true, host: { job_id: 'ab12ab12ab12', attach: { remote_user: 'dev' } }, preflight: { ok: true, platform: 'Linux', arch: 'arm64', driver: 'installed', missing: [] } })
      return withAttach(() => res({}))(u, m, b)
    })
    renderPage()
    const details = within(await screen.findByTestId('fleet-host-attach-details-ab12ab12ab12'))
    expect(details.getByTestId('fleet-host-preflight-ab12ab12ab12')).toHaveTextContent('Cannot run pods')
    fireEvent.click(details.getByTestId('fleet-host-check-ab12ab12ab12'))
    await waitFor(() => expect(details.getByTestId('fleet-host-preflight-ab12ab12ab12')).toHaveTextContent('Can run pods'))
    expect(details.getByTestId('fleet-host-preflight-ab12ab12ab12')).toHaveTextContent('Linux arm64')
    const check = calls.find((c) => c.url.endsWith('/check'))
    expect(check?.method).toBe('POST')
    expect(check?.body).toMatchObject({ app: 'dev-fleet' })
  })

  it('says in its own words when the host is attached for another app', async () => {
    install((u, m, b) => {
      if (u.endsWith('/check') && m === 'POST') return res({ ok: false, code: 'not_this_app', error: 'the host is attached for another app' }, 403)
      return withAttach(() => res({}))(u, m, b)
    })
    renderPage()
    const details = within(await screen.findByTestId('fleet-host-attach-details-ab12ab12ab12'))
    fireEvent.click(details.getByTestId('fleet-host-check-ab12ab12ab12'))
    expect(await details.findByTestId('fleet-host-check-error-ab12ab12ab12')).toHaveTextContent('Attached for another app')
  })

  it('detaches after one line and a box for the host pods folder, never a delete of the machine', async () => {
    const calls = install(withAttach(() => res({})))
    renderPage()
    fireEvent.click(within(await screen.findByTestId('fleet-host-ab12ab12ab12')).getByRole('button', { name: 'Detach dev-box' }))
    const confirm = await screen.findByTestId('fleet-detach-confirm')
    expect(confirm).toHaveTextContent('The machine and its files stay.')
    fireEvent.click(within(confirm).getByTestId('fleet-detach-clean'))
    fireEvent.click(screen.getByRole('button', { name: 'Detach' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/hosts/attached/ab12ab12ab12/detach'))).toBe(true))
    const detach = calls.find((c) => c.url.endsWith('/detach'))
    expect(detach?.body).toMatchObject({ app: 'dev-fleet', clean: true })
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    expect(calls.some((c) => c.url.endsWith('/hosts/remove'))).toBe(false)
  })

  it('shows the longer sentence Kiro Crew returns while pods use the key, and echoes it with the yes', async () => {
    const bodies: unknown[] = []
    install(withAttach(attachRoute(bodies, () => 'dev', true)))
    renderPage()
    const d = await existing()
    fireEvent.change(d.getByTestId('fleet-attach-destination'), { target: { value: 'dev@box' } })
    fireEvent.blur(d.getByTestId('fleet-attach-destination'))
    const sentence = "A pod there runs as dev, can read and change that user's files, and receives the pods' Kiro API key."
    await waitFor(() => expect(d.getByTestId('fleet-attach-risk')).toHaveTextContent(sentence))
    fireEvent.click(d.getByTestId('fleet-attach-submit'))
    await waitFor(() => expect(acked(bodies)).toHaveLength(1))
    expect(acked(bodies)[0]).toMatchObject({ acknowledged: true, notice: sentence })
  })

  it.each([['zh-CN', '那里的 Pod 以 dev 身份运行，可以读取和修改该用户的文件，并会收到 Pod 的 Kiro API 密钥。'],
    ['de', 'Ein Pod dort läuft als dev, kann die Dateien dieses Benutzers lesen und ändern und erhält den Kiro-API-Schlüssel der Pods.']])(
    'shows the key sentence in %s under its id, and sends the id back with the yes', async (lang, sentence) => {
      try {
        const bodies: unknown[] = []
        install(withAttach(attachRoute(bodies, () => 'dev', true, 'attach_key_notice')))
        renderPage()
        const d = await existing()
        // The page reads the language at each render: the answer below renders in it.
        stubLocale(lang)
        fireEvent.change(d.getByTestId('fleet-attach-destination'), { target: { value: 'dev@box' } })
        fireEvent.blur(d.getByTestId('fleet-attach-destination'))
        await waitFor(() => expect(d.getByTestId('fleet-attach-risk')).toHaveTextContent(sentence))
        fireEvent.click(d.getByTestId('fleet-attach-submit'))
        await waitFor(() => expect(acked(bodies)).toHaveLength(1))
        expect(acked(bodies)[0]).toMatchObject({ acknowledged: true, notice_id: 'attach_key_notice' })
      } finally { stubLocale('en') }
    })

  it('an id this app does not know shows Kiro Crew\'s English as it came', async () => {
    try {
      const bodies: unknown[] = []
      install(withAttach(attachRoute(bodies, () => 'dev', true, 'attach_other_notice')))
      renderPage()
      const d = await existing()
      stubLocale('zh-CN')
      fireEvent.change(d.getByTestId('fleet-attach-destination'), { target: { value: 'dev@box' } })
      fireEvent.blur(d.getByTestId('fleet-attach-destination'))
      await waitFor(() => expect(d.getByTestId('fleet-attach-risk')).toHaveTextContent("A pod there runs as dev, can read and change that user's files, and receives the pods' Kiro API key."))
    } finally { stubLocale('en') }
  })

  it('a teammate\'s answer to the key acknowledgment says the owner must confirm, as a status, not an error', async () => {
    const OLD = { ...ATTACHED, key_acknowledged: false, key_notice: 'x', key_notice_id: 'attach_key_notice', notice_params: { user: 'dev' } }
    const calls = install((u, m) => {
      if (u.endsWith('/api/pods/sign-in')) return res({ mode: 'api_key', has_key: true })
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host({ pod_names: [] }), OLD], {}, { max_attached_per_app: 3, attached: 1 }, [EC2, ATTACH]))
      if (u.endsWith('/check') && m === 'POST') return res({ ok: true, host: { job_id: 'ab12ab12ab12' }, preflight: { ok: true }, key_acknowledged: false,
        owner_must_read: "Done, but the pods' key is not acknowledged: the machine owner must read this sentence and answer it themselves.",
        notice: KEY_NOTICE.replace('{user}', 'dev'), notice_id: 'attach_key_notice', notice_params: { user: 'dev' } })
      return null
    })
    renderPage()
    const details = within(await screen.findByTestId('fleet-host-attach-details-ab12ab12ab12'))
    fireEvent.click(await details.findByTestId('fleet-host-key-ack-ab12ab12ab12'))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/check'))?.body).toMatchObject({ acknowledged: true, notice_id: 'attach_key_notice' }))
    const line = await details.findByTestId('fleet-host-owner-must-read-ab12ab12ab12')
    expect(line).toHaveTextContent("The machine's owner must confirm: A pod there runs as dev, can read and change that user's files, and receives the pods' Kiro API key.")
    expect(line).toHaveAttribute('role', 'status')
    expect(details.queryByTestId('fleet-host-check-error-ab12ab12ab12')).toBeNull()
    // Nothing was acknowledged: the offer stays for the owner.
    expect(details.getByTestId('fleet-host-key-ack-ab12ab12ab12')).toBeInTheDocument()
  })

  it('a host whose key removal is pending says so in a chip, why in its title and in Details', async () => {
    const PENDING = { ...ATTACHED, key_acknowledged: true, key_remove_pending: true, key_remove_error: 'the host did not answer' }
    install((u, m) => u.endsWith(HOSTS_URL) && m === 'GET'
      ? res(hostsBody([host({ pod_names: [] }), PENDING], {}, { max_attached_per_app: 3, attached: 1 }, [EC2, ATTACH])) : null)
    renderPage()
    const chip = await screen.findByTestId('fleet-host-key-pending-ab12ab12ab12')
    expect(chip).toHaveTextContent('Key removal pending')
    expect(chip).toHaveAttribute('title', 'the host did not answer')
    expect(screen.getByTestId('fleet-host-key-remove-ab12ab12ab12')).toHaveTextContent('Key removal pending: the host did not answer')
  })

  it('offers a host attached before pods used the key its acknowledgment, with Kiro Crew\'s sentence', async () => {
    const keyLine = "A pod there runs as dev, can read and change that user's files, and receives the pods' Kiro API key."
    const OLD = { ...ATTACHED, key_acknowledged: false, key_notice: keyLine }
    const calls = install((u, m) => {
      if (u.endsWith('/api/pods/sign-in')) return res({ mode: 'api_key', has_key: true })
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host({ pod_names: [] }), OLD], {}, { max_attached_per_app: 3, attached: 1 }, [EC2, ATTACH]))
      if (u.endsWith('/check') && m === 'POST') return res({ ok: true, host: { job_id: 'ab12ab12ab12', attach: { key_acknowledged: true } }, preflight: { ok: true } })
      return null
    })
    renderPage()
    const details = within(await screen.findByTestId('fleet-host-attach-details-ab12ab12ab12'))
    expect(await details.findByTestId('fleet-host-key-notice-ab12ab12ab12')).toHaveTextContent(keyLine)
    fireEvent.click(details.getByTestId('fleet-host-key-ack-ab12ab12ab12'))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/check'))?.body).toMatchObject({ acknowledged: true, notice: keyLine }))
    await waitFor(() => expect(details.queryByTestId('fleet-host-key-ack-ab12ab12ab12')).toBeNull())
  })

  it('offers no acknowledgment while pods do not sign in with the key', async () => {
    const OLD = { ...ATTACHED, key_acknowledged: false, key_notice: 'x' }
    install((u, m) => u.endsWith(HOSTS_URL) && m === 'GET'
      ? res(hostsBody([host({ pod_names: [] }), OLD], {}, { max_attached_per_app: 3, attached: 1 }, [EC2, ATTACH])) : null)
    renderPage()
    await screen.findByTestId('fleet-host-attach-details-ab12ab12ab12')
    expect(screen.queryByTestId('fleet-host-key-ack-ab12ab12ab12')).toBeNull()
  })

  it('a detach of a host it never reached shows Kiro Crew\'s own sentence', async () => {
    const NOTHING = 'Nothing was made on the host: this product never reached it.'
    install((u, m, b) => (u.endsWith('/detach') && m === 'POST'
      ? res({ ok: true, detached: true, pods_stopped: [], pods_left: [], cleaned: false, left_behind: NOTHING })
      : withAttach(() => res({}))(u, m, b)))
    renderPage()
    fireEvent.click(within(await screen.findByTestId('fleet-host-ab12ab12ab12')).getByRole('button', { name: 'Detach dev-box' }))
    await screen.findByTestId('fleet-detach-confirm')
    fireEvent.click(screen.getByRole('button', { name: 'Detach' }))
    expect(await screen.findByText(`dev-box detached. ${NOTHING}`)).toBeInTheDocument()
    expect(screen.queryByText(/kirocrew-host-pods stays/)).toBeNull()
  })

  it('keeps reached and tool_paths in the Details, and the missing command in its one sentence', async () => {
    const PROXY = { ...ATTACHED, preflight: { ok: false, reached: false, code: 'proxy_tool_missing', missing_command: 'cloudflared',
      missing: ["Your ssh configuration's proxy command could not find cloudflared: give it its full path."],
      tool_paths: { git: 'non_login', node: 'login', npm: 'login', kirocrew: '', python: 'non_login' } } }
    install((u, m) => u.endsWith(HOSTS_URL) && m === 'GET'
      ? res(hostsBody([host({ pod_names: [] }), PROXY], {}, { max_attached_per_app: 3, attached: 1 }, [EC2, ATTACH])) : null)
    renderPage()
    const row = within(await screen.findByTestId('fleet-host-ab12ab12ab12'))
    const details = row.getByTestId('fleet-host-attach-details-ab12ab12ab12')
    expect(details).toHaveTextContent('could not find cloudflared')
    expect(details).toHaveTextContent('reached: no')
    expect(details).toHaveTextContent('tool_paths: git=non_login node=login npm=login kirocrew=- python=non_login')
    // Only in the Details: nothing outside it names them.
    const outside = (screen.getByTestId('fleet-host-ab12ab12ab12').textContent || '').replace(details.textContent || '', '')
    expect(outside).not.toContain('tool_paths')
    expect(outside).not.toContain('reached:')
  })
})

describe('what the page says when a read or a check fails', () => {
  const NOTICE = "A pod there runs as {user} and can read and change that user's files."
  const ATTACH = { id: 'ssh_attach', kind: 'ssh_attach', label: 'A machine you already have (SSH)', short_label: 'SSH', notice: NOTICE, key_notice: NOTICE,
    pods: { send: true, open: true }, carries_pods: true, bills: false, sizes: [], default_size: '', attach: true, removal: 'detach' }
  const EC2 = { id: 'aws_ec2', kind: 'ec2', label: 'New EC2 machine', profile: { kind: 'aws_profile' }, api_key_sign_in: true, carries_pods: true, bills: true }
  const ATTACHED = host({ id: 'ab12ab12ab12', job_id: 'ab12ab12ab12', kind: 'ssh_attach', provider_id: 'ssh_attach', name: 'dev-box', profile: 'dev-box',
    size_key: '', region: '', expires_at: 0, pod_names: ['feat-b'], pods: 1, bills: false, attached: true, removal: 'detach', remote_user: 'dev',
    preflight: { ok: true, platform: 'Linux', arch: 'x86_64', driver: 'installed', missing: [] } })

  it('turns a host and its pod to State unknown once its reads keep failing, not the last good answer', async () => {
    let fail = false
    install((u, m, b) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host()]))
      if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') {
        return fail ? res({ ok: false, code: 'host_failed', error: 'The host call did not complete.' }, 409) : res(podState('up'))
      }
      return null
    })
    renderPage()
    await waitFor(() => expect(within(rowOf('feat-a')).getByTestId('fleet-runs-elsewhere-feat-a')).toHaveTextContent('On build-1: Running'))
    fail = true
    // One failed read keeps the answer; the next one in a row does not.
    await vi.advanceTimersByTimeAsync(HOSTS_IDLE_POLL_MS + 100)
    await vi.advanceTimersByTimeAsync(HOSTS_LAUNCH_POLL_MS + 100)
    await waitFor(() => expect(within(rowOf('feat-a')).getByTestId('fleet-runs-elsewhere-feat-a')).toHaveTextContent('On build-1: State unknown'))
    const rail = screen.getByTestId('fleet-host-rail')
    expect(within(rail).queryByText(/^Online/)).toBeNull()
  })

  it('keeps the other hosts with the reason when the host list cannot be read', async () => {
    install((u, m) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') {
        const body = hostsBody([host({ read_failed: true })])
        return res({ ...body, providers: [], capabilities: { ...body.capabilities, launch: false }, unavailable: { code: 'host_failed', error: 'The host list could not be read.' } })
      }
      return null
    })
    renderPage()
    const rail = await screen.findByTestId('fleet-host-rail')
    await waitFor(() => expect(within(rail).getByRole('button', { name: /^build-1/ })).toBeInTheDocument())
    expect(within(rail).getByText(/State unknown/)).toBeInTheDocument()
    expect(within(rail).queryByText(/^Online/)).toBeNull()
    expect(screen.getByTestId('fleet-hosts-error')).toHaveTextContent('The host list could not be read.')
  })

  it('keeps the hosts it read last as State unknown when the host list request fails', async () => {
    let fail = false
    install((u, m) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') return fail ? res({ ok: false, error: 'Server unavailable' }, 503) : res(hostsBody([host({ pod_names: [] })]))
      return null
    })
    const { queryClient } = renderPage()
    const rail = await screen.findByTestId('fleet-host-rail')
    await waitFor(() => expect(within(rail).getByText(/^Online/)).toBeInTheDocument())
    fail = true
    await queryClient.invalidateQueries()
    await waitFor(() => expect(screen.getByTestId('fleet-hosts-error')).toBeInTheDocument())
    expect(within(rail).getByRole('button', { name: /^build-1/ })).toBeInTheDocument()
    expect(within(rail).queryByText(/^Online/)).toBeNull()
    expect(within(rail).getByText(/State unknown/)).toBeInTheDocument()
  })

  it('shows no pod of this computer under a chosen host that left the list', async () => {
    let listed = true
    install((u, m, b) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody(listed ? [host()] : []))
      if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') return res(podState('up'))
      return null
    })
    const { queryClient } = renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    await waitFor(() => expect(rowOf('feat-a')).toBeInTheDocument())
    listed = false
    await queryClient.invalidateQueries()
    await waitFor(() => expect(screen.getByText('This host is not in the list now.')).toBeInTheDocument())
    // This computer's running pod is not offered under it: a Stop there would land here.
    expect(screen.queryByTestId('fleet-row-local-pod')).toBeNull()
    expect(screen.queryByTestId('fleet-row-feat-a')).toBeNull()
  })

  it('says in the Detach question that the pods on that machine stop', async () => {
    install((u, m) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host({ pod_names: [] }), ATTACHED], {}, { max_attached_per_app: 3, attached: 1 }, [EC2, ATTACH]))
      return null
    })
    renderPage()
    const slot = await screen.findByTestId('fleet-host-ab12ab12ab12')
    fireEvent.click(within(slot).getByRole('button', { name: /Detach/ }))
    expect(await screen.findByTestId('fleet-detach-stops-pods')).toHaveTextContent('Its pod there stops.')
  })

  it('attaching a machine that cannot run pods says so, never "Launch started", and keeps it when a check fails', async () => {
    let checks = 0
    install((u, m, b) => {
      if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host({ pod_names: [] })], {}, { max_attached_per_app: 3, attached: 0 }, [EC2, ATTACH]))
      if (u.endsWith('/api/hosts/attached') && m === 'POST') {
        if (!(b as { acknowledged?: unknown }).acknowledged) return res({ ok: false, code: 'not_acknowledged', error: 'show the owner', remote_user: 'dev', notice: NOTICE.replace('{user}', 'dev') }, 400)
        return res({ ok: true, job_id: 'cd34cd34cd34', remote_user: 'dev', preflight: { ok: false, platform: 'Linux', arch: 'aarch64', code: 'no_node', missing: ['Install Node.js 20 or newer.'] } }, 201)
      }
      if (u.endsWith('/api/hosts/attached/cd34cd34cd34/check') && m === 'POST') { checks++; return res({ ok: false, code: 'ssh_failed', error: 'ssh could not connect to the host.' }, 409) }
      return null
    })
    renderPage()
    await screen.findByRole('button', { name: /^build-1/ })
    fireEvent.click(screen.getByRole('button', { name: 'Add host' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add host' }))
    fireEvent.click(dialog.getByRole('radio', { name: 'Existing machine' }))
    const d = within(await screen.findByRole('dialog', { name: 'Add host' }))
    fireEvent.change(d.getByTestId('fleet-attach-destination'), { target: { value: 'dev@box.example.com' } })
    fireEvent.blur(d.getByTestId('fleet-attach-destination'))
    await waitFor(() => expect(d.getByTestId('fleet-attach-submit')).toBeEnabled())
    fireEvent.click(d.getByTestId('fleet-attach-submit'))
    await waitFor(() => expect(screen.getByText('Machine attached; it cannot run pods yet')).toBeInTheDocument())
    expect(screen.queryByText('Launch started (~10 min)')).toBeNull()
    fireEvent.click(d.getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(checks).toBe(1))
    // The failed check is shown under the attached machine, which stays.
    expect(await d.findByTestId('fleet-attach-error')).toHaveTextContent('ssh could not connect to the host.')
    expect(d.getByTestId('fleet-attach-preflight')).toHaveTextContent('Cannot run pods')
  })
})
