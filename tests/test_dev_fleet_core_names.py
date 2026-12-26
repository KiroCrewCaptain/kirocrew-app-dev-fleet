"""Core's real names for a pod on a host and for a host that is being removed.

- A remote pod's status carries ``phase_since`` and ``updated_at`` (epoch seconds,
  ``0.0`` when unknown), ``log_tail`` and ``job_running``; ``limits()`` names
  ``max_pod_phase_secs``.
- There is no ``stale`` or ``dead`` phase. A dead or stuck job is ``phase: "failed"``
  with an ``error`` starting ``job_gone:``, ``phase_timed_out:`` or ``job_stopped:``,
  judged by core on every status read. This app's own "may be stuck" timer is only the
  fallback for a host that sends no ``phase_since``.
- A host's view carries ``removal_requested_at`` (0 when none) and ``tag`` (a string,
  copied through).
- The host-side refusals ``no_linger``, ``partial_clone_missing``, ``answer_too_large``,
  ``handout_failed``, ``no_taker`` and ``token_failed`` each have a short sentence.
"""

from __future__ import annotations

import time
from typing import Any

import pytest
from test_dev_fleet_hosts import _tool
from test_dev_fleet_remote_pods import JOB, FakeHosts105, seam105  # noqa: F401 - fixture

from backend import hosts_seam, remote_pods


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    now = [1_800_000_000.0]
    monkeypatch.setattr(time, "time", lambda: now[0])
    monkeypatch.setattr(remote_pods, "_PHASE_SEEN", {})
    monkeypatch.setattr(remote_pods, "_BOUND_CACHE", [])
    return now


def _answer(seam: FakeHosts105, monkeypatch: pytest.MonkeyPatch, **fields: Any) -> None:
    orig = seam.pod

    async def _pod(job_id: str, verb: str, name: str, **kw: Any) -> dict:
        out = await orig(job_id, verb, name, **kw)
        return {**out, **fields} if verb == "status" else out

    monkeypatch.setattr(seam, "pod", _pod)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("error", "kind"),
    [
        ("job_gone: the host job ended during fetching without finishing (result exit-code, exit 1)", "job_gone"),
        ("phase_timed_out: provisioning took longer than 1800s", "phase_timed_out"),
        ("job_stopped: systemd stopped the host job (signal 15)", "job_stopped"),
    ],
)
async def test_a_job_core_judged_dead_or_stuck_is_a_failure_with_its_kind_and_log(
    seam105: FakeHosts105, clock: list[float], monkeypatch: pytest.MonkeyPatch, error: str, kind: str  # noqa: F811
) -> None:
    _answer(seam105, monkeypatch, phase="failed", error=error, job_running=False,
            log_tail="step 3/5\nnpm ERR! exit 1\n", phase_since=clock[0] - 60, updated_at=clock[0] - 5)
    view = await remote_pods.verb(JOB, "feat-a", "status")
    assert view["failed"] is True and view["failure_kind"] == kind
    assert view["stuck"] is False and view["in_flight"] is False
    assert view["log_tail"] == "step 3/5\nnpm ERR! exit 1\n"
    assert view["phase_since"] == clock[0] - 60 and view["updated_at"] == clock[0] - 5
    text = await _tool("pod_status", {"worktree": "feat-a", "host": JOB})
    assert f"It failed on the host (failed): {kind}:" in text
    assert "The host job's last log lines:\nstep 3/5\nnpm ERR! exit 1" in text


@pytest.mark.asyncio
@pytest.mark.parametrize("phase", ["stale", "dead"])
async def test_there_is_no_stale_or_dead_phase(seam105: FakeHosts105, clock: list[float], monkeypatch, phase: str) -> None:  # noqa: F811
    _answer(seam105, monkeypatch, phase=phase)
    view = await remote_pods.verb(JOB, "feat-a", "status")
    assert view["failed"] is False and view["failure_kind"] == ""


