/**
 * Captured CLI output as a reason on the page: one plain sentence, the rest behind a
 * Details disclosure that is closed by default and selectable.
 *
 * The same rule as the backend's `cli_text`: a logger record (an optional time, a level
 * word, a logger name and a colon) is dropped wherever it appears; when the CLI's own
 * `pod: <message>` refusal line is there, the reason starts from it, without its prefix.
 * The backend already strips these at the source; the page applies the rule again so
 * text from an older backend, or from anything else that relays output, reads the same.
 */
import { i18nT } from './i18n'
import { ELSEWHERE_CODES, codeSentence } from './devFleetCodes'
import type { RemotePodState } from './devFleetHosts'

const LEVELS = '(?:TRACE|DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|CRITICAL|FATAL)'
const TIME = '(?:\\[?\\d{4}-\\d{2}-\\d{2}[T ]\\d{2}:\\d{2}(?::\\d{2}(?:[.,]\\d+)?)?(?:Z|[+-]\\d{2}:?\\d{2})?\\]?|\\[?\\d{2}:\\d{2}:\\d{2}(?:[.,]\\d+)?\\]?)'
const LOGGER = '[A-Za-z_][\\w.\\-]*(?:\\[\\d+\\])?'
const RECORDS = [
  new RegExp(`^\\s*(?:${TIME}\\s+)?\\[?${LEVELS}\\]?\\s+${LOGGER}\\s*[:\\-]\\s`),
  new RegExp(`^\\s*${TIME}\\s+(?:-\\s+)?${LOGGER}\\s+-\\s+${LEVELS}\\s+-\\s`),
  new RegExp(`^\\s*${LEVELS}:${LOGGER}:`),
  new RegExp(`^\\s*${TIME}\\s+\\[?${LEVELS}\\]?\\b`),
]
const REFUSAL = /^\s*pod:\s+/
const MAX_SENTENCE = 300

/** Whether a line is a logger record, by its shape alone. */
export const isLogRecord = (line: string): boolean => RECORDS.some((r) => r.test(line))

/** The reason without logger records, from the CLI's `pod:` line when there is one. */
export function cleanReason(text: string | null | undefined): string {
  if (!text) return ''
  let lines = text.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim() && !isLogRecord(l))
  const at = lines.findIndex((l) => REFUSAL.test(l))
  if (at >= 0) {
    lines = lines.slice(at)
    lines[0] = lines[0].replace(REFUSAL, '')
  }
  return lines.join('\n').trim()
}

/** `{summary, details}`: the first sentence, and the whole reason when it says more. */
export function splitReason(text: string | null | undefined, max = MAX_SENTENCE): { summary: string; details: string } {
  const whole = cleanReason(text)
  if (!whole) return { summary: '', details: '' }
  const m = /[.!?](?=\s+\S)|\n/.exec(whole)
  let summary = (m ? whole.slice(0, m.index + (whole[m.index] === '\n' ? 0 : 1)) : whole).trim()
  if (summary.length > max) summary = shorten(summary, max)
  return { summary, details: whole === summary ? '' : whole }
}

/**
 * A first "sentence" longer than *max* (a cloud error often joins its clauses with
 * ": " and never ends one): cut at the last clause mark before *max*, else at a word,
 * with an ellipsis. The whole text stays in Details.
 */
function shorten(sentence: string, max: number): string {
  const head = sentence.slice(0, max - 1)
  const clause = Math.max(head.lastIndexOf(': '), head.lastIndexOf('; '), head.lastIndexOf(' - '), head.lastIndexOf(', '))
  const word = head.lastIndexOf(' ')
  const at = clause > max / 3 ? clause : word > max / 2 ? word : head.length
  return head.slice(0, at).replace(/[\s:;,.-]+$/, '') + '\u2026'
}

/** The longest reason a narrow one-line slot (a host's row in the rail) shows. */
export const MAX_SLOT_SENTENCE = 90

/** A reason's first sentence, for a toast or a one-line slot. */
export const reasonSummary = (text: string | null | undefined, max = MAX_SENTENCE): string => splitReason(text, max).summary

/** One sentence, and a closed, selectable Details disclosure with the rest. */
export function ReasonText({ text, testId, render }: {
  text: string | null | undefined
  testId?: string
  /** Wrap the sentence (a translated frame around it, say). */
  render?: (summary: string) => string
}) {
  const { summary, details } = splitReason(text)
  if (!summary) return null
  return (
    <span className="dfl-reason" data-testid={testId}>
      <span data-testid={testId ? `${testId}-summary` : undefined}>{render ? render(summary) : summary}</span>
      {details ? (
        <details className="dfl-details" data-testid={testId ? `${testId}-details` : undefined}>
          <summary>{i18nT('pages.devFleetPage.reason_details')}</summary>
          <pre className="dfl-details-pre">{details}</pre>
        </details>
      ) : null}
    </span>
  )
}

/**
 * Why a pod on a host failed: one short sentence, and Kiro Crew's own error with the
 * host job's log tail as Details. A job Kiro Crew judged dead or stuck reads in the
 * reader's language; any other failure is its own first sentence.
 */
export function remoteFailureReason(s: Pick<RemotePodState, 'error' | 'failureKind' | 'logTail'>): { summary: string; details: string } {
  const error = cleanReason(s.error)
  const summary = codeSentence(s.failureKind) || splitReason(error).summary
  const details = [error, s.logTail.trim()].filter(Boolean).join('\n\n')
  return { summary, details: details === summary ? '' : details }
}

/**
 * A row action's toast. Pods, worktrees and the live target belong to the computer, so
 * an answer that says something else already did it (`already_running`, a stage another
 * tab changed) is an ordinary outcome and reads as info, never as a failure this page
 * caused. A refusal with a code the page knows reads in the reader's language.
 */
export function outcomeToast(
  r: { ok?: boolean; code?: unknown; error?: string | null } | null | undefined,
  okText: string,
  failText: string,
): { text: string; type: 'success' | 'info' | 'error' } {
  const own = codeSentence(r?.code)
  if (own && (r?.ok || ELSEWHERE_CODES.has(String(r?.code)))) return { text: own, type: 'info' }
  if (r?.ok) return { text: okText, type: 'success' }
  return { text: own || reasonSummary(r?.error) || failText, type: 'error' }
}
