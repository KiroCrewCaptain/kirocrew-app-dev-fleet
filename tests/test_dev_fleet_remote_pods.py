"""Pods on a remote host (``ctx.hosts.pod*``, level 105) and a host signed in with the key.

Both core seams are unmerged and not in the pinned Kiro Crew, so they are faked here with
the contracts their branches state:

* level 105 (``feat/app-host-pods``): ``pod(job_id, verb, name, *, checkout, commit,
  lines)``, ``pod_api``, ``pod_open``, ``pod_close``, the host view's ``pods`` names,
  ``limits().max_pods_per_host`` and the new refusal codes;
* the saved-key sign-in (``feat/host-api-key-sign-in``, still level 104): ``launch``
  takes ``sign_in``; ``no_saved_key`` and ``api_key_sign_in_unsupported``; the host
  view's ``sign_in``; a failed hand-over leaves a ``done`` host with a failed ``signin``
  step and ``error`` set.

The three level combinations are pinned: neither seam, 104 without 105, and both.
"""

from __future__ import annotations

import contextlib
import json
from typing import Any

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from backend import (
    agent_pod_api,
    agent_tools,
    gateway_hosts_routes,
    gateway_routes,
    hosts_seam,
    remote_pods,
)
from backend._host import OPTIONAL_SEAM_LEVELS as LEVELS

from test_dev_fleet_hosts import launch_mode, FakeHosts, FakeProfiles, _Refused, _Failed, _ToolReq, _host, _tool

JOB = "a1b2c3d4e5f6"
HEAD = "0123456789abcdef0123456789abcdef01234567"
#: A placeholder pod sign-in token; never a real credential.
POD_URL = "http://127.0.0.1:41234/?token=pod-token-test-placeholder"

#: The refusal codes level 105 adds (core-host-pods-REPORT.md).
_POD_CODES = (
    "unknown_verb", "unknown_pod", "host_not_ready", "pods_unsupported", "pod_limit_reached",
    "pod_busy", "pod_not_up", "forward_limit_reached", "write_not_allowed", "credential_route",
    "no_request", "app_token", "not_owner", "checkout_not_git", "commit_mismatch",
    "no_public_base", "bundle_too_large", "git_unavailable", "git_failed",
)


class FakeHostsKey(FakeHosts):
    """Level 104 with the saved-key sign-in: ``launch`` takes ``sign_in``, and the
    merged rows: each provider says what its ``profile`` is and whether it signs in,
    and ``limits()`` says whether a key is saved here."""

    async def providers(self) -> list[dict[str, Any]]:  # type: ignore[override]
        self._record("providers")
        return [{"id": "aws_ec2", "kind": "ec2", "label": "AWS EC2",
                 "profile": {"kind": "aws_profile"}, "api_key_sign_in": True}]

    async def limits(self) -> dict[str, Any]:
        return {**await super().limits(), "has_saved_key": True}

    async def launch(  # type: ignore[override]
        self,
        provider_id: str,
        profile: str = "",
        region: str = "",
        size_key: str = "",
        *,
        label: str = "",
        ttl_hours: Any = None,
        skip_signin: bool = True,
        sign_in: Any = None,
    ) -> dict[str, Any]:
        mode = launch_mode(sign_in, skip_signin)
        self._record("launch", provider_id, profile, region, size_key,
                     label=label, ttl_hours=ttl_hours, skip_signin=skip_signin, sign_in=sign_in)
        return _host("0f0f0f0f0f0f", status="pending", sign_in=mode)


class FakeHosts105(FakeHostsKey):
    """Level 105: pods on the app's own host."""

    def __init__(self) -> None:
        super().__init__()
        self.hosts = [_host(status="done", pods=["feat-a"], sign_in="api_key")]
        self.phase = "provisioning"

    async def limits(self) -> dict[str, Any]:
        return {**await super().limits(), "max_pods_per_host": 3, "max_bundle_bytes": 64 << 20}

    async def pod(self, job_id: str, verb: str, name: str, *, checkout: str = "",
                  commit: str = "", lines: int = 50) -> dict[str, Any]:
        self._record("pod", job_id, verb, name, checkout=checkout, commit=commit, lines=lines)
        if verb == "up":
            return {"job_id": job_id, "name": name, "commit": commit, "mode": "bundle",
                    "sent_bytes": 2048, "phase": "fetching"}
        if verb == "status":
            return {"job_id": job_id, "name": name, "phase": self.phase, "commit": HEAD,
                    "job_running": self.phase != "up", "error": "", "status": "up" if self.phase == "up" else "down",
                    "port": 9100, "health": 200 if self.phase == "up" else 0}
        if verb == "restart":
            return {"job_id": job_id, "name": name, "status": "up", "port": 9100, "health": 200}
        if verb == "logs":
            return {"job_id": job_id, "name": name, "pod_log": "booted", "job_log": "fetched"}
        return {"job_id": job_id, "name": name, "outcome": "stopped"}

    async def pod_api(self, job_id: str, name: str, method: str, path: str, body: Any = None) -> dict[str, Any]:
        self._record("pod_api", job_id, name, method, path)
        return {"status": 200, "body": '{"ok": true}'}

    async def pod_open(self, job_id: str, name: str, *, request: Any) -> dict[str, Any]:
        self._record("pod_open", job_id, name)
        return {"url": POD_URL, "local_port": 41234, "expires_at": 1_800_007_200.0}

    async def pod_close(self, job_id: str, name: str) -> dict[str, Any]:
        self._record("pod_close", job_id, name)
        return {"closed": True}


