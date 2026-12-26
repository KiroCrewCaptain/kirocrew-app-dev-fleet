"""An existing machine attached over SSH, read the way Kiro Crew's ``ssh_attach`` lane gives it.

* One module per side holds every name (``backend/hosts_attach.py``, ``ui/src/devFleetAttach.ts``)
  and they agree.
* The overview reads an attached host's ``attach`` object and the attached limit apart from
  launched hosts.
* ``pod_host_ls`` lists an attached host with ``attached`` and its driver; ``pod_host_rm``
  detaches it and says the machine stays. Attaching from a chat is ``owner_actions``'.
* The contract tests hold every name to Kiro Crew's code (they skip on a Kiro Crew without it).
"""

from __future__ import annotations

import importlib
import importlib.util
import inspect
import re
from pathlib import Path
from typing import Any

import pytest

from backend import hosts_attach, hosts_seam, owner_actions
from test_dev_fleet_remote_pods import FakeHosts105, seam105  # noqa: F401 - fixtures
from test_dev_fleet_hosts import _host, _tool

ROOT = Path(__file__).resolve().parents[1]
UI = (ROOT / "ui" / "src" / "devFleetAttach.ts").read_text(encoding="utf-8")

#: The attach lane's row, as Kiro Crew's design gives it.
ATTACH_ROW = {
    "id": "ssh_attach", "kind": "ssh_attach", "label": "A machine you already have (SSH)", "short_label": "SSH",
    "pods": {"send": True, "open": True}, "carries_pods": True, "bills": False, "sizes": [], "default_size": "",
    "attach": {"notice": "A pod on this machine runs as {user} and can read and change that user's files, "
                         "and so can an agent that uses this host."},
    "removal": "detach",
}
EC2_ROW = {"id": "aws_ec2", "kind": "ec2", "label": "AWS EC2", "profile": {"kind": "aws_profile"}, "api_key_sign_in": True}


def _ts_list(name: str) -> list[str]:
    body = re.search(rf"export const {name} = \[(.*?)\]", UI, re.S)
    assert body, name
    return re.findall(r"'([^']+)'", body.group(1))


def _ts_const(name: str) -> str:
    m = re.search(rf"export const {name} = '([^']+)'", UI)
    assert m, name
    return m.group(1)


def test_the_page_and_the_backend_name_the_same_things() -> None:
    assert _ts_const("ATTACH_LANE") == hosts_attach.LANE
    assert _ts_const("ATTACH_ROUTE") == hosts_attach.ROUTE
    assert (_ts_const("ROW_ATTACH"), _ts_const("ROW_REMOVAL"), _ts_const("REMOVAL_DETACH")) == (
        hosts_attach.ROW_ATTACH, hosts_attach.ROW_REMOVAL, hosts_attach.REMOVAL_DETACH)
    for name in ("BODY_KEYS", "REFUSALS", "PREFLIGHT_ERRORS", "DRIVERS", "HOST_KEYS", "PREFLIGHT_KEYS", "LIMIT_KEYS"):
        assert tuple(_ts_list(name)) == getattr(hosts_attach, name), name
    assert "/check`" in UI and "/detach`" in UI and "clean, page_app" in UI
    assert hosts_attach.CHECK_ROUTE.endswith("/{job_id}/check") and hosts_attach.DETACH_ROUTE.endswith("/{job_id}/detach")


def test_the_page_sends_acknowledged_only_after_the_risk_line() -> None:
    """The dialog asks without ``acknowledged`` when the owner leaves the field (Kiro Crew
    answers ``not_acknowledged`` with the remote user); one Add host then sends it, only for
    the destination and port whose line is shown. The UI suite drives both calls."""
    dialog = (ROOT / "ui" / "src" / "DevFleetPageAttach.tsx").read_text(encoding="utf-8")
    assert "{ app: appName(), destination, page_app: appName() }" in UI and "if (acknowledged) body.acknowledged = true" in UI
    assert "attachHost(dest, portN, '', true, shown.notice)" in dialog and "attachHost(dest, portN, '', false)" in dialog
    assert "r.code === NOT_ACKNOWLEDGED" in dialog and "seen?.key === key ? seen : null" in dialog
    assert "fleet-attach-risk" in dialog


