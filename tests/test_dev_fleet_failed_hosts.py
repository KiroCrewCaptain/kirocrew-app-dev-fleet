"""Failed hosts: a launch that made nothing, a removal that keeps failing, a preflight refusal.

Kiro Crew's newer host view says ``created_nothing`` (the launch made nothing in the
cloud: not live, counted for nothing, removed at once), may carry ``error_detail`` (the
whole error) and ``forget_allowed_at`` (when the owner may forget a host whose removal
keeps failing). Each test runs against a fake with that contract and one without it,
the way the Kiro Crew this repository is pinned to answers. What is pinned:

* a host that made nothing is not live, never counted, and drops at once on a removal;
* a host whose removal keeps failing carries its whole reason and when the owner may
  forget it, and the tool says the owner forgets it on the page: no tool forgets;
* on the older contract nothing of that is invented: Details falls back to the last
  removal failure this app saw, and no forget time is computed (that Kiro Crew has no
  forget route).
"""

from __future__ import annotations

import time
from typing import Any

import pytest

from backend import hosts_seam
from backend._host import OPTIONAL_SEAM_LEVELS as LEVELS
from tests.test_dev_fleet_hosts import FakeHosts, _Failed, _host, _tool

#: Kiro Crew's text for a launch refused at its preflight (a profile that may not read).
PREFLIGHT_ERROR = (
    "This AWS profile is not allowed ec2:DescribeVpcs, which a launch needs. Ask the "
    "account's administrator to allow it. Nothing was created in the cloud, so nothing is billing."
)
REFUSED_DELETE = "AccessDenied: not authorized to perform cloudformation:DeleteStack on the stack"


def _failed_at_preflight(job_id: str = "0f0f0f0f0f0f", **kw: Any) -> dict[str, Any]:
    fields: dict[str, Any] = {
        "status": "failed",
        "live": False,
        "created_nothing": True,
        "error": PREFLIGHT_ERROR,
        "steps": [
            {"key": "preflight", "label": "Preflight", "state": "failed"},
            {"key": "provision", "label": "Provisioning", "state": "pending"},
        ],
    }
    return _host(job_id, **{**fields, **kw})


class FakeHostsNew(FakeHosts):
    """``ctx.hosts`` with Kiro Crew's failed-launch contract."""

    def __init__(self) -> None:
        super().__init__()
        self.remove_fails = False

    async def remove(self, job_id: str) -> dict[str, Any]:
        self._record("remove", job_id)
        host = next((h for h in self.hosts if h["job_id"] == job_id), _host(job_id))
        if host.get("created_nothing"):
            # Removed at once, without the lane: nothing was made.
            host = {**host, "removed_at": time.time(), "removal_requested_at": time.time()}
            self.hosts = [h for h in self.hosts if h["job_id"] != job_id]
            return host
        if self.remove_fails:
            raise _Failed(REFUSED_DELETE)
        return _host(job_id, removing=True, removed_at=0.0, live=True)


@pytest.fixture
def new_seam(gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch) -> FakeHostsNew:
    fake = FakeHostsNew()
    monkeypatch.setattr(gateway_ctx, "sdk_level", max(LEVELS["hosts"], gateway_ctx.sdk_level), raising=False)
    monkeypatch.setattr(gateway_ctx, "hosts", fake, raising=False)
    monkeypatch.setattr(hosts_seam, "_REMOVAL_ERRORS", type(hosts_seam._REMOVAL_ERRORS)())
    return fake


@pytest.fixture
def old_seam(gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch) -> FakeHosts:
    fake = FakeHosts()
    monkeypatch.setattr(gateway_ctx, "sdk_level", max(LEVELS["hosts"], gateway_ctx.sdk_level), raising=False)
    monkeypatch.setattr(gateway_ctx, "hosts", fake, raising=False)
    monkeypatch.setattr(hosts_seam, "_REMOVAL_ERRORS", type(hosts_seam._REMOVAL_ERRORS)())
    return fake


# ── a launch that made nothing ──


@pytest.mark.asyncio
async def test_a_host_that_made_nothing_is_not_live_and_not_counted(new_seam: FakeHostsNew) -> None:
    new_seam.hosts = [_failed_at_preflight()]
    view = await hosts_seam.overview()
    host = view["hosts"][1]
    assert host["created_nothing"] is True and host["live"] is False and host["removing"] is False
    assert host["error"] == PREFLIGHT_ERROR
    # Kiro Crew counts it for nothing already: the count is its own.
    assert view["limits"]["live"] == 1


