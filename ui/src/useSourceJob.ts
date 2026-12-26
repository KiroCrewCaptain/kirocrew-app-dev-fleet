/**
 * The source picker's poll of one source job (`GET source-pod?id=`), kept out of the
 * page's owner modules, which export no hook (`tests/DevFleetPage.owners.test.tsx`).
 */
import { useEffect, useRef, useState } from 'react'
import { DevFleetApiError } from './devFleetApi'
import { fetchSourceJob, type SourceJob } from './devFleetSources'
import { i18nT } from './i18n'

const POLL_MS = 1500
/** Failed reads of a source job in a row before its state is shown as unknown. */
const JOB_MISSES = 8

/**
 * Poll one source job until it ends; `onEnd` runs once when it does. A failed read is
 * tried again on the next tick, and a parent that redraws (a new `onEnd` each render)
 * neither restarts the wait nor stops the poll: `onEnd` is read through a ref.
 */
export function useSourceJob(first: SourceJob | null, onEnd: (j: SourceJob) => void): SourceJob | null {
  const [job, setJob] = useState<SourceJob | null>(first)
  const [misses, setMisses] = useState(0)
  const ended = useRef(false)
  const endRef = useRef(onEnd)
  endRef.current = onEnd
  useEffect(() => { setJob(first); setMisses(0); ended.current = false }, [first])
  const id = job?.id ?? ''
  const running = job?.status === 'running'
  useEffect(() => {
    if (!job || running || ended.current) return
    ended.current = true
    endRef.current(job)
  }, [job, running])
  useEffect(() => {
    if (!id || !running) return
    let live = true
    const t = setTimeout(() => {
      fetchSourceJob(id)
        .then((j) => { if (live) { setJob(j); setMisses(0) } })
        .catch((e: unknown) => {
          if (!live) return
          // The gateway no longer knows the job (a restart, or 20 newer ones), or reads keep
          // failing: its state is unknown, and the poll stops rather than spin for ever.
          if ((e instanceof DevFleetApiError && e.status === 404) || misses + 1 >= JOB_MISSES) {
            setJob((j) => (j ? { ...j, status: 'failed', code: 'state_unknown', error: i18nT('pages.devFleetPage.pod_state_unknown') } : j))
            return
          }
          // The next tick tries again: a changed count is what schedules it.
          setMisses((n) => n + 1)
        })
    }, POLL_MS)
    return () => { live = false; clearTimeout(t) }
  }, [id, running, job, misses])
  return job
}
