"""What an existing user's copy of the built-in needs from this repository.

Kiro Crew adopts a user's built-in record onto this repository in place, at a
pinned commit, so the tree must be something it can take over unchanged:

- the same name, platform, ``defaultEnabled`` and skills as the built-in
  (``tests/fixtures/builtin-app.json`` is its manifest at the commit this was ported
  from), its permissions or fewer, and a version never below its. Adoption refuses a
  manifest that would widen a grant;
- a FILE-style ``backend.entryPoint`` inside the tree: the built-in's module-style
  entry (``kiro_crew.apps.builtins.dev_fleet.server``) resolves only inside the
  Kiro Crew package;
- the in-gateway routes as ``backend.hooks.routes``, the pod-trust adoption as
  ``backend.hooks.on_startup`` and the gateway thread pool's shutdown as
  ``backend.hooks.on_shutdown``, each a ``module:callable`` inside the tree;
- the bundled skills byte for byte (``tests/fixtures/builtin-skills.sha256``), so
  an agent that uses ``pod-e2e`` or ``feature-demo-recording`` reads what it read,
  save the ``pod-e2e`` files that now leave the config, sign-in and browser phases to
  the owner;
- the agent tools as the wheel's built-in copy declares them, save any named as
  ahead of it;
- no symlinks or file names a Windows checkout cannot hold, and no hardcoded
  model id.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
from pathlib import Path

import pytest

APP_ROOT = Path(__file__).resolve().parents[1]
FIXTURES = APP_ROOT / "tests" / "fixtures"

_UNTRACKED_DIRS = {".git", "node_modules", "__pycache__", ".pytest_cache", ".venv"}
_WINDOWS_RESERVED = re.compile(r"^(con|prn|aux|nul|com[1-9]|lpt[1-9])$", re.IGNORECASE)
_MODEL_ID = re.compile(r"\b(claude-|opus|sonnet|haiku|gpt-|fable)[\w.-]*", re.IGNORECASE)


def _manifest() -> dict:
    return json.loads((APP_ROOT / "app.json").read_text(encoding="utf-8"))


def _builtin() -> dict:
    return json.loads((FIXTURES / "builtin-app.json").read_text(encoding="utf-8"))


def _version(v: str) -> tuple[int, ...]:
    return tuple(int(p) for p in v.split("."))


#: The grants this repository declares ahead of the built-in. ``pods`` and ``hosts`` are
#: staged grants: shown at install, and held on an update that adds them until the owner
#: approves them once on the Apps page. ``hostData`` lets the owner's own Add host request
#: read and register AWS profiles (names and regions only).
_GRANTS_AHEAD = {
    "pods": True,
    "hosts": True,
    "hostData": ["awsProfiles.read", "awsProfiles.edit"],
}

#: The built-in's permission keys this repository no longer declares. Kiro Crew has
#: no ``terminal`` permission, so the key granted nothing, and a host that names
#: unknown keys warns on every update while it stays.
_GRANTS_DROPPED = {"terminal"}

#: The skill files this repository changed ahead of the built-in: the agent reads a pod
#: through ``pod_api``, and the config, sign-in and browser phases are the owner's.
_SKILLS_AHEAD = {"pod-e2e/SKILL.md", "pod-e2e/scripts/pod-e2e.sh"}

#: The agent tools this repository declares ahead of the wheel's built-in copy. An
#: adopted host serves a tool only while it equals that copy (see
#: ``test_lifecycle_declarations_stay_compatible_with_adopted_hosts``), so the set is
#: named here and shrinks as the copy catches up or leaves. The pinned Kiro Crew's copy
#: is this app's 1.1.5 (kirodotdev/KiroCrew#53257). ``pod_api`` is ahead of it: it takes
#: the write methods and a ``body``, which a Kiro Crew whose seam sends writes serves.
_TOOLS_AHEAD: set[str] = {"pod_api"}

#: The API entries this repository declares ahead of the built-in: the fleet row's pod
#: buttons and the backend's pod relay run in the gateway, because Kiro Crew's sandbox
#: does not let the sandboxed backend reach the user service manager pods run under.
_API_AHEAD = {
    "/api/apps/dev-fleet/pod-up",
    "/api/apps/dev-fleet/pod-restart",
    "/api/apps/dev-fleet/pod-down",
    "=/api/apps/dev-fleet/pod-relay",
    # The hosts rail and Add host, served in the gateway through ``ctx.hosts``.
    "=/api/apps/dev-fleet/hosts",
    "=/api/apps/dev-fleet/hosts/remove",
    "=/api/apps/dev-fleet/aws-profiles",
    "=/api/apps/dev-fleet/host-pod",
    # The owner's choice of checkout and of fetching missing bases (owner only; the
    # sealed record the gateway alone writes).
    "=/api/apps/dev-fleet/checkout",
    "=/api/apps/dev-fleet/fetch-bases",
    # Kiro Crew's pod sign-in routes: the page sends the key there on the owner's own
    # session, and the pod_sign_in tool reads and sets the mode with the app token.
    "=/api/pods/sign-in",
    "=/api/pods/sign-in/remove",
    # New pod from a source: the picker's list, the chain and its job, moved sources.
    "=/api/apps/dev-fleet/source-list",
    "=/api/apps/dev-fleet/source-pod",
    "=/api/apps/dev-fleet/source-moved",
    # Kiro Crew's own launch sign-in routes: the page shows a waiting host's code (and
    # asks for a new one) on the owner's own session; no tool calls them.
    "/api/cloud/launch/*/signin",
    # Kiro Crew's own forget of a host whose removal keeps failing: the page, on the
    # owner's own session; an app token is refused there (``cloud_owner_only``).
    "/api/cloud/launch/*/forget",
    # Kiro Crew's owner routes for an existing machine attached over SSH: attach (exact),
    # and one host's check and detach (``hosts_attach``). The page, on the owner's own
    # session; an app token, a backend and an agent are refused there.
    "=/api/hosts/attached",
    "/api/hosts/attached/*/check",
    "/api/hosts/attached/*/detach",
    # Kiro Crew's owner-only way back from Make live to the installed build
    # (App Kit level 117, kirodotdev/KiroCrew#36280): the page's Restore installed build.
    "=/api/gateway/live-target/restore",
}


def test_identity_and_grants_match_the_builtin():
    m, b = _manifest(), _builtin()
    assert m["name"] == b["name"] == "dev-fleet"
    assert _version(m["version"]) >= _version(b["version"])
    # Fewer API entries is no widening: the built-in still declares the two retired
    # Make live and Restart routes of its own, which this app no longer calls.
    assert set(m["permissions"]["api"]) <= set(b["permissions"]["api"]) | _API_AHEAD
    assert _GRANTS_DROPPED <= set(b["permissions"]) and not _GRANTS_DROPPED & set(m["permissions"])
    assert {k: v for k, v in m["permissions"].items() if k != "api"} == {
        **{k: v for k, v in b["permissions"].items() if k != "api" and k not in _GRANTS_DROPPED},
        **_GRANTS_AHEAD,
    }
    assert m["platform"] == b["platform"]
    assert m["defaultEnabled"] == b["defaultEnabled"] is False
    assert m["skills"] == b["skills"]
    for key in ("displayName", "author", "tags", "useCases", "configuration"):
        assert m[key] == b[key], key
    # The store copy is shorter than the built-in's: the README keeps the depth.
    assert len(m["description"]) <= 200
    assert 1 <= len(m["highlights"]) <= 5 and all(len(h.split()) <= 8 for h in m["highlights"])


def test_every_permission_key_is_one_kiro_crew_reads():
    from kiro_crew.apps.manifest_sections import Permissions

    known = {k for k in Permissions.__dataclass_fields__ if not k.startswith("bad_")}
    assert set(_manifest()["permissions"]) - known == set()


def test_backend_entry_and_hooks_resolve_inside_the_tree():
    backend = _manifest()["backend"]
    entry = APP_ROOT / backend["entryPoint"]
    assert entry.is_file() and entry.resolve().is_relative_to(APP_ROOT)
    assert backend["port"] == "auto" and backend["healthCheck"] == "/health"
    assert set(backend["hooks"]) == {"routes", "on_startup", "on_shutdown"}
    for hook in backend["hooks"].values():
        module, _, func = hook.partition(":")
        hook_file = APP_ROOT / (module.replace(".", "/") + ".py")
        assert hook_file.is_file(), hook
        assert re.search(rf"^(async )?def {func}\(", hook_file.read_text(encoding="utf-8"), re.M), hook


def test_minimum_host_is_declared():
    # The first release with App Kit level 115, which a fork's confirm needs.
    assert _version(_manifest()["minKiroCrewVersion"]) == (0, 19, 0)


def test_art_is_repo_relative_and_present():
    m = _manifest()
    for key in ("iconPath", "heroImage", "heroImageDark", "heroImageDetail", "heroImageDetailDark"):
        assert (APP_ROOT / m[key]).is_file(), key
    for shot in m["screenshots"]:
        assert (APP_ROOT / shot).is_file(), shot


def test_bundled_skills_are_the_builtins_byte_for_byte():
    expected = {}
    for line in (FIXTURES / "builtin-skills.sha256").read_text(encoding="utf-8").splitlines():
        digest, name = line.split(maxsplit=1)
        expected[name.removeprefix("./")] = digest
    skills = APP_ROOT / "skills"
    # Compared with line endings normalized, so a Windows checkout with autocrlf passes.
    actual = {
        p.relative_to(skills).as_posix(): hashlib.sha256(p.read_bytes().replace(b"\r\n", b"\n")).hexdigest()
        for p in skills.rglob("*")
        if p.is_file() and "__pycache__" not in p.parts
    }
    assert set(actual) == set(expected)
    assert {name for name in actual if actual[name] != expected[name]} == _SKILLS_AHEAD


def test_agent_tools_are_the_wheels_builtin_but_the_pod_tools_ahead():
    import kiro_crew

    wheel = Path(kiro_crew.__file__).resolve().parent / "apps" / "builtins" / "dev_fleet"
    if not (wheel / "app.json").is_file():
        pytest.skip("the pinned Kiro Crew ships no built-in Dev Fleet")
    mine = _manifest()["agentTools"]
    theirs = json.loads((wheel / "app.json").read_text(encoding="utf-8"))["agentTools"]
    assert {k: v for k, v in mine.items() if k != "tools"} == {
        k: v for k, v in theirs.items() if k != "tools"
    }
    tools = {tool["name"]: tool for tool in mine["tools"]}
    wheel_tools = {tool["name"]: tool for tool in theirs["tools"]}
    assert set(tools) == set(wheel_tools)
    assert {name for name in tools if tools[name] != wheel_tools[name]} == _TOOLS_AHEAD


def test_tree_is_cloneable_everywhere():
    for dirpath, dirnames, filenames in os.walk(APP_ROOT):
        dirnames[:] = [d for d in dirnames if d not in _UNTRACKED_DIRS]
        for name in dirnames + filenames:
            path = Path(dirpath) / name
            assert not path.is_symlink(), path
            assert not _WINDOWS_RESERVED.match(name.split(".")[0]), path
            assert not any(c in name for c in '<>:"|?*'), path


def test_no_hardcoded_model_id():
    for path in [APP_ROOT / "app.json", *(APP_ROOT / "skills").rglob("*.json")]:
        assert not _MODEL_ID.search(path.read_text(encoding="utf-8")), path


# --- the committed UI bundle -------------------------------------------------

BUNDLE = APP_ROOT / "ui" / "dist" / "index.mjs"

HOST_MODULES = {
    "react",
    "react-dom",
    "react/jsx-runtime",
    "lucide-react",
    "@tanstack/react-query",
    "@kirocrew/app-sdk",
    "@kirocrew/app-sdk/ui",
}

#: What a host BEFORE App Kit level 1 exports from each SDK module. A named import
#: outside this set fails the whole bundle at load on such a host.
LEVEL0_EXPORTS = {
    "@kirocrew/app-sdk": {
        "useAppApi", "useAppEvents", "useTheme", "useAppInfo", "useNavigate", "useNotify",
        "useNavBadge", "useChatLauncher", "AppApiProvider", "useImeGuard",
        "useLanguageGeneration", "activeLocale", "fmtNumber", "fmtDate", "fmtTime",
        "fmtDateTime", "fmtRelative", "compareText",
    },
    "@kirocrew/app-sdk/ui": {
        "Card", "CardTitle", "Btn", "SendBtn", "Input", "SearchInput", "Badge", "SourceBadge",
        "StatCard", "Skeleton", "ContentSkeleton", "EmptyState", "PageHeader", "Toggle",
        "InfoTip", "SegmentedControl", "MarkdownRenderer", "Clickable", "Modal",
        "ErrorNotice", "SettingsSection", "SettingsCard", "SettingsInput", "SettingsToggle",
        "SettingsSelect",
    },
}

_STATIC_IMPORT = re.compile(
    r"^import\s+(?:(?P<clause>[^'\"]+?)\s+from\s+)?[\"'](?P<spec>[^\"']+)[\"'];?\s*$",
    re.MULTILINE,
)


def _bundle_text() -> str:
    return BUNDLE.read_text(encoding="utf-8")


def _bundle_imports() -> list[tuple[str, str]]:
    return [(m["spec"], (m["clause"] or "").strip()) for m in _STATIC_IMPORT.finditer(_bundle_text())]


def _named(clause: str) -> set[str]:
    match = re.search(r"\{([^}]*)\}", clause)
    if not match:
        return set()
    return {part.split(" as ")[0].strip() for part in match.group(1).split(",") if part.strip()}


def test_the_entry_the_manifest_names_is_committed():
    assert _manifest()["ui"]["entry"] == "dist/index.mjs"
    assert BUNDLE.is_file(), "run `npm run build` in ui/"


def test_the_bundle_imports_only_what_the_host_provides():
    imports = _bundle_imports()
    assert imports, "no import statements found; the scan is broken"
    assert len(re.findall(r"^import\b", _bundle_text(), re.MULTILINE)) == len(imports)
    assert {spec for spec, _ in imports} <= HOST_MODULES
    assert not re.search(r"\bimport\s*\(", _bundle_text()), "a dynamic import would load a second file"
    for spec, clause in imports:
        if spec in LEVEL0_EXPORTS:
            assert _named(clause) <= LEVEL0_EXPORTS[spec], spec


def test_the_bundle_keeps_the_builtins_session_storage_key():
    """A dismissed Switch-back banner stays dismissed across the move.

    The key is ``kc-<app name>-undo-dismissed`` (``ui/src/appName.ts``), which for the
    manifest's name is the built-in's ``kc-dev-fleet-undo-dismissed``.
    """
    text = _bundle_text()
    assert f'DEFAULT_APP_NAME = "{_manifest()["name"]}"' in text
    assert "`kc-${current}-${suffix}`" in text and '"undo-dismissed"' in text


def test_no_build_machine_path_is_baked_in():
    text = _bundle_text()
    assert str(APP_ROOT) not in text
    assert "node_modules/" not in text


def _matches(entry: str, path: str) -> bool:
    """Kiro Crew's ``permissions.api`` matcher (``token_auth_app_scope._api_pattern_matches``).

    A ``*`` part before the last stands for exactly one non-empty path segment.
    ``test_the_real_matcher_admits_forget_alone`` holds the real one to the same answers.
    """
    entry = entry.strip()
    if entry.startswith("="):
        return bool(entry[1:]) and path == entry[1:]
    parts = entry.split("/")
    if "*" in parts[:-1]:
        segments = path.split("/")
        for i, part in enumerate(parts[:-1]):
            if part == "*":
                if i >= len(segments) or not segments[i]:
                    return False
                parts[i] = segments[i]
        entry = "/".join(parts)
    if entry.endswith("/*"):
        return path == entry[:-2] or path.startswith(entry[:-1])
    if entry.endswith("*"):
        return path.startswith(entry[:-1])
    return path == entry or path.startswith(entry + "/")


#: Kiro Crew's own routes the app calls, each by its exact entry: Make live and Restart
#: from the page, with the owner's session; the pointer state and the removal lease
#: from the backend, with its app token (App Kit seam level 34).
CORE_ROUTES = (
    "/api/gateway/live-target/cutover",
    "/api/gateway/live-target/restore",
    "/api/restart",
    "/api/gateway/live-target",
    "/api/gateway/live-target/removal-lease",
)


def test_the_grant_covers_the_gateway_routes_and_the_app_list_alone():
    """The page's and the backend's host calls are declared (PORTING.md, gap 3), and
    nothing next to them.

    Open (pod token) and Create release worktree POST to ``/api/apps/dev-fleet/``,
    Make live and Restart to Kiro Crew's own routes, and the backend-down banner reads
    ``/api/apps``; the backend reads the pointer and holds leases on Kiro Crew's
    live-target routes. kirodotdev/KiroCrew#36344 and the core change that moved Dev Fleet
    onto those routes declare them in the built-in's manifest (the fixture), the host
    routes as exact entries, so the host's scoped client lets them through and adoption is
    no widening. A bare ``/api/apps`` would also cover install, uninstall and every other
    app's routes, and the pointer and lease routes answer only their exact entry.
    """
    declared = _manifest()["permissions"]["api"]
    for path in ("/api/apps/dev-fleet/pod-token", "/api/apps/dev-fleet/create-release-worktree",
                 "/api/apps", *CORE_ROUTES):
        assert any(_matches(d, path) for d in declared), path
    for route in CORE_ROUTES:
        assert f"={route}" in declared, route
    # A launched host's sign-in and forget, by one segment for its job id, and nothing
    # else of Kiro Crew's launch routes.
    for path in ("/api/cloud/launch/a1b2c3d4e5f6/signin", "/api/cloud/launch/a1b2c3d4e5f6/forget"):
        assert any(_matches(d, path) for d in declared), path
    for path in _LAUNCH_ROUTES_REFUSED:
        assert not any(_matches(d, path) for d in declared), path
    for path in ("/api/apps/install", "/api/apps/registry/install", "/api/apps/other/enable",
                 "/api/apps/", "/api/appsx", "/api/sessions", "/api/gateway",
                 "/api/gateway/live-target/other", "/api/restart/when-idle",
                 "/api/apps/dev-fleet/make-live", "/api/apps/dev-fleet/restart-gateway"):
        assert not any(_matches(d, path) for d in declared), path
    text = _bundle_text()
    # The page's gateway routes are under its own name (``ui/src/appName.ts``).
    assert "`/api/apps/${current}`" in text and f'DEFAULT_APP_NAME = "{_manifest()["name"]}"' in text
    assert '"/api/gateway/live-target/cutover"' in text and '"/api/restart"' in text
    assert '"/make-live"' not in text and '"/restart-gateway"' not in text


#: Kiro Crew's launch routes no entry may admit: ``POST /api/cloud/launch`` (a launch as
#: the owner, outside the app's limit), ``GET`` the list, ``DELETE /{id}``, ``/cancel``, and
#: forget with no job id or a job id split by an extra segment.
_LAUNCH_ROUTES_REFUSED = (
    "/api/cloud/launch",
    "/api/cloud/launch/a1b2c3d4e5f6",
    "/api/cloud/launch/a1b2c3d4e5f6/cancel",
    "/api/cloud/launch/a1b2c3d4e5f6/task",
    "/api/cloud/launch//forget",
    "/api/cloud/launch/a/b/forget",
)


def _real_matcher():
    """Kiro Crew's own matcher, or a skip where this checkout's Kiro Crew cannot give it."""
    try:
        from kiro_crew.dashboard.token_auth_app_scope import _api_pattern_matches
    except Exception as exc:  # noqa: BLE001 - any import failure is a skip, not a fail
        pytest.skip(f"Kiro Crew's scope matcher cannot be imported here ({type(exc).__name__})")
    if not _api_pattern_matches("/a/*/b", "/a/x/b"):
        pytest.skip("this Kiro Crew reads an inner '*' literally")
    return _api_pattern_matches


def test_the_real_matcher_admits_forget_alone() -> None:
    """The manifest's entries through Kiro Crew's own matcher: forget is admitted, and no
    entry admits ``POST /api/cloud/launch``, ``DELETE /api/cloud/launch/{id}`` or
    ``/cancel`` (the matcher reads paths only, so a path refused is refused for every
    method). The local copy :func:`_matches` gives the same answers."""
    real = _real_matcher()
    declared = _manifest()["permissions"]["api"]
    assert "/api/cloud/launch/*/forget" in declared
    forget = "/api/cloud/launch/a1b2c3d4e5f6/forget"
    assert real("/api/cloud/launch/*/forget", forget, forget)
    for path in _LAUNCH_ROUTES_REFUSED:
        assert not any(real(d, path, path) for d in declared), path
    # An escaped "/" cannot fake the job id's one segment.
    assert not real("/api/cloud/launch/*/forget", "/api/cloud/launch/a/b/forget", "/api/cloud/launch/a%2Fb/forget")
    for path in (forget, "/api/cloud/launch/a1b2c3d4e5f6/signin", *_LAUNCH_ROUTES_REFUSED):
        assert any(real(d, path) for d in declared) == any(_matches(d, path) for d in declared), path


#: An App Kit level number in prose: "level 105", "level-105", "App Kit 105", "SDK level 105".
_LEVEL_NUMBER = re.compile(r"\b(?:level|App Kit|SDK)[\s-]*\d+\b", re.IGNORECASE)


def _strings(value: object) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [s for v in value.values() for s in _strings(v)]
    if isinstance(value, list):
        return [s for v in value for s in _strings(v)]
    return []


def test_no_agent_tool_text_names_an_app_kit_level():
    """A level number goes stale when Kiro Crew renumbers: the code checks
    ``_host.OPTIONAL_SEAM_LEVELS``, and the words say what is needed."""
    hits = [s for s in _strings(_manifest()["agentTools"]) if _LEVEL_NUMBER.search(s)]
    assert hits == []
    assert _LEVEL_NUMBER.search("that needs a newer Kiro Crew (App Kit level 104)")


def test_no_catalog_string_or_readme_line_names_an_app_kit_level():
    i18n = APP_ROOT / "ui" / "i18n"
    hits = [
        f"{path.name}: {s[:60]}"
        for path in sorted(i18n.glob("*.json"))
        for s in _strings(json.loads(path.read_text(encoding="utf-8")))
        if _LEVEL_NUMBER.search(s)
    ]
    readme = (APP_ROOT / "README.md").read_text(encoding="utf-8")
    hits += [f"README.md: {line[:60]}" for line in readme.splitlines() if _LEVEL_NUMBER.search(line)]
    assert hits == []


def test_the_attach_entries_admit_the_owner_routes_and_nothing_beside_them():
    """``=/api/hosts/attached`` is that path alone; ``/api/hosts/attached/*/check`` and
    ``/*/detach`` add one host's check and detach (one segment for its id), and nothing else."""
    from backend import hosts_attach

    declared = _manifest()["permissions"]["api"]
    attach = [d for d in declared if "/api/hosts/attached" in d]
    assert attach == list(hosts_attach.PAGE_ENTRIES)
    job = "a1b2c3d4e5f6"
    for path in (hosts_attach.ROUTE, hosts_attach.CHECK_ROUTE.format(job_id=job), hosts_attach.DETACH_ROUTE.format(job_id=job)):
        assert any(_matches(d, path) for d in attach), path
    for path in ("/api/hosts", "/api/hosts/attachedx", "/api/hosts/other", "/api/host/attached",
                 f"/api/hosts/attached/{job}", f"/api/hosts/attached/{job}/other", "/api/hosts/attached/a/b/check"):
        assert not any(_matches(d, path) for d in attach), path