@pytest.fixture
def attached(seam105: FakeHosts105, monkeypatch: pytest.MonkeyPatch) -> FakeHosts105:  # noqa: F811
    async def providers() -> list[dict[str, Any]]:
        return [EC2_ROW, ATTACH_ROW]

    async def limits() -> dict[str, Any]:
        return {**await FakeHosts105.limits(seam105), "max_attached_per_app": 3, "attached": 1, "live": 1}

    monkeypatch.setattr(seam105, "providers", providers)
    monkeypatch.setattr(seam105, "limits", limits)
    seam105.hosts = [
        _host("a1b2c3d4e5f6", status="done", pods=["feat-a"]),
        _host("0f0f0f0f0f0f", status="done", provider_id="ssh_attach", profile="dev-box", region="", size_key="",
              expires_at=0, pods=[], removal="detach",
              attach={"port": 2222, "remote_user": "dev", "hostname": "dev-box.example", "host_key_checked": False,
                      "via_proxy": False, "attached_at": 1.0,
                      "preflight": {"ok": False, "code": "host_not_ready", "platform": "Linux", "arch": "x86_64",
                                    "driver": "bootstrap", "driver_reason": "no Kiro Crew there",
                                    "missing": ["Install Node.js 20 or newer.", "Install git 2.25 or newer."],
                                    "warnings": [], "checked_at": 1.0}}),
    ]
    return seam105


@pytest.mark.asyncio
async def test_the_overview_reads_an_attached_host_and_its_own_limit(attached: FakeHosts105) -> None:
    view = await hosts_seam.overview()
    rows = {p["id"]: p for p in view["providers"]}
    assert (rows["ssh_attach"]["attach"], rows["ssh_attach"]["removal"]) == (True, "detach")
    assert hosts_attach.notice_of(ATTACH_ROW).startswith("A pod on this machine runs as {user}")
    assert (rows["aws_ec2"]["attach"], rows["aws_ec2"]["removal"]) == (False, "delete")
    hosts = {h["id"]: h for h in view["hosts"]}
    a = hosts["0f0f0f0f0f0f"]
    assert a["attached"] is True and a["remote_user"] == "dev" and a["port"] == 2222 and a["host_key_checked"] is False
    assert a["preflight"]["driver"] == "bootstrap" and a["preflight"]["missing"][0] == "Install Node.js 20 or newer."
    assert a["preflight"]["code"] == "host_not_ready" and a["hostname"] == "dev-box.example"
    assert hosts["a1b2c3d4e5f6"]["attached"] is False and hosts["local"]["attached"] is False
    assert (view["limits"]["max_attached_per_app"], view["limits"]["attached"], view["limits"]["live"]) == (3, 1, 1)


@pytest.mark.asyncio
async def test_the_tools_name_an_attached_host(attached: FakeHosts105) -> None:
    text = await _tool("pod_host_ls")
    line = next(ln for ln in text.splitlines() if ln.startswith("  0f0f0f0f0f0f"))
    assert "attached" in line and "driver=bootstrap" in line and "not ready: Install Node.js 20 or newer." in line
    assert "size=" not in line and "removed automatically" not in line
    assert "ssh_attach (A machine you already have (SSH)): existing machines; attach one with pod_host_add destination=" in text
    assert "attached machines: 1 of 3" in text


@pytest.mark.asyncio
async def test_pod_host_rm_on_an_attached_host_asks_the_owner_and_detaches_nothing_itself(attached: FakeHosts105) -> None:
    """A detach stops the pods there: core keeps it for the owner (``host.detach``)."""
    text = await _tool("pod_host_rm", {"job_id": "0f0f0f0f0f0f"})
    assert text == owner_actions.no_seam_text("host.detach")
    assert not [c for c in attached.calls if c[0] == "remove"]
    text = await _tool("pod_host_rm", {"job_id": "a1b2c3d4e5f6"})
    assert "deletes the machine" in text or "is removed" in text


