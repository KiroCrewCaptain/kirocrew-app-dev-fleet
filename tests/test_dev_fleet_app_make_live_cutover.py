"""Dev Fleet's live worktree after a cutover: the pointer against the running image.

Covers pointer-based live resolution, the staged and unverified states, the
user-unit gate's positive control and the running checkout.
"""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock

import pytest
from dev_fleet_app_helpers import _reset_shutdown_admission_state  # noqa: F401 - fixture
from dev_fleet_app_helpers import _sweep_staged_sync_tempdirs  # noqa: F401 - fixture
from dev_fleet_app_helpers import _venv_maps_to_the_synced_checkout  # noqa: F401 - fixture
from dev_fleet_app_helpers import (
    _POSIX_ONLY,
    simulate_live_platform,
)

import backend.server as mod
from backend import live as live_mod
from backend import runtime as runtime_mod


# --- make-live: pointer-based live worktree resolution ---
@pytest.mark.asyncio
@_POSIX_ONLY
async def test_live_worktree_path_prefers_pointer_over_service(monkeypatch, tmp_path):
    """_live_worktree_path returns the pointer target in preference to the
    service definition ONCE THE GATEWAY IS RUNNING IT. A cutover writes the
    pointer without touching the definition, so the definition would report the
    stale install checkout."""
    target_wt = tmp_path / "kirocrew-wt-new"
    target_wt.mkdir(parents=True)
    (target_wt / ".venv" / "bin").mkdir(parents=True)
    (target_wt / ".venv" / "bin" / "kirocrew").write_text("#!/bin/sh\n")
    (target_wt / ".venv" / "bin" / "kirocrew").chmod(0o755)
    (target_wt / "src" / "kiro_crew").mkdir(parents=True)

    # Write a real pointer file that points at target_wt.
    ptr_dir = tmp_path / "ptr"
    ptr_dir.mkdir(parents=True)
    ptr_file = ptr_dir / "live_target.json"
    import json as _json

    ptr_file.write_text(_json.dumps({"checkout": str(target_wt)}) + "\n")

    monkeypatch.setattr(live_mod.live_target, "pointer_path", lambda: ptr_file)
    monkeypatch.setattr(live_mod, "_LIVE_CHECK_AT", 0.0, raising=False)
    monkeypatch.setattr(live_mod, "_LIVE_WORKTREE", None, raising=False)
    # Even with a systemd probe that would return a different path, the pointer
    # takes priority.
    simulate_live_platform(monkeypatch, "linux")
    monkeypatch.setattr(
        live_mod, "shutil", MagicMock(which=MagicMock(return_value="/usr/bin/systemctl"))
    )

    async def should_not_be_called(cmd, **kw):
        raise AssertionError(f"systemctl should not be called: {cmd}")

    monkeypatch.setattr(runtime_mod, "_run_cmd", should_not_be_called)
    # The gateway is executing the pointer target: the cutover has taken effect.
    monkeypatch.setattr(live_mod, "_running_checkout", lambda: target_wt.resolve())
    got = await mod._live_worktree_path()
    assert got == str(target_wt.resolve())
    assert mod._staged_target() is None


@pytest.mark.asyncio
@_POSIX_ONLY
async def test_live_worktree_path_reports_running_image_while_staged(monkeypatch, tmp_path):
    """A staged pointer is NOT live: until the gateway restarts it is still
    executing the previous checkout, and reporting the pointer as live would
    tell the operator a cutover landed while old code serves real data."""
    target_wt = tmp_path / "kirocrew-wt-new"
    (target_wt / ".venv" / "bin").mkdir(parents=True)
    (target_wt / ".venv" / "bin" / "kirocrew").write_text("#!/bin/sh\n")
    (target_wt / ".venv" / "bin" / "kirocrew").chmod(0o755)
    (target_wt / "src" / "kiro_crew").mkdir(parents=True)
    running_wt = tmp_path / "kirocrew-running"
    running_wt.mkdir(parents=True)

    ptr_file = tmp_path / "ptr" / "live_target.json"
    ptr_file.parent.mkdir(parents=True)
    import json as _json

    ptr_file.write_text(_json.dumps({"checkout": str(target_wt)}) + "\n")

    monkeypatch.setattr(live_mod.live_target, "pointer_path", lambda: ptr_file)
    monkeypatch.setattr(live_mod, "_LIVE_CHECK_AT", 0.0, raising=False)
    monkeypatch.setattr(live_mod, "_LIVE_WORKTREE", None, raising=False)
    monkeypatch.setattr(live_mod, "_running_checkout", lambda: running_wt)

    got = await mod._live_worktree_path()
    assert got == str(running_wt), "live must name the image actually executing"
    assert got != str(target_wt.resolve())
    assert mod._staged_target() == str(target_wt.resolve())


