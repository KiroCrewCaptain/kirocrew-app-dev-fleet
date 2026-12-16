"""Every stop of a child: SIGTERM to its group and a bounded grace, then the SDK's kill.

``runtime._stop_tree`` is the one stop for a child the backend started (``_run_cmd``'s
timeout and cancellation, a run's deadline, stream error, cancellation and shutdown
abort, and ``dev_fleet_cleanup``), and ``_communicate_capped`` runs its two halves
around its drains. On POSIX, while the child is unreaped, its own process group gets
SIGTERM and at most ``_TERM_GRACE_S`` to end, so git removes its ``index.lock`` and a
build tool can stop what it started. Then the backend SDK's
``kill_and_reap(proc, tree=True)`` kills what is left and reaps. Windows has no SIGTERM
step.

The real-child cases start through the SDK's ``spawn_limited``, the only kind of handle
``tree=True`` takes; the rest use doubles, so no signal reaches a process the test did
not start.
"""

from __future__ import annotations

import ast
import asyncio
import signal
import sys
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from dev_fleet_sdk_starts import issued_plan, run_start

import backend.server as server_mod
from backend import runtime, worktree_ops
from kiro_crew.apps.backend_sdk import kill_and_reap, spawn_limited
from kiro_crew.testing.ids import UNALLOCATABLE_PID
from kiro_crew.testing.wait import FALLBACK_TIMEOUT_SECS, async_wait_until

BACKEND = Path(runtime.__file__).resolve().parent

_POSIX = pytest.mark.skipif(sys.platform == "win32", reason="POSIX process groups and signals")

#: A child that removes its lock file on SIGTERM and ends with status 0, as git does.
_REMOVES_ITS_LOCK = (
    "import os, signal, sys, time\n"
    "lock = sys.argv[1]\n"
    "open(lock, 'w').close()\n"
    "def _stop(*_):\n"
    "    os.unlink(lock)\n"
    "    raise SystemExit(0)\n"
    "signal.signal(signal.SIGTERM, _stop)\n"
    "print('ready', flush=True)\n"
    "while True:\n"
    "    time.sleep(1)\n"
)

#: A child that ignores SIGTERM.
_IGNORES_SIGTERM = (
    "import signal, time\n"
    "signal.signal(signal.SIGTERM, signal.SIG_IGN)\n"
    "print('ready', flush=True)\n"
    "while True:\n"
    "    time.sleep(1)\n"
)

#: A runner with the default SIGTERM action whose step, in the same group, removes its
#: lock on SIGTERM: the shape of the sync runner and the git it runs.
_RUNNER_WITH_A_STEP = (
    "import subprocess, sys\n"
    "step = subprocess.Popen([sys.executable, '-c', sys.argv[1], sys.argv[2]])\n"
    "step.wait()\n"
)


async def _started(code: str, *args: str):
    """Start ``python -c <code> <args>`` through the SDK and wait for its ``ready``."""
    proc = await spawn_limited(
        issued_plan([sys.executable, "-c", code, *args]),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
        start_new_session=True,
    )
    try:
        line = await asyncio.wait_for(proc.stdout.readline(), FALLBACK_TIMEOUT_SECS)
    except BaseException:
        await kill_and_reap(proc, tree=True)
        raise
    assert line.strip() == b"ready", line
    return proc


@pytest.mark.asyncio
@_POSIX
async def test_a_child_that_handles_sigterm_cleans_up_and_ends_in_the_grace(tmp_path):
    lock = tmp_path / "index.lock"
    proc = await _started(_REMOVES_ITS_LOCK, str(lock))
    try:
        assert lock.exists()
        await runtime._stop_tree(proc)
        assert proc.returncode == 0, "the child ended on its own SIGTERM handler"
        assert not lock.exists(), "the SIGTERM grace let the child remove its lock"
    finally:
        if proc.returncode is None:
            await kill_and_reap(proc, tree=True)


