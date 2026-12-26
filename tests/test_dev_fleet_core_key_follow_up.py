"""Kiro Crew's follow-up to the owner actions and the pods' key on an attached host.

The names are read from the core under test where it has them (the contract tests skip
elsewhere); the app's own fallbacks run on every core.

* The install card's classes are core's ``disclosed()`` rows: ``low``, ``high``,
  ``owner_types``, ``no_question``; nothing reads ``owner_only``. No app text says a mode
  still asks.
* ``host.sign_in_code`` takes ``renew``; ``host.check`` takes ``acknowledged``.
* ``ctx.hosts.remove`` of an attached host carries ``left_behind`` and ``key_left``.
* The two risk sentences, the key's three sign-in codes, its errors, a pending removal.
* A remote ``pod_api`` HEAD answers the status and no body.
"""

from __future__ import annotations

import importlib
import json
import re
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from test_dev_fleet_attach import ATTACH_ROW, attached  # noqa: F401 - fixture
from test_dev_fleet_hosts import _Refused, _tool
from test_dev_fleet_owner_actions import _call, seam, FakeSeam  # noqa: F401 - fixture
from test_dev_fleet_remote_pods import JOB, FakeHosts105, _up_answers, seam105, worktree  # noqa: F401 - fixtures

from backend import _host, hosts_attach, hosts_seam, owner_actions, remote_pods

ROOT = Path(__file__).resolve().parents[1]
ATTACHED_JOB = "0f0f0f0f0f0f"
NOTICE = "A pod there runs as {user} and can read and change that user's files."
KEY_NOTICE = "A pod there runs as {user}, can read and change that user's files, and receives the pods' Kiro API key."
NOTHING_MADE = "Nothing was made on the host: this product never reached it."
KEY_LEFT = ("The pods' Kiro API key may still be on the host, in ~/kirocrew-host-pods/crew/.env: "
            "delete that file there.")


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


@pytest.fixture(autouse=True)
def _pods_key_level(monkeypatch: pytest.MonkeyPatch) -> None:
    """These tests drive the pods' key on an attached host, which a Kiro Crew from
    ``hosts.attach_key`` on sends: its gate is opened here for the fakes."""
    monkeypatch.setitem(_host.OPTIONAL_SEAM_LEVELS, "hosts.attach_key", _host.OPTIONAL_SEAM_LEVELS["hosts"])


# ── the install card and the approval modes ──


def test_the_install_cards_classes_are_cores_own() -> None:
    module = "kiro_crew.apps.owner_actions_manifest" if _core("kiro_crew.apps.owner_actions_manifest") else "kiro_crew.apps.manifest_owner_actions"
    disclosed = _need(module, "disclosed")
    _need("kiro_crew.owner_actions.modes", "OWNER_TYPES")
    from kiro_crew.apps.manifest import AppManifest

    rows = {r["kind"]: r["risk"] for r in disclosed(AppManifest.from_dict(json.loads((ROOT / "app.json").read_text())))}
    assert "owner_only" not in rows.values()
    assert (rows["host.attach"], rows["host.forget"], rows["pod_sign_in.set_key"]) == ("high", "high", "owner_types")
    assert (rows["host.check"], rows["host.sign_in_code"]) == ("no_question", "no_question")
    assert {rows[k] for k in owner_actions.OWN} <= {"low", "high"}
    assert {k: rows[k] for k in owner_actions.OWN} == {k: v.risk for k, v in owner_actions.OWN.items()}


#: Text that would say a chat's approval mode still asks for something.
_MODE_ASKS = re.compile(r"(YOLO|Trust all tools|owner_only)[^.]{0,80}\b(asks?|always)\b", re.IGNORECASE)


def test_no_app_text_says_a_mode_still_asks() -> None:
    texts = [
        (ROOT / "app.json").read_text(encoding="utf-8"),
        (ROOT / "ui" / "i18n" / "en.json").read_text(encoding="utf-8"),
        owner_actions.READING,
        *(p.read_text(encoding="utf-8") for p in (ROOT / "backend").glob("*.py")),
    ]
    assert [m.group(0) for t in texts for m in _MODE_ASKS.finditer(t)] == []
    assert _MODE_ASKS.search("under Trust all tools it still asks")


# ── host.sign_in_code with renew, host.check with acknowledged ──


