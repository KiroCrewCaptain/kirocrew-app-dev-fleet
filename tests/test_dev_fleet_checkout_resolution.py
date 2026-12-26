"""One checkout for the whole app (``backend/checkout_resolution.py``).

The gateway and the spawned backend are two processes with different environments. The
rule under test:

1. the gateway resolves and publishes; a backend with no environment of its own takes
   the gateway's answer, from a real second process (the gateway) through the sealed
   record, and never the folder Kiro Crew runs from;
2. with nothing published and no setting the backend has no checkout;
3. a request whose checkout differs from this side's, or a backend whose checkout differs
   from the gateway's published one, refuses ``checkout_mismatch`` (409) naming both;
4. Pull+Build refuses ``own_source_checkout`` on the running gateway's own source unless
   the owner named it.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from unittest.mock import AsyncMock, patch
from urllib.parse import quote

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from backend import _host, checkout_resolution, http_api, pod_trust, repository, runtime
from backend import worktree_ops_sync as sync_mod

ROOT = Path(__file__).resolve().parents[1]

#: The gateway: binds a real context for the app, names its checkout by the environment
#: variable alone, resolves, and prints what it resolved and published.
_GATEWAY = r"""
import asyncio, json, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from kiro_crew.apps.context import build_app_context
from backend import _host, checkout_resolution, repository, thread_pool
manifest = json.loads((Path(sys.argv[1]) / "app.json").read_text(encoding="utf-8"))
ctx = build_app_context(_host.APP_NAME, Path(sys.argv[2]), permissions=manifest["permissions"])
_host.bind(ctx)
repository.set_role("gateway")
thread_pool.start_blocking_executor()
asyncio.run(repository.ensure_main_repo_discovered())
print(json.dumps({"repo": repository._repo(), "source": repository.MAIN_REPO_SOURCE,
                  "published": checkout_resolution.published()}), flush=True)
"""


def _git(*args: str, cwd: Path) -> None:
    subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True,
                   env={**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"})


def _checkout(path: Path) -> Path:
    """A folder with a Kiro Crew checkout's markers: a git repository, the package, pyproject."""
    (path / "src" / "kiro_crew").mkdir(parents=True)
    (path / "pyproject.toml").write_text("[project]\nname = 'kirocrew'\n", encoding="utf-8")
    _git("init", "-q", "-b", "main", cwd=path)
    _git("-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init", cwd=path)
    return Path(os.path.realpath(path))


@pytest.fixture
def fresh(monkeypatch: pytest.MonkeyPatch) -> None:
    """An un-run discovery, as a freshly started process has, with its git warms stubbed."""
    for name, value in (("_DISCOVERY_DONE", False), ("_DISCOVERY_LOCK", None), ("MAIN_REPO", ""),
                        ("MAIN_REPO_INFERRED", False), ("MAIN_REPO_SOURCE", ""), ("_REPO_INVALID_MSG", None),
                        ("_REPO_CFG_UNREADABLE_MSG", None), ("_LATCHED_CONFIGURED", "")):
        monkeypatch.setattr(repository, name, value)
    monkeypatch.setattr(runtime, "_GIT_TRUSTED_HELPERS", {})
    for name in ("_resolve_base_branch", "_load_fallback_repos", "_upstream_remote"):
        monkeypatch.setattr(repository, name, AsyncMock(return_value="origin"))


@pytest.fixture
def as_backend(monkeypatch: pytest.MonkeyPatch, fresh: None) -> None:
    """This process as the spawned backend: no context, no checkout variable, its app name set."""
    monkeypatch.setattr(_host, "_ctx", None)
    monkeypatch.delenv("KIROCREW_DEVFLEET_REPO", raising=False)
    monkeypatch.delenv("KIROCREW_PROJECT_DIR", raising=False)
    monkeypatch.setenv("KIROCREW_APP_NAME", _host.APP_NAME)
    monkeypatch.setattr(repository, "_load_dev_fleet_cfg_checked", lambda failed=None: ({}, True))
    monkeypatch.setattr(repository, "_load_dev_fleet_cfg", lambda: {})
    repository.set_role("backend")