def _bind(gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch, fake: Any, level: int) -> Any:
    # Hosts are offered only from their own level, which every host seam below it predates.
    monkeypatch.setattr(gateway_ctx, "sdk_level", max(level, LEVELS["hosts"]), raising=False)
    monkeypatch.setattr(gateway_ctx, "hosts", fake, raising=False)
    monkeypatch.setattr(gateway_ctx, "aws_profiles", FakeProfiles(), raising=False)
    return fake


@pytest.fixture
def seam105(gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch) -> FakeHosts105:
    monkeypatch.setattr("backend.agent_pod_api.host_exec_granted", lambda: True)
    return _bind(gateway_ctx, monkeypatch, FakeHosts105(), LEVELS["hosts.pod"])


@pytest.fixture
def worktree(monkeypatch: pytest.MonkeyPatch, tmp_path: Any) -> dict[str, Any]:
    """A worktree ``feat-a`` whose HEAD is :data:`HEAD`; ``state["dirty"]`` sets its status."""
    state: dict[str, Any] = {"dirty": False, "path": str(tmp_path)}

    async def _find(name: str) -> tuple[dict | None, str | None]:
        return ({"path": state["path"], "name": name}, None) if name == "feat-a" else (None, "unknown worktree")

    async def _git(path: str, *args: str, **_kw: Any) -> str | None:
        if args[:2] == ("rev-parse", "HEAD"):
            return HEAD
        if args[:2] == ("status", "--porcelain"):
            return " M backend/x.py" if state["dirty"] else ""
        return None

    async def _trusted(name: str) -> None:
        return None

    @contextlib.asynccontextmanager
    async def _reserve(path: str):
        yield True

    monkeypatch.setattr(remote_pods.repository, "_find_worktree", _find)
    monkeypatch.setattr(remote_pods.repository, "_git", _git)
    monkeypatch.setattr(remote_pods.pod_trust, "start_refusal", _trusted)
    monkeypatch.setattr(remote_pods.live, "pod_start_reservation", _reserve)
    return state


# ── the three level combinations ──


@pytest.mark.asyncio
async def test_neither_seam(gateway_ctx: Any, monkeypatch) -> None:
    """A Kiro Crew with neither seam, whatever Kiro Crew the tests run against."""
    monkeypatch.setattr(gateway_ctx, "hosts", None, raising=False)
    monkeypatch.setattr(gateway_ctx, "sdk_level", min(102, gateway_ctx.sdk_level), raising=False)
    view = await hosts_seam.overview()
    assert view["capabilities"]["remote_pods"] is False
    assert view["capabilities"]["api_key_sign_in"] is False
    assert view["unavailable"]["code"] == "hosts_need_newer_kiro_crew"
    assert hosts_seam.pod_host_refusal(JOB)["status"] == 501  # type: ignore[index]


@pytest.mark.asyncio
async def test_103_without_104_lists_hosts_but_runs_no_remote_pod(gateway_ctx: Any, monkeypatch) -> None:
    fake = _bind(gateway_ctx, monkeypatch, FakeHosts(), LEVELS["hosts"])
    view = await hosts_seam.overview()
    assert [h["id"] for h in view["hosts"]] == ["local", JOB]
    assert view["capabilities"]["remote_pods"] is False
    assert hosts_seam.pod_host_refusal(JOB)["code"] == "remote_pods_need_newer_kiro_crew"  # type: ignore[index]
    # A level-104 seam that already has a ``pod`` attribute is still not read as 105.
    fake.pod = lambda *_a, **_k: pytest.fail("not at 104")  # type: ignore[attr-defined]
    assert hosts_seam.remote_pods_supported() is False


@pytest.mark.asyncio
async def test_both_seams(seam105: FakeHosts105) -> None:
    view = await hosts_seam.overview()
    caps = view["capabilities"]
    assert caps["remote_pods"] is True and caps["api_key_sign_in"] is True
    assert view["providers"][0]["api_key_sign_in"] is True
    assert view["limits"]["max_pods_per_host"] == 3
    remote = view["hosts"][1]
    assert remote["pod_names"] == ["feat-a"] and remote["pods"] == 1
    assert remote["sign_in"] == "api_key" and remote["signin_failed"] is False
    assert hosts_seam.pod_host_refusal(JOB) is None


# ── shipping HEAD ──


@pytest.mark.asyncio
async def test_pod_up_ships_head_to_the_host(seam105: FakeHosts105, worktree: dict) -> None:
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    name, args, kw = seam105.calls[-1]
    assert (name, args) == ("pod", (JOB, "up", "feat-a"))
    assert kw["commit"] == HEAD and kw["checkout"] == worktree["path"]
    assert f"is starting on host {JOB}: shipped HEAD {HEAD[:12]}" in text
    assert f"pod_status worktree=feat-a host={JOB}" in text
    assert "NOT shipped" not in text


@pytest.mark.asyncio
async def test_a_dirty_tree_is_shipped_as_head_and_says_so(seam105: FakeHosts105, worktree: dict) -> None:
    worktree["dirty"] = True
    resp = await agent_pod_api.pod_up_response({"worktree": "feat-a", "host": JOB})
    body = json.loads(resp.body)
    assert resp.status == 200 and body["dirty"] is True and body["commit"] == HEAD
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert "uncommitted changes. They were NOT shipped: the pod runs HEAD." in text


@pytest.mark.asyncio
async def test_a_remote_up_refuses_local_only_options(seam105: FakeHosts105, worktree: dict) -> None:
    for extra in ({"memory": "8G"}, {"cpu": "200%"}, {"sign_in": "api_key"}):
        resp = await agent_pod_api.pod_up_response({"worktree": "feat-a", "host": JOB, **extra})
        assert resp.status == 400 and json.loads(resp.body)["code"] == "remote_options_unsupported"
    assert not [c for c in seam105.calls if c[0] == "pod"]