@pytest.mark.asyncio
@_POSIX
async def test_a_step_in_the_childs_group_gets_the_sigterm_too(tmp_path):
    """The runner ends on the SIGTERM at once; its step, in the same group, gets the
    same signal and removes its lock, as git does under a stopped sync."""
    lock = tmp_path / "index.lock"
    proc = await _started(_RUNNER_WITH_A_STEP, _REMOVES_ITS_LOCK, str(lock))
    try:
        await runtime._stop_tree(proc)
        assert proc.returncode == -signal.SIGTERM
        await async_wait_until(lambda: not lock.exists(), describe=lambda: f"{lock} is still there")
    finally:
        if proc.returncode is None:
            await kill_and_reap(proc, tree=True)


@pytest.mark.asyncio
@_POSIX
async def test_a_child_that_ignores_sigterm_is_killed_once_the_grace_is_over(monkeypatch):
    monkeypatch.setattr(runtime, "_TERM_GRACE_S", 0.2)
    proc = await _started(_IGNORES_SIGTERM)
    try:
        await runtime._stop_tree(proc)
        assert proc.returncode == -signal.SIGKILL
    finally:
        if proc.returncode is None:
            await kill_and_reap(proc, tree=True)


def _signal_doubles(monkeypatch, *, posix: bool = True) -> list[tuple[str, Any]]:
    """Record the SIGTERM and the SDK's reap instead of sending either."""
    calls: list[tuple[str, Any]] = []

    def _killpg(pgid: int, sig: int) -> None:
        calls.append(("killpg", (pgid, sig)))

    async def _reap(proc: Any, *, tree: bool = False) -> None:
        calls.append(("kill_and_reap", tree))

    monkeypatch.setattr(runtime, "IS_POSIX", posix)
    monkeypatch.setattr(runtime.os, "killpg", _killpg, raising=False)
    monkeypatch.setattr(runtime, "kill_and_reap", _reap)
    return calls


async def _never_ends() -> int:
    """A ``wait()`` for a child that does not end on its own."""
    await asyncio.Future()
    return 0  # pragma: no cover - never reached


def _fake_proc(returncode: int | None = None) -> MagicMock:
    proc = MagicMock()
    proc.pid = UNALLOCATABLE_PID
    proc.returncode = returncode
    proc.wait = AsyncMock(return_value=0)
    return proc


@pytest.mark.asyncio
async def test_a_reaped_child_gets_no_sigterm(monkeypatch):
    """A reaped child's pid may already name another process's group."""
    calls = _signal_doubles(monkeypatch)
    await runtime._stop_tree(_fake_proc(returncode=0))
    assert calls == [("kill_and_reap", True)]


@pytest.mark.asyncio
async def test_windows_has_no_sigterm_step(monkeypatch):
    calls = _signal_doubles(monkeypatch, posix=False)
    proc = _fake_proc()
    await runtime._stop_tree(proc)
    assert calls == [("kill_and_reap", True)]
    proc.wait.assert_not_awaited()


@pytest.mark.asyncio
async def test_the_grace_is_bounded(monkeypatch):
    """A child still running when the grace is over is killed and reaped."""
    calls = _signal_doubles(monkeypatch)
    monkeypatch.setattr(runtime, "_TERM_GRACE_S", 0)
    proc = _fake_proc()
    proc.wait = _never_ends
    await asyncio.wait_for(runtime._stop_tree(proc), FALLBACK_TIMEOUT_SECS)
    assert calls == [("killpg", (UNALLOCATABLE_PID, signal.SIGTERM)), ("kill_and_reap", True)]


@pytest.mark.asyncio
async def test_a_group_the_sigterm_cannot_reach_goes_straight_to_the_kill(monkeypatch):
    calls = _signal_doubles(monkeypatch)
    monkeypatch.setattr(
        runtime.os, "killpg", MagicMock(side_effect=ProcessLookupError), raising=False
    )
    proc = _fake_proc()
    await runtime._stop_tree(proc)
    assert calls == [("kill_and_reap", True)]
    proc.wait.assert_not_awaited()


