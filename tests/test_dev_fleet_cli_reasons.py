"""Captured CLI output relayed as a reason, and what a remote pod's reads say.

* ``cli_text``: logger records are dropped by their shape; the CLI's own ``pod:`` refusal
  starts the reason; the page's sentence is its first;
* each site that relays captured output as a reason applies it: the pod CLI's failure,
  the fleet's "could not read the pods", the relay's refusal, a host call's detail, a
  remote pod's error, and every tool's error line (the whole text, minus logger records);
  text made only of logger records reads as each site's own sentence naming what
  failed, never as the records (``cli_text.relayed``);
* ``git_failed`` relays core's reason with no remedy about the worktree's state (F6);
* ``pod_api`` never presents a read with no HTTP status as the pod's answer (F3);
* a remote pod whose phase does not move reads "may be stuck", and a liveness verdict
  reads failed with its reason (F2).
"""

from __future__ import annotations

import time
from typing import Any

import pytest
from test_dev_fleet_hosts import _Failed, _Refused, _tool
from test_dev_fleet_remote_pods import JOB, FakeHosts105, seam105, worktree  # noqa: F401 - fixtures

from backend import agent_pod_api, agent_tools, cli_text, hosts_seam, pod_cli, pointer_broker, remote_pods

RAW = "\n".join([
    "2026-12-21 01:10:02,331 WARNING kiro_crew.config.loader: Config: unrecognized keys in config.json: foo",
    "2026-12-21 01:10:02,332 WARNING kiro_crew.config.loader: Config: unrecognized keys in config.local.json: bar",
    "pod: cannot reach the user service manager from here. Pods need a running systemd user instance.",
    "Raw systemctl error: Failed to connect to bus: No medium found",
])


@pytest.mark.parametrize("line", [
    "2026-12-21 01:10:02,331 WARNING kiro_crew.config.loader: Config: unrecognized keys",
    "2026-12-21T01:10:02Z ERROR kiro_crew.pod: boom",
    "[2026-12-21 01:10:02] INFO app.thing: started",
    "WARNING kiro_crew.config.loader: Config: unrecognized keys",
    "WARNING:root:something",
    "2026-12-21 01:10:02,331 - kiro_crew.x - WARNING - text",
])
def test_a_logger_record_is_known_by_its_shape(line: str) -> None:
    assert cli_text.is_log_record(line)


@pytest.mark.parametrize("line", [
    "pod: cannot start the pod",
    "Raw systemctl error: Failed to connect to bus",
    "Error: pod up failed",
    "the gateway's pod relay answered HTTP 403: App cannot call it yet.",
])
def test_a_reason_line_is_kept(line: str) -> None:
    assert not cli_text.is_log_record(line)


def test_the_reason_starts_at_the_refusal_and_has_no_logger_line() -> None:
    got = cli_text.reason(RAW)
    assert got.startswith("pod: cannot reach the user service manager from here.")
    assert "Raw systemctl error" in got
    assert "WARNING" not in got and "kiro_crew.config.loader" not in got
    assert cli_text.first_sentence(RAW) == "cannot reach the user service manager from here."
    assert cli_text.reason(None) == "" and cli_text.first_sentence("") == ""


#: Captured text with nothing in it but logger records.
ONLY_LOGS = "\n".join([
    "2026-12-21 01:10:02,331 WARNING kiro_crew.config.loader: Config: unrecognized keys in config.json: foo",
    "2026-12-21 01:10:02,332 INFO kiro_crew.cloud: probe",
])


def _no_record(text: str) -> None:
    assert "WARNING" not in text and "INFO" not in text and "kiro_crew.config.loader" not in text, text


class _Resp:
    """An ``aiohttp`` answer from the gateway's pod relay: a status and a JSON body."""

    def __init__(self, status: int, body: Any) -> None:
        self.status = status
        self._body = body

    async def json(self, content_type: Any = None) -> Any:
        return self._body


class _Seam:
    Refused = _Refused
    Failed = _Failed


