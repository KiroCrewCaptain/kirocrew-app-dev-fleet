/**
 * What a lane row and a host view may add (a launch step's sub-phase, what a lane bills,
 * each size's machine, what a failed removal may have left, how long a pod's status read
 * is kept), each read by presence: every case runs with the field and without it, and
 * without it the page reads as it did.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { screen, waitFor, fireEvent, within } from '@testing-library/react'
import { renderWithProviders } from './helpers'

import DevFleetPage, { __resetDevFleetNoticesForTests } from '../src/DevFleetPage'
import { parseHosts } from '../src/devFleetHosts'
import { CATALOGS } from '../src/i18n'

type Body = Record<string, unknown> | unknown[] | null
type Call = { url: string; method: string; body: unknown }
type Handler = (u: string, method: string, body: unknown) => Response | null

const res = (body: Body, status = 200) => new Response(JSON.stringify(body), { status })
const nowSec = () => Math.floor(Date.now() / 1000)
const JOB = 'a1b2c3d4e5f6'
const HOSTS_URL = '/api/apps/dev-fleet/hosts'
const HOST_POD_URL = '/api/apps/dev-fleet/host-pod'
const PROFILES_URL = '/api/apps/dev-fleet/aws-profiles?registered=1'
const FORGET_URL = `/api/cloud/launch/${JOB}/forget`

const MAIN = { name: 'main', is_main: true, running: false, has_dist: true, behind: 0, branch: 'main', is_live: true, path: '/w/main' }
const FLEET = { base_branch: 'main', worktrees: [MAIN, { name: 'feat-a', is_main: false, running: false, has_dist: true, behind: 0, branch: 'feat/feat-a', path: '/w/feat-a', last_updated_at: nowSec() }] }

const host = (over: Record<string, unknown> = {}) => ({
  id: JOB, job_id: JOB, kind: 'aws_lightsail', provider_id: 'aws_lightsail', name: 'build-1', profile: 'default',
  region: 'us-east-1', size_key: 'light', status: 'done', live: true, error: '', steps: [],
  expires_at: nowSec() + 3600, pod_names: [], pods: 0, sign_in: 'skip', signin_failed: false, carries_pods: true, bills: true, ...over,
})
const BILLING = ['instance', 'run_command', 'session']
const SHAPES = { light: { machine: 'xlarge_3_0', vcpu: 4, memory_gb: 16 } }
const lane = (over: Record<string, unknown> = {}) => ({
  id: 'aws_lightsail', kind: 'lightsail', label: 'Lightsail in your own account', short_label: 'Lightsail', profile: { kind: 'aws_profile' },
  api_key_sign_in: false, carries_pods: true, bills: true, sizes: ['light'], default_size: 'light', ...over,
})
const EC2 = { id: 'aws_ec2', kind: 'ec2', label: 'AWS EC2 in your own account', short_label: 'EC2', profile: { kind: 'aws_profile' },
  api_key_sign_in: false, carries_pods: true, bills: true, sizes: ['light'], default_size: 'light' }
const hostsBody = (hosts: unknown[], providers: unknown[] = [lane()]) => ({
  hosts: [{ id: 'local', job_id: '', kind: 'local', name: 'This computer', status: 'online', live: true, steps: [], pod_names: [] }, ...hosts],
  providers,
  limits: { max_live_per_app: 2, lifetime_hours: 4, sizes: ['light'], live: hosts.length, max_pods_per_host: 3, has_saved_key: false },
  capabilities: { launch: true, register_profile: false, ssh: false, systems: ['linux'], remote_pods: true, api_key_sign_in: false },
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
const listing = (body: () => unknown, extra?: Handler): Handler => (u, m, b) =>
  extra?.(u, m, b) ?? (u.endsWith(HOSTS_URL) && m === 'GET' ? res(body() as Body) : null)

const renderPage = () => renderWithProviders(<DevFleetPage />)
const openAdd = async () => {
  await screen.findByRole('button', { name: /^build-1/ })
  fireEvent.click(screen.getByRole('button', { name: 'Add host' }))
  return within(await screen.findByRole('dialog', { name: 'Add host' }))
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.useFakeTimers({ shouldAdvanceTime: true })
  __resetDevFleetNoticesForTests()
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('a launch step\'s sub-phase', () => {
  const launching = (detail?: string) => host({
    status: 'running', live: false, created_at: nowSec() - 6 * 60,
    steps: [{ key: 'preflight', label: 'Preflight', state: 'done' }, { key: 'provision', label: 'Provisioning', state: 'active', ...(detail ? { detail } : {}) }],
  })

  it('shows the sub-phase Kiro Crew sends in place of the step name', async () => {
    install(listing(() => hostsBody([launching('Installing Kiro Crew on the host (about 10 minutes)')])))
    renderPage()
    expect(await screen.findByTestId(`fleet-host-line-${JOB}`)).toHaveTextContent(/^Starting: Installing Kiro Crew on the host \(about 10 minutes\), 6 min$/)
  })

  it('without one, shows the step name as before', async () => {
    install(listing(() => hostsBody([launching()])))
    renderPage()
    expect(await screen.findByTestId(`fleet-host-line-${JOB}`)).toHaveTextContent(/^Starting: Provisioning, 6 min$/)
  })
})

describe('what a lane bills and each size\'s machine', () => {
  it('lists what the lane bills as its row says, and each size with its vCPUs and memory', async () => {
    install(listing(() => hostsBody([host()], [lane({ billing: BILLING, shapes: SHAPES })])))
    renderPage()
    const dialog = await openAdd()
    const limits = dialog.getByTestId('fleet-host-limits')
    expect(limits).toHaveTextContent(/^Billed: instance, run command, session · 1 of 2 · removed after 4 h$/)
    const size = dialog.getByRole('radio', { name: 'light · 4 vCPU · 16 GB' })
    expect(size).toBeChecked()
    expect(size.closest('label')).toHaveAttribute('title', 'xlarge_3_0')
  })

  it('a lane that bills nothing by its row says nothing about billing', async () => {
    install(listing(() => hostsBody([host()], [lane({ billing: [], bills: false })])))
    renderPage()
    const dialog = await openAdd()
    expect(dialog.getByTestId('fleet-host-limits')).not.toHaveTextContent(/Billed/)
  })

  it('without billing or shapes, keeps the one sentence and the bare size name', async () => {
    install(listing(() => hostsBody([host()])))
    renderPage()
    const dialog = await openAdd()
    expect(dialog.getByTestId('fleet-host-limits')).toHaveTextContent(/^Billed machine in your account · 1 of 2 · removed after 4 h$/)
    expect(dialog.getByRole('radio', { name: 'light' })).toBeChecked()
    expect(dialog.getByRole('radio', { name: 'light' }).closest('label')).not.toHaveAttribute('title')
  })

  it('names the lane control apart from the kind of host', async () => {
    const attach = { id: 'ssh_attach', kind: 'ssh_attach', label: 'A machine you already have (SSH)', short_label: 'SSH', carries_pods: true, bills: false,
      sizes: [], default_size: '', attach: true, removal: 'detach', notice: 'A pod there runs as {user}.' }
    install(listing(() => hostsBody([host()], [lane(), EC2, attach])))
    renderPage()
    const dialog = await openAdd()
    expect(dialog.getAllByText('Kind of host')).toHaveLength(1)
    expect(dialog.getAllByText('Provider')).toHaveLength(1)
    expect(dialog.getByRole('group', { name: 'Provider' })).toContainElement(dialog.getByRole('radio', { name: 'EC2' }))
  })
})

describe('what a failed removal may have left', () => {
  const MAY_REMAIN = {
    region: 'us-east-1', lightsail_instance: 'kc-app-x', managed_node: 'mi-0abc',
    delete_by_hand: 'In the Lightsail console, Region us-east-1, delete the instance kc-app-x.',
  }
  const failing = (over: Record<string, unknown> = {}) => host({
    removing: true, removal_failures: 2, removal_requested_at: nowSec() - 900, error_detail: 'the instance did not delete',
    forget_allowed_at: nowSec() - 300, ...over,
  })

  it('the Forget confirm names each one, then Kiro Crew\'s sentence; the panel keeps them when the answer names none', async () => {
    let listed: unknown[] = [failing({ may_remain: MAY_REMAIN })]
    install(listing(() => hostsBody(listed), (u, m) => {
      if (u.endsWith(FORGET_URL) && m === 'POST') { listed = []; return res({ forgotten: true, may_remain: {} }) }
      return null
    }))
    renderPage()
    fireEvent.click(await screen.findByTestId(`fleet-host-forget-${JOB}`))
    const dialog = within(await screen.findByRole('dialog', { name: 'Forget' }))
    expect(dialog.getByText('These may still cost money.')).toBeInTheDocument()
    const names = 'region: us-east-1\nlightsail_instance: kc-app-x\nmanaged_node: mi-0abc\nIn the Lightsail console, Region us-east-1, delete the instance kc-app-x.'
    expect(dialog.getByTestId('fleet-forget-may-remain').textContent).toBe(names)
    fireEvent.click(dialog.getByRole('button', { name: 'Forget' }))
    expect((await screen.findByTestId('fleet-host-may-remain')).textContent).toBe(names)
  })

  it('without may_remain the confirm says only the one sentence', async () => {
    install(listing(() => hostsBody([failing()])))
    renderPage()
    fireEvent.click(await screen.findByTestId(`fleet-host-forget-${JOB}`))
    const dialog = within(await screen.findByRole('dialog', { name: 'Forget' }))
    expect(dialog.getByText('These may still cost money.')).toBeInTheDocument()
    expect(dialog.queryByTestId('fleet-forget-may-remain')).toBeNull()
  })

  it('reads the names in the order the backend sends, and none from an empty or missing value', () => {
    const state = parseHosts(hostsBody([failing({ may_remain: MAY_REMAIN }), failing({ id: 'b2', job_id: 'b2', may_remain: {} }), failing({ id: 'c3', job_id: 'c3' })]))
    if (!state.available) throw new Error('not available')
    expect(state.hosts[1].mayRemain.map(([k]) => k)).toEqual(['region', 'lightsail_instance', 'managed_node', 'delete_by_hand'])
    expect([state.hosts[2].mayRemain, state.hosts[3].mayRemain]).toEqual([[], []])
  })
})

describe('a pod\'s first status read on a lane that keeps its reads', () => {
  const held = (providers: unknown[]) => install((u, m, b) => {
    if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host({ pod_names: ['feat-a'], pods: 1 })], providers))
    // The first status read is still on its way.
    if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') return new Promise<Response>(() => {}) as unknown as Response
    return null
  })

  it('says it waits, and at most how long, from the lane\'s status_cache_secs', async () => {
    held([lane({ status_cache_secs: 600 })])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    const reading = await screen.findByTestId('fleet-remote-reading-feat-a')
    expect(reading).toHaveTextContent(/^Reading\u2264 10 min$/)
  })

  it('without it, says only Reading', async () => {
    held([lane()])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    const reading = await screen.findByTestId('fleet-remote-reading-feat-a')
    expect(reading).toHaveTextContent(/^Reading$/)
    expect(screen.queryByTestId('fleet-remote-reading-up-to-feat-a')).toBeNull()
  })
})

describe('a host that is up but not signed in', () => {
  it('keeps when it goes in view, ahead of the reason', async () => {
    install(listing(() => hostsBody([host({
      sign_in: 'api_key', signin_failed: true, error: 'The host refused the key: its Kiro Crew is too old, so it cannot take a key at all.',
      steps: [{ key: 'signin', label: 'Sign in', state: 'failed' }],
    })])))
    renderPage()
    const line = await screen.findByTestId(`fleet-host-line-${JOB}`)
    expect(line).toHaveTextContent(/^Up, not signed in · removed in (59m|1h) · The host refused the key/)
  })
})

describe('owner text names no developer tool', () => {
  // A tool name an agent calls (`pod_host_ls`, `pod_up`) or the App Kit's `ctx.*` is no
  // instruction an owner can follow; the page says what to do in plain words.
  const TOOL = /\bpod_[a-z_]+\b|\bctx\.[a-z]/
  const flat = (tree: Record<string, unknown>, out: string[] = []): string[] => {
    for (const v of Object.values(tree)) {
      if (typeof v === 'string') out.push(v)
      else if (v && typeof v === 'object') flat(v as Record<string, unknown>, out)
    }
    return out
  }
  for (const [locale, catalog] of Object.entries(CATALOGS)) {
    it(`in ${locale}`, () => {
      expect(flat(catalog as Record<string, unknown>).filter((s) => TOOL.test(s))).toEqual([])
    })
  }
})

describe('a failed launch\'s Details', () => {
  // Kiro Crew's job for a launch an explicit Deny refused: its own sentence in `error`,
  // the provider's whole line in `error_detail`.
  const OWNER = 'lightsail:CreateInstances failed: a Deny statement refused `lightsail:TagResource`; a grant does not lift it, '
    + "so find that statement in the policies of this AWS profile's principal and retry. Nothing was created in the cloud, so nothing is billing."
  const PROVIDER = 'aws: [ERROR]: An error occurred (AccessDeniedException) when calling the CreateInstances operation: '
    + 'not authorized to perform: lightsail:TagResource with an explicit deny in an identity-based policy'
  const denied = (over: Record<string, unknown> = {}) => host({
    status: 'failed', live: false, created_nothing: true, error: OWNER, error_detail: PROVIDER, error_source: 'launch',
    steps: [{ key: 'provision', label: 'Provisioning', state: 'failed', detail: OWNER }], ...over,
  })

  it('shows Kiro Crew\'s sentence first and the provider\'s line under it', async () => {
    install(listing(() => hostsBody([denied()])))
    renderPage()
    const details = await screen.findByTestId(`fleet-host-details-${JOB}`)
    expect(details.querySelector('pre')?.textContent).toBe(`${OWNER}\n\n${PROVIDER}`)
  })

  it('without a provider line, or with the same text twice, shows the sentence once', async () => {
    install(listing(() => hostsBody([denied({ error_detail: '' }), denied({ id: 'b2', job_id: 'b2', error_detail: OWNER })])))
    renderPage()
    expect((await screen.findByTestId(`fleet-host-details-${JOB}`)).querySelector('pre')?.textContent).toBe(OWNER)
    expect(screen.getByTestId('fleet-host-details-b2').querySelector('pre')?.textContent).toBe(OWNER)
  })
})

describe('a pod on a launched host', () => {
  const up = (over: Record<string, unknown> = {}) => ({
    ok: true, host: JOB, name: 'feat-a', status: 'up', health: 200, phase: 'up', commit: '0123456789abcdef', error: '', in_flight: false, ...over,
  })
  const withPod = (pod: Record<string, unknown>, limits: Record<string, unknown> = {}) => install((u, m, b) => {
    if (u.endsWith(HOSTS_URL) && m === 'GET') {
      const body = hostsBody([host({ pod_names: ['feat-a'], pods: 1 })])
      return res({ ...body, limits: { ...body.limits, ...limits } })
    }
    if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') return res(pod)
    if (u.includes('/worktree?name=feat-a') && m === 'GET') return res({ name: 'feat-a', pod_running: false, disk_mb: 693 })
    return null
  })
  const row = () => within(screen.getByTestId('fleet-row-feat-a'))
  const expand = async () => {
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    await screen.findByTestId('fleet-row-feat-a')
    fireEvent.click(row().getByRole('button', { name: 'Expand' }))
    await row().findByText(/^Disk/)
  }

  it('names its port on the host in the expanded row when Kiro Crew says it', async () => {
    withPod(up({ port: 8003 }))
    renderPage()
    await expand()
    await waitFor(() => expect(screen.getByTestId('fleet-pod-port-feat-a')).toHaveTextContent(/^Pod: running on :8003$/))
  })

  it('with no port shows no port line, never a placeholder', async () => {
    withPod(up())
    renderPage()
    await expand()
    expect(screen.queryByTestId('fleet-pod-port-feat-a')).toBeNull()
    expect(row().queryByText(/:\?/)).toBeNull()
  })

  it('shows how it signed in when Kiro Crew says', async () => {
    withPod(up({ sign_in: 'api_key' }), { has_saved_pod_key: true })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    expect(await screen.findByTestId('fleet-sign-in-mode-feat-a')).toHaveTextContent(/^API key$/)
  })

  it('reads as signed out when it reports no sign-in while a key is saved for pods', async () => {
    withPod(up({ sign_in: null, sign_in_problem: null }), { has_saved_pod_key: true })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    const chip = await screen.findByTestId('fleet-sign-in-mode-feat-a')
    expect(chip).toHaveTextContent(/^Signed out$/)
    expect(chip).toHaveAttribute('data-tone', 'warn')
  })

  it('says nothing of a sign-in when none is reported and no key is saved for pods', async () => {
    withPod(up({ sign_in: null, sign_in_problem: null }), { has_saved_pod_key: false })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    await waitFor(() => expect(row().queryByTestId('fleet-remote-reading-feat-a')).toBeNull())
    expect(screen.queryByTestId('fleet-sign-in-mode-feat-a')).toBeNull()
  })
})
