"""No backend module imports ``kiro_crew.pod``, but for the one row in ``_ALLOWED``.

Every pod verb the CLI covers runs through it (``backend/pod_cli.py``), and the pod reads
through the gateway's ``ctx.pods``. The values the backend still needs from the pod
modules are copies (``backend/_vendored.py``), held equal to the pinned Kiro Crew's by
``tests/test_vendored_host_values.py``. The one import left is the build state, which the
fleet view reads in process (PORTING item 4). An unlisted import fails, and so does a listed
one that is gone, so the list only shrinks. The skill scripts are held to no ``kiro_crew``
import at all by ``tests/test_feature_demo_host_imports.py``.
"""

from __future__ import annotations

import ast
from pathlib import Path

_BACKEND = Path(__file__).resolve().parents[1] / "backend"
_POD = "kiro_crew.pod"

#: ``(module under backend/, imported name)`` for each ``kiro_crew.pod`` import allowed.
_ALLOWED = {
    ("runtime.py", "kiro_crew.pod.provision"),
}


def _is_pod(name: str) -> bool:
    return name == _POD or name.startswith(_POD + ".")


def _pod_imports(source: str) -> set[str]:
    """Each ``kiro_crew.pod`` name *source* imports, in any of the forms Python has."""
    found: set[str] = set()
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            found |= {a.name for a in node.names if _is_pod(a.name)}
        elif isinstance(node, ast.ImportFrom) and not node.level and node.module:
            if _is_pod(node.module):
                found |= {f"{node.module}.{a.name}" for a in node.names}
            elif node.module == "kiro_crew":
                named = {f"kiro_crew.{a.name}" for a in node.names}
                found |= {name for name in named if _is_pod(name)}
        elif isinstance(node, ast.Call) and node.args:
            func = node.func
            called = func.attr if isinstance(func, ast.Attribute) else getattr(func, "id", "")
            first = node.args[0]
            if (
                called in ("import_module", "__import__")
                and isinstance(first, ast.Constant)
                and isinstance(first.value, str)
                and _is_pod(first.value)
            ):
                found.add(first.value)
    return found


def _scanned() -> set[tuple[str, str]]:
    return {
        (path.relative_to(_BACKEND).as_posix(), name)
        for path in _BACKEND.rglob("*.py")
        for name in _pod_imports(path.read_text(encoding="utf-8"))
    }


def test_no_backend_module_imports_the_pod_modules():
    added = _scanned() - _ALLOWED
    assert not added, f"a new kiro_crew.pod import; use the pod CLI (backend.pod_cli): {added}"


def test_the_allowed_imports_only_shrink():
    gone = _ALLOWED - _scanned()
    assert not gone, f"these imports are gone; delete them from _ALLOWED: {sorted(gone)}"


def test_the_scan_sees_every_form_of_import():
    source = """
import importlib
from kiro_crew import pod, platform_compat
import kiro_crew.pod.runtime as prt
from kiro_crew.pod.cli import main
from . import runtime

def f():
    importlib.import_module("kiro_crew.pod.config")
    __import__("kiro_crew.pod.env_overrides")
    importlib.import_module("kiro_crew.sandbox")
    return runtime.prov, platform_compat.IS_WINDOWS
"""
    assert _pod_imports(source) == {
        "kiro_crew.pod",
        "kiro_crew.pod.runtime",
        "kiro_crew.pod.cli.main",
        "kiro_crew.pod.config",
        "kiro_crew.pod.env_overrides",
    }
