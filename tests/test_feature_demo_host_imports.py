"""The demo-recording scripts reach Kiro Crew only through its public backend SDK.

A skill script that names a private Kiro Crew module breaks on the first release
that moves it, and the adoption pin tool cannot see the seam it needs. So the
scripts under ``skills/*/references/`` reach the gateway through one module,
``references/_host.py``, which names ``kiro_crew.apps.backend_sdk`` by its one
spelling and looks each name up when a script needs it.

So: no script has an ``import kiro_crew`` / ``from kiro_crew ...`` statement or an
``import_module("kiro_crew...")`` call; the only ``kiro_crew`` string in code is the
SDK package name in the resolver; every name handed to ``sdk`` / ``require`` is one
the SDK publishes at or below ``REQUIRED_SDK_LEVEL`` and is listed in ``SDK_NAMES``;
each of them resolves on the pinned Kiro Crew; and a missing name refuses with exit
78 instead of running without its check.
"""

from __future__ import annotations

import ast
import importlib.util
import re
import sys
from pathlib import Path

import pytest

APP_ROOT = Path(__file__).resolve().parents[1]
SKILLS = APP_ROOT / "skills"
_RESOLVER = SKILLS / "feature-demo-recording" / "references" / "_host.py"
_SDK = "kiro_crew.apps.backend_sdk"
_HOST_NAME = re.compile(r"kiro_crew(\.[A-Za-z_]+)*")


def _files() -> list[Path]:
    return sorted(p for p in SKILLS.rglob("*.py") if "__pycache__" not in p.parts)


def _tree(path: Path) -> ast.Module:
    return ast.parse(path.read_text(encoding="utf-8"), filename=str(path))


def _imports(tree: ast.Module) -> list[str]:
    found: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            found += [a.name for a in node.names if a.name.split(".")[0] == "kiro_crew"]
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            if node.module.split(".")[0] == "kiro_crew":
                found.append(node.module)
        elif isinstance(node, ast.Call):
            name = getattr(node.func, "attr", None) or getattr(node.func, "id", None)
            if name in {"import_module", "__import__"} and node.args:
                arg = node.args[0]
                if not (isinstance(arg, ast.Constant) and isinstance(arg.value, str)):
                    found.append(f"<computed import at line {node.lineno}>")
                elif arg.value.split(".")[0] == "kiro_crew":
                    found.append(arg.value)
    return found


def _docstrings(tree: ast.Module) -> set[int]:
    ids: set[int] = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            body = node.body
            if body and isinstance(body[0], ast.Expr) and isinstance(body[0].value, ast.Constant):
                ids.add(id(body[0].value))
    return ids


def _sdk_names(tree: ast.Module, *, resolver: bool = False) -> list[str]:
    """Every literal name handed to ``sdk`` / ``require`` in *tree*.

    A name that is not a literal is reported as computed, except the resolver's own
    pass-through of its parameter (``require(name)`` calling ``sdk(name)``).
    """
    names: list[str] = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        func = node.func
        name = func.attr if isinstance(func, ast.Attribute) else getattr(func, "id", None)
        if name not in {"sdk", "require"} or not node.args:
            continue
        arg = node.args[0]
        if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
            names.append(arg.value)
        elif isinstance(arg, ast.IfExp):
            names += [
                b.value
                for b in (arg.body, arg.orelse)
                if isinstance(b, ast.Constant) and isinstance(b.value, str)
            ]
        elif not (resolver and isinstance(arg, ast.Name)):
            names.append(f"<computed name at line {node.lineno}>")
    return names


@pytest.fixture
def host(monkeypatch):
    """Load ``_host.py`` without leaving it in ``sys.modules``."""
    monkeypatch.setitem(sys.modules, "_host", sys.modules.get("_host"))
    monkeypatch.delitem(sys.modules, "_host")
    spec = importlib.util.spec_from_file_location("kc_video_host", str(_RESOLVER))
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_no_script_imports_kiro_crew():
    files = _files()
    assert len(files) >= 9, "the scan found too few scripts"
    for path in files:
        found = _imports(_tree(path))
        if path == _RESOLVER:
            # The resolver's one import is `importlib.import_module(SDK)`, a name this
            # scan cannot see through.
            assert len(found) == 1 and found[0].startswith("<computed import"), found
            continue
        assert found == [], path.relative_to(APP_ROOT).as_posix()


