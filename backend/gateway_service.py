"""Platform probes for the service that runs the gateway Dev Fleet shows.

Kiro Crew's own routes make a checkout live and restart the gateway. The page still
reports what the OS service manager knows about the running gateway:

1. **active**: is the gateway managed by a service manager? When it is not (a
   packaged ``.app`` spawned the backend, say) the page names the reason instead of
   hiding the controls.
2. **start identity**: an opaque token that changes the instant a replacement main
   process starts, so the page can wait past its own winding-down process instead of
   treating the first 200 as "recovered".

===================  ==========================================  ==================================================
concern              systemd                                     launchd
===================  ==========================================  ==================================================
manageable           ``systemctl --user cat <unit>`` rc == 0      ``launchctl print gui/<uid>/<label>`` rc == 0
start identity       ``ExecMainStartTimestampMonotonic``          the job's PID (launchd exposes no monotonic stamp)
===================  ==========================================  ==================================================

A launchd agent must run through the ``live-gateway`` launcher script for Kiro Crew's
cutover to repoint it. An older, directly pointed agent reports
``agent_not_indirected``; an indirected agent with the legacy restart contract reports
``agent_restart_contract_outdated``; a loaded agent whose launcher is gone reports
``live_program_missing``.

Hosts where NEITHER manager applies (:data:`FOREGROUND_ELIGIBLE`) are probed by
:class:`ForegroundBackend`, which reads the run-markers and never signals or spawns
anything.
"""

from __future__ import annotations

import asyncio
import os
from pathlib import Path
from typing import Awaitable, Callable, Protocol, TypeVar

from .thread_pool import blocking_executor

# service.* is import-safe on every platform (it only touches launchctl/systemctl
# when called) and never imports apps.*, so there is no cycle to dodge here.
from kiro_crew.service.common import launchd_live_program
from kiro_crew.service.macos import (
    PLIST_PATH,
    loaded_restart_contract_current,
    restart_contract_current,
)


async def _off_loop(fn: Callable[..., "T"], *args: object) -> "T":
    """Run a filesystem-touching callable on the app's thread pool (``thread_pool``).

    These backends run on the GATEWAY's event loop, which serves the whole dashboard:
    a unit stat, a plist read or a marker scan must not happen inline on it.
    """
    return await asyncio.get_running_loop().run_in_executor(blocking_executor(), fn, *args)

# (rc, stdout, stderr) — live_service.py's sandboxed subprocess chokepoint. Injected
# rather than imported so every spawn stays audited through the one seam the
# tests already patch, and so this module has no import cycle with live_service.py.
RunCmd = Callable[..., Awaitable[tuple[int, str, str]]]
T = TypeVar("T")
#: ``shutil.which``-shaped tool lookup, injected for the same reason as the
#: platform string (see :func:`backend`).
Which = Callable[[str], "str | None"]


# --- eligibility codes -------------------------------------------------------
# These strings cross the HTTP boundary into the dashboard, which maps them to
# actionable copy. They are deliberately BACKEND-SPECIFIC rather than unified:
# the systemd pair is the pre-existing wire contract the frontend and its tests
# already assert, and renaming it would be a gratuitous breaking change for the
# platform that already worked.
#
#   ok                     the gateway is a running unit/agent we can drive
#   no_systemd  (systemd)  not Linux, or systemctl absent
#   no_user_unit(systemd)  systemctl present, but the gateway is not a loaded
#                          --user unit (a `service install` SYSTEM unit, or
#                          nothing installed)
#   no_launchd  (launchd)  not macOS, or launchctl absent
#   no_agent    (launchd)  launchctl present, but no such agent is loaded —
#                          e.g. the packaged .app spawned the backend
#   agent_not_indirected   the agent is loaded but its ProgramArguments does not
#               (launchd)  go through the live-gateway launcher, so a cutover
#                          could not repoint it. Remedy: `kirocrew service install`
#   agent_restart_contract_outdated
#               (launchd)  the plist lacks KeepAlive=true or the expected
#                          ExitTimeOut value for detached graceful restart
STATUS_OK = "ok"
#: The foreground gateway is the desktop app's: the CLI refuses to restart it,
#: and the app restarts it itself.
STATUS_DESKTOP_SUPERVISED = "desktop_app_supervised"


