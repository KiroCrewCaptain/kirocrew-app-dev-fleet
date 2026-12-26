"""Kiro Crew's attach keys and codes after its fix round, as Dev Fleet reads them.

Each test reads the key or code through the app's own path (the overview, the pod tools,
the page's own routes). Where the core under test has the real name, builder or mask, a
contract test uses it; on a Kiro Crew without it the fallback is pinned instead.

1. ``can_run_pods`` on the host view decides the disabled Start pod and the one-line
   ``pod_up`` refusal (the preflight decides on a core that does not send it), and core's
   own ``host_cannot_run_pods`` reads in its own sentence.
2. An attached host is named by core's label (``user@host[:port]`` by default), else by
   ``attach.destination``, else by ``profile``.
3. The ``up`` answer's ``key_delivered``, ``sign_in_code`` and ``sign_in_note``.
4. A status ``error`` led by ``host_restarted:`` or ``pod_stopped:``.
5. The preflight's ``missing_command``, ``reached`` and ``tool_paths``.
6. ``port_busy`` after core's own retries.
7. ``fill``: a runnable command through core's real builder and mask, on the page's route.
8. ``already_running``'s ``status``, ``port``, ``health`` on the page's route.
9. A detach of a host never reached: core's own sentence.
"""

from __future__ import annotations

import importlib
import inspect
import json
from types import SimpleNamespace
from typing import Any

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from test_dev_fleet_attach import ATTACH_ROW, EC2_ROW, attached  # noqa: F401 - fixture
from test_dev_fleet_hosts import _Failed, _host, _Refused, _tool
from test_dev_fleet_remote_pods import (  # noqa: F401 - fixtures
    HEAD, JOB, FakeHosts105, _up_answers, seam105, worktree,
)

from backend import _host as backend_host
from backend import agent_pod_api, gateway_routes, hosts_attach, hosts_seam, remote_pods

ATTACHED_JOB = "0f0f0f0f0f0f"
#: Kiro Crew's sentence for an up on an attached host that carried no pods' key.
NOTE = ("No Kiro API key was carried to this machine, so the pod starts signed out. It never "
        "uses this machine's own Kiro Crew sign-in.")


def _core(name: str) -> Any:
    try:
        return importlib.import_module(name)
    except ImportError:
        return None


def _need(name: str, attr: str) -> Any:
    module = _core(name)
    if module is None or not hasattr(module, attr):
        pytest.skip(f"this Kiro Crew has no {name}.{attr}")
    return getattr(module, attr)


# ── 1. can_run_pods ──


PRE_FAILS = {"ok": False, "missing": ["Install git 2.25 or newer."], "code": "host_not_ready"}


@pytest.mark.parametrize("raw,pre,want", [
    # Kiro Crew's key wins, whatever the preflight read here says.
    ({"can_run_pods": True}, PRE_FAILS, ""),
    ({"can_run_pods": False}, {"ok": True, "missing": []}, "This host cannot run pods yet: it has not passed a check yet."),
    ({"can_run_pods": False}, None, "This host cannot run pods yet: it has not passed a check yet."),
    ({"can_run_pods": False}, PRE_FAILS, "This host cannot run pods yet: Install git 2.25 or newer."),
    ({"can_run_pods": False, "pods_offered": False}, None, "This host's lane carries no pods."),
    # A Kiro Crew without the key: the preflight decides, and a host never checked is not refused.
    ({}, PRE_FAILS, "This host cannot run pods yet: Install git 2.25 or newer."),
    ({}, None, ""),
    ({"pods_offered": False}, None, "This host's lane carries no pods."),
])
def test_can_run_pods_decides_and_the_preflight_names_why(raw: dict, pre: Any, want: str) -> None:
    view = {"attached": True, "preflight": pre}
    assert hosts_seam.pods_refusal(raw, view) == want
    assert hosts_seam.can_run_pods(raw) == raw.get("can_run_pods")


def _attached_host(hosts: FakeHosts105, **over: Any) -> dict[str, Any]:
    row = next(h for h in hosts.hosts if h["job_id"] == ATTACHED_JOB)
    row.update(over)
    return row