def test_the_only_host_name_is_the_backend_sdk_in_the_resolver():
    for path in _files():
        tree = _tree(path)
        allowed = _docstrings(tree)
        stray = [
            node.value
            for node in ast.walk(tree)
            if isinstance(node, ast.Constant)
            and isinstance(node.value, str)
            and _HOST_NAME.fullmatch(node.value)
            and id(node) not in allowed
        ]
        expected = [_SDK] if path == _RESOLVER else []
        assert stray == expected, path.relative_to(APP_ROOT).as_posix()


def test_every_sdk_name_is_listed_and_published_at_the_required_level(host):
    from kiro_crew.apps import backend_sdk

    published = set(backend_sdk.__all__)
    levels = getattr(backend_sdk, "_EXPORT_LEVELS", {})
    seen: set[str] = set()
    for path in _files():
        for name in _sdk_names(_tree(path), resolver=path == _RESOLVER):
            seen.add(name)
            assert name in published, (name, path.name)
            assert levels.get(name, 0) <= host.REQUIRED_SDK_LEVEL, (name, path.name)
    assert seen == set(host.SDK_NAMES), "SDK_NAMES must list every name the scripts use"
    assert max(levels.get(name, 0) for name in host.SDK_NAMES) == host.REQUIRED_SDK_LEVEL


def test_every_sdk_name_resolves_on_the_pinned_kiro_crew(host):
    for name in host.SDK_NAMES:
        assert callable(host.sdk(name)), name


def test_a_missing_name_refuses_with_exit_78(host, capsys):
    assert host.sdk("no_such_name") is None
    with pytest.raises(SystemExit) as exc:
        host.require("no_such_name")
    assert exc.value.code == 78
    assert f"{_SDK}.no_such_name" in capsys.readouterr().err


def test_without_the_package_every_name_is_absent(host, monkeypatch):
    monkeypatch.setattr(host, "SDK", "kc_video_no_such_package.backend_sdk")
    assert [host.sdk(name) for name in host.SDK_NAMES] == [None] * len(host.SDK_NAMES)


def test_scrub_returns_the_cleaned_text_and_a_count(host, monkeypatch):
    class Result:
        text = "say [REDACTED]"
        credentials_removed = 1
        urls_removed = 2

    monkeypatch.setattr(host, "sdk", lambda name: (lambda _text: Result()))
    assert host.scrub("say secret") == ("say [REDACTED]", 3)


def test_scrub_sends_nothing_when_the_pass_cannot_run(host, monkeypatch, capsys):
    def broken(_text):
        raise RuntimeError("policy did not compose")

    monkeypatch.setattr(host, "sdk", lambda name: broken)
    with pytest.raises(SystemExit) as exc:
        host.scrub("say secret")
    assert exc.value.code == 78
    err = capsys.readouterr().err
    assert "nothing was sent" in err and "say secret" not in err


def test_the_real_pass_removes_a_credential(host):
    from kiro_crew.testing.synthetic_credentials import github_classic

    token = github_classic()
    cleaned, removed = host.scrub(f"the token is {token}")
    assert token not in cleaned and removed >= 1


def test_the_scan_sees_each_import_form():
    sample = ast.parse(
        "import kiro_crew.sandbox\n"
        "from kiro_crew import security\n"
        "import importlib\n"
        "importlib.import_module('kiro_crew.hooks')\n"
        "importlib.import_module(name)\n"
    )
    assert _imports(sample) == [
        "kiro_crew.sandbox",
        "kiro_crew",
        "kiro_crew.hooks",
        "<computed import at line 5>",
    ]
