"""Dev Fleet's view of the live gateway: Make live and Restart are Kiro Crew's routes.

Covers the worktree detail view and that neither Dev Fleet process serves a restart or
a cutover of its own.
"""

from __future__ import annotations

import os
import subprocess
from unittest.mock import AsyncMock, patch

import pytest
from dev_fleet_app_helpers import _reset_shutdown_admission_state  # noqa: F401 - fixture
from dev_fleet_app_helpers import _sweep_staged_sync_tempdirs  # noqa: F401 - fixture
from dev_fleet_app_helpers import _venv_maps_to_the_synced_checkout  # noqa: F401 - fixture

import backend.server as mod
from backend import fleet_state as fleet_state_mod
from backend import repository as repository_mod
from backend import runtime as runtime_mod

# Own-commits-only argv in _worktree_detail


@pytest.mark.asyncio
async def test_worktree_detail_uses_own_commits_log():
    """_worktree_detail must use `log <remote>/main..HEAD` (own commits only),
    never a bare `log -6` that bleeds shared history."""
    git_calls: list[list[str]] = []

    async def mock_git(path, *args, **kw):
        git_calls.append(list(args))
        if "rev-parse" in args and "--abbrev-ref" in args:
            return "feat-x"
        if "rev-parse" in args and "--short=7" in args:
            return "abc1234"
        if "status" in args:
            return ""
        if "rev-list" in args:
            return "2"
        if "log" in args and any("main..HEAD" in a for a in args):
            return "abc1234\x1ffix bug\x1f2 hours ago"
        if "diff" in args and "--name-only" in args:
            return ""
        if "log" in args and "--format=%ct" in args:
            return "1700000000"
        return None

    with (
        patch.object(
            repository_mod,
            "_find_worktree",
            new_callable=AsyncMock,
            return_value=({"path": "/fake/wt", "branch": "feat-x", "is_main": False}, None),
        ),
        patch.object(repository_mod, "_git", side_effect=mock_git),
        patch.object(
            fleet_state_mod, "_pr_status_cached", new_callable=AsyncMock, return_value=None
        ),
        patch.object(repository_mod, "_own_commits_count", new_callable=AsyncMock, return_value=2),
        patch.object(repository_mod, "_real_dirty", new_callable=AsyncMock, return_value=False),
        patch.object(
            runtime_mod, "_run_cmd", new_callable=AsyncMock, return_value=(0, "50\t/fake/wt\n", "")
        ),
        patch.object(
            repository_mod, "_upstream_remote", new_callable=AsyncMock, return_value="origin"
        ),
        patch.object(runtime_mod, "_POD_AVAILABLE", False),
    ):
        result = await mod._worktree_detail("feat-x")

    assert result["commits"] == [{"hash": "abc1234", "subject": "fix bug", "when": "2 hours ago"}]
    log_calls = [c for c in git_calls if "log" in c and any("main..HEAD" in a for a in c)]
    assert len(log_calls) == 1
    bare_log_calls = [
        c
        for c in git_calls
        if c[:1] == ["log"] and "-6" in c and not any("main..HEAD" in a for a in c)
    ]
    assert len(bare_log_calls) == 0


# design_docs filter


@pytest.mark.asyncio
async def test_worktree_detail_design_docs_filter():
    """design_docs filters for paths starting docs/ or containing /docs/ or design."""

    async def mock_git(path, *args, **kw):
        if "rev-parse" in args and "--abbrev-ref" in args:
            return "feat-x"
        if "rev-parse" in args and "--short=7" in args:
            return "abc1234"
        if "status" in args:
            return ""
        if "rev-list" in args:
            return "0"
        if "log" in args and "origin/main..HEAD" in args:
            return ""
        if "diff" in args and "--name-only" in args:
            return "docs/README.md\0src/main.py\0package/docs/spec.md\0design-doc.md\0"
        if "log" in args and "--format=%ct" in args:
            return "1700000000"
        return None

    with (
        patch.object(
            repository_mod,
            "_find_worktree",
            new_callable=AsyncMock,
            return_value=({"path": "/fake/wt", "branch": "feat-x", "is_main": False}, None),
        ),
        patch.object(repository_mod, "_git", side_effect=mock_git),
        patch.object(
            fleet_state_mod, "_pr_status_cached", new_callable=AsyncMock, return_value=None
        ),
        patch.object(repository_mod, "_own_commits_count", new_callable=AsyncMock, return_value=0),
        patch.object(repository_mod, "_real_dirty", new_callable=AsyncMock, return_value=False),
        patch.object(
            runtime_mod, "_run_cmd", new_callable=AsyncMock, return_value=(0, "50\t/fake/wt\n", "")
        ),
        patch.object(runtime_mod, "_POD_AVAILABLE", False),
    ):
        result = await mod._worktree_detail("feat-x")

    assert set(result["design_docs"]) == {"docs/README.md", "package/docs/spec.md", "design-doc.md"}