@pytest.mark.asyncio
async def test_with_phase_since_core_judges_and_this_app_never_says_may_be_stuck(
    seam105: FakeHosts105, clock: list[float], monkeypatch: pytest.MonkeyPatch  # noqa: F811
) -> None:
    _answer(seam105, monkeypatch, phase="fetching", job_running=False, phase_since=clock[0] - 3 * 3600)
    view = await remote_pods.verb(JOB, "feat-a", "status")
    assert view["stuck"] is False and view["in_flight"] is True
    assert view["phase_secs"] == 3 * 3600


@pytest.mark.asyncio
async def test_without_phase_since_the_own_timer_is_the_fallback(
    seam105: FakeHosts105, clock: list[float], monkeypatch: pytest.MonkeyPatch  # noqa: F811
) -> None:
    _answer(seam105, monkeypatch, phase="fetching", phase_since=0.0)
    assert (await remote_pods.verb(JOB, "feat-a", "status"))["stuck"] is False
    clock[0] += remote_pods.DEFAULT_PHASE_BOUND_SECS + 1
    view = await remote_pods.verb(JOB, "feat-a", "status")
    assert view["stuck"] is True and view["stuck_reason"] == "phase_unchanged"


@pytest.mark.parametrize("bad", [None, -1, float("nan"), float("inf"), True, "1700000000"])
def test_an_unknown_time_reads_zero(bad: object) -> None:
    state = remote_pods._pod_state({"phase": "fetching", "phase_since": bad, "updated_at": bad})
    assert state["phase_since"] == 0.0 and state["updated_at"] == 0.0


def test_a_removing_host_carries_when_it_was_asked_and_its_tag() -> None:
    view = hosts_seam.host_view(
        {"job_id": "j1", "status": "done", "removing": True, "removal_requested_at": 1_800_000_000.5, "tag": "kc-app-dev-fleet"}
    )
    assert view is not None
    assert view["removal_requested_at"] == 1_800_000_000.5 and view["tag"] == "kc-app-dev-fleet"
    bare = hosts_seam.host_view({"job_id": "j2", "status": "done"})
    assert bare is not None and bare["removal_requested_at"] == 0.0 and bare["tag"] == ""


@pytest.mark.parametrize(
    "code", ["no_linger", "partial_clone_missing", "answer_too_large", "handout_failed", "no_taker", "token_failed"]
)
def test_each_new_host_refusal_has_a_short_sentence(code: str) -> None:
    sentence = hosts_seam.text(code)
    assert sentence != hosts_seam.text(hosts_seam.HOST_FAILED)
    assert sentence.endswith(".") and len(sentence.split()) <= 16


#: The host view's 30 keys and ``limits()``'s 9, as Kiro Crew's merged contract names them.
HOST_KEYS = (
    "job_id", "provider_id", "profile", "region", "size_key", "label", "status", "steps", "tag",
    "instance_id", "signin_skipped", "sign_in", "signed_in", "awaiting_owner_signin",
    "signin_waiting_since", "pod_key_sent", "created_at", "expires_at", "removed_at", "removing",
    "removal_requested_at", "removal_failures", "live", "error", "pods", "created_nothing",
    "counts_against_limit", "error_detail", "error_source", "forget_allowed_at",
)
#: Keys of the host view that levels 108 (``pods_offered``) and 109 (``removal``, ``attach``) add.
LATER_HOST_KEYS = ("pods_offered", "removal", "attach", "can_run_pods")
#: Keys of the host view a lane adds (``may_remain``: what a failed removal may have left); read when there.
LANE_HOST_KEYS = ("may_remain",)
#: Keys of the host view that a Kiro Crew before them does not send; read when there.
OPTIONAL_HOST_KEYS = ("error_detail", "forget_allowed_at")
LIMIT_KEYS = (
    "max_live_per_app", "lifetime_hours", "sizes", "live", "max_pods_per_host", "max_bundle_bytes",
    "max_pod_phase_secs", "has_saved_key", "has_saved_pod_key",
)