def _gateway(tmp_path: Path, checkout: Path) -> dict:
    env = {**os.environ, "KIROCREW_DEVFLEET_REPO": str(checkout)}
    env.pop("KIROCREW_APP_NAME", None)
    out = subprocess.run([sys.executable, "-c", _GATEWAY, str(ROOT), str(tmp_path / "_gw_app_data")],
                         env=env, capture_output=True, text=True, timeout=120)
    assert out.returncode == 0, out.stderr[-2000:]
    return json.loads(out.stdout.strip().splitlines()[-1])


# ── 1, 2. the backend takes the gateway's answer ──


@pytest.mark.asyncio
async def test_a_backend_with_no_environment_takes_the_gateways_checkout(tmp_path: Path, as_backend: None) -> None:
    target = _checkout(tmp_path / "target")
    own = repository._own_source_checkout()
    assert own and os.path.realpath(own) != str(target), "the test needs a different running source"
    gateway = _gateway(tmp_path, target)
    assert gateway["repo"] == str(target) and gateway["source"] == "env"
    assert gateway["published"] == {"path": str(target), "source": "env"}
    # This process has no KIROCREW_DEVFLEET_REPO and runs from another checkout.
    await repository.ensure_main_repo_discovered()
    assert repository._repo() == str(target)
    assert repository.MAIN_REPO_SOURCE == "env" and repository.MAIN_REPO_INFERRED is False
    assert checkout_resolution.mismatch() is None


@pytest.mark.asyncio
async def test_a_backend_with_nothing_published_and_no_setting_has_no_checkout(as_backend: None) -> None:
    assert repository._own_source_checkout(), "the running source is a checkout the old chain would take"
    await repository.ensure_main_repo_discovered()
    with pytest.raises(repository.RepoUnavailable):
        repository._repo()


# ── 3. disagreement refuses, naming both ──


def _publish(path: str, source: str = "env") -> None:
    record = pod_trust._sealed_store() or {}
    _host.write_record({**record, checkout_resolution.RECORD_KEY: {"path": path, "source": source}})


@pytest.mark.asyncio
async def test_a_backend_whose_checkout_is_not_the_gateways_refuses_naming_both(tmp_path: Path, monkeypatch, fresh) -> None:
    ours, theirs = _checkout(tmp_path / "ours"), _checkout(tmp_path / "theirs")
    _publish(str(theirs))  # written in this process's gateway context
    monkeypatch.setattr(repository, "MAIN_REPO", str(ours))
    monkeypatch.setattr(repository, "_DISCOVERY_DONE", True)
    repository.set_role("backend")
    monkeypatch.setattr(checkout_resolution, "published", lambda: {"path": str(theirs), "source": "env"})
    refused = checkout_resolution.mismatch()
    assert refused is not None and refused["code"] == "checkout_mismatch"
    assert refused["checkouts"] == {"here": str(ours), "other": str(theirs)}
    assert str(ours) in refused["error"] and str(theirs) in refused["error"]
    # Through the backend's own Pull+Build route while a run of this process still holds
    # the old checkout (so it does not follow yet): 409, nothing runs.
    monkeypatch.setattr(checkout_resolution, "_busy_here", lambda: True)
    app = web.Application()
    app.router.add_post("/api/sync", http_api.api_dev_fleet_sync)
    with patch.object(sync_mod, "_sync_start_locked", AsyncMock(side_effect=AssertionError("ran"))):
        async with TestClient(TestServer(app)) as client:
            resp = await client.post("/api/sync", json={})
            assert resp.status == 409
            assert (await resp.json())["code"] == "checkout_mismatch"


