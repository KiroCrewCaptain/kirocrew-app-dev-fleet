"""Dev Fleet beside another app that drives the same pods, worktrees and live target.

Pods, worktrees and the one live-target pointer belong to the computer, not to an app:
another installed app, a terminal or a chat may change them at any time. So every
action reads them fresh before it acts, and an answer that says something else already
did it is an ordinary outcome (``ok`` with a ``code``), not an error this app caused:

- a pod started outside: ``pod up`` leaves it running (``already_running``), never
  restarts it;
- a pod stopped outside: the stop answers ``already_stopped``;
- a worktree removed outside: the removal answers ``already_gone`` and the cached row
  goes; one created outside is found by the next action;
- the live target moved outside: a removal reads the pointer fresh and refuses;
- a provision already running for the worktree: the run says ``provision_elsewhere``;
- a pod under another name running from a worktree: its removal, and its row in a
  prune, are refused (``pod_elsewhere``) before anything is stopped.
"""

from __future__ import annotations

from contextlib import ExitStack
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from dev_fleet_pod_cli_helpers import _pod_cli_reads_the_runtime  # noqa: F401 - fixture
from dev_fleet_app_helpers import _reset_shutdown_admission_state  # noqa: F401 - fixture

import backend.server as mod
from backend import fleet_state as fleet_state_mod
from backend import http_api
from backend import live as live_mod
from backend import pod_cli as pod_cli_mod
from backend import repository as repository_mod
from backend import runtime as runtime_mod
from backend import worktree_ops as worktree_ops_mod
from backend import worktree_ops_pods as pods_mod
from kiro_crew.pod import runtime as pinned_rt

pytestmark = pytest.mark.usefixtures("backend_pointer")

WT = "/fake/wt"
TARGET = {"path": WT, "branch": "feat-x", "is_main": False}


class _Pods:
    """``pod_cli.listing``: the running pods, and no home left behind."""

    def __init__(self, running=()):
        self.running = set(running)

    async def __call__(self, *, orphans: bool = False, usage: bool = False):
        return pod_cli_mod.PodListing({n: {"name": n} for n in sorted(self.running)}, () if orphans else None)


def _status(**by_name: dict):
    """``pod_cli.status`` answering *by_name*, a down pod for any other name."""

    async def status(name: str) -> dict:
        return {"backend_present": True, "status": "down", "home": f"/pods/{name}", **by_name.get(name, {})}

    return status


def _up_from(path: str, health: int = 200) -> dict:
    return {"status": "up", "pin": pod_cli_mod.PIN_PINNED, "checkout": path, "port": 9201, "health": health}


def _never(what: str) -> AsyncMock:
    return AsyncMock(side_effect=AssertionError(f"unexpected {what}"))


# ── a pod started or stopped outside ──


@pytest.mark.asyncio
async def test_a_pod_started_outside_is_left_running_not_restarted() -> None:
    with ExitStack() as s:
        s.enter_context(patch.object(repository_mod, "_find_worktree", AsyncMock(return_value=(TARGET, None))))
        s.enter_context(patch.object(runtime_mod, "_POD_AVAILABLE", True))
        s.enter_context(patch.object(pod_cli_mod, "status", _status(**{"feat-x": _up_from(WT)})))
        s.enter_context(patch.object(pod_cli_mod, "gateway_cli", _never("pod up")))
        s.enter_context(patch.object(runtime_mod, "_run_cmd", _never("pod up")))
        result = await mod._pod_up("feat-x")
    assert result["ok"] is True and result["code"] == "already_running", result
    assert result["checkout"] == WT and result["port"] == 9201
    assert "token" not in result


@pytest.mark.asyncio
@pytest.mark.parametrize("health", [0, -2, 500, None])
@pytest.mark.parametrize("started", [True, False])
async def test_a_pod_that_is_up_but_does_not_answer_is_judged_by_the_start(health: int | None, started: bool) -> None:
    """``pod status`` says up while the gateway still boots: ``pod up`` waits for its health."""
    failed = {"ok": False, "error": "pod: feat-x: gateway still starting after 60s"}
    locked = AsyncMock(return_value={"ok": True, "checkout": WT, "port": 9201} if started else dict(failed))
    with ExitStack() as s:
        s.enter_context(patch.object(repository_mod, "_find_worktree", AsyncMock(return_value=(TARGET, None))))
        s.enter_context(patch.object(runtime_mod, "_POD_AVAILABLE", True))
        s.enter_context(patch.object(runtime_mod, "_load_cfg", lambda: None))
        s.enter_context(patch.object(pod_cli_mod, "status", _status(**{"feat-x": _up_from(WT, health)})))
        s.enter_context(patch.object(pods_mod, "_pod_up_locked", locked))
        result = await mod._pod_up("feat-x")
    assert locked.await_args.args == ("feat-x", "up", [])
    if started:
        # It was not booted by this start, and nothing was recorded for its next one.
        assert result["ok"] is True and result["code"] == "already_running", result
    else:
        assert result == failed


