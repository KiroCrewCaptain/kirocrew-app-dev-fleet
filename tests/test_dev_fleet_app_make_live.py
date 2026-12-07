"""Dev Fleet's view of the live gateway: Make live and Restart are Kiro Crew's routes.

Covers the worktree detail view, that neither Dev Fleet process serves a restart or
a cutover of its own, live-worktree resolution from the service definition, the pod
guard and the user-unit status probes.
"""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from dev_fleet_app_helpers import _reset_shutdown_admission_state  # noqa: F401 - fixture
from dev_fleet_app_helpers import _sweep_staged_sync_tempdirs  # noqa: F401 - fixture
from dev_fleet_app_helpers import _venv_maps_to_the_synced_checkout  # noqa: F401 - fixture
from dev_fleet_app_helpers import (
    _mk_make_live_wt,
    simulate_live_platform,
)

import backend.server as mod
from backend import fleet_state as fleet_state_mod
from backend import live as live_mod
from backend import repository as repository_mod
from backend import runtime as runtime_mod

# Own-commits-only argv in _worktree_detail


@pytest.mark.asyncio
async def test_worktree_detail_uses_own_commits_log():
    """_worktree_detail must use `log <remote>/main..HEAD` (own commits only),
    never a bare `log -6` that bleeds shared history."""
    git_calls: list[list[str]] = []

    async def mock_git(path, *args, **kw):
        git_calls.append(list(args))
        if "rev-parse" in args and "--abbrev-ref" in args:
            return "feat-x"
        if "rev-parse" in args and "--short=7" in args:
            return "abc1234"
        if "status" in args:
            return ""
        if "rev-list" in args:
            return "2"
        if "log" in args and any("main..HEAD" in a for a in args):
            return "abc1234\x1ffix bug\x1f2 hours ago"
        if "diff" in args and "--name-only" in args:
            return ""
        if "log" in args and "--format=%ct" in args:
            return "1700000000"
        return None

    with (
        patch.object(
            repository_mod,
            "_find_worktree",
            new_callable=AsyncMock,
            return_value=({"path": "/fake/wt", "branch": "feat-x", "is_main": False}, None),
        ),
        patch.object(repository_mod, "_git", side_effect=mock_git),
        patch.object(
            fleet_state_mod, "_pr_status_cached", new_callable=AsyncMock, return_value=None
        ),
        patch.object(repository_mod, "_own_commits_count", new_callable=AsyncMock, return_value=2),
        patch.object(repository_mod, "_real_dirty", new_callable=AsyncMock, return_value=False),
        patch.object(
            runtime_mod, "_run_cmd", new_callable=AsyncMock, return_value=(0, "50\t/fake/wt\n", "")
        ),
        patch.object(
            repository_mod, "_upstream_remote", new_callable=AsyncMock, return_value="origin"
        ),
        patch.object(runtime_mod, "_POD_AVAILABLE", False),
    ):
        result = await mod._worktree_detail("feat-x")

    assert result["commits"] == [{"hash": "abc1234", "subject": "fix bug", "when": "2 hours ago"}]
    log_calls = [c for c in git_calls if "log" in c and any("main..HEAD" in a for a in c)]
    assert len(log_calls) == 1
    bare_log_calls = [
        c
        for c in git_calls
        if c[:1] == ["log"] and "-6" in c and not any("main..HEAD" in a for a in c)
    ]
    assert len(bare_log_calls) == 0


# design_docs filter


