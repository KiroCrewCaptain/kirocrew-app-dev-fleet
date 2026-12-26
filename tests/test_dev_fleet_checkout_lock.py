"""Exclusion across processes on one checkout (``backend/checkout_lock.py``).

Another app, or a second copy of this one, may drive the same checkout from another
process. Every test here that is about exclusion starts a second, real Python process
that takes or holds the checkout's lock, and this process then acts:

1. a pod start, a remote ship and a removal of a worktree another process holds answer
   ``busy_elsewhere`` with the holder, and run once the holder has crashed;
2. Pull+Build of a checkout another process syncs answers ``busy_elsewhere``; this
   process's own run holds the lock until its end;
3. a background fetch another process stamped within the cycle is skipped, and a fetch
   this process makes is stamped for the others.

And the rules that make the rest safe: two reapers (4), one release worktree name per
checkout (5), and two processes that name different checkouts (6).
"""

from __future__ import annotations

import asyncio
import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from aiohttp import web
from kiro_crew.testing.wait import FALLBACK_TIMEOUT_SECS
from dev_fleet_pod_cli_helpers import _pod_cli_reads_the_runtime  # noqa: F401 - fixture

import backend.server as mod
from backend import checkout_lock, live, release_worktree, repository, runtime, worktree_ops
from backend._host import OPTIONAL_SEAM_LEVELS as LEVELS
from backend import worktree_ops_sync as sync_mod

ROOT = Path(__file__).resolve().parents[1]

pytestmark = pytest.mark.usefixtures("backend_pointer")

#: The second process: takes one lock (or stamps a fetch), says so, and holds it until
#: it is killed. With ``try`` it only reports whether it could take the lock.
_CHILD = r"""
import json, sys, time
sys.path.insert(0, sys.argv[1])
from backend import checkout_lock
mode, repo, name = sys.argv[2], sys.argv[3], sys.argv[4]
if mode == "stamp":
    checkout_lock.stamp_fetch(repo)
    print("stamped", flush=True)
    sys.exit(0)
if mode == "recent":
    print("recent" if checkout_lock.fetched_recently(repo, 60) else "stale", flush=True)
    sys.exit(0)
got = checkout_lock.try_hold(repo, name, what="held by the test's other process")
if mode == "try":
    print("busy" if isinstance(got, checkout_lock.Busy) else "held" if got else "none", flush=True)
    sys.exit(0)
print("held" if isinstance(got, checkout_lock.Held) else "busy", flush=True)
while True:
    time.sleep(1)
"""