@pytest.mark.asyncio
async def test_only_logger_records_relay_as_each_sites_own_sentence() -> None:
    """Every relay site, fed text that is only logger records: its own sentence, never the records."""
    assert cli_text.reason(ONLY_LOGS) == ""
    assert cli_text.relayed(ONLY_LOGS, "x failed") == "x failed"
    assert cli_text.relayed(RAW, "x failed") == cli_text.reason(RAW)

    assert str(pod_cli._failure(["ls"], 2, "", ONLY_LOGS)) == "pod ls exited 2"

    relay = await pointer_broker._refusal_text(_Resp(500, {"error": ONLY_LOGS}))
    assert relay == "the gateway's pod relay answered HTTP 500: it gave no reason beyond its log records"

    err = hosts_seam.seam_error(_Seam, _Failed(ONLY_LOGS))
    assert err.text == "The host call did not complete." and err.detail == ""

    state = remote_pods._pod_state({"phase": "failed", "error": ONLY_LOGS})
    assert state["error"] == "the host gave no reason beyond its log records"

    line = agent_tools._pod_failure({"ok": False, "code": "pod_up_failed", "error": ONLY_LOGS}, "pod up 'w'")
    assert line == "Error: pod up 'w' failed [pod_up_failed]: it gave no reason beyond its log records"

    assert agent_pod_api._error_text({"error": ONLY_LOGS}) == "the pod operation did not complete"
    for text in (str(pod_cli._failure(["ls"], 2, "", ONLY_LOGS)), relay, err.text, state["error"], line):
        _no_record(text)


def test_no_relay_site_falls_back_to_the_raw_text() -> None:
    """``reason(x) or x`` hands the records back; every site goes through ``relayed``."""
    import re
    from pathlib import Path

    backend = Path(__file__).resolve().parent.parent / "backend"
    for path in sorted(backend.glob("*.py")):
        if path.name == "cli_text.py":
            continue
        text = path.read_text(encoding="utf-8")
        assert not re.search(r"\breason\(", text), f"{path.name} calls reason() itself; use cli_text.relayed"


def test_the_pod_cli_failure_keeps_the_refusal_only() -> None:
    err = pod_cli._failure(["ls", "--json"], 1, "", RAW)
    assert str(err).startswith("pod: cannot reach the user service manager") and "WARNING" not in str(err)
    assert err.refused is True
    only_logs = pod_cli._failure(["ls"], 2, "", "2026-12-21 01:10:02,331 WARNING x.y: z")
    assert str(only_logs) == "pod ls exited 2"


def test_every_tool_error_line_keeps_the_whole_reason_minus_logger_records() -> None:
    line = agent_tools._pod_failure({"ok": False, "code": "pod_up_failed", "error": RAW}, "pod up 'w'")
    assert line is not None
    assert line.startswith("Error: pod up 'w' failed [pod_up_failed]: pod: cannot reach the user service manager")
    assert "Pods need a running systemd user instance." in line and "Raw systemctl error" in line
    assert "WARNING" not in line
    assert agent_pod_api._error_text({"error": RAW}).startswith("pod: cannot reach")


def test_a_host_calls_detail_drops_logger_records() -> None:
    class Seam:
        Refused = _Refused
        Failed = _Failed

    err = hosts_seam.seam_error(Seam, _Failed("2026-12-21 01:10:02,331 INFO kiro_crew.cloud: probe\nfetch_failed: no route"))
    assert err.text == "The host call did not complete. (fetch_failed: no route)"


def test_git_failed_relays_cores_reason_with_no_worktree_remedy() -> None:
    class Seam:
        Refused = _Refused
        Failed = _Failed

    err = hosts_seam.seam_error(Seam, _Refused("git_failed", "fatal: could not fetch 1d7fdc8 from promisor remote"))
    assert err.text == "git could not bundle the worktree's commits. (fatal: could not fetch 1d7fdc8 from promisor remote)"
    assert "git status" not in err.text and "Check the worktree" not in err.text
    # A failure that IS about the worktree's state keeps its remedy.
    assert "git status" in hosts_seam.text("checkout_not_git")