def test_every_host_key_core_sends_is_read() -> None:
    """Each of the 30 keys is read: changing that key alone changes the view."""
    full = {
        "job_id": "j1", "provider_id": "aws_ec2", "profile": "dev", "region": "us-west-2",
        "size_key": "light", "label": "box", "status": "done",
        "steps": [{"key": "signin", "label": "Sign in", "state": "done"}], "tag": "kc-x",
        "instance_id": "i-0", "signin_skipped": True, "sign_in": "api_key", "signed_in": True,
        "awaiting_owner_signin": True, "signin_waiting_since": 5.0, "pod_key_sent": True,
        "created_at": 1.0, "expires_at": 2.0, "removed_at": 3.0, "removing": True,
        "removal_requested_at": 4.0, "removal_failures": 1, "live": True, "error": "boom",
        "pods": ["feat-a"], "created_nothing": False, "counts_against_limit": True,
        "error_detail": "the whole boom", "error_source": "launch", "forget_allowed_at": 7.0,
    }
    other = {
        "job_id": "j2", "provider_id": "lane", "profile": "ops", "region": "eu-west-1",
        "size_key": "large", "label": "other", "status": "failed",
        "steps": [{"key": "provision", "label": "Provisioning", "state": "active"}], "tag": "kc-y",
        "instance_id": "i-1", "signin_skipped": False, "sign_in": "skip", "signed_in": False,
        "awaiting_owner_signin": False, "signin_waiting_since": 6.0, "pod_key_sent": False,
        "created_at": 9.0, "expires_at": 9.0, "removed_at": 9.0, "removing": False,
        "removal_requested_at": 9.0, "removal_failures": 2, "live": False, "error": "other",
        "pods": [], "created_nothing": True, "counts_against_limit": False,
        "error_detail": "other whole", "error_source": "removal", "forget_allowed_at": 8.0,
    }
    assert set(full) == set(other) == set(HOST_KEYS) and len(HOST_KEYS) == 30
    view = hosts_seam.host_view(full)
    for key in HOST_KEYS:
        assert hosts_seam.host_view({**full, key: other[key]}) != view, key


def test_the_key_set_is_cores_own_host_view() -> None:
    """The 30 keys are the ones Kiro Crew's ``hosts_sdk.host_view`` builds, where it has it."""
    import inspect
    import re

    sdk = pytest.importorskip("kiro_crew.apps.hosts_sdk")
    src = inspect.getsource(sdk.host_view)
    keys = set(re.findall(r'^\s*"([a-z_]+)":', src, re.M))
    if len(keys) < 30:
        pytest.skip(f"this Kiro Crew's host view has {len(keys)} keys, before the merged contract")
    # Level 108 adds ``pods_offered`` (the lane row's ``pods`` again, which this app reads from
    # the row), level 109 ``removal`` and ``attach`` (``hosts_attach.host_fields``): 33 keys;
    # the attach fix round ``can_run_pods`` (``hosts_seam.can_run_pods``): 34.
    later = set(LATER_HOST_KEYS) & keys
    lane = set(LANE_HOST_KEYS) & keys
    assert keys == set(HOST_KEYS) | later | lane
    if "can_run_pods" in keys:
        assert later == set(LATER_HOST_KEYS) and len(keys - lane) == 34
    elif "attach" in keys:
        assert later == set(LATER_HOST_KEYS) - {"can_run_pods"} and len(keys - lane) == 33