@pytest.mark.asyncio
@_POSIX_ONLY
async def test_live_worktree_path_honours_pointer_when_checkout_unknown(monkeypatch, tmp_path):
    """A packaged install is not a checkout, so the running image cannot be
    compared. That is "cannot verify", not a mismatch: the pointer still names the
    live row (so removal guards keep protecting it), but it is marked UNVERIFIED
    so the fleet view does not assert the gateway runs from it."""
    target_wt = tmp_path / "kirocrew-wt-new"
    (target_wt / ".venv" / "bin").mkdir(parents=True)
    (target_wt / ".venv" / "bin" / "kirocrew").write_text("#!/bin/sh\n")
    (target_wt / ".venv" / "bin" / "kirocrew").chmod(0o755)
    (target_wt / "src" / "kiro_crew").mkdir(parents=True)

    ptr_file = tmp_path / "ptr" / "live_target.json"
    ptr_file.parent.mkdir(parents=True)
    import json as _json

    ptr_file.write_text(_json.dumps({"checkout": str(target_wt)}) + "\n")

    monkeypatch.setattr(live_mod.live_target, "pointer_path", lambda: ptr_file)
    monkeypatch.setattr(live_mod, "_LIVE_CHECK_AT", 0.0, raising=False)
    monkeypatch.setattr(live_mod, "_LIVE_WORKTREE", None, raising=False)
    monkeypatch.setattr(live_mod, "_running_checkout", lambda: None)
    monkeypatch.setattr(live_mod, "_LIVE_VERIFIED", True, raising=False)
    monkeypatch.setattr(live_mod, "_POINTER_PROVIDER", None)

    assert await mod._live_worktree_path() == str(target_wt.resolve())
    assert mod._staged_target() is None
    state = await live_mod.pointer_state()
    assert state.live == str(target_wt.resolve())
    assert state.live_verified is False


@pytest.mark.asyncio
@_POSIX_ONLY
async def test_live_worktree_path_is_verified_when_the_running_checkout_matches(
    monkeypatch, tmp_path
):
    """The pointer agrees with the checkout being executed: that is verified, and a
    previous unverified answer must not stick."""
    target_wt = tmp_path / "kirocrew-wt-new"
    (target_wt / ".venv" / "bin").mkdir(parents=True)
    (target_wt / ".venv" / "bin" / "kirocrew").write_text("#!/bin/sh\n")
    (target_wt / ".venv" / "bin" / "kirocrew").chmod(0o755)
    (target_wt / "src" / "kiro_crew").mkdir(parents=True)
    ptr_file = tmp_path / "ptr" / "live_target.json"
    ptr_file.parent.mkdir(parents=True)
    import json as _json

    ptr_file.write_text(_json.dumps({"checkout": str(target_wt)}) + "\n")

    monkeypatch.setattr(live_mod.live_target, "pointer_path", lambda: ptr_file)
    monkeypatch.setattr(live_mod, "_LIVE_CHECK_AT", 0.0, raising=False)
    monkeypatch.setattr(live_mod, "_LIVE_WORKTREE", None, raising=False)
    monkeypatch.setattr(live_mod, "_LIVE_VERIFIED", False, raising=False)
    monkeypatch.setattr(live_mod, "_POINTER_PROVIDER", None)
    monkeypatch.setattr(live_mod, "_running_checkout", lambda: target_wt.resolve())

    state = await live_mod.pointer_state()
    assert state.live == str(target_wt.resolve())
    assert state.live_verified is True


@pytest.mark.asyncio
async def test_loaded_and_active_user_unit_is_drivable(monkeypatch):
    """The positive control: loaded AND running still reports ok, so this gate
    did not simply become unreachable."""
    backend = MagicMock()
    backend.status = AsyncMock(return_value="ok")
    backend.active = AsyncMock(return_value=True)
    monkeypatch.setattr(live_mod, "_gateway_backend", lambda: backend)

    assert await mod._live_user_unit_status() == "ok"


def test_running_checkout_resolves_this_checkout():
    """_running_checkout derives the executing checkout from the loaded module,
    which is what makes it authoritative where a service definition is not."""
    got = mod._running_checkout()
    assert got is not None
    assert (got / "src" / "kiro_crew").is_dir()