@pytest.mark.asyncio
async def test_a_cancellation_during_the_grace_still_kills_and_reaps(monkeypatch):
    calls = _signal_doubles(monkeypatch)
    in_grace = asyncio.Event()

    async def _waits_forever() -> int:
        in_grace.set()
        return await _never_ends()

    proc = _fake_proc()
    proc.wait = _waits_forever
    task = asyncio.ensure_future(runtime._stop_tree(proc))
    await asyncio.wait_for(in_grace.wait(), FALLBACK_TIMEOUT_SECS)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert calls == [("killpg", (UNALLOCATABLE_PID, signal.SIGTERM)), ("kill_and_reap", True)]


@pytest.fixture
def _fresh_runs(monkeypatch):
    monkeypatch.setattr(runtime, "_ACTIVE_RUNS", {})
    monkeypatch.setattr(runtime, "_RUNS", {})
    monkeypatch.setattr(runtime, "_SHUTDOWN_IN_PROGRESS", False)
    monkeypatch.setattr(runtime, "_SHUTDOWN_ADMISSION_LOCK", asyncio.Lock())
    monkeypatch.setattr(runtime, "_RUNS_LOCK", asyncio.Lock())
    monkeypatch.setenv(worktree_ops._DISABLE_BACKGROUND_ENV, "1")
    for task in ("_refresher_task", "_warm_task", "_reaper_task", "_prune_task"):
        monkeypatch.setattr(worktree_ops, task, None)


@pytest.mark.asyncio
@_POSIX
async def test_a_gateway_shutdown_with_a_live_reader_leaves_no_child(_fresh_runs, tmp_path):
    """The run's worker is waiting in ``readline()`` when the cleanup stops its child:
    the SIGTERM ends it in the grace, the cleanup cancels the worker, and no child is
    left."""
    lock = tmp_path / "index.lock"
    rid = await runtime._start_run(
        "provision wt", run_start([sys.executable, "-c", _REMOVES_ITS_LOCK, str(lock)])
    )

    def _reading() -> bool:
        entry = runtime._ACTIVE_RUNS.get(rid)
        return bool(entry and entry[1] is not None and "ready" in runtime._RUNS[rid]["output"])

    await async_wait_until(_reading, describe=lambda: runtime._RUNS.get(rid))
    task, proc = runtime._ACTIVE_RUNS[rid]
    try:
        await asyncio.wait_for(server_mod.dev_fleet_cleanup(None), FALLBACK_TIMEOUT_SECS)
        assert proc.returncode == 0, "the child ended on its SIGTERM handler"
        assert not lock.exists()
        assert task.done()
        assert runtime._ACTIVE_RUNS == {}
    finally:
        if proc.returncode is None:
            await kill_and_reap(proc, tree=True)


#: The functions in which a child may be signalled or reaped, per module.
_STOP_OWNERS = {
    "runtime.py": {"_term_group", "_stop_tree", "_communicate_capped"},
    "server.py": set(),
}


def _calls_by_function(path: Path) -> dict[str, set[str]]:
    """Each signal or reap call in *path*, by the name of the function it is in."""
    found: dict[str, set[str]] = {}
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    for fn in ast.walk(tree):
        if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        for node in ast.walk(fn):
            if not isinstance(node, ast.Call):
                continue
            func = node.func
            name = func.attr if isinstance(func, ast.Attribute) else getattr(func, "id", "")
            if name in ("kill_and_reap", "killpg", "kill", "terminate", "send_signal"):
                found.setdefault(name, set()).add(fn.name)
    return found


def test_every_stop_goes_through_the_one_stop():
    """No site signals or reaps a child itself: a stop added beside ``_stop_tree``
    would leave out the grace on POSIX or the SDK's tree kill."""
    for filename, owners in _STOP_OWNERS.items():
        for name, functions in _calls_by_function(BACKEND / filename).items():
            assert functions <= owners, (filename, name, functions - owners)
