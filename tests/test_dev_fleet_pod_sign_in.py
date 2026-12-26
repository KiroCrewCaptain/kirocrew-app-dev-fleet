"""Pod sign-in: the ``pod_sign_in`` tool, and ``pod_up``'s ``sign_in``.

Kiro Crew's ``GET``/``POST /api/pods/sign-in`` routes are core's (its pod sign-in branch),
not in the pinned Kiro Crew, so a stand-in server answers them here with the contract
that branch states: ``{"mode", "has_key"}``, ``{"ok", "mode", "has_key"}``, and the
refusals ``no_key`` (409), ``key_needs_owner`` and ``app_not_granted`` (403). What is
pinned:

* the tool reads the mode, and sets the mode only: no request it makes carries a key;
* a refusal that needs the key tells the agent the owner's step;
* a gateway without the routes, or without a token to give, reads as "needs a newer
  Kiro Crew", and no answer carries the app token;
* ``pod_up``'s ``sign_in`` becomes ``--sign-in`` and an older CLI's refusal of it is
  one sentence.
"""

from __future__ import annotations

import json
from typing import Any

import pytest
import pytest_asyncio
from aiohttp import web
from aiohttp.test_utils import TestServer

from backend import _host, agent_pod_api, agent_tools, worktree_ops_pods

#: A placeholder app token; never a real credential.
_TOKEN = "app-token-test-placeholder"


class _Core:
    """A stand-in for Kiro Crew's pod sign-in routes, recording each request."""

    def __init__(self) -> None:
        self.mode = "host"
        self.has_key = False
        self.requests: list[dict[str, Any]] = []
        self.answer: tuple[int, dict[str, Any]] | None = None

    async def handle(self, request: web.Request) -> web.Response:
        body = await request.json() if request.can_read_body else None
        self.requests.append({"method": request.method, "query": dict(request.query), "body": body})
        if self.answer is not None:
            status, payload = self.answer
            return web.json_response(payload, status=status)
        if request.method == "POST":
            if body.get("mode") == "api_key" and not self.has_key:
                return web.json_response({"error": "no key saved", "code": "no_key"}, status=409)
            self.mode = body["mode"]
            return web.json_response({"ok": True, "mode": self.mode, "has_key": self.has_key})
        return web.json_response({"mode": self.mode, "has_key": self.has_key})


@pytest_asyncio.fixture
async def core(monkeypatch: pytest.MonkeyPatch):
    stand_in = _Core()
    app = web.Application()
    app.router.add_get("/api/pods/sign-in", stand_in.handle)
    app.router.add_post("/api/pods/sign-in", stand_in.handle)
    server = TestServer(app)
    await server.start_server()

    async def _token() -> str:
        return _TOKEN

    monkeypatch.setattr(_host, "gateway_origin", lambda: f"http://127.0.0.1:{server.port}")
    monkeypatch.setattr(_host, "app_token", _token)
    try:
        yield stand_in
    finally:
        await server.close()


class _ToolReq:
    def __init__(self, body: Any) -> None:
        self.remote = "127.0.0.1"
        self._data = {"internal_auth": True}
        self._body = body
        self.can_read_body = True
        self.query: dict[str, str] = {}
        self.path = "/api/apps/dev-fleet/agent-tools"
        self.transport = None

    def get(self, key: str, default: Any = None) -> Any:
        return self._data.get(key, default)

    async def json(self) -> Any:
        return self._body


async def _tool(arguments: dict[str, Any]) -> str:
    resp = await agent_tools.handle_agent_tool(
        _ToolReq({"tool": "pod_sign_in", "arguments": arguments})  # type: ignore[arg-type]
    )
    assert resp.status == 200
    return json.loads(resp.body)["text"]


@pytest.mark.asyncio
async def test_no_argument_reads_the_mode(core: _Core) -> None:
    core.mode, core.has_key = "api_key", True
    text = await _tool({})
    assert text.startswith("Pod sign-in is api_key (a key is saved).")
    assert core.requests == [{"method": "GET", "query": {"token": _TOKEN}, "body": None}]


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["api_key"])
async def test_a_mode_is_set_and_no_key_is_ever_sent(core: _Core, mode: str) -> None:
    core.has_key = True
    text = await _tool({"mode": mode})
    assert text.startswith(f"Pod sign-in is now {mode} (a key is saved).")
    assert core.requests[-1]["body"] == {"mode": mode}


@pytest.mark.asyncio
async def test_a_key_in_the_arguments_is_not_forwarded(core: _Core) -> None:
    """The declaration has no key; a key slipped into a direct call is dropped."""
    core.has_key = True
    await _tool({"mode": "api_key", "key": "ksk_test_placeholder"})
    assert core.requests[-1]["body"] == {"mode": "api_key"}
    assert "ksk_test" not in json.dumps(core.requests)


@pytest.mark.asyncio
async def test_api_key_with_no_key_saved_names_the_owners_step(core: _Core) -> None:
    text = await _tool({"mode": "api_key"})
    assert text.startswith("Error: pod sign-in failed [no_key]: No Kiro API key is saved for pods")
    assert "pod_sign_in key=enter asks them to type it into a field no chat sees" in text


@pytest.mark.asyncio
@pytest.mark.parametrize("status,code,phrase", [
    (403, "key_needs_owner", "only the owner can save one"),
    (403, "app_not_granted", "waits for the owner's approval"),
    (409, "locked", "held by the build"),
    (403, "host_login_needs_owner", "Only the owner turns on lending"),
    (409, "host_not_signed_in", "kirocrew kas login"),
])
async def test_each_refusal_reads_as_a_sentence(core: _Core, status: int, code: str, phrase: str) -> None:
    core.answer = (status, {"error": "pods.sign_in is held by the build", "code": code})
    text = await _tool({"mode": "api_key"})
    assert text.startswith(f"Error: pod sign-in failed [{code}]: ")
    assert phrase in text


