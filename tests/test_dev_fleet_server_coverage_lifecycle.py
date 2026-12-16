"""Process lifecycle tests for the Dev Fleet standalone backend.

This module pins the worktree path lookup that make-live relies on, the cleanup hook
that stops runs and cancels workers, the app factory's hooks and health routes,
``main()``'s loopback bind, and the per-call fail-closed refusal that replaced its
platform boot. The helper, pod and rebase cases live in
``test_dev_fleet_server_coverage.py`` and the HTTP layer in
``test_dev_fleet_server_coverage_http_api.py``.
"""

from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, MagicMock

import pytest
from dev_fleet_server_coverage_helpers import (  # noqa: F401 -- the autouse fixture registers by import
    _pin_module_state,
    _same,
)

import backend.server as mod
from backend import (
    http_api,
    repository,
    runtime,
    worktree_ops,
)
from kiro_crew.testing.ids import UNALLOCATABLE_PID
from kiro_crew.testing.wait import await_until


@pytest.mark.asyncio
async def test_find_worktree_by_path_requires_path():
    wt, err = await repository._find_worktree_by_path("")
    assert wt is None
    assert err is not None and "non-empty string" in err


@pytest.mark.asyncio
async def test_find_worktree_by_path_unknown_path(monkeypatch, tmp_path):
    monkeypatch.setattr(repository, "_discover_worktrees", AsyncMock(return_value=[]))
    wt, err = await repository._find_worktree_by_path(str(tmp_path / "nope"))
    assert wt is None
    assert err is not None and "not a known worktree" in err


@pytest.mark.asyncio
async def test_find_worktree_by_path_matches_known_worktree(monkeypatch, tmp_path):
    wanted = tmp_path / "kirocrew-wt-alpha"
    wanted.mkdir()
    monkeypatch.setattr(
        repository,
        "_discover_worktrees",
        AsyncMock(return_value=[{"path": str(tmp_path / "other")}, {"path": str(wanted)}]),
    )
    wt, err = await repository._find_worktree_by_path(str(wanted))
    assert err is None
    assert wt is not None and _same(wt["path"], str(wanted))


# lifecycle
@pytest.mark.asyncio
async def test_cleanup_kills_runs_and_cancels_workers(monkeypatch):
    async def _never(started: asyncio.Event):
        started.set()
        # Nothing sets this event: the cleanup's cancel ends the wait, and the lost-run
        # ceiling fails the task by name if a cleanup ever stops cancelling it.
        await await_until(asyncio.Event(), what="the cleanup to cancel the placeholder task")

    run_started = asyncio.Event()
    refresher_started = asyncio.Event()
    run_task = asyncio.create_task(_never(run_started))
    refresher = asyncio.create_task(_never(refresher_started))
    await await_until(run_started, what="run task started before the cleanup")
    await await_until(refresher_started, what="refresher started before the cleanup")

    proc = MagicMock()
    proc.returncode = None
    proc.pid = UNALLOCATABLE_PID
    stop_tree = AsyncMock()
    monkeypatch.setattr(runtime, "_stop_tree", stop_tree)
    monkeypatch.setattr(runtime, "_ACTIVE_RUNS", {"r1": (run_task, proc)})
    monkeypatch.setattr(worktree_ops, "_refresher_task", refresher)
    monkeypatch.setattr(worktree_ops, "_warm_task", None)
    monkeypatch.setattr(worktree_ops, "_reaper_task", None)

    await mod.dev_fleet_cleanup(MagicMock())

    stop_tree.assert_awaited_once_with(proc)
    assert runtime._ACTIVE_RUNS == {}
    assert run_task.cancelled() or run_task.done()
    assert refresher.cancelled() or refresher.done()
    assert worktree_ops._refresher_task is None


@pytest.mark.asyncio
async def test_cleanup_tolerates_already_dead_process(monkeypatch):
    async def _never(started: asyncio.Event):
        started.set()
        # Nothing sets this event: the cleanup's cancel ends the wait, and the lost-run
        # ceiling fails the task by name if a cleanup ever stops cancelling it.
        await await_until(asyncio.Event(), what="the cleanup to cancel the placeholder task")

    run_started = asyncio.Event()
    run_task = asyncio.create_task(_never(run_started))
    await await_until(run_started, what="run task started before the cleanup")

    proc = MagicMock()
    proc.returncode = None
    proc.pid = UNALLOCATABLE_PID
    # A stop that raises (the child went away under it) must not stop the cleanup.
    monkeypatch.setattr(runtime, "_stop_tree", AsyncMock(side_effect=ProcessLookupError))
    monkeypatch.setattr(runtime, "_ACTIVE_RUNS", {"r1": (run_task, proc)})
    monkeypatch.setattr(worktree_ops, "_refresher_task", None)
    monkeypatch.setattr(worktree_ops, "_warm_task", None)
    monkeypatch.setattr(worktree_ops, "_reaper_task", None)

    await mod.dev_fleet_cleanup(MagicMock())
    assert runtime._ACTIVE_RUNS == {}


