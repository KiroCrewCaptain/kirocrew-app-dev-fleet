"""Dev Fleet's live gateway after a cutover: the user-unit gate's positive control.

Which checkout is live and which is staged is Kiro Crew's ``GET
/api/gateway/live-target`` answer, read through the backend's broker
(``tests/test_dev_fleet_gateway_routes.py``).
"""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock

import pytest
from dev_fleet_app_helpers import _reset_shutdown_admission_state  # noqa: F401 - fixture
from dev_fleet_app_helpers import _sweep_staged_sync_tempdirs  # noqa: F401 - fixture
from dev_fleet_app_helpers import _venv_maps_to_the_synced_checkout  # noqa: F401 - fixture

import backend.server as mod
from backend import live as live_mod


@pytest.mark.asyncio
async def test_loaded_and_active_user_unit_is_drivable(monkeypatch):
    """The positive control: loaded AND running still reports ok, so this gate
    did not simply become unreachable."""
    backend = MagicMock()
    backend.status = AsyncMock(return_value="ok")
    backend.active = AsyncMock(return_value=True)
    monkeypatch.setattr(live_mod, "_gateway_backend", lambda: backend)

    assert await mod._live_user_unit_status() == "ok"
