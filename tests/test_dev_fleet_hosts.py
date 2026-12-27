"""Hosts: the rail, Add host and the ``pod_host_*`` tools, against a fake ``ctx.hosts``.

The gateway's ``ctx.hosts`` (App Kit level 104) and its ``ctx.aws_profiles`` are core's.
Level 104 is not in the Kiro Crew this repository's tests are pinned to, so the seam is
faked here with the contract core's branch states: ``providers()``, ``limits()``,
``list()``, ``launch(...)``, ``status(job_id)``, ``remove(job_id)``, its ``Refused`` and
``Failed`` classes, and the ``host`` shape. What is pinned:

* a gateway without the seam degrades to "This computer" alone, with one sentence;
* every refusal code reaches the agent as a sentence that says what to do next;
* a launch never signs the host in (``skip_signin=True``), and a removal says it deletes;
* only the owner's own request reaches the page routes, and no agent tool registers
  an AWS profile;
* a pod on another host is refused from the one function that decides it;
* no answer carries an account id, a key or a token.
"""

from __future__ import annotations

import json
from typing import Any

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from backend import agent_pod_api, agent_tools, gateway_hosts_routes, hosts_seam
from backend._host import OPTIONAL_SEAM_LEVELS as LEVELS

#: Every refusal code core's ``ctx.hosts`` names (core-app-hosts-REPORT.md).
_CODES = (
    "not_declared",
    "not_approved",
    "not_enabled",
    "invalid_argument",
    "hosts_unavailable",
    "unknown_provider",
    "unknown_profile",
    "size_not_allowed",
    "lifetime_too_long",
    "host_limit_reached",
    "launch_already_running",
    "launch_record_unreadable",
    "unknown_host",
    "unknown_provisioner",
    "invalid_launch_request",
    "config_alias_refused",
    "recipient_moved",
    "lane_cannot_confirm",
)


class _Refused(PermissionError):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code = code
        self.detail = detail


class _Failed(RuntimeError):
    def __init__(self, detail: str) -> None:
        super().__init__(f"host_failed: {detail}")
        self.code = "host_failed"
        self.detail = detail


def _host(job_id: str = "a1b2c3d4e5f6", **kw: Any) -> dict[str, Any]:
    base = {
        "job_id": job_id,
        "provider_id": "aws_ec2",
        "profile": "dev",
        "region": "us-west-2",
        "size_key": "light",
        "label": "repro box",
        "status": "running",
        "steps": [
            {"key": "preflight", "label": "Preflight", "state": "done"},
            {"key": "provision", "label": "Provisioning", "state": "active"},
        ],
        "tag": "",
        "instance_id": "",
        "signin_skipped": True,
        "created_at": 1_800_000_000.0,
        "expires_at": 1_800_014_400.0,
        "removed_at": 0.0,
        "removing": False,
        "removal_failures": 0,
        "sign_in": "skip",
        "pods": [],
        "live": True,
        "error": "",
    }
    base.update(kw)
    return base


def launch_mode(sign_in: Any, skip_signin: bool) -> str:
    """The ``sign_in`` a host shows after Kiro Crew takes a launch, or its refusal.

    ``ctx.hosts.launch`` takes ``sign_in`` as ``None`` or ``"api_key"`` alone; with
    ``None``, ``skip_signin`` chooses between no sign-in and the code sign-in.
    """
    if sign_in is None:
        return "skip" if skip_signin else "device_code"
    if sign_in != "api_key":
        raise _Refused("invalid_argument", 'sign_in must be "api_key"; skip_signin decides the rest')
    return "api_key"