@pytest.mark.asyncio
async def test_a_host_that_made_nothing_is_never_counted_even_if_core_counted_it(new_seam: FakeHostsNew) -> None:
    new_seam.hosts = [_failed_at_preflight(live=True)]
    view = await hosts_seam.overview()
    assert view["hosts"][1]["live"] is False
    assert view["limits"]["live"] == 0


@pytest.mark.asyncio
async def test_removing_a_host_that_made_nothing_drops_it_at_once(new_seam: FakeHostsNew) -> None:
    new_seam.hosts = [_failed_at_preflight()]
    answer = await hosts_seam.remove("0f0f0f0f0f0f")
    assert answer["removed"] is True and answer["host"]["removing"] is False
    assert [h["id"] for h in (await hosts_seam.overview())["hosts"]] == ["local"]


@pytest.mark.asyncio
async def test_the_tool_says_a_host_made_nothing(new_seam: FakeHostsNew) -> None:
    new_seam.hosts = [_failed_at_preflight()]
    text = await _tool("pod_host_ls")
    assert "failed, created nothing (nothing bills and it counts against no limit; pod_host_rm drops it at once)" in text
    assert "ec2:DescribeVpcs" in text
    done = await _tool("pod_host_rm", {"job_id": "0f0f0f0f0f0f"})
    assert done == "Host 0f0f0f0f0f0f is removed: its launch created nothing in the cloud."


@pytest.mark.asyncio
async def test_without_the_key_a_failed_host_reads_as_before(old_seam: FakeHosts) -> None:
    old_seam.hosts = [_host(status="failed", live=False, error="boom")]
    host = (await hosts_seam.overview())["hosts"][1]
    assert host["created_nothing"] is False and host["error_detail"] == "" and host["forget_allowed_at"] == 0.0
    text = await _tool("pod_host_ls")
    assert "failed (takes no pod; remove it with pod_host_rm" in text and "created nothing" not in text


# ── a removal that keeps failing ──


@pytest.mark.asyncio
async def test_a_failing_removal_keeps_its_reason_for_details(new_seam: FakeHostsNew) -> None:
    new_seam.remove_fails = True
    text = await _tool("pod_host_rm", {"job_id": "a1b2c3d4e5f6"})
    assert text.startswith("Error: host rm failed [removal_failed]:")
    asked = time.time() - 30
    new_seam.hosts = [_host(status="done", removing=True, removal_failures=1, removal_requested_at=asked)]
    host = (await hosts_seam.overview())["hosts"][1]
    # Path 2, the fallback: no ``error_detail`` key, so the failure this app saw.
    assert host["error_detail"] == REFUSED_DELETE
    # Path 1: a host view with the key. Kiro Crew's own text wins over what this app saw,
    # and so does its empty text.
    new_seam.hosts = [_host(status="done", removing=True, removal_failures=1, removal_requested_at=asked,
                            error_detail="the stack is held by a deletion policy")]
    assert (await hosts_seam.overview())["hosts"][1]["error_detail"] == "the stack is held by a deletion policy"
    new_seam.hosts = [_host(status="done", removing=True, removal_failures=1, removal_requested_at=asked,
                            error_detail="")]
    assert (await hosts_seam.overview())["hosts"][1]["error_detail"] == ""


@pytest.mark.asyncio
async def test_a_confirmed_removal_forgets_the_reason(new_seam: FakeHostsNew) -> None:
    new_seam.remove_fails = True
    await _tool("pod_host_rm", {"job_id": "a1b2c3d4e5f6"})
    new_seam.remove_fails = False
    new_seam.hosts = [_host(status="done", removing=True, removed_at=5.0)]

    async def removed(job_id: str) -> dict[str, Any]:
        return _host(job_id, removed_at=time.time())

    new_seam.remove = removed  # type: ignore[method-assign]
    await hosts_seam.remove("a1b2c3d4e5f6")
    assert "a1b2c3d4e5f6" not in hosts_seam._REMOVAL_ERRORS