@pytest.mark.asyncio
async def test_a_host_core_says_cannot_run_pods_takes_no_up(attached: FakeHosts105, worktree: dict) -> None:  # noqa: F811
    host = _attached_host(attached, can_run_pods=False)
    host["attach"]["preflight"] = {"ok": True, "missing": [], "checked_at": 1.0}
    view = await hosts_seam.overview()
    row = next(h for h in view["hosts"] if h["job_id"] == ATTACHED_JOB)
    assert row["can_run_pods"] is False and row["pods_refusal"].startswith("This host cannot run pods yet")
    text = await _tool("pod_up", {"worktree": "feat-a", "host": ATTACHED_JOB})
    assert text.startswith(f"Error: pod up 'feat-a' on host {ATTACHED_JOB} failed [host_cannot_run_pods]: This host cannot run pods yet")
    assert not [c for c in attached.calls if c[0] == "pod" and c[1][1] == "up"]
    # Kiro Crew says it can, though the last preflight read here failed: the up goes to it.
    _attached_host(attached, can_run_pods=True)["attach"]["preflight"] = PRE_FAILS
    second = await _tool("pod_up", {"worktree": "feat-a", "host": ATTACHED_JOB})
    assert [c for c in attached.calls if c[0] == "pod" and c[1][1] == "up"], second
    line = next(ln for ln in (await _tool("pod_host_ls")).splitlines() if ln.startswith(f"  {ATTACHED_JOB}"))
    assert "ready for pods" in line


@pytest.mark.asyncio
async def test_cores_own_refusal_reads_in_its_own_sentence(seam105: FakeHosts105, worktree: dict, monkeypatch) -> None:  # noqa: F811
    detail = "Install git 2.25 or newer. Fix it on the host, then check the host again."

    async def pod(job_id: str, verb: str, name: str, **kw: Any) -> Any:
        raise _Refused(hosts_seam.NO_PODS, detail)

    monkeypatch.setattr(seam105, "pod", pod)
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert text == f"Error: pod up 'feat-a' on host {JOB} failed [host_cannot_run_pods]: This host cannot run pods yet: {detail}"


def test_cores_names_for_can_run_pods() -> None:
    sdk = _need("kiro_crew.apps.host_pods_sdk", "can_run_pods")
    assert importlib.import_module("kiro_crew.apps.host_pods_sdk").HOST_CANNOT_RUN_PODS == hosts_seam.NO_PODS
    assert '"can_run_pods"' in inspect.getsource(importlib.import_module("kiro_crew.apps.hosts_sdk").host_view)
    assert callable(sdk)


# ── 2. the host's name ──


def _named(raw: dict[str, Any]) -> str:
    view = hosts_seam.host_view(raw) or {}
    view.update(hosts_attach.host_fields(raw, ATTACH_ROW))
    return hosts_attach.host_name(view)


def test_an_attached_host_is_named_by_its_label_then_its_destination() -> None:
    attach = {"destination": "dev@box", "port": 2222, "remote_user": "dev", "preflight": {}}
    base = _host(ATTACHED_JOB, provider_id="ssh_attach", profile="not-this", removal="detach", attach=attach)
    assert _named({**base, "label": "dev@box:2222"}) == "dev@box:2222"
    assert _named({**base, "label": ""}) == "dev@box"
    # A Kiro Crew that sends no destination: the record's profile holds it.
    assert _named({**base, "label": "", "attach": {k: v for k, v in attach.items() if k != "destination"}}) == "not-this"


def test_cores_default_label_and_destination_name_the_host() -> None:
    default_label = _need("kiro_crew.apps.hosts_attach", "default_label")
    attach_view = _need("kiro_crew.apps.hosts_sdk", "_attach_view")
    job = SimpleNamespace(profile="dev@box", attach={"port": 2222, "user": "dev", "preflight": {"ok": True}})
    facts = attach_view(job)
    label = default_label("dev@box", "dev", 2222)
    assert label == "dev@box:2222"
    base = _host(ATTACHED_JOB, provider_id="ssh_attach", profile="dev@box", removal="detach", attach=facts)
    assert _named({**base, "label": label}) == label
    assert _named({**base, "label": "", "profile": "not-this"}) == "dev@box"


# ── 3. the pods' key on an attached host ──


@pytest.mark.asyncio
async def test_below_the_key_level_a_pod_that_got_no_key_says_it_needs_a_newer_kiro_crew(
    seam105: FakeHosts105, worktree: dict, monkeypatch  # noqa: F811
) -> None:
    monkeypatch.setitem(backend_host.OPTIONAL_SEAM_LEVELS, "hosts.attach_key", backend_host.sdk_level() + 1)
    _up_answers(seam105, monkeypatch, mode="bundle", pack="thin", sent_bytes=9, pack_note="", timings={},
                sign_in_code="pod_key_not_carried", sign_in_note=NOTE)
    body = json.loads((await agent_pod_api.pod_up_response({"worktree": "feat-a", "host": JOB})).body)
    assert (body["key_delivered"], body["sign_in_note"]) == (False, remote_pods.KEY_NEEDS_NEWER)
    assert f"Sign-in: {remote_pods.KEY_NEEDS_NEWER}" in await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    # No key sentence, acknowledgment or delivery is read from an attached host's facts there.
    fields = hosts_attach.key_fields({"remote_user": "dev", "key_acknowledged": False}, None)
    assert (fields["key_acknowledged"], fields["key_notice"]) == (None, "")