@pytest.mark.asyncio
async def test_a_name_the_host_refuses_is_said_before_anything_ships(seam105: FakeHosts105, worktree: dict) -> None:
    resp = await agent_pod_api.pod_up_response({"worktree": "Feat_A", "host": JOB})
    assert resp.status == 400 and json.loads(resp.body)["code"] == "invalid_pod_name"
    assert not [c for c in seam105.calls if c[0] == "pod"]


@pytest.mark.asyncio
async def test_a_busy_worktree_is_not_shipped(seam105: FakeHosts105, worktree: dict) -> None:
    from backend.worktree_ops_pods import _wt_lock

    async with _wt_lock("feat-a"):
        resp = await agent_pod_api.pod_up_response({"worktree": "feat-a", "host": JOB})
    assert resp.status == 409 and json.loads(resp.body)["code"] == "worktree_busy"
    assert not [c for c in seam105.calls if c[0] == "pod"]


# ── the other verbs ──


@pytest.mark.asyncio
async def test_status_reports_the_phase_while_the_host_builds(seam105: FakeHosts105) -> None:
    text = await _tool("pod_status", {"worktree": "feat-a", "host": JOB})
    assert f"Pod `feat-a` on host {JOB}: down health=0 phase=provisioning" in text
    assert "Still on its way up" in text
    seam105.phase = "up"
    text = await _tool("pod_status", {"worktree": "feat-a", "host": JOB})
    assert "up health=200 phase=up" in text and "Still on its way up" not in text


@pytest.mark.asyncio
async def test_restart_down_and_api_reach_the_host(seam105: FakeHosts105) -> None:
    assert "up health=200" in await _tool("pod_restart", {"worktree": "feat-a", "host": JOB})
    assert seam105.calls[-1][1] == (JOB, "restart", "feat-a")
    text = await _tool("pod_api", {"worktree": "feat-a", "host": JOB, "method": "GET", "path": "/api/health"})
    assert text.startswith(f"Pod `feat-a` on host {JOB} answered GET /api/health: HTTP 200")
    assert seam105.calls[-1][:2] == ("pod_api", (JOB, "feat-a", "GET", "/api/health"))
    text = await _tool("pod_down", {"worktree": "feat-a", "host": JOB})
    assert seam105.calls[-1][1] == (JOB, "down", "feat-a")
    assert "is stopped (stopped); its open link, if any, is closed." in text


@pytest.mark.asyncio
async def test_pod_ls_names_each_host_and_reads_one_host_with_state(seam105: FakeHosts105) -> None:
    async def _local() -> dict:
        return {"ok": True, "pods": []}

    import backend.agent_pod_api as api

    api_ops = api._ops()
    orig = api_ops._pod_ls
    api_ops._pod_ls = _local  # type: ignore[assignment]
    try:
        text = await _tool("pod_ls", {})
    finally:
        api_ops._pod_ls = orig  # type: ignore[assignment]
    assert text.startswith("No pods are active on this host.")
    assert f"feat-a  host={JOB} (repro box)" in text
    text = await _tool("pod_ls", {"host": JOB})
    assert text.startswith(f"1 pod(s) on host {JOB}:") and "phase=provisioning" in text


@pytest.mark.asyncio
async def test_the_provision_tools_point_at_pod_up_for_another_host(seam105: FakeHosts105) -> None:
    text = await _tool("pod_provision_start", {"worktree": "feat-a", "host": JOB})
    assert "[remote_provision_is_part_of_up]: On another host, pod_up provisions the pod" in text


@pytest.mark.asyncio
@pytest.mark.parametrize("code", _POD_CODES)
async def test_every_pod_refusal_says_what_to_do_next(seam105: FakeHosts105, code: str) -> None:
    seam105.raise_on["pod"] = _Refused(code, "a detail")
    text = await _tool("pod_status", {"worktree": "feat-a", "host": JOB})
    assert f"[{code}]: " in text
    sentence = text.split("]: ", 1)[1]
    assert not sentence.startswith(hosts_seam.text("host_failed"))
    assert sentence.endswith("(a detail)")
    assert hosts_seam.text(code) != hosts_seam.text("host_failed")


@pytest.mark.asyncio
async def test_a_failed_host_job_keeps_its_line(seam105: FakeHosts105) -> None:
    seam105.raise_on["pod"] = _Failed("fetch_failed: github.com could not be reached")
    text = await _tool("pod_status", {"worktree": "feat-a", "host": JOB})
    assert "[host_failed]: The host call did not complete. (fetch_failed: github.com could not be reached)" in text


@pytest.mark.asyncio
async def test_a_refused_api_read_keeps_the_pod_api_prefix(seam105: FakeHosts105) -> None:
    seam105.raise_on["pod_api"] = _Refused("credential_route")
    resp = await agent_pod_api.pod_api_response(
        {"worktree": "feat-a", "host": JOB, "method": "GET", "path": "/api/token"}
    )
    assert resp.status == 403 and json.loads(resp.body)["code"] == "pod_api_credential_route"


# ── the page routes ──


def _app(principal_app: str | None) -> web.Application:
    @web.middleware
    async def _stamp(request: web.Request, handler):
        if principal_app is not None:
            request["app"] = principal_app
            request["user"] = "owner"
        return await handler(request)

    app = web.Application(middlewares=[_stamp])

    class _State:
        owner_id = "owner"

    app["state"] = _State()
    gateway_routes.register_routes(app)
    gateway_hosts_routes.register_routes(app)
    return app


@pytest.fixture
def enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("kiro_crew.apps.manager.is_app_enabled", lambda name: name == "dev-fleet")


async def _client(app: web.Application) -> TestClient:
    client = TestClient(TestServer(app))
    await client.start_server()
    return client


