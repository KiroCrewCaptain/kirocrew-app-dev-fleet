/**
 * One checkout for the page and both parts of the app, what a remote start sent, and a
 * host being removed:
 *
 * - every action carries the checkout the page shows; a `checkout_mismatch` refusal is
 *   shown once with both checkouts in its Details;
 * - Pull+Build that another process runs, or this process already runs, is an ordinary
 *   outcome (409 with a code), not a failure;
 * - the main strip says how to choose the checkout;
 * - a remote start's send facts (mode, pack, size, seconds, the whole-pack note) are on
 *   the pod's row, and a start that sent nothing says so;
 * - a host being removed, or failing to be, says that, and its pods read "Host being removed".
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { screen, waitFor, fireEvent, within } from '@testing-library/react'
import { renderWithProviders } from './helpers'
import { stubNotify } from './stubs/app-sdk'

import DevFleetPage, { __resetDevFleetNoticesForTests } from '../src/DevFleetPage'

type Body = Record<string, unknown> | unknown[] | null
type Call = { url: string; method: string; body: unknown; checkout: string | null }
type Handler = (u: string, method: string, body: unknown) => Response | null

const res = (body: Body, status = 200) => new Response(JSON.stringify(body), { status })
const nowSec = () => Math.floor(Date.now() / 1000)
const JOB = 'a1b2c3d4e5f6'
const CHECKOUT = '/home/dev/kirocrew'
const OTHER = '/opt/kirocrew-source'
const HOSTS_URL = '/api/apps/dev-fleet/hosts'
const HOST_POD_URL = '/api/apps/dev-fleet/host-pod'

const MAIN = { name: 'main', is_main: true, running: false, has_dist: true, behind: 0, branch: 'main', is_live: true, path: CHECKOUT }
const row = (name: string) => ({ name, is_main: false, running: false, has_dist: true, behind: 0, branch: 'feat/' + name, path: CHECKOUT + '/.worktrees/' + name, last_updated_at: nowSec() })
const FLEET = { base_branch: 'main', main_repo: CHECKOUT, main_repo_inferred: false, worktrees: [MAIN, row('feat-a'), row('feat-b')] }
const host = (over: Record<string, unknown> = {}) => ({
  id: JOB, job_id: JOB, kind: 'aws_ec2', provider_id: 'aws_ec2', name: 'build-1', profile: 'default',
  region: 'us-east-1', size_key: 'light', status: 'done', live: true, error: '', steps: [],
  expires_at: nowSec() + 3600, pod_names: ['feat-a'], pods: 1, sign_in: 'skip', carries_pods: true, bills: true, ...over,
})
const hostsBody = (hosts: unknown[]) => ({
  hosts: [{ id: 'local', job_id: '', kind: 'local', name: 'This computer', status: 'online', live: true, steps: [], pod_names: [] }, ...hosts],
  providers: [{ id: 'aws_ec2', kind: 'ec2', label: 'New EC2 machine', profile: { kind: 'aws_profile' } }],
  limits: { max_live_per_app: 2, lifetime_hours: 4, sizes: ['light'], live: hosts.length, max_pods_per_host: 3 },
  capabilities: { launch: true, register_profile: false, ssh: false, systems: ['linux'], remote_pods: true, api_key_sign_in: true },
  unavailable: null,
})

function install(handler?: Handler) {
  const calls: Call[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation((url, opts) => {
    const u = typeof url === 'string' ? url : url instanceof URL ? url.toString() : (url as Request).url
    const init = (opts as RequestInit | undefined) ?? {}
    const method = String(init.method || 'GET').toUpperCase()
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    const raw = new Headers(init.headers).get('X-Dev-Fleet-Checkout')
    calls.push({ url: u, method, body, checkout: raw === null ? null : decodeURIComponent(raw) })
    const custom = handler?.(u, method, body)
    if (custom) return Promise.resolve(custom)
    if (u.includes('/fleet')) return Promise.resolve(res(FLEET))
    if (u.includes('/disk')) return Promise.resolve(res({ total_mb: 1024 }))
    if (u.endsWith('/api/pods/sign-in')) return Promise.resolve(res({ mode: 'host', has_key: false }))
    return Promise.resolve(res({}))
  })
  return calls
}

const renderPage = () => renderWithProviders(<DevFleetPage />)
const rowOf = (name: string) => screen.getByTestId(`fleet-row-${name}`)

async function pullBuild() {
  await screen.findByTestId('fleet-main-path')
  fireEvent.click(screen.getByText('Pull+Build').closest('button') as HTMLButtonElement)
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Start' }))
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

describe('one checkout', () => {
  it('sends the checkout it shows with each action, and never with a read', async () => {
    const calls = install((u, m) => (u.endsWith('/sync') && m === 'POST' ? res({ ok: true, run_id: 'r1' }) : null))
    renderPage()
    await pullBuild()
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/sync'))).toBe(true))
    expect(calls.find((c) => c.url.endsWith('/sync'))?.checkout).toBe(CHECKOUT)
    expect(calls.filter((c) => c.method === 'GET').every((c) => c.checkout === null)).toBe(true)
  })

  it('shows a checkout_mismatch refusal once, with both checkouts in its Details', async () => {
    const error = `Dev Fleet's parts name different checkouts, so nothing was done. This side acts on ${CHECKOUT}. The gateway names ${OTHER}. Set dev_fleet.repo_path in config.json to the one you mean, then reload the page.`
    install((u, m) => (u.endsWith('/sync') && m === 'POST'
      ? res({ ok: false, code: 'checkout_mismatch', error, checkouts: { here: CHECKOUT, other: OTHER } }, 409)
      : null))
    renderPage()
    await pullBuild()
    const banner = await screen.findByTestId('fleet-checkout-conflict')
    expect(banner).toHaveTextContent("Dev Fleet's parts name different checkouts, so nothing was done.")
    const details = within(banner).getByText((_, el) => el?.tagName === 'PRE' && !!el.textContent?.includes(OTHER))
    expect(details.textContent).toContain(CHECKOUT)
    fireEvent.click(within(banner).getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByTestId('fleet-checkout-conflict')).toBeNull()
  })

  it.each([
    ['busy_elsewhere', 'busy elsewhere: Pull+Build of this checkout is running in another process (app dev-fleet, process 4242).'],
  ])('a Pull+Build answered 409 %s is an ordinary outcome', async (code, error) => {
    install((u, m) => (u.endsWith('/sync') && m === 'POST' ? res({ ok: false, code, error, holder: { pid: 4242, app: 'dev-fleet' } }, 409) : null))
    renderPage()
    await pullBuild()
    await waitFor(() => expect(stubNotify).toHaveBeenCalled())
    const [text, opts] = stubNotify.mock.calls.at(-1) ?? []
    expect(opts?.type).toBe('info')
    expect(text).toContain('process 4242')
  })

  it("reattaches to this process's own run on 409 sync_already_running", async () => {
    install((u, m) => (u.endsWith('/sync') && m === 'POST'
      ? res({ ok: false, code: 'sync_already_running', error: 'sync already running', run_id: 'r9' }, 409)
      : null))
    renderPage()
    await pullBuild()
    // The run's own stepper shows, as for a run this click started.
    expect(await screen.findByRole('progressbar')).toBeInTheDocument()
    expect(stubNotify.mock.calls.some(([, o]) => o?.type === 'error')).toBe(false)
  })

  it('changes the checkout in one step, marks Kiro Crew\'s own source with its risk, and reloads the model', async () => {
    const choices = {
      ok: true, current: CHECKOUT, source: 'chosen', chosen: CHECKOUT, env_override: false, own_source: OTHER,
      checkouts: [{ path: CHECKOUT, kinds: ['current'] }, { path: OTHER, kinds: ['own_source'] }, { path: '/srv/kc-old', kinds: ['before'] }],
    }
    let fleetReads = 0
    const calls = install((u, m, b) => {
      if (u.endsWith('/api/apps/dev-fleet/checkout') && m === 'GET') return res(choices)
      if (u.endsWith('/api/apps/dev-fleet/checkout') && m === 'POST') {
        const path = (b as { path?: string }).path
        return path === '/nope' ? res({ ok: false, code: 'checkout_not_found', error: 'There is no folder at /nope.' }, 400) : res({ ok: true, path, current: path, source: 'chosen' })
      }
      if (u.includes('/fleet')) { fleetReads += 1; return res(FLEET) }
      return null
    })
    renderPage()
    fireEvent.click(await screen.findByTestId('fleet-checkout-change'))
    const dialog = within(await screen.findByRole('dialog', { name: 'Choose the checkout' }))
    await dialog.findByText(OTHER)
    expect(dialog.getByTestId('checkout-own-mark')).toHaveTextContent('Runs Kiro Crew: Pull+Build there rebuilds it.')
    expect(dialog.queryByTestId('checkout-env-override')).toBeNull()
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()
    // A typed path that is not a checkout: the gateway's sentence, the dialog stays.
    fireEvent.change(dialog.getByTestId('checkout-path'), { target: { value: '/nope' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
    expect(await dialog.findByTestId('checkout-error')).toHaveTextContent('There is no folder at /nope.')
    fireEvent.change(dialog.getByTestId('checkout-path'), { target: { value: '' } })
    fireEvent.click(dialog.getByRole('radio', { name: new RegExp(OTHER) }))
    const before = fleetReads
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Choose the checkout' })).toBeNull())
    expect(calls.filter((c) => c.method === 'POST' && c.url.endsWith('/checkout')).map((c) => c.body)).toEqual([{ path: '/nope' }, { path: OTHER }])
    await waitFor(() => expect(fleetReads).toBeGreaterThan(before))
    // The next action names the new checkout.
    fireEvent.click(screen.getByText('Pull+Build').closest('button') as HTMLButtonElement)
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/sync'))?.checkout).toBe(OTHER))
  })

  it('says a found checkout is not fetched until chosen, beside its behind count', async () => {
    install((u) => {
      if (u.includes('/fleet')) {
        return res({ ...FLEET, main_repo_inferred: true, worktrees: FLEET.worktrees.map((w: { is_main?: boolean }) => (w.is_main ? { ...w, behind: 4 } : w)) })
      }
      return null
    })
    renderPage()
    expect(await screen.findByTestId('fleet-main-not-fetched')).toHaveTextContent('not fetched')
    fireEvent.click(await screen.findByTestId('fleet-notes-chip'))
    expect(await screen.findByTestId('inferred-main-checkout-not-fetched')).toHaveTextContent('Nothing is fetched or changed until you choose it.')
  })

  it('shows no not-fetched note for a checkout the owner chose', async () => {
    install((u) => {
      if (u.includes('/fleet')) {
        return res({ ...FLEET, main_repo_inferred: false, worktrees: FLEET.worktrees.map((w: { is_main?: boolean }) => (w.is_main ? { ...w, behind: 4 } : w)) })
      }
      return null
    })
    renderPage()
    await screen.findByTestId('fleet-main-strip')
    expect(screen.queryByTestId('fleet-main-not-fetched')).toBeNull()
  })

  it('shows a checkout it only found as a suggestion, and one Save from its Change makes it the owner\'s', async () => {
    const choices = { ok: true, current: CHECKOUT, source: 'discovered', chosen: '', env_override: false, own_source: '', checkouts: [{ path: CHECKOUT, kinds: ['current'] }] }
    const calls = install((u, m, b) => {
      if (u.endsWith('/api/apps/dev-fleet/checkout') && m === 'GET') return res(choices)
      if (u.endsWith('/api/apps/dev-fleet/checkout') && m === 'POST') return res({ ok: true, path: (b as { path: string }).path, current: CHECKOUT, source: 'chosen' })
      if (u.includes('/fleet')) return res({ ...FLEET, main_repo_inferred: true })
      return null
    })
    renderPage()
    fireEvent.click(await screen.findByTestId('fleet-notes-chip'))
    const note = await screen.findByTestId('inferred-main-checkout')
    expect(note).toHaveTextContent(CHECKOUT)
    fireEvent.click(within(note).getByTestId('inferred-main-checkout-choose'))
    const dialog = within(await screen.findByRole('dialog', { name: 'Choose the checkout' }))
    await dialog.findByText(CHECKOUT)
    // The found checkout is preselected; saving it as it is is the owner's choice.
    expect(dialog.getByRole('button', { name: 'Save' })).toBeEnabled()
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST' && c.url.endsWith('/checkout')).map((c) => c.body)).toEqual([{ path: CHECKOUT }]))
  })

  it('puts the Change its sentence names beside a moved checkout\'s error', async () => {
    const moved = `The checkout ${CHECKOUT} is missing or was moved. Choose another on the Dev Fleet page (Change, beside the path).`
    install((u, m) => {
      if (u.endsWith('/api/apps/dev-fleet/checkout') && m === 'GET') return res({ ok: true, current: '', source: '', chosen: CHECKOUT, env_override: false, own_source: '', checkouts: [] })
      if (u.includes('/fleet')) return res({ worktrees: [], error: moved })
      return null
    })
    renderPage()
    expect(await screen.findByTestId('fleet-discovery-error')).toHaveTextContent(moved)
    fireEvent.click(screen.getByTestId('fleet-discovery-change'))
    expect(await screen.findByRole('dialog', { name: 'Choose the checkout' })).toBeInTheDocument()
  })

  it('says the environment variable overrides a choice, in one line', async () => {
    install((u, m) => (u.endsWith('/api/apps/dev-fleet/checkout') && m === 'GET'
      ? res({ ok: true, current: CHECKOUT, source: 'env', chosen: '', env_override: true, own_source: '', checkouts: [{ path: CHECKOUT, kinds: ['current'] }] })
      : null))
    renderPage()
    fireEvent.click(await screen.findByTestId('fleet-checkout-change'))
    expect(await screen.findByTestId('checkout-env-override')).toHaveTextContent('KIROCREW_DEVFLEET_REPO overrides this.')
  })

  it('a first run offers the same choice on its setup card', async () => {
    install((u, m) => {
      if (u.includes('/fleet')) return res({ worktrees: [], needs_setup: true })
      if (u.endsWith('/api/apps/dev-fleet/checkout') && m === 'GET') return res({ ok: true, current: '', source: '', chosen: '', env_override: false, own_source: '', checkouts: [] })
      return null
    })
    renderPage()
    fireEvent.click(await screen.findByTestId('devfleet-setup-choose'))
    expect(await screen.findByRole('dialog', { name: 'Choose the checkout' })).toBeInTheDocument()
  })
})

describe('what a remote start sent', () => {
  const withRemote = (up: Record<string, unknown>, hostOver: Record<string, unknown> = {}): Handler => {
    let started = false
    return (u, m, b) => {
    if (u.endsWith(HOSTS_URL) && m === 'GET') return res(hostsBody([host({ ...hostOver, pod_names: started ? ['feat-a', 'feat-b'] : ['feat-a'] })]))
    if (u.endsWith(HOST_POD_URL) && (b as { verb?: string })?.verb === 'status') return res({ ok: true, host: JOB, name: 'feat-b', status: 'down', phase: 'fetching', in_flight: true, commit: '0123456789abcdef', error: '' })
    if (u.endsWith('/pod-up') && m === 'POST') { started = true; return res({ ok: true, host: JOB, name: 'feat-b', commit: '0123456789abcdef', phase: 'fetching', dirty: false, ...up }) }
    return null
    }
  }
  const start = async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    fireEvent.click(within(rowOf('feat-b')).getByRole('button', { name: 'Start pod' }))
  }

  it('shows the pack, the size and the seconds, with each step in Details, and the whole-pack note', async () => {
    const note = '12 file versions are not in this checkout (a.py, b.py, c.py); run git fetch origin to fill them. The bundle went whole: 4.2 MB.'
    install(withRemote({ mode: 'bundle', pack: 'whole', sent_bytes: 4_200_000, seconds: 6.7, timings: { check: 0.4, build: 2.2, start: 1, send: 3.1 }, pack_note: note }))
    await start()
    const line = await screen.findByTestId('fleet-remote-send-line-feat-b')
    expect(line.textContent).toBe('whole pack · Sent 4.2MB, 6.7 s')
    expect(screen.getByTestId('fleet-remote-send-steps-feat-b').textContent).toBe('check 0.4 s · build 2.2 s · start 1 s · send 3.1 s')
    const notice = screen.getByTestId('fleet-remote-pack-note-feat-b')
    expect(notice).toHaveTextContent('Sent whole: objects missing here.')
    expect(within(notice).getByText((_, el) => el?.tagName === 'PRE' && !!el.textContent?.includes('git fetch origin'))).toBeInTheDocument()
  })

  it.each([
    ['present', 'Already on the host'],
    ['github', 'From public main'],
  ])('a start in mode %s says nothing was sent', async (mode, said) => {
    install(withRemote({ mode, pack: '', sent_bytes: 0, seconds: 0.5, timings: { check: 0.2, start: 0.3 }, pack_note: '' }))
    await start()
    expect((await screen.findByTestId('fleet-remote-send-line-feat-b')).textContent).toBe(said)
    expect(screen.queryByTestId('fleet-remote-pack-note-feat-b')).toBeNull()
  })

  const WHOLE = 'sent whole (900 bytes): this partial clone lacks 35 earlier file version(s) a thin bundle deltas against (such as a.py). Fetching them once, about 2.4 MiB before compression, makes the next one thin.'
  const withFetch = (fb: { on: boolean; supported: boolean }, posts: unknown[]): Handler => {
    const remote = withRemote({ mode: 'bundle', pack: 'whole', sent_bytes: 900, seconds: 1, timings: {}, pack_note: WHOLE })
    let on = fb.on
    return (u, m, b) => {
      if (u.endsWith('/api/apps/dev-fleet/fetch-bases') && m === 'GET') return res({ ok: true, checkout: CHECKOUT, on, supported: fb.supported })
      if (u.endsWith('/api/apps/dev-fleet/fetch-bases') && m === 'POST') { posts.push(b); on = (b as { on: boolean }).on; return res({ ok: true, checkout: CHECKOUT, on, supported: fb.supported }) }
      return remote(u, m, b)
    }
  }

  it('offers to fetch the missing versions with the note\'s numbers, remembers yes, and turns it off', async () => {
    const posts: unknown[] = []
    install(withFetch({ on: false, supported: true }, posts))
    await start()
    const offer = await screen.findByTestId('fleet-fetch-bases-offer-feat-b')
    expect(offer).toHaveTextContent('Fetch and send smaller next time')
    expect(offer).toHaveTextContent('35 versions, ~2.4 MiB')
    fireEvent.click(within(offer).getByRole('button', { name: 'Fetch and send smaller next time' }))
    const on = await screen.findByTestId('fleet-fetch-bases-on-feat-b')
    expect(on).toHaveTextContent('Fetch first: on')
    expect(within(on).getByRole('button', { name: 'Turn off' })).toHaveClass('dfl-link')
    expect(screen.getByTestId('fleet-remote-send-feat-b')).toHaveClass('dfl-wrap')
    expect(screen.queryByTestId('fleet-fetch-bases-offer-feat-b')).toBeNull()
    fireEvent.click(within(on).getByRole('button', { name: 'Turn off' }))
    await screen.findByTestId('fleet-fetch-bases-offer-feat-b')
    expect(posts).toEqual([{ on: true }, { on: false }])
  })

  it('offers nothing on a Kiro Crew that cannot fetch them', async () => {
    install(withFetch({ on: false, supported: false }, []))
    await start()
    await screen.findByTestId('fleet-remote-pack-note-feat-b')
    expect(screen.queryByTestId('fleet-fetch-bases-offer-feat-b')).toBeNull()
  })

  it('a start of the commit the pod already runs is an ordinary outcome, and the row says so in one chip', async () => {
    install(withRemote({ mode: 'present', outcome: 'already_running', pack: '', sent_bytes: 0, seconds: 0.3, timings: {}, pack_note: '' }))
    await start()
    await waitFor(() => expect(stubNotify).toHaveBeenCalledWith('Already running', { type: 'info' }))
    expect(stubNotify.mock.calls.some(([, o]) => o?.type === 'error')).toBe(false)
    expect(await screen.findByTestId('fleet-remote-fact-feat-b')).toHaveTextContent('Already running')
  })

  it('a start of another commit on a running pod reads Rebuilding', async () => {
    install(withRemote({ mode: 'bundle', outcome: 'rebuilding', previous_commit: 'a'.repeat(40), pack: 'thin', sent_bytes: 761, seconds: 5.9, timings: {}, pack_note: '' }))
    await start()
    expect(await screen.findByTestId('fleet-remote-fact-feat-b')).toHaveTextContent('Rebuilding')
  })

  it('an answer with no send facts shows none', async () => {
    install(withRemote({ mode: undefined }))
    await start()
    await waitFor(() => expect(stubNotify).toHaveBeenCalled())
    expect(screen.queryByTestId('fleet-remote-send-feat-b')).toBeNull()
  })
})

describe('a host being removed', () => {
  it.each([
    [{ removing: true, removal_failures: 0 }, 'build-1 is being removed.'],
    [{ removing: true, removal_failures: 2 }, 'Removing build-1 failed; it is retried.'],
  ])('says so, and its pods read "Host being removed" (%o)', async (over, note) => {
    install((u, m) => (u.endsWith(HOSTS_URL) && m === 'GET' ? res(hostsBody([host(over)])) : null))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    expect(await screen.findByText(note)).toBeInTheDocument()
    expect(screen.queryByText('build-1 is not online yet.')).toBeNull()
    expect(within(rowOf('feat-a')).getByTestId('fleet-remote-host-removing-feat-a')).toHaveTextContent('Host being removed')
    expect(screen.queryByText('State unknown')).toBeNull()
  })

  it('a host that is not up yet still says so', async () => {
    install((u, m) => (u.endsWith(HOSTS_URL) && m === 'GET' ? res(hostsBody([host({ status: 'running', live: true })])) : null))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^build-1/ }))
    expect(await screen.findByText('build-1 is not online yet.')).toBeInTheDocument()
  })
})

describe('inline actions stay inline (measured in a real browser: .brief harness)', () => {
  it('Change is a text link and the send facts wrap inside their cell', async () => {
    const { DEV_FLEET_CSS } = await import('../src/DevFleetPageStyles')
    expect(DEV_FLEET_CSS).toMatch(/\.dfl-link\{display:inline;width:auto;[^}]*border:0/)
    expect(DEV_FLEET_CSS).toMatch(/\.dfl-line2\.dfl-wrap\{flex-wrap:wrap/)
    install(() => null)
    renderPage()
    expect(await screen.findByTestId('fleet-checkout-change')).toHaveClass('dfl-link')
    expect(screen.getByTestId('fleet-checkout-change')).not.toHaveClass('dfl-legacy')
  })
})