# ── the contract with Kiro Crew's code ──

_CORE_MODULES = (
    "kiro_crew.apps.hosts_attach", "kiro_crew.dashboard.handlers_hosts_attach", "kiro_crew.cloud.ssh_pod_transport",
    "kiro_crew.cloud.attach_engine", "kiro_crew.apps.hosts_sdk", "kiro_crew.cloud.host_pod_job",
)


def _core() -> dict[str, Any]:
    """Kiro Crew's attach modules by name, or a skip on a Kiro Crew without the owner routes."""
    found = {}
    for name in _CORE_MODULES:
        try:
            found[name] = importlib.import_module(name)
        except ImportError:
            pytest.skip(f"this Kiro Crew has no attach lane ({name} is missing)")
    return found


def test_the_routes_entries_lane_and_refusal_are_kiro_crews() -> None:
    core = _core()
    routes = core["kiro_crew.dashboard.handlers_hosts_attach"]
    assert (routes.ATTACHED_PATH, routes.CHECK_PATH, routes.DETACH_PATH) == (
        hosts_attach.ROUTE, hosts_attach.CHECK_ROUTE, hosts_attach.DETACH_ROUTE)
    assert tuple(routes.PAGE_ENTRIES) == hosts_attach.PAGE_ENTRIES
    assert core["kiro_crew.cloud.attach_engine"].ATTACH_PROVISIONER_ID == hosts_attach.LANE
    assert core["kiro_crew.apps.hosts_sdk"].ATTACH_ONLY == hosts_attach.ATTACH_ONLY
    assert routes.NOT_ACKNOWLEDGED in hosts_attach.REFUSALS and routes.NOT_THIS_APP in hosts_attach.REFUSALS


def test_a_lane_row_and_an_attached_hosts_facts_have_kiro_crews_keys() -> None:
    from types import SimpleNamespace

    sdk = _core()["kiro_crew.apps.hosts_sdk"]
    lane = SimpleNamespace(id="ssh_attach", kind="ssh_attach", label="SSH", attaches=True, pod_transport=())
    row = sdk.lane_row(lane, ["light"])
    assert hosts_attach.is_attach_row(row) and hosts_attach.removal_of(row) == "detach"
    assert "{user}" in hosts_attach.notice_of(row) and row["sizes"] == []
    job = SimpleNamespace(profile="dev@box", attach={"port": 22, "user": "dev", "preflight": {"ok": True}})
    facts = sdk._attach_view(job)
    # An older Kiro Crew sends no ``destination``; the rest is the same, in the same order.
    # Before the pods' key there are no ``key_*`` keys; before the fix round no ``destination``.
    assert tuple(facts) in (hosts_attach.HOST_KEYS, hosts_attach.HOST_KEYS[:8], hosts_attach.HOST_KEYS[1:8])
    view = hosts_attach.host_fields({"provider_id": "ssh_attach", "removal": "detach", "attach": facts}, row)
    assert (view["attached"], view["remote_user"], view["port"], view["preflight"]["ok"]) == (True, "dev", 22, True)
    if "destination" in facts:
        assert view["destination"] == "dev@box"


#: Where a Kiro Crew with the owner action seam moved the attach route's body: read too
#: when present.
_MOVED_ATTACH_MODULES = ("kiro_crew.owner_actions.kinds_hosts", "kiro_crew.owner_actions.request_kinds")