@pytest.mark.asyncio
async def test_open_gives_the_owner_a_local_forward(seam105: FakeHosts105, enabled: None, audit_rows) -> None:
    client = await _client(_app(""))
    try:
        r = await client.post("/api/apps/dev-fleet/pod-token", json={"name": "feat-a", "host": JOB})
        body = await r.json()
        assert r.status == 200 and body["url"] == POD_URL
        assert body["forward"] is True and body["open_hours"] == 2
    finally:
        await client.close()
    assert seam105.calls[-1][:2] == ("pod_open", (JOB, "feat-a"))
    # The token goes to that one answer and into no audit row.
    assert "pod-token-test-placeholder" not in json.dumps(audit_rows)


def test_the_link_kiro_crew_opens_a_host_pod_at_is_taken() -> None:
    """Kiro Crew opens a host's pod at ``kc-pod-<port>-<job>.localhost`` (its own cookie
    jar); the plain loopback form is taken too, and nothing that leaves this computer."""
    urls = pytest.importorskip("kiro_crew.dashboard.urls")
    if not hasattr(urls, "pod_link_origin"):
        pytest.skip("this Kiro Crew opens pods on 127.0.0.1 only")
    assert remote_pods.is_loopback_link(urls.pod_link_origin(41234, JOB) + "/?token=x")
    assert remote_pods.is_loopback_link(POD_URL)
    for bad in ("https://127.0.0.1:41234/", "http://127.0.0.1/", "http://evil.example:41234/",
                "http://kc-pod-1.localhost.evil.example:1/", "http://user@evil.example:1/", None, ""):
        assert not remote_pods.is_loopback_link(bad), bad


@pytest.mark.asyncio
async def test_open_takes_the_tagged_localhost_link(seam105: FakeHosts105, monkeypatch) -> None:
    urls = pytest.importorskip("kiro_crew.dashboard.urls")
    if not hasattr(urls, "pod_link_origin"):
        pytest.skip("this Kiro Crew opens pods on 127.0.0.1 only")
    link = urls.pod_link_origin(41234, JOB) + "/?token=pod-token-test-placeholder"

    async def pod_open(job_id: str, name: str, *, request: Any) -> dict[str, Any]:
        return {"url": link, "local_port": 41234, "expires_at": 1_800_007_200.0}

    monkeypatch.setattr(seam105, "pod_open", pod_open)
    assert (await remote_pods.open_link(JOB, "feat-a", None))["url"] == link


@pytest.mark.asyncio
async def test_an_app_token_cannot_open_a_remote_pod(seam105: FakeHosts105, enabled: None, audit_rows) -> None:
    client = await _client(_app("dev-fleet"))
    try:
        r = await client.post("/api/apps/dev-fleet/pod-token", json={"name": "feat-a", "host": JOB})
        assert r.status == 403
        r = await client.post("/api/apps/dev-fleet/host-pod", json={"job_id": JOB, "name": "feat-a", "verb": "status"})
        assert r.status == 403
    finally:
        await client.close()
    assert not [c for c in seam105.calls if c[0] in ("pod_open", "pod")]


@pytest.mark.asyncio
async def test_the_page_reads_a_remote_pods_state_and_log(seam105: FakeHosts105, enabled: None, audit_rows) -> None:
    client = await _client(_app(""))
    try:
        r = await client.post("/api/apps/dev-fleet/host-pod", json={"job_id": JOB, "name": "feat-a", "verb": "status"})
        body = await r.json()
        assert body["phase"] == "provisioning" and body["in_flight"] is True
        r = await client.post("/api/apps/dev-fleet/host-pod", json={"job_id": JOB, "name": "feat-a", "verb": "logs", "lines": 100})
        body = await r.json()
        assert body["logs"] == "booted" and body["job_log"] == "fetched"
        r = await client.post("/api/apps/dev-fleet/host-pod", json={"job_id": "local", "name": "feat-a", "verb": "status"})
        assert r.status == 400
        r = await client.post("/api/apps/dev-fleet/host-pod", json={"job_id": JOB, "name": "feat-a", "verb": "up"})
        assert r.status == 400
    finally:
        await client.close()


@pytest.mark.asyncio
async def test_below_104_open_and_host_pod_say_what_is_missing(gateway_ctx: Any, monkeypatch, enabled: None, audit_rows) -> None:
    _bind(gateway_ctx, monkeypatch, FakeHosts(), LEVELS["hosts"])
    client = await _client(_app(""))
    try:
        r = await client.post("/api/apps/dev-fleet/pod-token", json={"name": "feat-a", "host": JOB})
        assert r.status == 501 and (await r.json())["code"] == "remote_pods_need_newer_kiro_crew"
        r = await client.post("/api/apps/dev-fleet/host-pod", json={"job_id": JOB, "name": "feat-a", "verb": "status"})
        assert r.status == 501
    finally:
        await client.close()


# ── signing a new host in with the saved key ──


@pytest.mark.asyncio
async def test_host_add_passes_sign_in(seam105: FakeHosts105) -> None:
    text = await _tool("pod_host_add", {"provider": "aws_ec2", "size": "light", "sign_in": "api_key"})
    assert seam105.calls[-1][2]["sign_in"] == "api_key"
    assert "signs in to Kiro with this computer's saved Kiro API key" in text
    assert "It is not signed in to Kiro." not in text


@pytest.mark.asyncio
async def test_a_code_sign_in_launches_and_waits_for_the_owner(seam105: FakeHosts105) -> None:
    text = await _tool("pod_host_add", {"provider": "aws_ec2", "size": "light", "sign_in": "device_code"})
    assert (seam105.calls[-1][2]["sign_in"], seam105.calls[-1][2]["skip_signin"]) == (None, False)
    assert hosts_seam.DEVICE_CODE_TEXT in text
    assert "An agent cannot finish it." in text