class GatewayServiceBackend(Protocol):
    """What Dev Fleet needs from the service manager owning the gateway."""

    #: Short manager name for operator-facing messages ("systemd" / "launchd").
    kind: str

    async def status(self) -> str:
        """One of the ``STATUS_*`` codes."""

    async def active(self) -> bool:
        """True when the gateway is a running unit/agent of this manager."""

    async def start_id(self) -> str | None:
        """Identity that changes when the replacement main process starts.

        ``None`` means "identity unavailable"; callers MUST degrade to the
        legacy reload-on-first-response behaviour rather than waiting forever.
        """


# --- systemd -----------------------------------------------------------------

class SystemdBackend:
    """``systemctl --user`` backend, with the wire codes the dashboard maps
    (``no_systemd`` / ``no_user_unit``)."""

    kind = "systemd"

    def __init__(self, run_cmd: RunCmd, unit: Callable[[], str], *,
                 platform: str, which: Which,
                 settle_unit: Callable[[], Awaitable[object]] | None = None) -> None:
        self._run = run_cmd
        # The backend awaits it each time a probe resolves the unit. The caller
        # uses it to ask the manager which unit runs when a stat cannot decide,
        # and the synchronous ``unit`` then names it too.
        self._settle_unit = settle_unit
        # A callable, not a string: the unit depends on whether THIS backend
        # runs inside a pod, and that must be resolved per call rather than
        # frozen at construction (a cached pod verdict could bounce the
        # operator's live gateway from a pod plane).
        self._unit = unit
        self._platform = platform
        self._which = which

    async def _available(self) -> bool:
        # ``which`` walks every PATH entry with stat/access: off the loop, like every
        # other filesystem step here, so a stalled PATH mount cannot stall the gateway.
        if self._platform != "linux":
            return False
        return bool(await _off_loop(self._which, "systemctl"))

    async def _unit_name(self) -> str:
        # The live unit's name comes from a stat of the user unit directory (and a
        # pod check reads the config home), so it resolves off the loop too.
        if self._settle_unit is not None:
            await self._settle_unit()
        return await _off_loop(self._unit)

    async def status(self) -> str:
        if not await self._available():
            return "no_systemd"
        # Gate on the unit being known to the --user manager: a `service
        # install` SYSTEM unit is not controllable with a --user drop-in.
        rc, _out, _err = await self._run(
            ["systemctl", "--user", "cat", await self._unit_name()], timeout=5
        )
        return "ok" if rc == 0 else "no_user_unit"

    async def active(self) -> bool:
        if not await self._available():
            return False
        rc, _out, _err = await self._run(
            ["systemctl", "--user", "is-active", await self._unit_name()], timeout=5
        )
        return rc == 0

    async def start_id(self) -> str | None:
        """``ExecMainStartTimestampMonotonic`` — monotonic and tied to the
        ExecStart main-PID spawn, so it changes the instant the NEW process
        starts (a unit can enter ``active`` before its replacement main PID
        exists) and can never repeat or go backwards if NTP steps the clock."""
        if not await self._available():
            return None
        rc, out, _err = await self._run(
            ["systemctl", "--user", "show", await self._unit_name(),
             "--property=ExecMainStartTimestampMonotonic", "--value"],
            timeout=5,
        )
        if rc != 0:
            return None
        val = out.strip()
        # "0" == no recorded main-start stamp; "" == property absent. Both are
        # indistinguishable from "unknown" for a handshake, and comparing
        # against a stamp that can never change would hang the UI.
        return None if not val or val == "0" else val


# --- launchd -----------------------------------------------------------------