@pytest.mark.asyncio
async def test_cleanup_skips_finished_process(monkeypatch):
    async def _done():
        return None

    run_task = asyncio.create_task(_done())
    await run_task

    proc = MagicMock()
    proc.returncode = 0
    stop_tree = AsyncMock()
    monkeypatch.setattr(runtime, "_stop_tree", stop_tree)
    monkeypatch.setattr(runtime, "_ACTIVE_RUNS", {"r1": (run_task, proc)})
    monkeypatch.setattr(worktree_ops, "_refresher_task", None)
    monkeypatch.setattr(worktree_ops, "_warm_task", None)
    monkeypatch.setattr(worktree_ops, "_reaper_task", None)

    await mod.dev_fleet_cleanup(MagicMock())
    stop_tree.assert_not_awaited()
    proc.kill.assert_not_called()


# app factory + entry point
def test_create_app_registers_lifecycle_hooks_by_name():
    app = mod.create_app()
    startup_names = [getattr(h, "__name__", "") for h in app.on_startup]
    cleanup_names = [getattr(h, "__name__", "") for h in app.on_cleanup]
    assert "dev_fleet_startup" in startup_names
    assert "dev_fleet_cleanup" in cleanup_names


def test_create_app_exposes_health_on_both_paths():
    app = mod.create_app()
    paths = {r.resource.canonical for r in app.router.routes() if r.resource is not None}
    assert {"/health", "/api/health"} <= paths
    # The cutover is served by the gateway process (gateway_routes.py).
    assert "/api/make-live" not in paths


def test_main_runs_the_app_on_loopback(monkeypatch):
    seen: dict = {}

    def fake_run_app(app, host=None, port=None, print=None):
        seen.update({"app": app, "host": host, "port": port})

    monkeypatch.setattr(mod.web, "run_app", fake_run_app)
    assert mod.main() == 0
    assert seen["host"] == "127.0.0.1"
    assert seen["port"] == http_api.PORT


def test_main_serves_without_booting_the_platform(monkeypatch):
    """main() installs no platform context: each backend SDK name resolves its own on
    first use, so a context that cannot compose does not stop the backend serving."""
    from kiro_crew.platform.context import PlatformCompositionError

    def _boom():
        raise PlatformCompositionError("companion missing")

    calls: list[str] = []
    monkeypatch.setattr("kiro_crew.platform.bootstrap.resolve_context_unbooted", _boom)
    monkeypatch.setattr(mod, "create_app", lambda: calls.append("create_app") or MagicMock())
    monkeypatch.setattr(mod.web, "run_app", lambda *a, **k: calls.append("run_app"))

    assert mod.main() == 0
    assert calls == ["create_app", "run_app"]
    for name in ("boot_platform", "KiroCrewConfig"):
        assert not hasattr(mod, name), name


@pytest.mark.asyncio
async def test_a_context_that_cannot_compose_fails_each_call_closed(monkeypatch, tmp_path):
    """The cost of booting nothing: a profile whose companion cannot compose refuses
    per call instead of at startup, and no child is spawned. The spawn preparation
    words it as ``_run_cmd``'s no-sandbox refusal; a git call's hook-name scan, which
    resolves the context first, raises the composition error itself."""
    import sys

    from kiro_crew.platform.context import PlatformCompositionError

    def _boom():
        raise PlatformCompositionError("companion missing")

    async def _no_spawn(*_a, **_kw):
        raise AssertionError("nothing may spawn without a platform context")

    monkeypatch.setattr("kiro_crew.platform.bootstrap.resolve_context_unbooted", _boom)
    monkeypatch.setattr(runtime, "spawn_limited", _no_spawn)

    rc, out, err = await runtime._run_cmd([sys.executable, "-c", "pass"])
    assert (rc, out, err) == (-1, "", "sandbox unavailable: companion missing")

    git = tmp_path / "git"
    git.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
    git.chmod(0o755)
    with pytest.raises(PlatformCompositionError, match="companion missing"):
        await runtime._run_cmd([str(git), "status"], cwd=str(tmp_path))