_NAMES_GIT_QUOTES = ["docs/café.md", "docs/a b.md"]
if os.name != "nt":
    # Git for Windows refuses these in an index (core.protectNTFS).
    _NAMES_GIT_QUOTES += [
        "docs/tab\tname.md",
        "docs/new\nline.md",
        'docs/say "hi".md',
        "docs/back\\slash.md",
    ]


# No user or system config, so core.quotePath keeps its default and git quotes the
# names above in a plain name list. An inherited repository or config pointer would
# win over `-C`, so none is passed on.
_GIT_ENV = {
    **{
        key: value
        for key, value in os.environ.items()
        if key not in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY")
        and not key.startswith("GIT_CONFIG_")
    },
    "GIT_CONFIG_GLOBAL": os.devnull,
    "GIT_CONFIG_NOSYSTEM": "1",
}


def _raw_git(repo, *args: str, stdin: bytes | None = None) -> str:
    done = subprocess.run(
        ["git", "-C", str(repo), *args], input=stdin, capture_output=True, env=_GIT_ENV, check=True
    )
    return done.stdout.decode("utf-8")


def _branch_adding(repo, names: list[str]) -> None:
    """A repo whose `origin/main` is empty and whose HEAD adds *names*.

    The tree is built with plumbing, so no file has to exist on disk.
    """
    _raw_git(repo, "init", "-q")
    blob = _raw_git(repo, "hash-object", "-w", "--stdin", stdin=b"x\n").strip()
    who = ["-c", "user.name=t", "-c", "user.email=t@example.com"]
    empty_tree = _raw_git(repo, "write-tree").strip()
    base = _raw_git(repo, *who, "commit-tree", "-m", "base", empty_tree).strip()
    entries = b"".join(f"100644 {blob}\t{name}".encode() + b"\0" for name in names)
    _raw_git(repo, "update-index", "-z", "--index-info", stdin=entries)
    tree = _raw_git(repo, "write-tree").strip()
    head = _raw_git(repo, *who, "commit-tree", "-p", base, "-m", "docs", tree).strip()
    _raw_git(repo, "update-ref", "refs/remotes/origin/main", base)
    _raw_git(repo, "update-ref", "HEAD", head)


@pytest.mark.asyncio
async def test_worktree_detail_design_docs_keep_names_git_would_quote(tmp_path):
    """A name git C-quotes in a plain name list (non-ASCII, tab, newline, quote,
    backslash) is listed as the name itself, read from real git output. A name with a
    space, which git leaves unquoted there, is listed too."""
    _branch_adding(tmp_path, [*_NAMES_GIT_QUOTES, "docs/plain.md", "src/main.py"])

    async def real_git(path, *args, **kw):
        done = subprocess.run(["git", "-C", path, *args], capture_output=True, env=_GIT_ENV)
        return done.stdout.decode(errors="replace").strip() if done.returncode == 0 else None

    with (
        patch.object(
            repository_mod,
            "_find_worktree",
            new_callable=AsyncMock,
            return_value=({"path": str(tmp_path), "branch": "feat-x", "is_main": False}, None),
        ),
        patch.object(repository_mod, "_git", side_effect=real_git),
        patch.object(
            fleet_state_mod, "_pr_status_cached", new_callable=AsyncMock, return_value=None
        ),
        patch.object(repository_mod, "_own_commits_count", new_callable=AsyncMock, return_value=1),
        patch.object(repository_mod, "_real_dirty", new_callable=AsyncMock, return_value=False),
        patch.object(
            repository_mod, "_upstream_remote", new_callable=AsyncMock, return_value="origin"
        ),
        patch.object(
            runtime_mod, "_run_cmd", new_callable=AsyncMock, return_value=(0, "50\t.\n", "")
        ),
        patch.object(runtime_mod, "_POD_AVAILABLE", False),
    ):
        result = await mod._worktree_detail("feat-x")

    assert sorted(result["design_docs"]) == sorted([*_NAMES_GIT_QUOTES, "docs/plain.md"])
    assert result["name"] == "feat-x"