@pytest.mark.asyncio
async def test_a_gateway_without_the_routes_needs_a_newer_kiro_crew(core: _Core) -> None:
    core.answer = (404, {"error": "Not Found"})
    text = await _tool({})
    assert text == "Error: pod sign-in failed [sign_in_unavailable]: Choosing the pod sign-in needs a newer Kiro Crew."


@pytest.mark.asyncio
async def test_no_token_to_give_needs_a_newer_kiro_crew(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _none() -> str:
        return ""

    monkeypatch.setattr(_host, "gateway_origin", lambda: "http://127.0.0.1:9")
    monkeypatch.setattr(_host, "app_token", _none)
    text = await _tool({})
    assert "[sign_in_unavailable]" in text


@pytest.mark.asyncio
async def test_an_unreachable_gateway_names_no_token(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _token() -> str:
        return _TOKEN

    monkeypatch.setattr(_host, "gateway_origin", lambda: "http://127.0.0.1:9")
    monkeypatch.setattr(_host, "app_token", _token)
    text = await _tool({})
    assert "[sign_in_unreachable]" in text
    assert _TOKEN not in text


@pytest.mark.asyncio
async def test_a_bad_mode_is_refused_before_any_call(core: _Core) -> None:
    text = await _tool({"mode": "none"})
    assert "[invalid_mode]" in text
    assert core.requests == []


@pytest.mark.asyncio
async def test_the_bound_seams_give_the_token_and_the_origin(gateway_ctx: Any) -> None:
    """On a real context both seams answer; with none bound both answer empty."""
    assert isinstance(await _host.app_token(), str)
    assert isinstance(_host.gateway_origin(), str)


def test_the_tool_declares_no_key() -> None:
    from pathlib import Path

    manifest = json.loads((Path(__file__).resolve().parents[1] / "app.json").read_text("utf-8"))
    decl = {t["name"]: t for t in manifest["agentTools"]["tools"]}["pod_sign_in"]
    assert decl["inputSchema"]["properties"]["mode"]["enum"] == ["host_login", "api_key"]
    assert "required" not in decl["inputSchema"]


# ── pod_up sign_in ──


@pytest.mark.asyncio
@pytest.mark.parametrize("value,flag", [
    ("host", "host"), ("api_key", "api-key"), ("host_login", "host-login"), ("none", "none"),
])
async def test_pod_up_passes_sign_in_as_the_cli_flag(monkeypatch: pytest.MonkeyPatch, value: str, flag: str) -> None:
    seen: list[tuple[str, str, list[str]]] = []

    async def _start(name: str, verb: str, extra: list[str]) -> dict:
        seen.append((name, verb, extra))
        return {"ok": True}

    monkeypatch.setattr(worktree_ops_pods, "_pod_start", _start)
    await worktree_ops_pods._pod_up("w", sign_in=flag)
    assert seen == [("w", "up", [f"--sign-in={flag}"])]

    calls: list[dict[str, Any]] = []

    async def _run(op: Any) -> dict:
        calls.append(dict(op.keywords))
        return {"ok": True, "port": 1}

    monkeypatch.setattr(agent_pod_api, "_run_op", _run)
    resp = await agent_pod_api.pod_up_response({"worktree": "w", "sign_in": value})
    assert resp.status == 200
    assert calls == [{"sign_in": flag}]


@pytest.mark.asyncio
async def test_pod_up_without_sign_in_leaves_the_flag_out(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[list[str]] = []

    async def _start(name: str, verb: str, extra: list[str]) -> dict:
        seen.append(extra)
        return {"ok": True}

    monkeypatch.setattr(worktree_ops_pods, "_pod_start", _start)
    await worktree_ops_pods._pod_up("w")
    assert seen == [[]]


@pytest.mark.asyncio
async def test_a_bad_sign_in_is_a_400_before_any_pod_work(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(agent_pod_api, "_run_op", lambda *_a: pytest.fail("no pod work"))
    resp = await agent_pod_api.pod_up_response({"worktree": "w", "sign_in": "api-key"})
    assert resp.status == 400 and json.loads(resp.body)["code"] == "invalid_sign_in"


@pytest.mark.asyncio
async def test_an_older_cli_refusing_the_flag_is_one_sentence(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _run(op: Any) -> dict:
        return {"ok": False, "error": "kirocrew: error: unrecognized arguments: --sign-in=api-key"}

    monkeypatch.setattr(agent_pod_api, "_run_op", _run)
    resp = await agent_pod_api.pod_up_response({"worktree": "w", "sign_in": "api_key"})
    body = json.loads(resp.body)
    assert resp.status == 409 and body["code"] == "sign_in_unsupported"
    assert body["error"] == agent_pod_api.SIGN_IN_UNSUPPORTED


@pytest.mark.asyncio
async def test_the_pod_up_tool_forwards_sign_in(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("backend.agent_pod_api.host_exec_granted", lambda: True)
    bodies: list[dict[str, Any]] = []

    async def _up(body: dict[str, Any]) -> web.Response:
        bodies.append(body)
        return web.json_response({"ok": True, "port": 8, "base_url": "http://127.0.0.1:8"})

    monkeypatch.setattr(agent_pod_api, "pod_up_response", _up)
    resp = await agent_tools.handle_agent_tool(
        _ToolReq({"tool": "pod_up", "arguments": {"worktree": "w", "sign_in": "api_key"}})  # type: ignore[arg-type]
    )
    assert resp.status == 200
    assert bodies == [{"worktree": "w", "sign_in": "api_key"}]