class FakeHosts:
    """``ctx.hosts`` as core's branch states it, recording every call."""

    Refused = _Refused
    Failed = _Failed

    def __init__(self) -> None:
        self.calls: list[tuple[str, tuple[Any, ...], dict[str, Any]]] = []
        self.hosts: list[dict[str, Any]] = [_host()]
        self.raise_on: dict[str, BaseException] = {}

    def _record(self, name: str, *args: Any, **kw: Any) -> None:
        self.calls.append((name, args, kw))
        if name in self.raise_on:
            raise self.raise_on[name]

    async def providers(self) -> list[dict[str, str]]:
        self._record("providers")
        return [{"id": "aws_ec2", "kind": "ec2", "label": "AWS EC2"}]

    async def limits(self) -> dict[str, Any]:
        self._record("limits")
        return {"max_live_per_app": 2, "lifetime_hours": 4, "sizes": ["light", "light-x86"], "live": 1}

    async def list(self) -> list[dict[str, Any]]:
        self._record("list")
        return list(self.hosts)

    async def status(self, job_id: str) -> dict[str, Any]:
        self._record("status", job_id)
        return self.hosts[0]

    async def launch(self, provider_id: str, profile: str = "", region: str = "", size_key: str = "", **kw: Any) -> dict[str, Any]:
        self._record("launch", provider_id, profile, region, size_key, **kw)
        return _host("0f0f0f0f0f0f", profile=profile, region=region, size_key=size_key,
                     label=kw.get("label", ""), status="pending")

    async def remove(self, job_id: str) -> dict[str, Any]:
        self._record("remove", job_id)
        # The merged core's first answer for EC2: removal asked, the lane not yet confirmed.
        return _host(job_id, removing=True, removed_at=0.0, live=True)


class FakeProfiles:
    """``ctx.aws_profiles``: names, regions and account ids (which must not be handed on)."""

    def __init__(self) -> None:
        self.added: list[tuple[Any, Any]] = []

    def registry(self) -> dict[str, Any]:
        return {
            "profiles": [
                {"name": "dev", "region": "us-west-2", "account": "111122223333"},
                {"name": "default", "region": "", "account": "444455556666"},
            ],
            "default": "default",
        }

    def discover(self) -> list[str]:
        return ["default", "dev", "sandbox"]

    def add(self, names: Any, regions: Any = None) -> dict[str, list[str]]:
        self.added.append((list(names), regions))
        return {"added": list(names), "skipped": []}


@pytest.fixture
def no_seam(gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch) -> Any:
    """A gateway whose Kiro Crew has no ``ctx.hosts`` (below level 104), whatever Kiro
    Crew the tests run against: the integration branch's context has the real seam."""
    monkeypatch.setattr(gateway_ctx, "hosts", None, raising=False)
    monkeypatch.setattr(gateway_ctx, "sdk_level", min(102, gateway_ctx.sdk_level), raising=False)
    return gateway_ctx


@pytest.fixture
def below_104(gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch) -> FakeHosts:
    """A level-104 gateway: hosts listed, no pod on them (``ctx.hosts.pod*`` is 105)."""
    fake = FakeHosts()
    monkeypatch.setattr(gateway_ctx, "sdk_level", LEVELS["hosts"], raising=False)
    monkeypatch.setattr(gateway_ctx, "hosts", fake, raising=False)
    return fake


@pytest.fixture
def seam(gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch) -> FakeHosts:
    """A level-104 gateway with ``ctx.hosts`` and ``ctx.aws_profiles`` faked."""
    fake = FakeHosts()
    monkeypatch.setattr(gateway_ctx, "sdk_level", max(LEVELS["hosts"], gateway_ctx.sdk_level), raising=False)
    monkeypatch.setattr(gateway_ctx, "hosts", fake, raising=False)
    monkeypatch.setattr(gateway_ctx, "aws_profiles", FakeProfiles(), raising=False)
    return fake


@pytest.fixture
def host_only(gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch) -> list[bool]:
    """A gateway at ``require_owner.host_only``: core's gate, with its ``host_only``,
    whatever Kiro Crew the tests run against. Answers the ``host_only`` of each call."""
    seen: list[bool] = []
    real = gateway_ctx.require_owner

    async def _gate(request: Any, operation: str, *, host_only: bool = False) -> Any:
        seen.append(host_only)
        if host_only and request.get("user") != "owner":
            return web.json_response({"error": "owner authorization required", "code": "owner_only"}, status=403)
        return await real(request, operation)

    monkeypatch.setattr(gateway_ctx, "require_owner", _gate, raising=False)
    monkeypatch.setattr(gateway_ctx, "sdk_level", max(LEVELS["require_owner.host_only"], gateway_ctx.sdk_level), raising=False)
    return seen


class _ToolReq:
    """A ``POST /api/app-tools/call`` request as the registry hands it to the route."""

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