@pytest.mark.asyncio
async def test_worktree_detail_design_docs_filter():
    """design_docs filters for paths starting docs/ or containing /docs/ or design."""

    async def mock_git(path, *args, **kw):
        if "rev-parse" in args and "--abbrev-ref" in args:
            return "feat-x"
        if "rev-parse" in args and "--short=7" in args:
            return "abc1234"
        if "status" in args:
            return ""
        if "rev-list" in args:
            return "0"
        if "log" in args and "origin/main..HEAD" in args:
            return ""
        if "diff" in args and "--name-only" in args:
            return "docs/README.md\nsrc/main.py\npackage/docs/spec.md\ndesign-doc.md\n"
        if "log" in args and "--format=%ct" in args:
            return "1700000000"
        return None

    with (
        patch.object(
            repository_mod,
            "_find_worktree",
            new_callable=AsyncMock,
            return_value=({"path": "/fake/wt", "branch": "feat-x", "is_main": False}, None),
        ),
        patch.object(repository_mod, "_git", side_effect=mock_git),
        patch.object(
            fleet_state_mod, "_pr_status_cached", new_callable=AsyncMock, return_value=None
        ),
        patch.object(repository_mod, "_own_commits_count", new_callable=AsyncMock, return_value=0),
        patch.object(repository_mod, "_real_dirty", new_callable=AsyncMock, return_value=False),
        patch.object(
            runtime_mod, "_run_cmd", new_callable=AsyncMock, return_value=(0, "50\t/fake/wt\n", "")
        ),
        patch.object(runtime_mod, "_POD_AVAILABLE", False),
    ):
        result = await mod._worktree_detail("feat-x")

    assert set(result["design_docs"]) == {"docs/README.md", "package/docs/spec.md", "design-doc.md"}


# Restart: Kiro Crew's own POST /api/restart, which no Dev Fleet process serves


def test_neither_process_serves_a_restart_of_its_own():
    """Restart is Kiro Crew's ``POST /api/restart`` (the one Settings → About uses), so
    neither the backend nor this app's in-gateway routes serve a second one."""
    from aiohttp import web as _web

    from backend import gateway_routes

    assert not hasattr(mod, "api_dev_fleet_restart_gateway")
    gw = _web.Application()
    gateway_routes.register_routes(gw)
    gw_paths = [getattr(r.resource, "canonical", None) for r in gw.router.routes()]
    assert "/api/apps/dev-fleet/restart-gateway" not in gw_paths
    assert not hasattr(gateway_routes, "handle_restart_gateway")


# the live worktree from the service definition


@pytest.mark.asyncio
async def test_live_worktree_path_reads_working_directory_with_spaces(monkeypatch, tmp_path):
    """_live_worktree_path resolves via `systemctl show --property=
    WorkingDirectory --value`, which (unlike the ExecStart path= regex) is NOT
    truncated at spaces — so a checkout path containing a space resolves whole."""
    spacey = _mk_make_live_wt(tmp_path / "my worktrees", venv=True, dist=True)

    async def fake_run_cmd(cmd, **kw):
        assert "--property=WorkingDirectory" in cmd and "--value" in cmd
        return (0, f"{spacey}\n", "")

    simulate_live_platform(monkeypatch, "linux")
    monkeypatch.setattr(
        live_mod, "shutil", MagicMock(which=MagicMock(return_value="/usr/bin/systemctl"))
    )
    monkeypatch.setattr(runtime_mod, "_run_cmd", fake_run_cmd)
    monkeypatch.setattr(live_mod, "_LIVE_CHECK_AT", 0.0, raising=False)
    monkeypatch.setattr(live_mod, "_LIVE_WORKTREE", None, raising=False)
    got = await mod._live_worktree_path()
    assert got == str(spacey.resolve())


@pytest.mark.asyncio
async def test_live_worktree_path_falls_back_to_execstart(monkeypatch, tmp_path):
    """When WorkingDirectory is empty, fall back to parsing ExecStart's path=."""
    checkout = _mk_make_live_wt(tmp_path, venv=True, dist=True)
    exe = checkout / ".venv" / "bin" / "kirocrew"

    async def fake_run_cmd(cmd, **kw):
        if "--property=WorkingDirectory" in cmd:
            return (0, "\n", "")  # empty -> trigger ExecStart fallback
        if cmd[-1] == "ExecStart":
            return (0, f"{{ path={exe} ; argv[]={exe} gateway ; ignore_errors=no }}", "")
        raise AssertionError(f"unexpected cmd {cmd}")

    simulate_live_platform(monkeypatch, "linux")
    monkeypatch.setattr(
        live_mod, "shutil", MagicMock(which=MagicMock(return_value="/usr/bin/systemctl"))
    )
    monkeypatch.setattr(runtime_mod, "_run_cmd", fake_run_cmd)
    monkeypatch.setattr(live_mod, "_LIVE_CHECK_AT", 0.0, raising=False)
    monkeypatch.setattr(live_mod, "_LIVE_WORKTREE", None, raising=False)
    got = await mod._live_worktree_path()
    assert got == str(checkout.resolve())


