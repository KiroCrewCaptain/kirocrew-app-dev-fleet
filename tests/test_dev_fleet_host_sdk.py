"""The backend reaches Kiro Crew's public backend SDK through ``backend/_host.py`` only.

``_host`` names ``kiro_crew.apps.backend_sdk`` by its one spelling and hands each name
in ``SDK_NAMES`` to the module that imports it, as that module once imported it from a
private Kiro Crew module. So: every name a backend module takes from ``_host`` is in
``SDK_NAMES``; each is published by the pinned SDK at or below ``REQUIRED_SDK_LEVEL``
and is the gateway's own object; ``_host`` imports no ``kiro_crew`` module itself; and a
name the gateway does not provide is refused rather than replaced.
"""

from __future__ import annotations

import ast
import inspect
import re
from pathlib import Path
from types import SimpleNamespace

import pytest

from backend import _host

APP_ROOT = Path(__file__).resolve().parents[1]
BACKEND = APP_ROOT / "backend"
_HOST_FILE = BACKEND / "_host.py"
_HOST_NAME = re.compile(r"kiro_crew(\.[A-Za-z_]+)*")


def _tree(path: Path) -> ast.Module:
    return ast.parse(path.read_text(encoding="utf-8"), filename=str(path))


def _docstrings(tree: ast.Module) -> set[int]:
    ids: set[int] = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            body = node.body
            if body and isinstance(body[0], ast.Expr) and isinstance(body[0].value, ast.Constant):
                ids.add(id(body[0].value))
    return ids


def _names_taken_from_host(tree: ast.Module) -> set[str]:
    """Every name a module takes from ``_host``: imported, or read off an alias of it."""
    taken: set[str] = set()
    aliases: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.level == 1:
            if node.module == "_host":
                taken |= {alias.name for alias in node.names}
            elif node.module is None:
                aliases |= {a.asname or a.name for a in node.names if a.name == "_host"}
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Attribute)
            and isinstance(node.value, ast.Name)
            and node.value.id in aliases
        ):
            taken.add(node.attr)
    return taken


def _host_own_names() -> set[str]:
    """The names ``_host`` defines itself, which are not SDK names."""
    own: set[str] = set()
    for node in _tree(_HOST_FILE).body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            own.add(node.name)
        elif isinstance(node, ast.Assign):
            own |= {t.id for t in node.targets if isinstance(t, ast.Name)}
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            own.add(node.target.id)
    return own


def test_every_name_the_backend_takes_from_host_is_listed():
    seen: set[str] = set()
    for path in sorted(BACKEND.glob("*.py")):
        if path == _HOST_FILE:
            continue
        for name in _names_taken_from_host(_tree(path)) - _host_own_names():
            assert name in _host.SDK_NAMES, (name, path.name)
            seen.add(name)
    assert seen == set(_host.SDK_NAMES), "SDK_NAMES lists a name no module uses"


def test_every_sdk_name_is_published_at_the_required_level():
    from kiro_crew.apps import backend_sdk

    levels = backend_sdk._EXPORT_LEVELS
    default = backend_sdk.BACKEND_SDK_LEVEL
    assert len(set(_host.SDK_NAMES)) == len(_host.SDK_NAMES)
    for name in _host.SDK_NAMES:
        assert name in backend_sdk._LAZY_EXPORTS, name
        assert levels.get(name, default) <= _host.REQUIRED_SDK_LEVEL, name
    for keyword, level in _host.SDK_KEYWORD_LEVELS.items():
        assert level <= _host.REQUIRED_SDK_LEVEL, keyword
        assert backend_sdk._KEYWORD_LEVELS.get(keyword, level) == level, keyword
    published = [levels.get(n, default) for n in _host.SDK_NAMES]
    assert max(published + list(_host.SDK_KEYWORD_LEVELS.values())) == _host.REQUIRED_SDK_LEVEL
    assert backend_sdk.SDK_LEVEL >= _host.REQUIRED_SDK_LEVEL


def test_the_hook_scans_take_the_git_keyword():
    """``git=`` (level 70) is the keyword both scans pass, the git the real call runs."""
    from kiro_crew.apps import backend_sdk

    assert set(_host.SDK_KEYWORD_LEVELS) == {"git"}
    for name in ("git_hook_disable_args", "git_hook_disable_args_async"):
        param = inspect.signature(getattr(backend_sdk, name)).parameters["git"]
        assert param.kind is inspect.Parameter.KEYWORD_ONLY, name


def test_each_name_is_the_gateways_own_object():
    from kiro_crew.apps import backend_sdk

    for name in _host.SDK_NAMES:
        assert getattr(_host, name) is getattr(backend_sdk, name), name


