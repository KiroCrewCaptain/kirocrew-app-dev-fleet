"""A removal that outlives its request says so, and says later how it ended.

Kiro Crew's app proxy gives a whole request 30 seconds and the removal goes on after
it, so a ``background`` removal (the agent's tool, the owner's action) answers within
that with a run to read instead of a failure.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest

from backend import fleet_tool, repository, runtime, server, worktree_ops
from kiro_crew.testing.wait import async_wait_until


def _request(body: dict[str, Any]) -> MagicMock:
    request = MagicMock()
    request.read = AsyncMock(return_value=json.dumps(body).encode())
    request.json = AsyncMock(return_value=body)
    request.content_length = 1
    request.can_read_body = True
    request.headers = {}
    return request


async def _remove(body: dict[str, Any]) -> dict[str, Any]:
    resp = await server.api_dev_fleet_worktree_remove(_request(body))
    return json.loads(resp.body)


async def _run(run_id: str) -> dict[str, Any]:
    request = MagicMock()
    request.query = {"id": run_id}
    resp = await server.api_dev_fleet_run(request)
    return json.loads(resp.body)


@pytest.fixture
def removal(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    """A removal of ``wt`` that ends when ``gate`` is set, with ``answer``."""
    state: dict[str, Any] = {"gate": asyncio.Event(), "answer": {"ok": True}, "calls": []}

    async def remove(name: str, force: bool = False, *, discard_untracked_paths: Any = None) -> dict:
        state["calls"].append((name, force, discard_untracked_paths))
        await state["gate"].wait()
        return dict(state["answer"])

    monkeypatch.setattr(repository, "_valid_worktree_names", AsyncMock(return_value={"wt"}))
    monkeypatch.setattr(worktree_ops, "_worktree_remove", remove)
    monkeypatch.setattr(worktree_ops, "_REMOVE_ANSWER_SECS", 0.01)
    state["rows"] = []

    class _Audit:
        def record(self, operation: str, outcome: str, *, resources: str = "", error: str = "") -> None:
            state["rows"].append((operation, outcome, resources, error))

    monkeypatch.setattr(runtime, "_audit", lambda: _Audit())
    return state


@pytest.mark.asyncio
@pytest.mark.parametrize("answer,exit_code,line,ended", [
    ({"ok": True}, 0, "Removed worktree wt.", ("success", "wt", "")),
    ({"ok": False, "error": "worktree has uncommitted changes"}, 1, "Not removed: worktree has uncommitted changes",
     ("denied", "wt", "worktree has uncommitted changes")),
])
async def test_a_long_removal_answers_still_running_then_how_it_ended(
    removal: dict[str, Any], answer: dict, exit_code: int, line: str, ended: tuple[str, str, str],
) -> None:
    removal["answer"] = answer
    said = await _remove({"name": "wt", "force": True, "background": True, "discard_untracked_paths": ["a.txt"]})
    assert said["ok"] is True and said["code"] == "still_running", said
    assert (await _run(said["run_id"]))["status"] == "running"
    # The event log never says success for a removal that may still be refused.
    assert removal["rows"] == [("dev_fleet_worktree_remove", "started", "wt", "")]
    removal["gate"].set()
    await async_wait_until(lambda: runtime._RUNS[said["run_id"]]["status"] == "done")
    read = await _run(said["run_id"])
    assert (read["exit_code"], read["output"]) == (exit_code, [line])
    assert removal["calls"] == [("wt", True, ["a.txt"])]
    assert removal["rows"][1:] == [("dev_fleet_worktree_remove", *ended)]


@pytest.mark.asyncio
async def test_a_short_removal_answers_as_before(
    removal: dict[str, Any], monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(worktree_ops, "_REMOVE_ANSWER_SECS", 30.0)
    removal["gate"].set()
    assert await _remove({"name": "wt", "background": True}) == {"ok": True}
    assert removal["rows"] == [("dev_fleet_worktree_remove", "success", "wt", "")]


@pytest.mark.asyncio
async def test_shutdown_cancels_a_removal_still_running(removal: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(runtime, "_ACTIVE_RUNS", {})
    monkeypatch.setattr(runtime, "_SHUTDOWN_IN_PROGRESS", False)
    monkeypatch.setattr(runtime, "_SHUTDOWN_ADMISSION_LOCK", asyncio.Lock())
    for name in ("_refresher_task", "_warm_task", "_reaper_task", "_prune_task"):
        monkeypatch.setattr(worktree_ops, name, None)
    monkeypatch.setattr(server.thread_pool, "stop_blocking_executor", lambda: None)
    said = await _remove({"name": "wt", "background": True})
    tasks = list(worktree_ops._remove_tasks)
    assert len(tasks) == 1
    await server.dev_fleet_cleanup(MagicMock())
    assert tasks[0].done() and not worktree_ops._remove_tasks
    await async_wait_until(lambda: runtime._RUNS[said["run_id"]]["status"] == "done")
    assert runtime._RUNS[said["run_id"]]["exit_code"] == 1
    assert [row[1:] for row in removal["rows"]] == [("started", "wt", ""), ("failure", "wt", "cancelled")]


@pytest.mark.asyncio
async def test_the_agents_remove_names_the_run_of_a_removal_still_running(monkeypatch: pytest.MonkeyPatch) -> None:
    backend = AsyncMock(return_value=(200, {"ok": True, "code": "still_running", "run_id": "ab12"}))
    monkeypatch.setattr(fleet_tool, "_backend", backend)
    said = (await fleet_tool._remove("wt", False))["text"]
    assert "still running" in said and "action=run run_id=ab12" in said and "Removed" not in said
    # A restart of the backend forgets the run.
    assert "action=worktree worktree=wt: not found means removed" in said
    assert backend.await_args.kwargs["body"] == {"name": "wt", "background": True}
