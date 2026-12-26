"""Pod sign-in on a Kiro Crew that says whether each mode works, and new hosts' sign-in.

A stand-in for Kiro Crew's ``GET``/``POST /api/pods/sign-in`` answers with the contract
of core's pod sign-in branch (round 4): ``usable`` per mode and the facts behind it, the
``host_login`` mode that only the owner turns on the first time (an app token gets
``403 host_login_needs_owner`` before that), ``409 host_not_signed_in`` and ``409 locked``.
What is pinned:

* each state of ``usable`` reads as "works" or as the one thing to do;
* the saved old ``host`` mode reads as not set up, and is never a choice;
* the tool saves ``host_login`` or ``api_key`` only, never sends ``host_login_allowed``
  (the owner's consent is the browser's alone), and relays core's refusals with the
  owner's next step;
* a gateway without these keys reads as before;
* a pod that booted signed out says why, in ``pod_status`` and on its fleet row;
* a new host's sign-in: the code's 150 seconds, a code nobody approved, ``signed_in``,
  ``pod_key_sent`` and ``has_saved_pod_key``.
"""

from __future__ import annotations

import json
from typing import Any

import pytest
import pytest_asyncio
from aiohttp import web
from aiohttp.test_utils import TestServer
from test_dev_fleet_app_context import _fleet_with

from backend import _host, agent_pod_api, agent_tools, hosts_seam, owner_actions, pod_cli, pod_sign_in

_TOKEN = "app-token-test-placeholder"


class _NewCore:
    """Kiro Crew's pod sign-in routes as core's round 4 answers them, to an app token."""

    def __init__(self) -> None:
        self.mode = "host"
        self.has_key = False
        self.allowed = False
        self.signed_in = True
        self.preview = False
        self.grant = True
        self.locked = False
        self.requests: list[dict[str, Any]] = []

    def state(self) -> dict[str, Any]:
        owner_lend = self.allowed and not self.locked
        return {
            "mode": self.mode, "has_key": self.has_key, "host_login_allowed": self.allowed,
            "host_signed_in": self.signed_in, "lend_preview": self.preview, "lend_grant": self.grant,
            "host_login_locked": self.locked,
            "lend_usable": (self.preview or owner_lend) and self.grant and self.signed_in,
            "usable": {
                "host": self.preview and self.grant and self.signed_in,
                "api_key": self.has_key,
                "host_login": owner_lend and self.grant and self.signed_in,
            },
        }

    async def handle(self, request: web.Request) -> web.Response:
        body = await request.json() if request.can_read_body else None
        self.requests.append({"method": request.method, "body": body})
        if request.method == "GET":
            return web.json_response(self.state())
        mode = body.get("mode")
        if "host_login_allowed" in body:
            return web.json_response({"error": "owner only", "code": "host_login_needs_owner"}, status=403)
        if mode == "host_login":
            if self.locked:
                return web.json_response({"error": "locked by this build", "code": "locked"}, status=409)
            if not self.signed_in:
                return web.json_response({"error": "no sign-in", "code": "host_not_signed_in"}, status=409)
            if not self.allowed:
                return web.json_response({"error": "owner first", "code": "host_login_needs_owner"}, status=403)
        if mode == "api_key" and not self.has_key:
            return web.json_response({"error": "no key", "code": "no_key"}, status=409)
        self.mode = mode
        return web.json_response({"ok": True, **self.state()})


@pytest_asyncio.fixture
async def core(monkeypatch: pytest.MonkeyPatch):
    stand_in = _NewCore()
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


async def _tool(arguments: dict[str, Any]) -> str:
    return (await agent_tools.pod_sign_in_tool(arguments))["text"]


def _posts(core: _NewCore) -> list[dict[str, Any]]:
    return [r["body"] for r in core.requests if r["method"] == "POST"]


# ── each state of `usable` ──


@pytest.mark.parametrize(
    "change,code,phrase",
    [
        ({"signed_in": False}, "host_not_signed_in", "kirocrew kas login"),
        ({"allowed": False}, "not_allowed", "only the owner turns it on the first time"),
        ({"locked": True, "allowed": True}, "locked", "locked by this build"),
        ({"grant": False, "allowed": True}, "no_lend_grant", "approves it on Dev Fleet's page in the Apps list"),
    ],
)
def test_each_reason_this_computers_sign_in_would_not_work(change: dict, code: str, phrase: str) -> None:
    stand_in = _NewCore()
    for k, v in change.items():
        setattr(stand_in, k, v)
    got = pod_sign_in.mode_status(stand_in.state(), "host_login")
    assert got["usable"] is False and got["code"] == code and phrase in got["reason"]


