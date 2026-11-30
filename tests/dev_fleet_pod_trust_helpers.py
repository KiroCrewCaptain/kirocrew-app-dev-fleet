"""An autouse fixture for tests that drive a Dev Fleet pod start past its trust gate.

Those tests stub the CLI, the pin and the unit; the checkout and venv records the
gate reads are a separate concern, pinned in ``test_dev_fleet_pod_trust.py``. An
autouse fixture applies only in a module that imports it by name.
"""

from __future__ import annotations

import pytest

from backend import pod_trust


@pytest.fixture(autouse=True)
def _pod_trust_open(monkeypatch):
    async def _no_refusal(name: str) -> None:
        return None

    monkeypatch.setattr(pod_trust, "start_refusal", _no_refusal)
    monkeypatch.setattr(pod_trust, "prepare_provision", _no_refusal)

    async def _no_pin(cfg, name: str, checkout: str) -> None:
        return None

    monkeypatch.setattr(pod_trust, "pin_checked_checkout", _no_pin)