@pytest.mark.asyncio
async def test_an_up_that_carried_no_key_says_so(seam105: FakeHosts105, worktree: dict, monkeypatch) -> None:  # noqa: F811
    monkeypatch.setitem(backend_host.OPTIONAL_SEAM_LEVELS, "hosts.attach_key", 0)
    sdk = _core("kiro_crew.apps.host_pods_sdk")
    code = getattr(sdk, "KEY_NOT_CARRIED", "pod_key_not_carried")
    note = getattr(sdk, "KEY_NOT_CARRIED_NOTE", NOTE)
    assert note == NOTE
    _up_answers(seam105, monkeypatch, mode="bundle", pack="thin", sent_bytes=9, pack_note="", timings={},
                key_delivered=False, sign_in_code=code, sign_in_note=note)
    body = json.loads((await agent_pod_api.pod_up_response({"worktree": "feat-a", "host": JOB})).body)
    assert (body["key_delivered"], body["sign_in_code"], body["sign_in_note"]) == (False, code, note)
    # The status read carries the last send, so the row says it whoever started the pod.
    state = await remote_pods.verb(JOB, "feat-a", "status")
    assert state["send"]["key_delivered"] is False and state["send"]["sign_in_note"] == note
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert f"Sign-in: {note}" in text
    # Delivered (core's next build): the same keys, and the sentence it gives.
    _up_answers(seam105, monkeypatch, mode="bundle", pack="thin", sent_bytes=9, pack_note="", timings={},
                key_delivered=True, sign_in_code="pod_key_delivered", sign_in_note="The pods' key went along.")
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert "Sign-in: The pods' key went along." in text
    # A launched host's answer carries none of them.
    _up_answers(seam105, monkeypatch, mode="bundle", pack="thin", sent_bytes=9, pack_note="", timings={})
    body = json.loads((await agent_pod_api.pod_up_response({"worktree": "feat-a", "host": JOB})).body)
    assert (body["key_delivered"], body["sign_in_code"], body["sign_in_note"]) == (None, "", "")
    assert "Sign-in:" not in await _tool("pod_up", {"worktree": "feat-a", "host": JOB})


# ── 4. a pod gone under a status read ──


@pytest.mark.asyncio
@pytest.mark.parametrize("error,code,sentence", [
    ("host_restarted: the host restarted since the pod went up; up it again", "host_restarted",
     "The host restarted since the pod went up, so the pod is not running. Start it again."),
    ("pod_stopped: the pod is no longer running; up it again", "pod_stopped",
     "The pod stopped running on the host. Start it again."),
])
async def test_a_pod_gone_under_a_status_read_reads_failed_in_its_own_sentence(
    seam105: FakeHosts105, monkeypatch, error: str, code: str, sentence: str  # noqa: F811
) -> None:
    async def pod(job_id: str, verb: str, name: str, **kw: Any) -> dict[str, Any]:
        return {"job_id": job_id, "name": name, "phase": "failed", "commit": HEAD, "job_running": False,
                "error": error, "log_tail": "", "status": "down", "port": 0, "health": 0}

    monkeypatch.setattr(seam105, "pod", pod)
    state = await remote_pods.verb(JOB, "feat-a", "status")
    assert (state["failed"], state["gone"], state["error"], state["failure_kind"]) == (True, code, sentence, "")
    text = await _tool("pod_status", {"worktree": "feat-a", "host": JOB})
    assert f"It failed on the host (failed): {sentence}" in text


def test_core_writes_those_two_prefixes() -> None:
    probe = _core("kiro_crew.cloud.host_pod_job_probe")
    if probe is None:
        pytest.skip("this Kiro Crew writes neither")
    source = inspect.getsource(probe)
    for code in remote_pods.POD_GONE_CODES:
        assert f'"{code}: ' in source, code


# ── 5. the preflight ──