def test_make_live_is_kiro_crews_cutover_route_not_one_of_this_apps():
    """Make live is Kiro Crew's ``POST /api/gateway/live-target/cutover``: the pointer it
    writes is masked from the backend and every child it spawns, and this app's own
    in-gateway namespace serves no second cutover."""
    from aiohttp import web as _web

    from backend import gateway_routes

    backend_paths = [
        getattr(r.resource, "canonical", None) for r in mod.create_app().router.routes()
    ]
    assert "/api/make-live" not in backend_paths
    assert not hasattr(mod, "api_dev_fleet_make_live")
    gw = _web.Application()
    gateway_routes.register_routes(gw)
    gw_paths = [getattr(r.resource, "canonical", None) for r in gw.router.routes()]
    assert "/api/apps/dev-fleet/make-live" not in gw_paths
    assert not hasattr(gateway_routes, "handle_make_live")


# --- the pod guard ---
def test_in_pod_tristate(monkeypatch, tmp_path):
    """_in_pod is tri-state: True inside a pod home, False outside, and None
    when the config home cannot be resolved (fail-closed: a False there would
    let a pod cut the live gateway)."""
    import kiro_crew.config.loader as cfg_loader

    pod_home = tmp_path / ".kirocrew-pods" / "kirocrew-wt-x"
    pod_home.mkdir(parents=True)
    monkeypatch.setattr(cfg_loader, "config_dir", lambda: pod_home)
    assert mod._in_pod() is True

    live_home = tmp_path / ".kirocrew"
    live_home.mkdir()
    monkeypatch.setattr(cfg_loader, "config_dir", lambda: live_home)
    assert mod._in_pod() is False

    monkeypatch.setattr(cfg_loader, "config_dir", MagicMock(side_effect=RuntimeError("boom")))
    assert mod._in_pod() is None


@pytest.mark.asyncio
async def test_live_user_unit_status_no_manager(monkeypatch):
    """A platform with neither systemd nor launchd -> no_systemd, no spawn.

    ``darwin`` has a backend, so this case needs a platform with none.
    """
    monkeypatch.setattr(live_mod, "sys", MagicMock(platform="win32"))
    assert await mod._live_user_unit_status() == "no_systemd"


@pytest.mark.asyncio
async def test_live_user_unit_status_darwin_no_agent(monkeypatch):
    """macOS with launchctl but no such agent loaded -> no_agent."""
    monkeypatch.setattr(live_mod, "sys", MagicMock(platform="darwin"))
    monkeypatch.setattr(
        live_mod, "shutil", MagicMock(which=MagicMock(return_value="/bin/launchctl"))
    )
    monkeypatch.setattr(runtime_mod, "_run_cmd", AsyncMock(return_value=(1, "", "no such")))
    assert await mod._live_user_unit_status() == "no_agent"


@pytest.mark.asyncio
async def test_live_user_unit_status_darwin_agent_not_indirected(monkeypatch, tmp_path):
    """Agent loaded, but its plist does not go through the live-gateway symlink.

    Swapping the symlink would then be a silent no-op, so make-live must refuse
    with an actionable code instead of reporting a cutover that did nothing.
    """
    monkeypatch.setattr(live_mod, "sys", MagicMock(platform="darwin"))
    monkeypatch.setattr(
        live_mod, "shutil", MagicMock(which=MagicMock(return_value="/bin/launchctl"))
    )
    monkeypatch.setattr(runtime_mod, "_run_cmd", AsyncMock(return_value=(0, "  pid = 7\n", "")))
    plist = tmp_path / "agent.plist"
    plist.write_text("<string>/usr/local/bin/kirocrew</string>")
    monkeypatch.setattr(
        live_mod.gateway_service.LaunchdBackend, "plist_path", staticmethod(lambda: plist)
    )
    assert await mod._live_user_unit_status() == "agent_not_indirected"