def test_every_name_is_one_kiro_crews_attach_code_uses() -> None:
    modules = list(_core().values())
    for name in _MOVED_ATTACH_MODULES:
        try:
            modules.append(importlib.import_module(name))
        except ImportError:
            pass
    source = "\n".join(inspect.getsource(m) for m in modules)
    names = [*hosts_attach.BODY_KEYS, *hosts_attach.REFUSALS, *hosts_attach.PREFLIGHT_ERRORS, *hosts_attach.DRIVERS,
             *hosts_attach.HOST_KEYS, *hosts_attach.PREFLIGHT_KEYS, *hosts_attach.LIMIT_KEYS,
             *hosts_attach.NOTICE_KEYS, *hosts_attach.DETACH_KEYS, hosts_attach.NOTICE]
    if "key_notice_id" not in source:
        # A Kiro Crew before the pods' key on an attached host and the owner action seam.
        later = ("pod_key_not_used", "owner_must_read", "key_acknowledged", "key_delivered",
                 "key_remove_pending", "key_remove_error", "key_left")
        names = [n for n in names if n not in later]
    if "notice_id" not in source:
        # A Kiro Crew before the sentences' ids (``notice_id``, ``notice_params``): the app reads
        # them by presence, so they are not asked of it.
        names = [n for n in names if n not in ("notice_id", "notice_params")]
    missing = [n for n in names if f'"{n}"' not in source and f"'{n}'" not in source and n not in source]
    assert missing == [], f"names Kiro Crew's attach code does not use: {missing}"


def test_removal_comes_from_kiro_crew_never_from_the_lane_id() -> None:
    """The host's own ``removal``, else its lane row's; a Kiro Crew without the lane says
    neither and every host reads ``delete``, as before."""
    on_lane = {"provider_id": "ssh_attach"}
    assert hosts_attach.host_fields(on_lane, None) == {"attached": False, "removal": "delete"}
    assert hosts_attach.host_fields(on_lane, ATTACH_ROW)["removal"] == "detach"
    assert hosts_attach.host_fields({**on_lane, "removal": "delete"}, ATTACH_ROW) == {"attached": False, "removal": "delete"}
    assert hosts_attach.host_fields({"provider_id": "other", "removal": "detach"}, EC2_ROW)["attached"] is True
    assert hosts_attach.host_fields({"provider_id": "aws_ec2"}, EC2_ROW) == {"attached": False, "removal": "delete"}


@pytest.mark.asyncio
async def test_the_overview_keeps_every_host_delete_on_a_kiro_crew_without_the_lane(seam105: FakeHosts105) -> None:  # noqa: F811
    view = await hosts_seam.overview()
    assert [h["removal"] for h in view["hosts"] if h["id"] != "local"] == ["delete"] * (len(view["hosts"]) - 1)
    assert all(p["attach"] is False and p["removal"] == "delete" for p in view["providers"])


@pytest.mark.asyncio
async def test_a_launch_on_the_attach_lane_says_to_name_the_machine(attached: FakeHosts105, monkeypatch: pytest.MonkeyPatch) -> None:
    async def launch(body: dict[str, Any]) -> dict[str, Any]:
        raise hosts_seam.HostCallError("attach_only", hosts_seam.text("attach_only"))

    monkeypatch.setattr(hosts_seam, "launch", launch)
    text = await _tool("pod_host_add", {"provider": "ssh_attach", "size": "light"})
    assert text == "Error: host add failed [attach_only]: " + hosts_seam.text("attach_only")
    assert "Name the machine with destination." in text


#: One phrase each level's own file is the first to say, by the name this app gates on.
_LEVEL_MARKS = {
    "hosts": "permissions.hosts",
    "hosts.pod": "ctx.hosts.pod",
    "pods.cli": "ctx.pods.cli",
    "hosts.pod.fetch_bases": "fetch_bases",
    "hosts.lane_rows": "pods_offered",
    "hosts.attach": "ssh_attach",
    "owner_actions": "ctx.owner_actions",
    "hosts.attach_key": "key_notice_id",
    "require_owner.host_only": "host_only=True",
    "live_target.restore": "/api/gateway/live-target/restore",
}

#: What the gate on each name reads besides its own mark: ``hosts`` opens with the
#: saved key's sign-in, the last of the three levels hosts need.
_GATE_MARKS = {"hosts": "api_key_sign_in"}


