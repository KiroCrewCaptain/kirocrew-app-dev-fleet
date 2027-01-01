"""Dev Fleet Pull + Build: the content-filter check before the merge.

In a file of its own because Windows, where nothing confines the merge, does not
collect ``test_dev_fleet_app_sync.py`` (``windows-collect-ignore.txt``).
"""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

import dev_fleet_app_helpers
import pytest
from dev_fleet_app_helpers import _reset_shutdown_admission_state  # noqa: F401 - fixture
from dev_fleet_app_helpers import _sweep_staged_sync_tempdirs  # noqa: F401 - fixture
from dev_fleet_app_helpers import _venv_maps_to_the_synced_checkout  # noqa: F401 - fixture
from dev_fleet_app_helpers import _pass_hook_scan_through, _run_sync

import backend.server as mod
from backend import runtime as runtime_mod
from backend import worktree_ops_sync as worktree_ops_sync_mod

#: The check itself, kept before the autouse fixture answers for it.
_REAL_FILTER_REFUSAL = worktree_ops_sync_mod._filter_refusal


def _git(repo: Path, *args: str) -> None:
    subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True)


@pytest.fixture(params=["git", "git-before-2.26"])
def checkout(request, monkeypatch, tmp_path) -> Path:
    """A real git repository as the sync's checkout, its config listed by real git.

    Only the OS sandbox around that git is left out, so this also runs on a runner with
    no sandbox backend. The environment is the one the sync passes. The second case
    answers ``--show-scope`` as a git that does not know it.
    """
    repo = tmp_path / "checkout"
    repo.mkdir()
    _git(repo, "init", "-q")
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("USERPROFILE", str(home))
    monkeypatch.setattr(dev_fleet_app_helpers, "_SYNC_REPO", str(repo))
    git = shutil.which("git")

    async def run_cmd(cmd, *, cwd=None, env=None, mode="standard", **_kw):
        # The merge's own git, environment and tier, or the answer is about another config.
        assert cmd[0] == "/usr/bin/git"
        assert env == runtime_mod._build_env() and mode == "strict"
        if request.param != "git" and "--show-scope" in cmd:
            return 129, "", "error: unknown option `show-scope'"
        p = subprocess.run([git, *cmd[1:]], cwd=cwd, env=env, capture_output=True, encoding="utf-8")
        return p.returncode, p.stdout, p.stderr

    monkeypatch.setattr(runtime_mod, "_run_cmd", run_cmd)
    monkeypatch.setattr(worktree_ops_sync_mod, "_filter_refusal", _REAL_FILTER_REFUSAL)
    _pass_hook_scan_through(monkeypatch)
    return repo


@pytest.mark.asyncio
@pytest.mark.parametrize("where", ["config", "included-file", "worktree-config"])
@pytest.mark.parametrize("name", ["demo", "de\vmo"], ids=["plain-name", "control-character"])
async def test_sync_refuses_a_configured_content_filter(checkout, where, name):
    """A filter the checkout's own git config names stops the sync before any step."""
    scope = ["--local"]
    if where == "included-file":
        scope = ["--file", str(checkout / ".git" / "extra.cfg")]
        _git(checkout, "config", "--local", "include.path", "extra.cfg")
    elif where == "worktree-config":
        scope = ["--worktree"]
        _git(checkout, "config", "--local", "extensions.worktreeConfig", "true")
    _git(checkout, "config", *scope, f"filter.{name}.smudge", "cat")

    result, cmd, _steps = await _run_sync(mod, [])

    assert result["ok"] is False
    assert result["code"] == "filter_declared"
    assert repr(f"filter.{name}.smudge") in result["error"]
    assert cmd is None  # nothing started: no fetch, no merge, no install


@pytest.mark.asyncio
@pytest.mark.parametrize("worktree_config", [None, "true", "false"])
async def test_sync_runs_when_only_the_users_own_config_names_a_filter(checkout, worktree_config):
    """``git lfs install`` writes the user's global config: a normal sync still starts.

    So does one whose worktree config is on with no file of its own here, or is off beside
    a linked worktree: git reads both as empty. An included file that only shares the
    worktree config's name changes nothing.
    """
    if worktree_config is not None:
        _git(checkout, "commit", "-q", "--allow-empty", "-m", "one")
        _git(checkout, "worktree", "add", "-q", str(checkout.parent / "linked"))
        _git(checkout, "config", "--local", "extensions.worktreeConfig", worktree_config)
        other = checkout.parent / "config.worktree"
        other.write_text("[demo]\n\tkey = value\n", encoding="utf-8")
        _git(checkout, "config", "--local", "include.path", other.as_posix())
    (checkout.parent / "home" / ".gitconfig").write_text(
        '[filter "lfs"]\n\tsmudge = git-lfs smudge -- %f\n', encoding="utf-8"
    )

    assert await _REAL_FILTER_REFUSAL("/usr/bin/git", str(checkout)) is None
    if sys.platform != "win32":  # the harness's later steps use POSIX paths
        result, cmd, steps = await _run_sync(mod, [])
        assert result["ok"] is True, result
        assert cmd is not None
        assert "Merge" in [s["label"] for s in steps]


@pytest.mark.asyncio
async def test_sync_refuses_when_the_config_cannot_be_read(checkout):
    """A checkout that cannot be proven filter-free is not merged."""
    with (checkout / ".git" / "config").open("a", encoding="utf-8") as config:
        config.write("[broken\n")

    result, cmd, _steps = await _run_sync(mod, [])

    assert result["ok"] is False
    assert "cannot read this checkout's git config" in result["error"]
    assert cmd is None
