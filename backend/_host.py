"""The one place this app reaches Kiro Crew through a public surface.

Dev Fleet's Python runs in two processes: inside the gateway (its hook routes and
agent verbs) and as the backend the gateway spawns. The built-in it was ported from
imported private ``kiro_crew`` modules, and a private name moves with the wheel, so
the app is moving off them one row at a time (PORTING.md). What it already takes from
a public surface comes through this module, from two of them:

1. **The backend SDK**, ``kiro_crew.apps.backend_sdk`` (:data:`SDK`), the one host
   module this file names, read by name through ``importlib`` so a missing one never
   breaks the load of this file. Every name in :data:`SDK_NAMES` is the gateway's own
   object or a call-time delegate to the private function the gateway itself
   enforces, so a check tightened later reaches the app with the wheel. A module
   takes one with ``from ._host import <name>``, as the built-in took it from the
   private module, so a test that patches ``<module>.<name>`` still reaches that
   module's call sites. :func:`sdk` answers ``None`` for a name the gateway does not
   publish at :data:`REQUIRED_SDK_LEVEL`; :func:`require_sdk` and the import raise
   :class:`HostUnavailable` instead, so a module whose host control is missing fails
   to load, as its private import did, and never runs with a check skipped.

2. **The App Kit context** the hooks receive (``ctx``), read with ``getattr`` by
   :func:`seam`. The hooks do not hand it over yet (``gateway_hooks._adapt`` drops
   it), so nothing calls :func:`bind` and every :func:`seam` answers ``None``.
"""

from __future__ import annotations

import importlib
from typing import Any

#: The public backend SDK package, the one host module this app names.
SDK = "kiro_crew.apps.backend_sdk"

#: The App Kit seam level that publishes every name in :data:`SDK_NAMES` and every
#: keyword in :data:`SDK_KEYWORD_LEVELS`. The newest is the ``git=`` keyword of the git
#: hook-name scans (level 70); below it the install's own sandbox tier
#: (``INSTALL_SANDBOX_MODE``, 69), the app's own thread pool (``blocking_pool``, 68), the
#: pull-and-build reads (``dep_sync_module_path``, ``edition_configured``,
#: ``installed_package_origin``, ``locked_console_scripts``, ``venv_not_mapped_to``, 55),
#: the sandbox tier clamp (``stricter_sandbox_mode``, 48), ``pid_identity_alive`` (27),
#: the file, git, Node and sandbox tier lookups (22), the no-reparse open (21), the git
#: hook-name scans and their refusal (17), and the rest of the SDK, the sandbox
#: preparation among it (7).
REQUIRED_SDK_LEVEL = 70

#: Keywords this app passes that the SDK published after the name they belong to, with
#: the level of each. The SDK's own ``_KEYWORD_LEVELS`` leaves ``git`` out (every tree
#: that runs git names the word), so it is stated here.
SDK_KEYWORD_LEVELS: dict[str, int] = {"git": 70}

#: The name the gateway knows this app by, which its audit rows are attributed to.
APP_NAME = "dev-fleet"

#: The backend SDK names this app uses, each the gateway's own spelling.
SDK_NAMES: tuple[str, ...] = (
    "GitHookScanError",
    "INSTALL_SANDBOX_MODE",
    "IS_POSIX",
    "IS_WINDOWS",
    "SandboxUnavailableError",
    "audit_log",
    "blocking_pool",
    "checkout_filter_reason",
    "configured_sandbox_mode",
    "dep_sync_module_path",
    "edition_configured",
    "effective_sandbox_mode",
    "find_node_tool",
    "git_hook_disable_args",
    "git_hook_disable_args_async",
    "installed_package_origin",
    "is_link_or_junction",
    "kill_and_reap",
    "locked_console_scripts",
    "node_bin_dirs",
    "open_file_no_reparse",
    "pid_identity_alive",
    "read_bytes_nofollow",
    "read_json_or",
    "reap_stale_tmp_packs",
    "sandboxed_argv_async",
    "scrub_outbound",
    "stricter_sandbox_mode",
    "venv_not_mapped_to",
)


class HostUnavailable(RuntimeError):
    """The running gateway does not provide a host control this work needs."""


# ── the backend SDK ──


def _int_level(value: object) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) else 0


def _sdk_module() -> Any | None:
    try:
        return importlib.import_module(SDK)
    except Exception:  # noqa: BLE001 - any import failure means "not provided"
        return None


def sdk(name: str) -> Any | None:
    """The backend SDK's *name*, or ``None`` when the gateway does not provide it.

    ``None`` also for an SDK older than :data:`REQUIRED_SDK_LEVEL`, so a name is never
    taken from a build whose other names this app cannot use. A name whose binding
    fails is not provided.
    """
    module = _sdk_module()
    if module is None or _int_level(getattr(module, "SDK_LEVEL", 0)) < REQUIRED_SDK_LEVEL:
        return None
    try:
        return getattr(module, name, None)
    except Exception:  # noqa: BLE001 - a failed lazy binding means "not provided"
        return None


def require_sdk(name: str) -> Any:
    """The backend SDK's *name*; raise :class:`HostUnavailable` when it is absent."""
    value = sdk(name)
    if value is None:
        raise HostUnavailable(
            f"this Kiro Crew does not provide {SDK}.{name} (App Kit level "
            f"{REQUIRED_SDK_LEVEL} or later is needed)"
        )
    return value


def __getattr__(attr: str) -> Any:
    if attr in SDK_NAMES:
        return require_sdk(attr)
    raise AttributeError(f"module {__name__!r} has no attribute {attr!r}")


# ── the bound hook context ──

_ctx: Any = None


def bind(ctx: Any) -> None:
    """Make *ctx* the context :func:`seam` reads. No hook calls it yet."""
    global _ctx
    _ctx = ctx


def sdk_level(ctx: Any = None) -> int:
    """The seam level the gateway reports; 0 for a gateway that predates the field."""
    return _int_level(getattr(ctx if ctx is not None else _ctx, "sdk_level", 0))


def seam(name: str, *, level: int = REQUIRED_SDK_LEVEL) -> Any | None:
    """``ctx.<name>`` of the bound context, or ``None`` below *level*."""
    if _ctx is None or sdk_level(_ctx) < level:
        return None
    try:
        return getattr(_ctx, name, None)
    except Exception:  # noqa: BLE001 - a property that raises is a seam not provided
        return None