@pytest.mark.asyncio
@pytest.mark.parametrize("asked", [{}, {"sign_in": "skip"}])
async def test_leaving_a_host_signed_out_launches_it(seam105: FakeHosts105, asked: dict[str, str]) -> None:
    text = await _tool("pod_host_add", {"provider": "aws_ec2", "size": "light", **asked})
    assert "Launch started" in text and "It is not signed in to Kiro." in text
    assert (seam105.calls[-1][2]["sign_in"], seam105.calls[-1][2]["skip_signin"]) == (None, True)


@pytest.mark.asyncio
async def test_a_code_sign_in_on_an_older_launch_is_skip_signin_false(gateway_ctx: Any, monkeypatch) -> None:
    fake = _bind(gateway_ctx, monkeypatch, FakeHosts(), LEVELS["hosts"])
    await _tool("pod_host_add", {"provider": "aws_ec2", "size": "light", "sign_in": "device_code"})
    assert fake.calls[-1][2]["skip_signin"] is False


@pytest.mark.asyncio
async def test_an_unknown_sign_in_is_refused(seam105: FakeHosts105) -> None:
    text = await _tool("pod_host_add", {"provider": "aws_ec2", "size": "light", "sign_in": "password"})
    assert "[invalid_argument]: 'sign_in' must be 'api_key', 'device_code' or 'skip'" in text
    assert not [c for c in seam105.calls if c[0] == "launch"]


@pytest.mark.asyncio
async def test_a_gateway_without_sign_in_refuses_the_key_and_skips_otherwise(gateway_ctx: Any, monkeypatch) -> None:
    fake = _bind(gateway_ctx, monkeypatch, FakeHosts(), LEVELS["hosts"])
    text = await _tool("pod_host_add", {"provider": "aws_ec2", "size": "light", "sign_in": "api_key"})
    assert "[sign_in_needs_newer_kiro_crew]" in text
    assert not [c for c in fake.calls if c[0] == "launch"]
    await _tool("pod_host_add", {"provider": "aws_ec2", "size": "light"})
    assert fake.calls[-1][2]["skip_signin"] is True


@pytest.mark.asyncio
@pytest.mark.parametrize("code,phrase", [
    ("no_saved_key", "Settings > Kiro account"),
    ("api_key_sign_in_unsupported", "Launch with sign_in=skip."),
])
async def test_the_key_refusals(seam105: FakeHosts105, code: str, phrase: str) -> None:
    seam105.raise_on["launch"] = _Refused(code)
    text = await _tool("pod_host_add", {"provider": "aws_ec2", "size": "light", "sign_in": "api_key"})
    assert f"[{code}]" in text and phrase in text


@pytest.mark.asyncio
async def test_a_failed_hand_over_reads_up_not_signed_in(seam105: FakeHosts105) -> None:
    seam105.hosts = [_host(
        status="done", live=True, sign_in="api_key", pods=[],
        steps=[{"key": "provision", "label": "Provisioning", "state": "done"},
               {"key": "signin", "label": "Sign in", "state": "failed"}],
        error="The host refused the key: its Kiro Crew is too old.",
    )]
    view = await hosts_seam.overview()
    assert view["hosts"][1]["signin_failed"] is True
    text = await _tool("pod_host_ls")
    assert "up, not signed in" in text
    assert "not signed in because: The host refused the key: its Kiro Crew is too old." in text


# ── removal confirmed by the lane (merged core) ──


@pytest.mark.asyncio
async def test_a_removal_the_lane_has_not_confirmed_stays_listed_as_removing(seam105: FakeHosts105) -> None:
    async def _remove(job_id: str) -> dict:
        seam105.calls.append(("remove", (job_id,), {}))
        return _host(job_id, removing=True, removed_at=0.0, live=True)

    seam105.remove = _remove  # type: ignore[method-assign]
    text = await _tool("pod_host_rm", {"job_id": JOB})
    assert "stays in pod_host_ls as removing until its provider confirms" in text
    seam105.hosts = [_host(status="done", removing=True, pods=[])]
    text = await _tool("pod_host_ls")
    assert "removing (Kiro Crew is deleting the machine)" in text
    seam105.hosts = [_host(status="done", removing=True, removal_failures=2, pods=[])]
    view = await hosts_seam.overview()
    assert view["hosts"][1]["removing"] is True and view["hosts"][1]["removal_failures"] == 2
    assert "removal failed 2 time(s), Kiro Crew will retry" in await _tool("pod_host_ls")


@pytest.mark.asyncio
async def test_a_confirmed_removal_says_so(seam105: FakeHosts105) -> None:
    async def _remove(job_id: str) -> dict:
        return _host(job_id, removing=False, removed_at=1_800_000_100.0, live=False)

    seam105.remove = _remove  # type: ignore[method-assign]
    text = await _tool("pod_host_rm", {"job_id": JOB})
    assert text == f"Host {JOB} is removed: Kiro Crew deleted the machine."


@pytest.mark.asyncio
async def test_a_teardown_the_lane_could_not_confirm_reads_as_removal_failed(seam105: FakeHosts105) -> None:
    seam105.raise_on["remove"] = _Failed("teardown_unconfirmed")
    text = await _tool("pod_host_rm", {"job_id": JOB})
    assert text.startswith("Error: host rm failed [removal_failed]: Kiro Crew could not confirm")
    assert "retries on its own" in text


@pytest.mark.asyncio
async def test_a_removing_host_refuses_pod_calls_with_the_next_step(seam105: FakeHosts105, worktree: dict) -> None:
    seam105.raise_on["pod"] = _Refused("host_not_ready", "the host is being removed")
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert "[host_not_ready]: That host takes no pod call now" in text
    assert "being removed" in text