def test_this_computers_sign_in_works_once_allowed() -> None:
    stand_in = _NewCore()
    stand_in.allowed = True
    assert pod_sign_in.mode_status(stand_in.state(), "host_login") == {"usable": True, "code": "", "reason": ""}


def test_the_key_works_exactly_when_one_is_saved() -> None:
    stand_in = _NewCore()
    assert pod_sign_in.mode_status(stand_in.state(), "api_key")["code"] == "no_key"
    stand_in.has_key = True
    assert pod_sign_in.mode_status(stand_in.state(), "api_key")["usable"] is True


def test_the_old_host_mode_points_at_the_two_choices() -> None:
    got = pod_sign_in.mode_status(_NewCore().state(), "host")
    assert got["usable"] is False and got["code"] == "preview_only" and "host_login or api_key" in got["reason"]


def test_a_gateway_without_the_keys_reads_as_before() -> None:
    old = {"mode": "host", "has_key": False}
    assert pod_sign_in.facts_known(old) is False
    assert pod_sign_in.mode_status(old, "host") == {"usable": None, "code": "", "reason": pod_sign_in.HOST_MODE_NEEDS}
    assert pod_sign_in.mode_status(old, "host_login")["code"] == "needs_newer"
    assert pod_sign_in.mode_status({**old, "has_key": True}, "api_key")["usable"] is True


# ── the tool ──


@pytest.mark.asyncio
async def test_the_read_is_one_short_answer(core: _NewCore) -> None:
    core.signed_in = False
    text = await _tool({})
    lines = text.splitlines()
    assert lines[0].startswith("Pod sign-in is not set up (the old host mode")
    assert "Feature Preview" in lines[0] and "is not now" in lines[0]
    assert lines[1].startswith("  host_login: would leave a pod signed out: this computer is not signed in")
    assert lines[2].startswith("  api_key: would leave a pod signed out: No Kiro API key is saved")
    assert len(lines) == 4
    assert _posts(core) == []


@pytest.mark.asyncio
@pytest.mark.parametrize("has_seam", [False, True], ids=["no seam", "seam"])
async def test_before_the_owner_turns_it_on_the_app_is_refused_with_the_owners_step(
    core: _NewCore, has_seam: bool, gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    level = _host.OPTIONAL_SEAM_LEVELS["owner_actions"]

    class _Seam:
        def ask(self, kind: str, args: dict[str, Any]) -> dict[str, Any]:
            return {"owner_action": {"kind": kind, "args": args, "wait": True}}

    monkeypatch.setattr(gateway_ctx, "owner_actions", _Seam() if has_seam else None, raising=False)
    monkeypatch.setattr(gateway_ctx, "sdk_level", level if has_seam else level - 1, raising=False)
    answer = await agent_tools.pod_sign_in_tool({"mode": "host_login"})
    # Turning it on is the owner's: core asks in the chat, or on a Kiro Crew without that, the page.
    if has_seam:
        assert answer["owner_action"] == {"kind": "pod_sign_in.set_mode", "args": {"mode": "host_login"}, "wait": True}
    else:
        assert answer == {"text": owner_actions.no_seam_text("pod_sign_in.set_mode")}
        assert "Dev Fleet page (Pod sign-in)" in answer["text"]
    assert _posts(core) == [{"mode": "host_login"}]


@pytest.mark.asyncio
async def test_after_the_owner_turned_it_on_the_app_switches_both_ways(core: _NewCore) -> None:
    core.allowed, core.has_key = True, True
    text = await _tool({"mode": "host_login"})
    assert text.startswith("Pod sign-in is now this computer's Kiro Crew sign-in (host_login).")
    assert "  host_login: works  (in effect)" in text and "  api_key: works" in text
    text = await _tool({"mode": "api_key"})
    assert text.startswith("Pod sign-in is now a Kiro API key (api_key).")
    assert _posts(core) == [{"mode": "host_login"}, {"mode": "api_key"}]


@pytest.mark.asyncio
async def test_the_app_never_sends_the_owners_consent(core: _NewCore) -> None:
    """``host_login_allowed`` is the owner's browser's alone: no tool call carries it."""
    for args in ({"mode": "host_login"}, {"mode": "api_key"}, {"mode": "host_login", "host_login_allowed": True}, {}):
        await _tool(args)
    assert all("host_login_allowed" not in body for body in _posts(core))
    assert all("key" not in body for body in _posts(core))


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "change,code,phrase",
    [
        ({"signed_in": False}, "host_not_signed_in", "kirocrew kas login"),
        ({"locked": True}, "locked", "locked by this build"),
        ({"grant": False, "allowed": True}, "no_lend_grant", "Apps list"),
    ],
)
async def test_a_choice_that_would_not_work_names_the_next_step(core: _NewCore, change: dict, code: str, phrase: str) -> None:
    for k, v in change.items():
        setattr(core, k, v)
    text = await _tool({"mode": "host_login"})
    assert text.startswith(f"Error: pod sign-in failed [{code}]: ") and phrase in text
    # A missing grant is caught before the call: core would save a mode no pod can use.
    assert (_posts(core) == []) is (code in ("locked", "no_lend_grant"))