class LaunchdBackend:
    """``launchctl`` backend for the per-user gateway LaunchAgent; ``print`` reads its state."""

    kind = "launchd"

    def __init__(self, run_cmd: RunCmd, label: Callable[[], str], *,
                 platform: str, which: Which) -> None:
        self._run = run_cmd
        self._label = label
        self._platform = platform
        self._which = which

    # -- addressing --
    @staticmethod
    def domain() -> str:
        """``gui/<uid>`` — what the modern launchctl verbs address.

        ``os.getuid`` is absent on Windows; this module must stay importable
        there (the test suite imports it on every platform), so mirror the
        ``getattr`` guard the pod runtime uses for the same reason.
        """
        uid = getattr(os, "getuid", lambda: -1)()
        return f"gui/{uid}"

    def target(self) -> str:
        return f"{self.domain()}/{self._label()}"

    @staticmethod
    def live_program() -> Path:
        """The stable path the agent's ``ProgramArguments`` executes.

        Kiro Crew's cutover rewrites THIS file, so the plist never changes.
        Shared with the service installer through ``service.common`` so the two
        can never disagree about where it lives.
        """
        return Path(launchd_live_program())

    @staticmethod
    def plist_path() -> Path:
        return PLIST_PATH

    async def _available(self) -> bool:
        if self._platform != "darwin":
            return False
        return bool(await _off_loop(self._which, "launchctl"))

    # -- state --
    async def _print(self) -> tuple[int, str]:
        rc, out, _err = await self._run(
            ["launchctl", "print", self.target()], timeout=10
        )
        return rc, out

    async def status(self) -> str:
        if not await self._available():
            return "no_launchd"
        rc, _out = await self._print()
        if rc != 0:
            return "no_agent"
        # Installed, but a cutover can only repoint an agent whose
        # ProgramArguments goes through the launcher. An agent installed by an
        # older build points straight at a bin path, so say so instead.

        def _probe() -> str | None:
            try:
                if str(self.live_program()) not in self.plist_path().read_text():
                    return "agent_not_indirected"
            except OSError:
                return "agent_not_indirected"
            # The plist is right but the launcher itself is gone (a "reset the app"
            # gesture that deleted Application Support). The agent would fail to
            # spawn at next login with nothing on screen to explain it, so name the
            # repair rather than reporting a healthy service.
            if not self.live_program().exists():
                return "live_program_missing"
            if not restart_contract_current(self.plist_path()):
                return "agent_restart_contract_outdated"
            return None

        probed = await _off_loop(_probe)
        if probed is not None:
            return probed
        if not loaded_restart_contract_current(_out):
            return "agent_restart_contract_outdated"
        return "ok"

    async def active(self) -> bool:
        if not await self._available():
            return False
        rc, out = await self._print()
        if rc != 0:
            return False
        # A loaded-but-not-running agent has no pid line. Treat only a live pid
        # as active, mirroring `systemctl is-active`.
        return self._parse_pid(out) is not None

    @staticmethod
    def _parse_pid(printed: str) -> str | None:
        for line in printed.splitlines():
            stripped = line.strip()
            if stripped.startswith("pid = "):
                val = stripped.split("=", 1)[1].strip()
                return val if val.isdigit() else None
        return None

    async def start_id(self) -> str | None:
        """The job's PID.

        launchd exposes no monotonic start stamp, so the PID stands in: it
        changes on every respawn, which is exactly the "the new process is up"
        edge the restart handshake waits for. PIDs can in principle be recycled,
        but a recycled PID would have to land on the same job in the same
        restart window to confuse the handshake. ``None`` when the agent is
        loaded but not running — callers degrade rather than wait forever.
        """
        if not await self._available():
            return None
        rc, out = await self._print()
        return None if rc != 0 else self._parse_pid(out)


# --- foreground (last resort) --------------------------------------------------

#: Eligibility codes under which the foreground backend may be attempted: the
#: primary manager reported "nothing here to drive" at all. Deliberately
#: EXCLUDES the codes where a manager exists but is mis-set-up
#: (``user_unit_inactive``, ``agent_not_indirected``,
#: ``agent_restart_contract_outdated``, ``live_program_missing``): those hosts
#: have a named remedy, and a foreground kill-and-respawn behind the manager's
#: back would leave the manager's view of its own job wrong.
FOREGROUND_ELIGIBLE = frozenset(
    {"no_systemd", "no_user_unit", "no_launchd", "no_agent"}
)

