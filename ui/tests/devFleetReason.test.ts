/** The page's reading of captured CLI output: logger records out, the CLI's own refusal first. */
import { describe, it, expect } from 'vitest'
import { cleanReason, isLogRecord, outcomeToast, splitReason } from '../src/devFleetReason'

describe('a reason from captured output', () => {
  it.each([
    '2026-12-21 01:10:02,331 WARNING kiro_crew.config.loader: Config: unrecognized keys',
    '2026-12-21T01:10:02Z ERROR kiro_crew.pod: boom',
    '[2026-12-21 01:10:02] INFO app.thing: started',
    'WARNING kiro_crew.config.loader: Config: unrecognized keys',
    'WARNING:root:something',
    '2026-12-21 01:10:02,331 - kiro_crew.x - WARNING - text',
    '01:10:02 DEBUG mod: x',
  ])('drops the logger record %s', (line) => {
    expect(isLogRecord(line)).toBe(true)
  })

  it.each([
    'pod: cannot start the pod',
    'Raw systemctl error: Failed to connect to bus',
    'Error: pod up failed',
    'the gateway\'s pod relay answered HTTP 403: App "Dev Fleet" cannot call /api/apps/dev-fleet/pod-relay yet.',
  ])('keeps %s', (line) => {
    expect(isLogRecord(line)).toBe(false)
  })

  it('starts from the CLI\'s refusal line and splits its first sentence', () => {
    const raw = 'WARNING kiro_crew.config.loader: x\nnoise before\npod: one thing failed. Then another.\nRaw detail: more'
    expect(cleanReason(raw)).toBe('one thing failed. Then another.\nRaw detail: more')
    expect(splitReason(raw)).toEqual({ summary: 'one thing failed.', details: 'one thing failed. Then another.\nRaw detail: more' })
  })

  it('does not split a path or a version at its dots', () => {
    expect(splitReason('cannot call /api/apps/dev-fleet/pod-relay yet.').details).toBe('')
    expect(splitReason('needs Kiro Crew 0.18.0 or newer. Update it.').summary).toBe('needs Kiro Crew 0.18.0 or newer.')
  })

  it('caps a sentence with no end', () => {
    const { summary, details } = splitReason('x'.repeat(500))
    expect(summary.length).toBe(300)
    expect(details.length).toBe(500)
  })
})

describe('a pod start that recorded settings for the next boot', () => {
  it('says the pod was left running and the change waits for its next start', () => {
    expect(outcomeToast({ ok: true, code: 'recorded_for_next_boot' }, 'Pod feat is up', 'failed')).toEqual({
      text: 'Left running; applies at next start',
      type: 'info',
    })
  })
})