def test_the_limit_and_row_keys_are_cores_own() -> None:
    """``limits()`` (11 keys with the attach lane) and the lane row (13 keys) are read whole."""
    import inspect
    import re

    from backend import hosts_attach

    sdk = pytest.importorskip("kiro_crew.apps.hosts_sdk")
    limits_src = inspect.getsource(getattr(sdk.AppHostsSDK, "_limits", sdk.AppHostsSDK.limits))
    keys = set(re.findall(r'^\s*"([a-z_]+)":', limits_src, re.M))
    if "max_attached_per_app" not in keys:
        pytest.skip("this Kiro Crew has no attach lane")
    # ``has_saved_key`` and ``has_saved_pod_key`` are added after the literal.
    assert keys | {"has_saved_key", "has_saved_pod_key"} == set(LIMIT_KEYS) | set(hosts_attach.LIMIT_KEYS)
    assert len(set(LIMIT_KEYS) | set(hosts_attach.LIMIT_KEYS)) == 11
    row = inspect.getsource(sdk.lane_row)
    row_keys = set(re.findall(r'^\s*"([a-z_]+)":', row, re.M))
    # The ``attach`` object's own keys sit on their own lines once it names the sentences' ids.
    nested = row_keys & set(hosts_attach.ROW_ATTACH_KEYS)
    # ``carries_pods`` and ``default_size``: an earlier core sent them, the app derives them.
    derived = {"carries_pods", "default_size"}
    assert (row_keys - nested) | {"profile", "api_key_sign_in"} | derived == set(hosts_seam.ROW_KEYS)
    assert len(hosts_seam.ROW_KEYS) == 13
    assert nested in (set(), set(hosts_attach.ROW_ATTACH_KEYS))


def test_each_optional_host_key_is_read_when_core_sends_it() -> None:
    base = {"job_id": "j1", "status": "done", "removing": True, "removal_failures": 1,
            "removal_requested_at": 100.0}
    view = hosts_seam.host_view(base)
    assert view is not None
    for key, value in zip(OPTIONAL_HOST_KEYS, ("the whole text", 50.0)):
        changed = hosts_seam.host_view({**base, key: value})
        assert changed is not None and changed[key] == value and changed != view, key


def test_every_limit_key_core_sends_is_read() -> None:
    full = {"max_live_per_app": 2, "lifetime_hours": 4, "sizes": ["light"], "live": 1,
            "max_pods_per_host": 3, "max_bundle_bytes": 64 << 20, "max_pod_phase_secs": 1800,
            "has_saved_key": True, "has_saved_pod_key": True}
    assert set(full) == set(LIMIT_KEYS) and len(LIMIT_KEYS) == 9
    view = hosts_seam._limits(full)
    assert view is not None and set(view) == set(LIMIT_KEYS) and view == full


@pytest.mark.asyncio
async def test_every_key_core_passes_through_reaches_the_view_and_the_tool(
    seam105: FakeHosts105, clock: list[float], monkeypatch: pytest.MonkeyPatch  # noqa: F811
) -> None:
    """The host's ``pod status --json`` keys core passes on (``sign_in`` and the rest)
    are copied whatever their names, and the tool says how the pod is signed in."""
    passed = {"sign_in": "api_key", "sign_in_problem": "host_not_signed_in", "backend": "detached",
              "not_enforced": ["memory", "cpu"], "process": "running"}
    try:  # core's own list, where this Kiro Crew has it
        from kiro_crew.apps.host_pods_sdk import STATUS_PASS_KEYS
    except ImportError:
        STATUS_PASS_KEYS = tuple(passed)
    assert set(STATUS_PASS_KEYS) <= set(passed)
    _answer(seam105, monkeypatch, phase="up", status="up", health=200, **passed,
            nested={"not": "shown"})
    view = await remote_pods.verb(JOB, "feat-a", "status")
    for key in STATUS_PASS_KEYS:
        assert view[key] == passed[key], key
    assert view["nested"] is None
    text = await _tool("pod_status", {"worktree": "feat-a", "host": JOB})
    assert "sign_in=api_key" in text
    from backend import pod_sign_in

    assert pod_sign_in.problem_text("host_not_signed_in") in text