def _git(*args: str, cwd: Path) -> None:
    subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True,
                   env={**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"})


@pytest.fixture
def repo(tmp_path: Path) -> tuple[Path, Path]:
    """A real main checkout with one linked worktree: ``(main, worktree)``."""
    main = tmp_path / "repo"
    main.mkdir()
    _git("init", "-q", "-b", "main", cwd=main)
    _git("-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init", cwd=main)
    wt = main / ".worktrees" / "feat-x"
    _git("worktree", "add", "-q", "-b", "feat-x", str(wt), cwd=main)
    return main, wt


class _Other:
    """The second process."""

    def __init__(self, mode: str, repo: Path, name: str = "", env: dict[str, str] | None = None) -> None:
        self.proc = subprocess.Popen(
            [sys.executable, "-c", _CHILD, str(ROOT), mode, str(repo), name],
            stdout=subprocess.PIPE, text=True, env={**os.environ, **(env or {})},
        )
        assert self.proc.stdout is not None
        self.first = self.proc.stdout.readline().strip()

    def crash(self) -> None:
        """Kill it as a crash would: no cleanup runs, the OS drops its lock."""
        if self.proc.poll() is None:
            self.proc.send_signal(signal.SIGKILL if hasattr(signal, "SIGKILL") else signal.SIGTERM)
        self.proc.wait(timeout=FALLBACK_TIMEOUT_SECS)


@pytest.fixture
def other():
    started: list[_Other] = []

    def _start(*args, **kwargs) -> _Other:
        o = _Other(*args, **kwargs)
        started.append(o)
        return o

    yield _start
    for o in started:
        o.crash()


def _try_elsewhere(repo: Path, name: str) -> str:
    o = _Other("try", repo, name)
    o.proc.wait(timeout=FALLBACK_TIMEOUT_SECS)
    return o.first


# ── where the lock lives ──


def test_the_lock_lives_in_the_repositorys_common_git_directory(repo) -> None:
    main, wt = repo
    assert checkout_lock.common_dir(str(main)) == Path(os.path.realpath(main / ".git"))
    # A linked worktree reads the same common directory through its .git file.
    assert checkout_lock.common_dir(str(wt)) == checkout_lock.common_dir(str(main))
    assert checkout_lock.common_dir(str(main.parent)) is None
    # Named for the checkout, not the app: no app name in the file names.
    assert "dev-fleet" not in checkout_lock.worktree_lock_name(str(wt)) + checkout_lock.SYNC + checkout_lock.LOCK_DIR


# ── 1. a worktree's pod start, ship and removal ──


def _found(path: Path):
    return patch.object(repository, "_find_worktree", AsyncMock(return_value=({"path": str(path), "branch": "feat-x", "is_main": False}, None)))


@pytest.mark.asyncio
async def test_a_pod_start_on_a_worktree_another_process_holds_is_busy_elsewhere(repo, other) -> None:
    _main, wt = repo
    holder = other("hold", wt, checkout_lock.worktree_lock_name(str(wt)))
    assert holder.first == "held"
    with _found(wt), patch.object(runtime, "_POD_AVAILABLE", True), \
            patch.object(worktree_ops, "_pod_up_locked", AsyncMock(return_value={"ok": True})) as started:
        result = await mod._pod_up("feat-x")
        assert result["ok"] is False and result["code"] == checkout_lock.BUSY_ELSEWHERE, result
        assert result["holder"]["pid"] == holder.proc.pid
        assert f"process {holder.proc.pid}" in result["error"]
        assert started.await_count == 0
        # A crash releases it: the next start runs.
        holder.crash()
        assert (await mod._pod_up("feat-x")) == {"ok": True}
        assert started.await_count == 1


@pytest.mark.asyncio
async def test_a_removal_of_a_worktree_another_process_holds_is_busy_elsewhere(repo, other) -> None:
    _main, wt = repo
    holder = other("hold", wt, checkout_lock.worktree_lock_name(str(wt)))
    with _found(wt), patch.object(worktree_ops, "_worktree_remove_locked", AsyncMock(return_value={"ok": True})) as removed:
        result = await mod._worktree_remove("feat-x")
        assert result["code"] == checkout_lock.BUSY_ELSEWHERE and removed.await_count == 0
        holder.crash()
        assert (await mod._worktree_remove("feat-x")) == {"ok": True}


@pytest.mark.asyncio
async def test_this_process_holds_the_worktree_while_it_starts_a_pod(repo) -> None:
    _main, wt = repo
    seen: list[str] = []

    async def _inside(name, verb, extra):
        seen.append(await asyncio.to_thread(_try_elsewhere, wt, checkout_lock.worktree_lock_name(str(wt))))
        return {"ok": True}

    with _found(wt), patch.object(runtime, "_POD_AVAILABLE", False), \
            patch.object(worktree_ops, "_pod_up_locked", side_effect=_inside):
        assert (await mod._pod_up("feat-x")) == {"ok": True}
    assert seen == ["busy"]
    # Released afterwards.
    assert _try_elsewhere(wt, checkout_lock.worktree_lock_name(str(wt))) == "held"


def test_two_worktrees_are_two_locks(repo, other) -> None:
    main, wt = repo
    other("hold", wt, checkout_lock.worktree_lock_name(str(wt)))
    assert _try_elsewhere(main, checkout_lock.worktree_lock_name(str(main))) == "held"


# ── 2. Pull+Build of the main checkout ──


@pytest.mark.asyncio
async def test_pull_build_another_process_runs_is_busy_elsewhere(repo, other, monkeypatch) -> None:
    main, _wt = repo
    holder = other("hold", main, checkout_lock.SYNC)
    monkeypatch.setattr(repository, "_repo", lambda: str(main))
    monkeypatch.setattr(sync_mod, "_SYNC_RID", None)
    monkeypatch.setattr(runtime, "_SYNC_LOCK", asyncio.Lock())
    with patch.object(sync_mod, "_sync_start_locked", AsyncMock(return_value={"ok": True, "run_id": "r"})) as start:
        result = await mod._sync()
        assert result["ok"] is False and result["code"] == checkout_lock.BUSY_ELSEWHERE
        assert "Pull+Build" in result["error"] and start.await_count == 0
        holder.crash()
        assert (await mod._sync()) == {"ok": True, "run_id": "r"}
    # This process's run holds the lock until its end.
    assert _try_elsewhere(main, checkout_lock.SYNC) == "busy"
    sync_mod._sync_finished()
    assert _try_elsewhere(main, checkout_lock.SYNC) == "held"


@pytest.mark.asyncio
async def test_a_sync_that_does_not_start_gives_the_lock_back(repo, monkeypatch) -> None:
    main, _wt = repo
    monkeypatch.setattr(repository, "_repo", lambda: str(main))
    monkeypatch.setattr(sync_mod, "_SYNC_RID", None)
    monkeypatch.setattr(runtime, "_SYNC_LOCK", asyncio.Lock())
    with patch.object(sync_mod, "_sync_start_locked", AsyncMock(return_value={"ok": False, "error": "refused"})):
        assert (await mod._sync())["ok"] is False
    assert _try_elsewhere(main, checkout_lock.SYNC) == "held"


# ── 3. the background fetch ──


async def _one_refresh_cycle(main: Path, monkeypatch) -> list[list[str]]:
    calls: list[list[str]] = []

    async def _run(cmd, **_kw):
        calls.append(list(cmd))
        return 0, "", ""

    async def _stop(_secs):
        raise asyncio.CancelledError

    monkeypatch.setattr(repository, "_repo", lambda: str(main))
    monkeypatch.setattr(repository, "_upstream_remote", AsyncMock(return_value="origin"))
    monkeypatch.setattr(runtime, "_run_cmd", _run)
    monkeypatch.setattr(worktree_ops.fleet_state, "_fleet_refresh", AsyncMock(return_value={}))
    monkeypatch.setattr(worktree_ops, "reap_stale_tmp_packs", lambda _repo: None)
    monkeypatch.setattr(worktree_ops.asyncio, "sleep", _stop)
    with pytest.raises(asyncio.CancelledError):
        await worktree_ops._status_refresher()
    return [c for c in calls if "fetch" in c]


@pytest.mark.asyncio
async def test_a_fetch_another_process_just_made_is_skipped(repo, monkeypatch) -> None:
    main, _wt = repo
    assert _Other("stamp", main).first == "stamped"
    assert await _one_refresh_cycle(main, monkeypatch) == []


@pytest.mark.asyncio
async def test_this_processs_fetch_is_stamped_for_the_others(repo, monkeypatch) -> None:
    main, _wt = repo
    assert _Other("recent", main).first == "stale"
    fetches = await _one_refresh_cycle(main, monkeypatch)
    assert len(fetches) == 1
    assert _Other("recent", main).first == "recent"


def test_an_old_stamp_does_not_skip_a_fetch(repo) -> None:
    main, _wt = repo
    stamp = checkout_lock.common_dir(str(main)) / checkout_lock.LOCK_DIR / checkout_lock.FETCH_STAMP
    stamp.parent.mkdir(exist_ok=True)
    stamp.write_text(json.dumps({"at": time.time() - 3600}), encoding="utf-8")
    assert checkout_lock.fetched_recently(str(main), 60) is False


# ── 4. two reapers ──


@pytest.mark.asyncio
@pytest.mark.parametrize("code", ["already_gone", checkout_lock.BUSY_ELSEWHERE, "pod_elsewhere"])
async def test_the_second_reaper_skips_what_another_actor_has(monkeypatch, code: str) -> None:
    monkeypatch.setattr(worktree_ops, "_prune_candidates", AsyncMock(return_value={"candidates": [{"name": "wt-a", "code": "merged"}]}))
    answer = {"ok": code == "already_gone", "code": code, "error": None if code == "already_gone" else "held elsewhere"}
    monkeypatch.setattr(worktree_ops, "_worktree_remove", AsyncMock(return_value=answer))
    res = await worktree_ops._auto_prune_once()
    assert res == {"removed": [], "failed": [], "skipped": [{"name": "wt-a", "code": code}], "error": None}


# ── 5. one release worktree name per checkout ──


def test_the_release_worktree_is_one_name_per_checkout_whatever_the_app(repo) -> None:
    main, _wt = repo
    here = release_worktree.worktree_path(str(main))
    out = subprocess.run(
        [sys.executable, "-c",
         "import sys; sys.path.insert(0, sys.argv[1]); from backend import release_worktree as r; print(r.worktree_path(sys.argv[2]))",
         str(ROOT), str(main)],
        capture_output=True, text=True, check=True, env={**os.environ, "KIROCREW_APP_NAME": "another-app"},
    ).stdout.strip()
    assert out == here
    # The name is claimed by os.mkdir, so the second creator gets an ordinary refusal.
    os.makedirs(here)
    assert release_worktree._dest_refusal(str(main), here)["code"] == "path_exists"


# ── 6. two processes, two checkouts ──


def test_two_processes_on_two_checkouts_hold_out_neither(tmp_path: Path, other) -> None:
    a, b = tmp_path / "a", tmp_path / "b"
    for r in (a, b):
        r.mkdir()
        _git("init", "-q", cwd=r)
    assert other("hold", a, checkout_lock.SYNC).first == "held"
    assert _try_elsewhere(b, checkout_lock.SYNC) == "held"
    assert _try_elsewhere(a, checkout_lock.SYNC) == "busy"


def test_a_checkout_with_no_git_directory_takes_no_lock(tmp_path: Path) -> None:
    assert checkout_lock.try_hold(str(tmp_path), checkout_lock.SYNC, what="x") is None


# ``live`` is imported for the pointer fixture this module's autouse marker installs.
assert live


# ── 1b. every locked outcome answers ``busy_elsewhere``, on the routes and in the tools ──


def _holder_named(body: dict, holder: _Other) -> None:
    assert body["ok"] is False and body["code"] == checkout_lock.BUSY_ELSEWHERE, body
    assert body["holder"] == {"pid": holder.proc.pid, "app": "dev-fleet"}, body
    assert f"process {holder.proc.pid}" in body["error"] and "app dev-fleet" in body["error"]


def _json(resp) -> dict:
    return json.loads(resp.body)


@pytest.fixture
def held_worktree(repo, other):
    """A worktree another process holds, found by name, with pods available here."""
    _main, wt = repo
    holder = other("hold", wt, checkout_lock.worktree_lock_name(str(wt)))
    assert holder.first == "held"
    with _found(wt), patch.object(runtime, "_POD_AVAILABLE", True), \
            patch.object(worktree_ops, "_pod_checkout_guard", AsyncMock(return_value=None)), \
            patch.object(worktree_ops, "_pod_up_locked", AsyncMock(return_value={"ok": True})), \
            patch.object(worktree_ops, "_reads_down", AsyncMock(return_value=False)), \
            patch.object(worktree_ops, "_already_running", AsyncMock(return_value=None)), \
            patch.object(worktree_ops.pod_trust, "start_refusal", AsyncMock(return_value="")):
        yield holder


@pytest.mark.asyncio
@pytest.mark.parametrize("verb", ["up", *(() if os.name == "nt" else ("restart",)), "down"])
async def test_the_pod_routes_answer_busy_elsewhere_with_the_holder(held_worktree, verb: str) -> None:
    """The page's pod-up / pod-restart / pod-down and the agent's pod/* routes share these."""
    from backend import agent_pod_api, pod_cli

    with patch.object(pod_cli, "down", AsyncMock(side_effect=AssertionError("no stop runs"))):
        call = {
            "up": agent_pod_api.pod_up_response,
            "restart": agent_pod_api.pod_restart_response,
            "down": agent_pod_api.pod_down_response,
        }[verb]
        resp = await call({"worktree": "feat-x"})
    assert resp.status == 409
    _holder_named(_json(resp), held_worktree)


@pytest.mark.asyncio
@pytest.mark.parametrize("tool", ["pod_up", *(() if os.name == "nt" else ("pod_restart",)), "pod_down"])
async def test_the_pod_tools_say_busy_elsewhere_with_the_holder(held_worktree, tool: str, monkeypatch) -> None:
    from test_dev_fleet_hosts import _tool

    from backend import pod_cli

    monkeypatch.setattr("backend.agent_pod_api.host_exec_granted", lambda: True)
    with patch.object(pod_cli, "down", AsyncMock(side_effect=AssertionError("no stop runs"))):
        text = await _tool(tool, {"worktree": "feat-x"})
    assert "[busy_elsewhere]" in text, text
    assert f"process {held_worktree.proc.pid}" in text and "app dev-fleet" in text


@pytest.mark.asyncio
async def test_this_processs_own_hold_does_not_refuse_its_stop(repo) -> None:
    """A stop while this process itself starts or removes the pod is not "elsewhere"."""
    from backend import pod_cli

    _main, wt = repo
    held = checkout_lock.try_hold(str(wt), checkout_lock.worktree_lock_name(str(wt)), what="pod up feat-x")
    assert isinstance(held, checkout_lock.Held)
    try:
        with _found(wt), patch.object(runtime, "_POD_AVAILABLE", False), \
                patch.object(worktree_ops, "_pod_checkout_guard", AsyncMock(return_value=None)), \
                patch.object(worktree_ops, "_reads_down", AsyncMock(return_value=False)), \
                patch.object(pod_cli, "down", AsyncMock(side_effect=pod_cli.PodCliError("ran"))) as down:
            result = await mod._pod_down("feat-x")
        assert down.await_count == 1 and result == {"ok": False, "error": "ran"}, result
    finally:
        held.release()


@pytest.mark.asyncio
async def test_the_removal_and_pull_build_routes_answer_busy_elsewhere(repo, other, monkeypatch) -> None:
    """The backend's own routes hand the action's answer on: the code and the holder."""
    from aiohttp.test_utils import TestClient, TestServer

    from backend import http_api

    main, wt = repo
    app = web.Application()
    app.router.add_post("/api/worktree/remove", http_api.api_dev_fleet_worktree_remove)
    app.router.add_post("/api/sync", http_api.api_dev_fleet_sync)
    monkeypatch.setattr(repository, "_valid_worktree_names", AsyncMock(return_value={"feat-x"}))
    monkeypatch.setattr(repository, "_repo", lambda: str(main))
    monkeypatch.setattr(sync_mod, "_SYNC_RID", None)
    monkeypatch.setattr(runtime, "_SYNC_LOCK", asyncio.Lock())
    holder = other("hold", wt, checkout_lock.worktree_lock_name(str(wt)))
    syncer = other("hold", main, checkout_lock.SYNC)
    async with TestClient(TestServer(app)) as client:
        with _found(wt), patch.object(worktree_ops, "_worktree_remove_locked", AsyncMock(side_effect=AssertionError)):
            resp = await client.post("/api/worktree/remove", json={"name": "feat-x"})
            _holder_named(await resp.json(), holder)
        with patch.object(sync_mod, "_sync_start_locked", AsyncMock(side_effect=AssertionError)):
            resp = await client.post("/api/sync", json={})
            body = await resp.json()
            assert body["code"] == checkout_lock.BUSY_ELSEWHERE and body["holder"]["pid"] == syncer.proc.pid
            assert "Pull+Build" in body["error"]


@pytest.mark.asyncio
async def test_a_remote_ship_answers_busy_elsewhere_with_the_holder(held_worktree, gateway_ctx, monkeypatch) -> None:
    """A pod on another host: the route's refusal body and the tool both name the holder."""
    from test_dev_fleet_hosts import _tool
    from test_dev_fleet_remote_pods import JOB, FakeHosts105

    from backend import agent_pod_api

    monkeypatch.setattr("backend.agent_pod_api.host_exec_granted", lambda: True)
    fake = FakeHosts105()
    monkeypatch.setattr(gateway_ctx, "sdk_level", max(LEVELS["hosts.pod"], gateway_ctx.sdk_level), raising=False)
    monkeypatch.setattr(gateway_ctx, "hosts", fake, raising=False)
    resp = await agent_pod_api.pod_up_response({"worktree": "feat-x", "host": JOB})
    assert resp.status == 409
    _holder_named(_json(resp), held_worktree)
    text = await _tool("pod_up", {"worktree": "feat-x", "host": JOB})
    assert "[busy_elsewhere]" in text and f"process {held_worktree.proc.pid}" in text
    assert not [c for c in fake.calls if c[0] == "pod"]


def test_the_security_event_log_writes_outside_every_test_folder(tmp_path: Path) -> None:
    """Its writer thread outlives each test: its folder is the run's, never this test's,
    so a late row cannot recreate a deleted ``tmp_path`` the next test reuses."""
    from kiro_crew import sel

    folder = Path(sel._default_dir()).resolve()
    assert not folder.is_relative_to(tmp_path.resolve())
    assert not folder.is_relative_to(Path(os.environ["KIROCREW_HOME"]).resolve())


# ── lock files of holders that ended ──


def _dead_pid() -> int:
    proc = subprocess.Popen([sys.executable, "-c", "pass"])
    proc.wait(timeout=FALLBACK_TIMEOUT_SECS)
    return proc.pid


def _left(main: Path, name: str, pid: int) -> Path:
    """A lock file a holder left behind: its note, and no lock (the OS released it)."""
    folder = checkout_lock.common_dir(str(main)) / checkout_lock.LOCK_DIR
    folder.mkdir(exist_ok=True)
    path = folder / f"{name}.lock"
    path.write_text(json.dumps({"pid": pid, "app": "dev-fleet", "what": f"ship {name}", "since": 1.0}), encoding="utf-8")
    return path


@pytest.mark.skipif(os.name == "nt", reason="Windows cannot remove a file another handle has open; the file stays")
def test_a_file_a_dead_process_left_is_taken_at_once_and_goes_on_release(repo) -> None:
    main, _wt = repo
    path = _left(main, "sync", _dead_pid())
    started = time.monotonic()
    got = checkout_lock.try_hold(str(main), "sync", what="test")
    assert isinstance(got, checkout_lock.Held) and time.monotonic() - started < 1
    assert json.loads(path.read_text(encoding="utf-8"))["pid"] == os.getpid()
    got.release()
    assert not path.exists()


def test_a_busy_answer_never_names_a_holder_that_ended(repo, other) -> None:
    main, _wt = repo
    holder = other("hold", main, "sync")
    assert holder.first == "held"
    # The live holder's note replaced by an ended process's, as when a holder has taken
    # the lock and not yet written its own note.
    dead = _dead_pid()
    _left(main, "sync", dead)
    got = checkout_lock.try_hold(str(main), "sync", what="test")
    assert isinstance(got, checkout_lock.Busy) and got.holder == {}
    assert str(dead) not in got.sentence("Pull+Build")
    # With its own note back, the live holder is named.
    _left(main, "sync", holder.proc.pid)
    got = checkout_lock.try_hold(str(main), "sync", what="test")
    assert isinstance(got, checkout_lock.Busy) and f"process {holder.proc.pid}" in got.sentence("Pull+Build")


@pytest.mark.skipif(os.name == "nt", reason="Windows cannot remove a file another handle has open; the file stays")
def test_the_folder_is_swept_of_dead_holders_but_never_of_a_live_one(repo, other) -> None:
    main, _wt = repo
    dead = _dead_pid()
    stale = [_left(main, n, dead) for n in ("worktree-aaaaaaaaaaaaaaaa", "worktree-bbbbbbbbbbbbbbbb")]
    folder = stale[0].parent
    tmp = folder / f"{checkout_lock.FETCH_STAMP}.{dead}.tmp"
    tmp.write_text("{}", encoding="utf-8")
    live = other("hold", main, "worktree-cccccccccccccccc")
    assert live.first == "held"
    got = checkout_lock.try_hold(str(main), "sync", what="test")
    assert isinstance(got, checkout_lock.Held)
    got.release()
    assert not any(p.exists() for p in stale) and not tmp.exists()
    assert (folder / "worktree-cccccccccccccccc.lock").exists()
    assert other("try", main, "worktree-cccccccccccccccc").first == "busy"


@pytest.mark.skipif(os.name == "nt", reason="Windows cannot remove a file another handle has open; the file stays")
def test_a_file_removed_on_release_is_not_taken_by_a_waiter_that_had_it_open(repo) -> None:
    main, _wt = repo
    first = checkout_lock.try_hold(str(main), "sync", what="first")
    assert isinstance(first, checkout_lock.Held)
    # A second opener of the same file: after the release it must take the NEW file.
    stale = open(first.path, encoding="utf-8")
    first.release()
    second = checkout_lock.try_hold(str(main), "sync", what="second")
    assert isinstance(second, checkout_lock.Held)
    assert checkout_lock._same_file(second.path, second.handle)
    assert not checkout_lock._same_file(second.path, stale)
    stale.close()
    second.release()
