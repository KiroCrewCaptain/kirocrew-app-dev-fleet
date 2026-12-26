/**
 * The page's layout: a hosts rail on the left; on the right the main checkout
 * strip, "Pods on <host>" and "Branches". Rows are filed by stage and lead with
 * the one action their stage needs. Hosts come from Dev Fleet's gateway routes
 * (over Kiro Crew's `ctx.hosts`) and pod sign-in from Kiro Crew's own
 * `/api/pods/sign-in`; both are faked here with those contracts, as is a
 * gateway without them (only this computer, dialogs that say what is missing).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { screen, waitFor, fireEvent, within } from '@testing-library/react'
import { renderWithProviders } from './helpers'

import DevFleetPage, { __resetDevFleetNoticesForTests } from '../src/DevFleetPage'
import { stubLocale } from './stubs/app-sdk'

type Body = Record<string, unknown> | unknown[] | null
type Call = { url: string; method: string; body: unknown }
type Handler = (u: string, method: string, body: unknown) => Response | null

const res = (body: Body, status = 200) => new Response(JSON.stringify(body), { status })
const notFound = () => new Response('404: Not Found', { status: 404 })
const nowSec = () => Math.floor(Date.now() / 1000)

const MAIN = { name: 'main', is_main: true, running: false, has_dist: true, behind: 0, branch: 'main', is_live: true, path: '/w/main' }
const row = (name: string, over: Record<string, unknown> = {}) => ({
  name, is_main: false, running: false, has_dist: true, behind: 0, branch: 'feat/' + name, path: '/w/' + name,
  last_updated_at: nowSec(), ...over,
})
const RUNNING = row('pod-a', { running: true, health: 200, port: 7781 })
const READY = row('ready-b')
const NOT_BUILT = row('raw-c', { has_dist: false })
const MERGED = row('done-d', { pr: { number: 9, state: 'MERGED', url: 'https://example.invalid/pr/9' } })
const FLEET = { base_branch: 'main', worktrees: [MAIN, MERGED, NOT_BUILT, READY, RUNNING] }

const BUILD = {
  id: 'a1b2c3d4e5f6', job_id: 'a1b2c3d4e5f6', kind: 'aws_ec2', provider_id: 'aws_ec2', name: 'build-1',
  profile: 'default', region: 'us-east-1', size_key: 'light', status: 'running', live: true, error: '', pods: 0,
  steps: [{ key: 'preflight', label: 'Preflight', state: 'done' }, { key: 'provision', label: 'Provisioning', state: 'active' }],
  expires_at: nowSec() + 4 * 3600, carries_pods: true, bills: true,
}
const BROKEN = { ...BUILD, id: 'ffff00001111', job_id: 'ffff00001111', name: 'broken-1', status: 'failed', live: false, steps: [], error: 'the stack did not create' }
const HOSTS = {
  hosts: [{ id: 'local', job_id: '', kind: 'local', name: 'This computer', status: 'online', live: true, steps: [] }, BUILD, BROKEN],
  providers: [
    { id: 'aws_ec2', kind: 'ec2', label: 'New EC2 machine' },
    { id: 'edition_lane', kind: 'edition', label: 'New edition machine' },
  ],
  limits: { max_live_per_app: 2, lifetime_hours: 4, sizes: ['light', 'light-x86'], live: 1 },
  capabilities: { launch: true, register_profile: true, ssh: false, systems: ['linux'], remote_pods: false },
  unavailable: null,
}
/** A gateway whose Kiro Crew has no `ctx.hosts`: this computer alone, and why. */
const HOSTS_NO_SEAM = {
  hosts: [HOSTS.hosts[0]], providers: [], limits: null,
  capabilities: { launch: false, register_profile: false, ssh: false, systems: ['linux'], remote_pods: false },
  unavailable: { code: 'hosts_need_newer_kiro_crew', error: 'Adding hosts needs a newer Kiro Crew.' },
}
const HOSTS_URL = '/api/apps/dev-fleet/hosts'
/** The owner's registered AWS profiles: Add host reads them when it opens, never the rail. */
const PROFILES = [{ name: 'default', region: 'us-east-1', default: true }, { name: 'e2e', region: 'eu-west-1', default: false }]
const REGISTERED_URL = '/api/apps/dev-fleet/aws-profiles?registered=1'
const SIGN_IN_URL = '/api/pods/sign-in'

/** A fetch double that records every call. `handler` answers first; the
 *  fleet and disk reads have defaults; the hosts and sign-in routes 404. */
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
    if (u.includes('/disk')) return Promise.resolve(res({ total_mb: 51200 }))
    if (u.endsWith('/hosts') || u.endsWith('/sign-in')) return Promise.resolve(notFound())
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

