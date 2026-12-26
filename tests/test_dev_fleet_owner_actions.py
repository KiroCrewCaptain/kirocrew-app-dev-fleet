"""The owner's actions from a chat, on Kiro Crew's owner action seam (``ctx.owner_actions``).

* A tool that needs the owner's yes answers core's envelope (``{"owner_action": {"kind",
  "args", "wait"}}``) and does nothing itself: core asks, and the model reads core's outcome
  in the envelope's place. Without the seam (a gateway below its level) each answers one
  line naming where on the page the owner does it.
* ``ownerActions`` in ``app.json`` is ``owner_actions.manifest_block()``: core's kinds the
  app asks for, and the app's own kinds with their fixed verb, object, risk, route, args
  and facts. Core's validator, kinds table and names are read from the core under test
  where it has them; the contract tests skip elsewhere.
* An own kind's route answers ``check`` with facts and ``perform`` with the action, and
  only for core's own call: a page session, an app token and an agent's tool call are
  refused (``owner_kinds``).
* No argument carries a secret; a credential planted in core's call appears nowhere.
"""

from __future__ import annotations

import importlib
import importlib.util
import json
import logging
from pathlib import Path
from typing import Any

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from backend import (
    _host, agent_tools, checkout_resolution, fleet_tool, gateway_hooks, hosts_seam, owner_actions, owner_kinds,
    source_pods,
)
from test_dev_fleet_attach import ATTACH_ROW, EC2_ROW
from test_dev_fleet_hosts import _host as _host_row, _ToolReq
from test_dev_fleet_remote_pods import FakeHosts105, seam105  # noqa: F401 - fixture

ROOT = Path(__file__).resolve().parents[1]
SECRET = "sk-THIS-NEVER-SHOWS-0123456789"
#: The head of pull request #7, a fork's, as gh reads it.
HEAD7 = "7" * 40
LEVEL = _host.OPTIONAL_SEAM_LEVELS["owner_actions"]


def _core(module: str) -> Any:
    """Core's module *module* where the core under test has it, else ``None``."""
    try:
        return importlib.import_module(module) if importlib.util.find_spec(module) else None
    except ImportError:
        return None


SDK = _core("kiro_crew.apps.owner_actions_sdk")
# Kiro Crew's ``ownerActions`` block module, under its later name or its first one.
MANIFEST = _core("kiro_crew.apps.owner_actions_manifest") or _core("kiro_crew.apps.manifest_owner_actions")
needs_core_seam = pytest.mark.skipif(SDK is None or MANIFEST is None, reason="this Kiro Crew has no owner action seam")


class FakeCall:
    """Core's call to an own kind's route, as the fake seam recognizes it."""

    def __init__(self, body: dict[str, Any]) -> None:
        self._body = {"owner_action": body}
        self.headers: dict[str, str] = {}
        self.method = "POST"

    async def json(self) -> Any:
        return self._body


class FakeSeam:
    """``ctx.owner_actions`` as core's: ``ask`` builds the envelope, ``call_of`` reads only core's call."""

    def __init__(self) -> None:
        self.asked: list[tuple[str, dict[str, Any]]] = []

    def ask(self, kind: str, args: dict[str, Any] | None = None, *, facts: Any = None, wait: bool = True) -> dict[str, Any]:
        if any(k.lower() in owner_actions.SECRET_NAMES for k in args or {}):
            raise ValueError("a secret")
        self.asked.append((kind, dict(args or {})))
        return {"owner_action": {"kind": kind, "args": dict(args or {}), "wait": wait}}

    async def call_of(self, request: Any) -> dict[str, Any] | None:
        if not isinstance(request, FakeCall):
            return None
        return dict((await request.json())["owner_action"])


@pytest.fixture
def seam(gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch) -> FakeSeam:
    fake = FakeSeam()
    monkeypatch.setattr(gateway_ctx, "owner_actions", fake, raising=False)
    monkeypatch.setattr(gateway_ctx, "sdk_level", max(LEVEL, _host.sdk_level(gateway_ctx)), raising=False)
    return fake


