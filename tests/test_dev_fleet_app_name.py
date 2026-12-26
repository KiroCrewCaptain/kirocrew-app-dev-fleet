"""The app's name is spelled in one place: ``backend/app_name.py`` and ``ui/src/appName.ts``.

Everything Dev Fleet owns (routes, audit rows, loggers, threads, files, locks, the
page's query keys and storage keys) is named from that one value, which the gateway
hands the backend in ``KIROCREW_APP_NAME``. A literal of the name anywhere else would
be a second, fixed spelling that a copy installed under another name would share.

Docstrings and comments may say the name (they describe the shipped app); code may
not. Tool names, the tool namespace and the skill names are not the app's name and are
not checked here.
"""

from __future__ import annotations

import ast
import importlib
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
UI_SRC = ROOT / "ui" / "src"

#: The spellings of the app's name a literal may not carry.
_NAME = re.compile(r"dev-fleet|devfleet")

#: The one source on each side.
BACKEND_SOURCE = BACKEND / "app_name.py"
UI_SOURCE = UI_SRC / "appName.ts"


def _docstring_nodes(tree: ast.AST) -> set[int]:
    out: set[int] = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            body = getattr(node, "body", [])
            if body and isinstance(body[0], ast.Expr) and isinstance(body[0].value, ast.Constant):
                out.add(id(body[0].value))
    return out


def backend_literals(path: Path) -> list[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    docs = _docstring_nodes(tree)
    hits = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str) and id(node) not in docs:
            if _NAME.search(node.value):
                hits.append(f"{path.relative_to(ROOT)}:{node.lineno}: {node.value[:60]!r}")
    return hits


#: One pass, left to right: a comment or a string, whichever starts first, so a quote in
#: a comment and a "//" in a string are each read as what they are.
_TS_TOKEN = re.compile(
    r"(?P<comment>/\*.*?\*/|//[^\n]*)"
    r"|(?P<string>'(?:[^'\\\n]|\\.)*'|\"(?:[^\"\\\n]|\\.)*\"|`(?:[^`\\]|\\.)*`)",
    re.DOTALL,
)


def ui_literals(path: Path) -> list[str]:
    text = path.read_text(encoding="utf-8")
    hits = []
    for m in _TS_TOKEN.finditer(text):
        literal = m.group("string")
        if literal is None:
            continue
        # A test id or a CSS hook is a DOM handle, not something the app owns.
        if _NAME.search(literal) and not re.fullmatch(r"['\"`]devfleet-[a-z-]+['\"`]", literal):
            hits.append(f"{path.relative_to(ROOT)}: {literal[:60]}")
    return hits


def test_the_backend_spells_its_name_only_in_app_name_py() -> None:
    hits = [h for p in sorted(BACKEND.glob("*.py")) if p != BACKEND_SOURCE for h in backend_literals(p)]
    assert hits == []


def test_the_page_spells_its_name_only_in_appname_ts() -> None:
    files = [p for p in sorted(UI_SRC.rglob("*.ts*")) if p != UI_SOURCE and not p.name.endswith(".d.ts")]
    hits = [h for p in files for h in ui_literals(p)]
    assert hits == []


def test_the_checker_finds_a_new_literal(tmp_path: Path) -> None:
    py = tmp_path / "x.py"
    py.write_text('"""dev-fleet in a docstring is fine."""\nLOCK = "dev-fleet.lock"\n', encoding="utf-8")
    ts = tmp_path / "x.ts"
    ts.write_text("// dev-fleet in a comment is fine\nconst KEY = 'kc-dev-fleet-x'\n", encoding="utf-8")
    old_root = globals()["ROOT"]
    globals()["ROOT"] = tmp_path
    try:
        assert len(backend_literals(py)) == 1
        assert len(ui_literals(ts)) == 1
    finally:
        globals()["ROOT"] = old_root


@pytest.mark.parametrize(
    ("given", "expected"),
    [("my-fleet", "my-fleet"), ("", "dev-fleet"), ("../x", "dev-fleet"), ("Dev Fleet", "dev-fleet")],
)
def test_the_name_comes_from_the_gateway(monkeypatch: pytest.MonkeyPatch, given: str, expected: str) -> None:
    from backend import app_name

    monkeypatch.setenv("KIROCREW_APP_NAME", given)
    try:
        reloaded = importlib.reload(app_name)
        assert reloaded.APP_NAME == expected
        assert reloaded.API_PREFIX == f"/api/apps/{expected}"
        assert reloaded.owned("source.json") == f"{expected}.source.json"
    finally:
        monkeypatch.delenv("KIROCREW_APP_NAME", raising=False)
        importlib.reload(app_name)


def test_every_owner_of_the_name_reads_the_one_source() -> None:
    from backend import _host, app_name, gateway_hooks, gateway_routes, http_api, pod_trust, thread_pool

    assert _host.APP_NAME == app_name.APP_NAME
    assert gateway_routes.APP_NAME == app_name.APP_NAME
    assert gateway_routes.API_PREFIX == app_name.API_PREFIX
    assert http_api.APP_NAME == app_name.APP_NAME
    assert pod_trust.APP_NAME == app_name.APP_NAME
    assert gateway_hooks._PREFIX == app_name.API_PREFIX
    assert thread_pool.THREAD_NAME_PREFIX == app_name.APP_NAME