@pytest.mark.asyncio
async def test_a_pod_of_the_same_name_from_another_checkout_is_not_taken_for_ours() -> None:
    """Only a pod running from THIS checkout is "already running"; another goes to the guards."""
    guard = AsyncMock(return_value="refusing: pod 'feat-x' is pinned to /elsewhere")
    with ExitStack() as s:
        s.enter_context(patch.object(repository_mod, "_find_worktree", AsyncMock(return_value=(TARGET, None))))
        s.enter_context(patch.object(runtime_mod, "_POD_AVAILABLE", True))
        s.enter_context(patch.object(pod_cli_mod, "status", _status(**{"feat-x": _up_from("/elsewhere")})))
        s.enter_context(patch.object(pods_mod, "_pod_checkout_guard", guard))
        result = await mod._pod_up("feat-x")
    assert result == {"ok": False, "error": "refusing: pod 'feat-x' is pinned to /elsewhere"}


@pytest.mark.asyncio
async def test_a_pod_stopped_outside_reads_already_stopped() -> None:
    pods = _Pods(running=())
    down = AsyncMock(return_value=pod_cli_mod.DownReport(outcome="reclaimed", pin="pinned", refused=None, had_home=True, error=None))
    with ExitStack() as s:
        s.enter_context(patch.object(repository_mod, "_find_worktree", AsyncMock(return_value=(TARGET, None))))
        s.enter_context(patch.object(pods_mod, "_pod_checkout_guard", AsyncMock(return_value=None)))
        s.enter_context(patch.object(runtime_mod, "_POD_AVAILABLE", True))
        s.enter_context(patch.object(pod_cli_mod, "listing", pods))
        s.enter_context(patch.object(pod_cli_mod, "down", down))
        result = await mod._pod_down("feat-x")
    assert result["ok"] is True and result["code"] == "already_stopped", result
    # The stop still ran: it reclaims the home the pod left.
    assert down.await_count == 1


@pytest.mark.asyncio
async def test_a_pod_this_action_stopped_reads_as_a_plain_stop() -> None:
    pods = _Pods(running={"feat-x"})

    async def down(name, expected_checkout, *, expect_missing=False, timeout):
        pods.running.discard(name)
        return pod_cli_mod.DownReport(outcome="stopped", pin="pinned", refused=None, had_home=True, error=None)

    with ExitStack() as s:
        s.enter_context(patch.object(repository_mod, "_find_worktree", AsyncMock(return_value=(TARGET, None))))
        s.enter_context(patch.object(pods_mod, "_pod_checkout_guard", AsyncMock(return_value=None)))
        s.enter_context(patch.object(runtime_mod, "_POD_AVAILABLE", True))
        s.enter_context(patch.object(pod_cli_mod, "listing", pods))
        s.enter_context(patch.object(pod_cli_mod, "down", AsyncMock(side_effect=down)))
        result = await mod._pod_down("feat-x")
    assert result == {"ok": True, "error": None}


# ── a worktree removed or created outside ──


@pytest.mark.asyncio
async def test_a_worktree_removed_outside_reads_already_gone_and_drops_its_row() -> None:
    fleet_state_mod._FLEET_CACHE["data"] = {"worktrees": [{"name": "gone-x"}, {"name": "kept"}]}
    try:
        with ExitStack() as s:
            s.enter_context(patch.object(repository_mod, "_find_worktree", AsyncMock(return_value=(None, "worktree not found: gone-x"))))
            s.enter_context(patch.object(repository_mod, "_find_retained_worktree_path", AsyncMock(return_value=(None, "worktree not found: gone-x"))))
            result = await mod._worktree_remove("gone-x")
        assert result["ok"] is True and result["code"] == "already_gone", result
        assert [w["name"] for w in fleet_state_mod._FLEET_CACHE["data"]["worktrees"]] == ["kept"]
    finally:
        fleet_state_mod._FLEET_CACHE.update(data=None, ts=0.0)


@pytest.mark.asyncio
async def test_a_worktree_whose_files_are_gone_but_git_keeps_is_not_already_gone() -> None:
    with ExitStack() as s:
        s.enter_context(patch.object(repository_mod, "_find_worktree", AsyncMock(return_value=(None, "worktree not found: half"))))
        s.enter_context(patch.object(repository_mod, "_find_retained_worktree_path", AsyncMock(return_value=("/wt/half", None))))
        result = await mod._worktree_remove("half")
    assert result == {"ok": False, "error": "worktree not found: half"}