def test_the_page_and_the_tool_both_say_the_pod_limit() -> None:
    from pathlib import Path

    en = json.loads((Path(__file__).resolve().parents[1] / "ui" / "i18n" / "en.json").read_text("utf-8"))
    page = en["pages"]["devFleetPage"]["host_pod_limit"]
    # The page shows a short chip with the count; the tool keeps the full sentence.
    assert "{{n}}" in page and "{{max}}" in page
    assert hosts_seam.text("pod_limit_reached") == hosts_seam.POD_LIMIT_TEXT


@pytest.mark.asyncio
async def test_host_ls_names_the_pods_out_of_the_limit(seam105: FakeHosts105) -> None:
    assert "1 of 3 pods" in await _tool("pod_host_ls")


@pytest.mark.asyncio
async def test_the_page_closes_a_link_without_stopping_the_pod(seam105: FakeHosts105, enabled: None, audit_rows) -> None:
    client = await _client(_app(""))
    try:
        r = await client.post("/api/apps/dev-fleet/host-pod", json={"job_id": JOB, "name": "feat-a", "verb": "close"})
        assert r.status == 200 and (await r.json())["closed"] is True
    finally:
        await client.close()
    assert seam105.calls[-1][:2] == ("pod_close", (JOB, "feat-a"))
    assert not [c for c in seam105.calls if c[0] == "pod" and c[1][1] == "down"]


def test_remote_pods_are_probed_on_the_seam_itself(gateway_ctx: Any, monkeypatch) -> None:
    """Level 105 alone is not enough: every pod method must be there."""
    fake = _bind(gateway_ctx, monkeypatch, FakeHosts105(), LEVELS["hosts.pod"])
    assert hosts_seam.remote_pods_supported() is True
    monkeypatch.setattr(fake, "pod_close", None, raising=False)
    assert hosts_seam.remote_pods_supported() is False


# ── what an up sent: mode, pack, size, seconds, and why a pack went whole ──


def _up_answers(seam: FakeHosts105, monkeypatch: pytest.MonkeyPatch, **answer: Any) -> None:
    orig = seam.pod

    async def pod(job_id: str, verb: str, name: str, **kw: Any) -> dict[str, Any]:
        if verb == "up":
            seam._record("pod", job_id, verb, name, **kw)
            return {"job_id": job_id, "name": name, "commit": kw.get("commit"), "phase": "fetching", **answer}
        return await orig(job_id, verb, name, **kw)

    monkeypatch.setattr(seam, "pod", pod)


@pytest.mark.asyncio
async def test_an_up_passes_the_send_facts_on(seam105: FakeHosts105, worktree: dict, monkeypatch) -> None:
    note = ("12 file versions are not in this checkout (a.py, b.py, c.py); run git fetch origin "
            "to fill them. The bundle went whole: 4.2 MB.")
    _up_answers(seam105, monkeypatch, mode="bundle", pack="whole", sent_bytes=4_200_000, pack_note=note,
                cut_against=[], timings={"check": 0.4, "build": 2.23, "start": 1.0, "send": 3.1})
    resp = await agent_pod_api.pod_up_response({"worktree": "feat-a", "host": JOB})
    body = json.loads(resp.body)
    assert body["mode"] == "bundle" and body["pack"] == "whole" and body["sent_bytes"] == 4_200_000
    assert body["timings"] == {"check": 0.4, "build": 2.2, "start": 1.0, "send": 3.1} and body["seconds"] == 6.7
    assert body["pack_note"] == note
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert f"shipped HEAD {HEAD[:12]} (bundle, whole pack, 4200000 bytes, 6.7 s). Phase: fetching." in text
    assert f"The commits went as a whole pack: {note}" in text


@pytest.mark.asyncio
@pytest.mark.parametrize("mode,said", [
    ("present", "the host already has HEAD {c}, so nothing was sent, 0.5 s"),
    ("github", "public main has HEAD {c}, so nothing was sent; the host fetches it, 0.5 s"),
])
async def test_an_up_that_sent_nothing_says_so(seam105: FakeHosts105, worktree: dict, monkeypatch, mode: str, said: str) -> None:
    _up_answers(seam105, monkeypatch, mode=mode, pack="", sent_bytes=0, pack_note="", timings={"check": 0.2, "start": 0.3})
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert said.format(c=HEAD[:12]) in text
    assert "shipped HEAD" not in text and "0 bytes" not in text and "whole pack" not in text


@pytest.mark.asyncio
async def test_an_older_answer_with_no_send_facts_reads_as_before(seam105: FakeHosts105, worktree: dict) -> None:
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert f"shipped HEAD {HEAD[:12]} (bundle, 2048 bytes). Phase: fetching." in text


@pytest.mark.asyncio
async def test_the_steps_core_times_are_read_whatever_they_are(seam105: FakeHosts105, worktree: dict, monkeypatch) -> None:
    """The merged contract times build, start and send (no check); any short step name is read."""
    _up_answers(seam105, monkeypatch, mode="bundle", pack="thin", sent_bytes=769, pack_note="",
                timings={"build": 1.8, "start": 4.04, "send": 1.0, "verify": 0.2, "Bad Key": 9, "x": "1"})
    body = json.loads((await agent_pod_api.pod_up_response({"worktree": "feat-a", "host": JOB})).body)
    assert body["timings"] == {"build": 1.8, "start": 4.0, "send": 1.0, "verify": 0.2}
    assert list(body["timings"]) == ["build", "start", "send", "verify"] and body["seconds"] == 7.0


# ── the note's command keeps its object ids ──