@pytest.mark.asyncio
async def test_the_key_acknowledgment_is_a_check_core_asks_for(attached: FakeHosts105, seam: FakeSeam) -> None:  # noqa: F811
    body = await _call("pod_host_ls", {"action": "check", "job_id": ATTACHED_JOB, "acknowledged": True})
    assert body["owner_action"] == {"kind": "host.check", "args": {"job_id": ATTACHED_JOB, "acknowledged": True}, "wait": True}
    body = await _call("pod_host_ls", {"action": "check", "job_id": ATTACHED_JOB})
    assert body["owner_action"]["args"] == {"job_id": ATTACHED_JOB}


def test_core_takes_renew_and_acknowledged_as_the_tools_send_them() -> None:
    kinds = _need("kiro_crew.owner_actions.request_kinds", "REQUEST_KINDS")
    assert kinds["host.sign_in_code"].clean({"job_id": "a1b2c3d4e5f6", "renew": True})["renew"] is True
    assert kinds["host.check"].clean({"job_id": ATTACHED_JOB, "acknowledged": True})["acknowledged"] is True


def test_the_tools_declare_what_they_send() -> None:
    tools = {t["name"]: t for t in json.loads((ROOT / "app.json").read_text())["agentTools"]["tools"]}
    props = tools["pod_host_ls"]["inputSchema"]["properties"]
    assert props["acknowledged"]["type"] == "boolean"
    assert "renewed on the page" not in props["action"]["description"]
    assert len(tools) == 16


# ── the plain detach says core's sentences ──


@pytest.mark.asyncio
@pytest.mark.parametrize("left,key_left", [
    (NOTHING_MADE, False),
    (f"~/kirocrew-host-pods stays on the host. {KEY_LEFT}", True),
])
async def test_the_plain_detach_says_cores_left_behind(
    attached: FakeHosts105, monkeypatch: pytest.MonkeyPatch, left: str, key_left: bool  # noqa: F811
) -> None:
    row = next(h for h in attached.hosts if h["job_id"] == ATTACHED_JOB)

    async def remove(job_id: str) -> dict[str, Any]:
        attached.calls.append(("remove", (job_id,), {}))
        return {**row, "removed_at": 2.0, "left_behind": left, "key_left": key_left, "cleaned": False,
                "pods_stopped": [], "pods_left": []}

    monkeypatch.setattr(attached, "remove", remove)
    text = await _tool("pod_host_rm", {"job_id": ATTACHED_JOB})
    assert text == f"Host {ATTACHED_JOB} is detached: Dev Fleet forgets it here, and the machine stays. {left}"


def test_core_names_the_detach_facts_and_its_sentences() -> None:
    facts = _need("kiro_crew.apps.hosts_sdk", "DETACH_FACTS")
    hattach = _core("kiro_crew.apps.hosts_attach")
    assert set(facts) | {"key_left"} == {"left_behind", "key_left", "cleaned", "pods_stopped", "pods_left"}
    assert set(facts) <= set(hosts_attach.DETACH_KEYS)
    assert hattach.NOTHING_MADE == NOTHING_MADE
    assert hosts_seam.detach_facts({"left_behind": NOTHING_MADE})["left_behind"] == NOTHING_MADE
    # The pods' key on an attached host and its sentences' ids come with a later Kiro Crew.
    _need("kiro_crew.cloud.attach_engine", "ATTACH_KEY_NOTICE_ID")
    assert hattach.KEY_LEFT == KEY_LEFT
    assert hosts_seam.detach_facts({"job_id": "x"}) is None


# ── the two risk sentences ──


def test_the_lane_carries_both_sentences_and_the_host_its_own() -> None:
    row = {**ATTACH_ROW, "attach": {"notice": NOTICE, "key_notice": KEY_NOTICE}}
    assert (hosts_attach.notice_of(row), hosts_attach.key_notice_of(row)) == (NOTICE, KEY_NOTICE)
    fields = hosts_attach.key_fields({"remote_user": "dev", "key_acknowledged": False}, row)
    assert fields["key_notice"] == KEY_NOTICE.replace("{user}", "dev") and fields["key_acknowledged"] is False
    assert hosts_attach.key_fields({}, row)["key_notice"].startswith("A pod there runs as the ssh user,")
    older = hosts_attach.key_fields({}, ATTACH_ROW)
    assert older == {"key_acknowledged": None, "key_delivered": None, "key_remove_pending": False,
                     "key_remove_error": "", "key_notice": "", "key_notice_id": "", "notice_params": {"user": "the ssh user"}}


