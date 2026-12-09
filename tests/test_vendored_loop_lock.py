"""The loop-bound lock this app copies from Kiro Crew answers as the pinned Kiro Crew's.

The built-in imported ``kiro_crew.loop_lock.LoopBoundLock`` from the gateway. The app
keeps its own (``backend/loop_lock.py``), so it reaches the host for none of it. Kiro
Crew is a pinned test dependency (``tests/kirocrew-commit.txt``), so the copy is driven
through the same sequence as the original and must give the same answers.

A failure here means Kiro Crew changed it: update the copy, never the comparison.
"""

from __future__ import annotations

import asyncio
from typing import Any, Callable

from backend import loop_lock
from kiro_crew import loop_lock as host_loop_lock


def _outcome(fn: Callable[..., Any], *args: Any, **kwargs: Any) -> tuple[str, Any]:
    """What a call answers: its value, or its exception's type and message."""
    try:
        return ("value", fn(*args, **kwargs))
    except Exception as exc:  # noqa: BLE001 - the exception IS the answer compared
        return (type(exc).__name__, str(exc))


def _lock_trace(cls: type) -> list[tuple[Any, ...]]:
    """One lock's answers through two loops in turn, then through two live loops."""
    trace: list[tuple[Any, ...]] = []
    lock = cls()
    trace.append(("outside any loop", lock.locked()))

    async def _first() -> None:
        trace.append(("before acquire", lock.locked()))
        trace.append(("acquire", await lock.acquire()))
        trace.append(("held", lock.locked()))
        lock.release()
        trace.append(("released", lock.locked()))
        async with lock:
            trace.append(("inside async with", lock.locked()))
        trace.append(("after async with", lock.locked()))
        await lock.acquire()  # left held as this loop closes

    asyncio.run(_first())
    # A closed loop's lock is swept, so the one left held no longer reads as held.
    trace.append(("outside, after a loop closed holding it", lock.locked()))

    async def _second() -> None:
        trace.append(("a fresh loop, before acquire", lock.locked()))
        trace.append(("release before acquire", _outcome(lock.release)))
        async with lock:
            trace.append(("a fresh loop, held", lock.locked()))

    asyncio.run(_second())
    trace.append(("warned after loops in turn", lock._warned))

    shared = cls()

    async def _take() -> bool:
        async with shared:
            return shared.locked()

    loop_a, loop_b = asyncio.new_event_loop(), asyncio.new_event_loop()
    try:
        trace.append(("loop a", loop_a.run_until_complete(_take()), shared._warned))
        # Loop a is still alive: a second live loop is warned about once.
        trace.append(("loop b, a alive", loop_b.run_until_complete(_take()), shared._warned))
    finally:
        loop_a.close()
        loop_b.close()
    trace.append(("outside, both closed", shared.locked()))
    return trace


def test_the_loop_bound_lock_answers_as_the_hosts():
    assert _lock_trace(loop_lock.LoopBoundLock) == _lock_trace(host_loop_lock.LoopBoundLock)


def test_the_lock_keeps_the_hosts_slots():
    """A test waits on the app's lock through ``_locks``, as Kiro Crew's ``until_parked`` does."""
    assert loop_lock.LoopBoundLock.__slots__ == host_loop_lock.LoopBoundLock.__slots__
