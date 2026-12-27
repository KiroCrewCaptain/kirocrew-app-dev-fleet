/**
 * What the Dev Fleet page shows between its header and the hosts and rows: the
 * Restore installed build control, the Switch back banner, the restart and row-action failures and the disk-usage
 * failure. These stay in view.
 *
 * The standing notes (the serving install, pods unavailable, the gateway
 * service, the inferred main checkout) explain the host rather than ask for an
 * action, so they sit behind one chip in the toolbar and open in a panel under
 * it (`DevFleetStandingNotes`).
 */
import { type RefObject, type Dispatch, type SetStateAction } from 'react'
import { Btn } from './host/ui'
import { Clickable } from './host/ui'
import { ErrorNotice } from './host/ui'
import { X, Undo2, Info, AlertTriangle, RotateCcw } from 'lucide-react'
import { i18nT } from './i18n'
import { persistDismissedUndoKey, type Worktree, type UndoTarget } from './devFleetPageModel'
import { iconLabel } from './DevFleetPageRow'

const CODE_CLASS = 'break-all rounded bg-bg px-1.5 py-0.5 text-text-strong select-text'

/** *text* with each `backticked` span set apart as code, so the command can be copied. */
function withCode(text: string) {
  return text.split('`').map((part, i) => (i % 2 === 1
    ? <code key={i} className={CODE_CLASS}>{part}</code>
    : <span key={i}>{part}</span>))
}