def test_the_levels_this_app_names_are_the_ones_kiro_crew_publishes() -> None:
    """Each name's level is the first of Kiro Crew's level files that says what the name
    adds: one off (a level main took, a renumber) fails here."""
    from backend import _host

    assert set(_LEVEL_MARKS) == set(_host.OPTIONAL_SEAM_LEVELS)
    core = importlib.util.find_spec("kiro_crew")
    folder = Path(core.origin).parent / "apps" / "sdk_levels" if core and core.origin else None
    if folder is None or not folder.is_dir():
        pytest.skip("this Kiro Crew publishes no level files")
    files = sorted((int(f.stem), f.read_text(encoding="utf-8")) for f in folder.glob("*.txt") if f.stem.isdigit())
    top = files[-1][0]
    marks = {**_LEVEL_MARKS, **_GATE_MARKS}
    first = {name: next((n for n, text in files if mark in text), None) for name, mark in marks.items()}
    for name, level in _host.OPTIONAL_SEAM_LEVELS.items():
        if level > top:
            # Not published by this Kiro Crew yet: no file says it, so the gate stays shut.
            assert first[name] is None, name
        else:
            assert first[name] == level, name
    assert _host.OPTIONAL_SEAM_LEVELS["hosts"] > 104


# ── a host that cannot run pods; an attached host's sign-in ──

#: An attached host as Kiro Crew's ``host_view`` builds it: no steps, and the launch record's
#: default sign-in fields (``device_code``, never detected), which mean nothing here.
CORE_ATTACHED = {"status": "done", "provider_id": "ssh_attach", "profile": "dev-box", "region": "", "size_key": "",
                 "expires_at": 0, "steps": [], "sign_in": "device_code", "signed_in": False, "signin_skipped": False,
                 "awaiting_owner_signin": False, "removal": "detach", "pods_offered": {"send": True, "open": True}}


def _attached(job: str, preflight: dict[str, Any], **kw: Any) -> dict[str, Any]:
    facts = {"port": 0, "remote_user": "dev", "hostname": "h", "host_key_checked": True,
             "via_proxy": False, "attached_at": 1.0, "preflight": preflight}
    return _host(job, **{**CORE_ATTACHED, "attach": facts}, **kw)


NONE_PREFLIGHT = {"ok": False, "code": "host_not_ready", "platform": "Linux", "driver": "none",
                  "driver_reason": "no Kiro Crew is installed for this user, and there is no Python 3.12 or newer",
                  "missing": ["Install Python 3.12 or newer, or a Kiro Crew with the pod verbs and the systemd runner."]}
OK_PREFLIGHT = {"ok": True, "code": "", "platform": "Linux", "arch": "x86_64", "driver": "installed", "missing": []}


@pytest.fixture
def three(seam105: FakeHosts105, monkeypatch: pytest.MonkeyPatch) -> FakeHosts105:  # noqa: F811
    async def providers() -> list[dict[str, Any]]:
        return [EC2_ROW, ATTACH_ROW]

    monkeypatch.setattr(seam105, "providers", providers)
    seam105.hosts = [
        _attached("aaaaaaaaaaaa", OK_PREFLIGHT),
        _attached("bbbbbbbbbbbb", NONE_PREFLIGHT),
        _host("cccccccccccc", status="done", pods_offered=False),
        _host("dddddddddddd", status="done", signed_in=False, sign_in="device_code", signin_skipped=False,
              steps=[{"key": "signin", "label": "Sign in", "state": "skipped"}]),
    ]
    return seam105


@pytest.mark.asyncio
async def test_an_attached_host_has_no_sign_in_state_and_a_launch_keeps_its_code(three: FakeHosts105) -> None:
    hosts = {h["id"]: h for h in (await hosts_seam.overview())["hosts"]}
    for job in ("aaaaaaaaaaaa", "bbbbbbbbbbbb"):
        h = hosts[job]
        assert (h["signs_in"], h["signin_lapsed"], h["awaiting_owner_signin"], h["signed_in"], h["sign_in"]) == (
            False, False, False, None, ""), job
    lapsed = hosts["dddddddddddd"]
    assert (lapsed["signs_in"], lapsed["signin_lapsed"], lapsed["signed_in"]) == (True, True, False)


