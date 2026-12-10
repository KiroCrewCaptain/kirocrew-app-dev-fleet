/**
 * Test resets for module state: the dashboard's `lib/moduleStateReset`, copied.
 *
 * A module that keeps state at module level exports a `__reset…ForTests` seam and
 * registers it here when it loads. `tests/setup.ts` runs every registered reset before
 * each test, so state one test leaves cannot reach the next test in the same file. Only
 * modules a test file loaded are on the list, so the setup imports this module and not
 * the modules that own the state (a setup import of the page would load it ahead of a
 * test file's `vi.mock`).
 *
 * A production build registers nothing: the early return makes the call a no-op.
 */

const resets = new Set<() => void>()

/** Run `reset` before every test. Call it once at module level, next to the seam. */
export function registerModuleStateReset(reset: () => void): void {
  if (import.meta.env.PROD) return
  resets.add(reset)
}

/** Run every registered reset. The test setup calls this before each test. */
export function runModuleStateResets(): void {
  for (const reset of resets) reset()
}