async def _tool(name: str, arguments: dict[str, Any] | None = None) -> str:
    resp = await agent_tools.handle_agent_tool(
        _ToolReq({"tool": name, "arguments": arguments or {}})  # type: ignore[arg-type]
    )
    assert resp.status == 200, resp.body
    return json.loads(resp.body)["text"]


# ── the seam's degrade path ──


@pytest.mark.asyncio
async def test_a_gateway_without_the_seam_lists_this_computer_alone(no_seam: Any) -> None:
    """A Kiro Crew with no level-104 ``ctx.hosts``: one host, one sentence."""
    assert hosts_seam.seam() is None
    view = await hosts_seam.overview()
    assert [h["id"] for h in view["hosts"]] == ["local"]
    assert view["unavailable"] == {
        "code": "hosts_need_newer_kiro_crew",
        "error": "Adding hosts needs a newer Kiro Crew.",
    }
    assert view["capabilities"]["launch"] is False
    assert view["providers"] == [] and view["limits"] is None


@pytest.mark.asyncio
async def test_a_seam_below_its_level_is_not_read(gateway_ctx: Any, monkeypatch) -> None:
    """A ``hosts`` attribute on a gateway that reports a lower level is not the seam."""
    monkeypatch.setattr(gateway_ctx, "hosts", FakeHosts(), raising=False)
    monkeypatch.setattr(gateway_ctx, "sdk_level", 101, raising=False)
    assert hosts_seam.seam() is None


@pytest.mark.asyncio
@pytest.mark.parametrize("tool,args", [
    ("pod_host_add", {"provider": "aws_ec2", "size": "light"}),
    ("pod_host_rm", {"job_id": "a1b2c3d4e5f6"}),
])
async def test_the_tools_degrade_with_one_sentence(no_seam: Any, tool: str, args: dict) -> None:
    text = await _tool(tool, args)
    assert text.endswith("[hosts_need_newer_kiro_crew]: Adding hosts needs a newer Kiro Crew.")


@pytest.mark.asyncio
async def test_host_ls_degrades_to_this_computer(no_seam: Any) -> None:
    text = await _tool("pod_host_ls")
    assert "This computer" in text
    assert "Adding hosts needs a newer Kiro Crew." in text


# ── the overview ──


@pytest.mark.asyncio
async def test_the_overview_lists_hosts_providers_limits_and_profiles(seam: FakeHosts) -> None:
    view = await hosts_seam.overview()
    assert [h["id"] for h in view["hosts"]] == ["local", "a1b2c3d4e5f6"]
    remote = view["hosts"][1]
    assert remote["status"] == "running" and remote["steps"][1]["state"] == "active"
    assert remote["name"] == "repro box" and remote["pods"] == 0 and remote["pod_names"] == []
    # A row from a Kiro Crew before the merged contract: an AWS profile, no saved-key sign-in.
    assert view["providers"] == [{
        "id": "aws_ec2", "kind": "ec2", "label": "AWS EC2",
        "short_label": "AWS EC2",
        "profile": {"kind": "aws_profile"}, "api_key_sign_in": False,
        # A row that says nothing of pods or money: the built-in lane's rule.
        "carries_pods": True, "bills": True, "pods": {"send": True, "open": True},
        # Nor of sizes: the owner's limits, the first the default.
        "sizes": ["light", "light-x86"], "default_size": "light",
        # Not a lane the owner attaches machines on: launched, and deleted on removal.
        "attach": False, "notice": "", "key_notice": "", "notice_id": "", "key_notice_id": "", "removal": "delete",
    }]
    assert view["limits"] == {
        "max_live_per_app": 2, "lifetime_hours": 4, "sizes": ["light", "light-x86"], "live": 1,
        "max_pods_per_host": 0, "max_bundle_bytes": 0, "max_pod_phase_secs": 0,
        "has_saved_key": False, "has_saved_pod_key": None,
        # Attached machines, apart; 0 on a Kiro Crew that does not say.
        "max_attached_per_app": 0, "attached": 0,
    }
    # The rail's read names no AWS profile: Add host reads them when it opens.
    assert "profiles" not in view and "profiles_error" not in view
    assert [c[0] for c in seam.calls] == ["providers", "limits", "list"]
    assert "111122223333" not in json.dumps(view) and "account" not in json.dumps(view)
    # This fake is level 104 with a launch that takes no sign_in.
    assert view["capabilities"] == {
        "launch": True, "register_profile": True, "ssh": False, "systems": ["linux"],
        "remote_pods": False, "api_key_sign_in": False,
    }
    assert view["unavailable"] is None


