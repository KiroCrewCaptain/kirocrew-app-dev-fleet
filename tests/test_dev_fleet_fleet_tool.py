"""``pod_fleet``: the page's worktree, checkout and gateway actions that need no owner question.

* Each read and each action inside the page's own limits answers one short text, and goes to
  this app's own backend (its sandbox) with this app's token, exactly as the page's button.
* ``remove`` without ``force`` and ``prune`` send no override: the backend refuses unsaved work.
* No answer carries the token; an app that is off answers one line.
"""

from __future__ import annotations

import asyncio
from typing import Any

import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer

from backend import _host, checkout_resolution, fleet_tool, remote_pods
from test_dev_fleet_hosts import _tool

TOKEN = "app-token-never-shown-42"

FLEET = {
    "main_repo": "/src/kc",
    "sync_run_id": None,
    "worktrees": [
        {"name": "kc", "is_main": True, "is_live": True, "branch": "main", "path": "/src/kc"},
        {"name": "feat-a", "branch": "feat/a", "running": True, "port": 18801, "has_dist": True, "behind": 3,
         "pr": {"number": 12, "state": "OPEN"}, "path": "/src/kc/.worktrees/feat-a"},
        {"name": "feat-b", "branch": "feat/b", "has_dist": False, "provision_run_id": "p9", "dirty": True},
        {"name": "old", "branch": "old", "has_dist": True, "pr": {"number": 3, "state": "MERGED"}},
    ],
}