@pytest.mark.asyncio
async def test_a_worktree_created_outside_is_found_by_the_next_action() -> None:
    """Nothing caches git's worktree list: each action asks git again."""
    entries = [{"path": "/repo", "is_main": True, "branch": "main"}]
    with patch.object(repository_mod, "_worktree_porcelain_entries", AsyncMock(side_effect=lambda: list(entries))):
        assert (await repository_mod._find_worktree("new-x"))[0] is None
        entries.append({"path": "/repo/.worktrees/new-x", "branch": "feat/new-x"})
        found, err = await repository_mod._find_worktree("new-x")
    assert err is None and found["path"] == "/repo/.worktrees/new-x"


@pytest.mark.asyncio
async def test_a_prune_counts_a_row_removed_outside_as_done(reset_prune_state) -> None:
    async def find(nm):
        return (None, f"worktree not found: {nm}") if nm == "gone-x" else ({"path": f"/wt/{nm}", "branch": nm}, None)

    async def remove(nm, force=False, progress=None, _caller="handler", discard_untracked_paths=None):
        return {"ok": True, "removed": True}

    with ExitStack() as s:
        s.enter_context(patch.object(repository_mod, "_find_worktree", side_effect=find))
        s.enter_context(patch.object(repository_mod, "_find_retained_worktree_path", AsyncMock(return_value=(None, "worktree not found: gone-x"))))
        s.enter_context(patch.object(worktree_ops_mod, "_prunable", AsyncMock(return_value={"ok": True, "code": "merged"})))
        s.enter_context(patch.object(worktree_ops_mod, "_worktree_remove", side_effect=remove))
        assert await mod._prune_run(["gone-x", "ok-x"]) == {"ok": True, "total": 2}
        await _prune_idle()
    items = (await mod._prune_status())["items"]
    assert items["gone-x"] == {"status": "done", "error": None, "code": "already_gone"}
    assert items["ok-x"] == {"status": "done", "error": None}


# ── a pod under another name running from the worktree ──


