/**
 * The short sentence the page shows for a code Kiro Crew or this app's backend answers,
 * in the reader's language. A refusal code the page has no entry for keeps the
 * backend's own sentence (`hosts_seam._TEXTS`, which the agent tools say too).
 */
import { i18nT } from './i18n'

const CODE_KEYS: Record<string, string> = {
  // A pod on a host that Kiro Crew judged dead or stuck (`phase: "failed"`).
  job_gone: 'pages.devFleetPage.remote_job_gone',
  phase_timed_out: 'pages.devFleetPage.remote_phase_timed_out',
  job_stopped: 'pages.devFleetPage.remote_job_stopped',
  // Something other than this app already did what the action asked.
  already_running: 'pages.devFleetPage.already_running',
  already_stopped: 'pages.devFleetPage.already_stopped',
  // A running pod was left running; the settings it was given wait for its next start.
  recorded_for_next_boot: 'pages.devFleetPage.recorded_for_next_boot',
  already_gone: 'pages.devFleetPage.already_gone',
  // A source's update stopped before a Windows pod, for the owner's yes.
  pod_reset_needs_yes: 'pages.devFleetPage.source_reset_needed',
  provision_elsewhere: 'pages.devFleetPage.provision_elsewhere',
  // The live target moved since the page read it (Kiro Crew's cutover codes).
  stage_changed: 'pages.devFleetPage.live_changed_elsewhere',
  undo_changed: 'pages.devFleetPage.live_changed_elsewhere',
  already_live: 'pages.devFleetPage.live_changed_elsewhere',
}

/** The page's sentence for *code*, or null when the page has none of its own. */
export function codeSentence(code: unknown): string | null {
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(CODE_KEYS, code) ? i18nT(CODE_KEYS[code]) : null
}

/** Codes that are an ordinary outcome of something else acting, not a failure. */
export const ELSEWHERE_CODES: ReadonlySet<string> = new Set([
  'already_running', 'already_stopped', 'already_gone', 'provision_elsewhere',
  'stage_changed', 'undo_changed', 'already_live',
  // Another process holds the checkout's lock, or this process's own run is going.
  'busy_elsewhere', 'sync_already_running',
  // The host no longer had the commits a send was cut against, and Kiro Crew sent again.
  'bases_gone',
])