beforeEach(() => {
  vi.restoreAllMocks()
  vi.useFakeTimers({ shouldAdvanceTime: true })
  __resetDevFleetNoticesForTests()
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('rows by stage', () => {
  it('lists running pods under "Pods on this computer" and every other branch under "Branches", in stage order', async () => {
    install()
    renderPage()
    await waitFor(() => expect(screen.getByText('pod-a')).toBeInTheDocument())
    const pods = section(/^Pods on this computer/)
    expect(pods.getByText('pod-a')).toBeInTheDocument()
    expect(pods.queryByText('ready-b')).toBeNull()
    const branches = section(/^Branches/)
    const names = branches.getAllByRole('listitem').map((li) => li.getAttribute('data-testid'))
    expect(names).toEqual(['fleet-row-ready-b', 'fleet-row-raw-c', 'fleet-row-done-d'])
    expect(rowOf('ready-b')).toHaveAttribute('data-stage', 'ready')
    expect(rowOf('raw-c')).toHaveAttribute('data-stage', 'not_built')
    expect(rowOf('done-d')).toHaveAttribute('data-stage', 'merged')
    expect(within(rowOf('pod-a')).getByText('Running')).toBeInTheDocument()
    expect(within(rowOf('done-d')).getByText('Merged')).toBeInTheDocument()
    // The main checkout is its own strip, never a row.
    expect(within(screen.getByTestId('fleet-main-strip')).getByText('Pull+Build')).toBeInTheDocument()
    expect(screen.queryByTestId('fleet-row-main')).toBeNull()
    // The summary counts each stage.
    expect(screen.getByTestId('fleet-count-running')).toHaveTextContent(/^Running 1$/)
    expect(screen.getByTestId('fleet-count-merged')).toHaveTextContent(/^Merged 1$/)
  })

  it('says so when no pod runs, and when the filter matches nothing', async () => {
    install((u) => (u.includes('/fleet') ? res({ base_branch: 'main', worktrees: [MAIN, READY] }) : null))
    renderPage()
    await waitFor(() => expect(screen.getByText('ready-b')).toBeInTheDocument())
    expect(section(/^Pods on this computer/).getByText('No pod running.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Filter worktrees'), { target: { value: 'zzz' } })
    expect(section(/^Branches/).getByText('No match')).toBeInTheDocument()
  })

  it('marks an unhealthy pod', async () => {
    install((u) => (u.includes('/fleet') ? res({ worktrees: [MAIN, { ...RUNNING, health: 500 }] }) : null))
    renderPage()
    await waitFor(() => expect(screen.getByText('pod-a')).toBeInTheDocument())
    const stage = within(rowOf('pod-a')).getByText('Unhealthy')
    expect(stage).toHaveAttribute('title', 'Running, failing health check')
  })
})

describe('primary action per stage', () => {
  it('leads with Open, Start pod, Provision and Remove', async () => {
    install()
    renderPage()
    await waitFor(() => expect(screen.getByText('pod-a')).toBeInTheDocument())
    const first = (name: string) => within(rowOf(name)).getAllByRole('button').filter((b) => b.getAttribute('aria-label') !== 'Expand')[0]
    expect(first('pod-a')).toHaveTextContent('Open')
    expect(first('ready-b')).toHaveTextContent('Start pod')
    expect(first('raw-c')).toHaveTextContent('Provision')
    expect(first('done-d')).toHaveTextContent('Remove')
  })

  it('starts a pod from a ready row', async () => {
    const calls = install((u, m) => (u.includes('/pod-up') && m === 'POST' ? res({ ok: true }) : null))
    renderPage()
    await waitFor(() => expect(screen.getByText('ready-b')).toBeInTheDocument())
    fireEvent.click(within(rowOf('ready-b')).getByRole('button', { name: 'Start pod' }))
    await waitFor(() => expect(screen.getByText('Pod up: ready-b')).toBeInTheDocument())
    expect(calls.find((c) => c.url.includes('/pod-up'))?.body).toEqual({ name: 'ready-b' })
  })

  it('removes a merged row after reading its detail and confirming', async () => {
    const calls = install((u, m) => {
      if (u.includes('/worktree?name=done-d')) return res({ name: 'done-d', shipped: true })
      if (u.includes('/worktree/remove') && m === 'POST') return res({ ok: true })
      return null
    })
    renderPage()
    await waitFor(() => expect(screen.getByText('done-d')).toBeInTheDocument())
    fireEvent.click(within(rowOf('done-d')).getByRole('button', { name: 'Remove' }))
    const dialog = await screen.findByRole('dialog', { name: 'Remove “done-d”?' })
    expect(dialog).toHaveTextContent('PR merged: safe to remove. Cannot be undone.')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(calls.some((c) => c.url.includes('/worktree/remove'))).toBe(true))
    expect(calls.find((c) => c.url.includes('/worktree/remove'))?.body).toMatchObject({ name: 'done-d', force: false })
  })

  it('keeps Remove in the menu of a row that is not merged', async () => {
    install()
    renderPage()
    await waitFor(() => expect(screen.getByText('ready-b')).toBeInTheDocument())
    fireEvent.click(within(rowOf('ready-b')).getByLabelText('More actions'))
    const menu = within(await screen.findByRole('menu'))
    expect(menu.getByText('Remove')).toBeInTheDocument()
    expect(menu.queryByText('Start pod')).toBeNull()
  })
})

describe('hosts and sign-in on a gateway without them', () => {
  it('shows only this computer, with its pod count', async () => {
    install()
    renderPage()
    await waitFor(() => expect(screen.getByText('pod-a')).toBeInTheDocument())
    const rail = within(screen.getByTestId('fleet-host-rail'))
    await waitFor(() => expect(rail.getByRole('button', { name: /^This computer(?!')/ })).toHaveAttribute('aria-pressed', 'true'))
    expect(rail.getByRole('button', { name: /^This computer(?!')/ })).toHaveTextContent('1 pod')
    expect(rail.getAllByRole('listitem')).toHaveLength(1)
    expect(rail.getByTestId('fleet-sign-in-open')).toHaveTextContent('Set up')
    expect(screen.queryByTestId('fleet-hosts-error')).toBeNull()
  })

  it('opens Add host with its action disabled and a one-line reason', async () => {
    install()
    renderPage()
    await waitFor(() => expect(screen.getByText('pod-a')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Add host' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add host' }))
    expect(dialog.getByTestId('fleet-needs-newer')).toHaveTextContent('Hosts need a newer Kiro Crew')
    expect(dialog.queryAllByRole('radio')).toHaveLength(0)
    expect(dialog.getByRole('button', { name: 'Add host' })).toBeDisabled()
  })

  it("says the gateway's own reason when its Kiro Crew has no hosts seam", async () => {
    install((u, m) => (u.endsWith(HOSTS_URL) && m === 'GET' ? res(HOSTS_NO_SEAM) : null))
    renderPage()
    await waitFor(() => expect(screen.getByText('pod-a')).toBeInTheDocument())
    expect(within(screen.getByTestId('fleet-host-rail')).getAllByRole('listitem')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Add host' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add host' }))
    expect(dialog.getByTestId('fleet-needs-newer')).toHaveTextContent('Adding hosts needs a newer Kiro Crew.')
    expect(dialog.getByRole('button', { name: 'Add host' })).toBeDisabled()
  })

  it('opens Pod sign-in with Save disabled and a one-line reason', async () => {
    install()
    renderPage()
    await waitFor(() => expect(screen.getByText('pod-a')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('fleet-sign-in-open'))
    const dialog = within(await screen.findByRole('dialog', { name: 'Pod sign-in' }))
    expect(dialog.getByTestId('fleet-needs-newer')).toHaveTextContent('Needs a newer Kiro Crew')
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()
    fireEvent.click(dialog.getByRole('radio', { name: 'Kiro API key' }))
    expect(dialog.getByLabelText('API key')).toBeDisabled()
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('asks to approve the new access when the grant does not cover a route yet', async () => {
    const refused = Object.assign(new Error('[app-sdk] not permitted'), { name: 'AppApiPermissionError' })
    install((u) => {
      if (u.endsWith(HOSTS_URL) || u.endsWith(SIGN_IN_URL)) throw refused
      return null
    })
    renderPage()
    await waitFor(() => expect(screen.getByText('pod-a')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('fleet-sign-in-open'))
    const dialog = within(await screen.findByRole('dialog', { name: 'Pod sign-in' }))
    expect(dialog.getByTestId('fleet-needs-newer')).toHaveTextContent("Approve Dev Fleet's new access in Apps.")
  })

  it('reads a 200 that is not the hosts shape as not available', async () => {
    install((u) => (u.endsWith(HOSTS_URL) || u.endsWith(SIGN_IN_URL) ? res({}) : null))
    renderPage()
    await waitFor(() => expect(screen.getByText('pod-a')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Add host' }))
    expect(await screen.findByTestId('fleet-needs-newer')).toBeInTheDocument()
  })

  it('names a failed hosts read in the rail instead of hiding it', async () => {
    install((u) => (u.endsWith(HOSTS_URL) ? res({ error: 'hosts store unreadable' }, 500) : null))
    renderPage()
    const notice = await screen.findByTestId('fleet-hosts-error', undefined, { timeout: 4000 })
    expect(notice).toHaveTextContent('hosts store unreadable')
  })
})

describe('hosts once the gateway serves them', () => {
  const withHosts = (extra?: Handler, hosts: unknown = HOSTS): Handler => (u, m, b) => {
    const custom = extra?.(u, m, b)
    if (custom) return custom
    if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hosts as Body)
    if (u.endsWith(REGISTERED_URL) && m === 'GET') return res({ ok: true, registered: PROFILES })
    if (u.endsWith(SIGN_IN_URL) && m === 'GET') return res({ mode: 'host', has_key: false })
    return null
  }
  const openAddHost = async () => {
    await screen.findByRole('button', { name: /^build-1/ })
    fireEvent.click(screen.getByRole('button', { name: 'Add host' }))
    return within(await screen.findByRole('dialog', { name: 'Add host' }))
  }

  it("reads the gateway's own routes, not the backend's", async () => {
    const calls = install(withHosts())
    renderPage()
    await screen.findByRole('button', { name: /^build-1/ })
    expect(calls.map((c) => c.url)).toContain(HOSTS_URL)
    expect(calls.some((c) => c.url.startsWith('/apps/dev-fleet/api/hosts'))).toBe(false)
    // The rail reads no AWS profile: Add host reads them when it opens.
    expect(calls.some((c) => c.url.includes('/aws-profiles'))).toBe(false)
  })

  it("shows each host's launch step, its error, and the chosen host's pods", async () => {
    install(withHosts())
    renderPage()
    const remote = await screen.findByRole('button', { name: /^build-1/ })
    // Its state is read out, not only coloured: the step a launch is on.
    expect(remote).toHaveTextContent('Starting: Provisioning')
    expect(screen.getByTestId('fleet-host-ffff00001111')).toHaveAttribute('data-phase', 'failed')
    expect(screen.getByRole('button', { name: /^broken-1/ })).toHaveTextContent('Failed · the stack did not create')
    fireEvent.click(remote)
    expect(remote).toHaveAttribute('aria-pressed', 'true')
    // No pod runs on another host yet, so all of them are on this computer.
    expect(section(/^Pods on build-1/).getByText('No pod running.')).toBeInTheDocument()
    expect(section(/^Branches/).getByText('pod-a')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^This computer(?!')/ }))
    expect(section(/^Pods on this computer/).getByText('pod-a')).toBeInTheDocument()
  })

  it('says a removal deletes the machine, and removes it by job id', async () => {
    const calls = install(withHosts((u, m) => (u.endsWith('/hosts/remove') && m === 'POST' ? res({ ok: true, host: BUILD }) : null)))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Remove host build-1' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Remove “build-1”?' }))
    expect(dialog.getByText('Deletes the machine and all on it. Cannot be undone.')).toBeInTheDocument()
    fireEvent.click(dialog.getByRole('button', { name: 'Delete machine' }))
    await waitFor(() => expect(screen.getByText('Removing build-1')).toBeInTheDocument())
    const removal = calls.filter((c) => c.method === 'POST' && c.url.endsWith('/hosts/remove'))
    expect(removal.map((c) => [c.url, c.body])).toEqual([['/api/apps/dev-fleet/hosts/remove', { job_id: 'a1b2c3d4e5f6' }]])
  })

  it('launches a host from a provider, a profile, a size and a lifetime, with the limits shown', async () => {
    const calls = install(withHosts((u, m) => (u.endsWith(HOSTS_URL) && m === 'POST' ? res({ ok: true, host: BUILD }) : null)))
    renderPage()
    const dialog = await openAddHost()
    // One option per provider Kiro Crew offers; no machine you already have (no seam for it yet).
    expect(dialog.getAllByRole('radio', { name: /New EC2 machine|New edition machine/ })).toHaveLength(2)
    expect(dialog.queryByRole('radio', { name: /already have/ })).toBeNull()
    expect(dialog.getByRole('radio', { name: 'New EC2 machine' })).toBeChecked()
    // The risk and the limits, as one line.
    expect(dialog.getByTestId('fleet-host-limits')).toHaveTextContent('Billed machine in your account · 1 of 2 · removed after 4 h')
    // The default profile is chosen first, once the dialog has read them; the sizes are the owner's own keys.
    await waitFor(() => expect(dialog.getByLabelText('AWS profile')).toHaveValue('default'))
    expect(dialog.getByLabelText('Region')).toHaveValue('us-east-1')
    expect(calls.filter((c) => c.url.endsWith(REGISTERED_URL))).toHaveLength(1)
    fireEvent.change(dialog.getByLabelText('AWS profile'), { target: { value: 'e2e' } })
    // The region follows the profile until the owner edits it.
    expect(dialog.getByLabelText('Region')).toHaveValue('eu-west-1')
    fireEvent.click(dialog.getByText('Options'))
    expect(dialog.getByRole('radio', { name: 'light' })).toBeChecked()
    fireEvent.click(dialog.getByRole('radio', { name: 'light-x86' }))
    fireEvent.change(dialog.getByLabelText('Name (optional)'), { target: { value: 'repro' } })
    expect(dialog.getByLabelText('Lifetime (hours)')).toHaveValue(4)
    fireEvent.change(dialog.getByLabelText('Lifetime (hours)'), { target: { value: '2' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    await waitFor(() => expect(screen.getByText('Launch started (~10 min)')).toBeInTheDocument())
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith(HOSTS_URL))?.body).toEqual({
      provider_id: 'aws_ec2', profile: 'e2e', region: 'eu-west-1', size_key: 'light-x86', label: 'repro', ttl_hours: 2,
    })
    expect(screen.queryByRole('dialog', { name: 'Add host' })).toBeNull()
  })

  it('renders another provider with no code of its own', async () => {
    const calls = install(withHosts((u, m) => (u.endsWith(HOSTS_URL) && m === 'POST' ? res({ ok: true, host: BUILD }) : null)))
    renderPage()
    const dialog = await openAddHost()
    await waitFor(() => expect(dialog.getByLabelText('AWS profile')).toHaveValue('default'))
    fireEvent.click(dialog.getByRole('radio', { name: 'New edition machine' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith(HOSTS_URL))).toBe(true))
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith(HOSTS_URL))?.body).toMatchObject({ provider_id: 'edition_lane', size_key: 'light' })
  })

  it('holds the launch at the host limit', async () => {
    // Two hosts on the rail that count, and Kiro Crew's count says so too.
    const second = { ...BUILD, id: '0a0a0a0a0a0a', job_id: '0a0a0a0a0a0a', name: 'build-2' }
    install(withHosts(undefined, { ...HOSTS, hosts: [...HOSTS.hosts, second], limits: { ...HOSTS.limits, live: 2 } }))
    renderPage()
    const dialog = await openAddHost()
    expect(dialog.getByTestId('fleet-host-limit-reached')).toHaveTextContent('Remove one first.')
    expect(dialog.getByRole('button', { name: 'Add host' })).toBeDisabled()
  })

  it("refuses a lifetime past the owner's limit before sending", async () => {
    const calls = install(withHosts())
    renderPage()
    const dialog = await openAddHost()
    fireEvent.change(dialog.getByLabelText('Lifetime (hours)'), { target: { value: '9' } })
    expect(dialog.getByRole('button', { name: 'Add host' })).toBeDisabled()
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith(HOSTS_URL))).toBe(false)
  })

  it("shows the gateway's refusal in the dialog", async () => {
    install(withHosts((u, m) => (u.endsWith(HOSTS_URL) && m === 'POST'
      ? res({ ok: false, code: 'launch_already_running', error: 'Another host launch is running on this gateway.' }, 409) : null)))
    renderPage()
    const dialog = await openAddHost()
    await waitFor(() => expect(dialog.getByLabelText('AWS profile')).toHaveValue('default'))
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    expect(await dialog.findByTestId('add-host-error')).toHaveTextContent('Another host launch is running on this gateway.')
  })

  it("registers a profile this computer has as part of Add host, then launches from it", async () => {
    const calls = install(withHosts((u, m) => {
      if (u.endsWith('/api/apps/dev-fleet/aws-profiles') && m === 'GET') return res({ ok: true, registered: PROFILES, unregistered: ['sandbox'] })
      if (u.endsWith('/api/apps/dev-fleet/aws-profiles') && m === 'POST') return res({ ok: true, name: 'sandbox', added: ['sandbox'], skipped: [] })
      if (u.endsWith(HOSTS_URL) && m === 'POST') return res({ ok: true, host: BUILD })
      return null
    }))
    renderPage()
    const dialog = await openAddHost()
    await waitFor(() => expect(dialog.getByLabelText('AWS profile')).toHaveValue('default'))
    // One select: the registered profiles, then this computer's other ones, marked new.
    const options = within(dialog.getByLabelText('AWS profile')).getAllByRole('option').map((o) => o.textContent)
    expect(options).toEqual(['default', 'e2e', 'sandbox (new)'])
    expect(dialog.queryByRole('button', { name: 'Register' })).toBeNull()
    expect(dialog.queryByTestId('fleet-no-profiles')).toBeNull()
    fireEvent.change(dialog.getByLabelText('AWS profile'), { target: { value: 'sandbox' } })
    expect(dialog.getByTestId('fleet-profile-new')).toHaveTextContent('new')
    fireEvent.change(dialog.getByLabelText('Region'), { target: { value: 'us-east-2' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    await waitFor(() => expect(screen.getByText('Launch started (~10 min)')).toBeInTheDocument())
    const posts = calls.filter((c) => c.method === 'POST' && (c.url.endsWith('/aws-profiles') || c.url.endsWith(HOSTS_URL)))
    expect(posts.map((c) => [c.url.split('/').pop(), c.body])).toEqual([
      ['aws-profiles', { name: 'sandbox', region: 'us-east-2' }],
      ['hosts', { provider_id: 'aws_ec2', profile: 'sandbox', region: 'us-east-2', size_key: 'light', label: '', ttl_hours: 4 }],
    ])
    expect(screen.getByText('Profile sandbox registered')).toBeInTheDocument()
  })

  it('says why a new profile could not be registered, under the select, and launches nothing', async () => {
    const calls = install(withHosts((u, m) => {
      if (u.endsWith('/api/apps/dev-fleet/aws-profiles') && m === 'GET') return res({ ok: true, registered: [], unregistered: ['sandbox'] })
      if (u.endsWith(REGISTERED_URL) && m === 'GET') return res({ ok: true, registered: [] })
      if (u.endsWith('/api/apps/dev-fleet/aws-profiles') && m === 'POST') {
        return res({ ok: false, code: 'unknown_profile', error: 'The AWS CLI on this computer does not report that profile. Run aws configure list-profiles.' }, 400)
      }
      return null
    }))
    renderPage()
    const dialog = await openAddHost()
    // The only profile there is: preselected.
    await waitFor(() => expect(dialog.getByLabelText('AWS profile')).toHaveValue('sandbox'))
    fireEvent.click(dialog.getByRole('button', { name: 'Add host' }))
    const why = await dialog.findByTestId('register-profile-error')
    expect(dialog.getByTestId('register-profile-error-reason-summary')).toHaveTextContent('The AWS CLI on this computer does not report that profile.')
    expect(within(why).getByTestId('register-profile-error-reason-details')).not.toHaveAttribute('open')
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith(HOSTS_URL))).toBe(false)
    expect(screen.getByRole('dialog', { name: 'Add host' })).toBeInTheDocument()
  })

  it('keeps Options closed with the defaults chosen, and shows them as one line', async () => {
    install(withHosts())
    renderPage()
    const dialog = await openAddHost()
    const options = dialog.getByTestId('fleet-host-options')
    expect(options).not.toHaveAttribute('open')
    expect(dialog.getByTestId('fleet-host-options-values')).toHaveTextContent(/^light · 4 h$/)
    fireEvent.change(dialog.getByLabelText('Name (optional)'), { target: { value: 'repro' } })
    expect(dialog.getByTestId('fleet-host-options-values')).toHaveTextContent(/^light · 4 h · repro$/)
  })

  it('offers no Start pod on a host that is still launching', async () => {
    install(withHosts())
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    expect(screen.getByTestId('fleet-host-not-ready')).toHaveTextContent('build-1 is not online yet.')
    expect(within(rowOf('ready-b')).queryByRole('button', { name: 'Start pod' })).toBeNull()
  })

  it('sends the chosen host with Start pod, and shows the one refusal', async () => {
    const online = { ...HOSTS, hosts: [HOSTS.hosts[0], { ...BUILD, status: 'done', steps: [] }, BROKEN] }
    const calls = install(withHosts((u, m) => (u.includes('/pod-up') && m === 'POST'
      ? res({ ok: false, code: 'remote_pods_need_newer_kiro_crew', error: 'Pods on another host need a newer Kiro Crew.' }, 501) : null), online))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    fireEvent.click(within(rowOf('ready-b')).getByRole('button', { name: 'Start pod' }))
    await waitFor(() => expect(screen.getByText('Pods on another host need a newer Kiro Crew.')).toBeInTheDocument())
    expect(calls.find((c) => c.url.includes('/pod-up'))?.body).toEqual({ name: 'ready-b', host: 'a1b2c3d4e5f6' })
  })
})

describe("pod sign-in on Kiro Crew's own route", () => {
  const signIn = (state: Record<string, unknown>, onPost?: (u: string, b: unknown) => Response | null): Handler => (u, m, b) => {
    if (u.endsWith(SIGN_IN_URL) && m === 'GET') return res(state)
    if (u.includes(SIGN_IN_URL) && m === 'POST') return onPost?.(u, b) ?? res({ ok: true, mode: 'host', has_key: false })
    return null
  }

  it('sends a new key straight to Kiro Crew, from a password field, and never shows it again', async () => {
    const calls = install(signIn({ mode: 'host', has_key: false }))
    renderPage()
    await waitFor(() => expect(screen.getByTestId('fleet-sign-in-open')).toHaveTextContent("This computer's sign-in"))
    fireEvent.click(screen.getByTestId('fleet-sign-in-open'))
    const dialog = within(await screen.findByRole('dialog', { name: 'Pod sign-in' }))
    expect(dialog.getByRole('radio', { name: "This computer's sign-in" })).toBeChecked()
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()
    fireEvent.click(dialog.getByRole('radio', { name: 'Kiro API key' }))
    const input = dialog.getByLabelText('API key') as HTMLInputElement
    expect(input.type).toBe('password')
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()
    fireEvent.change(input, { target: { value: 'ksk_test_value' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByText('Pod sign-in saved')).toBeInTheDocument())
    // The key goes to Kiro Crew's route and nowhere else: not to the app's
    // backend, not to its gateway routes.
    const carrying = calls.filter((c) => JSON.stringify(c.body ?? null).includes('ksk_test_value'))
    expect(carrying.map((c) => [c.method, c.url, c.body])).toEqual([['POST', SIGN_IN_URL, { mode: 'api_key', key: 'ksk_test_value' }]])
    expect(calls.some((c) => c.url.startsWith('/apps/dev-fleet/api') && c.url.includes('sign-in'))).toBe(false)
    expect(calls.some((c) => c.url.startsWith('/api/apps/dev-fleet') && c.url.includes('sign-in'))).toBe(false)
    expect(document.body.textContent).not.toContain('ksk_test_value')
  })

  it("shows Kiro Crew's refusal of a key without the key", async () => {
    install(signIn({ mode: 'host', has_key: false }, () => res({ error: 'That is not a Kiro API key.', code: 'invalid_key' }, 400)))
    renderPage()
    await waitFor(() => expect(screen.getByTestId('fleet-sign-in-open')).toHaveTextContent("This computer's sign-in"))
    fireEvent.click(screen.getByTestId('fleet-sign-in-open'))
    const dialog = within(await screen.findByRole('dialog', { name: 'Pod sign-in' }))
    fireEvent.click(dialog.getByRole('radio', { name: 'Kiro API key' }))
    fireEvent.change(dialog.getByLabelText('API key'), { target: { value: 'ksk_test_bad' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
    expect(await dialog.findByTestId('sign-in-error')).toHaveTextContent('That is not a Kiro API key.')
    expect(dialog.getByTestId('sign-in-error').textContent).not.toContain('ksk_test_bad')
  })

  it('offers Replace key and Remove key when a key is saved, and removes it on the remove route', async () => {
    const calls = install(signIn({ mode: 'api_key', has_key: true }))
    renderPage()
    await waitFor(() => expect(screen.getByTestId('fleet-sign-in-open')).toHaveTextContent('Kiro API key'))
    fireEvent.click(screen.getByTestId('fleet-sign-in-open'))
    const dialog = within(await screen.findByRole('dialog', { name: 'Pod sign-in' }))
    expect(dialog.getByTestId('fleet-api-key-saved')).toHaveTextContent('A key is saved.')
    expect(dialog.queryByLabelText('API key')).toBeNull()
    fireEvent.click(dialog.getByRole('button', { name: 'Replace key' }))
    expect(dialog.getByLabelText('API key')).toHaveValue('')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByTestId('fleet-sign-in-open'))
    const again = within(await screen.findByRole('dialog', { name: 'Pod sign-in' }))
    fireEvent.click(again.getByRole('button', { name: 'Remove key' }))
    await waitFor(() => expect(screen.getByText('API key removed')).toBeInTheDocument())
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual(['/api/pods/sign-in/remove'])
  })

  it("switches back to this computer's sign-in", async () => {
    const calls = install(signIn({ mode: 'api_key', has_key: true }))
    renderPage()
    await waitFor(() => expect(screen.getByTestId('fleet-sign-in-open')).toHaveTextContent('Kiro API key'))
    fireEvent.click(screen.getByTestId('fleet-sign-in-open'))
    const dialog = within(await screen.findByRole('dialog', { name: 'Pod sign-in' }))
    fireEvent.click(dialog.getByRole('radio', { name: "This computer's sign-in" }))
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith(SIGN_IN_URL))).toBe(true))
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith(SIGN_IN_URL))?.body).toEqual({ mode: 'host' })
  })
})

describe('standing notes behind one chip', () => {
  const fleetWith = (extra: Record<string, unknown>) => (u: string) => (u.includes('/fleet') ? res({ ...FLEET, ...extra }) : null)
  const NOTES = {
    main_repo: '/home/dev/kirocrew', main_repo_inferred: true,
    pods_available: false, pods_unavailable_reason: 'this host is darwin.',
    gateway_service_active: false, gateway_service_reason: 'the live gateway is not running as the user service.',
  }

  it('counts the notes on a chip and keeps them closed until it is clicked', async () => {
    install(fleetWith(NOTES))
    renderPage()
    const chip = await screen.findByTestId('fleet-notes-chip')
    expect(chip).toHaveTextContent('3 notes')
    expect(chip).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('fleet-notes')).toBeNull()
    expect(screen.queryByText(/the live gateway is not running/)).toBeNull()
    fireEvent.click(chip)
    expect(chip).toHaveAttribute('aria-expanded', 'true')
    const panel = within(screen.getByRole('region', { name: 'Notes' }))
    expect(chip).toHaveAttribute('aria-controls', 'dfl-standing-notes')
    expect(panel.getByTestId('inferred-main-checkout')).toHaveTextContent('/home/dev/kirocrew')
    expect(panel.getByTestId('pods-unavailable-note')).toHaveTextContent('this host is darwin.')
    expect(panel.getByTestId('gateway-service-note')).toHaveTextContent('the live gateway is not running')
    fireEvent.click(chip)
    expect(screen.queryByTestId('fleet-notes')).toBeNull()
  })

  it('says "1 note" for one', async () => {
    install(fleetWith({ main_repo: '/home/dev/kirocrew', main_repo_inferred: true }))
    renderPage()
    expect(await screen.findByTestId('fleet-notes-chip')).toHaveTextContent(/^1 note$/)
  })

  it('shows no chip when there is no note', async () => {
    install()
    renderPage()
    await waitFor(() => expect(screen.getByText('pod-a')).toBeInTheDocument())
    expect(screen.queryByTestId('fleet-notes-chip')).toBeNull()
  })

  it('opens the panel by default for the serving-install warning, first in the list', async () => {
    install(fleetWith({ ...NOTES, serving_install_reason: 'served by the install at /opt/kc, not the checkout.' }))
    renderPage()
    const chip = await screen.findByTestId('fleet-notes-chip')
    expect(chip).toHaveTextContent('4 notes')
    expect(chip).toHaveAttribute('aria-expanded', 'true')
    const items = screen.getByTestId('fleet-notes').children
    expect(items[0]).toHaveAttribute('data-testid', 'serving-install-warning')
    fireEvent.click(chip)
    expect(screen.queryByTestId('serving-install-warning')).toBeNull()
  })

  it('keeps errors in view while the notes are closed', async () => {
    install((u) => {
      if (u.includes('/fleet')) return res({ ...FLEET, ...NOTES, live_state_known: false })
      if (u.includes('/disk')) return res({ error: 'du failed' }, 500)
      return null
    })
    renderPage()
    expect(await screen.findByTestId('fleet-live-state-unknown')).toBeInTheDocument()
    expect(await screen.findByTestId('disk-error', undefined, { timeout: 4000 })).toHaveTextContent('du failed')
    expect(screen.getByTestId('fleet-notes-chip')).toHaveAttribute('aria-expanded', 'false')
  })

  it('names the chip in each language with its plural form', async () => {
    stubLocale('ru')
    install(fleetWith(NOTES))
    renderPage()
    expect(await screen.findByTestId('fleet-notes-chip')).toHaveTextContent('3 примечания')
  })

  it('shows the notes open, with no chip, when there is no toolbar', async () => {
    install((u) => (u.includes('/fleet') ? res({ worktrees: [], ...NOTES, main_repo_inferred: false }) : null))
    renderPage()
    await waitFor(() => expect(screen.getByText('No worktrees found')).toBeInTheDocument())
    expect(screen.queryByTestId('fleet-notes-chip')).toBeNull()
    expect(screen.getByTestId('pods-unavailable-note')).toBeInTheDocument()
  })
})

describe('pull request pill and main checkout path', () => {
  it('shows the pull request number with its state, as a link titled with the PR title', async () => {
    install((u) => (u.includes('/fleet') ? res({ worktrees: [MAIN, row('wt-pr', { pr: { number: 56370, state: 'OPEN', isDraft: true, url: 'https://example.invalid/pr/56370', title: 'Add hosts' } })] }) : null))
    renderPage()
    const pill = await screen.findByText('#56370 draft')
    const link = pill.closest('a') as HTMLAnchorElement
    expect(link).toHaveAttribute('href', 'https://example.invalid/pr/56370')
    expect(link).toHaveAttribute('title', 'Add hosts')
  })

  it('shows the checkout path in the main strip', async () => {
    install((u) => (u.includes('/fleet') ? res({ ...FLEET, main_repo: '/home/dev/kirocrew' }) : null))
    renderPage()
    const path = await screen.findByTestId('fleet-main-path')
    expect(within(screen.getByTestId('fleet-main-strip')).getByTestId('fleet-main-path')).toBe(path)
    expect(path).toHaveTextContent('/home/dev/kirocrew')
    expect(path).toHaveAttribute('title', '/home/dev/kirocrew')
  })
})