/** The notices between the page header and the hosts and rows. */
export function DevFleetPageNotices({
  diskFailed, diskError, actionError, actionErrorRef, dismissActionError, gatewayError,
  setGatewayError, setDismissedUndoKey, gatewayMutating, makeLive, pinned, restoreInstalled,
  restorePending, restoreDismissed, setRestoreDismissed, restartCmd, restoreNotice, undoTarget, undoCurrent, undoKey,
  showUndoBanner, noFleet,
}: {
  diskFailed: boolean
  diskError: Error | null
  actionError: string | null
  actionErrorRef: RefObject<HTMLDivElement>
  dismissActionError: () => void
  gatewayError: string | null
  setGatewayError: Dispatch<SetStateAction<string | null>>
  setDismissedUndoKey: Dispatch<SetStateAction<string | null>>
  gatewayMutating: boolean
  makeLive: (w: Worktree | UndoTarget, opts?: { undo?: boolean }) => Promise<void>
  /** The live target names a checkout, so there is a way back to offer. */
  pinned: boolean
  restoreInstalled: () => Promise<void>
  restorePending: boolean
  restoreDismissed: boolean
  setRestoreDismissed: Dispatch<SetStateAction<boolean>>
  /** The restart command the gateway names. */
  restartCmd: string
  /** Kiro Crew's own sentence for finishing the restore on this host, when it sent one. */
  restoreNotice?: string | null
  undoTarget: UndoTarget | null
  undoCurrent: Worktree | null
  undoKey: string | null
  showUndoBanner: boolean
  noFleet: boolean
}) {
  // The sentence with its command set apart, so it can be selected and copied.
  const [pendingBefore, pendingAfter] = i18nT('pages.devFleetPage.restore_installed_restart_pending', { cmd: '\n' }).split('\n')
  return (
    <>
      {/* Persistent, unlike the Switch back banner below: while the pointer names a
          checkout this is the only way back to the build the installer put on the
          host, so this control has no ×. */}
      {pinned && !restorePending && (
        <div
          role="note"
          data-testid="restore-installed-build"
          className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 rounded-md border border-border bg-bg-elevated px-3 py-2.5 mt-3 text-[12.5px] leading-relaxed text-text-strong"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Info className="lucide-inline h-4 w-4 shrink-0 text-muted" aria-hidden />
            <span className="min-w-0 break-words">{i18nT('pages.devFleetPage.live_target_pinned_notice')}</span>
          </div>
          <div className="flex items-center gap-2 self-end sm:self-auto">
            <Btn onClick={() => { void restoreInstalled() }} disabled={gatewayMutating}>
              {iconLabel(<RotateCcw className="lucide-inline h-3.5 w-3.5" aria-hidden />, i18nT('pages.devFleetPage.restore_installed_build'))}
            </Btn>
          </div>
        </div>
      )}
      {/* After a restore no manager could restart, the pointer is already clear, so the
          row above is gone while this dashboard still runs the worktree until the
          owner restarts it. One notice with one wording; its × hides it. */}
      {restorePending && !restoreDismissed && (
        <div
          role="status"
          aria-live="polite"
          data-testid="restore-installed-pending"
          className="flex items-center gap-2 sm:gap-3 rounded-md border border-border bg-bg-elevated px-3 py-2.5 mt-3 text-[12.5px] leading-relaxed text-text-strong"
        >
          <Info className="lucide-inline h-4 w-4 shrink-0 text-muted" aria-hidden />
          <span className="min-w-0 flex-1 break-words">
            {restoreNotice
              ? withCode(restoreNotice)
              : <>
                  {pendingBefore}
                  <code className={CODE_CLASS}>{restartCmd}</code>
                  {pendingAfter}
                </>}
          </span>
          <Clickable
            aria-label={i18nT('pages.devFleetPage.dismiss')}
            onClick={() => setRestoreDismissed(true)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-bg-hover hover:text-text"
          >
            <X className="lucide-inline h-4 w-4" aria-hidden />
          </Clickable>
        </div>
      )}
      {showUndoBanner && undoTarget && undoCurrent && (
        <div
          role="status"
          aria-live="polite"
          data-testid="make-live-undo-banner"
          className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 rounded-md border border-ok/40 bg-ok-subtle px-3 py-2.5 mt-3 text-[12.5px] leading-relaxed text-text-strong"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Undo2 className="lucide-inline h-4 w-4 shrink-0 text-ok" aria-hidden />
            <span className="min-w-0 break-words">
              {i18nT('pages.devFleetPage.live_checkout_changed_to_name', { name: undoCurrent.name })}
            </span>
          </div>
          <div className="flex items-center gap-2 self-end sm:self-auto">
            {/* The stock Btn is transparent, so on the ok tint it has no edge until hovered. */}
            <Btn onClick={() => makeLive(undoTarget, { undo: true })} disabled={gatewayMutating} className="border-border-strong bg-bg-elevated">
              {iconLabel(<Undo2 className="lucide-inline h-3.5 w-3.5" aria-hidden />, i18nT('pages.devFleetPage.undo_to_name', { name: undoTarget.name }))}
            </Btn>
            <Clickable
              aria-label={i18nT('pages.devFleetPage.dismiss')}
              onClick={() => {
                setDismissedUndoKey(undoKey)
                persistDismissedUndoKey(undoKey)
              }}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-bg-hover hover:text-text"
            >
              <X className="lucide-inline h-4 w-4" aria-hidden />
            </Clickable>
          </div>
        </div>
      )}
      {/* Restart / make-live failures. The message can be a pair of
          commands with absolute paths the operator has to run, so it
          stays selectable. Nothing typed on this page — hand-off on. */}
      <ErrorNotice
        message={gatewayError}
        askAgent
        onDismiss={() => setGatewayError(null)}
        className="mt-3 select-text"
        testId="gateway-restart-error"
      />
      {/* Latest failed row action (pod up/down, remove, rebase, prune,
          restart…). Every such site reports through `notify(…, error)`,
          which lands here instead of in the transient toast, so the
          failure stays readable (and selectable) until dismissed. Inputs
          are all server-side, so the hand-off is safe. The restart sites
          both notify AND set gatewayError, so the same text is not shown
          twice. */}
      <div ref={actionErrorRef}>
        <ErrorNotice
          message={actionError && actionError !== gatewayError ? actionError : null}
          askAgent
          onDismiss={dismissActionError}
          className="mt-3 select-text"
          testId="devfleet-action-error"
        />
      </div>
      {/* A failed /disk read shows "—" in the summary (not the "…" that reads
          as still measuring) and is named here. Read failure, nothing
          typed — hand-off on. */}
      {!noFleet && diskFailed && (
        <ErrorNotice
          title={i18nT('pages.devFleetPage.disk_usage_unavailable')}
          message={diskError instanceof Error ? diskError.message : String(diskError)}
          variant="inline"
          askAgent
          className="mt-3"
          testId="disk-error"
        />
      )}
    </>
  )
}

/** The standing notes, each present only when the fleet reports it. */
export interface StandingNotes {
  /** Why the code being managed is not the code being run. A warning. */
  servingReason: string | null
  podsUnavailable: boolean
  podsReason: string | null
  /** Why Restart / Make live cannot drive the gateway. */
  gatewayReason: string | null
  /** The main checkout's path, when the backend inferred it. */
  inferredRepo: string | null
  /**
   * Opens the Change dialog, where the found checkout is preselected and one Save makes it
   * the owner's choice. Until then Dev Fleet writes nothing into it.
   */
  onChooseRepo?: () => void
}

export function standingNoteCount(n: StandingNotes): number {
  return [!!n.servingReason, n.podsUnavailable, !!n.gatewayReason, !!n.inferredRepo].filter(Boolean).length
}

/** The panel that lists the standing notes. The serving-install warning comes
 *  first: an older serving install also explains the other notes. */
export function DevFleetStandingNotes({ notes, id }: { notes: StandingNotes; id: string }) {
  if (standingNoteCount(notes) === 0) return null
  return (
    <div className="dfl-notes" id={id} role="region" aria-label={i18nT('pages.devFleetPage.notes')} data-testid="fleet-notes">
      {notes.servingReason ? (
        <div className="dfl-note-item" data-tone="warn" data-testid="serving-install-warning">
          <AlertTriangle size={14} className="lucide-inline" aria-hidden style={{ color: 'var(--warn)' }} />
          {/* The two embedded install paths are unbroken tokens; they wrap anywhere. */}
          <span className="dfl-note-text">{notes.servingReason}</span>
        </div>
      ) : null}
      {notes.podsUnavailable ? (
        <div className="dfl-note-item" data-testid="pods-unavailable-note">
          <Info size={14} className="lucide-inline" aria-hidden />
          <span className="dfl-note-text">
            <span style={{ color: 'var(--text)' }}>{i18nT('pages.devFleetPage.pods_are_unavailable_on_this_host')}</span>{' '}
            {notes.podsReason ? <>{notes.podsReason}</> : null}
          </span>
        </div>
      ) : null}
      {notes.gatewayReason ? (
        <div className="dfl-note-item" data-testid="gateway-service-note">
          <Info size={14} className="lucide-inline" aria-hidden />
          <span className="dfl-note-text">{notes.gatewayReason}</span>
        </div>
      ) : null}
      {notes.inferredRepo ? (
        <div className="dfl-note-item" data-testid="inferred-main-checkout">
          <Info size={14} className="lucide-inline" aria-hidden />
          <span className="dfl-note-text">
            {i18nT('pages.devFleetPage.the_primary_checkout_this_fleet_is_discovered_fr')}:{' '}
            <code className="dfl-note-code">{notes.inferredRepo}</code>{' '}
            {/* Read only until chosen: no fetch, so "behind" counts are from the last one. */}
            <span data-testid="inferred-main-checkout-not-fetched">{i18nT('pages.devFleetPage.inferred_not_fetched')}</span>
          </span>
          {notes.onChooseRepo ? (
            <button type="button" className="dfl-link" onClick={notes.onChooseRepo} aria-haspopup="dialog" data-testid="inferred-main-checkout-choose">
              {i18nT('pages.devFleetPage.change')}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