_IDS = ["4c68e1a0163019ef80b702142bc377e6807a0ef8", "838e9878534529a0c1d2fda6f611a55e97cec3a2",
        "6c4a912124549deb8adcd6a104481349dab79136"]
_SECRETISH = "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3"


def _masking_policy(monkeypatch: pytest.MonkeyPatch) -> None:
    """An outbound pass that, like some policies, reads every 40-character hex word as a secret."""
    import re as _re

    masking = lambda text: _re.sub(r"[0-9a-f]{40}", "<secret>", text)  # noqa: E731
    monkeypatch.setattr("backend._host.scrub", masking)
    monkeypatch.setattr("backend.agent_tools.redact", masking)


def _whole_note(head_extra: str = "") -> str:
    return (
        f"sent whole (900 bytes): this partial clone lacks 3 earlier file version(s) a thin bundle "
        f"deltas against (such as a.py{head_extra}). Fetching them once, about 2.4 MiB before compression, "
        f"makes the next one thin; pass fetch_bases=True to up to let it fetch them, or run: "
        f"for b in {_IDS[0]} {_IDS[1]}; do git -C /w/x diff-tree -r \"$b\" {_IDS[2]}; done | git -C /w/x fetch --stdin origin"
    )


def test_the_notes_command_keeps_its_ids_and_the_rest_is_still_masked(monkeypatch) -> None:
    from backend import remote_pods

    _masking_policy(monkeypatch)
    out = remote_pods.scrub_note(_whole_note(f", key {_SECRETISH}"))
    assert all(i in out for i in _IDS)
    assert _SECRETISH not in out and "key <secret>" in out
    # The other form core gives.
    refused = f"the checkout lacks 2 object(s). Fetch them once: git -C /w/x fetch --no-tags origin {_IDS[0]} {_IDS[1]}."
    assert remote_pods.scrub_note(refused).endswith(f"origin {_IDS[0]} {_IDS[1]}.")
    # No command: nothing is held out.
    assert remote_pods.scrub_note(f"whole because {_IDS[0]}") == "whole because <secret>"
    # A longer hex word in the command is not an id, and a note that spells a placeholder holds nothing.
    assert "<secret>" in remote_pods.scrub_note(f"or run: git fetch {_IDS[0]}ab")
    assert remote_pods.scrub_note(f"__oid0__ or run: git fetch {_IDS[0]}") == "__oid0__ or run: git fetch <secret>"


@pytest.mark.asyncio
async def test_the_page_and_the_tool_show_the_notes_runnable_command(seam105: FakeHosts105, worktree: dict, monkeypatch) -> None:
    _masking_policy(monkeypatch)
    note = _whole_note(f", key {_SECRETISH}")
    _up_answers(seam105, monkeypatch, mode="bundle", pack="whole", sent_bytes=900, pack_note=note,
                timings={"build": 1.0}, label=_SECRETISH)
    body = json.loads((await agent_pod_api.pod_up_response({"worktree": "feat-a", "host": JOB})).body)
    assert all(i in body["pack_note"] for i in _IDS) and _SECRETISH not in body["pack_note"]
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert all(i in text for i in _IDS)
    assert _SECRETISH not in text


@pytest.mark.asyncio
async def test_the_status_carries_the_last_send_whoever_started_it(seam105: FakeHosts105, worktree: dict, monkeypatch) -> None:
    from backend import remote_pods

    _up_answers(seam105, monkeypatch, mode="present", pack="", sent_bytes=0, pack_note="", timings={"check": 0.3, "start": 3.8})
    assert (await remote_pods.verb(JOB, "feat-a", "status"))["send"] is None
    await _tool("pod_up", {"worktree": "feat-a", "host": JOB})  # an agent's start
    send = (await remote_pods.verb(JOB, "feat-a", "status"))["send"]
    assert send["mode"] == "present" and send["sent_bytes"] == 0 and send["seconds"] == 4.1
    assert set(send) == set(remote_pods.SEND_KEYS)
    await remote_pods.verb(JOB, "feat-a", "down")
    assert (await remote_pods.verb(JOB, "feat-a", "status"))["send"] is None


def test_the_ids_survive_in_a_note_built_by_cores_own_builder(monkeypatch) -> None:
    """The note as core's ``host_pod_bundle`` writes it (``_whole_note`` with its
    ``fill_command``, and the ``partial_clone_missing`` refusal), not a literal: its
    wording changes, the command markers must still be found."""
    from backend import remote_pods

    hpb = pytest.importorskip("kiro_crew.cloud.host_pod_bundle")
    if not hasattr(hpb, "fill_command"):
        pytest.skip("this Kiro Crew writes no fill command into its note")
    _masking_policy(monkeypatch)
    command = hpb.fill_command("/w/x", _IDS[:2], _IDS[2], "origin")
    note = hpb._whole_note([hpb.MissingBase(_SECRETISH, "a.py", 1000)], command, 900)
    out = remote_pods.scrub_note(note)
    assert command in out
    assert all(i in out for i in _IDS)
    refused = hpb._missing_refusal("/w/x", _IDS[0], [_IDS[1], _IDS[2]], ["origin"]).args[-1] if hasattr(hpb, "_missing_refusal") else ""
    if refused:
        # Core's command lists the objects itself and names only the base, or names them all.
        scrubbed = remote_pods.scrub_note(refused)
        assert all(i in scrubbed for i in _IDS[1:] if i in refused) and "fetch" in scrubbed


