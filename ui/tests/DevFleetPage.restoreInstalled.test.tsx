/**
 * Dev Fleet "Restore installed build".
 *
 * While the live-target pointer names a checkout (`live_target_pinned`), the page
 * shows a persistent control (no dismiss) that asks for confirmation and then posts
 * to Kiro Crew's own route `/api/gateway/live-target/restore`. It is hidden when
 * nothing is pinned, and a staged-only answer (no drivable service) surfaces the
 * notice without entering the restart overlay.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithProviders } from './helpers'

import DevFleetPage, { __resetDevFleetNoticesForTests } from '../src/DevFleetPage'

const now = 1_760_000_000

function fleetWith(extra: object) {
  return {
    live_state_known: true,
    manual_restart: 'kirocrew restart',
    worktrees: [
      { name: 'main', is_main: true, is_live: false, is_staged: false, running: false, has_dist: true, behind: 0, last_updated_at: now, path: '/wt/main' },
      { name: 'feature-x', is_main: false, is_live: true, is_staged: false, running: false, has_dist: true, behind: 0, last_updated_at: now, path: '/wt/feature-x' },
    ],
    ...extra,
  }
}

function serve(fleet: object, restore?: object) {
  const posts: { url: string; body: string }[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation((url, opts) => {
    const u = typeof url === 'string' ? url : (url as Request).url
    if (u.includes('/api/gateway/live-target/restore') && opts?.method === 'POST') {
      // The page asks for a dry-run plan first, so its confirm text matches the restart.
      if (String(opts.body).includes('dry_run')) {
        const restart = (fleet as { gateway_service_active?: boolean }).gateway_service_active ? 'service' : 'manual'
        return Promise.resolve(new Response(JSON.stringify({ ok: true, dry_run: true, plan: { restart } }), { status: 200 }))
      }
      posts.push({ url: u, body: String(opts.body) })
      return Promise.resolve(new Response(JSON.stringify(restore ?? {}), { status: 200 }))
    }
    if (u.includes('/fleet')) return Promise.resolve(new Response(JSON.stringify(fleet), { status: 200 }))
    if (u.includes('/disk')) return Promise.resolve(new Response(JSON.stringify({ total_mb: 51200 }), { status: 200 }))
    return Promise.resolve(new Response('{}', { status: 200 }))
  })
  return posts
}

beforeEach(() => {
  __resetDevFleetNoticesForTests()
  vi.restoreAllMocks()
})

describe('DevFleetPage Restore installed build', () => {
  it('is hidden while nothing is pinned', async () => {
    serve(fleetWith({ live_target_pinned: false }))
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    await waitFor(() => screen.getByText('feature-x'))
    expect(screen.queryByTestId('restore-installed-build')).toBeNull()
  })

  it('is persistent while pinned, confirms, and posts to the gateway route', async () => {
    const posts = serve(
      fleetWith({ live_target_pinned: true, gateway_service_active: false }),
      { ok: true, restored: true, staged_only: true },
    )
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    const note = await screen.findByTestId('restore-installed-build')
    expect(note).toHaveTextContent('The dashboard runs a worktree, not the installed build.')
    // Persistent: no dismiss control, unlike the Switch back banner.
    expect(within(note).queryByLabelText('Dismiss')).toBeNull()

    fireEvent.click(within(note).getByRole('button', { name: 'Restore installed build' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('To finish, run kirocrew restart in a terminal outside any worktree folder.')).toBeInTheDocument()
    // Without a managed restart the dialog takes the button's words as its title,
    // so the two cannot disagree.
    expect(within(dialog).getAllByText('Stop using worktree')).toHaveLength(2)
    expect(within(dialog).queryByRole('button', { name: 'Restore installed build' })).toBeNull()
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Stop using worktree' }))
    })

    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].url).toBe('/api/gateway/live-target/restore')
    expect(JSON.parse(posts[0].body)).toEqual({})
    expect(screen.queryByText('Restarting — reconnecting…')).toBeNull()
    const pending = await screen.findByTestId('restore-installed-pending')
    expect(pending).toHaveTextContent('Still running the worktree. To finish, run kirocrew restart outside any worktree folder.')
    expect(within(pending).getByText('kirocrew restart').tagName).toBe('CODE')
    // The × dismisses the notice itself: nothing takes its place.
    fireEvent.click(within(pending).getByLabelText('Dismiss'))
    expect(screen.queryByTestId('restore-installed-pending')).toBeNull()
    expect(screen.queryByTestId('restore-installed-restart-pending')).toBeNull()
    expect(screen.queryByText(/Still running the worktree/)).toBeNull()
  })

  it('drops the restore instruction once a later Make Live pins the pointer again', async () => {
    let fleet: object = fleetWith({ live_target_pinned: true, gateway_service_active: false })
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, opts) => {
      const u = typeof url === 'string' ? url : (url as Request).url
      if (u.includes('/api/gateway/live-target/restore') && opts?.method === 'POST') {
        if (String(opts.body).includes('dry_run')) {
          return Promise.resolve(new Response(JSON.stringify({ ok: true, dry_run: true, plan: { restart: 'manual' } }), { status: 200 }))
        }
        return Promise.resolve(new Response(JSON.stringify({ ok: true, restored: true, staged_only: true }), { status: 200 }))
      }
      if (u.includes('/api/gateway/live-target/cutover') && opts?.method === 'POST') {
        fleet = fleetWith({ live_target_pinned: true, restore_restart_pending: false })
        return Promise.resolve(new Response(JSON.stringify({ ok: true, staged_only: true }), { status: 200 }))
      }
      if (u.includes('/fleet')) return Promise.resolve(new Response(JSON.stringify(fleet), { status: 200 }))
      return Promise.resolve(new Response(JSON.stringify({ total_mb: 51200 }), { status: 200 }))
    })
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    const note = await screen.findByTestId('restore-installed-build')
    fireEvent.click(within(note).getByRole('button', { name: 'Restore installed build' }))
    let dialog = await screen.findByRole('dialog')
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Stop using worktree' })) })
    await screen.findByTestId('restore-installed-pending')

    fireEvent.click(screen.getAllByRole('button', { name: /Make live/ })[0])
    dialog = await screen.findByRole('dialog')
    await act(async () => { fireEvent.click(within(dialog).getAllByRole('button', { name: /Make live/ }).at(-1)!) })
    await waitFor(() => expect(screen.queryByTestId('restore-installed-pending')).toBeNull())
    expect(await screen.findByTestId('restore-installed-build')).toBeInTheDocument()
  })

  it('keeps the restart command from server state across a reload until the restart', async () => {
    serve(fleetWith({ live_target_pinned: false, restore_restart_pending: true }))
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    const pending = await screen.findByTestId('restore-installed-pending')
    expect(pending).toHaveTextContent('Still running the worktree')
    expect(pending).toHaveTextContent('kirocrew restart')
    expect(screen.queryByTestId('restore-installed-build')).toBeNull()
  })

  it('shows no restart command once the restarted gateway reports nothing pending', async () => {
    serve(fleetWith({ live_target_pinned: false, restore_restart_pending: false }))
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    await waitFor(() => screen.getByText('feature-x'))
    expect(screen.queryByTestId('restore-installed-pending')).toBeNull()
    expect(screen.queryByTestId('restore-installed-restart-pending')).toBeNull()
  })

  it('picks the confirm text from the server plan, not from the service flag', async () => {
    // A foreground gateway reports gateway_service_active, but the plan says manual.
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, opts) => {
      const u = typeof url === 'string' ? url : (url as Request).url
      if (u.includes('/api/gateway/live-target/restore') && opts?.method === 'POST') {
        return Promise.resolve(new Response(JSON.stringify({ ok: true, dry_run: true, plan: { restart: 'manual' } }), { status: 200 }))
      }
      if (u.includes('/fleet')) {
        return Promise.resolve(new Response(JSON.stringify(fleetWith({ live_target_pinned: true, gateway_service_active: true })), { status: 200 }))
      }
      return Promise.resolve(new Response(JSON.stringify({ total_mb: 51200 }), { status: 200 }))
    })
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    const note = await screen.findByTestId('restore-installed-build')
    fireEvent.click(within(note).getByRole('button', { name: 'Restore installed build' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('To finish, run kirocrew restart in a terminal outside any worktree folder.')).toBeInTheDocument()
  })

  it('stays available when worktree discovery fails but the gateway is pinned', async () => {
    serve({ worktrees: [], error: 'no git', live_target_pinned: true })
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    const note = await screen.findByTestId('restore-installed-build')
    expect(within(note).getByRole('button', { name: 'Restore installed build' })).toBeEnabled()
  })

  it('clears a staged cutover that never ran with no restart and no reminder', async () => {
    const posts: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, opts) => {
      const u = typeof url === 'string' ? url : (url as Request).url
      if (u.includes('/api/gateway/live-target/restore') && opts?.method === 'POST') {
        if (String(opts.body).includes('dry_run')) {
          return Promise.resolve(new Response(JSON.stringify({ ok: true, dry_run: true, plan: { restart: 'none' } }), { status: 200 }))
        }
        posts.push(String(opts.body))
        return Promise.resolve(new Response(JSON.stringify({ ok: true, restored: true, cleared_only: true, notice: 'The live target is cleared.' }), { status: 200 }))
      }
      if (u.includes('/fleet')) {
        return Promise.resolve(new Response(JSON.stringify(fleetWith({ live_target_pinned: true, gateway_service_active: false })), { status: 200 }))
      }
      return Promise.resolve(new Response(JSON.stringify({ total_mb: 51200 }), { status: 200 }))
    })
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    const note = await screen.findByTestId('restore-installed-build')
    fireEvent.click(within(note).getByRole('button', { name: 'Restore installed build' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('A Make live was staged but never ran, so nothing restarts.')).toBeInTheDocument()
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Restore installed build' }))
    })
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(screen.queryByText('Restarting — reconnecting…')).toBeNull()
    expect(screen.queryByTestId('restore-installed-pending')).toBeNull()
  })

  it('posts nothing when the confirm is cancelled', async () => {
    const posts = serve(fleetWith({ live_target_pinned: true, gateway_service_active: true }))
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    const note = await screen.findByTestId('restore-installed-build')
    fireEvent.click(within(note).getByRole('button', { name: 'Restore installed build' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Restarts the dashboard on the installed build. Your worktrees are kept.')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Restore installed build' })).toBeInTheDocument()
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' })) })
    expect(posts).toHaveLength(0)
  })

  it('shows the refusal from the gateway in the persistent error notice', async () => {
    serve(
      fleetWith({ live_target_pinned: true, gateway_service_active: true }),
      { ok: false, code: 'restore_no_installer_record', error: 'no record of the installed build' },
    )
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    const note = await screen.findByTestId('restore-installed-build')
    fireEvent.click(within(note).getByRole('button', { name: 'Restore installed build' }))
    const dialog = await screen.findByRole('dialog')
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Restore installed build' }))
    })
    const err = await screen.findByTestId('gateway-restart-error')
    expect(err).toHaveTextContent('no record of the installed build')
  })
})

describe('DevFleetPage pending restore: no restart Kiro Crew refuses', () => {
  const desktopNotice =
    'Restore stops using the worktree. To finish, quit the Kiro Crew desktop app, then open a terminal '
    + '(not one inside a worktree folder) and run `kirocrew restart`. The dashboard stays on the worktree until you do.'

  it("shows Kiro Crew's own notice in the reminder, with the command set apart", async () => {
    serve(
      fleetWith({ live_target_pinned: true, gateway_service_active: false }),
      { ok: true, restored: true, staged_only: true, manual_restart: 'kirocrew restart', notice: desktopNotice },
    )
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    const note = await screen.findByTestId('restore-installed-build')
    fireEvent.click(within(note).getByRole('button', { name: 'Restore installed build' }))
    const dialog = await screen.findByRole('dialog')
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Stop using worktree' }))
    })
    const pending = await screen.findByTestId('restore-installed-pending')
    expect(pending).toHaveTextContent('quit the Kiro Crew desktop app, then open a terminal')
    expect(pending).not.toHaveTextContent('Still running the worktree')
    expect(within(pending).getByText('kirocrew restart').tagName).toBe('CODE')
  })

  it('falls back to the generic reminder when the answer carries no notice', async () => {
    serve(fleetWith({ live_target_pinned: false, restore_restart_pending: true }))
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    const pending = await screen.findByTestId('restore-installed-pending')
    expect(pending).toHaveTextContent('Still running the worktree. To finish, run kirocrew restart outside any worktree folder.')
  })

  it('offers no Restart while a restore waits on a manual restart', async () => {
    // A foreground gateway reports its service as active, but Kiro Crew refuses every
    // in-place restart until the owner restarts by hand (code restore_pending).
    serve(fleetWith({ live_target_pinned: false, restore_restart_pending: true, gateway_service_active: true }))
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    await screen.findByTestId('restore-installed-pending')
    expect(screen.queryByRole('button', { name: 'Restart gateway' })).toBeNull()
    expect(screen.queryByText('Restart')).toBeNull()
  })

  it('drops the reminder when the next read finds the restart already ran', async () => {
    // The owner restarts before any read reported the restore as pending: the next
    // read says nothing is pinned and nothing is pending.
    let fleet: object = fleetWith({ live_target_pinned: true, gateway_service_active: false, restore_restart_pending: false })
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, opts) => {
      const u = typeof url === 'string' ? url : (url as Request).url
      if (u.includes('/api/gateway/live-target/restore') && opts?.method === 'POST') {
        if (String(opts.body).includes('dry_run')) {
          return Promise.resolve(new Response(JSON.stringify({ ok: true, dry_run: true, plan: { restart: 'manual' } }), { status: 200 }))
        }
        fleet = fleetWith({ live_target_pinned: false, gateway_service_active: false, restore_restart_pending: false })
        return Promise.resolve(new Response(JSON.stringify({ ok: true, restored: true, staged_only: true }), { status: 200 }))
      }
      if (u.includes('/fleet')) return Promise.resolve(new Response(JSON.stringify(fleet), { status: 200 }))
      return Promise.resolve(new Response(JSON.stringify({ total_mb: 51200 }), { status: 200 }))
    })
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    const note = await screen.findByTestId('restore-installed-build')
    fireEvent.click(within(note).getByRole('button', { name: 'Restore installed build' }))
    const dialog = await screen.findByRole('dialog')
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Stop using worktree' }))
    })
    await waitFor(() => expect(screen.queryByTestId('restore-installed-build')).toBeNull())
    await waitFor(() => expect(screen.queryByTestId('restore-installed-pending')).toBeNull())
  })

  it("leads Kiro Crew's refusal with the page's own failure line", async () => {
    serve(
      fleetWith({ live_target_pinned: true, gateway_service_active: true }),
      { ok: false, code: 'restore_no_installer_record', error: 'no record of the installed build' },
    )
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    const note = await screen.findByTestId('restore-installed-build')
    fireEvent.click(within(note).getByRole('button', { name: 'Restore installed build' }))
    const dialog = await screen.findByRole('dialog')
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Restore installed build' }))
    })
    const err = await screen.findByTestId('gateway-restart-error')
    expect(err).toHaveTextContent('Could not restore the installed build: no record of the installed build')
  })

  it('still offers Restart on the same host when nothing is pending', async () => {
    serve(fleetWith({ live_target_pinned: false, restore_restart_pending: false, gateway_service_active: true }))
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    expect(await screen.findByRole('button', { name: 'Restart gateway' })).toBeInTheDocument()
  })
})