def test_a_remote_pods_error_drops_logger_records() -> None:
    got = remote_pods._pod_state({"error": "2026-12-21 08:00:00,1 WARNING a.b: c\nthe job ended at fetching"})
    assert got["error"] == "the job ended at fetching"


# ── pod_api: a read with no HTTP status is not the pod's answer ──


@pytest.mark.asyncio
@pytest.mark.parametrize("answer", [{"status": 0, "body": ""}, {"status": 0, "body": "x"}, {"body": ""}])
async def test_a_status_0_read_says_the_read_failed(seam105: FakeHosts105, monkeypatch, answer: dict) -> None:  # noqa: F811
    async def _api(*_a: Any, **_k: Any) -> dict:
        return answer

    monkeypatch.setattr(seam105, "pod_api", _api)
    text = await _tool("pod_api", {"worktree": "feat-a", "host": JOB, "method": "GET", "path": "/api/health"})
    assert text.startswith(f"Error: pod api 'feat-a' on host {JOB} failed [read_failed]: the read of GET /api/health did not complete")
    assert "says nothing about the pod" in text and "Do not report it as the pod's answer" in text
    assert f"pod_status worktree=feat-a host={JOB}" in text
    assert "HTTP 0" not in text and "answered" not in text


@pytest.mark.asyncio
async def test_a_real_answer_is_still_the_pods(seam105: FakeHosts105) -> None:  # noqa: F811
    text = await _tool("pod_api", {"worktree": "feat-a", "host": JOB, "method": "GET", "path": "/api/health"})
    assert text.startswith(f"Pod `feat-a` on host {JOB} answered GET /api/health: HTTP 200")


# ── a remote pod that does not come up ──


def _restart_reports(seam: FakeHosts105, monkeypatch: pytest.MonkeyPatch) -> None:
    """A restart that answers the phase the pod reads, as a host may (the same as before it)."""
    orig = seam.pod

    async def pod(job_id: str, verb: str, name: str, **kw: Any) -> dict[str, Any]:
        if verb == "restart":
            seam._record("pod", job_id, verb, name)
            return {"job_id": job_id, "name": name, "phase": seam.phase, "status": "down",
                    "job_running": True, "error": "", "port": 9100, "health": 0}
        return await orig(job_id, verb, name, **kw)

    monkeypatch.setattr(seam, "pod", pod)


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    now = [1_800_000_000.0]
    monkeypatch.setattr(time, "time", lambda: now[0])
    monkeypatch.setattr(remote_pods, "_PHASE_SEEN", {})
    monkeypatch.setattr(remote_pods, "_BOUND_CACHE", [])
    return now


@pytest.mark.asyncio
async def test_a_phase_that_has_not_moved_for_30_min_may_be_stuck(seam105: FakeHosts105, clock: list[float]) -> None:  # noqa: F811
    seam105.phase = "fetching"
    text = await _tool("pod_status", {"worktree": "feat-a", "host": JOB})
    assert "Still on its way up (0 min in this phase so far)" in text
    clock[0] += 29 * 60
    assert "Still on its way up (29 min" in await _tool("pod_status", {"worktree": "feat-a", "host": JOB})
    clock[0] += 2 * 60
    text = await _tool("pod_status", {"worktree": "feat-a", "host": JOB})
    assert "It may be stuck: its phase has read fetching for 31 min with no change." in text
    assert "Still on its way up" not in text and "pod_status" in text and "job log" in text
    seam105.phase = "provisioning"
    assert "Still on its way up (0 min" in await _tool("pod_status", {"worktree": "feat-a", "host": JOB})