@pytest.fixture
def no_seam(gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    """A Kiro Crew without the seam (the pin, and one at level 109): a level below it."""
    monkeypatch.setattr(gateway_ctx, "sdk_level", min(LEVEL - 1, _host.sdk_level(gateway_ctx)), raising=False)


@pytest.fixture
def hosts(seam105: FakeHosts105, monkeypatch: pytest.MonkeyPatch) -> FakeHosts105:  # noqa: F811
    async def providers() -> list[dict[str, Any]]:
        return [EC2_ROW, ATTACH_ROW]

    async def launch(body: dict[str, Any]) -> dict[str, Any]:
        raise hosts_seam.HostCallError("unknown_profile", "not registered")

    monkeypatch.setattr(seam105, "providers", providers)
    monkeypatch.setattr(hosts_seam, "launch", launch)
    seam105.hosts = [
        _host_row("a1b2c3d4e5f6", status="done", removing=True, removal_failures=3, forget_allowed_at=1.0),
        _host_row("0f0f0f0f0f0f", status="done", provider_id="ssh_attach", profile="dev-box", region="", size_key="",
                  expires_at=0, removal="detach",
                  attach={"port": 2222, "remote_user": "dev", "hostname": "h", "host_key_checked": True,
                          "via_proxy": False, "attached_at": 1.0, "preflight": {}}),
        _host_row("5e5e5e5e5e5e", status="awaiting_signin", awaiting_owner_signin=True, signin_waiting_since=1.0),
    ]
    return seam105


class _Backend:
    """This app's own backend, as ``fleet_tool._backend`` reaches it."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, str, Any]] = []
        self.untracked = ["notes.txt", "b.txt"]
        self.tracked = False
        #: A POST that raises this instead of answering.
        self.post_raises: fleet_tool.FleetError | None = None

    async def __call__(self, method: str, path: str, *, query: Any = None, body: Any = None, timeout: float = 0) -> Any:
        self.calls.append((method, path, body))
        if method == "POST" and self.post_raises is not None:
            raise self.post_raises
        if path == "/fleet":
            return 200, {"main_repo": "/src/kc", "gateway_service_active": True,
                         "worktrees": [{"name": "feat-a", "path": "/src/kc/.worktrees/feat-a"}]}
        if path == "/worktree":
            return 200, {"dirty_tracked": self.tracked, "dirty_untracked": len(self.untracked),
                         "dirty_untracked_paths": list(self.untracked), "own_commits": 2}
        if path == "/sync":
            return 200, {"ok": True, "run_id": "r1"}
        return 200, {"ok": True}


async def _checkout() -> str:
    return "/src/kc"


@pytest.fixture
def backend(monkeypatch: pytest.MonkeyPatch) -> _Backend:
    fake = _Backend()
    monkeypatch.setattr(fleet_tool, "_backend", fake)
    monkeypatch.setattr(fleet_tool, "_current", _checkout)
    monkeypatch.setattr("backend._host.is_enabled", lambda: True)
    monkeypatch.setattr(checkout_resolution, "validate", lambda p: ("/src/other", "", "") if p else ("", "checkout_not_found", "no"))
    return fake


@pytest.fixture
def side_effects(monkeypatch: pytest.MonkeyPatch) -> list[Any]:
    """Every write an owner action could make, recorded: none may happen before core's call."""
    done: list[Any] = []

    async def start(source: Any, **kw: Any) -> Any:
        done.append(("start", source, kw))
        raise source_pods.SourceError("chain_busy", "busy")

    async def register(name: str, region: str = "") -> dict[str, Any]:
        done.append(("register", name, region))
        return {"ok": True}

    async def reresolve() -> None:
        return None

    async def read_pr(number: str) -> source_pods.PullRequest:
        return source_pods.PullRequest(int(number), "Fork change", "stranger", "patch-1", HEADS[number], True, "OPEN")

    monkeypatch.setattr(source_pods, "start", start)
    monkeypatch.setattr(source_pods, "read_pr", read_pr)
    monkeypatch.setattr(hosts_seam, "register_profile", register)
    monkeypatch.setattr(checkout_resolution, "choose", lambda p: done.append(("choose", p)) or {"ok": True, "path": p})
    monkeypatch.setattr(checkout_resolution, "set_fetch_bases", lambda p, on: done.append(("fetch", p, on)))
    monkeypatch.setattr(checkout_resolution, "reresolve", reresolve)
    monkeypatch.setattr("backend.agent_pod_api.enabled_refusal", _no_refusal)
    return done


#: Each pull request's head, by number, as the fake gh reads it now.
HEADS: dict[str, str] = {}


@pytest.fixture(autouse=True)
def _heads() -> Any:
    HEADS.clear()
    HEADS["7"] = HEAD7
    yield
    HEADS.clear()


async def _no_refusal() -> None:
    return None


async def _call(name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    resp = await agent_tools.handle_agent_tool(_ToolReq({"tool": name, "arguments": arguments}))  # type: ignore[arg-type]
    assert resp.status == 200, resp.body
    return json.loads(resp.body)


#: Every tool call that needs the owner: the kind it asks for and the envelope's args.
OWNER_CALLS = [
    ("pod_host_add", {"provider": "ssh_attach", "destination": "dev@box", "port": 2222}, "host.attach",
     {"destination": "dev@box", "port": 2222}),
    ("pod_host_ls", {"action": "check", "job_id": "0f0f0f0f0f0f"}, "host.check", {"job_id": "0f0f0f0f0f0f"}),
    ("pod_host_ls", {"action": "sign_in_code", "job_id": "5e5e5e5e5e5e"}, "host.sign_in_code", {"job_id": "5e5e5e5e5e5e"}),
    ("pod_host_rm", {"job_id": "0f0f0f0f0f0f", "clean": True}, "host.detach", {"job_id": "0f0f0f0f0f0f", "clean": True}),
    ("pod_host_rm", {"job_id": "0f0f0f0f0f0f"}, "host.detach", {"job_id": "0f0f0f0f0f0f"}),
    ("pod_host_rm", {"job_id": "a1b2c3d4e5f6", "forget": True}, "host.forget", {"job_id": "a1b2c3d4e5f6"}),
    ("pod_host_add", {"provider": "aws_ec2", "size": "light", "profile": "team"}, "aws_profile.register",
     {"profile": "team"}),
    ("pod_sign_in", {"key": "enter"}, "pod_sign_in.set_key", {}),
    ("pod_sign_in", {"key": "remove"}, "pod_sign_in.remove_key", {}),
    ("pod_source_up", {"source": "pr:7", "ask_owner": True}, "source.owner_only", {"source": "pr:7"}),
    ("pod_fleet", {"action": "remove", "worktree": "feat-a", "force": True}, "worktree.discard", {"worktree": "feat-a"}),
    ("pod_fleet", {"action": "fetch_bases", "on": True}, "fetch_bases.allow", {"checkout": "/src/kc"}),
    ("pod_fleet", {"action": "choose_checkout", "path": "/src/other"}, "checkout.choose", {"path": "/src/other"}),
    ("pod_fleet", {"action": "pull_build"}, "main.pull_build", {"checkout": "/src/kc"}),
    ("pod_fleet", {"action": "restart"}, "gateway.restart", {}),
    ("pod_fleet", {"action": "make_live", "worktree": "feat-a"}, "gateway.cutover", {"path": "/src/kc/.worktrees/feat-a"}),
]


# ── the names and the manifest ──


def _manifest() -> dict[str, Any]:
    return json.loads((ROOT / "app.json").read_text(encoding="utf-8"))


def test_the_manifest_ships_the_block_the_code_declares() -> None:
    block = _manifest()["ownerActions"]
    assert block == owner_actions.manifest_block()
    assert block["kinds"] == [*owner_actions.CORE, *owner_actions.OWN]
    risks = {k["name"]: k["risk"] for k in block["own"]}
    assert risks == {"main.pull_build": "low", "worktree.discard": "high", "source.owner_only": "high",
                     "checkout.choose": "low", "fetch_bases.allow": "low", "aws_profile.register": "low"}
    assert "host.sign_in" not in block["kinds"] and "host.sign_in_code" in block["kinds"]
    assert {"gateway.restart", "gateway.cutover"} <= set(owner_actions.CORE)
    for own in owner_actions.OWN.values():
        assert not own.name.startswith(("host.", "pod_sign_in.", "gateway.", "owner.")), own.name
        assert 1 <= len(own.object) <= 60 and len(own.args) <= 10 and len(own.facts) <= 10
        assert not set(own.args) & owner_actions.SECRET_NAMES
    # Every kind a tool asks for is declared, and every declared kind is asked for.
    assert {kind for _t, _a, kind, _e in OWNER_CALLS} | {"pod_sign_in.set_mode"} == set(block["kinds"])
    # No line for the owner is written here: core writes every one.
    assert not hasattr(owner_actions, "QUESTIONS")


def test_every_own_kind_has_its_exact_route_in_the_gateway() -> None:
    routes = {(m, gateway_hooks._relative(p)) for m, p, _h in gateway_hooks.collect_routes()}
    for own in owner_actions.OWN.values():
        assert ("POST", own.route) in routes, own.name
        # The page's button keeps its own route, never the one core calls.
        assert own.route not in own.page_route


def test_the_seam_is_gated_at_its_level() -> None:
    assert _host.OPTIONAL_SEAM_LEVELS["owner_actions"] == 113


@needs_core_seam
def test_cores_validator_kinds_and_names_accept_the_block() -> None:
    from kiro_crew.apps.manifest import AppManifest

    manifest = AppManifest.from_dict(_manifest())
    assert manifest.validate() == []
    block = MANIFEST.block_of(manifest)
    assert block.errors == ()
    # Every core kind but the list of hosts this app attached for another (it attaches for none).
    assert set(MANIFEST.CORE_KINDS) - set(owner_actions.CORE) <= {"host.attached_for_others"}
    assert set(owner_actions.CORE) <= set(MANIFEST.CORE_KINDS)
    assert MANIFEST.CORE_PREFIXES == ("host.", "pod_sign_in.", "gateway.", "owner.")
    assert {k.verb for k in owner_actions.OWN.values()} <= set(MANIFEST.VERBS)
    assert {k.risk for k in owner_actions.OWN.values()} <= set(MANIFEST.RISKS)
    for name, own in owner_actions.OWN.items():
        decl = block.app_kind(name)
        assert decl is not None and decl.route == own.route and tuple(decl.args) == own.args, name
    # The name core's own table proposed is core's prefix, so it is refused: hence aws_profile.register.
    refused = MANIFEST.parse({"kinds": ["host.profile.register"], "own": [
        {**owner_actions.OWN["aws_profile.register"].declaration(), "name": "host.profile.register"}]})
    assert refused.errors
    rows = {r["kind"]: r for r in MANIFEST.disclosed(manifest)}
    assert list(rows) == list(owner_actions.KINDS)
    assert {r["performer"] for k, r in rows.items() if k in owner_actions.OWN} == {"app"}
    assert rows["worktree.discard"]["words"] == "discard a worktree and its uncommitted work"
    assert SDK.ENVELOPE_KEY == owner_actions.ENVELOPE_KEY and SDK.SECRET_NAMES == owner_actions.SECRET_NAMES


@needs_core_seam
def test_cores_states_codes_and_facts_are_the_ones_named_here() -> None:
    from kiro_crew.owner_actions import app_kinds, request_kinds, requests

    assert set(owner_actions.STATES) == set(requests.STATES) - {requests.APPROVED}
    assert (owner_actions.NO_APPROVAL_SURFACE, owner_actions.NEEDS_DASHBOARD, owner_kinds.FACTS_CHANGED) == (
        requests.NO_APPROVAL_SURFACE, requests.NEEDS_DASHBOARD, requests.FACTS_CHANGED)
    assert (owner_kinds.PHASE_CHECK, owner_kinds.PHASE_PERFORM) == (app_kinds.PHASE_CHECK, app_kinds.PHASE_PERFORM)
    for value in ("a  b\n", "x" * 300, None, 3, "tab\there"):
        assert owner_actions.shown(value) == request_kinds.shown(value)
        assert owner_actions.whole(value) == request_kinds.whole(value)
        assert owner_actions.scalar_fact(value) == app_kinds._scalar_fact(value)
    files = [f"f{i}.py" for i in range(25)] + ["z b.txt"]
    assert owner_actions.list_fact(files) == app_kinds._list_fact(files)


@needs_core_seam
@pytest.mark.parametrize("tool,args,kind,want", [c for c in OWNER_CALLS if c[2] in owner_actions.CORE])
def test_every_core_kinds_args_pass_cores_own_check(tool: str, args: dict[str, Any], kind: str, want: dict[str, Any]) -> None:
    from kiro_crew.owner_actions import request_kinds

    request_kinds.REQUEST_KINDS[kind].clean(dict(want))
    request_kinds.REQUEST_KINDS["pod_sign_in.set_mode"].clean({"mode": "host_login"})


# ── without the seam: one line each, and nothing runs ──


@pytest.mark.asyncio
@pytest.mark.parametrize("tool,args,kind,want", OWNER_CALLS)
async def test_without_the_seam_each_says_where_the_owner_does_it(
    hosts: FakeHosts105, backend: _Backend, side_effects: list[Any], no_seam: None,
    tool: str, args: dict[str, Any], kind: str, want: dict[str, Any],
) -> None:
    body = await _call(tool, args)
    assert body == {"text": owner_actions.no_seam_text(kind)}
    page = (owner_actions.CORE.get(kind) or owner_actions.OWN[kind]).page
    assert f"the Dev Fleet page ({page})" in body["text"] and "level" not in body["text"].lower()
    assert side_effects == [] and not [c for c in backend.calls if c[0] == "POST"]


# ── with the seam: the envelope, and nothing done by the tool ──


@pytest.mark.asyncio
@pytest.mark.parametrize("tool,args,kind,want", OWNER_CALLS)
async def test_each_owner_tool_answers_cores_envelope_and_does_nothing(
    hosts: FakeHosts105, backend: _Backend, side_effects: list[Any], seam: FakeSeam,
    tool: str, args: dict[str, Any], kind: str, want: dict[str, Any],
) -> None:
    body = await _call(tool, args)
    assert set(body) == {"text", "owner_action"}
    assert body["owner_action"] == {"kind": kind, "args": want, "wait": True}
    assert body["text"].endswith(owner_actions.READING)
    assert seam.asked == [(kind, want)]
    # Asking writes nothing: core performs core's kinds, and calls the app's route for its own.
    assert side_effects == [] and not [c for c in backend.calls if c[0] == "POST"]
    assert not [c for c in hosts.calls if c[0] in ("launch", "remove", "detach", "forget")]


@needs_core_seam
@pytest.mark.asyncio
@pytest.mark.parametrize("tool,args,kind,want", OWNER_CALLS)
async def test_the_real_seam_builds_the_same_envelope(
    hosts: FakeHosts105, backend: _Backend, side_effects: list[Any], gateway_ctx: Any,
    tool: str, args: dict[str, Any], kind: str, want: dict[str, Any], monkeypatch: pytest.MonkeyPatch,
) -> None:
    from kiro_crew.apps.app_sdk_level import APP_SDK_LEVEL

    # The level the gateway under test reports (the host fixture pins an older one).
    monkeypatch.setattr(gateway_ctx, "sdk_level", APP_SDK_LEVEL, raising=False)
    assert isinstance(gateway_ctx.owner_actions, SDK.AppOwnerActionsSDK) and APP_SDK_LEVEL >= LEVEL
    body = await _call(tool, args)
    assert {k: v for k, v in body.items() if k != "text"} == SDK.envelope(kind, want)
    from kiro_crew.mcp_tools import app_tools_owner_actions as relay

    assert relay.envelope_of(body) == {"kind": kind, "args": want, "wait": True}


@pytest.mark.asyncio
async def test_lending_the_sign_in_asks_only_when_core_says_it_is_the_owners(
    seam: FakeSeam, monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend import pod_sign_in

    async def refuse(mode: Any) -> Any:
        raise pod_sign_in.SignInError("host_login_needs_owner", "the owner's")

    monkeypatch.setattr(pod_sign_in, "set_mode", refuse)
    body = await _call("pod_sign_in", {"mode": "host_login"})
    assert body["owner_action"] == {"kind": "pod_sign_in.set_mode", "args": {"mode": "host_login"}, "wait": True}
    body = await _call("pod_sign_in", {"mode": "api_key"})
    assert "owner_action" not in body and len(seam.asked) == 1


@pytest.mark.asyncio
async def test_a_lapsed_sign_in_code_is_renewed_from_the_chat(hosts: FakeHosts105, seam: FakeSeam) -> None:
    # A code nobody approved in time: the launch ended, not signed in, not skipped.
    hosts.hosts[2] = _host_row("5e5e5e5e5e5e", status="done", signed_in=False, signin_skipped=False,
                               sign_in="device_code")
    assert hosts_seam.host_view(hosts.hosts[2])["signin_lapsed"] is True
    body = await _call("pod_host_ls", {"action": "sign_in_code", "job_id": "5e5e5e5e5e5e"})
    assert body["owner_action"] == {"kind": "host.sign_in_code", "args": {"job_id": "5e5e5e5e5e5e", "renew": True}, "wait": True}
    assert "signin_starting" in body["text"] and "page" not in body["text"].split(owner_actions.READING)[0]


def test_a_secret_never_goes_in_an_argument(seam: FakeSeam) -> None:
    for name in ("key", "api_key", "Token", "password"):
        with pytest.raises(ValueError):
            owner_actions.envelope("pod_sign_in.set_key", {name: SECRET})
    with pytest.raises(ValueError):
        owner_actions.envelope("worktree.discard", {"worktree": "a", "files": ["x"]})
    assert seam.asked == []


def test_every_asking_tool_leaves_the_owner_time_to_answer() -> None:
    """Core waits the tool's timeout less 15 s: every tool that asks leaves at least 100 s."""
    margin = 15.0
    relay = _core("kiro_crew.mcp_tools.app_tools_owner_actions")
    if relay is not None:
        assert relay.WAIT_MARGIN_SECS == margin
    timeouts = {t["name"]: t["timeoutSeconds"] for t in _manifest()["agentTools"]["tools"]}
    asking = {tool for tool, *_ in OWNER_CALLS}
    assert asking == {"pod_host_ls", "pod_host_add", "pod_host_rm", "pod_sign_in", "pod_source_up", "pod_fleet"}
    assert {t: timeouts[t] - margin for t in sorted(asking)} == {
        "pod_fleet": 165, "pod_host_add": 165, "pod_host_ls": 135, "pod_host_rm": 105, "pod_sign_in": 105,
        "pod_source_up": 105}


# ── the own kinds' routes ──


def _route(kind: str) -> Any:
    own = owner_actions.OWN[kind]
    handler = next(h for m, p, h in gateway_hooks.collect_routes() if m == "POST" and p.endswith(own.route))
    return handler


async def _phase(kind: str, phase: str, args: dict[str, Any], **extra: Any) -> tuple[int, dict[str, Any]]:
    resp = await _route(kind)(FakeCall({"phase": phase, "kind": kind, "args": args, **extra}))
    return resp.status, json.loads(resp.body)


async def _check_then_perform(kind: str, args: dict[str, Any]) -> tuple[dict[str, Any], tuple[int, dict[str, Any]]]:
    """Core's two calls, with the facts kept as core keeps them."""
    status, body = await _phase(kind, "check", args)
    assert status == 200, body
    return body["facts"], await _phase(kind, "perform", args, facts=_kept(kind, body), request_id="3f9a0c1b2d4e",
                                       via="card")


def _kept(kind: str, body: dict[str, Any]) -> dict[str, Any]:
    """The facts as core keeps them: its own ``facts_of`` where the core under test has it."""
    app_kinds = _core("kiro_crew.owner_actions.app_kinds")
    if app_kinds is not None:
        return app_kinds.facts_of(owner_actions.OWN[kind], body)
    return {name: owner_actions.list_fact(v) if isinstance(v, list) else owner_actions.scalar_fact(v)
            for name, v in body["facts"].items()}


@pytest.mark.asyncio
async def test_discard_checks_the_files_and_resolves_them_again_at_perform(backend: _Backend, seam: FakeSeam) -> None:
    facts, (status, body) = await _check_then_perform("worktree.discard", {"worktree": "feat-a"})
    assert facts == {"worktree": "feat-a", "files": ["notes.txt", "b.txt"], "tracked": "unchanged",
                     "commits": "2 not merged into main"}
    assert status == 200 and body["ok"] is True
    assert backend.calls[-1] == ("POST", "/worktree/remove",
                                 {"name": "feat-a", "force": True, "background": True,
                                  "discard_untracked_paths": ["notes.txt", "b.txt"]})
    # A file that was not on the card: nothing is removed.
    status, checked = await _phase("worktree.discard", "check", {"worktree": "feat-a"})
    kept = {"worktree": "feat-a", "files": owner_actions.list_fact(checked["facts"]["files"]),
            "tracked": "unchanged", "commits": "2 not merged into main"}
    backend.untracked.append("new.txt")
    posts = len([c for c in backend.calls if c[0] == "POST"])
    status, body = await _phase("worktree.discard", "perform", {"worktree": "feat-a"}, facts=kept)
    assert status == 409 and body["code"] == owner_kinds.FACTS_CHANGED
    assert len([c for c in backend.calls if c[0] == "POST"]) == posts


@pytest.mark.asyncio
@pytest.mark.parametrize("kind,args,look", [
    ("worktree.discard", {"worktree": "feat-a"}, "pod_fleet action=worktree worktree=feat-a"),
    ("main.pull_build", {"checkout": "/src/kc"}, "pod_fleet action=list"),
])
async def test_an_action_with_no_answer_in_time_is_not_told_as_a_refusal(
    backend: _Backend, seam: FakeSeam, kind: str, args: dict[str, Any], look: str,
) -> None:
    backend.post_raises = fleet_tool.FleetError(fleet_tool.NO_ANSWER, "no answer")
    _facts, (status, body) = await _check_then_perform(kind, args)
    assert status == 504 and body["code"] == "outcome_unknown"
    assert "may still be running" in body["error"] and look in body["error"]
    # A call that never reached the backend did nothing: an ordinary refusal.
    backend.post_raises = fleet_tool.FleetError("backend_unreachable", "not reached")
    _facts, (status, body) = await _check_then_perform(kind, args)
    assert status == 502 and body["code"] == "backend_unreachable"


@needs_core_seam
def test_the_unknown_outcome_is_cores_own_code() -> None:
    card = _core("kiro_crew.change_card_owner_action")
    if not hasattr(card, "OUTCOME_UNKNOWN"):
        pytest.skip("this Kiro Crew has no outcome_unknown answer")
    assert owner_kinds.OUTCOME_UNKNOWN == card.OUTCOME_UNKNOWN


@pytest.mark.asyncio
async def test_a_discard_still_running_is_not_reported_as_done_or_failed(
    backend: _Backend, seam: FakeSeam, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def slow(method: str, path: str, **kw: Any) -> Any:
        if path == "/worktree/remove":
            return 200, {"ok": True, "code": "still_running", "run_id": "ab12"}
        return await backend(method, path, **kw)

    monkeypatch.setattr(fleet_tool, "_backend", slow)
    _facts, (status, body) = await _check_then_perform("worktree.discard", {"worktree": "feat-a"})
    assert status == 200 and body["ok"] is True and body["run_id"] == "ab12", body
    assert "still running" in body["text"] and "action=run run_id=ab12" in body["text"]
    assert "Removed" not in body["text"]


@pytest.mark.asyncio
async def test_each_own_kind_checks_then_performs(backend: _Backend, side_effects: list[Any], seam: FakeSeam) -> None:
    facts, (status, body) = await _check_then_perform("main.pull_build", {"checkout": "/src/kc"})
    assert facts == {"checkout": "/src/kc", "restarts": "yes"} and status == 200 and body["run_id"] == "r1"
    assert backend.calls[-1][:2] == ("POST", "/sync")
    status, body = await _phase("main.pull_build", "check", {"checkout": "/src/old"})
    assert status == 409 and body["code"] == "checkout_changed"
    facts, (status, body) = await _check_then_perform("fetch_bases.allow", {"checkout": "/src/kc"})
    assert facts == {"checkout": "/src/kc"} and status == 200 and side_effects[-1] == ("fetch", "/src/kc", True)
    facts, (status, body) = await _check_then_perform("checkout.choose", {"path": "/src/other"})
    assert facts == {"path": "/src/other", "current": "/src/kc"} and side_effects[-1] == ("choose", "/src/other")
    facts, (status, body) = await _check_then_perform("aws_profile.register", {"profile": "team"})
    assert facts == {"profile": "team", "region": "the profile's own"} and side_effects[-1] == ("register", "team", "")
    facts, (status, body) = await _check_then_perform("source.owner_only", {"source": "pr:7"})
    assert facts == {"source": "pr:7", "host": "this computer", "head": HEAD7}
    assert status == 409 and body["code"] == "chain_busy"
    assert side_effects[-1][0] == "start" and side_effects[-1][2]["caller"] == "owner"
    assert (side_effects[-1][2]["confirm_fork"], side_effects[-1][2]["confirm_head"]) == ("7", HEAD7)
    facts, _ = await _check_then_perform("source.owner_only", {"source": "main"})
    assert facts["head"] == "" and side_effects[-1][2]["confirm_head"] is None


@pytest.mark.asyncio
async def test_a_yes_to_a_fork_is_a_yes_to_the_head_the_owner_saw(
    backend: _Backend, side_effects: list[Any], seam: FakeSeam,
) -> None:
    status, checked = await _phase("source.owner_only", "check", {"source": "pr:7"})
    assert status == 200 and checked["facts"]["head"] == HEAD7
    # The author pushed after the owner saw the card: a late yes does nothing.
    HEADS["7"] = "8" * 40
    starts = len(side_effects)
    status, body = await _phase("source.owner_only", "perform", {"source": "pr:7"},
                                facts=_kept("source.owner_only", checked))
    assert status == 409 and body["code"] == owner_kinds.FACTS_CHANGED and "head" in body["error"]
    assert len(side_effects) == starts
    # A head gh cannot read: nobody is asked.
    HEADS["7"] = ""
    status, body = await _phase("source.owner_only", "check", {"source": "pr:7"})
    assert status == 409 and body["code"] == "fork_head_unknown"


@pytest.mark.parametrize("value", [
    "/src/kc", "", None, 3, "a  b\n", "x" * 119, "x" * 120, "x" * 121,
    "/home/dev/" + "very-long-folder/" * 12 + "checkout",
    "/home/dev/" + "very-long-folder/" * 12 + "checkout-b",
])
def test_a_fact_compares_as_cores_own_facts_of_keeps_it(value: Any) -> None:
    app_kinds = pytest.importorskip("kiro_crew.owner_actions.app_kinds")
    decl = owner_actions.OWN["checkout.choose"]
    kept = app_kinds.facts_of(decl, {"facts": {"path": value, "current": "/src/kc"}})
    assert owner_actions.same_fact(kept["path"], value)
    if isinstance(value, str) and len(value) > owner_actions.FACT_CHARS:
        # Two long values that differ only past the cut never read as the same.
        assert not owner_actions.same_fact(kept["path"], value + "-other")


def test_a_list_fact_with_a_long_name_compares_as_core_keeps_it() -> None:
    app_kinds = pytest.importorskip("kiro_crew.owner_actions.app_kinds")
    decl = owner_actions.OWN["worktree.discard"]
    long_name = "logs/" + "a-very-long-generated-name-" * 6 + "1.txt"
    files = [f"f{i}.py" for i in range(25)] + [long_name]
    kept = app_kinds.facts_of(decl, {"facts": {"worktree": "feat-a", "files": files, "tracked": "unchanged",
                                               "commits": "none"}})
    assert owner_actions.same_fact(kept["files"], files)
    assert owner_actions.list_fact(files) == kept["files"]
    assert not owner_actions.same_fact(kept["files"], [*files[:-1], long_name.replace("1.txt", "2.txt")])


@pytest.mark.asyncio
async def test_a_kind_or_argument_the_route_does_not_perform_is_refused(backend: _Backend, seam: FakeSeam) -> None:
    resp = await _route("main.pull_build")(FakeCall({"phase": "perform", "kind": "worktree.discard", "args": {}}))
    assert resp.status == 400
    resp = await _route("main.pull_build")(FakeCall({"phase": "perform", "kind": "main.pull_build",
                                                     "args": {"checkout": "/src/kc", "force": True}}))
    assert resp.status == 400
    assert not [c for c in backend.calls if c[0] == "POST"]


# ── only core's call reaches perform ──


def _page_app(*, app_token: bool) -> web.Application:
    @web.middleware
    async def _stamp(request: web.Request, handler: Any) -> Any:
        request["app"] = "dev-fleet" if app_token else ""
        request["user"] = "owner"
        return await handler(request)

    app = web.Application(middlewares=[_stamp])
    owner_kinds.register_routes(app)
    return app


@pytest.mark.asyncio
@pytest.mark.parametrize("app_token", [False, True], ids=["page session", "app token"])
async def test_a_page_session_and_an_app_token_cannot_reach_perform(
    backend: _Backend, side_effects: list[Any], seam: FakeSeam, app_token: bool
) -> None:
    async with TestClient(TestServer(_page_app(app_token=app_token))) as client:
        for kind, own in owner_actions.OWN.items():
            body = {"owner_action": {"phase": "perform", "kind": kind, "args": {}, "facts": {}, "via": "card"}}
            r = await client.post(f"/api/apps/dev-fleet{own.route}", json=body)
            assert r.status == 403 and (await r.json())["code"] == owner_kinds.NOT_CORE, kind
    assert side_effects == [] and not [c for c in backend.calls if c[0] == "POST"]


@pytest.mark.asyncio
async def test_an_agent_tool_call_cannot_reach_perform(
    backend: _Backend, side_effects: list[Any], seam: FakeSeam
) -> None:
    # The tool route answers the envelope and never runs an own kind ...
    body = await _call("pod_fleet", {"action": "pull_build"})
    assert body["owner_action"]["kind"] == "main.pull_build"
    # ... and a tool call's own request, posted at an own kind's route, is refused there.
    for kind in owner_actions.OWN:
        req = _ToolReq({"owner_action": {"phase": "perform", "kind": kind, "args": {}, "facts": {}}})
        resp = await _route(kind)(req)
        assert resp.status == 403, kind
    # ... and so is everything on a Kiro Crew without the seam, core's own call shape included.
    assert side_effects == [] and not [c for c in backend.calls if c[0] == "POST"]


@pytest.mark.asyncio
async def test_without_the_seam_no_call_reaches_perform(backend: _Backend, side_effects: list[Any], no_seam: None) -> None:
    resp = await _route("main.pull_build")(FakeCall({"phase": "perform", "kind": "main.pull_build",
                                                     "args": {"checkout": "/src/kc"}, "facts": {}}))
    assert resp.status == 403 and not [c for c in backend.calls if c[0] == "POST"]


@needs_core_seam
@pytest.mark.asyncio
async def test_cores_own_call_object_reaches_perform_and_a_lookalike_does_not(
    backend: _Backend, gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    from kiro_crew.apps.app_sdk_level import APP_SDK_LEVEL
    from kiro_crew.apps.owner_action_calls import OwnerActionCall

    monkeypatch.setattr(gateway_ctx, "sdk_level", APP_SDK_LEVEL, raising=False)

    own = owner_actions.OWN["main.pull_build"]
    payload = {"owner_action": {"phase": "check", "kind": own.name, "args": {"checkout": "/src/kc"}}}
    resp = await _route(own.name)(OwnerActionCall("dev-fleet", own.route, payload))
    assert resp.status == 200 and json.loads(resp.body)["facts"]["checkout"] == "/src/kc"

    class Lookalike(FakeCall):
        def get(self, key: str, default: Any = None) -> Any:
            return True if key == "owner_action_call" else default

    resp = await _route(own.name)(Lookalike(payload["owner_action"]))
    assert resp.status == 403


# ── a planted credential ──


@pytest.mark.asyncio
async def test_a_credential_planted_in_cores_call_appears_nowhere(
    backend: _Backend, side_effects: list[Any], seam: FakeSeam, caplog: pytest.LogCaptureFixture, tmp_path: Path
) -> None:
    caplog.set_level(logging.DEBUG)
    seen: list[str] = []
    for kind in owner_actions.OWN:
        for phase in ("check", "perform"):
            planted = FakeCall({"phase": phase, "kind": kind, "args": {}, "request_id": SECRET, "via": SECRET,
                                "facts": {"worktree": SECRET, "files": {"names": [SECRET], "count": 1, "digest": SECRET},
                                          "token": SECRET}, "result": {"key": SECRET}, "state": "done"})
            resp = await _route(kind)(planted)
            seen.append(resp.body.decode("utf-8"))
    assert all(SECRET not in s for s in seen)
    assert SECRET not in caplog.text
    assert SECRET not in json.dumps(backend.calls) and SECRET not in json.dumps(side_effects, default=str)
    for path in tmp_path.rglob("*"):
        if path.is_file():
            assert SECRET.encode() not in path.read_bytes(), path
    # The key's own kind takes no argument at all: the owner types it into core's field.
    body = await _call("pod_sign_in", {"key": "enter"})
    assert body["owner_action"]["args"] == {} and SECRET not in json.dumps(body)


@pytest.mark.asyncio
async def test_discard_of_changed_tracked_files_is_refused_before_the_owner_is_asked(
    backend: _Backend, seam: FakeSeam
) -> None:
    """The removal would refuse it every time: no card asks the owner for it."""
    backend.tracked = True
    status, body = await _phase("worktree.discard", "check", {"worktree": "feat-a"})
    assert status == 409 and body["code"] == "tracked_changes"
    assert "tracked files" in body["error"]
    assert not [c for c in backend.calls if c[0] == "POST"]