@pytest.mark.asyncio
async def test_a_refused_list_says_what_to_do(seam: FakeHosts) -> None:
    seam.raise_on["providers"] = _Refused("not_approved")
    view = await hosts_seam.overview()
    assert [h["id"] for h in view["hosts"]] == ["local"]
    assert view["unavailable"]["code"] == "not_approved"
    assert "approves it once" in view["unavailable"]["error"]


@pytest.mark.asyncio
async def test_a_failed_launch_whose_machine_runs_is_listed_as_billing(seam: FakeHosts) -> None:
    """Its machine still bills: not 'Not running', and not 'goes 24 h after it ended'."""
    seam.hosts[0].update(status="failed", live=True, error="the check after boot failed")
    text = await _tool("pod_host_ls")
    assert "Not running" not in text
    assert "failed, but its machine still runs and bills" in text and "24 h" not in text
    seam.hosts[0].update(live=False)
    assert "Not running (1" in await _tool("pod_host_ls")


@pytest.mark.asyncio
async def test_a_failed_read_keeps_the_other_hosts_and_says_so(seam: FakeHosts) -> None:
    """The rail never loses a host to one failed read: Stop or Remove on it must not land here."""
    first = await hosts_seam.overview()
    assert [h["id"] for h in first["hosts"]] == ["local", "a1b2c3d4e5f6"]
    seam.raise_on["providers"] = _Failed("the job store could not be read")
    view = await hosts_seam.overview()
    assert [h["id"] for h in view["hosts"]] == ["local", "a1b2c3d4e5f6"]
    assert view["hosts"][1]["read_failed"] is True and "read_failed" not in view["hosts"][0]
    assert view["unavailable"]["error"]
    assert view["capabilities"]["launch"] is False and view["providers"] == []
    assert view["capabilities"]["remote_pods"] == first["capabilities"]["remote_pods"]
    text = await _tool("pod_host_ls")
    assert "could not be read" in text
    del seam.raise_on["providers"]
    again = await hosts_seam.overview()
    assert "read_failed" not in again["hosts"][1] and again["unavailable"] is None


@pytest.mark.asyncio
async def test_host_ls_names_the_limits_profiles_and_states(seam: FakeHosts) -> None:
    text = await _tool("pod_host_ls")
    assert "a1b2c3d4e5f6  repro box" in text
    assert "running (Provisioning)" in text
    assert "removed automatically at 2027-01-15" in text
    assert "Providers you may launch on: aws_ec2 (AWS EC2; its hosts carry pods, billed)" in text
    assert "Limits: 1 of 2 hosts running; each is removed after at most 4 h; sizes: light, light-x86" in text
    assert "AWS profiles registered: default (default), dev" in text
    assert "111122223333" not in text


# ── launch and remove ──


@pytest.mark.asyncio
async def test_host_add_launches_without_a_sign_in_and_returns_at_once(seam: FakeHosts) -> None:
    text = await _tool("pod_host_add", {
        "provider": "aws_ec2", "profile": "dev", "region": "eu-west-1", "size": "light",
        "label": "repro", "ttl_hours": 2,
    })
    name, args, kw = seam.calls[-1]
    assert name == "launch"
    assert args == ("aws_ec2", "dev", "eu-west-1", "light")
    assert kw == {"label": "repro", "ttl_hours": 2, "skip_signin": True}
    assert text.startswith("Launch started: host 0f0f0f0f0f0f (repro) on aws_ec2")
    assert "about 10 minutes" in text and "pod_host_ls" in text and "pod_host_rm" in text


@pytest.mark.asyncio
@pytest.mark.parametrize("code", _CODES)
async def test_every_refusal_says_what_to_do_next(seam: FakeHosts, code: str) -> None:
    seam.raise_on["launch"] = _Refused(code, "a detail")
    text = await _tool("pod_host_add", {"provider": "aws_ec2", "size": "light"})
    assert text.startswith(f"Error: host add failed [{code}]: ")
    sentence = text.split("]: ", 1)[1]
    assert sentence != hosts_seam.text("host_failed")
    assert sentence.endswith("(a detail)")


