/**
 * DevFleetPage: "New pod from a source", the one picker for channels, versions,
 * branches and pull requests, and the progress of the chain the gateway runs.
 *
 * The button sits at the Branches heading. The picker lists the channels (main, the
 * nightly with the commit it was built from, insider, stable, lts), the versions of
 * the current and previous release line, configured channels, open pull requests (a
 * fork marked) and branches; anything else is typed. Start sends the source, the
 * chosen step and the rail's host to `source-pod`, then polls the job. A fork waits
 * for a confirm naming its author; a typed one the list does not hold is read first. A source with a worktree reads "Update and
 * rebuild". A worktree whose source moved on the remote shows "Pull and rebuild",
 * which starts that source at once.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, screen, waitFor, fireEvent, within } from '@testing-library/react'
import { renderWithProviders } from './helpers'

import DevFleetPage, { __resetDevFleetNoticesForTests } from '../src/DevFleetPage'

const A = 'a'.repeat(40)
const FLEET = {
  worktrees: [
    { name: 'main', is_main: true, running: false, has_dist: true, behind: 0 },
    { name: 'feat-x', is_main: false, running: false, has_dist: true, behind: 0, branch: 'feat/x' },
  ],
  pods_available: true,
}

const LIST = {
  ok: true,
  remote: 'origin',
  note: 'server note',
  main: { name: 'main', commit: 'aaaaaaaaaaaa' },
  nightly: { available: true, label: 'nightly: main at bbbbbbb', commit: 'bbbbbbbbbbbb', built: '2026-12-21 06:07 UTC', note: '' },
  insider: [{ version: '0.17.0-rc.3', commit: 'cccccccccccc' }],
  insider_newest: '0.17.0-rc.3',
  stable: [{ version: '0.16.1', commit: 'dddddddddddd' }],
  stable_newest: '0.16.1',
  lts: [{ version: '0.3.0', commit: 'eeeeeeeeeeee' }],
  older: { stable: 30, insider: 120 },
  branches: [{ name: 'feat/x', commit: '111111111111' }, { name: 'feat/y', commit: '222222222222' }],
  prs: [
    { number: 9, title: 'Fork change', author: 'stranger', head: 'patch-1', commit: '9f'.repeat(20), fork: true },
    { number: 7, title: 'Add x', author: 'someone', head: 'feat/x', fork: false },
  ],
  channels: [{ id: 'partner-beta', label: 'Partner beta', remote: 'partner', versions: ['2.1.0', '2.0.0'], error: '', owner_only: true, pinned: false }],
  channel_problems: ['channel 2: kind must be tag or branch'],
  existing: { 'branch:feat/x': 'feat-x' },
}

type Call = { url: string; method: string; body: unknown }

function job(status: string, extra: Record<string, unknown> = {}) {
  const steps = ['resolve', 'fetch', 'worktree', 'build', 'start'].map((key) => ({
    key, state: status === 'running' ? (key === 'resolve' ? 'active' : 'pending') : 'done',
  }))
  return { id: 'j1', source: 'stable', host: 'local', stop_after: 'start', status, steps, name: 'stable-0-16-1', label: 'v0.16.1', commit: 'dddddddddddd', updated: false, code: '', error: '', detail: '', port: 7800, ...extra }
}

const UNLISTED = { number: 1234, title: 'Old fork', author: 'stranger', head: 'patch-2', commit: '12'.repeat(20), fork: true }

function mock({ start, moved = [], list = LIST, onePr = UNLISTED }: { start?: () => Response; moved?: unknown[]; list?: unknown; onePr?: unknown } = {}) {
  const calls: Call[] = []
  let polls = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    const u = typeof url === 'string' ? url : (url as Request).url
    const method = init?.method || 'GET'
    calls.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : null })
    const json = (b: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(b), { status }))
    if (u.includes('/source-list?pr=')) return json({ ok: true, pr: onePr })
    if (u.includes('/source-list')) return json(list)
    if (u.includes('/source-moved')) return json({ ok: true, moved })
    if (u.includes('/source-pod') && method === 'POST') return Promise.resolve(start ? start() : new Response(JSON.stringify({ ok: true, job: job('running') }), { status: 200 }))
    if (u.includes('/source-pod?id=')) { polls += 1; return json({ ok: true, job: job(polls > 1 ? 'done' : 'running') }) }
    if (u.includes('/fleet')) return json(FLEET)
    if (u.includes('/disk')) return json({ total_mb: 1024 })
    return json({})
  })
  return calls
}

async function openPicker() {
  renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
  fireEvent.click(await screen.findByTestId('fleet-new-pod-source'))
  const dialog = await screen.findByRole('dialog', { name: 'New pod from a source' })
  await within(dialog).findByTestId('source-row-main')
  return dialog
}

beforeEach(() => {
  __resetDevFleetNoticesForTests()
  vi.restoreAllMocks()
})

describe('New pod from a source', () => {
  it('is a primary button at the Branches heading', async () => {
    mock()
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    const button = await screen.findByTestId('fleet-new-pod-source')
    expect(button).toHaveAccessibleName('New pod from a source')
    expect(button.closest('section')?.querySelector('h2')?.textContent).toMatch(/Branches/)
  })

  it('lists the channels, the recent versions, configured channels, pull requests and branches', async () => {
    mock()
    const d = await openPicker()
    expect(within(d).getByTestId('source-row-main')).toHaveTextContent('newest commit, aaaaaaa')
    const nightly = within(d).getByTestId('source-row-nightly')
    expect(nightly).toHaveTextContent('nightly')
    expect(within(nightly).getByText('main at bbbbbbb, built 2026-12-21 06:07 UTC')).toBeInTheDocument()
    expect(within(d).getByTestId('source-row-insider')).toHaveTextContent('newest: 0.17.0-rc.3')
    expect(within(d).getByTestId('source-row-stable')).toHaveTextContent('newest: 0.16.1')
    expect(within(d).getByTestId('source-row-lts')).toHaveTextContent('newest: 0.3.0')
    expect(within(d).getByTestId('source-row-stable:0.16.1')).toHaveTextContent('v0.16.1')
    expect(within(d).getByTestId('source-row-channel:partner-beta')).toHaveTextContent('Partner beta')
    expect(within(d).getByTestId('source-row-channel:partner-beta:2.0.0')).toBeInTheDocument()
    expect(within(d).getByTestId('source-row-pr:9')).toHaveTextContent('Fork')
    expect(within(d).getByTestId('source-row-pr:7')).not.toHaveTextContent('Fork')
    expect(within(d).getByTestId('source-row-branch:feat/y')).toBeInTheDocument()
    expect(within(d).getByTestId('source-older')).toHaveTextContent('Older: type a version, e.g. stable:0.9.0')
    expect(within(d).getByTestId('source-channel-problem')).toHaveTextContent('kind must be tag or branch')
    // One short line each: where it starts, and that a source pod is not the shipped build;
    // the differences sit behind the info tip.
    expect(within(d).getByTestId('source-where').textContent).toBe('Starts on This computer.')
    const note = within(d).getByTestId('source-build-note')
    expect(note).toHaveTextContent('Not the shipped build')
    expect(within(note).getByLabelText('Not the shipped build')).toHaveTextContent("Reports the next version and a source build, and uses this computer's engine.")
  })

  it('says the nightly cannot be read and does not offer it then', async () => {
    mock({ list: { ...LIST, nightly: { available: false, label: '', commit: '', built: '', note: 'The nightly feed could not be read.' } } })
    const d = await openPicker()
    const row = within(d).getByTestId('source-row-nightly')
    expect(row).toHaveTextContent('The nightly feed could not be read.')
    expect(within(row).getByRole('radio')).toBeDisabled()
  })

  it('starts the chosen source with the chosen step and polls it to the end', async () => {
    const calls = mock()
    const d = await openPicker()
    fireEvent.click(within(within(d).getByTestId('source-row-stable')).getByRole('radio'))
    fireEvent.click(within(d).getByRole('radio', { name: 'Build, do not start' }))
    fireEvent.click(within(d).getByTestId('source-start'))
    await within(d).findByTestId('source-progress')
    const post = calls.find((c) => c.url.includes('/source-pod') && c.method === 'POST')
    expect(post?.body).toEqual({ source: 'stable', stop_after: 'build' })
    expect(await within(d).findByTestId('source-job-done', {}, { timeout: 5000 })).toHaveTextContent('Pod stable-0-16-1 is up.')
    expect(within(d).getByTestId('source-step-build')).toHaveAttribute('data-state', 'done')
  }, 10000)

  it('takes a typed branch, pull request number or commit', async () => {
    const calls = mock({ onePr: { ...UNLISTED, fork: false } })
    const d = await openPicker()
    fireEvent.change(within(d).getByLabelText('Branch, #PR or commit'), { target: { value: '#1234' } })
    fireEvent.click(within(within(d).getByTestId('source-row-pr:1234')).getByRole('radio'))
    await waitFor(() => expect(within(d).getByTestId('source-start')).toBeEnabled())
    fireEvent.click(within(d).getByTestId('source-start'))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && (c.body as { source?: string })?.source === 'pr:1234')).toBe(true))
  })

  it('reads a typed fork the list does not hold, and starts it after its confirm', async () => {
    const calls = mock()
    const d = await openPicker()
    fireEvent.change(within(d).getByLabelText('Branch, #PR or commit'), { target: { value: '#1234' } })
    fireEvent.click(within(within(d).getByTestId('source-row-pr:1234')).getByRole('radio'))
    const confirm = await within(d).findByTestId('source-fork-confirm')
    expect(calls.filter((c) => c.url.includes('/source-list?pr=')).map((c) => c.url)).toEqual(['/api/apps/dev-fleet/source-list?pr=1234'])
    expect(confirm).toHaveTextContent('Fork #1234 by stranger at 121212121212 runs here as you.')
    expect(within(d).getByTestId('source-start')).toBeDisabled()
    fireEvent.click(within(confirm).getByRole('checkbox'))
    fireEvent.click(within(d).getByTestId('source-start'))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual(
      { source: 'pr:1234', stop_after: 'start', confirm_fork: 1234, confirm_head: '12'.repeat(20) }))
  })

  it('says to sign in to gh when a typed pull request cannot be read', async () => {
    const calls = mock({ list: { ...LIST, prs: null }, onePr: null })
    const d = await openPicker()
    fireEvent.change(within(d).getByLabelText('Branch, #PR or commit'), { target: { value: '#1234' } })
    fireEvent.click(within(within(d).getByTestId('source-row-pr:1234')).getByRole('radio'))
    expect(await within(d).findByTestId('source-fork-no-head')).toHaveTextContent(
      'The head commit of #1234 could not be read, so it cannot start. Sign in to gh to list pull requests')
    expect(within(d).queryByTestId('source-fork-confirm')).toBeNull()
    expect(within(d).getByTestId('source-start')).toBeDisabled()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it.each([['the list does not hold', 1234], ['the list holds', 7]])('pulls a pull request of this repository that %s without a click', async (_where, number) => {
    const calls = mock({ moved: [{ name: 'pr-x', source: `pr:${number}`, at: A.slice(0, 12), now: '121212121212' }], onePr: { ...UNLISTED, fork: false } })
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    fireEvent.click(await screen.findByTestId('source-pull-pr-x'))
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST' && c.url.includes('/source-pod')).map((c) => c.body)).toEqual([{ source: `pr:${number}`, stop_after: 'start' }]))
  })

  it('starts nothing by itself when another source is picked while the pull request is read', async () => {
    let answer: (r: Response) => void = () => {}
    const calls = mock({ moved: [{ name: 'pr-x', source: 'pr:1234', at: A.slice(0, 12), now: '121212121212' }] })
    const plain = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation((url, init) => (String(url).includes('/source-list?pr=')
      ? new Promise<Response>((resolve) => { answer = resolve }) : plain(url, init)))
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    fireEvent.click(await screen.findByTestId('source-pull-pr-x'))
    fireEvent.click(within(await screen.findByTestId('source-row-branch:feat/y')).getByRole('radio'))
    await act(async () => { answer(new Response(JSON.stringify({ ok: true, pr: { ...UNLISTED, fork: false } }), { status: 200 })) })
    expect(calls.some((c) => c.method === 'POST' && c.url.includes('/source-pod'))).toBe(false)
    expect(screen.getByTestId('source-start')).toBeEnabled()
  })

  it('waits for the confirm when a fork whose head moved is pulled', async () => {
    const calls = mock({ moved: [{ name: 'pr-1234', source: 'pr:1234', at: A.slice(0, 12), now: '121212121212' }] })
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    fireEvent.click(await screen.findByTestId('source-pull-pr-1234'))
    expect(await screen.findByTestId('source-fork-confirm')).toHaveTextContent('at 121212121212')
    expect(calls.some((c) => c.method === 'POST' && c.url.includes('/source-pod'))).toBe(false)
  })

  it('starts a fork only after a confirm that names its author and its head commit', async () => {
    const calls = mock()
    const d = await openPicker()
    fireEvent.click(within(within(d).getByTestId('source-row-pr:9')).getByRole('radio'))
    const confirm = within(d).getByTestId('source-fork-confirm')
    expect(confirm).toHaveTextContent('Fork #9 by stranger at 9f9f9f9f9f9f runs here as you. Start anyway.')
    expect(within(d).getByTestId('source-start')).toBeDisabled()
    fireEvent.click(within(confirm).getByRole('checkbox'))
    fireEvent.click(within(d).getByTestId('source-start'))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual(
      { source: 'pr:9', stop_after: 'start', confirm_fork: 9, confirm_head: '9f'.repeat(20) }))
  })

  it('offers no confirm for a fork whose head commit could not be read', async () => {
    const prs = [{ number: 9, title: 'Fork change', author: 'stranger', head: 'patch-1', commit: '', fork: true }]
    const calls = mock({ list: { ...LIST, prs } })
    const d = await openPicker()
    fireEvent.click(within(within(d).getByTestId('source-row-pr:9')).getByRole('radio'))
    expect(within(d).queryByTestId('source-fork-confirm')).toBeNull()
    expect(within(d).getByTestId('source-fork-no-head')).toHaveTextContent(
      'The head commit of #9 could not be read, so it cannot start.')
    expect(within(d).getByTestId('source-start')).toBeDisabled()
    fireEvent.click(within(d).getByTestId('source-start'))
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('asks before an update deletes a Windows pod\'s data, then sends the yes', async () => {
    let posts = 0
    const calls = mock({
      start: () => {
        posts += 1
        const answer = posts === 1
          ? job('failed', { code: 'pod_reset_needs_yes', error: 'gateway text', steps: [{ key: 'start', state: 'failed' }] })
          : job('running')
        return new Response(JSON.stringify({ ok: true, job: { ...answer, id: `j${posts}` } }), { status: 200 })
      },
    })
    const d = await openPicker()
    fireEvent.click(within(within(d).getByTestId('source-row-pr:9')).getByRole('radio'))
    fireEvent.click(within(within(d).getByTestId('source-fork-confirm')).getByRole('checkbox'))
    fireEvent.click(within(d).getByTestId('source-start'))
    expect(await within(d).findByTestId('source-job-error')).toHaveTextContent(
      'A Windows pod cannot restart. Updating it deletes its data.')
    const button = within(d).getByTestId('source-reset')
    expect(button).toHaveTextContent('Delete its data and restart')
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1)
    fireEvent.click(button)
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2))
    expect(calls.filter((c) => c.method === 'POST')[1].body).toEqual(
      { source: 'pr:9', stop_after: 'start', confirm_fork: 9, confirm_head: '9f'.repeat(20), confirm_reset: true })
    await waitFor(() => expect(within(d).queryByTestId('source-reset')).toBeNull())
  })

  it('offers a source with a worktree as Update and rebuild', async () => {
    mock()
    const d = await openPicker()
    fireEvent.click(within(within(d).getByTestId('source-row-pr:7')).getByRole('radio'))
    expect(within(d).getByTestId('source-existing')).toHaveTextContent('Updates feat-x, fast-forward only')
    expect(within(d).getByTestId('source-start')).toHaveTextContent('Update and rebuild')
  })

  it('says a channel on another remote is the owner\'s', async () => {
    mock()
    const d = await openPicker()
    fireEvent.click(within(within(d).getByTestId('source-row-channel:partner-beta')).getByRole('radio'))
    expect(d).toHaveTextContent('Owner only (remote partner)')
  })

  it('shows the gateway\'s refusal', async () => {
    mock({ start: () => new Response(JSON.stringify({ ok: false, code: 'chain_busy', error: 'Another source is being set up; wait for it, then try again.' }), { status: 409 }) })
    const d = await openPicker()
    fireEvent.click(within(within(d).getByTestId('source-row-main')).getByRole('radio'))
    fireEvent.click(within(d).getByTestId('source-start'))
    expect(await within(d).findByTestId('source-start-error')).toHaveTextContent('Another source is being set up')
  })

  it('offers Pull and rebuild on a worktree whose source moved, and starts it at once', async () => {
    const calls = mock({ moved: [{ name: 'feat-x', source: 'branch:feat/x', at: A.slice(0, 12), now: 'bbbbbbbbbbbb' }] })
    renderWithProviders(<DevFleetPage />, { route: '/dev-fleet' })
    const strip = await screen.findByTestId('source-moved')
    expect(strip).toHaveTextContent('feat-x moved: aaaaaaa → bbbbbbb')
    fireEvent.click(within(strip).getByTestId('source-pull-feat-x'))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url.includes('/source-pod'))?.body).toEqual({ source: 'branch:feat/x', stop_after: 'start' }))
    expect(await screen.findByTestId('source-progress')).toBeInTheDocument()
  })
})
