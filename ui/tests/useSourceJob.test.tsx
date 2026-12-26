/**
 * The source job's progress poll: one failed read does not stop it, and a parent that
 * redraws every few hundred milliseconds (a build's log) does not hold it back.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render } from '@testing-library/react'
import { useEffect, useState } from 'react'

const fetchSourceJob = vi.fn()
vi.mock('../src/devFleetSources', async (orig) => ({ ...(await orig<object>()), fetchSourceJob: (id: string) => fetchSourceJob(id) }))

import { useSourceJob } from '../src/useSourceJob'
import type { SourceJob } from '../src/devFleetSources'

const job = (status: string, step = 'active'): SourceJob => ({
  id: 'j1', source: 'stable', host: 'local', stop_after: 'start', status,
  steps: [{ key: 'build', state: step }], name: 'w', label: '', commit: '', updated: false, code: '', error: '', detail: '', port: null,
} as unknown as SourceJob)

function Probe({ first, onEnd, redrawMs }: { first: SourceJob; onEnd: (j: SourceJob) => void; redrawMs: number }) {
  const [, setN] = useState(0)
  useEffect(() => { const t = setInterval(() => setN((n) => n + 1), redrawMs); return () => clearInterval(t) }, [redrawMs])
  // A new `onEnd` every render, as the page passes one.
  const j = useSourceJob(first, (x) => onEnd(x))
  return <span data-testid="state">{j?.status}/{j?.steps[0]?.state}</span>
}

describe('useSourceJob', () => {
  beforeEach(() => { vi.useFakeTimers(); fetchSourceJob.mockReset() })
  afterEach(() => { vi.useRealTimers() })

  it('keeps polling after a failed read, while the parent redraws every 300 ms', async () => {
    fetchSourceJob
      .mockRejectedValueOnce(new Error('gateway busy'))
      .mockResolvedValueOnce(job('running', 'active'))
      .mockResolvedValueOnce(job('done', 'done'))
    const onEnd = vi.fn()
    const first = job('running')
    const view = render(<Probe first={first} onEnd={onEnd} redrawMs={300} />)
    for (let i = 0; i < 30 && fetchSourceJob.mock.calls.length < 3; i++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    }
    expect(fetchSourceJob).toHaveBeenCalledTimes(3)
    await act(async () => { await vi.advanceTimersByTimeAsync(10) })
    expect(view.getByTestId('state').textContent).toBe('done/done')
    expect(onEnd).toHaveBeenCalledTimes(1)
    // Ended: no more reads.
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(fetchSourceJob).toHaveBeenCalledTimes(3)
  })

  it('counts only failed reads in a row: a good read between them starts the count again', async () => {
    const reads = [...Array(5).fill(null), 'running', ...Array(5).fill(null), 'done']
    for (const status of reads) {
      if (status) fetchSourceJob.mockResolvedValueOnce(job(status, status === 'done' ? 'done' : 'active'))
      else fetchSourceJob.mockRejectedValueOnce(new Error('gateway busy'))
    }
    const onEnd = vi.fn()
    const first = job('running')
    const view = render(<Probe first={first} onEnd={onEnd} redrawMs={300} />)
    for (let i = 0; i < 60 && fetchSourceJob.mock.calls.length < reads.length; i++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(10) })
    expect(fetchSourceJob).toHaveBeenCalledTimes(reads.length)
    expect(view.getByTestId('state').textContent).toBe('done/done')
    expect(onEnd).toHaveBeenCalledTimes(1)
  })
})

describe('useSourceJob, a job the gateway lost', () => {
  beforeEach(() => { vi.useFakeTimers(); fetchSourceJob.mockReset() })
  afterEach(() => { vi.useRealTimers() })

  it('reads unknown and stops when reads keep failing', async () => {
    fetchSourceJob.mockRejectedValue(new Error('gateway busy'))
    const onEnd = vi.fn()
    const view = render(<Probe first={job('running')} onEnd={onEnd} redrawMs={300} />)
    for (let i = 0; i < 40; i++) await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    expect(view.getByTestId('state').textContent).toBe('failed/active')
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onEnd.mock.calls[0][0].error).toBe('State unknown')
    const calls = fetchSourceJob.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(fetchSourceJob.mock.calls.length).toBe(calls)
  })
})