@pytest.mark.asyncio
@pytest.mark.parametrize("again", ["restart", "down"])
async def test_a_restart_times_the_same_phase_from_its_start(
    seam105: FakeHosts105, clock: list[float], monkeypatch: pytest.MonkeyPatch, again: str,  # noqa: F811
) -> None:
    """The same phase before and after a restart (or a down and a new start) is a new run of it."""
    _restart_reports(seam105, monkeypatch)
    seam105.phase = "provisioning"
    await remote_pods.verb(JOB, "feat-a", "status")
    clock[0] += 29 * 60
    assert (await remote_pods.verb(JOB, "feat-a", "status"))["phase_secs"] == 29 * 60
    after = await remote_pods.verb(JOB, "feat-a", again)
    if again == "restart":
        assert after["phase"] == "provisioning" and after["phase_secs"] == 0 and after["stuck"] is False
    else:
        # A new start reports the same phase: timed from this first read after the down.
        assert (await remote_pods.verb(JOB, "feat-a", "status"))["phase_secs"] == 0
    clock[0] += 2 * 60
    state = await remote_pods.verb(JOB, "feat-a", "status")
    assert state["phase_secs"] == 2 * 60 and state["stuck"] is False
    assert "may be stuck" not in await _tool("pod_status", {"worktree": "feat-a", "host": JOB})
    # It reads "may be stuck" only once the bound passes again, from the restart.
    clock[0] += 28 * 60
    state = await remote_pods.verb(JOB, "feat-a", "status")
    assert state["stuck"] is True and state["stuck_reason"] == "phase_unchanged"


@pytest.mark.asyncio
async def test_an_up_times_the_same_phase_from_its_start(
    seam105: FakeHosts105, clock: list[float], worktree: dict,  # noqa: F811
) -> None:
    seam105.phase = "fetching"
    await remote_pods.verb(JOB, "feat-a", "status")
    clock[0] += 29 * 60
    assert (await remote_pods.up(JOB, "feat-a"))["phase"] == "fetching"
    assert (await remote_pods.verb(JOB, "feat-a", "status"))["phase_secs"] == 0
    clock[0] += 2 * 60
    state = await remote_pods.verb(JOB, "feat-a", "status")
    assert state["phase_secs"] == 2 * 60 and state["stuck"] is False


@pytest.mark.asyncio
async def test_a_stopped_host_job_reads_stuck_after_its_grace(seam105: FakeHosts105, clock: list[float], monkeypatch) -> None:  # noqa: F811
    orig = seam105.pod

    async def _pod(job_id: str, verb: str, name: str, **kw: Any) -> dict:
        out = await orig(job_id, verb, name, **kw)
        return {**out, "job_running": False} if verb == "status" else out

    monkeypatch.setattr(seam105, "pod", _pod)
    seam105.phase = "fetching"
    assert "Still on its way up" in await _tool("pod_status", {"worktree": "feat-a", "host": JOB})
    clock[0] += 3 * 60
    text = await _tool("pod_status", {"worktree": "feat-a", "host": JOB})
    assert "may be stuck" in text and "the host's job is not running" in text


@pytest.mark.asyncio
async def test_cores_own_bound_is_used_when_it_names_one(seam105: FakeHosts105, clock: list[float], monkeypatch) -> None:  # noqa: F811
    orig = seam105.limits

    async def _limits() -> dict:
        return {**await orig(), "max_pod_phase_secs": 120}

    monkeypatch.setattr(seam105, "limits", _limits)
    seam105.phase = "provisioning"
    await _tool("pod_status", {"worktree": "feat-a", "host": JOB})
    clock[0] += 121
    assert "may be stuck" in await _tool("pod_status", {"worktree": "feat-a", "host": JOB})


@pytest.mark.asyncio
@pytest.mark.parametrize("phase", ["failed"])
async def test_a_failed_verdict_reads_failed_with_its_reason(seam105: FakeHosts105, clock: list[float], monkeypatch, phase: str) -> None:  # noqa: F811
    orig = seam105.pod

    async def _pod(job_id: str, verb: str, name: str, **kw: Any) -> dict:
        out = await orig(job_id, verb, name, **kw)
        return {**out, "phase": phase, "error": "the host job ended at fetching"} if verb == "status" else out

    monkeypatch.setattr(seam105, "pod", _pod)
    text = await _tool("pod_status", {"worktree": "feat-a", "host": JOB})
    assert f"It failed on the host ({phase}): the host job ended at fetching" in text
    assert "Still on its way up" not in text and "error:" not in text
    view = await remote_pods.verb(JOB, "feat-a", "status")
    assert view["failed"] is True and view["in_flight"] is False