def test_cores_sentences_and_lane_row_are_the_ones_read() -> None:
    _need("kiro_crew.cloud.attach_engine", "ATTACH_KEY_NOTICE")
    ae = importlib.import_module("kiro_crew.cloud.attach_engine")
    assert (ae.ATTACH_NOTICE, ae.ATTACH_KEY_NOTICE) == (NOTICE, KEY_NOTICE)
    sdk = importlib.import_module("kiro_crew.apps.hosts_sdk")
    lane = SimpleNamespace(id="ssh_attach", kind="ssh_attach", label="SSH", attaches=True, pod_transport=())
    row = sdk.lane_row(lane, [])
    assert (hosts_attach.notice_of(row), hosts_attach.key_notice_of(row)) == (NOTICE, KEY_NOTICE)
    assert hosts_attach.NO_USER == "the ssh user"
    ui = (ROOT / "ui" / "src" / "devFleetAttach.ts").read_text(encoding="utf-8")
    assert f"export const NO_USER = '{hosts_attach.NO_USER}'" in ui


@pytest.mark.asyncio
async def test_the_overview_names_both_sentences(attached: FakeHosts105, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    async def providers() -> list[dict[str, Any]]:
        return [{**ATTACH_ROW, "attach": {"notice": NOTICE, "key_notice": KEY_NOTICE}}]

    monkeypatch.setattr(attached, "providers", providers)
    row = next(h for h in attached.hosts if h["job_id"] == ATTACHED_JOB)
    row["attach"].update(key_acknowledged=False, key_remove_pending=True, key_remove_error="the host did not answer")
    view = await hosts_seam.overview()
    lane = next(p for p in view["providers"] if p["id"] == "ssh_attach")
    assert (lane["notice"], lane["key_notice"]) == (NOTICE, KEY_NOTICE)
    host = next(h for h in view["hosts"] if h["job_id"] == ATTACHED_JOB)
    assert host["key_notice"] == KEY_NOTICE.replace("{user}", "dev")
    assert (host["key_acknowledged"], host["key_remove_pending"], host["key_remove_error"]) == (False, True, "the host did not answer")
    line = next(ln for ln in (await _tool("pod_host_ls")).splitlines() if ln.startswith(f"  {ATTACHED_JOB}"))
    assert "the pods' Kiro API key is still to be removed from it (the host did not answer)" in line


# ── the up answer and the status ──


def test_the_keys_three_codes_and_its_errors_are_cores() -> None:
    _need("kiro_crew.apps.host_pods_key", "KEY_PENDING")
    hpk = importlib.import_module("kiro_crew.apps.host_pods_key")
    job_key = importlib.import_module("kiro_crew.cloud.host_pod_job_key")
    assert hosts_attach.SIGN_IN_CODES == (hpk.KEY_PENDING, hpk.KEY_NOT_ACKNOWLEDGED, hpk.KEY_NOT_CARRIED)
    assert hosts_attach.KEY_REMOVE_FAILED == hpk.KEY_REMOVE_FAILED
    core_errors = {getattr(job_key, n) for n in ("WAIT_TIMED_OUT", "NOT_WAITING", "NOT_CONFINED", "PYTHON_UNUSABLE",
                                                 "PACK_REFUSED", "SAVE_FAILED", "KEY_BUSY", "KEY_REMOVED")}
    assert set(hosts_attach.KEY_ERRORS) == core_errors


@pytest.mark.asyncio
@pytest.mark.parametrize("code,delivered", [("pod_key_pending", False), ("pod_key_not_acknowledged", False),
                                            ("pod_key_not_carried", False), ("", True)])
async def test_an_up_shows_cores_sentence_for_each_code(
    seam105: FakeHosts105, worktree: dict, monkeypatch: pytest.MonkeyPatch, code: str, delivered: bool  # noqa: F811
) -> None:
    note = f"core's sentence for {code or 'delivered'}"
    _up_answers(seam105, monkeypatch, mode="bundle", pack="thin", sent_bytes=9, pack_note="", timings={},
                key_delivered=delivered, sign_in_code=code, sign_in_note=note)
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert f"Sign-in: {note}" in text
    assert ("pod_host_ls action=check acknowledged=true" in text) is (code == "pod_key_not_acknowledged")


@pytest.mark.asyncio
async def test_a_pod_waiting_for_its_key_is_on_its_way_and_a_lost_key_is_said(seam105: FakeHosts105, monkeypatch) -> None:  # noqa: F811
    answer: dict[str, Any] = {"phase": "key_wait", "key_delivered": False, "sign_in_code": "pod_key_pending",
                              "sign_in_note": "goes sealed", "key_error": ""}

    async def pod(job_id: str, verb: str, name: str, **kw: Any) -> dict[str, Any]:
        return {"job_id": job_id, "name": name, "commit": "a" * 40, "job_running": True, "error": "", "log_tail": "",
                "status": "down", "port": 0, "health": 0, "phase_since": 1.0, **answer}

    monkeypatch.setattr(seam105, "pod", pod)
    state = await remote_pods.verb(JOB, "feat-a", "status")
    assert state["in_flight"] is True and state["sign_in_code"] == "pod_key_pending"
    answer.update(phase="up", status="up", sign_in_code="pod_key_not_carried", sign_in_note="signed out",
                  key_error="key_wait_timed_out")
    text = await _tool("pod_status", {"worktree": "feat-a", "host": JOB})
    assert "Sign-in: signed out" in text and "did not arrive [key_wait_timed_out]" in text


@pytest.mark.asyncio
async def test_a_failed_key_removal_refuses_the_up_in_cores_sentence(seam105: FakeHosts105, worktree: dict, monkeypatch) -> None:  # noqa: F811
    detail = "The pods' key could not be removed from this host (no answer); nothing was started. Check the host, then try again."

    async def pod(job_id: str, verb: str, name: str, **kw: Any) -> Any:
        raise _Refused(hosts_attach.KEY_REMOVE_FAILED, detail)

    monkeypatch.setattr(seam105, "pod", pod)
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert text == f"Error: pod up 'feat-a' on host {JOB} failed [pod_key_remove_failed]: {detail}"


# ── a remote HEAD ──


@pytest.mark.asyncio
async def test_a_remote_head_answers_the_status_and_no_body(seam105: FakeHosts105, monkeypatch) -> None:  # noqa: F811
    async def pod_api(job_id: str, name: str, method: str, path: str, body: Any = None) -> dict[str, Any]:
        return {"status": 204, "body": "a body a HEAD never has"}

    monkeypatch.setattr(seam105, "pod_api", pod_api)
    assert (await remote_pods.api(JOB, "feat-a", "HEAD", "/api/health"))["body"] == ""
    text = await _tool("pod_api", {"worktree": "feat-a", "host": JOB, "method": "HEAD", "path": "/api/health"})
    assert text == f"Pod `feat-a` on host {JOB} answered HEAD /api/health: HTTP 204 (HEAD: no body)"
    assert (await remote_pods.api(JOB, "feat-a", "GET", "/api/health"))["body"] == "a body a HEAD never has"


def test_levels_are_read_by_name_never_by_number() -> None:
    """No module compares the context's level with a bare number: every gate names its seam."""
    pattern = re.compile(r"sdk_level\([^)]*\)\s*[<>]=?\s*\d|level\s*=\s*1\d\d\b")
    hits = [f"{p.name}: {m.group(0)}" for p in (ROOT / "backend").glob("*.py") for m in pattern.finditer(p.read_text())]
    assert hits == []
    assert min(_host.OPTIONAL_SEAM_LEVELS.values()) == _host.OPTIONAL_SEAM_LEVELS["pods.cli"] == 107


# ── the risk sentence by its id ──


def _catalog(locale: str) -> dict[str, Any]:
    return json.loads((ROOT / "ui" / "i18n" / f"{locale}.json").read_text(encoding="utf-8"))


def test_the_apps_english_for_each_id_is_cores_sentence() -> None:
    _need("kiro_crew.cloud.attach_engine", "ATTACH_NOTICE_ID")
    ae = importlib.import_module("kiro_crew.cloud.attach_engine")
    assert (ae.ATTACH_NOTICE_ID, ae.ATTACH_KEY_NOTICE_ID) == hosts_attach.NOTICE_IDS
    mine = _catalog("en")["pages"]["coreNotices"]
    assert mine == {
        ae.ATTACH_NOTICE_ID: ae.ATTACH_NOTICE.replace("{user}", "{{user}}"),
        ae.ATTACH_KEY_NOTICE_ID: ae.ATTACH_KEY_NOTICE.replace("{user}", "{{user}}"),
    }
    assert ae.notice_view("dev", key=True) == {
        "notice": ae.ATTACH_KEY_NOTICE.replace("{user}", "dev"), "notice_id": "attach_key_notice",
        "notice_params": {"user": "dev"}}


def test_every_locale_carries_both_sentences_with_the_user() -> None:
    for path in sorted((ROOT / "ui" / "i18n").glob("*.json")):
        notices = _catalog(path.stem)["pages"]["coreNotices"]
        assert set(notices) == set(hosts_attach.NOTICE_IDS), path.name
        assert all("{{user}}" in text for text in notices.values()), path.name
    ui = (ROOT / "ui" / "src" / "devFleetAttach.ts").read_text(encoding="utf-8")
    for notice_id in hosts_attach.NOTICE_IDS:
        assert f"{notice_id}: 'pages.coreNotices.{notice_id}'" in ui


def test_the_lane_and_the_host_name_the_ids() -> None:
    row = {**ATTACH_ROW, "attach": {"notice": NOTICE, "key_notice": KEY_NOTICE, "notice_id": "attach_notice",
                                    "key_notice_id": "attach_key_notice"}}
    assert (hosts_attach.notice_id_of(row, key=False), hosts_attach.notice_id_of(row, key=True)) == (
        "attach_notice", "attach_key_notice")
    fields = hosts_attach.key_fields({"remote_user": "dev"}, row)
    assert (fields["key_notice_id"], fields["notice_params"]) == ("attach_key_notice", {"user": "dev"})
    # A Kiro Crew before the ids: no id, and the page shows the English as before.
    assert hosts_attach.notice_id_of(ATTACH_ROW, key=True) == ""
    assert hosts_attach.notice_id_of({"attach": {"key_notice_id": "made_up"}}, key=True) == ""


def test_cores_lane_row_carries_the_ids() -> None:
    _need("kiro_crew.cloud.attach_engine", "ATTACH_NOTICE_ID")
    sdk = importlib.import_module("kiro_crew.apps.hosts_sdk")
    lane = SimpleNamespace(id="ssh_attach", kind="ssh_attach", label="SSH", attaches=True, pod_transport=())
    row = sdk.lane_row(lane, [])
    assert (hosts_attach.notice_id_of(row, key=False), hosts_attach.notice_id_of(row, key=True)) == hosts_attach.NOTICE_IDS


def test_the_tools_acknowledgment_sends_no_id_core_adds_it() -> None:
    """``host.check``'s arguments are ``{job_id, acknowledged, for_app?}``: Kiro Crew adds the
    key sentence's id itself when the owner's yes performs it, and refuses one in the args."""
    kinds = _need("kiro_crew.owner_actions.request_kinds", "REQUEST_KINDS")
    check = kinds["host.check"]
    with pytest.raises(Exception) as refused:
        check.clean({"job_id": ATTACHED_JOB, "acknowledged": True, "notice_id": "attach_key_notice"})
    assert getattr(refused.value, "code", "") == "invalid_argument"
    if not hasattr(importlib.import_module("kiro_crew.cloud.attach_engine"), "ATTACH_NOTICE_ID"):
        pytest.skip("this Kiro Crew acknowledges by the sentence, not by its id")
    performed = check.perform_args({"job_id": ATTACHED_JOB, "acknowledged": True}, {}, "dev-fleet")
    assert performed.get("notice_id") == "attach_key_notice"


def test_a_teammates_answer_is_named_by_cores_code() -> None:
    _need("kiro_crew.owner_actions.kinds_hosts", "OWNER_MUST_READ")
    kh = importlib.import_module("kiro_crew.owner_actions.kinds_hosts")
    assert kh.OWNER_MUST_READ == hosts_attach.OWNER_MUST_READ
    ui = (ROOT / "ui" / "src" / "devFleetAttach.ts").read_text(encoding="utf-8")
    assert f"export const OWNER_MUST_READ = '{hosts_attach.OWNER_MUST_READ}'" in ui
