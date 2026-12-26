"""Background actors act on the CURRENT checkout at every tick.

The periodic fetch and the auto-prune reaper read the checkout again each cycle: in the
backend they follow the gateway's published answer first. After the owner switches the
checkout, nothing more lands in the old checkout's git directory; and a writer never
touches the running gateway's own source checkout unless the owner named it.
"""

from __future__ import annotations

import asyncio
import subprocess
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

import pytest

from backend import checkout_lock, checkout_resolution, fleet_state, repository, runtime, worktree_ops


def _git(*args: str, cwd: Path) -> None:
    subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True)


def _checkout(path: Path) -> str:
    path.mkdir()
    _git("init", "-q", "-b", "main", cwd=path)
    _git("-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init", cwd=path)
    return str(path)


def _stamp(repo: str) -> Path:
    return checkout_lock.common_dir(repo) / checkout_lock.LOCK_DIR / checkout_lock.FETCH_STAMP


@pytest.fixture
def backend(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> dict[str, Any]:
    """The backend on checkout A, published by the gateway; the test moves the record."""
    a, b = _checkout(tmp_path / "a"), _checkout(tmp_path / "b")
    state: dict[str, Any] = {"published": {"path": a, "source": "chosen"}, "fetches": []}
    repository.set_role("backend")
    monkeypatch.setattr(checkout_resolution, "published", lambda: state["published"])
    monkeypatch.setattr(repository, "_configured_checked", lambda failed=None: ("", "", True))
    monkeypatch.setattr(repository, "_is_kirocrew_checkout", lambda p: True)
    monkeypatch.setattr(repository, "_resolve_primary_checkout", lambda p: p)
    for name in ("_resolve_base_branch", "_load_fallback_repos", "_load_trusted_credential_helpers"):
        monkeypatch.setattr(repository, name, AsyncMock(return_value=None))
    monkeypatch.setattr(repository, "_upstream_remote", AsyncMock(return_value="origin"))
    for name, value in (("MAIN_REPO", a), ("MAIN_REPO_SOURCE", "chosen"), ("MAIN_REPO_INFERRED", False),
                        ("_DISCOVERY_DONE", True), ("_DISCOVERY_LOCK", None), ("_REPO_INVALID_MSG", None),
                        ("_REPO_CFG_UNREADABLE_MSG", None)):
        monkeypatch.setattr(repository, name, value)
    monkeypatch.setattr(runtime, "_GIT_TRUSTED_HELPERS", {})

    async def _run(cmd: list[str], **_kw: Any) -> tuple[int, str, str]:
        if "fetch" in cmd:
            state["fetches"].append(cmd[cmd.index("-C") + 1])
        return 0, "", ""

    monkeypatch.setattr(runtime, "_run_cmd", _run)
    monkeypatch.setattr(fleet_state, "_fleet_refresh", AsyncMock(return_value={}))
    monkeypatch.setattr(worktree_ops, "reap_stale_tmp_packs", lambda _repo: None)
    # Every cycle fetches: no stamp of another process skips one.
    monkeypatch.setattr(checkout_lock, "fetched_recently", lambda _repo, _within: False)
    monkeypatch.setattr(checkout_resolution, "is_own_source", lambda _p: False)
    state.update(a=a, b=b)
    return state


async def _cycles(monkeypatch: pytest.MonkeyPatch, n: int, between: Any) -> None:
    """Run the refresher for *n* cycles, calling *between(i)* after cycle *i*."""
    done = {"i": 0}

    async def _sleep(_secs: float) -> None:
        done["i"] += 1
        between(done["i"])
        if done["i"] >= n:
            raise asyncio.CancelledError

    monkeypatch.setattr(worktree_ops.asyncio, "sleep", _sleep)
    with pytest.raises(asyncio.CancelledError):
        await worktree_ops._status_refresher()


@pytest.mark.asyncio
async def test_after_a_switch_nothing_more_lands_in_the_old_checkout(backend: dict, monkeypatch) -> None:
    marks: dict[str, float] = {}

    def _between(i: int) -> None:
        if i == 1:
            marks["a"] = _stamp(backend["a"]).stat().st_mtime_ns
            backend["published"] = {"path": backend["b"], "source": "chosen"}

    await _cycles(monkeypatch, 4, _between)
    assert backend["fetches"] == [backend["a"], backend["b"], backend["b"], backend["b"]]
    assert _stamp(backend["a"]).stat().st_mtime_ns == marks["a"]
    assert _stamp(backend["b"]).exists()
    assert repository.MAIN_REPO == backend["b"]


@pytest.mark.asyncio
async def test_a_backend_that_cannot_follow_yet_acts_on_neither(backend: dict, monkeypatch) -> None:
    # A run of this process still holds the old checkout: it is not followed, and the
    # old one is no longer current, so the tick does nothing.
    monkeypatch.setattr(checkout_resolution, "_busy_here", lambda: True)
    backend["published"] = {"path": backend["b"], "source": "chosen"}
    await _cycles(monkeypatch, 2, lambda _i: None)
    assert backend["fetches"] == []
    assert not _stamp(backend["a"]).exists() and not _stamp(backend["b"]).exists()


@pytest.mark.asyncio
async def test_the_gateways_own_source_is_fetched_only_when_the_owner_named_it(backend: dict, monkeypatch) -> None:
    monkeypatch.setattr(checkout_resolution, "is_own_source", lambda p: p == backend["a"])
    backend["published"] = {"path": backend["a"], "source": "own_source"}
    monkeypatch.setattr(repository, "MAIN_REPO_SOURCE", "own_source")
    await _cycles(monkeypatch, 2, lambda _i: None)
    assert backend["fetches"] == [] and not _stamp(backend["a"]).exists()
    # The rows still refresh from what it holds.
    assert fleet_state._fleet_refresh.await_count == 2
    monkeypatch.setattr(repository, "MAIN_REPO_SOURCE", "chosen")
    backend["published"] = {"path": backend["a"], "source": "chosen"}
    await _cycles(monkeypatch, 1, lambda _i: None)
    assert backend["fetches"] == [backend["a"]]


@pytest.mark.asyncio
async def test_the_reaper_reads_the_current_checkout_at_each_cycle(backend: dict, monkeypatch) -> None:
    seen: list[str] = []

    async def _once() -> dict:
        seen.append(repository._repo())
        return {"removed": [], "failed": [], "error": None}

    monkeypatch.setattr(worktree_ops, "_auto_prune_cfg", lambda: (True, 1))
    monkeypatch.setattr(worktree_ops, "_auto_prune_once", _once)
    calls = {"n": 0}

    async def _sleep(_secs: float) -> None:
        calls["n"] += 1
        backend["published"] = {"path": backend["b"], "source": "chosen"}
        if calls["n"] >= 2:
            raise asyncio.CancelledError

    monkeypatch.setattr(worktree_ops.asyncio, "sleep", _sleep)
    with pytest.raises(asyncio.CancelledError):
        await worktree_ops._auto_prune_reaper()
    assert seen == [backend["a"], backend["b"]]


# ── a checkout nobody chose is read-only ──


def _listing(git_dir: Path) -> list[tuple[str, int, int]]:
    """Every entry under *git_dir* with its size and mtime: what a write would change."""
    out = []
    for p in sorted(git_dir.rglob("*")):
        st = p.lstat()
        out.append((str(p.relative_to(git_dir)), st.st_size if p.is_file() else 0, st.st_mtime_ns))
    return out


@pytest.fixture
def found_clone(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> dict[str, Any]:
    """A fresh home with a clone in a usual place, whose remote has a commit it lacks."""
    home = tmp_path / "home"
    (home / "src").mkdir(parents=True)
    upstream = tmp_path / "upstream.git"
    _git("init", "-q", "--bare", "-b", "main", str(upstream), cwd=tmp_path)
    seed = Path(_checkout(tmp_path / "seed"))
    pkg = repository._package_dir_name()
    (seed / "src" / pkg).mkdir(parents=True)
    (seed / "src" / pkg / "__init__.py").write_text("")
    (seed / "pyproject.toml").write_text("[project]\nname='x'\n")
    _git("add", "-A", cwd=seed)
    _git("-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-q", "-m", "tree", cwd=seed)
    _git("push", "-q", str(upstream), "main", cwd=seed)
    clone = home / "src" / "kirocrew"
    _git("clone", "-q", str(upstream), str(clone), cwd=tmp_path)
    _git("-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "new", cwd=seed)
    _git("push", "-q", str(upstream), "main", cwd=seed)
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("USERPROFILE", str(home))
    monkeypatch.delenv("KIROCREW_DEVFLEET_REPO", raising=False)
    monkeypatch.delenv("KIROCREW_PROJECT_DIR", raising=False)
    repository.set_role("gateway")
    monkeypatch.setattr(repository, "_configured_checked", lambda failed=None: ("", "", True))
    monkeypatch.setattr(repository, "_own_source_checkout", lambda: "")
    for name, value in (("MAIN_REPO", ""), ("MAIN_REPO_SOURCE", ""), ("MAIN_REPO_INFERRED", False),
                        ("_DISCOVERY_DONE", False), ("_DISCOVERY_LOCK", None), ("_REPO_INVALID_MSG", None),
                        ("_REPO_CFG_UNREADABLE_MSG", None), ("_UPSTREAM_REMOTE", None), ("_FALLBACK_REPOS", None)):
        monkeypatch.setattr(repository, name, value)
    monkeypatch.setattr(checkout_resolution, "follow_published", AsyncMock(return_value=False))
    monkeypatch.setattr(checkout_resolution, "mismatch", lambda *_a: None)
    monkeypatch.setattr(fleet_state, "_fleet_refresh", AsyncMock(return_value={}))
    fetches: list[list[str]] = []
    real_run = runtime._run_cmd

    async def _run(cmd: list[str], **kw: Any) -> tuple[int, str, str]:
        if "fetch" in cmd:
            fetches.append(cmd)
        return await real_run(cmd, **kw)

    monkeypatch.setattr(runtime, "_run_cmd", _run)
    return {"clone": clone, "git": clone / ".git", "fetches": fetches}


@pytest.mark.asyncio
async def test_two_refresh_periods_leave_a_found_clones_git_directory_byte_identical(found_clone: dict, monkeypatch) -> None:
    await repository.ensure_main_repo_discovered()
    assert repository._repo() == str(found_clone["clone"]) and repository.MAIN_REPO_SOURCE == "discovered"
    before = _listing(found_clone["git"])
    await _cycles(monkeypatch, 2, lambda _i: None)
    assert _listing(found_clone["git"]) == before
    assert found_clone["fetches"] == []
    assert not (found_clone["git"] / checkout_lock.LOCK_DIR).exists()
    # Each refresh still read the rows from what it holds.
    assert fleet_state._fleet_refresh.await_count == 2


@pytest.mark.asyncio
async def test_once_the_owner_chose_it_the_refresh_fetches_into_it(found_clone: dict, monkeypatch) -> None:
    await repository.ensure_main_repo_discovered()
    monkeypatch.setattr(repository, "MAIN_REPO_SOURCE", "chosen")
    await _cycles(monkeypatch, 1, lambda _i: None)
    # The same refresh now fetches into it (the test's local remote is refused by the
    # fetch's own transport rule, which is not what this checks).
    assert [c[c.index("-C") + 1] for c in found_clone["fetches"]] == [str(found_clone["clone"])]


@pytest.mark.asyncio
@pytest.mark.parametrize("source", sorted(repository.INFERRED_SOURCES))
async def test_the_reaper_and_the_pages_writes_skip_a_checkout_nobody_chose(backend: dict, monkeypatch, source: str) -> None:
    from backend import http_api

    monkeypatch.setattr(repository, "MAIN_REPO_SOURCE", source)
    # The gateway found it the same way: nobody chose it there either.
    backend["published"] = {"path": backend["a"], "source": source}
    assert await worktree_ops._current_checkout(writes=True) is None
    assert await worktree_ops._current_checkout(writes=False) == backend["a"]
    assert {"dev_fleet_sync", "dev_fleet_worktree_remove", "dev_fleet_prune_run", "dev_fleet_rebase"} == http_api._WRITES_INTO_CHECKOUT
    ran: list[str] = []

    async def _handler(_request: Any) -> Any:
        ran.append("ran")
        return http_api.web.json_response({"ok": True})

    class _Req:
        headers: dict[str, str] = {}
        content_length = 0
        can_read_body = False

    resp = await http_api._audited("dev_fleet_rebase")(_handler)(_Req())
    assert resp.status == 409 and ran == []
    assert http_api.json.loads(resp.text)["code"] == repository.NOT_CHOSEN


@pytest.mark.asyncio
async def test_a_source_start_into_a_checkout_nobody_chose_is_refused(monkeypatch) -> None:
    from backend import source_pods

    monkeypatch.setattr(repository, "MAIN_REPO_SOURCE", "discovered")
    monkeypatch.setattr(source_pods, "_checkout", lambda: "/x")
    with pytest.raises(source_pods.SourceError) as err:
        await source_pods.start("main")
    assert err.value.code == repository.NOT_CHOSEN
