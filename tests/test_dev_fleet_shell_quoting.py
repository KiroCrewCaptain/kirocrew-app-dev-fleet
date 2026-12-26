"""The release-worktree action's path quoting, on the hosts this app supports.

``release_worktree`` shell-quotes the paths in the commands its refusals show
(kirodotdev/KiroCrew#44217). When that landed, Kiro Crew shipped
``kiro_crew.shell_quoting`` on ``main`` only, and the route imports
``release_worktree`` on first use, outside its error handling, so importing the
core module there made **Create worktree from latest stable** a server error on
every released host at or above the floor of the time (0.12.0). The app carries
the function itself, in ``backend/shell_quoting.py``, and the cases core's
``test/test_shown_command_paths.py`` checks it with on Windows, the ones
kirodotdev/KiroCrew#50267 added among them.
"""

from __future__ import annotations

import importlib
import inspect
import sys

import pytest

import backend
import kiro_crew
from backend import release_worktree, shell_quoting
from backend.shell_quoting import shell_quoted

_CORE_MODULE = "kiro_crew.shell_quoting"


def test_release_worktree_imports_on_a_host_without_core_shell_quoting(monkeypatch):
    """With the core module absent, as on a released host, the action still loads."""
    monkeypatch.setitem(sys.modules, _CORE_MODULE, None)
    monkeypatch.delattr(kiro_crew, "shell_quoting", raising=False)
    monkeypatch.delitem(sys.modules, release_worktree.__name__)
    monkeypatch.setattr(backend, "release_worktree", release_worktree)

    fresh = importlib.import_module(release_worktree.__name__)

    assert fresh is not release_worktree, "the module was not imported again"
    assert fresh.shell_quoted is shell_quoting.shell_quoted


def test_the_copy_is_core_function_as_written():
    """The copy changes with core's: a core edit reds this until it is carried here."""
    core = pytest.importorskip(_CORE_MODULE)
    assert inspect.getsource(shell_quoting.shell_quoted) == inspect.getsource(core.shell_quoted)


def test_a_quoted_path_takes_windows_quoting_on_windows(monkeypatch) -> None:
    monkeypatch.setattr(shell_quoting.platform_compat, "IS_WINDOWS", True)
    assert shell_quoted("C:\\Program Files\\Kiro Crew\\kirocrew.exe") == '"C:\\Program Files\\Kiro Crew\\kirocrew.exe"'
    assert shell_quoted("C:\\tools\\kirocrew.exe") == "C:\\tools\\kirocrew.exe"
    assert shell_quoted("C:\\a(1)\\repo") == '"C:\\a(1)\\repo"'


@pytest.mark.parametrize(
    ("path", "expected"),
    [
        ("C:\\Users\\a\u3000b\\ops.json", '"C:\\Users\\a\u3000b\\ops.json"'),
        ("C:\\Users\\a\u00a0b\\ops.json", '"C:\\Users\\a\u00a0b\\ops.json"'),
        ("C:\\Users\\a\u3000b\\", '"C:\\Users\\a\u3000b\\\\"'),
    ],
    ids=["ideographic-space", "no-break-space", "closing-backslash"],
)
def test_a_windows_path_holding_a_non_ascii_space_is_quoted_too(
    monkeypatch, path: str, expected: str
) -> None:
    """PowerShell ends a bare word at any Unicode space, not only the two list2cmdline sees."""
    monkeypatch.setattr(shell_quoting.platform_compat, "IS_WINDOWS", True)
    assert shell_quoted(path) == expected


@pytest.mark.parametrize(
    ("path", "expected"),
    [
        ("C:\\R&D\\repo", '"C:\\R&D\\repo"'),
        ("C:\\x;y\\repo", '"C:\\x;y\\repo"'),
        ("C:\\O'Brien\\repo", '"C:\\O\'Brien\\repo"'),
        ("C:\\O\u2019Brien\\repo", '"C:\\O\u2019Brien\\repo"'),
        ("C:\\O\u2018Brien\\repo", '"C:\\O\u2018Brien\\repo"'),
        ("C:\\R&D\\", '"C:\\R&D\\\\"'),
    ],
    ids=[
        "ampersand",
        "semicolon",
        "apostrophe",
        "right-single-quote",
        "left-single-quote",
        "closing-backslash",
    ],
)
def test_a_windows_path_holding_a_shell_operator_is_quoted_too(
    monkeypatch, path: str, expected: str
) -> None:
    """cmd or PowerShell reads a bare ``&``, ``;`` or ``'`` (or a typographic ``'``) as syntax."""
    monkeypatch.setattr(shell_quoting.platform_compat, "IS_WINDOWS", True)
    assert shell_quoted(path) == expected
