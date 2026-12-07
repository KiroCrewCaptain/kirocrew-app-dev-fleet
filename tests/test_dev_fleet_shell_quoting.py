"""The release-worktree action's path quoting, on the hosts this app supports.

``release_worktree`` shell-quotes the paths in the commands its refusals show
(kirodotdev/KiroCrew#44217). When that landed, Kiro Crew shipped
``kiro_crew.shell_quoting`` on ``main`` only, and the route imports
``release_worktree`` on first use, outside its error handling, so importing the
core module there made **Create worktree from latest stable** a server error on
every released host at or above the floor of the time (0.12.0). The app carries
the function itself, in ``backend/shell_quoting.py``.
"""

from __future__ import annotations

import importlib
import inspect
import sys

import pytest

import backend
import kiro_crew
from backend import release_worktree, shell_quoting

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