def test_every_core_code_has_its_own_sentence_and_a_status() -> None:
    for code in _CODES:
        assert hosts_seam.text(code) != hosts_seam.text("host_failed"), code
        assert 400 <= hosts_seam.status(code) < 600, code


@pytest.mark.asyncio
async def test_a_failure_outside_the_seams_classes_names_nothing_of_it(seam: FakeHosts) -> None:
    seam.raise_on["launch"] = ValueError("internal detail that must not reach the agent")
    text = await _tool("pod_host_add", {"provider": "aws_ec2", "size": "light"})
    assert text == "Error: host add failed [host_failed]: The host call did not complete."


@pytest.mark.asyncio
async def test_a_failed_launch_keeps_its_one_line(seam: FakeHosts) -> None:
    seam.raise_on["launch"] = _Failed("the stack did not create")
    text = await _tool("pod_host_add", {"provider": "aws_ec2", "size": "light"})
    assert text.endswith("[host_failed]: The host call did not complete. (the stack did not create)")


@pytest.mark.asyncio
@pytest.mark.parametrize("args", [
    {"size": "light"},
    {"provider": "aws_ec2"},
    {"provider": "aws_ec2", "size": "light", "ttl_hours": 0},
    {"provider": "aws_ec2", "size": "light", "ttl_hours": True},
    {"provider": "aws_ec2", "size": "light", "label": "x" * 81},
])
async def test_a_malformed_launch_starts_nothing(seam: FakeHosts, args: dict) -> None:
    text = await _tool("pod_host_add", args)
    assert "[invalid_argument]" in text
    assert not [c for c in seam.calls if c[0] == "launch"]


@pytest.mark.asyncio
async def test_host_rm_removes_by_job_id_and_says_it_deletes(seam: FakeHosts) -> None:
    text = await _tool("pod_host_rm", {"job_id": "a1b2c3d4e5f6"})
    assert seam.calls[-1][:2] == ("remove", ("a1b2c3d4e5f6",))
    assert "deletes the machine" in text and "stays in pod_host_ls as removing" in text


@pytest.mark.asyncio
async def test_host_rm_cannot_remove_this_computer(seam: FakeHosts) -> None:
    text = await _tool("pod_host_rm", {"job_id": "local"})
    assert "[invalid_argument]: This computer cannot be removed." in text
    assert not [c for c in seam.calls if c[0] == "remove"]


@pytest.mark.asyncio
async def test_host_rm_of_another_apps_host_is_unknown(seam: FakeHosts) -> None:
    seam.raise_on["remove"] = _Refused("unknown_host")
    text = await _tool("pod_host_rm", {"job_id": "ffffffffffff"})
    assert "[unknown_host]: No Dev Fleet host has that job id." in text


# ── the declarations ──


def _declared() -> dict[str, dict[str, Any]]:
    from pathlib import Path

    manifest = json.loads((Path(__file__).resolve().parents[1] / "app.json").read_text("utf-8"))
    return {t["name"]: t for t in manifest["agentTools"]["tools"]}


def test_no_tool_takes_a_secret_or_a_profile_list() -> None:
    """No argument carries a secret: ``pod_sign_in key`` is an enum asking the owner, never a value."""
    for name, decl in _declared().items():
        props = decl["inputSchema"]["properties"]
        assert not {"api_key", "secret", "token", "names", "password"} & set(props), name
        if "key" in props:
            assert (name, props["key"]["enum"]) == ("pod_sign_in", ["enter", "remove"])
    assert list(_declared()["pod_host_add"]["inputSchema"]["properties"]) == [
        "provider", "profile", "region", "size", "label", "ttl_hours", "sign_in", "destination", "port",
    ]
    # A code sign-in leaves the host waiting for the owner; the code never reaches a tool.
    assert _declared()["pod_host_add"]["inputSchema"]["properties"]["sign_in"]["enum"] == [
        "api_key", "device_code", "skip",
    ]
    assert list(_declared()["pod_sign_in"]["inputSchema"]["properties"]) == ["mode", "key"]
    assert set(agent_tools.TOOLS) == set(_declared())