class Backend:
    """The backend's answers by route, and every call it got."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, str, Any, Any]] = []
        self.answers: dict[str, tuple[int, Any]] = {
            "/fleet": (200, FLEET),
            "/worktree": (200, {"branch": "feat/a", "commits": [{"hash": "abc", "subject": "add a"}]}),
            "/prune-candidates": (200, {"candidates": [{"name": "old", "code": "merged"}], "kept": [{"name": "feat-b", "dirty": True}]}),
            "/prune-status": (200, {"running": False}),
            "/pod/logs": (200, {"ok": True, "logs": "line one\nline two"}),
            "/run": (200, {"status": "done", "exit_code": 0, "output": ["built", "ok"]}),
            "/rebase": (200, {"ok": True, "head": "def456", "ahead": 2}),
            "/worktree/remove": (200, {"ok": True}),
            "/prune-run": (200, {"ok": True}),
            "/pod/provision/dismiss": (200, {"ok": True, "dismissed": True}),
        }

    async def __call__(self, method: str, path: str, *, query: Any = None, body: Any = None, timeout: float = 0) -> Any:
        self.calls.append((method, path, query, body))
        return self.answers[path]


@pytest.fixture
def backend(monkeypatch: pytest.MonkeyPatch) -> Backend:
    fake = Backend()
    monkeypatch.setattr(fleet_tool, "_backend", fake)
    monkeypatch.setattr(_host, "is_enabled", lambda: True)
    return fake


@pytest.mark.asyncio
async def test_list_names_each_worktree_in_one_line(backend: Backend) -> None:
    text = await _tool("pod_fleet", {"action": "list"})
    lines = text.splitlines()
    assert lines[0] == "Worktrees of /src/kc (4 of 4):"
    assert lines[1] == "  kc  main  branch=main  LIVE"
    assert lines[2] == "  feat-a  running  branch=feat/a  behind=3  pod port=18801  PR #12 open"
    assert lines[3] == "  feat-b  not built  branch=feat/b  has changes  last provision run=p9"
    assert lines[4] == "  old  merged  branch=old  PR #3 merged"
    assert (await _tool("pod_fleet", {"action": "list", "filter": "feat/b"})).splitlines()[1].startswith("  feat-b")


@pytest.mark.asyncio
async def test_the_reads_answer_from_the_backend(backend: Backend) -> None:
    assert (await _tool("pod_fleet", {"action": "worktree", "worktree": "feat-a"})).startswith(
        'Worktree feat-a: {"branch": "feat/a", "commits": [{"hash": "abc"')
    assert backend.calls[-1][2] == {"name": "feat-a"}
    text = await _tool("pod_fleet", {"action": "merged"})
    assert "1 worktree(s) prune removes" in text and "  old  merged" in text and "  feat-b  has changes" in text
    assert await _tool("pod_fleet", {"action": "logs", "worktree": "feat-a"}) == "Log of pod feat-a:\nline one\nline two"
    assert await _tool("pod_fleet", {"action": "run", "run_id": "r1"}) == "Run r1: done, exit code 0.\nbuilt\nok"


@pytest.mark.asyncio
async def test_a_pods_log_on_another_host_and_closing_its_link(backend: Backend, monkeypatch: pytest.MonkeyPatch) -> None:
    async def verb(job: str, name: str, which: str, *, lines: int = 100) -> dict[str, Any]:
        return {"logs": f"{job}/{name}/{which}/{lines}"}

    async def close(job: str, name: str) -> dict[str, Any]:
        return {"ok": True, "closed": True}

    monkeypatch.setattr(remote_pods, "verb", verb)
    monkeypatch.setattr(remote_pods, "close_link", close)
    text = await _tool("pod_fleet", {"action": "logs", "worktree": "feat-a", "host": "a1b2c3d4e5f6"})
    assert text == "Log of pod feat-a on host a1b2c3d4e5f6:\na1b2c3d4e5f6/feat-a/logs/120"
    text = await _tool("pod_fleet", {"action": "close_link", "worktree": "feat-a", "host": "a1b2c3d4e5f6"})
    assert text == "Closed the link to pod feat-a on host a1b2c3d4e5f6; the pod keeps running."
    assert "[invalid_host]" in await _tool("pod_fleet", {"action": "close_link", "worktree": "feat-a"})


@pytest.mark.asyncio
async def test_the_actions_inside_the_pages_limits_send_no_override(backend: Backend) -> None:
    assert await _tool("pod_fleet", {"action": "rebase", "worktree": "feat-a"}) == "Rebased feat-a onto main: now at def456, 2 ahead."
    assert backend.calls[-1][1:] == ("/rebase", None, {"name": "feat-a"})
    assert await _tool("pod_fleet", {"action": "remove", "worktree": "old"}) == "Removed worktree old."
    assert backend.calls[-1][3] == {"name": "old", "background": True}
    text = await _tool("pod_fleet", {"action": "prune"})
    assert text.startswith("Removing 1 worktree(s): old (merged).") and backend.calls[-1][3] == {"names": ["old"]}
    assert await _tool("pod_fleet", {"action": "dismiss", "worktree": "feat-b"}) == "Dismissed feat-b's provision run p9."
    assert backend.calls[-1][3] == {"name": "feat-b", "run_id": "p9"}
    assert (await _tool("pod_fleet", {"action": "dismiss", "worktree": "feat-a"})).startswith("Nothing to dismiss")


@pytest.mark.asyncio
async def test_prune_never_calls_a_closed_pull_requests_worktree_merged(backend: Backend) -> None:
    backend.answers["/prune-candidates"] = (200, {"candidates": [
        {"name": "old", "code": "merged"},
        {"name": "gone", "code": "closed", "unmerged_commits": False},
        {"name": "ahead", "code": "closed", "unmerged_commits": True},
    ], "kept": []})
    text = await _tool("pod_fleet", {"action": "merged"})
    assert "  gone  pull request closed without a merge\n" in text + "\n"
    assert "  ahead  pull request closed without a merge; it has commits main does not have" in text
    assert "merged worktree" not in text
    text = await _tool("pod_fleet", {"action": "prune"})
    assert text.startswith("Removing 3 worktree(s): old (merged), gone (pull request closed without a merge), ")
    assert "merged worktree" not in text


@pytest.mark.asyncio
async def test_a_refusal_is_one_error_line_that_names_the_owner_path(backend: Backend) -> None:
    backend.answers["/worktree/remove"] = (200, {"ok": False, "error": "refusing: feat-b has uncommitted changes"})
    text = await _tool("pod_fleet", {"action": "remove", "worktree": "feat-b"})
    assert text == ("Error: pod fleet remove 'feat-b' failed [http_200]: refusing: feat-b has uncommitted changes "
                    "(to discard its work, action=remove force=true asks the owner)")
    backend.answers["/rebase"] = (200, {"ok": True, "conflict": True})
    assert "stopped at a conflict and was aborted" in await _tool("pod_fleet", {"action": "rebase", "worktree": "feat-a"})


@pytest.mark.asyncio
async def test_the_checkout_read_names_the_choice_and_the_ones_found(backend: Backend, monkeypatch: pytest.MonkeyPatch) -> None:
    async def current() -> str:
        return "/src/kc"

    monkeypatch.setattr(fleet_tool, "_current", current)
    monkeypatch.setattr(checkout_resolution, "choices", lambda: {
        "current": "/src/kc", "source": "chosen", "chosen": {"path": "/src/kc"}, "env_override": False,
        "checkouts": [{"path": "/src/kc"}, {"path": "/src/other"}]})
    monkeypatch.setattr(checkout_resolution, "fetch_bases_for", lambda p: True)
    monkeypatch.setattr(remote_pods, "up_takes_fetch_bases", lambda: True)
    text = await _tool("pod_fleet", {"action": "checkout"})
    assert text.splitlines()[0] == "Checkout: /src/kc (found by chosen)"
    assert "Fetching missing bases for a host pod: on" in text and text.endswith("  /src/kc\n  /src/other")


@pytest.mark.asyncio
async def test_a_bad_call_and_an_app_that_is_off_are_one_line(backend: Backend, monkeypatch: pytest.MonkeyPatch) -> None:
    assert "[invalid_worktree]" in await _tool("pod_fleet", {"action": "rebase"})
    assert "[invalid_action]" in await _tool("pod_fleet", {"action": "open"})
    monkeypatch.setattr(_host, "is_enabled", lambda: False)
    assert await _tool("pod_fleet", {"action": "list"}) == fleet_tool._OFF
    assert backend.calls == []


@pytest.mark.asyncio
async def test_the_backend_call_goes_to_this_apps_proxy_with_its_token_and_never_says_it(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[Any] = []

    async def fleet(request: web.Request) -> web.Response:
        seen.append((request.path, dict(request.query)))
        return web.json_response({"error": f"echo {request.query.get('token')}"}, status=500)

    app = web.Application()
    app.router.add_get("/apps/dev-fleet/api/fleet", fleet)
    server = TestServer(app)
    await server.start_server()
    try:
        async def token() -> str:
            return TOKEN

        monkeypatch.setattr(_host, "gateway_origin", lambda: str(server.make_url("")).rstrip("/"))
        monkeypatch.setattr(_host, "app_token", token)
        monkeypatch.setattr(_host, "is_enabled", lambda: True)
        text = await _tool("pod_fleet", {"action": "list"})
    finally:
        await server.close()
    assert seen == [("/apps/dev-fleet/api/fleet", {"token": TOKEN})]
    assert TOKEN not in text and text.startswith("Error: pod fleet")


@pytest.mark.asyncio
async def test_a_call_given_up_on_has_no_known_outcome_and_the_backend_goes_on(monkeypatch: pytest.MonkeyPatch) -> None:
    gate, finished = asyncio.Event(), asyncio.Event()

    async def remove(request: web.Request) -> web.Response:
        await gate.wait()
        finished.set()
        return web.json_response({"ok": True})

    async def slow(request: web.Request) -> web.Response:
        # The gateway's proxy, which stopped waiting for the backend.
        return web.json_response({"error": "backend timeout"}, status=504)

    async def token() -> str:
        return TOKEN

    app = web.Application()
    app.router.add_post("/apps/dev-fleet/api/worktree/remove", remove)
    app.router.add_post("/apps/dev-fleet/api/sync", slow)
    # An AppRunner, as `web.run_app` in backend/server.py makes: a TestServer cancels a
    # handler whose client went away, and the backend does not.
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    host, port = runner.addresses[0][:2]
    monkeypatch.setattr(_host, "gateway_origin", lambda: f"http://{host}:{port}")
    monkeypatch.setattr(_host, "app_token", token)
    try:
        for path in ("/worktree/remove", "/sync"):
            with pytest.raises(fleet_tool.FleetError) as err:
                await fleet_tool._backend("POST", path, body={}, timeout=0.2)
            assert err.value.code == fleet_tool.NO_ANSWER and "may still be running" in err.value.text
            assert TOKEN not in err.value.text
        gate.set()
        await asyncio.wait_for(finished.wait(), 10)
    finally:
        gate.set()
        await runner.cleanup()
    # Nothing listens there now: the call was never sent.
    with pytest.raises(fleet_tool.FleetError) as err:
        await fleet_tool._backend("POST", "/sync", body={})
    assert err.value.code == "backend_unreachable"
