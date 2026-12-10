"""Each ``kiro_crew.pod`` name the backend still uses in process, per module and function
(PORTING gap 4 says why each stays). An AST scan finds every use; an unlisted use fails, and
so does a listed one that is gone, so the list only shrinks.
"""

from __future__ import annotations

import ast
from pathlib import Path

_BACKEND = Path(__file__).resolve().parents[1] / "backend"
_POD = "kiro_crew.pod"
#: What ``backend/runtime.py`` imports from ``kiro_crew.pod``, and its config loader.
_VIA_RUNTIME = ("rt", "prov", "PodConfig", "_load_cfg")

_PINNED = {
    "agent_pod_api.py": {
        "_clean_env": "kiro_crew.pod.env_overrides env_overrides.EnvOverrideError "
        "env_overrides.parse_assignments",
        "pod_api_response": "kiro_crew.pod.runtime rt.API_METHODS rt.API_READ_METHODS "
        "rt.PodError rt.api_path",
    },
    "fleet_state.py": {
        "_build_fleet": "prov.has_dist prov.has_venv",
        "_pod_resources_sync": "rt.systemctl",
    },
    "live_service.py": {
        "_gateway_label": "kiro_crew.pod.config.DEFAULT_UNIT_PREFIX DEFAULT_UNIT_PREFIX "
        "kiro_crew.pod.launchd.LABEL_PREFIX LABEL_PREFIX",
    },
    "runtime.py": {
        "<module>": "kiro_crew.pod.provision kiro_crew.pod.runtime "
        "kiro_crew.pod.config.PodConfig rt.win_backend",
        "_load_cfg": "PodConfig.load",
    },
    "worktree_ops_pods.py": {
        "_mint_pod_token_locked": "rt.PodOwnershipUnproven rt.derive_port rt.mint_token "
        "rt.pod_name_mutex",
        "_pod_api_locked": "rt.PodError rt.pod_api rt.pod_name_mutex",
        "_reclaim_pod_locked": "cfg.env_file rt.pod_name_mutex rt.stop_pod",
        "_pod_token": "_load_cfg rt.derive_port rt.mint_token",
        "_read_pin_strict": "cfg.env_file cfg.pods_dir",
        "_pod_api": "_load_cfg",
        "_pod_checkout_guard": "_load_cfg",
        "_pod_down": "_load_cfg",
        "_pod_up_locked": "_load_cfg",
    },
    "worktree_ops_removal.py": {
        "_worktree_remove_locked": "_load_cfg cfg.pod_root kiro_crew.pod.home_liveness "
        "home_liveness.unused rt.orphan_homes",
    },
}


def _imported(node: ast.Import | ast.ImportFrom) -> list[tuple[str, str]]:
    """Each ``(dotted name, bound name)`` *node* imports from ``kiro_crew.pod``."""
    if isinstance(node, ast.ImportFrom):
        if node.level or not node.module:
            return []  # a relative import is the app's own
        named = [(f"{node.module}.{a.name}", a.asname or a.name) for a in node.names]
    else:
        named = [(a.name, a.asname or a.name.split(".")[0]) for a in node.names]
    return [(full, bound) for full, bound in named if full == _POD or full.startswith(_POD + ".")]


def _chain(node: ast.expr) -> list[str]:
    parts: list[str] = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    return [node.id, *reversed(parts)] if isinstance(node, ast.Name) else []


class _Uses(ast.NodeVisitor):
    def __init__(self, bound: set[str]) -> None:
        self.bound, self.scope, self.found = bound, [], set()

    def _add(self, name: str) -> None:
        self.found.add((".".join(self.scope) or "<module>", name))

    def _scoped(self, node) -> None:
        self.scope.append(node.name)
        self.generic_visit(node)
        self.scope.pop()

    visit_FunctionDef = visit_AsyncFunctionDef = visit_ClassDef = _scoped

    def _imports(self, node) -> None:
        for full, _bound in _imported(node):
            self._add(full)

    visit_Import = visit_ImportFrom = _imports

    def visit_Attribute(self, node: ast.Attribute) -> None:
        chain = _chain(node)
        if chain[:1] == ["runtime"] and chain[1] in _VIA_RUNTIME:
            self._add(".".join(chain[1:3]))
        elif chain and (chain[0] in self.bound or chain[0] == "cfg"):
            self._add(".".join(chain[:2]))
        else:
            self.generic_visit(node)

    def visit_Name(self, node: ast.Name) -> None:
        if node.id in self.bound:
            self._add(node.id)


def _uses(source: str, rel: str) -> set[tuple[str, str]]:
    """Each ``(function, pod name)`` of the module at *rel* under ``backend/``."""
    tree = ast.parse(source)
    imports = [n for n in ast.walk(tree) if isinstance(n, (ast.Import, ast.ImportFrom))]
    bound = {name for node in imports for _full, name in _imported(node)}
    uses = _Uses(bound | ({*_VIA_RUNTIME} if rel == "runtime.py" else set()))
    uses.visit(tree)
    return uses.found


def _scanned() -> set[tuple[str, str, str]]:
    return {
        (path.relative_to(_BACKEND).as_posix(), scope, name)
        for path in _BACKEND.rglob("*.py")
        for scope, name in _uses(path.read_text(encoding="utf-8"), path.name)
    }


_PINNED_USES = {
    (mod, scope, name)
    for mod, scopes in _PINNED.items()
    for scope, names in scopes.items()
    for name in names.split()
}


def test_no_new_in_process_pod_reach():
    added = _scanned() - _PINNED_USES
    assert not added, f"new kiro_crew.pod use; ask the pod CLI (backend.pod_cli): {sorted(added)}"


def test_the_pinned_reach_only_shrinks():
    gone = _PINNED_USES - _scanned()
    assert not gone, f"these uses are gone; delete them from _PINNED: {sorted(gone)}"


def test_the_scan_sees_every_form_of_reach():
    source = """
from kiro_crew import pod, platform_compat
import kiro_crew.pod.runtime as prt
from kiro_crew.pod.cli import main
from . import runtime

def f(cfg):
    pod.runtime.health(cfg)
    prt.is_active(cfg, "x")
    platform_compat.IS_WINDOWS
    main()
    return runtime.rt.health(cfg), cfg.pod_root, runtime._load_cfg(), runtime.live

class C:
    def m(self):
        return lambda: runtime.prov.has_venv
"""
    assert _uses(source, "x.py") == {
        ("<module>", "kiro_crew.pod"),
        ("<module>", "kiro_crew.pod.runtime"),
        ("<module>", "kiro_crew.pod.cli.main"),
        ("f", "pod.runtime"),
        ("f", "prt.is_active"),
        ("f", "main"),
        ("f", "rt.health"),
        ("f", "cfg.pod_root"),
        ("f", "_load_cfg"),
        ("C.m", "prov.has_venv"),
    }