def test_the_host_tools_name_their_cost_and_limits() -> None:
    add = _declared()["pod_host_add"]["description"]
    for phrase in ("owner's account", "owner's limits", "billed when the provider bills", "only after the owner's approval"):
        assert phrase in add, phrase
    size = _declared()["pod_host_add"]["inputSchema"]["properties"]["size"]["description"]
    assert "at most the owner's number of hosts" in size and "removed after at most" in size
    assert "DELETED" in _declared()["pod_host_rm"]["description"]
    for decl in _declared().values():
        # Each declaration this app rewrites stays short; the five lifecycle tools are
        # pinned by adopted hosts and keep their words.
        if decl["name"] not in ("pod_up", "pod_restart", "pod_down", "pod_status", "pod_ls"):
            assert len(decl["description"]) < 400, decl["name"]


def test_every_pod_tool_takes_a_host() -> None:
    for name, decl in _declared().items():
        if name.startswith("pod_host_") or name in ("pod_sign_in", "pod_source_status", "pod_sources"):
            continue
        if name == "pod_fleet":
            assert decl["inputSchema"]["properties"]["host"]["maxLength"] == 64
            continue
        assert decl["inputSchema"]["properties"]["host"]["maxLength"] == 64, name


# ── pods on another host ──


@pytest.mark.parametrize("host", [None, "", "local"])
def test_this_computer_is_every_pod_calls_default(host: object) -> None:
    assert hosts_seam.pod_host_refusal(host) is None


def test_a_pod_on_another_host_is_refused_from_one_place(below_104: FakeHosts) -> None:
    """Below level 105 every host but this computer is refused with one sentence."""
    refused = hosts_seam.pod_host_refusal("a1b2c3d4e5f6")
    assert refused is not None
    assert refused["code"] == "remote_pods_need_newer_kiro_crew" and refused["status"] == 501
    assert refused["error"].startswith("Pods on another host need a newer Kiro Crew.")
    assert hosts_seam.pod_host_refusal(7)["code"] == "invalid_host"  # type: ignore[index]


_NEWER = "[remote_pods_need_newer_kiro_crew]: Pods on another host need a newer Kiro Crew."


@pytest.mark.asyncio
@pytest.mark.parametrize("tool,args", [
    ("pod_up", {"worktree": "w"}),
    ("pod_restart", {"worktree": "w"}),
    ("pod_down", {"worktree": "w"}),
    ("pod_status", {"worktree": "w"}),
    ("pod_ls", {}),
    ("pod_api", {"worktree": "w", "method": "GET", "path": "/api/health"}),
    ("pod_provision_start", {"worktree": "w"}),
    ("pod_provision_status", {"worktree": "w", "run_id": "r"}),
])
async def test_below_104_every_pod_tool_refuses_another_host_before_any_pod_work(
    below_104: FakeHosts, monkeypatch: pytest.MonkeyPatch, tool: str, args: dict
) -> None:
    monkeypatch.setattr("backend.agent_pod_api.host_exec_granted", lambda: True)
    for attr in dir(agent_pod_api):
        if attr.startswith("pod_") and attr.endswith("_response"):
            monkeypatch.setattr(agent_pod_api, attr, lambda *_a, **_k: pytest.fail("no pod work"))
    text = await _tool(tool, {**args, "host": "a1b2c3d4e5f6"})
    assert _NEWER in text