#: Every path under ``/api/hosts/`` Kiro Crew serves or could, and none of them but the three
#: attach routes may be admitted.
_HOSTS_PATHS_REFUSED = (
    "/api/hosts", "/api/hosts/", "/api/hosts/attachedx", "/api/hosts/other", "/api/hosts/attached/",
    "/api/hosts/attached/a1b2c3d4e5f6", "/api/hosts/attached/a1b2c3d4e5f6/other",
    "/api/hosts/attached//check", "/api/hosts/attached/a/b/check", "/api/hosts/attached/a/b/detach",
    "/api/hosts/launch", "/api/hosts/a1b2c3d4e5f6/detach",
)


def test_the_real_matcher_admits_the_three_attach_routes_and_nothing_else_under_hosts() -> None:
    """Kiro Crew's own matcher: ``=/api/hosts/attached`` and the two one-segment entries admit
    attach, check and detach, and no entry of the manifest admits any other ``/api/hosts/`` path
    (an escaped ``/`` cannot fake the job id's one segment)."""
    real = _real_matcher()
    declared = _manifest()["permissions"]["api"]
    attach = [d for d in declared if d.lstrip("=").startswith("/api/hosts")]
    assert attach == ["=/api/hosts/attached", "/api/hosts/attached/*/check", "/api/hosts/attached/*/detach"]
    job = "a1b2c3d4e5f6"
    for path in ("/api/hosts/attached", f"/api/hosts/attached/{job}/check", f"/api/hosts/attached/{job}/detach"):
        assert any(real(d, path, path) for d in declared), path
    for path in _HOSTS_PATHS_REFUSED:
        assert not any(real(d, path, path) for d in declared), path
    assert not any(real(d, "/api/hosts/attached/a/b/check", "/api/hosts/attached/a%2Fb/check") for d in declared)
