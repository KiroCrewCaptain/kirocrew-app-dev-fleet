"""Dev Fleet's foreground probe: a gateway that no service manager owns.

Covers the foreground backend's status and identity, its confinement and
desktop-app checks, and the health handshake's foreground fallback.
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from dev_fleet_app_helpers import _reset_shutdown_admission_state  # noqa: F401 - fixture
from dev_fleet_app_helpers import _sweep_staged_sync_tempdirs  # noqa: F401 - fixture
from dev_fleet_app_helpers import _venv_maps_to_the_synced_checkout  # noqa: F401 - fixture

import backend.server as mod
from backend import live as live_mod

# Foreground probe


def _mk_kcbin(tmp_path: Path, name: str = "kirocrew") -> Path:
    """An executable file that passes ForegroundBackend's launcher validation."""
    d = tmp_path / "bin"
    d.mkdir(parents=True, exist_ok=True)
    p = d / name
    p.write_text("#!/bin/sh\n")
    p.chmod(0o755)
    return p


def _fg(
    tmp_path: Path,
    *,
    port: int = 7777,
    pid: int = 4242,
    launcher: "str | None" = None,
    alive: bool = True,
    ports: "list[int] | None" = None,
    pids: "dict[int, int] | None" = None,
    confined: "str | None" = None,
    desktop: bool = False,
):
    """A ForegroundBackend wired to fakes."""
    from backend import gateway_service as gs

    marker_ports = ports if ports is not None else [port]
    pid_by_port = pids if pids is not None else {port: pid}
    backend = gs.ForegroundBackend(
        marker_ports=lambda: list(marker_ports),
        read_pid=lambda p: pid_by_port.get(p),
        read_launcher=lambda p: launcher,
        pid_exists=lambda p: alive,
        confinement=lambda: confined,
        desktop_supervised=lambda p: desktop,
    )
    return backend


@pytest.mark.asyncio
async def test_foreground_backend_ok_and_start_id(tmp_path):
    """Single live marker + resolvable binary -> ok; start_id is the marker pid."""
    kc = _mk_kcbin(tmp_path)
    fg = _fg(tmp_path, launcher=str(kc))
    assert await fg.status() == "ok"
    assert await fg.start_id() == "4242"


@pytest.mark.asyncio
async def test_foreground_backend_unavailable_cases(tmp_path):
    """No marker, dead pid, or ambiguous markers -> unavailable, start_id None."""
    kc = _mk_kcbin(tmp_path)
    # No marker at all.
    fg = _fg(tmp_path, ports=[], pids={}, launcher=str(kc))
    assert await fg.status() == "no_foreground_gateway"
    assert await fg.start_id() is None
    # Marker whose pid is dead (crash leftover).
    fg = _fg(tmp_path, alive=False, launcher=str(kc))
    assert await fg.status() == "no_foreground_gateway"
    # Two live markers: ambiguous, never guess which gateway to bounce.
    fg = _fg(tmp_path, ports=[7777, 7778], pids={7777: 1, 7778: 2}, launcher=str(kc))
    assert await fg.status() == "no_foreground_gateway"
    assert await fg.start_id() is None


@pytest.mark.asyncio
async def test_foreground_backend_reports_a_desktop_supervised_gateway(tmp_path):
    """The CLI's restart refuses the desktop app's gateway, so the backend says
    so up front."""
    kc = _mk_kcbin(tmp_path)
    fg = _fg(tmp_path, launcher=str(kc), desktop=True)
    assert await fg.status() == "desktop_app_supervised"


def test_default_desktop_supervised_asks_the_cli_check_for_that_port(monkeypatch):
    from kiro_crew import cli_server_stop
    from backend import gateway_service as gs

    seen = []

    def probe(port, *, explicit_port):
        seen.append((port, explicit_port))
        return (2**22 + 1, 2**22 + 2) if port == 7777 else None

    monkeypatch.setattr(cli_server_stop, "desktop_app_supervisor", probe)
    assert gs.default_desktop_supervised(7777) is True
    assert gs.default_desktop_supervised(7778) is False
    assert seen == [(7777, True), (7778, True)]


def test_default_confinement_detects_sandbox_marker(monkeypatch):
    """KIROCREW_SANDBOX_ACTIVE — the launcher-exported in-sandbox marker — is
    detected as confinement (checked before the cgroup read, so this is
    deterministic on any host)."""
    from backend import gateway_service as gs

    monkeypatch.setenv("KIROCREW_SANDBOX_ACTIVE", "1")
    reason = gs.default_confinement()
    assert reason is not None and "sandbox" in reason


@pytest.mark.asyncio
async def test_gateway_start_id_foreground_fallback(monkeypatch, tmp_path):
    """On an eligible host the health handshake identity is the marker pid, so
    the dashboard can observe a foreground cutover complete; on an ineligible
    host it stays None (degrade, never wait forever)."""
    kc = _mk_kcbin(tmp_path)
    fg = _fg(tmp_path, pid=8080, launcher=str(kc))
    monkeypatch.setattr(live_mod, "_foreground_backend", lambda: fg)
    with (
        patch.object(live_mod, "sys", MagicMock(platform="linux")),
        patch.object(live_mod, "shutil", MagicMock(which=MagicMock(return_value=None))),
    ):
        # No systemctl at all -> primary yields None -> foreground pid.
        assert await mod._gateway_start_id() == "8080"
    with (
        patch.object(
            live_mod,
            "_live_user_unit_status",
            new_callable=AsyncMock,
            return_value="user_unit_inactive",
        ),
        patch.object(live_mod, "sys", MagicMock(platform="linux")),
        patch.object(live_mod, "shutil", MagicMock(which=MagicMock(return_value=None))),
    ):
        assert await mod._gateway_start_id() is None