@pytest.mark.asyncio
@pytest.mark.parametrize("outcome, said", [
    ("already_running", "is already up: it already runs HEAD {c}, so nothing was sent and it was not restarted"),
    ("rebuilding", "It ran aaaaaaaaaaaa and is rebuilt on this one."),
])
async def test_an_up_on_a_running_pod_says_what_it_did(seam105: FakeHosts105, worktree: dict, monkeypatch, outcome: str, said: str) -> None:
    _up_answers(seam105, monkeypatch, mode="present" if outcome == "already_running" else "bundle", pack="", sent_bytes=0,
                pack_note="", timings={}, outcome=outcome, previous_commit="a" * 40)
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert said.format(c=HEAD[:12]) in text
    if outcome == "already_running":
        assert len(text.splitlines()) <= 3 and "several minutes" not in text


# ── the whole-pack note through Kiro Crew's own builder and masks ──


def _core_note_parts() -> tuple[Any, Any, Any, Any]:
    """Kiro Crew's real note builder, its app mask, and its tool-answer pass, or a skip."""
    try:
        from kiro_crew.apps.hosts_sdk import _redacted
        from kiro_crew.cloud.host_pod_bundle import _whole_note, fill_command
        from kiro_crew.mcp_tools.app_tools import _text_answer
    except ImportError as exc:
        pytest.skip(f"this Kiro Crew builds no whole-pack note ({exc.name})")
    return _whole_note, fill_command, _redacted, _text_answer


def _core_up(fill: bool) -> dict[str, Any]:
    """The ``up`` view Kiro Crew's ``host_pods_sdk.up`` builds for a whole pack: the note made
    by core's own builder, through core's own app mask, and (when asked) the ``fill`` data."""
    from types import SimpleNamespace

    whole_note, fill_command, redacted, _ = _core_note_parts()
    boundary, head = _IDS[:2], _IDS[2]
    command = fill_command("/w/x", boundary, head, "origin")
    note = whole_note([SimpleNamespace(path="a.py", current_size=2_500_000, size_read=True, checked=True)], command, 900)
    view: dict[str, Any] = {"mode": "bundle", "pack": "whole", "sent_bytes": 900, "timings": {"build": 1.0},
                            "pack_note": redacted(note)}
    if fill:
        view["fill"] = {"checkout": "/w/x", "head": head, "boundary": boundary, "remote": "origin"}
    view["_command"] = command
    return view


@pytest.mark.asyncio
async def test_the_whole_pack_command_runs_from_the_page_and_the_tool_through_cores_masks(
    seam105: FakeHosts105, worktree: dict, monkeypatch
) -> None:
    """Kiro Crew's ``hosts_sdk._redacted`` (its ``launch_failure_log.masked_for_app``) masks
    every 40-character id of the note's command as ``<secret>``; ``fill`` puts them back."""
    view = _core_up(fill=True)
    command = view.pop("_command")
    assert "<secret>" in view["pack_note"] and not any(i in view["pack_note"] for i in _IDS)
    _up_answers(seam105, monkeypatch, **view)
    body = json.loads((await agent_pod_api.pod_up_response({"worktree": "feat-a", "host": JOB})).body)
    assert body["pack_note"].endswith(command) and "<secret>" not in body["pack_note"]
    _, _, _, text_answer = _core_note_parts()
    raw = await agent_tools.handle_agent_tool(_ToolReq({"tool": "pod_up", "arguments": {"worktree": "feat-a", "host": JOB}}))
    shown = text_answer("pod_up", json.loads(raw.body))
    assert command in shown and "<secret>" not in shown


@pytest.mark.asyncio
async def test_without_the_ids_no_broken_command_is_printed(seam105: FakeHosts105, worktree: dict, monkeypatch) -> None:
    view = _core_up(fill=False)
    view.pop("_command")
    _up_answers(seam105, monkeypatch, **view)
    body = json.loads((await agent_pod_api.pod_up_response({"worktree": "feat-a", "host": JOB})).body)
    assert "<secret>" not in body["pack_note"] and "diff-tree" not in body["pack_note"]
    assert body["pack_note"].startswith("sent whole (900 bytes): this partial clone lacks 1 earlier file version(s)")
    assert body["pack_note"].endswith("pass fetch_bases=True to up to let it fetch them.")
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert "<secret>" not in text and "diff-tree" not in text


def test_ids_are_put_back_only_when_their_count_fits() -> None:
    from backend import remote_pods

    fill = remote_pods.fill_view({"head": _IDS[2], "boundary": _IDS[:2], "checkout": "/w", "remote": "o"})
    note = "x, or run this: for b in <secret> <secret>; do d \"$b\" <secret>; done"
    assert remote_pods.restore_note(note, fill) == f"x, or run this: for b in {_IDS[0]} {_IDS[1]}; do d \"$b\" {_IDS[2]}; done"
    too_many = "x, or run this: for b in <secret> <secret> <secret>; do d \"$b\" <secret>; done"
    assert remote_pods.restore_note(too_many, fill) == "x."
    assert remote_pods.fill_view({"head": "HEAD", "boundary": []}) is None
    assert remote_pods.restore_note("no command <secret>", fill) == "no command <secret>"


@pytest.mark.asyncio
async def test_an_up_that_found_it_running_passes_its_state_on(seam105: FakeHosts105, worktree: dict, monkeypatch) -> None:
    _up_answers(seam105, monkeypatch, mode="present", pack="", sent_bytes=0, pack_note="", timings={},
                outcome="already_running", status="up", port=18801, health=200)
    body = json.loads((await agent_pod_api.pod_up_response({"worktree": "feat-a", "host": JOB})).body)
    assert (body["status"], body["port"], body["health"]) == ("up", 18801, 200)
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert "status=up port=18801 health=200" in text
    _up_answers(seam105, monkeypatch, mode="bundle", pack="thin", sent_bytes=9, pack_note="", timings={}, status="up")
    body = json.loads((await agent_pod_api.pod_up_response({"worktree": "feat-a", "host": JOB})).body)
    assert (body["status"], body["port"], body["health"]) == (None, None, None)
