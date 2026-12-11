"""Small values and helpers copied from Kiro Crew, so the app reaches none of them.

The built-in imported each of these from a private Kiro Crew module. A Kiro Crew release
that moves one breaks the app, so the app keeps its own copy, and
``tests/test_vendored_host_values.py`` holds each to the pinned Kiro Crew's: a value by
equality, a helper by giving both the same inputs. A failure there means Kiro Crew
changed one of them: update the copy, never the comparison.

Standard library only, so any module can import it. The request-body copy needs aiohttp
and lives in ``backend/request_body.py``.
"""

from __future__ import annotations

import functools
import os
import re
import sys
from pathlib import Path

__all__ = [
    "GRANTS_LEAF",
    "POD_HOLD_BUDGET_SECS",
    "POD_NAME_RE",
    "SYSTEMCTL_STOP_WAIT_SECS",
    "env_key_allowed",
    "parse_version",
    "scratch_root",
]

# ---------------------------------------------------------------------------
# Pods: ``kiro_crew.pod.config``, ``kiro_crew.pod.runtime`` and ``kiro_crew.apps.pods_sdk``
# ---------------------------------------------------------------------------

#: How long ``systemctl --user stop`` is waited on: twice the pod unit's
#: ``TimeoutStopSec`` (a 20-second gateway shutdown budget), for the SIGTERM and the
#: SIGKILL after it, plus a 5-second margin.
SYSTEMCTL_STOP_WAIT_SECS = 2 * 20 + 5

#: The longest one ``ctx.pods`` call holds a pod's lock (``pods_sdk.HOLD_BUDGET_SECS``):
#: a ``pod down`` that queues behind a read or the Open mint waits this long first.
POD_HOLD_BUDGET_SECS = 60.0

#: Every name the pod CLI's ``validate_name`` takes. ``pod up`` refuses others: no pod has one.
POD_NAME_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,60}\Z")

# ---------------------------------------------------------------------------
# The sealed folder: ``kiro_crew.apps.host_exec_grants.GRANTS_LEAF``
# ---------------------------------------------------------------------------

#: The data home's folder every sandbox mounts read-only and only the gateway writes.
#: It holds the owner's enable marker, this app's sealed record and the pod trust file
#: that record replaced (``pod_trust.py``).
GRANTS_LEAF = "host-exec-grants"

# ---------------------------------------------------------------------------
# Release tags: ``kiro_crew.apps.version.parse_version``
# ---------------------------------------------------------------------------

# Leading numeric release segment: "0.4.0rc3" -> "0.4.0", "1.2.0-rc.1" -> "1.2.0",
# "1.0+build.42" -> "1.0". An optional leading "v" is tolerated ("v1.2.3").
_RELEASE_RE = re.compile(r"^\s*v?(\d+(?:\.\d+)*)")


def parse_version(v: str) -> tuple[int, ...]:
    """Parse a semver- or PEP 440-like string into a comparable 3-element tuple.

    Only the leading numeric release segment is compared: a pre-release, build
    metadata and a PEP 440 suffix are stripped. Always pads to 3 elements, so
    ``parse_version("1.0") == parse_version("1.0.0")``.
    """
    m = _RELEASE_RE.match(v)
    if not m:
        raise ValueError(f"unparseable version: {v!r}")
    parts = [int(x) for x in m.group(1).split(".")[:3]]
    return tuple(parts + [0] * (3 - len(parts)))


# ---------------------------------------------------------------------------
# Child environments: ``kiro_crew.platform_compat.env_key_allowed``
# ---------------------------------------------------------------------------

IS_WINDOWS: bool = sys.platform == "win32"


@functools.lru_cache(maxsize=None)
def _folded_env_allowlist(allowed: frozenset[str] | tuple[str, ...]) -> frozenset[str]:
    """Upper-cased view of *allowed*, cached per allowlist constant."""
    return frozenset(name.upper() for name in allowed)


def env_key_allowed(key: str, allowed: frozenset[str] | tuple[str, ...]) -> bool:
    """Whether env-var *key* is in *allowed*, honoring Windows' case-insensitive env.

    CPython's ``os.environ`` upper-cases every key on Windows, so it yields
    ``SYSTEMROOT``, never the ``SystemRoot`` an allowlist is written in, and a literal
    membership test drops exactly that variable. POSIX stays exact: ``PATH`` and
    ``Path`` are different variables there. *allowed* must be hashable.
    """
    if IS_WINDOWS:
        return key.upper() in _folded_env_allowlist(allowed)
    return key in allowed


# ---------------------------------------------------------------------------
# Agent scratch: ``kiro_crew.agent_scratch.scratch_root``
# ---------------------------------------------------------------------------

#: Kiro Crew's override of the scratch root. Honoured on Windows only.
SCRATCH_ROOT_ENV = "KIROCREW_SCRATCH_ROOT"

# System trees no resolved home may be, or sit under, matched on leading parts.
# macOS resolves ``/etc`` to ``/private/etc``.
_UNSAFE_HOME_PREFIXES = frozenset({("/", "usr"), ("/", "System"), ("/", "etc")})
_UNSAFE_RESOLVED_PREFIXES = frozenset({("/", "private", "etc")})


def _is_unsafe_home(p: Path) -> bool:
    """A filesystem or drive root, or a POSIX system directory."""
    if p == p.parent:
        return True
    if p.parts[:2] in _UNSAFE_HOME_PREFIXES:
        return True
    return p.parts[:3] in _UNSAFE_RESOLVED_PREFIXES


def _data_home() -> Path:
    """Kiro Crew's data home: a safe ``KIROCREW_HOME``, else ``~/.kiro/crew``."""
    override = os.environ.get("KIROCREW_HOME")
    if override:
        resolved = Path(override).expanduser().resolve()
        if not _is_unsafe_home(resolved):
            return resolved
    return Path.home() / ".kiro" / "crew"


def scratch_root() -> Path:
    """Where Kiro Crew keeps every agent session's scratch directory.

    ``<data home>/scratch``, or on Windows a set ``KIROCREW_SCRATCH_ROOT``. Dev Fleet
    reads it only to say why a worktree it cannot see is hidden, so this copy creates
    nothing and keeps only the checks that pick the root. Kiro Crew also refuses a
    Windows override that is a link, a crew home, the workspace, a system folder or a
    folder another account owns; this copy names such an override as the root, which
    can only change which hidden worktree gets that explanation.
    """
    if IS_WINDOWS:
        override = os.environ.get(SCRATCH_ROOT_ENV)
        if override:
            try:
                resolved = Path(override).expanduser().resolve()
            except Exception:  # noqa: BLE001 - unresolvable: Kiro Crew falls back too
                resolved = None
            if resolved is not None and not _is_unsafe_home(resolved):
                return resolved
    return _data_home() / "scratch"
