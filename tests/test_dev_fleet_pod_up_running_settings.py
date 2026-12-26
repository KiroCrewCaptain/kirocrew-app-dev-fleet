"""``pod_up`` on a pod that already runs still records the settings it is given.

``kirocrew pod up`` on a running pod does not restart it: it records the boot settings
(``--memory``, ``--cpu``, ``--env``, ``--sign-in``, and a clear for each env override it is
not given) for the next boot, and leaves the pod running. So Dev Fleet answers a running
pod from its own fresh read only when there is nothing to record and nothing to clear;
otherwise the CLI runs, and the answer says the settings take effect on a restart.
"""

from __future__ import annotations

from contextlib import ExitStack
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest

from backend import _vendored, agent_pod_api, agent_tools, repository, runtime
from backend import worktree_ops_pods as pods


def _running(path: str) -> dict[str, Any]:
    return {"ok": True, "code": "already_running", "notice": pods.ALREADY_RUNNING_NOTE, "name": "feat-x",
            "checkout": path, "port": 9201, "health": 200}


def _env_dir(tmp_path: Path, text: str | None) -> _vendored.PodEnvFiles:
    files = _vendored.PodEnvFiles(tmp_path / "pods")
    files.pods_dir.mkdir()
    if text is not None:
        files.env_file("feat-x").write_text(text, encoding="utf-8")
    return files


async def _up(tmp_path: Path, env_text: str | None, **settings: Any) -> tuple[dict[str, Any], AsyncMock]:
    wt = tmp_path / "wt"
    wt.mkdir()
    locked = AsyncMock(return_value={"ok": True, "checkout": str(wt), "port": 9201})
    with ExitStack() as s:
        s.enter_context(patch.object(repository, "_find_worktree", AsyncMock(return_value=({"path": str(wt)}, None))))
        s.enter_context(patch.object(pods, "_already_running", AsyncMock(return_value=_running(str(wt)))))
        s.enter_context(patch.object(runtime, "_load_cfg", lambda: _env_dir(tmp_path, env_text)))
        s.enter_context(patch.object(pods, "_pod_up_locked", locked))
        result = await pods._pod_up("feat-x", **settings)
    return result, locked


@pytest.mark.asyncio
@pytest.mark.parametrize("settings,argv", [
    ({"memory": "8G"}, ["--memory", "8G"]),
    ({"cpu": "300%"}, ["--cpu", "300%"]),
    ({"env": {"KIROCREW_FAKE_ACP_SCRIPT": "/abs/script.json"}}, ["--env=KIROCREW_FAKE_ACP_SCRIPT=/abs/script.json"]),
    ({"sign_in": "api-key"}, ["--sign-in=api-key"]),
])
async def test_settings_for_a_running_pod_are_recorded_for_its_next_boot(
    tmp_path: Path, settings: dict[str, Any], argv: list[str],
) -> None:
    result, locked = await _up(tmp_path, None, **settings)
    assert locked.await_args.args == ("feat-x", "up", argv)
    assert result["ok"] is True and result["code"] == "recorded_for_next_boot"
    assert "take effect when the pod restarts (pod_restart" in result["notice"]


@pytest.mark.asyncio
async def test_an_override_a_bare_pod_up_clears_reaches_the_cli(tmp_path: Path) -> None:
    result, locked = await _up(tmp_path, "CHECKOUT='/wt'\nKIROCREW_FAKE_ACP_SCRIPT='/abs/script.json'\n")
    assert locked.await_args.args == ("feat-x", "up", [])
    assert result["code"] == "recorded_for_next_boot"


@pytest.mark.asyncio
@pytest.mark.parametrize("env_text", [None, "CHECKOUT='/wt'\nKIROCREW_FAKE_ACP_SCRIPT=''\n"])
async def test_a_running_pod_with_nothing_to_record_or_clear_is_answered_as_it_is(
    tmp_path: Path, env_text: str | None,
) -> None:
    result, locked = await _up(tmp_path, env_text)
    assert locked.await_count == 0
    assert result["code"] == "already_running" and result["notice"] == pods.ALREADY_RUNNING_NOTE


def test_the_env_read_keeps_the_pin_read_as_it_was(tmp_path: Path) -> None:
    files = _env_dir(tmp_path, "\ufeffCHECKOUT=\"/wt\"\nMEMORY=4G\n")
    assert pods._read_pin_strict(files, "feat-x") == (True, "/wt")
    assert pods._read_env_strict(files, "feat-x") == {"CHECKOUT": "/wt", "MEMORY": "4G"}
    assert pods._read_pin_strict(files, "other") == (False, None)


@pytest.mark.asyncio
@pytest.mark.parametrize("args", [
    {"memory": "16G"},
    {"env": ["KIROCREW_FAKE_ACP_SCRIPT={script}"]},
    {"sign_in": "api_key"},
])
async def test_the_pod_up_tool_says_the_settings_wait_for_a_restart(
    tmp_path: Path, args: dict[str, Any],
) -> None:
    """The agent reads the tool's text: the pod was left running, nothing new is in force."""
    wt = tmp_path / "wt"
    wt.mkdir()
    script = tmp_path / "script.json"
    script.write_text("{}", encoding="utf-8")
    if "env" in args:
        args = {"env": [e.format(script=script) for e in args["env"]]}
    # What the CLI answers for a running pod it recorded settings for: the recorded ceiling.
    locked = AsyncMock(return_value={"ok": True, "checkout": str(wt), "port": 9201, "memory": "16G", "cpu": ""})

    async def _run(op: Any) -> dict[str, Any]:
        return await op()

    with ExitStack() as s:
        s.enter_context(patch.object(repository, "_find_worktree", AsyncMock(return_value=({"path": str(wt)}, None))))
        s.enter_context(patch.object(pods, "_already_running", AsyncMock(return_value=_running(str(wt)))))
        s.enter_context(patch.object(runtime, "_load_cfg", lambda: _env_dir(tmp_path, None)))
        s.enter_context(patch.object(pods, "_pod_up_locked", locked))
        s.enter_context(patch.object(agent_pod_api, "_run_op", _run))
        text = (await agent_tools.pod_up({"worktree": "feat-x", **args}))["text"]
    assert locked.await_count == 1, text
    assert f"note: {pods.RECORDED_NOTE}" in text.splitlines()
    assert "limits:" not in text
    assert "Pod `feat-x` is already up on port 9201." in text.splitlines()