def test_host_imports_no_kiro_crew_module_and_names_only_the_sdk():
    tree = _tree(_HOST_FILE)
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            assert all(a.name.split(".")[0] != "kiro_crew" for a in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            assert node.module.split(".")[0] != "kiro_crew", node.module
    allowed = _docstrings(tree)
    strays = [
        node.value
        for node in ast.walk(tree)
        if isinstance(node, ast.Constant)
        and isinstance(node.value, str)
        and _HOST_NAME.fullmatch(node.value)
        and id(node) not in allowed
    ]
    assert strays == [_host.SDK]


def test_a_name_outside_the_list_is_not_served():
    with pytest.raises(AttributeError):
        _host.no_such_name  # noqa: B018 - the access IS the assertion
    assert _host.sdk("no_such_name") is None
    with pytest.raises(_host.HostUnavailable, match=r"backend_sdk\.no_such_name"):
        _host.require_sdk("no_such_name")


def test_an_sdk_older_than_the_required_level_provides_nothing(monkeypatch):
    from kiro_crew.apps import backend_sdk

    monkeypatch.setattr(backend_sdk, "SDK_LEVEL", _host.REQUIRED_SDK_LEVEL - 1)
    assert [_host.sdk(name) for name in _host.SDK_NAMES] == [None] * len(_host.SDK_NAMES)
    with pytest.raises(_host.HostUnavailable, match=r"backend_sdk\.read_json_or"):
        _host.read_json_or  # noqa: B018 - the access IS the assertion


def test_without_the_package_every_name_is_refused(monkeypatch):
    monkeypatch.setattr(_host, "SDK", "kc_dev_fleet_no_such_package.backend_sdk")
    assert [_host.sdk(name) for name in _host.SDK_NAMES] == [None] * len(_host.SDK_NAMES)
    with pytest.raises(_host.HostUnavailable):
        _host.require_sdk("read_json_or")


def test_a_false_constant_is_provided_not_missing(monkeypatch):
    """``IS_WINDOWS`` is ``False`` off Windows: a present name, never a refusal."""
    from kiro_crew.apps import backend_sdk

    monkeypatch.setattr(backend_sdk, "IS_WINDOWS", False)
    assert _host.require_sdk("IS_WINDOWS") is False


class _Raising:
    sdk_level = _host.REQUIRED_SDK_LEVEL

    @property
    def broken(self):
        raise RuntimeError("seam failed")


def test_seam_reads_the_bound_context_at_its_level(monkeypatch):
    monkeypatch.setattr(_host, "_ctx", None)
    assert _host.seam("data_home") is None, "no context is bound until the hooks bind one"

    ctx = SimpleNamespace(sdk_level=_host.REQUIRED_SDK_LEVEL, data_home="/home/crew")
    _host.bind(ctx)
    assert _host.seam("data_home") == "/home/crew"
    assert _host.seam("data_home", level=_host.REQUIRED_SDK_LEVEL + 1) is None
    assert _host.seam("absent") is None

    _host.bind(SimpleNamespace(sdk_level=True, data_home="/home/crew"))
    assert _host.seam("data_home", level=1) is None, "a bool is not a level"

    _host.bind(_Raising())
    assert _host.seam("broken") is None


def test_redaction_keeps_the_text_of_the_sdks_outbound_pass(monkeypatch):
    from backend import runtime

    seen: list[str] = []

    def _outbound(text: str) -> SimpleNamespace:
        seen.append(text)
        return SimpleNamespace(text=f"<{text}>", credentials_removed=0, urls_removed=0)

    monkeypatch.setattr(runtime, "scrub_outbound", _outbound)
    assert runtime._redact("abc") == "<abc>"
    assert seen == ["abc"]


def test_audit_rows_are_attributed_to_this_app(monkeypatch):
    """The SDK writer mints the attribution: ``app:dev-fleet``, the operation prefixed."""
    from kiro_crew.apps import audit_sdk

    from backend import runtime

    rows: list[dict] = []

    class _Log:
        def log_api_access(self, **kw):
            rows.append(kw)

    monkeypatch.setattr(audit_sdk, "sel", lambda: _Log())
    runtime._audit().record("dev_fleet_sync", "denied", resources="wt", error="dirty")
    assert rows == [
        {
            "caller": "app:dev-fleet",
            "operation": "dev-fleet.dev_fleet_sync",
            "outcome": "denied",
            "source": "app",
            "resources": "wt",
            "error": "dirty",
        }
    ]


def test_the_pod_sync_and_command_spawns_are_prepared_by_the_sdk():
    from kiro_crew.apps import backend_sdk

    from backend import runtime, worktree_ops_pods, worktree_ops_sync

    for module in (runtime, worktree_ops_pods, worktree_ops_sync):
        assert module.sandboxed_argv_async is backend_sdk.sandboxed_argv_async
        for private in ("sandboxed_spawn_argv", "shielded_prepare_off_loop"):
            assert not hasattr(module, private), (module.__name__, private)


def test_the_git_hook_scans_are_the_sdks():
    from kiro_crew.apps import backend_sdk

    from backend import runtime

    assert runtime.git_hook_disable_args is backend_sdk.git_hook_disable_args
    assert runtime.git_hook_disable_args_async is backend_sdk.git_hook_disable_args_async
    assert runtime.INSTALL_SANDBOX_MODE == backend_sdk.INSTALL_SANDBOX_MODE
    for private in ("config_hook_disable_args", "config_hook_disable_args_sandboxed_async"):
        assert not hasattr(runtime, private), private
