"""A chosen checkout that is gone or moved answers one sentence, everywhere.

The resolved checkout can be deleted or moved after it resolved. ``repository._repo()``,
the one gate every call passes, then refuses with one sentence naming the path and
where the owner changes it; no tool answers a spawn failure or a raw ``Errno``.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from backend import repository
from test_dev_fleet_hosts import _tool
from test_dev_fleet_remote_pods import FakeHosts105, seam105  # noqa: F401 - a gateway that runs pods on a host

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.checkout_gate
#: The tools that act on the checkout: each answers the sentence.
# A Windows pod cannot restart, which pod_restart answers before it reads the checkout.
_ON_THE_CHECKOUT = ("pod_up", *(() if os.name == "nt" else ("pod_restart",)), "pod_down", "pod_status", "pod_ls",
                    "pod_api", "pod_provision_start", "pod_source_up", "pod_sources")
_ARGS = {"worktree": "feat-a", "source": "main", "job_id": "a1b2c3d4e5f6", "path": "/api/health", "method": "GET"}


@pytest.fixture
def gone(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    path = tmp_path / "checkout"
    path.mkdir()
    for name, value in (("MAIN_REPO", str(path)), ("MAIN_REPO_SOURCE", "chosen"), ("_DISCOVERY_DONE", True),
                        ("_REPO_INVALID_MSG", None), ("_REPO_CFG_UNREADABLE_MSG", None)):
        monkeypatch.setattr(repository, name, value)
    monkeypatch.setattr(repository, "_STILL_THERE", {})
    monkeypatch.setattr("backend.agent_pod_api.host_exec_granted", lambda: True)
    assert repository._repo() == str(path)
    path.rmdir()
    monkeypatch.setattr(repository, "_STILL_THERE", {})
    return path


def test_the_gate_refuses_a_checkout_that_is_gone(gone: Path, monkeypatch) -> None:
    with pytest.raises(repository.RepoUnreadable) as err:
        repository._repo()
    assert str(err.value) == (
        f"The checkout {gone} is missing or was moved. Choose another on the Dev Fleet page (Change, beside the path)."
    )
    monkeypatch.setattr(repository, "MAIN_REPO_SOURCE", "env")
    with pytest.raises(repository.RepoUnreadable, match="set by the KIROCREW_DEVFLEET_REPO environment variable"):
        repository._repo()


@pytest.mark.asyncio
async def test_every_tool_answers_a_missing_checkout_in_one_sentence(gone: Path) -> None:
    sentence = f"The checkout {gone} is missing or was moved."
    tools = json.loads((ROOT / "app.json").read_text())["agentTools"]["tools"]
    for tool in tools:
        args = {k: _ARGS.get(k, "x") for k in tool["inputSchema"].get("required", [])}
        text = await _tool(tool["name"], args)
        for raw in ("Errno", "spawn failed", "Traceback", "No such file"):
            assert raw not in text, (tool["name"], text)
        if tool["name"] in _ON_THE_CHECKOUT:
            assert sentence in text and "Change, beside the path" in text, (tool["name"], text)


@pytest.mark.asyncio
async def test_a_checkout_gone_before_discovery_is_moved_not_one_without_markers(gone: Path, monkeypatch, seam105) -> None:  # noqa: F811
    """Gone at the moment discovery checks it: the same sentence, never "exists but does not
    carry the markers", and ``pod_fleet``'s checkout read and a remote ``pod_up`` say it too."""
    from unittest.mock import AsyncMock

    monkeypatch.setattr(repository, "_DISCOVERY_DONE", False)
    monkeypatch.setattr(repository, "_DISCOVERY_LOCK", None)
    monkeypatch.setattr(repository, "_configured_checked", lambda failed=None: (str(gone), "chosen", True))
    monkeypatch.setattr(repository, "_resolve_primary_checkout", lambda p: p)
    for name in ("_resolve_base_branch", "_load_fallback_repos", "_load_trusted_credential_helpers"):
        monkeypatch.setattr(repository, name, AsyncMock(return_value=None))
    await repository.ensure_main_repo_discovered()
    assert repository._REPO_INVALID_MSG == repository.missing_checkout_text(str(gone), "chosen")
    sentence = f"The checkout {gone} is missing or was moved."
    for args in ({"action": "checkout"}, {"action": "list"}):
        monkeypatch.setattr("backend._host.is_enabled", lambda: True)
        text = await _tool("pod_fleet", args)
        assert "does not carry the" not in text and "app route failed" not in text, text
        if args["action"] == "checkout":
            assert text.startswith(sentence), text
    from backend import agent_pod_api

    resp = await agent_pod_api.pod_up_response({"worktree": "feat-a", "host": "a1b2c3d4e5f6"})
    body = json.loads(resp.body)
    assert resp.status == 409 and body["code"] == "repo_unavailable" and sentence in body["error"], body