@pytest.mark.asyncio
async def test_live_user_unit_status_darwin_ok(monkeypatch, tmp_path):
    """Agent loaded AND indirected through the live-gateway symlink -> ok."""
    monkeypatch.setattr(live_mod, "sys", MagicMock(platform="darwin"))
    monkeypatch.setattr(
        live_mod, "shutil", MagicMock(which=MagicMock(return_value="/bin/launchctl"))
    )
    monkeypatch.setattr(runtime_mod, "_run_cmd", AsyncMock(return_value=(0, "  pid = 7\n", "")))
    link = tmp_path / "live-gateway"
    link.write_text("#!/bin/sh\nexec '/usr/local/bin/kirocrew' \"$@\"\n")
    plist = tmp_path / "agent.plist"
    plist.write_text(f"<string>{link}</string>")
    monkeypatch.setattr(
        live_mod.gateway_service.LaunchdBackend, "plist_path", staticmethod(lambda: plist)
    )
    monkeypatch.setattr(
        live_mod.gateway_service.LaunchdBackend, "live_program", staticmethod(lambda: link)
    )
    monkeypatch.setattr(live_mod.gateway_service, "restart_contract_current", lambda _path: True)
    monkeypatch.setattr(
        live_mod.gateway_service, "loaded_restart_contract_current", lambda _out: True
    )
    assert await mod._live_user_unit_status() == "ok"


@pytest.mark.asyncio
async def test_live_user_unit_status_darwin_loaded_contract_outdated(monkeypatch, tmp_path):
    monkeypatch.setattr(live_mod, "sys", MagicMock(platform="darwin"))
    monkeypatch.setattr(
        live_mod, "shutil", MagicMock(which=MagicMock(return_value="/bin/launchctl"))
    )
    link = tmp_path / "live-gateway"
    link.write_text("#!/bin/sh\n")
    plist = tmp_path / "agent.plist"
    plist.write_text(f"<string>{link}</string>")
    monkeypatch.setattr(
        live_mod.gateway_service.LaunchdBackend, "plist_path", staticmethod(lambda: plist)
    )
    monkeypatch.setattr(
        live_mod.gateway_service.LaunchdBackend, "live_program", staticmethod(lambda: link)
    )
    monkeypatch.setattr(live_mod.gateway_service, "restart_contract_current", lambda _path: True)
    monkeypatch.setattr(
        live_mod.gateway_service, "loaded_restart_contract_current", lambda _out: False
    )
    monkeypatch.setattr(runtime_mod, "_run_cmd", AsyncMock(return_value=(0, "pid = 7\n", "")))

    assert await mod._live_user_unit_status() == "agent_restart_contract_outdated"


@pytest.mark.asyncio
async def test_live_user_unit_status_ok_and_missing(monkeypatch):
    """`systemctl --user cat` rc==0 AND the unit running -> ok; rc!=0 (system unit
    / not installed) -> no_user_unit.

    Loadedness alone is not enough: `ok` means a restart replaces the gateway we
    are in, so the classifier also requires `is-active`.
    """
    simulate_live_platform(monkeypatch, "linux")
    monkeypatch.setattr(
        live_mod, "shutil", MagicMock(which=MagicMock(return_value="/usr/bin/systemctl"))
    )

    async def loaded_and_running(cmd, **kw):
        assert cmd[:2] == ["systemctl", "--user"]
        if "is-active" in cmd:
            return (0, "active", "")
        assert "cat" in cmd
        return (0, "# unit contents", "")

    monkeypatch.setattr(runtime_mod, "_run_cmd", loaded_and_running)
    assert await mod._live_user_unit_status() == "ok"

    async def cat_missing(cmd, **kw):
        return (1, "", "No files found for kirocrew.service.")

    monkeypatch.setattr(runtime_mod, "_run_cmd", cat_missing)
    assert await mod._live_user_unit_status() == "no_user_unit"