def _remove_stubs(tmp_path, listing, status, down) -> list:
    return [
        patch.object(repository_mod, "_find_worktree", AsyncMock(return_value=(TARGET, None))),
        patch.object(repository_mod, "_real_dirty", AsyncMock(return_value=False)),
        patch.object(fleet_state_mod, "_pr_status_cached", AsyncMock(return_value={"state": "MERGED"})),
        patch.object(repository_mod, "_own_commits_count", AsyncMock(return_value=1)),
        patch.object(repository_mod, "_git", AsyncMock(return_value="aaa1111")),
        patch.object(fleet_state_mod, "_fetch_pr_head_oid", AsyncMock(return_value="aaa1111")),
        patch.object(runtime_mod, "_load_cfg", return_value=SimpleNamespace(pod_root=tmp_path, home_dir=lambda n: tmp_path / n)),
        patch.object(runtime_mod, "_POD_AVAILABLE", True),
        patch.object(pinned_rt, "require_backend", return_value=None),
        patch.object(pod_cli_mod, "listing", listing),
        patch.object(pod_cli_mod, "status", status),
        patch.object(pod_cli_mod, "down", down),
        patch.object(runtime_mod, "_run_cmd", AsyncMock(return_value=(0, "", ""))),
        patch.object(repository_mod, "_upstream_remote", AsyncMock(return_value="origin")),
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize("pin", [pod_cli_mod.PIN_PINNED, pod_cli_mod.PIN_UNREADABLE])
async def test_a_removal_refuses_another_actors_pod_on_the_checkout_before_stopping_anything(tmp_path, pin) -> None:
    listing = _Pods(running={"feat-x", "review-x"})
    status = _status(**{"review-x": {"status": "up", "pin": pin, "checkout": WT if pin == pod_cli_mod.PIN_PINNED else None}})
    down = _never("pod down")
    with ExitStack() as s:
        for cm in _remove_stubs(tmp_path, listing, status, down):
            s.enter_context(cm)
        result = await mod._worktree_remove("feat-x", force=False, _caller="prune")
    assert result["ok"] is False and result["code"] == "pod_elsewhere", result
    assert "'review-x' runs from this worktree" in result["error"]
    assert down.await_count == 0


@pytest.mark.asyncio
async def test_a_pod_from_another_checkout_does_not_hold_up_the_removal(tmp_path) -> None:
    listing = _Pods(running={"feat-x", "other"})
    status = _status(**{"other": {"status": "up", "pin": pod_cli_mod.PIN_PINNED, "checkout": "/somewhere/else"}})

    async def down(name, expected_checkout, *, expect_missing=False, timeout):
        listing.running.discard(name)
        return pod_cli_mod.DownReport(outcome="stopped", pin="pinned", refused=None, had_home=True, error=None)

    with ExitStack() as s:
        for cm in _remove_stubs(tmp_path, listing, status, AsyncMock(side_effect=down)):
            s.enter_context(cm)
        result = await mod._worktree_remove("feat-x", force=False)
    assert result["ok"] is True and result.get("stopped_pod") is True, result


@pytest.mark.asyncio
async def test_a_prune_refuses_only_the_row_another_actors_pod_runs_from(reset_prune_state) -> None:
    async def find(nm):
        return {"path": f"/wt/{nm}", "branch": nm}, None

    async def remove(nm, force=False, progress=None, _caller="handler", discard_untracked_paths=None):
        if nm == "busy-x":
            return {"ok": False, "code": "pod_elsewhere", "error": "refusing: pod 'review-x' runs from this worktree"}
        return {"ok": True, "removed": True}

    with ExitStack() as s:
        s.enter_context(patch.object(repository_mod, "_find_worktree", side_effect=find))
        s.enter_context(patch.object(worktree_ops_mod, "_prunable", AsyncMock(return_value={"ok": True, "code": "merged"})))
        s.enter_context(patch.object(worktree_ops_mod, "_worktree_remove", side_effect=remove))
        assert await mod._prune_run(["busy-x", "free-x"]) == {"ok": True, "total": 2}
        await _prune_idle()
    items = (await mod._prune_status())["items"]
    assert items["busy-x"]["status"] == "failed" and items["busy-x"]["code"] == "pod_elsewhere"
    assert items["free-x"] == {"status": "done", "error": None}


# ── the live target moved outside ──


@pytest.mark.asyncio
async def test_a_removal_reads_the_live_target_fresh_and_refuses_one_moved_onto_it(tmp_path, backend_pointer) -> None:
    """The page may have read "nothing live here" before another app made it live."""
    backend_pointer.state = live_mod.PointerState(live=WT, staged=None, staged_cancel_available=False)
    with ExitStack() as s:
        for cm in _remove_stubs(tmp_path, _Pods(), _status(), _never("pod down")):
            s.enter_context(cm)
        result = await mod._worktree_remove("feat-x", force=False)
    assert result["ok"] is False and "running the live gateway" in result["error"]
    assert backend_pointer.reads and all(backend_pointer.reads)


# ── a provision already running for the worktree ──


def _run(output: list[str], exit_code: int = 1, label: str = "provision feat-x") -> dict:
    return {"label": label, "status": "done", "exit_code": exit_code, "output": output}


def test_a_provision_that_found_another_running_says_so() -> None:
    held = ["pod: another provision of feat-x is already running; wait for it to finish, then run it again"]
    assert pods_mod.provision_code(_run(held)) == "provision_elsewhere"
    assert pods_mod.provision_code(_run(["npm ERR! code 1"])) == ""
    assert pods_mod.provision_code(_run(held, exit_code=0)) == ""
    assert pods_mod.provision_code(_run(held, label="sync")) == ""


@pytest.mark.asyncio
async def test_the_run_route_and_the_provision_status_carry_the_code() -> None:
    rid = "r-elsewhere"
    run = _run(["pod: another provision of feat-x is already running; wait for it to finish, then run it again"])
    async with runtime_mod._RUNS_LOCK:
        runtime_mod._RUNS[rid] = run
    fleet_state_mod._PROVISION_INFLIGHT["feat-x"] = rid
    try:
        resp = await http_api.api_dev_fleet_run(SimpleNamespace(query={"id": rid}))
        import json

        assert json.loads(resp.body)["code"] == "provision_elsewhere"
        status = await mod._pod_provision_status("feat-x", rid)
        assert status is not None and status["code"] == "provision_elsewhere"
    finally:
        runtime_mod._RUNS.pop(rid, None)
        fleet_state_mod._PROVISION_INFLIGHT.pop("feat-x", None)


# ── helpers ──


@pytest.fixture
def reset_prune_state():
    """Fresh prune locks for this test's loop (an asyncio lock is bound to one), and state."""
    import asyncio

    worktree_ops_mod._PRUNE_LOCK = asyncio.Lock()
    worktree_ops_mod._GIT_MUTATION_LOCK = asyncio.Lock()
    saved = dict(worktree_ops_mod._PRUNE_STATE)
    yield
    worktree_ops_mod._PRUNE_STATE.clear()
    worktree_ops_mod._PRUNE_STATE.update(saved)


async def _prune_idle() -> None:
    from kiro_crew.testing.wait import async_wait_until

    await async_wait_until(lambda: not worktree_ops_mod._PRUNE_STATE.get("running"), timeout=5)