async def _run_real_git(cmd, **kw):
    """``runtime._run_cmd`` for git: the real command, its output untouched. Any
    other command is the ``du -sm`` the detail view sizes the checkout with."""
    if cmd[0] != "git":
        return 0, "50\t.\n", ""
    done = subprocess.run(cmd, capture_output=True, env=_GIT_ENV)
    return done.returncode, done.stdout.decode(errors="replace"), done.stderr.decode()


@pytest.mark.asyncio
async def test_git_z_read_keeps_a_leading_space_on_the_first_name(tmp_path):
    """A -z read through the shared helper keeps every name byte-exact, so a first
    changed path that starts with a space keeps it. Only the record terminator goes.
    A read without -z is still trimmed both ends."""
    _branch_adding(tmp_path, [" lead.md", "docs/plain.md"])

    with patch.object(runtime_mod, "_run_cmd", side_effect=_run_real_git):
        names = await repository_mod._git(
            str(tmp_path), "diff", "--name-only", "-z", "refs/remotes/origin/main...HEAD"
        )
        head = await repository_mod._git(str(tmp_path), "rev-parse", "HEAD")

    assert names is not None and names.split("\0") == [" lead.md", "docs/plain.md"]
    assert head is not None and len(head) == 40 and head == head.strip()


@pytest.mark.asyncio
async def test_worktree_detail_lists_a_design_doc_whose_name_starts_with_a_space(tmp_path):
    """The detail view's design-docs list reads real git through the real helper, so a
    first changed path that starts with a space is listed as named."""
    _branch_adding(tmp_path, [" design.md", "src/main.py"])

    with (
        patch.object(
            repository_mod,
            "_find_worktree",
            new_callable=AsyncMock,
            return_value=({"path": str(tmp_path), "branch": "feat-x", "is_main": False}, None),
        ),
        patch.object(
            fleet_state_mod, "_pr_status_cached", new_callable=AsyncMock, return_value=None
        ),
        patch.object(repository_mod, "_own_commits_count", new_callable=AsyncMock, return_value=1),
        patch.object(repository_mod, "_real_dirty", new_callable=AsyncMock, return_value=False),
        patch.object(
            repository_mod, "_upstream_remote", new_callable=AsyncMock, return_value="origin"
        ),
        patch.object(runtime_mod, "_run_cmd", side_effect=_run_real_git),
        patch.object(runtime_mod, "_POD_AVAILABLE", False),
    ):
        result = await mod._worktree_detail("feat-x")

    assert result["design_docs"] == [" design.md"]


# Restart: Kiro Crew's own POST /api/restart, which no Dev Fleet process serves


def test_neither_process_serves_a_restart_of_its_own():
    """Restart is Kiro Crew's ``POST /api/restart`` (the one Settings → About uses), so
    neither the backend nor this app's in-gateway routes serve a second one."""
    from aiohttp import web as _web

    from backend import gateway_routes

    assert not hasattr(mod, "api_dev_fleet_restart_gateway")
    gw = _web.Application()
    gateway_routes.register_routes(gw)
    gw_paths = [getattr(r.resource, "canonical", None) for r in gw.router.routes()]
    assert "/api/apps/dev-fleet/restart-gateway" not in gw_paths
    assert not hasattr(gateway_routes, "handle_restart_gateway")


def test_make_live_is_kiro_crews_cutover_route_not_one_of_this_apps():
    """Make live is Kiro Crew's ``POST /api/gateway/live-target/cutover``: the pointer it
    writes is masked from the backend and every child it spawns, and this app's own
    in-gateway namespace serves no second cutover."""
    from aiohttp import web as _web

    from backend import gateway_routes

    backend_paths = [
        getattr(r.resource, "canonical", None) for r in mod.create_app().router.routes()
    ]
    assert "/api/make-live" not in backend_paths
    assert not hasattr(mod, "api_dev_fleet_make_live")
    gw = _web.Application()
    gateway_routes.register_routes(gw)
    gw_paths = [getattr(r.resource, "canonical", None) for r in gw.router.routes()]
    assert "/api/apps/dev-fleet/make-live" not in gw_paths
    assert not hasattr(gateway_routes, "handle_make_live")
