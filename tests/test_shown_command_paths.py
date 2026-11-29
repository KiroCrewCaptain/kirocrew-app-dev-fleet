"""A path in a git command the release-worktree action tells a person to run stays one word.

Each command below is pasted as written. Unquoted, a folder named ``my (copy)`` is a
bash syntax error and a space splits the path in two, so every path in such a command
goes through ``release_worktree._shell_quoted``.
"""

from __future__ import annotations

import re
import shlex
import subprocess
import sys
from pathlib import Path

import pytest
from test_dev_fleet_release_worktree import _FakeGit, _install, _set_agent_tier

from backend import release_worktree, repository
from kiro_crew.testing.wait import FALLBACK_TIMEOUT_SECS, default_timeout

#: A folder name holding each character a shell reads as syntax or a word break here.
_AWKWARD = "my (copy) $HOME's +x"

posix_shell = pytest.mark.skipif(sys.platform == "win32", reason="bash parses the command")


def _backticked(text: str, holding: str) -> str:
    """The one backticked command in *text* that holds *holding*."""
    (command,) = [span for span in re.findall(r"`([^`]*)`", text) if holding in span]
    return command


def _assert_one_word(command: str, path: str) -> None:
    try:
        words = shlex.split(command)
    except ValueError as unparsed:
        pytest.fail(f"{command!r} does not split into words: {unparsed}")
    assert path in words, command
    parsed = subprocess.run(
        ["bash", "-n", "-c", command],
        capture_output=True,
        timeout=default_timeout(),
        stdin=subprocess.DEVNULL,
        text=True,
        encoding="utf-8",
    )
    assert parsed.returncode == 0, parsed.stderr


@pytest.fixture(autouse=True)
def _default_agent_tier(_floor_monkeypatch):
    _set_agent_tier(_floor_monkeypatch, "standard")


@pytest.fixture
def awkward_repo(tmp_path: Path, monkeypatch) -> str:
    checkout = tmp_path / _AWKWARD / "checkout"
    checkout.mkdir(parents=True)
    monkeypatch.setattr(repository, "_repo", lambda: str(checkout))

    async def _remote() -> str:
        return "origin"

    monkeypatch.setattr(repository, "_upstream_remote", _remote)
    return str(checkout)


@pytest.mark.parametrize("path", [_AWKWARD, f"/x/{_AWKWARD}/y", "/plain/path"])
def test_a_quoted_path_reads_back_as_one_word_on_posix(monkeypatch, path: str) -> None:
    monkeypatch.setattr(release_worktree.platform_compat, "IS_WINDOWS", False)
    assert shlex.split(release_worktree._shell_quoted(path)) == [path]


def test_a_plain_path_is_left_bare(monkeypatch) -> None:
    monkeypatch.setattr(release_worktree.platform_compat, "IS_WINDOWS", False)
    assert release_worktree._shell_quoted("/plain/path") == "/plain/path"


def test_a_quoted_path_takes_windows_quoting_on_windows(monkeypatch) -> None:
    monkeypatch.setattr(release_worktree.platform_compat, "IS_WINDOWS", True)
    quoted = release_worktree._shell_quoted("C:\\Users\\First Last\\release-channel-stable")
    assert quoted == '"C:\\Users\\First Last\\release-channel-stable"'
    assert release_worktree._shell_quoted("C:\\src\\wt") == "C:\\src\\wt"


@pytest.mark.parametrize(
    ("path", "expected"),
    [
        ("C:\\Users\\a\u3000b\\wt", '"C:\\Users\\a\u3000b\\wt"'),
        ("C:\\Users\\a\u00a0b\\wt", '"C:\\Users\\a\u00a0b\\wt"'),
        ("C:\\Users\\a\u3000b\\", '"C:\\Users\\a\u3000b\\\\"'),
    ],
    ids=["ideographic-space", "no-break-space", "closing-backslash"],
)
def test_a_windows_path_holding_a_non_ascii_space_is_quoted_too(
    monkeypatch, path: str, expected: str
) -> None:
    """PowerShell ends a bare word at any Unicode space, not only the two list2cmdline sees."""
    monkeypatch.setattr(release_worktree.platform_compat, "IS_WINDOWS", True)
    assert release_worktree._shell_quoted(path) == expected


@posix_shell
def test_the_left_tree_note_names_the_tree_as_one_word(tmp_path) -> None:
    dest = str(tmp_path / _AWKWARD / "release-channel-stable")
    note = release_worktree._left_note(dest)
    _assert_one_word(_backticked(note, "git worktree remove"), dest)


@posix_shell
@pytest.mark.asyncio
async def test_the_timeout_remedy_names_the_tree_as_one_word(awkward_repo, monkeypatch) -> None:
    fake = _FakeGit(
        add_exc=subprocess.TimeoutExpired(cmd="git worktree add", timeout=FALLBACK_TIMEOUT_SECS)
    )
    _install(monkeypatch, fake)
    got = await release_worktree.create_release_worktree()
    dest = release_worktree.worktree_path(awkward_repo)
    assert got["code"] == "git_failed"
    _assert_one_word(_backticked(got["error"], "git worktree remove"), dest)


@posix_shell
@pytest.mark.asyncio
async def test_the_unlock_remedy_names_a_locked_record_as_one_word(
    awkward_repo, monkeypatch
) -> None:
    dest = release_worktree.worktree_path(awkward_repo)
    _install(monkeypatch, _FakeGit(worktrees=(dest,), locked=(dest,)))
    got = await release_worktree.create_release_worktree()
    assert got["code"] == "name_taken"
    _assert_one_word(_backticked(got["error"], "git worktree unlock"), dest)
