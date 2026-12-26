/**
 * DevFleetPage — pods on a Linux host with no systemd (the detached backend).
 *
 * The fleet payload's `pod_backend` says so: `{ backend: 'detached', not_enforced }`.
 * There nothing enforces a pod's memory, CPU or task limit, so the pods section says it
 * once (a "No pod limits" chip with its reason in an info tooltip), and no row shows a
 * memory ceiling as if it held. A host with a service manager
 * (`{}`, or no field from an older backend) is unchanged.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { renderWithProviders } from './helpers'

import DevFleetPage from '../src/DevFleetPage'

function mockFetch(fleet: unknown) {
  vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
    const u = typeof url === 'string' ? url : (url as Request).url
    if (u.includes('/fleet')) return Promise.resolve(new Response(JSON.stringify(fleet), { status: 200 }))
    if (u.includes('/disk')) return Promise.resolve(new Response(JSON.stringify({ total_mb: 51200 }), { status: 200 }))
    return Promise.resolve(new Response('{}', { status: 200 }))
  })
}

const ROW = {
  name: 'feat-pods', is_main: false, running: true, has_dist: true, port: 7781, health: 200,
  behind: 0, last_updated_at: Date.now() / 1000,
  pod_resources: { mem_current: 652_242_944, mem_max: 4_294_967_296, cpu_pct: 42.5, tasks: 108, home_bytes: null },
}
const DETACHED = { backend: 'detached', not_enforced: ['memory', 'cpu', 'tasks', 'restart'] }

async function render(fleet: Record<string, unknown>) {
  mockFetch({ worktrees: [ROW], pods_available: true, ...fleet })
  renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
  await waitFor(() => expect(screen.getByText('feat-pods')).toBeInTheDocument())
}

describe('DevFleetPage — detached pods', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('says once that no limit is enforced, and shows no memory ceiling', async () => {
    await render({ pod_backend: DETACHED })
    const notes = screen.getAllByTestId('fleet-pods-not-enforced')
    expect(notes).toHaveLength(1)
    expect(notes[0].querySelector('.dfl-tag')).toHaveTextContent(/^No pod limits$/)
    // The reason sits in the chip's info tooltip, rendered in the DOM.
    expect(notes[0].textContent).toContain('No systemd here: memory, CPU and task limits are off')
    expect(notes[0].textContent).toContain('a crashed pod stays down')
    const mem = screen.getByTitle('Memory used / limit')
    expect(mem.textContent).not.toContain('/')
  })

  it.each([
    ['a service manager', { pod_backend: {} }],
    ['an older backend', {}],
    ['an unknown backend', { pod_backend: null }],
  ])('on a host with %s nothing changes', async (_label, fleet) => {
    await render(fleet)
    expect(screen.queryByTestId('fleet-pods-not-enforced')).toBeNull()
    const mem = screen.getByTitle('Memory used / limit')
    expect(mem.textContent).toContain(' / ')
  })

  it('says nothing about limits while pods are unavailable', async () => {
    await render({ pod_backend: DETACHED, pods_available: false, pods_unavailable_reason: 'no' })
    expect(screen.queryByTestId('fleet-pods-not-enforced')).toBeNull()
  })
})

describe('DevFleetPage — pods that could not be listed', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  const HELD = "the gateway's pod relay answered HTTP 403: App \"Dev Fleet\" cannot call /api/apps/dev-fleet/pod-relay yet."

  it('says why, and counts this computer\'s pods as unknown, not 0', async () => {
    await render({ worktrees: [{ ...ROW, running: false }], pods_unreadable: HELD })
    const alert = screen.getByTestId('fleet-pods-unreadable')
    expect(alert.textContent).toContain('Pods could not be read: ')
    expect(alert.textContent).toContain('/api/apps/dev-fleet/pod-relay')
    expect(screen.getByTestId('fleet-host-rail')).toHaveTextContent('pods unknown')
  })

  it('draws no count and no empty line, and offers no Start pod on a row whose state is unknown', async () => {
    await render({ worktrees: [{ ...ROW, running: false, pod_resources: null }], pods_unreadable: HELD })
    const heading = screen.getByRole('heading', { name: /Pods on this computer/ })
    expect(heading.querySelector('.dfl-count')).toBeNull()
    expect(screen.queryByText('No pod running.')).toBeNull()
    expect(screen.getByTestId('fleet-state-unknown-feat-pods')).toHaveTextContent('State unknown')
    expect(screen.queryByRole('button', { name: 'Start pod' })).toBeNull()
  })

  it('says nothing when the listing answered', async () => {
    await render({ pods_unreadable: null })
    expect(screen.queryByTestId('fleet-pods-unreadable')).toBeNull()
    expect(screen.getByTestId('fleet-host-rail')).not.toHaveTextContent('pods unknown')
  })

  it('says nothing about it where pods cannot run', async () => {
    await render({ pods_unreadable: HELD, pods_available: false, pods_unavailable_reason: 'no' })
    expect(screen.queryByTestId('fleet-pods-unreadable')).toBeNull()
  })
})

describe('DevFleetPage — a crashed pod on a host with no systemd', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('reads "Process died" with Start pod offered', async () => {
    await render({ worktrees: [{ ...ROW, running: false, pod_resources: null, pod_process: 'died' }], pod_backend: DETACHED })
    const label = screen.getByTestId('fleet-pod-died-feat-pods')
    expect(label).toHaveTextContent('Process died')
    expect(label).toHaveAttribute('title', 'Crashed or killed. Start pod restarts it.')
    expect(screen.getByRole('button', { name: 'Start pod' })).toBeInTheDocument()
  })

  it('reads as built with no process field', async () => {
    await render({ worktrees: [{ ...ROW, running: false, pod_resources: null }], pod_backend: DETACHED })
    expect(screen.queryByTestId('fleet-pod-died-feat-pods')).toBeNull()
  })
})

describe('DevFleetPage — a pod that booted signed out', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('says why on its row, in one short line', async () => {
    await render({ worktrees: [{ ...ROW, pod_sign_in_problem: 'host_not_signed_in' }] })
    const line = screen.getByTestId('fleet-sign-in-problem-feat-pods')
    expect(line).toHaveTextContent(/^Signed out: sign in on this computer$/)
  })

  it.each([['an unknown code', 'something_new'], ['no problem', null]])('says nothing for %s', async (_l, code) => {
    await render({ worktrees: [{ ...ROW, pod_sign_in_problem: code }] })
    expect(screen.queryByTestId('fleet-sign-in-problem-feat-pods')).toBeNull()
  })
})

describe('DevFleetPage — a reason is one sentence, its output behind Details', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  const RAW = [
    '2026-12-21 01:10:02,331 WARNING kiro_crew.config.loader: Config: unrecognized keys in config.json: foo, bar',
    '2026-12-21 01:10:02,332 WARNING kiro_crew.config.loader: Config: unrecognized keys in config.local.json: baz',
    'pod: cannot reach the user service manager from here. Pods need a running systemd user instance. Start one with loginctl enable-linger, or run the gateway outside its sandbox.',
    'Raw systemctl error: Failed to connect to bus: No medium found',
  ].join('\n')

  it('shows the refusal\'s first sentence, keeps the rest in a closed Details, and no logger line anywhere', async () => {
    await render({ worktrees: [{ ...ROW, running: false }], pods_unreadable: RAW })
    const alert = screen.getByTestId('fleet-pods-unreadable')
    const summary = screen.getByTestId('fleet-pods-unreadable-reason-summary')
    expect(summary.textContent).toBe(
      'Pods could not be read: cannot reach the user service manager from here.',
    )
    const details = screen.getByTestId('fleet-pods-unreadable-reason-details') as HTMLDetailsElement
    expect(details.open).toBe(false)
    expect(details.textContent).toContain('Pods need a running systemd user instance.')
    expect(details.textContent).toContain('Raw systemctl error: Failed to connect to bus')
    for (const bad of ['WARNING', 'kiro_crew.config.loader', '01:10:02', 'pod: ']) expect(alert.textContent).not.toContain(bad)
    expect(document.body.textContent).not.toContain('kiro_crew.config.loader')
  })

  it('shows a one-sentence reason with no Details', async () => {
    await render({ worktrees: [{ ...ROW, running: false }], pods_unreadable: 'the pod CLI gave no answer' })
    expect(screen.queryByTestId('fleet-pods-unreadable-reason-details')).toBeNull()
  })
})
