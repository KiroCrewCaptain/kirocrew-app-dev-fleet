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
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

__all__ = [
    "DETACHED_NOT_ENFORCED",
    "ENV_OVERRIDE_KEYS",
    "POD_BACKEND_ENV",
    "POD_CLI_HOST_ENV",
    "ENV_OVERRIDE_MAX_LEN",
    "FAKE_FILE_KEYS",
    "GRANTS_LEAF",
    "KAS_ENGINE_DIR_KEY",
    "POD_ENV_DIR_ENV",
    "POD_HOLD_BUDGET_SECS",
    "POD_NAME_RE",
    "RETIRED_ENV_KEYS",
    "SYSTEMCTL_STOP_WAIT_SECS",
    "EnvOverrideError",
    "PodEnvFiles",
    "detached_pods_selected",
    "env_key_allowed",
    "parse_env_overrides",
    "parse_version",
    "pod_env_files",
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

#: The pod CLI's override of the folder that holds each pod's env file.
POD_ENV_DIR_ENV = "KIROCREW_POD_ENV_DIR"


@dataclass(frozen=True)
class PodEnvFiles:
    """Where the pod CLI keeps each pod's env file: the part of ``PodConfig`` the pin
    guard reads."""

    pods_dir: Path

    def env_file(self, name: str) -> Path:
        """Pod *name*'s env file, which holds its pinned ``CHECKOUT=``."""
        return self.pods_dir / f"{name}.env"


def pod_env_files() -> PodEnvFiles:
    """The env-file folder ``PodConfig.load()`` picks.

    A non-empty ``KIROCREW_POD_ENV_DIR``, anchored with ``expanduser`` then ``abspath`` as
    the pod CLI anchors every path override, else ``pods`` under the default data home.
    ``KIROCREW_HOME`` is not read: the pod registry is the host's, so a process with a data
    home of its own still finds the host's pods.
    """
    override = os.environ.get(POD_ENV_DIR_ENV)
    if override:
        return PodEnvFiles(Path(os.path.abspath(os.path.expanduser(override))))
    return PodEnvFiles(_default_data_home() / "pods")


# ---------------------------------------------------------------------------
# The sealed folder: ``kiro_crew.apps.host_exec_grants.GRANTS_LEAF``
# ---------------------------------------------------------------------------

#: The data home's folder every sandbox mounts read-only and only the gateway writes.
#: It holds the owner's enable marker, this app's sealed record and the pod trust file
#: that record replaced (``pod_trust.py``).
GRANTS_LEAF = "host-exec-grants"

#: The pod backend the CLI is told to use (``pod.detached.BACKEND_ENV``).
POD_BACKEND_ENV = "KIROCREW_POD_BACKEND"
#: A host booted with systemd has this directory (``pod.detached.SYSTEMD_BOOTED_MARKER``).
SYSTEMD_BOOTED_MARKER = Path("/run/systemd/system")
#: What the detached backend does not enforce (``pod.detached.NOT_ENFORCED``).
DETACHED_NOT_ENFORCED = ("memory", "cpu", "tasks", "restart")

#: The variables the pod CLI reads on the host to find and run pods, which the owner may
#: set on the gateway: ``PodConfig.load``'s ``KIROCREW_POD_*`` (all but ``REPO``, which
#: the app sets itself), the backend choice (``pod.detached.BACKEND_ENV``), the CLI's own
#: entry point (``pod.unit``), its health wait (``pod.cli.POD_HEALTH_WAIT_SECS_ENV``) and
#: the provision builder (``pod.provision.USE_UV_ENV``). Paths, ports and switches, never
#: a credential. ``tests/test_dev_fleet_pod_child_env.py`` checks the list against the
#: Kiro Crew under test. The pod-side names the CLI sets for a pod (``KIROCREW_POD``,
#: ``KIROCREW_POD_RUN_ID``, the sign-in socket) are not among them.
POD_CLI_HOST_ENV = (
    "KIROCREW_POD_BACKEND",
    "KIROCREW_POD_ROOT",
    "KIROCREW_POD_ENV_DIR",
    "KIROCREW_POD_ARTIFACTS_DIR",
    "KIROCREW_POD_BASE_PORT",
    "KIROCREW_POD_LIVE_PORT",
    "KIROCREW_POD_UNIT_PREFIX",
    "KIROCREW_POD_PATH",
    "KIROCREW_POD_WORKTREES_ROOT",
    "KIROCREW_POD_KIRO_BIN",
    "KIROCREW_POD_KAS_ENGINE_DIR",
    "KIROCREW_POD_BIN",
    "KIROCREW_POD_HEALTH_SECS",
    "KIROCREW_PROVISION_USE_UV",
)


def detached_pods_selected(
    environ: dict[str, str] | None = None,
    *,
    platform: str | None = None,
    marker: Path = SYSTEMD_BOOTED_MARKER,
) -> bool:
    """Whether the pod CLI on this host runs pods as detached processes.

    Kiro Crew's ``pod.detached.selected()``: on Linux, ``KIROCREW_POD_BACKEND=detached``
    asks for it and ``=systemd`` refuses it; otherwise only a host not booted with
    systemd takes it. Used only to tell that such a host CAN run pods; which backend a
    pod actually ran under is the CLI's own answer (``pod status --json``'s
    ``backend``) or the gateway's (``ctx.pods.cli_required()``).
    """
    if (platform or sys.platform) != "linux":
        return False
    choice = (os.environ if environ is None else environ).get(POD_BACKEND_ENV, "")
    choice = choice.strip().lower()
    if choice == "detached":
        return True
    if choice == "systemd":
        return False
    return not marker.is_dir()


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
# Pod env overrides: ``kiro_crew.pod.env_overrides``
# ---------------------------------------------------------------------------

#: The KAS engine root a pod's chats run from (``kiro_crew.constants.BUNDLED_KAS_DIR_ENV``),
#: the test seam for agent turns: a root written by ``kiro_crew.testing.fake_kas_engine``
#: runs the packaged fake ACP backend.
KAS_ENGINE_DIR_KEY = "KIROCREW_BUNDLED_KAS_DIR"

#: Keys ``pod up --env`` refuses, with what to use instead. Every chat runs Kiro Crew's
#: own engine, so a launcher named by a retired key would never start.
RETIRED_ENV_KEYS: dict[str, str] = {
    "KIROCREW_KIRO_BIN": (
        "chats no longer run kiro-cli, so this launcher is never started; write a fake "
        "engine root with `python -m kiro_crew.testing.fake_kas_engine DIR` and pass "
        f"--env {KAS_ENGINE_DIR_KEY}=<the printed path>"
    ),
}

#: Data files for test doubles: the fake ACP backend's reply script
#: (``kiro_crew.testing.fake_acp_backend.SCRIPT_ENV``) and the fake usage answer
#: (``kiro_crew.usage_limit_dev_fakes.ENV_FAKE_USAGE_FILE``).
FAKE_FILE_KEYS: tuple[str, ...] = ("KIROCREW_FAKE_ACP_SCRIPT", "KIROCREW_DEV_FAKE_USAGE_FILE")

#: Every key ``pod up --env`` accepts. Each names a path to a test double, never a secret.
ENV_OVERRIDE_KEYS: tuple[str, ...] = (KAS_ENGINE_DIR_KEY, *FAKE_FILE_KEYS)

#: Bound on one value, so an unbounded string never reaches argv or the env file.
ENV_OVERRIDE_MAX_LEN = 1024


class EnvOverrideError(ValueError):
    """A ``KEY=VALUE`` override named an unknown key or carried an unusable value."""


def _checked_override(key: str, value: str) -> str:
    """The value to record for *key*, or :class:`EnvOverrideError`.

    An empty value means "no override". A non-empty engine root must be an absolute
    path to a directory; whether the pod's gateway would run it is checked by
    ``kirocrew pod up`` itself, with the pod's checkout and home. A non-empty
    :data:`FAKE_FILE_KEYS` value must be an absolute path to a file.
    """
    if len(value) > ENV_OVERRIDE_MAX_LEN:
        raise EnvOverrideError(
            f"--env {key}: value is longer than {ENV_OVERRIDE_MAX_LEN} characters"
        )
    if "\x00" in value or value.splitlines() not in ([], [value]):
        raise EnvOverrideError(f"--env {key}: value must be a single line")
    if not value:
        return value
    if key == KAS_ENGINE_DIR_KEY:
        path = os.path.expanduser(value)
        if not os.path.isabs(path) or not os.path.isdir(path):
            raise EnvOverrideError(f"--env {key}: {value!r} is not an absolute path to a directory")
        return path
    if key in FAKE_FILE_KEYS:
        path = os.path.expanduser(value)
        if not os.path.isabs(path) or not os.path.isfile(path):
            raise EnvOverrideError(f"--env {key}: {value!r} is not an absolute path to a file")
        return path
    return value


def parse_env_overrides(entries: Iterable[str]) -> dict[str, str]:
    """``KEY=VALUE`` strings as a checked mapping, as ``pod up --env`` reads them.

    Raises :class:`EnvOverrideError` for a missing ``=``, a retired key (with what to
    use instead), a key outside :data:`ENV_OVERRIDE_KEYS`, a key given twice, or a value
    the checks refuse. An empty value is dropped: it asks for no override.
    """
    out: dict[str, str] = {}
    seen: set[str] = set()
    for entry in entries:
        if not isinstance(entry, str):
            raise EnvOverrideError("--env entries must be KEY=VALUE strings")
        key, sep, value = entry.partition("=")
        key = key.strip()
        if not sep or not key:
            raise EnvOverrideError(f"--env {entry!r}: expected KEY=VALUE")
        if key in RETIRED_ENV_KEYS:
            raise EnvOverrideError(f"--env {key}: {RETIRED_ENV_KEYS[key]}")
        if key not in ENV_OVERRIDE_KEYS:
            allowed = ", ".join(ENV_OVERRIDE_KEYS)
            raise EnvOverrideError(f"--env {key}: not an allowed key (allowed: {allowed})")
        if key in seen:
            raise EnvOverrideError(f"--env {key}: given more than once")
        seen.add(key)
        checked = _checked_override(key, value)
        if checked:
            out[key] = checked
    return out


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


def _default_data_home() -> Path:
    """Kiro Crew's default data home, ``~/.kiro/crew``, whatever ``KIROCREW_HOME`` says."""
    return Path.home() / ".kiro" / "crew"


def _data_home() -> Path:
    """Kiro Crew's data home: a safe ``KIROCREW_HOME``, else ``~/.kiro/crew``."""
    override = os.environ.get("KIROCREW_HOME")
    if override:
        resolved = Path(override).expanduser().resolve()
        if not _is_unsafe_home(resolved):
            return resolved
    return _default_data_home()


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