#: ``(port) -> pid | None`` — the pid sidecar the gateway writes beside its
#: run-marker (see :mod:`kiro_crew.instances.run_marker`).
ReadPid = Callable[[int], "int | None"]
#: ``(port) -> launcher path | None`` — the run-marker's recorded launcher.
ReadLauncher = Callable[[int], "str | None"]
#: ``() -> [port, ...]`` — ports named by run-markers on disk.
MarkerPorts = Callable[[], "list[int]"]
#: ``(pid) -> bool`` — liveness probe (``platform_compat.pid_exists``).
PidExists = Callable[[int], bool]


#: ``() -> reason | None`` — is THIS process confined in a way a spawned
#: replacement gateway would inherit? See :func:`default_confinement`.
Confinement = Callable[[], "str | None"]

#: ``(port) -> bool`` — does the desktop app supervise the gateway on *port*?
#: See :func:`default_desktop_supervised`.
DesktopSupervised = Callable[[int], bool]


def default_desktop_supervised(port: int) -> bool:
    """Whether the desktop app supervises the gateway on *port*.

    The CLI's restart refuses that gateway, and the app restarts it itself
    (:func:`kiro_crew.cli_server_stop.desktop_app_supervisor`).
    """
    from kiro_crew.cli_server_stop import desktop_app_supervisor

    return desktop_app_supervisor(port, explicit_port=True) is not None


def default_confinement() -> "str | None":
    """Why a restart started from this backend would inherit confinement, or ``None``.

    The app backend runs inside the gateway-applied OS sandbox and the
    ``kirocrew-agents.slice`` cgroup scope on a sandbox-capable host, and a child
    inherits both. Detection is deny-by-default and defers to the one confinement
    probe, ``sandbox.agent_confinement_evidence()``; this returns the reason the page
    shows.
    """
    from kiro_crew.sandbox import agent_confinement_evidence

    evidence = agent_confinement_evidence()
    if evidence is not None:
        return f"the Dev Fleet backend is confined: {evidence}"
    return None