@pytest.mark.asyncio
async def test_a_page_request_naming_another_checkout_refuses_on_both_sides(tmp_path: Path, monkeypatch, gateway_ctx) -> None:
    ours, other = _checkout(tmp_path / "ours"), _checkout(tmp_path / "other")
    monkeypatch.setattr(repository, "MAIN_REPO", str(ours))
    monkeypatch.setattr(repository, "_DISCOVERY_DONE", True)
    monkeypatch.setattr(repository, "_REPO_INVALID_MSG", None)
    monkeypatch.setattr(repository, "_REPO_CFG_UNREADABLE_MSG", None)
    from backend import gateway_hooks

    ran: list[str] = []

    async def handler(request):  # noqa: ANN001
        ran.append(request.method)
        return web.json_response({"ok": True})

    gw = gateway_hooks._adapt(handler)
    app = web.Application()
    app.router.add_post("/gw", lambda r: gw(r, gateway_ctx))
    app.router.add_post("/be", http_api._audited("dev_fleet_test")(handler))
    async with TestClient(TestServer(app)) as client:
        for route in ("/gw", "/be"):
            resp = await client.post(route, json={}, headers={checkout_resolution.HEADER: quote(str(other))})
            body = await resp.json()
            assert resp.status == 409 and body["code"] == "checkout_mismatch", (route, body)
            assert body["checkouts"] == {"here": str(ours), "other": str(other)}
            # The same checkout, and no header (an agent's call), both run.
            assert (await client.post(route, json={}, headers={checkout_resolution.HEADER: quote(str(ours))})).status == 200
            assert (await client.post(route, json={})).status == 200
    assert ran == ["POST"] * 4


# ── 4. Pull+Build on the running gateway's own source ──


@pytest.mark.asyncio
@pytest.mark.parametrize("source,refused", [("own_source", True), ("discovered", True), ("config", False), ("env", False), ("chosen", False)])
async def test_pull_build_refuses_the_gateways_own_source_unless_the_owner_named_it(monkeypatch, source: str, refused: bool) -> None:
    own = pod_trust._own_primary_checkout()
    assert own
    monkeypatch.setattr(repository, "MAIN_REPO", own)
    monkeypatch.setattr(repository, "MAIN_REPO_SOURCE", source)
    repository.set_role("backend")
    monkeypatch.setattr(checkout_resolution, "published", lambda: None)
    with patch.object(sync_mod, "_sync_start_locked", AsyncMock(return_value={"ok": True, "run_id": "r"})) as start, \
            patch.object(sync_mod, "_SYNC_RID", None):
        result = await sync_mod._sync()
    if refused:
        assert result["ok"] is False and result["code"] == "own_source_checkout"
        assert own in result["error"] and "Change, beside the path" in result["error"]
        assert start.await_count == 0
    else:
        assert checkout_resolution.own_source_refusal() is None


@pytest.mark.asyncio
@pytest.mark.parametrize("answer,status", [
    ({"ok": False, "code": "sync_already_running", "error": "sync already running", "run_id": "r1"}, 409),
    ({"ok": False, "code": "busy_elsewhere", "error": "busy elsewhere: Pull+Build", "holder": {"pid": 7}}, 409),
    ({"ok": False, "code": "own_source_checkout", "error": "x"}, 409),
    ({"ok": True, "run_id": "r2"}, 200),
])
async def test_the_sync_route_answers_409_with_its_code_for_a_run_that_did_not_start(monkeypatch, answer: dict, status: int) -> None:
    """One rule: another process's run and this process's own are both 409 with a code."""
    from backend import worktree_ops

    monkeypatch.setattr(worktree_ops, "_sync", AsyncMock(return_value=answer))
    app = web.Application()
    app.router.add_post("/api/sync", http_api.api_dev_fleet_sync)
    async with TestClient(TestServer(app)) as client:
        resp = await client.post("/api/sync", json={})
        assert resp.status == status and (await resp.json()) == answer