@pytest.mark.asyncio
async def test_core_says_when_the_owner_may_forget(new_seam: FakeHostsNew) -> None:
    asked = time.time() - 900
    new_seam.hosts = [_host(status="done", removing=True, removal_failures=2, removal_requested_at=asked,
                            forget_allowed_at=asked + 700)]
    host = (await hosts_seam.overview())["hosts"][1]
    assert host["forget_allowed_at"] == asked + 700
    text = await _tool("pod_host_ls")
    assert "removal failed 2 time(s), Kiro Crew will retry (next try about " in text
    assert " UTC); it can be forgotten (now: pod_host_rm forget=true asks the owner)" in text


@pytest.mark.asyncio
async def test_core_s_later_time_is_named_in_the_tool(new_seam: FakeHostsNew) -> None:
    asked = time.time() - 60
    new_seam.hosts = [_host(status="done", removing=True, removal_failures=1, removal_requested_at=asked,
                            forget_allowed_at=asked + 600)]
    assert (await hosts_seam.overview())["hosts"][1]["forget_allowed_at"] == asked + 600
    text = await _tool("pod_host_ls")
    assert "it can be forgotten (from " in text and " UTC: pod_host_rm forget=true asks the owner)" in text


@pytest.mark.asyncio
async def test_without_core_s_time_no_forget_is_offered(old_seam: FakeHosts) -> None:
    """A Kiro Crew with no ``forget_allowed_at`` has no forget route: no time is made up."""
    old_seam.hosts = [_host(status="done", removing=True, removal_failures=3, removal_requested_at=1.0)]
    assert (await hosts_seam.overview())["hosts"][1]["forget_allowed_at"] == 0.0
    assert "forget" not in await _tool("pod_host_ls")


@pytest.mark.asyncio
@pytest.mark.parametrize("raw", [
    {"removing": True, "removal_failures": 0, "removal_requested_at": 100.0},
    {"removing": True, "removal_failures": 1, "removal_requested_at": 0.0},
    {"removing": False, "removal_failures": 1, "removal_requested_at": 100.0},
])
async def test_no_failed_removal_no_forget(old_seam: FakeHosts, raw: dict[str, Any]) -> None:
    old_seam.hosts = [_host(status="done", **raw)]
    assert (await hosts_seam.overview())["hosts"][1]["forget_allowed_at"] == 0.0
    assert "forget" not in await _tool("pod_host_ls")


def test_no_tool_forgets_a_host() -> None:
    import json
    from pathlib import Path

    tools = json.loads((Path(__file__).resolve().parent.parent / "app.json").read_text())["agentTools"]
    assert not [t for t in tools if "forget" in json.dumps(t).lower()]
    from backend import agent_tools

    assert not [name for name in agent_tools.TOOLS if "forget" in name]


# ── the next try of a failed removal ──


@pytest.mark.asyncio
async def test_core_s_next_try_is_read_when_it_says_it(new_seam: FakeHostsNew) -> None:
    """Path 1: a host view with ``removal_retry_at``."""
    at = time.time() + 1234
    new_seam.hosts = [_host(status="done", removing=True, removal_failures=2, removal_requested_at=1.0,
                            removal_retry_at=at)]
    assert (await hosts_seam.overview())["hosts"][1]["removal_next_try_at"] == at


@pytest.mark.asyncio
async def test_without_core_s_time_the_next_try_follows_core_s_backoff(old_seam: FakeHosts, monkeypatch) -> None:
    """Path 2: Kiro Crew's backoff (5 min, doubling, at most an hour) from when the count was first seen."""
    now = [1_800_000_000.0]
    monkeypatch.setattr(time, "time", lambda: now[0])

    async def failures(n: int) -> float:
        old_seam.hosts = [_host(status="done", removing=True, removal_failures=n, removal_requested_at=1.0,
                                error="", error_detail="")]
        return (await hosts_seam.overview())["hosts"][1]["removal_next_try_at"]

    assert await failures(1) == now[0] + 300
    now[0] += 120
    assert await failures(1) == now[0] - 120 + 300  # the same count: the same next try
    assert await failures(2) == now[0] + 600
    assert await failures(9) == now[0] + 3600
    text = await _tool("pod_host_ls")
    assert "removal failed 9 time(s), Kiro Crew will retry (next try about 2027-01-15 " in text
    # A host not failing to be removed has no next try.
    old_seam.hosts = [_host(status="done")]
    assert (await hosts_seam.overview())["hosts"][1]["removal_next_try_at"] == 0.0