class ForegroundBackend:
    """The probe for a gateway that no service manager owns.

    On a host where neither systemd nor launchd applies (see
    :data:`FOREGROUND_ELIGIBLE`) the gateway is a foreground or detached process.
    Selection is strictly systemd > launchd > foreground: callers construct this
    only after the platform backend reported one of the
    :data:`FOREGROUND_ELIGIBLE` codes.

    **Identity.** There is no ``ExecMainStartTimestampMonotonic`` here, so
    ``start_id`` is the pid the gateway records in its ``run/gateway-<port>.pid``
    sidecar (written before readiness is published, rewritten by the
    replacement), the same identity ``kirocrew restart`` waits on.

    **Locating the gateway.** A gateway is a singleton per data home
    (``gateway.lock``), and it prunes other ports' markers at startup, so the
    run-markers normally name exactly one port. This backend requires exactly
    ONE marker whose recorded pid is alive; zero or several make it report
    unavailable.

    This class reads files only: it never signals or spawns a process.
    ``status()`` answers ``ok`` only for an unconfined backend (see
    :func:`default_confinement`), a usable recorded launcher and a gateway the
    desktop app does not supervise.
    """

    kind = "foreground"

    def __init__(self, *, marker_ports: MarkerPorts, read_pid: ReadPid,
                 read_launcher: ReadLauncher, pid_exists: PidExists,
                 confinement: Confinement = default_confinement,
                 desktop_supervised: DesktopSupervised = default_desktop_supervised,
                 ) -> None:
        self._marker_ports = marker_ports
        self._read_pid = read_pid
        self._read_launcher = read_launcher
        self._pid_exists = pid_exists
        self._confinement = confinement
        self._desktop_supervised = desktop_supervised

    # -- discovery --
    def _locate(self) -> "tuple[int, int] | None":
        """``(port, pid)`` of the single live foreground gateway, or ``None``.

        A marker is not proof of liveness (a crash leaves it behind), so only
        markers whose recorded pid still exists count. Ambiguity — more than one
        live (port, pid) — returns ``None`` rather than guessing which gateway
        to bounce.
        """
        live: list[tuple[int, int]] = []
        for port in self._marker_ports():
            pid = self._read_pid(port)
            if pid is not None and self._pid_exists(pid):
                live.append((port, pid))
        return live[0] if len(live) == 1 else None

    @staticmethod
    def _usable_launcher(path: "str | None") -> "str | None":
        """*path* when it is an absolute, executable ``kirocrew`` file."""
        if not path:
            return None
        p = Path(path)
        # Basename check mirrors cli_server._own_console_script: a restart must
        # exec the entry point it claims to be, never whatever an odd marker or
        # PATH entry happens to name. .stem so a Windows ``kirocrew.exe`` would
        # also pass, though callers currently construct this backend POSIX-only.
        if p.stem != "kirocrew" or not p.is_absolute():
            return None
        try:
            if p.is_file() and os.access(p, os.X_OK):
                return str(p)
        except OSError:
            return None
        return None

    def _resolve_binary(self, port: int) -> "str | None":
        """The ``kirocrew`` launcher to run the restart with, or ``None``.

        ONLY the run-marker's recorded launcher — written by the running
        gateway about ITSELF into the keystone-fenced ``run/`` dir (0600 inside
        0700, on the sensitive-path floor), so the restart respawns the same
        install/edition being replaced and the path is one no agent file tool
        can have planted. A ``shutil.which("kirocrew")`` fallback is
        deliberately ABSENT: ``PATH`` for this backend includes user-writable
        directories (``~/.local/bin``), so an agent-planted impostor could be
        trusted. A host whose marker records no launcher (a source-tree
        ``python -m kiro_crew`` launch) keeps the manual advisory, never a
        guessed or PATH-trusted binary.
        """
        return self._usable_launcher(self._read_launcher(port))

    # -- protocol subset (status / identity) --
    async def status(self) -> str:
        """``ok`` when a restart can actually be attempted on this host."""

        def _probe() -> str:
            if self._confinement() is not None:
                return "backend_confined"
            located = self._locate()
            if located is None:
                return "no_foreground_gateway"
            if self._resolve_binary(located[0]) is None:
                return "no_kirocrew_binary"
            if self._desktop_supervised(located[0]):
                # The CLI's restart refuses the desktop app's gateway.
                return STATUS_DESKTOP_SUPERVISED
            return STATUS_OK

        return await _off_loop(_probe)

    async def start_id(self) -> "str | None":
        """The recorded gateway pid, or ``None`` (callers degrade, never wait)."""
        located = await _off_loop(self._locate)
        return None if located is None else str(located[1])


# --- selection ---------------------------------------------------------------

def backend(run_cmd: RunCmd, *, unit: Callable[[], str],
            label: Callable[[], str], platform: str, which: Which,
            settle_unit: Callable[[], Awaitable[object]] | None = None,
            ) -> GatewayServiceBackend | None:
    """The backend for this host, or ``None`` when no manager can apply.

    ``platform`` and ``which`` are INJECTED rather than read from this module's
    own ``sys`` / ``shutil``. The caller resolves them through its own module
    globals, which keeps the existing test seams working: the dev_fleet tests
    drive platform detection by patching ``live.sys`` / ``live.shutil``, and
    a direct read here would silently escape those patches — the Linux paths
    would then be "passing" tests that do not exercise them.

    ``None`` is NOT "everything is fine, just hide the buttons" — callers must
    surface it as an explicit, reasoned unavailability (see
    ``_gateway_service_reason`` in ``live.py``), because a silently hidden
    Restart control is exactly how the macOS gap went unnoticed.
    """
    if platform == "linux":
        return SystemdBackend(run_cmd, unit, platform=platform, which=which,
                              settle_unit=settle_unit)
    if platform == "darwin":
        return LaunchdBackend(run_cmd, label, platform=platform, which=which)
    return None
