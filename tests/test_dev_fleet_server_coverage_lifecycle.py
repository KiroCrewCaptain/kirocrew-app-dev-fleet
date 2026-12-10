"""Service and process lifecycle tests for the Dev Fleet standalone backend.

This module pins the live gateway unit, launchd label and pod detection the backend
derives from its config home, the foreground service backend off POSIX, the systemd
drop-in rollback and restart start-limit reset, the worktree path lookup that
make-live relies on, the cleanup hook that kills runs and cancels workers, the app
factory's hooks and health routes, ``main()``'s loopback bind, and the per-call
fail-closed refusal that replaced its platform boot. The helper, pod and rebase cases live in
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
    live,
    repository,
    runtime,
    worktree_ops,
)
from kiro_crew.testing.ids import UNALLOCATABLE_PID
from kiro_crew.testing.wait import await_until


# gateway identity helpers
def test_gateway_unit_name_defaults_to_live_unit(monkeypatch, tmp_path):
    monkeypatch.setattr("kiro_crew.config.loader.config_dir", lambda: tmp_path / "home")
    assert live._gateway_unit_name() == live._live_gateway_unit()


def test_gateway_unit_name_uses_pod_instance(monkeypatch, tmp_path):
    home = tmp_path / ".kirocrew-pods" / "feat"
    monkeypatch.setattr("kiro_crew.config.loader.config_dir", lambda: home)
    assert live._gateway_unit_name() == "kirocrew-pod@feat.service"


def test_gateway_unit_name_falls_back_when_home_unresolvable(monkeypatch):
    def _boom():
        raise RuntimeError("no home")

    monkeypatch.setattr("kiro_crew.config.loader.config_dir", _boom)
    assert live._gateway_unit_name() == live._live_gateway_unit()


def test_gateway_label_defaults_to_live_agent(monkeypatch, tmp_path):
    monkeypatch.setattr("kiro_crew.config.loader.config_dir", lambda: tmp_path / "home")
    assert live._gateway_label() == live._LIVE_GATEWAY_LABEL


def test_gateway_label_uses_pod_agent(monkeypatch, tmp_path):
    launchd = pytest.importorskip("kiro_crew.pod.launchd")
    pod_config = pytest.importorskip("kiro_crew.pod.config")
    home = tmp_path / ".kirocrew-pods" / "feat"
    monkeypatch.setattr("kiro_crew.config.loader.config_dir", lambda: home)
    monkeypatch.delenv("KIROCREW_POD_UNIT_PREFIX", raising=False)
    expected = f"{launchd.LABEL_PREFIX}.{pod_config.DEFAULT_UNIT_PREFIX}.feat"
    assert live._gateway_label() == expected


def test_gateway_label_honours_unit_prefix_override(monkeypatch, tmp_path):
    launchd = pytest.importorskip("kiro_crew.pod.launchd")
    home = tmp_path / ".kirocrew-pods" / "feat"
    monkeypatch.setattr("kiro_crew.config.loader.config_dir", lambda: home)
    monkeypatch.setenv("KIROCREW_POD_UNIT_PREFIX", "altplane")
    assert live._gateway_label() == f"{launchd.LABEL_PREFIX}.altplane.feat"


@pytest.mark.parametrize(
    ("home_parts", "expected"),
    [((".kirocrew-pods", "feat"), True), (("home", "kirocrew"), False)],
)
def test_in_pod_detection(monkeypatch, tmp_path, home_parts, expected):
    monkeypatch.setattr(
        "kiro_crew.config.loader.config_dir", lambda: tmp_path.joinpath(*home_parts)
    )
    assert live._in_pod() is expected


def test_in_pod_is_none_when_home_unresolvable(monkeypatch):
    def _boom():
        raise RuntimeError("no home")

    monkeypatch.setattr("kiro_crew.config.loader.config_dir", _boom)
    assert live._in_pod() is None


def test_foreground_backend_is_none_off_posix(monkeypatch):
    monkeypatch.setattr(live.sys, "platform", "win32")
    assert live._foreground_backend() is None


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
    kill_tree = AsyncMock()
    monkeypatch.setattr(runtime, "_kill_tree", kill_tree)
    monkeypatch.setattr(runtime, "_ACTIVE_RUNS", {"r1": (run_task, proc)})
    monkeypatch.setattr(worktree_ops, "_refresher_task", refresher)
    monkeypatch.setattr(worktree_ops, "_warm_task", None)
    monkeypatch.setattr(worktree_ops, "_reaper_task", None)

    await mod.dev_fleet_cleanup(MagicMock())

    kill_tree.assert_awaited_once_with(UNALLOCATABLE_PID)
    proc.kill.assert_called_once()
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
    proc.kill.side_effect = ProcessLookupError
    monkeypatch.setattr(runtime, "_kill_tree", AsyncMock())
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
    kill_tree = AsyncMock()
    monkeypatch.setattr(runtime, "_kill_tree", kill_tree)
    monkeypatch.setattr(runtime, "_ACTIVE_RUNS", {"r1": (run_task, proc)})
    monkeypatch.setattr(worktree_ops, "_refresher_task", None)
    monkeypatch.setattr(worktree_ops, "_warm_task", None)
    monkeypatch.setattr(worktree_ops, "_reaper_task", None)

    await mod.dev_fleet_cleanup(MagicMock())
    kill_tree.assert_not_awaited()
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
    monkeypatch.setattr(runtime, "create_subprocess_limited", _no_spawn)

    rc, out, err = await runtime._run_cmd([sys.executable, "-c", "pass"])
    assert (rc, out, err) == (-1, "", "sandbox unavailable: companion missing")

    git = tmp_path / "git"
    git.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
    git.chmod(0o755)
    with pytest.raises(PlatformCompositionError, match="companion missing"):
        await runtime._run_cmd([str(git), "status"], cwd=str(tmp_path))