def test_the_preflight_names_its_missing_command_and_keeps_the_rest_for_details() -> None:
    raw = {"ok": False, "reached": False, "code": "proxy_tool_missing", "missing_command": "cloudflared",
           "missing": ["Your ssh configuration's proxy command could not find a program."], "checked_at": 1.0}
    view = hosts_attach.preflight_view(raw)
    assert view is not None and view["missing"][0].endswith("(missing: cloudflared)")
    assert (view["reached"], view["tool_paths"], view["missing_command"]) == (False, None, "cloudflared")
    named = hosts_attach.preflight_view({**raw, "missing": ["... could not find cloudflared: give its full path."]})
    assert named is not None and named["missing"] == ["... could not find cloudflared: give its full path."]
    bad = hosts_attach.preflight_view({**raw, "missing_command": "rm -rf /"})
    assert bad is not None and bad["missing_command"] == "" and not bad["missing"][0].endswith(")")
    older = hosts_attach.preflight_view({"ok": True, "missing": []})
    assert older is not None and (older["reached"], older["tool_paths"]) == (None, None)


def test_cores_preflights_read_whole() -> None:
    hattach = _core("kiro_crew.apps.hosts_attach")
    transport = _core("kiro_crew.cloud.ssh_pod_transport")
    if hattach is None or not hasattr(hattach, "read_preflight") or not hasattr(transport, "proxy_sentence"):
        pytest.skip("this Kiro Crew's preflight has no reached and tool_paths")
    refused = hattach._refused_preflight("proxy_tool_missing", transport.proxy_sentence("cloudflared"), "cloudflared")
    view = hosts_attach.preflight_view(refused)
    assert view is not None and view["reached"] is False and "cloudflared" in view["missing"][0]
    assert view["code"] == "proxy_tool_missing" and view["missing_command"] == "cloudflared"
    found = hattach.read_preflight({"platform": "Linux", "git": "git version 2.43.0", "driver": "installed",
                                    "node": "v22.12.0", "npm": "10", "egress": True,
                                    "tool_paths": {"git": "non_login", "node": "login", "npm": "login"}})
    view = hosts_attach.preflight_view(found)
    assert view is not None and view["ok"] is True and view["reached"] is True
    assert view["tool_paths"] == {"git": "non_login", "node": "login", "npm": "login", "kirocrew": "", "python": ""}
    assert tuple(hattach.TOOL_NAMES) == hosts_attach.TOOL_NAMES
    assert set(refused) | set(found) >= set(hosts_attach.PREFLIGHT_KEYS) - {"arch", "warnings"}


@pytest.mark.asyncio
async def test_the_tool_line_keeps_tool_paths_out(attached: FakeHosts105) -> None:  # noqa: F811
    host = _attached_host(attached)
    host["attach"]["preflight"] = {**host["attach"]["preflight"], "reached": True,
                                   "tool_paths": {"git": "login", "node": "", "npm": "", "kirocrew": "", "python": ""}}
    text = await _tool("pod_host_ls")
    assert "tool_paths" not in text and "reached" not in text


# ── 6. port_busy ──


@pytest.mark.asyncio
async def test_a_port_still_busy_after_cores_retries_is_one_sentence(seam105: FakeHosts105, worktree: dict, monkeypatch) -> None:  # noqa: F811
    async def pod(job_id: str, verb: str, name: str, **kw: Any) -> Any:
        raise _Failed("port_busy: the host's receiver port is taken")

    monkeypatch.setattr(seam105, "pod", pod)
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert text.startswith(f"Error: pod up 'feat-a' on host {JOB} failed [port_busy]: The host had no free port for the pod")
    assert remote_pods._worded("port_busy: taken") == hosts_seam.text("port_busy") + " (taken)"
    sdk = _core("kiro_crew.apps.host_pods_sdk")
    if sdk is not None and hasattr(sdk, "can_run_pods"):
        assert '"port_busy"' in inspect.getsource(sdk)


# ── 7 and 8. the page's own up route, with core's real shapes ──


@pytest.fixture
def page(monkeypatch: pytest.MonkeyPatch) -> Any:
    """The page's ``pod-up`` route on the owner's own session."""
    monkeypatch.setattr(gateway_routes, "is_enabled", lambda: True)
    monkeypatch.setattr("backend.agent_pod_api.host_exec_granted", lambda: True)

    async def _owner(request: Any, operation: str) -> None:
        return None

    monkeypatch.setattr(gateway_routes, "require_owner", _owner)

    async def post(body: dict[str, Any]) -> dict[str, Any]:
        app = web.Application()
        app.router.add_post(f"{gateway_routes.API_PREFIX}/pod-up", gateway_routes.handle_page_pod_up)
        async with TestClient(TestServer(app)) as client:
            resp = await client.post(f"{gateway_routes.API_PREFIX}/pod-up", json=body)
            assert resp.status == 200, await resp.text()
            return await resp.json()

    return post