@pytest.mark.asyncio
async def test_no_key_names_the_owners_step(core: _NewCore) -> None:
    text = await _tool({"mode": "api_key"})
    assert text.startswith("Error: pod sign-in failed [no_key]: No Kiro API key is saved for pods")


@pytest.mark.asyncio
async def test_a_gateway_without_host_login_refuses_it_before_any_write(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _read() -> dict[str, Any]:
        return pod_sign_in._state({"mode": "host", "has_key": False})

    monkeypatch.setattr(pod_sign_in, "read", _read)
    monkeypatch.setattr(pod_sign_in, "_call", lambda *_a, **_k: pytest.fail("no write"))
    text = await _tool({"mode": "host_login"})
    assert text == f"Error: pod sign-in failed [needs_newer]: {pod_sign_in.HOST_LOGIN_NEEDS_NEWER}"


def test_the_old_answer_still_reads_the_old_way() -> None:
    state = pod_sign_in._state({"mode": "host", "has_key": False})
    text = agent_tools._sign_in_text(state, False)
    assert text.startswith("Pod sign-in is host (no key is saved).")
    assert pod_sign_in.HOST_MODE_NEEDS in text and pod_sign_in.HOST_LOGIN_NEEDS_NEWER in text


def test_the_tool_declares_the_two_choices() -> None:
    from pathlib import Path

    manifest = json.loads((Path(__file__).resolve().parents[1] / "app.json").read_text("utf-8"))
    decl = {t["name"]: t for t in manifest["agentTools"]["tools"]}
    assert decl["pod_sign_in"]["inputSchema"]["properties"]["mode"]["enum"] == ["host_login", "api_key"]
    assert decl["pod_up"]["inputSchema"]["properties"]["sign_in"]["enum"] == ["host_login", "api_key", "host", "none"]


# ── a pod that booted signed out ──


@pytest.mark.parametrize("code", sorted(pod_sign_in.SIGN_IN_PROBLEMS))
def test_every_problem_is_one_sentence(code: str) -> None:
    text = pod_sign_in.problem_text(code)
    assert text.startswith("It started signed out: ") and text.endswith(".")
    assert pod_sign_in.problem_text("something new") == "" and pod_sign_in.problem_text(None) == ""


@pytest.mark.asyncio
async def test_pod_up_takes_host_login_as_the_cli_flag(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[dict[str, Any]] = []

    async def _run(op: Any) -> dict:
        calls.append(dict(op.keywords))
        return {"ok": True, "port": 1}

    monkeypatch.setattr(agent_pod_api, "_run_op", _run)
    resp = await agent_pod_api.pod_up_response({"worktree": "w", "sign_in": "host_login"})
    assert resp.status == 200 and calls == [{"sign_in": "host-login"}]


@pytest.mark.asyncio
async def test_pod_status_says_why_a_pod_is_signed_out(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _status(_name: Any, _host: Any = None) -> web.Response:
        return web.json_response({
            "ok": True, "name": "w", "status": "up", "port": 7800, "health": 200,
            "sign_in": "host_login", "sign_in_problem": "host_not_signed_in",
        })

    monkeypatch.setattr(agent_pod_api, "pod_status_response", _status)
    text = (await agent_tools.pod_status({"worktree": "w"}))["text"]
    assert "sign_in=host_login" in text
    assert text.splitlines()[1] == pod_sign_in.SIGN_IN_PROBLEMS["host_not_signed_in"]


@pytest.mark.asyncio
async def test_the_fleet_row_carries_the_problem_code() -> None:
    async def _listed(**_kw: Any) -> pod_cli.PodListing:
        return pod_cli.PodListing({
            "feat": {"name": "feat", "port": 7800, "health": 200, "sign_in_problem": "not_allowed"},
            "odd": {"name": "odd", "port": 7801, "health": 200, "sign_in_problem": "<b>made up</b>"},
        }, ())

    fleet = await _fleet_with(
        [{"path": "/repo", "branch": "main", "is_main": True},
         {"path": "/repo/.worktrees/feat", "branch": "feat", "is_main": False},
         {"path": "/repo/.worktrees/odd", "branch": "odd", "is_main": False},
         {"path": "/repo/.worktrees/idle", "branch": "idle", "is_main": False}],
        _POD_AVAILABLE=True, _POD_ERROR="", _load_cfg=lambda: None, listing=_listed,
    )
    rows = {w["name"]: w for w in fleet["worktrees"]}
    assert rows["feat"]["pod_sign_in_problem"] == "not_allowed"
    assert rows["odd"]["pod_sign_in_problem"] is None
    assert rows["idle"]["pod_sign_in_problem"] is None and rows["main"]["pod_sign_in_problem"] is None


# ── a new host's sign-in ──


def _raw(**over: Any) -> dict[str, Any]:
    return {"job_id": "0f0f0f0f0f0f", "provider_id": "aws_ec2", "status": "done", "live": True,
            "steps": [{"key": "signin", "state": "skipped"}], "sign_in": "device_code", **over}


def test_a_waiting_code_has_its_deadline() -> None:
    view = hosts_seam.host_view(_raw(status="awaiting_signin", awaiting_owner_signin=True,
                                     signin_waiting_since=1000.0, signed_in=False))
    assert view is not None
    assert view["awaiting_owner_signin"] is True and view["signin_waiting_since"] == 1000.0
    assert view["signin_expires_at"] == 1000.0 + hosts_seam.SIGNIN_WAIT_SECS == 1150.0
    assert view["signin_lapsed"] is False


def test_a_code_nobody_approved_reads_lapsed() -> None:
    view = hosts_seam.host_view(_raw(signed_in=False, signin_skipped=False))
    assert view is not None and view["signin_lapsed"] is True and view["signin_expires_at"] == 0
    skipped = hosts_seam.host_view(_raw(signed_in=False, signin_skipped=True, sign_in="skip"))
    assert skipped is not None and skipped["signin_lapsed"] is False


def test_signed_in_and_the_pod_key_are_read_when_core_says_them() -> None:
    view = hosts_seam.host_view(_raw(signed_in=True, pod_key_sent=True, sign_in="api_key"))
    assert view is not None and view["signed_in"] is True and view["pod_key_sent"] is True
    older = hosts_seam.host_view(_raw(sign_in="api_key"))
    assert older is not None and older["signed_in"] is None and older["pod_key_sent"] is None
    assert older["signin_lapsed"] is False


def test_the_host_lines_say_each_state() -> None:
    waiting = hosts_seam.host_view(_raw(status="awaiting_signin", awaiting_owner_signin=True,
                                        signin_waiting_since=0.0, live=False))
    assert "waiting for the owner's sign-in (pod_host_ls action=sign_in_code shows the code" in agent_tools._host_line(waiting)
    lapsed = hosts_seam.host_view(_raw(signed_in=False))
    assert "nobody approved the code in time; pod_host_ls action=sign_in_code asks for a new one" in agent_tools._host_line(lapsed)
    keyed = hosts_seam.host_view(_raw(signed_in=True, pod_key_sent=True, sign_in="api_key",
                                      steps=[{"key": "signin", "state": "done"}]))
    line = agent_tools._host_line(keyed)
    assert "online, signed in to Kiro" in line and "pods sign in with the pod key it was sent" in line


def test_the_device_code_answer_names_the_150_seconds() -> None:
    assert "150 seconds" in hosts_seam.DEVICE_CODE_TEXT
    assert "Show a new code" in hosts_seam.DEVICE_CODE_TEXT
    assert "An agent cannot finish it." in hosts_seam.DEVICE_CODE_TEXT


@pytest.mark.parametrize("value,want", [(True, True), (False, False), (None, None), ("yes", None)])
def test_the_saved_pod_key_is_read_only_when_core_says_it(value: Any, want: Any) -> None:
    raw: dict[str, Any] = {"max_live_per_app": 2, "has_saved_key": True}
    if value is not None:
        raw["has_saved_pod_key"] = value
    assert hosts_seam._limits(raw)["has_saved_pod_key"] is want