@pytest.mark.asyncio
async def test_below_104_the_pod_routes_refuse_another_host_too(
    below_104: FakeHosts, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The page's Start pod with a remote host chosen reaches the same refusal."""
    monkeypatch.setattr(agent_pod_api, "_run_op", lambda *_a: pytest.fail("no pod work"))
    for resp in (
        await agent_pod_api.pod_up_response({"worktree": "w", "host": "a1b2c3d4e5f6"}),
        await agent_pod_api.page_pod_restart_response({"worktree": "w", "host": "a1b2c3d4e5f6"}),
        await agent_pod_api.pod_down_response({"worktree": "w", "host": "a1b2c3d4e5f6"}),
        await agent_pod_api.pod_status_response("w", "a1b2c3d4e5f6"),
        await agent_pod_api.pod_list_response("a1b2c3d4e5f6"),
    ):
        assert resp.status == 501
        assert json.loads(resp.body)["code"] == "remote_pods_need_newer_kiro_crew"


# ── the page routes ──


def _page_app(*, principal_app: str | None, user: str = "owner") -> web.Application:
    """The host routes behind a stand-in for the token middleware (``""`` = dashboard)."""

    @web.middleware
    async def _stamp(request: web.Request, handler):
        if principal_app is not None:
            request["app"] = principal_app
            request["user"] = user
        return await handler(request)

    app = web.Application(middlewares=[_stamp])

    class _State:
        owner_id = "owner"

    app["state"] = _State()
    gateway_hosts_routes.register_routes(app)
    return app


@pytest.fixture
def enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("kiro_crew.apps.manager.is_app_enabled", lambda name: name == "dev-fleet")


async def _client(app: web.Application) -> TestClient:
    client = TestClient(TestServer(app))
    await client.start_server()
    return client


def test_the_hook_serves_the_host_routes() -> None:
    from backend import gateway_hooks

    mounted = {(r.method, r.path) for r in gateway_hooks.register_routes(None)}
    assert {("GET", "/hosts"), ("POST", "/hosts"), ("POST", "/hosts/remove"),
            ("GET", "/aws-profiles"), ("POST", "/aws-profiles")} <= mounted


@pytest.mark.asyncio
async def test_the_owner_reads_launches_and_removes(seam: FakeHosts, enabled: None, audit_rows, host_only: list[bool]) -> None:
    client = await _client(_page_app(principal_app=""))
    try:
        r = await client.get("/api/apps/dev-fleet/hosts")
        assert r.status == 200
        body = await r.json()
        assert [h["id"] for h in body["hosts"]] == ["local", "a1b2c3d4e5f6"]
        r = await client.post("/api/apps/dev-fleet/hosts", json={
            "provider_id": "aws_ec2", "profile": "dev", "region": "", "size_key": "light",
            "label": "box", "ttl_hours": 3,
        })
        assert r.status == 200 and (await r.json())["host"]["status"] == "pending"
        assert seam.calls[-1][2]["skip_signin"] is True
        r = await client.post("/api/apps/dev-fleet/hosts/remove", json={"job_id": "a1b2c3d4e5f6"})
        assert r.status == 200
        assert seam.calls[-1][:2] == ("remove", ("a1b2c3d4e5f6",))
    finally:
        await client.close()


@pytest.mark.asyncio
async def test_a_refused_launch_answers_its_code_and_status(seam: FakeHosts, enabled: None, audit_rows) -> None:
    seam.raise_on["launch"] = _Refused("host_limit_reached")
    client = await _client(_page_app(principal_app=""))
    try:
        r = await client.post("/api/apps/dev-fleet/hosts", json={"provider_id": "aws_ec2", "size_key": "light"})
        assert r.status == 409
        body = await r.json()
        assert body["code"] == "host_limit_reached" and "Remove one" in body["error"]
    finally:
        await client.close()


@pytest.mark.asyncio
@pytest.mark.parametrize("method,path", [
    ("GET", "/api/apps/dev-fleet/hosts"),
    ("POST", "/api/apps/dev-fleet/hosts"),
    ("POST", "/api/apps/dev-fleet/hosts/remove"),
    ("GET", "/api/apps/dev-fleet/aws-profiles"),
    ("POST", "/api/apps/dev-fleet/aws-profiles"),
])
async def test_an_app_token_reaches_no_host_route(
    seam: FakeHosts, enabled: None, audit_rows, method: str, path: str
) -> None:
    """Dev Fleet's own token is readable by the backend's build children: refused."""
    client = await _client(_page_app(principal_app="dev-fleet"))
    try:
        r = await client.request(method, path, json={"job_id": "a1b2c3d4e5f6", "name": "sandbox"})
        assert r.status == 403
    finally:
        await client.close()
    assert not [c for c in seam.calls if c[0] in ("launch", "remove")]


@pytest.mark.asyncio
async def test_a_disabled_app_has_no_host_routes(seam: FakeHosts, audit_rows, monkeypatch) -> None:
    monkeypatch.setattr("kiro_crew.apps.manager.is_app_enabled", lambda name: False)
    client = await _client(_page_app(principal_app=""))
    try:
        assert (await client.get("/api/apps/dev-fleet/hosts")).status == 404
    finally:
        await client.close()


@pytest.mark.asyncio
async def test_the_owner_registers_a_profile_the_aws_cli_reports(
    seam: FakeHosts, enabled: None, audit_rows, gateway_ctx: Any, host_only: list[bool]
) -> None:
    client = await _client(_page_app(principal_app=""))
    try:
        r = await client.get("/api/apps/dev-fleet/aws-profiles")
        body = await r.json()
        assert body["unregistered"] == ["sandbox"]
        assert "account" not in json.dumps(body)
        r = await client.post("/api/apps/dev-fleet/aws-profiles", json={"name": "sandbox", "region": "us-east-2"})
        assert r.status == 200 and (await r.json())["added"] == ["sandbox"]
    finally:
        await client.close()
    assert gateway_ctx.aws_profiles.added == [(["sandbox"], {"sandbox": "us-east-2"})]


@pytest.mark.asyncio
async def test_a_profile_refusal_is_a_sentence(
    seam: FakeHosts, enabled: None, audit_rows, gateway_ctx: Any, host_only: list[bool]
) -> None:
    class _Refusal(PermissionError):
        reason = "unknown_profile"

    def _add(names: Any, regions: Any = None) -> dict:
        raise _Refusal()

    gateway_ctx.aws_profiles.add = _add
    client = await _client(_page_app(principal_app=""))
    try:
        r = await client.post("/api/apps/dev-fleet/aws-profiles", json={"name": "ghost"})
        body = await r.json()
        assert body["code"] == "unknown_profile"
        assert body["error"] == "The AWS CLI on this computer does not report that profile."
    finally:
        await client.close()


# ── the owner's alone: a Shared Crew teammate is refused ──


@pytest.fixture
def teammate(monkeypatch: pytest.MonkeyPatch) -> None:
    """Core reads a dashboard session whose user is not the owner as a teammate's."""
    monkeypatch.setattr(
        "kiro_crew.shared_crew.teammate_access.is_shared_crew_teammate",
        lambda request: request.get("user") == "teammate",
    )


_OWNER_ALONE = [
    ("/api/apps/dev-fleet/hosts/remove", {"job_id": "a1b2c3d4e5f6"}),
    ("/api/apps/dev-fleet/aws-profiles", {"name": "sandbox", "region": "us-east-2"}),
]


@pytest.mark.asyncio
@pytest.mark.parametrize("path,body", _OWNER_ALONE)
async def test_a_teammate_cannot_remove_a_host_or_register_a_profile(
    seam: FakeHosts, enabled: None, audit_rows, teammate: None, gateway_ctx: Any,
    host_only: list[bool], path: str, body: dict,
) -> None:
    client = await _client(_page_app(principal_app="", user="teammate"))
    try:
        r = await client.post(path, json=body)
        assert r.status == 403 and (await r.json())["code"] == "owner_only"
        # A teammate still reads the rail: only the two writes are the owner's alone.
        assert (await client.get("/api/apps/dev-fleet/hosts")).status == 200
    finally:
        await client.close()
    assert host_only[0] is True
    assert not [c for c in seam.calls if c[0] == "remove"]
    assert gateway_ctx.aws_profiles.added == []


@pytest.mark.asyncio
@pytest.mark.parametrize("path,body", _OWNER_ALONE)
async def test_the_owner_still_removes_and_registers_at_the_host_only_level(
    seam: FakeHosts, enabled: None, audit_rows, teammate: None, host_only: list[bool],
    path: str, body: dict,
) -> None:
    client = await _client(_page_app(principal_app=""))
    try:
        assert (await client.post(path, json=body)).status == 200
    finally:
        await client.close()


@pytest.mark.asyncio
@pytest.mark.parametrize("path,body", _OWNER_ALONE)
async def test_below_the_host_only_level_the_two_writes_refuse_everyone(
    seam: FakeHosts, enabled: None, audit_rows, teammate: None, gateway_ctx: Any,
    monkeypatch: pytest.MonkeyPatch, path: str, body: dict,
) -> None:
    """Such a gateway lets a teammate through its plain gate and cannot be asked."""
    monkeypatch.setattr(gateway_ctx, "sdk_level", LEVELS["require_owner.host_only"] - 1, raising=False)
    for user in ("teammate", "owner"):
        client = await _client(_page_app(principal_app="", user=user))
        try:
            r = await client.post(path, json=body)
            assert r.status == 403
            assert "Update Kiro Crew" in (await r.json())["error"]
        finally:
            await client.close()
    assert not [c for c in seam.calls if c[0] == "remove"]