@pytest.mark.asyncio
async def test_already_running_carries_cores_status_port_and_health_on_the_page_route(
    seam105: FakeHosts105, worktree: dict, monkeypatch, page: Any  # noqa: F811
) -> None:
    sdk = _core("kiro_crew.apps.host_pods_sdk")
    fields = getattr(sdk, "_pod_fields", None) or (lambda d: {"status": str(d.get("status") or "down"),
                                                              "port": d.get("port") or 0, "health": d.get("health") or 0})
    # Core's own view of an up that found the pod running: ``_pod_fields`` of the host's answer.
    _up_answers(seam105, monkeypatch, mode="present", pack="", sent_bytes=0, pack_note="", timings={"build": 0.4},
                outcome="already_running", **fields({"status": "up", "port": 18801, "health": 200}))
    body = await page({"name": "feat-a", "host": JOB})
    assert (body["outcome"], body["status"], body["port"], body["health"]) == ("already_running", "up", 18801, 200)
    # Core's ``0`` is "not printed": read as not known, never as a port or a health code.
    _up_answers(seam105, monkeypatch, mode="present", pack="", sent_bytes=0, pack_note="", timings={},
                outcome="already_running", **fields({"status": "up"}))
    body = await page({"name": "feat-a", "host": JOB})
    assert (body["status"], body["port"], body["health"]) == ("up", None, None)


def _core_fill_up(with_fill: bool) -> tuple[dict[str, Any], str]:
    """The ``up`` view of a whole pack as core builds it: its note builder, its app mask and
    its fill check (``host_pod_bundle.checked_fill``)."""
    bundle = _core("kiro_crew.cloud.host_pod_bundle")
    sdk = _core("kiro_crew.apps.hosts_sdk")
    if bundle is None or not hasattr(bundle, "checked_fill") or not hasattr(sdk, "_redacted"):
        pytest.skip("this Kiro Crew sends no fill")
    head, boundary = "a" * 40, ["b" * 40, "c" * 40]
    command = bundle.fill_command("/w/x", boundary, head, "origin")
    note = bundle._whole_note([SimpleNamespace(path="a.py", current_size=2_500_000, size_read=True, checked=True)], command, 900)
    view: dict[str, Any] = {"mode": "bundle", "pack": "whole", "sent_bytes": 900, "timings": {"build": 1.0},
                            "pack_note": sdk._redacted(note)}
    fill = bundle.checked_fill({"checkout": "/w/x", "head": head, "boundary": boundary, "remote": "origin"})
    assert fill is not None and "<secret>" in view["pack_note"] and head not in view["pack_note"]
    if with_fill:
        view["fill"] = fill
    return view, command


@pytest.mark.asyncio
async def test_the_page_route_and_the_tool_print_cores_runnable_command(
    seam105: FakeHosts105, worktree: dict, monkeypatch, page: Any  # noqa: F811
) -> None:
    view, command = _core_fill_up(with_fill=True)
    _up_answers(seam105, monkeypatch, **view)
    body = await page({"name": "feat-a", "host": JOB})
    assert body["pack_note"].endswith(command) and "<secret>" not in body["pack_note"]
    assert "a" * 40 in body["pack_note"] and "b" * 40 in body["pack_note"]
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert command in text and "<secret>" not in text


@pytest.mark.asyncio
async def test_without_fill_the_page_route_prints_no_command(
    seam105: FakeHosts105, worktree: dict, monkeypatch, page: Any  # noqa: F811
) -> None:
    view, command = _core_fill_up(with_fill=False)
    _up_answers(seam105, monkeypatch, **view)
    body = await page({"name": "feat-a", "host": JOB})
    assert "diff-tree" not in body["pack_note"] and "<secret>" not in body["pack_note"]
    assert body["pack_note"].endswith("pass fetch_bases=True to up to let it fetch them.")
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert "diff-tree" not in text and "<secret>" not in text


# ── 9. a detach of a host never reached ──


def test_core_says_nothing_was_made_in_the_words_the_app_names() -> None:
    made = _core("kiro_crew.apps.hosts_attach")
    if made is None or not hasattr(made, "NOTHING_MADE"):
        pytest.skip("this Kiro Crew does not say it")
    assert made.NOTHING_MADE == hosts_attach.NOTHING_MADE
    assert made._left_behind(False, [], made=False) == hosts_attach.NOTHING_MADE
    ui = (__import__("pathlib").Path(__file__).resolve().parents[1] / "ui" / "src" / "DevFleetPage.tsx").read_text(encoding="utf-8")
    # The page's toast after a detach is core's ``left_behind``, never a folder sentence of its own.
    assert "r.leftBehind].filter(Boolean)" in ui
