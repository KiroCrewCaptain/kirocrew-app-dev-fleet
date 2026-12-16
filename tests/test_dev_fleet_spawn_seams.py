"""Each start hands the backend SDK what the private start it replaced was given.

``_run_cmd`` starts the plan ``sandboxed_argv_async`` issued with ``spawn_limited``
under the default ``tool`` profile, and a provision run starts its plan under the
``build`` profile, as ``create_subprocess_limited`` was called before. Every start is
in a process group of its own, which the stop needs. The Pull + Build sync's start of
its staged runner with ``spawn_python`` is pinned in ``test_dev_fleet_app_sync.py``.
"""

from __future__ import annotations

import asyncio
import functools
import sys
from typing import Any
from unittest.mock import AsyncMock

import pytest
from dev_fleet_sdk_starts import issued_plan

from backend import fleet_state, repository, runtime, worktree_ops, worktree_ops_pods

_PIPE = asyncio.subprocess.PIPE
_STDOUT = asyncio.subprocess.STDOUT


@pytest.mark.asyncio
async def test_run_cmd_starts_the_issued_plan_under_the_tool_profile(monkeypatch):
    plans: list[Any] = []
    starts: list[tuple[Any, dict[str, Any]]] = []

    async def _prepare(argv, *, mode, env=None):
        plans.append(issued_plan(list(argv), dict(env or {})))
        return plans[-1]

    class _Proc:
        pid = 0
        returncode = 0

        async def communicate(self):
            return b"ok", b""

    async def _spawn(plan, **kw):
        starts.append((plan, kw))
        return _Proc()

    monkeypatch.setattr(runtime, "sandboxed_argv_async", _prepare)
    monkeypatch.setattr(runtime, "spawn_limited", _spawn)
    monkeypatch.setattr(runtime, "_trusted_bin", lambda name: sys.executable)
    rc, out, _err = await runtime._run_cmd([sys.executable, "-c", "pass"], cwd="/w")
    assert (rc, out) == (0, "ok")
    [(plan, kw)] = starts
    assert plan is plans[0], "the plan the preparation issued, unchanged"
    assert kw == {
        "stdin": None,
        "stdout": _PIPE,
        "stderr": _PIPE,
        "cwd": "/w",
        "start_new_session": True,
    }


@pytest.mark.asyncio
async def test_a_provision_starts_its_plan_under_the_build_profile(monkeypatch):
    plans: list[Any] = []
    captured: dict[str, Any] = {}

    async def _prepare(argv, *, mode, env=None):
        plans.append(issued_plan(list(argv), dict(env or {})))
        return plans[-1]

    async def _start_run(label, start, **kw):
        captured.update(label=label, start=start, **kw)
        return "rid-1"

    monkeypatch.setattr(worktree_ops, "_pod_checkout_guard", AsyncMock(return_value=None))
    monkeypatch.setattr(fleet_state, "_PROVISION_INFLIGHT", {})
    monkeypatch.setattr(runtime, "_warm_build_path", AsyncMock())
    monkeypatch.setattr(runtime, "_start_run", _start_run)
    monkeypatch.setattr(runtime, "_find_cli", lambda: ["kirocrew"])
    monkeypatch.setattr(repository, "_repo", lambda: "/fake/repo")
    monkeypatch.setattr(worktree_ops, "_pod_env", lambda: {})
    monkeypatch.setattr(worktree_ops, "sandboxed_argv_async", _prepare)

    assert await worktree_ops._pod_provision("feat-x") == {"ok": True, "run_id": "rid-1"}
    start = captured["start"]
    assert isinstance(start, functools.partial)
    assert start.func is worktree_ops_pods.spawn_limited
    assert start.args == (plans[0],)
    assert start.keywords == {
        "profile": "build",
        "stdin": None,
        "stdout": _PIPE,
        "stderr": _STDOUT,
        "cwd": "/fake/repo",
        "start_new_session": True,
    }
    assert captured["label"] == "provision feat-x"