@pytest.mark.asyncio
async def test_the_host_view_says_why_a_host_takes_no_pod_from_kiro_crews_keys(three: FakeHosts105) -> None:
    hosts = {h["id"]: h for h in (await hosts_seam.overview())["hosts"]}
    assert hosts["aaaaaaaaaaaa"]["pods_refusal"] == ""
    assert hosts["bbbbbbbbbbbb"]["pods_refusal"] == (
        "This host cannot run pods yet: Install Python 3.12 or newer, or a Kiro Crew with the pod verbs and the systemd runner.")
    assert hosts["cccccccccccc"]["pods_refusal"] == "This host's lane carries no pods."
    assert hosts["local"].get("pods_refusal", "") == ""
    line = next(ln for ln in (await _tool("pod_host_ls")).splitlines() if ln.startswith("  bbbbbbbbbbbb"))
    assert "driver=none (no Kiro Crew is installed" in line


@pytest.mark.asyncio
async def test_pod_up_on_a_host_that_cannot_run_pods_answers_one_line_and_sends_nothing(
    three: FakeHosts105, monkeypatch: pytest.MonkeyPatch
) -> None:
    from test_dev_fleet_remote_pods import worktree  # noqa: F401

    from backend import remote_pods

    async def _find(name: str) -> tuple[dict | None, str | None]:
        return {"path": "/wt", "name": name}, None

    async def _trusted(name: str) -> None:
        return None

    monkeypatch.setattr(remote_pods.repository, "_find_worktree", _find)
    monkeypatch.setattr(remote_pods.pod_trust, "start_refusal", _trusted)
    monkeypatch.setattr("backend.agent_pod_api.host_exec_granted", lambda: True)
    text = await _tool("pod_up", {"worktree": "feat-a", "host": "bbbbbbbbbbbb"})
    assert text.count("\n") == 0 and "This host cannot run pods yet: Install Python 3.12" in text
    assert not [c for c in three.calls if c[0] == "pod"]


def test_driver_unsupported_reads_as_its_own_sentence() -> None:
    from backend import remote_pods

    state = remote_pods._pod_state({"status": "down", "phase": "failed", "error": "driver_unsupported: no Python 3.12 or newer here"})
    assert state["error"] == (hosts_seam.text("driver_unsupported") + " (no Python 3.12 or newer here)")
    assert hosts_seam.text("driver_unsupported").startswith("This host cannot run a pod:")


@pytest.mark.asyncio
async def test_an_attached_host_is_named_by_its_label_else_its_destination(seam105: FakeHosts105, monkeypatch) -> None:  # noqa: F811
    async def providers() -> list[dict[str, Any]]:
        return [EC2_ROW, ATTACH_ROW]

    monkeypatch.setattr(seam105, "providers", providers)
    seam105.hosts = [
        _attached("905bbc4f048b", OK_PREFLIGHT, label=""),  # profile holds the destination
        _attached("111111111111", OK_PREFLIGHT, label="lab box"),
        {**_attached("222222222222", OK_PREFLIGHT, label=""), "destination": "dev@lab.example", "profile": ""},
        {**_attached("333333333333", OK_PREFLIGHT, label=""), "profile": ""},
    ]
    names = {h["id"]: h["name"] for h in (await hosts_seam.overview())["hosts"]}
    assert names["905bbc4f048b"] == "dev-box" and names["111111111111"] == "lab box"
    assert names["222222222222"] == "dev@lab.example" and names["333333333333"] == "333333333333"
    line = next(ln for ln in (await _tool("pod_host_ls")).splitlines() if ln.startswith("  905bbc4f048b"))
    assert line.startswith("  905bbc4f048b  dev-box  attached")
