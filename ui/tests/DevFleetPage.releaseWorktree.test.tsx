/**
 * DevFleetPage: the "Latest stable worktree" item in the toolbar's More
 * actions menu, which opens "New pod from a source" on `stable`, stopped after the
 * worktree.
 *
 * Prune merged and the More actions trigger are the toolbar's two controls
 * (max-two-buttons-per-row counts the trigger); Refresh and "Latest stable
 * worktree" are items in that labelled menu. The item's accessible name is its
 * visible label, which names the whole action, so it carries no `title` hint. The
 * route's worded refusal reaches the dialog. The menu is the page's own (`MenuBtn`):
 * its trigger opens on click and its items are the host's `Clickable` buttons.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { screen, waitFor, fireEvent, within } from '@testing-library/react'
import { renderWithProviders } from './helpers'

import DevFleetPage, { __resetDevFleetNoticesForTests } from '../src/DevFleetPage'

const FLEET = {
  worktrees: [{ name: 'main', is_main: true, running: false, has_dist: true, behind: 0 }],
}

/** Serve the fleet, and answer the create route with `create`. */
function mockFleet(create: () => Promise<Response>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    const u = typeof url === 'string' ? url : (url as Request).url
    if (u.includes('/source-pod') && init?.method === 'POST') return create()
    if (u.includes('/source-list')) return Promise.resolve(new Response(JSON.stringify({ ok: true, main: { name: 'main', commit: 'a'.repeat(12) }, stable_newest: '0.16.1', stable: [], insider: [], lts: [], branches: [], prs: [], channels: [], channel_problems: [], existing: {}, nightly: { available: false, note: 'n' } }), { status: 200 }))
    if (u.includes('/fleet')) return Promise.resolve(new Response(JSON.stringify(FLEET), { status: 200 }))
    if (u.includes('/disk')) return Promise.resolve(new Response(JSON.stringify({ total_mb: 1024 }), { status: 200 }))
    return Promise.resolve(new Response('{}', { status: 200 }))
  })
}

/** Open the page's own menu: its trigger toggles on click. */
function clickOpen(trigger: HTMLElement) {
  fireEvent.click(trigger)
}

async function openMore() {
  const trigger = await screen.findByTestId('fleet-toolbar-more')
  clickOpen(trigger)
  return trigger
}

beforeEach(() => {
  __resetDevFleetNoticesForTests()
  vi.restoreAllMocks()
})

describe('DevFleetPage Latest stable worktree', () => {
  it('keeps Prune merged as the one button and puts Refresh and Latest stable worktree in the menu', async () => {
    mockFleet(() => new Promise<Response>(() => {}))
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    const trigger = await screen.findByTestId('fleet-toolbar-more')
    expect(trigger).toHaveAccessibleName('More actions')
    expect(screen.getByRole('button', { name: 'Prune merged' })).toBeInTheDocument()
    // Neither is a toolbar button, and neither is on screen until the menu opens.
    expect(screen.queryByRole('button', { name: /^Refresh/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Latest stable worktree' })).toBeNull()
    expect(screen.queryByText('Latest stable worktree')).toBeNull()

    clickOpen(trigger)
    const menu = await screen.findByRole('menu')
    const item = within(menu).getByRole('button', { name: 'Latest stable worktree' })
    expect(item).not.toHaveAttribute('title')
    expect(within(menu).getByRole('button', { name: 'Refresh' })).toHaveAttribute('title', 'Refresh fleet')
  })

  it('opens New pod from a source on stable, stopped after the worktree', async () => {
    const fetchSpy = mockFleet(() => Promise.resolve(new Response(JSON.stringify({
      ok: true, job: { id: 'j1', source: 'stable', host: 'local', stop_after: 'worktree', status: 'running', steps: [{ key: 'resolve', state: 'active' }] },
    }), { status: 200 })))
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    await openMore()
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('button', { name: 'Latest stable worktree' }))
    const dialog = await screen.findByRole('dialog', { name: 'New pod from a source' })
    expect(within(dialog).getByRole('radio', { name: 'Worktree only' })).toBeChecked()
    fireEvent.click(within(dialog).getByTestId('source-start'))
    await waitFor(() => {
      const post = fetchSpy.mock.calls.find(([u, i]) => String(u).includes('/source-pod') && i?.method === 'POST')
      expect(post && JSON.parse(String(post[1]?.body))).toEqual({ source: 'stable', stop_after: 'worktree' })
    })
  })

  it('shows the route’s worded refusal', async () => {
    mockFleet(() => Promise.resolve(new Response(JSON.stringify({
      ok: false, code: 'not_advertised', error: 'No stable release is published on origin yet.',
    }), { status: 409 })))
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    await openMore()
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('button', { name: 'Latest stable worktree' }))
    const dialog = await screen.findByRole('dialog', { name: 'New pod from a source' })
    fireEvent.click(within(dialog).getByTestId('source-start'))
    expect(await within(dialog).findByText(/No stable release is published on origin yet\./)).toBeInTheDocument()
  })
})
