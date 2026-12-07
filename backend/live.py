"""What Dev Fleet knows about the live gateway: its pointer, its service, its leases.

Dev Fleet does not repoint or restart the gateway itself. Make live, its staged
cancel and Switch back are Kiro Crew's ``POST /api/gateway/live-target/cutover``, and
Restart is Kiro Crew's ``POST /api/restart``, both called by the page with the owner's
own session. This module answers what the page shows around them, and holds the
removal leases that keep a cutover off a worktree being removed.

Two processes share this module, and the split between them is the security
boundary this module exists to respect:

* The **gateway process** owns the live-target pointer (``service/live_target.py``).
* The **sandboxed backend** (``server.py``) never touches the pointer file: the OS
  mask over ``live_target.json`` applies to it and to every child it spawns — a
  worktree's ``npm ci`` lifecycle scripts run in the backend's namespace, so any
  file the backend could write, a checkout under build could write too. The
  backend READS pointer state through the gateway instead, via the provider
  installed by :func:`install_pointer_provider`.

Every pointer-derived read the BACKEND makes (``_live_worktree_path``,
``_staged_target_resolved``, ``_staged_cancel_available``) therefore goes through
the provider when one is installed, and answers locally otherwise. ``_staged_target``
itself stays the gateway's synchronous file read.
"""

from __future__ import annotations

import asyncio
import contextlib
import importlib as _importlib
import re
import secrets
import shutil
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, AsyncIterator, Awaitable, Callable, Iterator

from kiro_crew import _facade_mirror
from . import gateway_service, repository, runtime
from .live_leases import (
    _LEASE_CONFIRMS,
    _LEASE_LOSS_EVENTS,
    _POD_STARTS,
    _REMOVAL_LEASE_MAX_OUTSTANDING,
    _REMOVAL_LEASE_RENEW_SECS,
    _REMOVAL_LEASE_TTL_SECS,
    _REMOVAL_LEASES,
    LeaseOutcome,
    _lease_names,
    _RemovalLease,
    _sweep_removal_leases,
    _worktree_key,
    release_removal_lease,
    removal_in_progress,
    renew_removal_lease,
)
from .live_plan import (
    _make_live_status_error,
    _manual_restart_command,
)
from .live_service import (
    _foreground_backend,
    _foreground_eligible,
    _gateway_backend,
    _gateway_service_active,
    _gateway_start_id,
    _in_pod,
    _launchd_live_worktree,
    _live_gateway_unit,
    _live_user_unit_status,
    _running_checkout,
    _service_checkout,
    _settle_live_gateway_unit,
    _staged_cancel_available_local,
    _staged_target,
)
from kiro_crew.executors import subprocess_executor
from kiro_crew.loop_lock import LoopBoundLock
from kiro_crew.service import live_target


@dataclass(frozen=True)
class PointerState:
    """What the live-target pointer says, resolved against the running gateway.

    ``live`` is the checkout the gateway is RUNNING from (or ``None``), ``staged`` the
    pointer target when a cutover is written but not yet in effect,
    ``staged_cancel_available`` whether the pointer-only cancel of that stage would be
    accepted on this host, and ``previous`` the pointer's validated one-level undo
    target (``live_target.read_previous_target``) or ``None``. One value object rather
    than four calls so a backend fetching it over the broker pays one round trip and
    cannot see a torn view.

    ``live_verified`` is False when ``live`` came from the pointer alone: the gateway
    runs from a packaged / site-packages install, so ``_running_checkout()`` cannot
    confirm the pointer's checkout is the code being executed. The fleet view shows
    that row as "live?" rather than "live".
    """

    live: str | None
    staged: str | None
    staged_cancel_available: bool
    previous: str | None = None
    live_verified: bool = True


class PointerUnavailable(RuntimeError):
    """The pointer state could not be established (the broker did not answer).

    Raised — never swallowed into ``None`` — because ``None`` means "nothing is live /
    nothing is staged", and a prune that read that from a broker outage would delete
    the very worktree a cutover is staged on. Callers decide how to degrade: the
    fleet view reports the outage, destructive paths refuse.
    """


PointerProvider = Callable[[bool], Awaitable[PointerState]]

#: ``None`` in the gateway (answer locally); the backend installs its broker client.
_POINTER_PROVIDER: PointerProvider | None = None


def install_pointer_provider(provider: PointerProvider | None) -> None:
    """Route every pointer-derived read through *provider* (``None`` restores local).

    Called once by ``server.main()`` — the one place that knows it is the sandboxed
    backend — with a client for the gateway's ``GET /api/apps/dev-fleet/live-target``.
    """
    global _POINTER_PROVIDER
    _POINTER_PROVIDER = provider


def running_in_backend() -> bool:
    """True in the sandboxed Dev Fleet backend, False in the gateway.

    ``server.main()`` installs a pointer provider unconditionally, so its presence is
    this process's identity. Callers use it to keep host-namespace work (a pod token
    mint) out of the sandbox.
    """
    return _POINTER_PROVIDER is not None


async def pointer_state(*, fresh: bool = False) -> PointerState:
    """The pointer state this process is entitled to: local in the gateway, brokered
    in the backend. ``fresh`` bypasses display caches on both sides.

    The gateway-local ``_staged_target`` reads and validates the pointer file and
    resolves paths — synchronous filesystem work — so it runs on the executor; the
    gateway's other requests must not wait behind a slow data home.
    """
    if _POINTER_PROVIDER is not None:
        return await _POINTER_PROVIDER(fresh)
    loop = asyncio.get_running_loop()
    live_path = await _live_worktree_path(fresh=fresh)
    # Set in the same synchronous step as ``_LIVE_WORKTREE`` and read before the next
    # await, so it describes the path just returned.
    live_verified = _LIVE_VERIFIED

    def _pointer_fields() -> tuple[str | None, str | None]:
        # Staged target and undo history come from the same pointer read: one hop,
        # one document, so the two fields cannot describe different pointers.
        previous = live_target.read_previous_target()
        return _staged_target(), (str(previous) if previous is not None else None)

    staged, previous = await loop.run_in_executor(subprocess_executor(), _pointer_fields)
    # The cancel-availability probe reaches the service manager (a subprocess). The
    # fleet endpoint that consumes this is polled, so it is only paid while a stage
    # exists — with none, the control it gates cannot render and the answer is False.
    cancel = await _staged_cancel_available() if staged is not None else False
    return PointerState(
        live=live_path,
        staged=staged,
        staged_cancel_available=cancel,
        previous=previous,
        live_verified=live_verified,
    )


def acquire_removal_lease(path: str, *, check_cutover: bool = True) -> str | None:
    """Gateway-local: lease *path* for a removal; returns the capability, or ``None``.

    Refused while ``_MAKE_LIVE_LOCK`` is held. ``check_cutover=False`` is for a caller
    that HOLDS ``_MAKE_LIVE_LOCK`` itself (an in-process removal), so re-checking it
    would refuse the very holder.

    Also refused while a pod start on *path* is running in this process
    (:func:`pod_start_reservation`): the pod would run from the checkout the removal
    deletes. The removal refuses itself and is retried later, as for a cutover.
    """
    if check_cutover and _MAKE_LIVE_LOCK.locked():
        return None
    if _POD_STARTS.get(_worktree_key(path)):
        return None
    now = _sweep_removal_leases()
    if len(_REMOVAL_LEASES) >= _REMOVAL_LEASE_MAX_OUTSTANDING:
        # Refused, not errored: the holder retries later exactly as for a cutover.
        return None
    token = secrets.token_urlsafe(24)
    _REMOVAL_LEASES[token] = _RemovalLease(
        path=path, token=token, expires_at=now + _REMOVAL_LEASE_TTL_SECS
    )
    return token


#: The backend's end of the lease — three awaitables installed by ``server.main``
#: alongside the pointer provider: ``acquire(path) -> token | None``,
#: ``renew(token) -> bool``, ``release(token) -> None``. ``None`` in the gateway, where
#: the ``live_leases`` registry is called directly.
RemovalLeaseClient = tuple[
    Callable[[str], Awaitable[str | None]],
    Callable[[str], Awaitable[bool]],
    Callable[[str], Awaitable[None]],
]
_REMOVAL_LEASE_CLIENT: RemovalLeaseClient | None = None


def install_removal_lease_client(client: RemovalLeaseClient | None) -> None:
    global _REMOVAL_LEASE_CLIENT
    _REMOVAL_LEASE_CLIENT = client


async def _local_acquire(path: str) -> str | None:
    # Same process as the cutover: the caller holds ``_MAKE_LIVE_LOCK`` (see
    # ``worktree_ops``), which is itself the exclusion — the lease is recorded so
    # ``removal_in_progress`` answers, not to re-arbitrate against that lock.
    return acquire_removal_lease(path, check_cutover=False)


async def _local_renew(token: str) -> bool:
    return renew_removal_lease(token)


async def _local_release(token: str) -> None:
    release_removal_lease(token)


@contextlib.contextmanager
def pod_start_reservation(path: str) -> Iterator[bool]:
    """Hold the checkout at *path* against removal leases while a pod start runs.

    Yields whether the start may go ahead. In the gateway (no lease client installed)
    it yields ``False`` while a removal lease names *path*, live or lapsed inside its
    grace barrier; otherwise it records the start in ``_POD_STARTS`` until the block
    exits, and :func:`acquire_removal_lease` refuses a removal of that worktree in the
    meantime. The check and the record are adjacent with no await between them, on the
    loop that also serves the lease routes.

    In the backend (a lease client is installed) the pod start and every removal already
    take ``worktree_ops._wt_lock``, so this yields ``True`` and records nothing.
    """
    if _REMOVAL_LEASE_CLIENT is not None:
        yield True
        return
    if _lease_names(path):
        yield False
        return
    key = _worktree_key(path)
    _POD_STARTS[key] = _POD_STARTS.get(key, 0) + 1
    try:
        yield True
    finally:
        remaining = _POD_STARTS.get(key, 0) - 1
        if remaining > 0:
            _POD_STARTS[key] = remaining
        else:
            _POD_STARTS.pop(key, None)


@contextlib.asynccontextmanager
async def removal_lease(path: str) -> AsyncIterator[LeaseOutcome]:
    """Hold a renewed removal lease on *path* for the block; yields the outcome.

    In the backend the lease is taken, heartbeated and released through the gateway
    broker; a broker outage at acquisition yields a refusal with cause
    ``"unavailable"`` and a declined acquisition one with cause ``"busy"`` (the removal
    then refuses — it cannot prove no cutover is in flight). In the gateway it is the
    local registry. Callers that cannot wrap a long block in ``try`` test the outcome
    and return their own refusal.

    While the block runs, a heartbeat task renews the lease every
    :data:`_REMOVAL_LEASE_RENEW_SECS`, so it cannot lapse during a long removal
    (pod shutdown, ``_GIT_MUTATION_LOCK`` queueing, the git mutation itself). If a
    renewal is REFUSED — the gateway restarted and forgot the lease, or the token was
    released — the heartbeat records the loss and stops; the block is not cancelled
    from outside, because the git mutation inside it runs uninterruptibly by design and
    an exception delivered mid-``git worktree remove`` would be the corruption this lock
    exists to prevent. Callers that must not START a mutation after a loss check
    :func:`removal_lease_lost` at their mutation boundary.
    """
    acquire, renew, release = (
        _REMOVAL_LEASE_CLIENT
        if _REMOVAL_LEASE_CLIENT is not None
        else (_local_acquire, _local_renew, _local_release)
    )
    try:
        token = await acquire(path)
    except PointerUnavailable:
        yield LeaseOutcome(False, "unavailable")
        return
    if token is None:
        yield LeaseOutcome(False, "busy")
        return
    lost = asyncio.Event()
    last_ok = time.monotonic()

    async def _heartbeat() -> None:
        nonlocal last_ok
        while True:
            await asyncio.sleep(_REMOVAL_LEASE_RENEW_SECS)
            try:
                ok = await renew(token)
            except PointerUnavailable:
                # Transient while the lease still has TTL left. But a gateway that has
                # been unreachable for a whole TTL has let the lease lapse (the grace
                # barrier still holds there) — the holder must treat that as lost too,
                # or an outage would leave it believing in a lease the gateway has dropped.
                if time.monotonic() - last_ok >= _REMOVAL_LEASE_TTL_SECS:
                    lost.set()
                    return
                continue
            if not ok:
                lost.set()
                return
            last_ok = time.monotonic()

    async def _confirm() -> bool:
        """An explicit renewal NOW: the proof a mutation boundary needs."""
        if lost.is_set():
            return False
        try:
            ok = await renew(token)
        except PointerUnavailable:
            ok = False
        if not ok:
            lost.set()
        return ok

    beat = asyncio.create_task(_heartbeat())
    _LEASE_LOSS_EVENTS[path] = lost
    _LEASE_CONFIRMS[path] = _confirm
    try:
        yield LeaseOutcome(True)
    finally:
        _LEASE_LOSS_EVENTS.pop(path, None)
        _LEASE_CONFIRMS.pop(path, None)
        beat.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await beat
        try:
            await release(token)
        except PointerUnavailable:
            # The lease expires on its own; the gateway is the one that vanished.
            pass


# Which checkout powers the live gateway (the upstream reference showed this
# per-row as is_live; users need to see what occupies the main instance).
_LIVE_WORKTREE: str | None = None
# False only when ``_LIVE_WORKTREE`` is the pointer's target taken on trust because
# the running checkout could not be resolved (see ``_live_worktree_path``).
_LIVE_VERIFIED: bool = True
_LIVE_CHECK_AT: float = 0.0
_LIVE_TTL = 30.0


async def _staged_target_resolved() -> str | None:
    """:func:`_staged_target`, answered by whichever side owns the pointer."""
    if _POINTER_PROVIDER is not None:
        return (await _POINTER_PROVIDER(False)).staged
    return _staged_target()


async def _live_worktree_path(*, fresh: bool = False) -> str | None:
    """Resolve the checkout the live gateway is RUNNING from (or None).

    ``fresh=True`` bypasses the 30s display cache -- destructive callers
    (worktree removal) must never authorize against a stale answer: the
    gateway can switch checkouts within the TTL window.

    Provider-aware: the backend gets this through the gateway broker; the body
    below is the gateway's own resolution.
    """
    if _POINTER_PROVIDER is not None:
        return (await _POINTER_PROVIDER(fresh)).live
    global _LIVE_WORKTREE, _LIVE_CHECK_AT, _LIVE_VERIFIED
    now = time.monotonic()
    if not fresh and _LIVE_CHECK_AT and (now - _LIVE_CHECK_AT) < _LIVE_TTL:
        return _LIVE_WORKTREE
    _LIVE_CHECK_AT = now

    # The live-target pointer outranks every service-definition probe below —
    # but ONLY once the gateway is actually running it. A cutover always writes
    # the pointer, and on a host whose service cannot be driven it writes ONLY
    # the pointer, so the unit's WorkingDirectory still names the checkout the
    # gateway was installed from: reading the definition first would report that
    # stale checkout as live and leave `already_live` and `is_live` wrong.
    #
    # Honouring the pointer unconditionally is the opposite error, and the worse
    # one: between staging and the manual restart the pointer names a checkout
    # the gateway is NOT executing, so the fleet would mark it live while the old
    # image serves real data — the exact wrong conclusion this feature exists to
    # prevent. ``_running_checkout()`` is authoritative for what is executing, so
    # the pointer is only "live" when the two agree; otherwise it is staged
    # (see ``_staged_target``) and resolution falls through to the definition.
    #
    # A packaged install has no running checkout to compare with. The pointer is
    # still the best answer for which row is live (removal guards keep protecting
    # it), but it is unverified: ``_LIVE_VERIFIED`` goes False so the fleet view
    # says "live?" instead of asserting it.
    def _resolve_from_pointer() -> tuple[str | None, bool]:
        # Pointer read, ``_running_checkout`` (resolves this process's path) and the
        # comparison all touch the filesystem: one executor hop for the lot.
        pointed = live_target.read_target()
        if pointed is None:
            return None, True
        running = _running_checkout()
        if running is None:
            return str(pointed), False
        if repository._same_path(str(pointed), str(running)):
            return str(pointed), True
        return str(running), True

    resolved, verified = await asyncio.get_running_loop().run_in_executor(
        subprocess_executor(), _resolve_from_pointer
    )
    if resolved is not None:
        _LIVE_WORKTREE, _LIVE_VERIFIED = resolved, verified
        return _LIVE_WORKTREE
    found = await _service_live_worktree()
    if found is None:
        # A gateway started by hand has no pointer and no service definition, but
        # the code it executes still names its checkout.
        running = await asyncio.get_running_loop().run_in_executor(
            subprocess_executor(), _running_checkout
        )
        found = None if running is None else str(running)
    _LIVE_WORKTREE, _LIVE_VERIFIED = found, True
    return _LIVE_WORKTREE


async def _service_live_worktree() -> str | None:
    """The checkout the launchd agent or the systemd user unit names, or None."""

    def _service_manager() -> str | None:
        # ``shutil.which`` stats every PATH entry, so a stalled PATH mount would
        # stall the gateway's loop: the probe runs off it like every other FS step.
        if sys.platform == "darwin" and shutil.which("launchctl"):
            return "launchd"
        if sys.platform == "linux" and shutil.which("systemctl"):
            return "systemd"
        return None

    manager = await asyncio.get_running_loop().run_in_executor(
        subprocess_executor(), _service_manager
    )
    if manager == "launchd":
        # launchd has no WorkingDirectory to query: the live target IS whatever
        # the agent's ProgramArguments symlink currently points at. Reading the
        # link is authoritative, needs no service query, and reflects a make-live
        # swap immediately.
        return await asyncio.get_running_loop().run_in_executor(
            subprocess_executor(), _launchd_live_worktree
        )
    if manager != "systemd":
        return None
    # The live unit, not ``_gateway_unit_name()`` (in a pod, the pod's own unit). A
    # stat of the user unit directory picks it off the loop, and a probe of the
    # manager decides when both unit files exist.
    off = asyncio.get_running_loop().run_in_executor
    unit = await _settle_live_gateway_unit()
    # Prefer WorkingDirectory: make-live always writes it alongside ExecStart,
    # and the baseline unit sets it too. ``--value`` prints the bare path with
    # no ``WorkingDirectory=`` prefix and, crucially, NO truncation at spaces —
    # so a checkout path containing a space resolves correctly. The old
    # ExecStart parse below is only the fallback for a unit that does not answer
    # with a checkout here.
    path = None
    rc, out, _err = await runtime._run_cmd(
        [
            "systemctl",
            "--user",
            "show",
            unit,
            "--property=WorkingDirectory",
            "--value",
        ],
        timeout=5,
    )
    if rc == 0 and out.strip():
        path = out.strip()
    # Only a checkout answers (``_service_checkout``): the installer's unit sets
    # WorkingDirectory to the home directory.
    found = await off(subprocess_executor(), _service_checkout, path)
    if found is not None:
        return found
    # Fallback: parse ExecStart's ``path=`` (an older unit that predates the
    # WorkingDirectory= directive, or one whose WorkingDirectory is not a checkout).
    path = None
    rc, out, _err = await runtime._run_cmd(
        ["systemctl", "--user", "show", unit, "-p", "ExecStart"],
        timeout=5,
    )
    if rc == 0 and out:
        # systemctl prints ``ExecStart={ path=<exe> ; argv[]=... }``, with `` ; ``
        # between fields, so the path runs to the first `` ; `` and can hold a space.
        m = re.search(r"path=(.+?) ; ", out)
        if m:
            exe = Path(m.group(1))
            # <checkout>/.venv/bin/kirocrew -> <checkout>
            if ".venv" in exe.parts:
                path = str(exe.parents[2])
    return await off(subprocess_executor(), _service_checkout, path)


# --- gateway service detection ---

# Serialises this process's worktree removals: ``worktree_ops_removal`` holds it from
# the protection re-check through ``git worktree remove``, and a local lease is
# refused while it is held (:func:`acquire_removal_lease`).
_MAKE_LIVE_LOCK = LoopBoundLock()


async def _gateway_service_reason() -> str | None:
    """Human-readable reason the gateway service cannot be driven, or ``None``.

    Reuses the make-live eligibility codes so one probe explains both controls.
    The live-checkout hint is appended for the case that motivated this field:
    on a packaged desktop app the gateway runs from inside the bundle, so even a
    successful restart would not pick up a Pull+Build of the main checkout — and
    the previous UI said nothing at all.
    """
    if await _gateway_service_active():
        return None
    status = await _live_user_unit_status()
    # The message names the live unit, which a stat picks: render it off the loop.
    reason = await gateway_service._off_loop(_make_live_status_error, status)
    if status in {"no_agent", "no_user_unit"}:
        # The pointer read goes through the broker in the backend. An outage there
        # is "unknown", not "no worktree": the hint below is advisory, and raising
        # out of a payload field would collapse the whole fleet view to an error
        # when the rows themselves are fine.
        try:
            unknown_worktree = await _live_worktree_path() is None
        except PointerUnavailable:
            unknown_worktree = False
        if unknown_worktree:
            reason += (
                ". The running gateway does not belong to any known worktree, so "
                "restarting it would not apply a Pull+Build of the main checkout"
            )
    return reason


async def _staged_cancel_available() -> bool:
    """Whether the pointer-only cancel of a staged cutover would be accepted on this host.

    The cancel is Kiro Crew's cutover route; this mirrors its precondition. The
    pointer-only cancel is limited to hosts whose service manager cannot be driven:
    on a drivable host the stage also carries a service DEFINITION, so the route
    refuses the shortcut with ``staged_cutover_pending``. The fleet payload reports this so the dashboard
    only offers a cancel control the backend will accept — note it is NOT the
    same signal as ``_gateway_service_active()``, which also goes true for the
    foreground last resort (where ``can_restart`` stays false and the cancel
    DOES work).

    Provider-aware: the backend takes the gateway's answer, because the
    service-manager probe is a fact about the GATEWAY's plane.
    """
    if _POINTER_PROVIDER is not None:
        return (await _POINTER_PROVIDER(False)).staged_cancel_available
    return await _staged_cancel_available_local()


__all__ = (
    "PointerProvider",
    "LeaseOutcome",
    "PointerState",
    "PointerUnavailable",
    "RemovalLeaseClient",
    "_GATEWAY_SERVICE_ACTIVE",
    "_GATEWAY_SERVICE_CHECK_AT",
    "_GATEWAY_SERVICE_TTL",
    "_LIVE_CHECK_AT",
    "_LIVE_GATEWAY_LABEL",
    "_LIVE_GATEWAY_UNITS",
    "_LIVE_TTL",
    "_LIVE_WORKTREE",
    "_MAKE_LIVE_LOCK",
    "_foreground_backend",
    "_foreground_eligible",
    "_gateway_backend",
    "_gateway_label",
    "_gateway_service_active",
    "_gateway_service_reason",
    "_gateway_start_id",
    "_gateway_unit_name",
    "_in_pod",
    "_launchd_live_worktree",
    "_live_gateway_unit",
    "_live_user_unit_status",
    "_live_worktree_path",
    "_make_live_status_error",
    "_manual_restart_command",
    "_own_checkout_path",
    "_running_checkout",
    "_settle_live_gateway_unit",
    "_staged_cancel_available",
    "_staged_cancel_available_local",
    "_staged_target",
    "_staged_target_resolved",
    "acquire_removal_lease",
    "confirm_removal_lease",
    "install_removal_lease_client",
    "pod_start_reservation",
    "release_removal_lease",
    "removal_lease_lost",
    "renew_removal_lease",
    "removal_in_progress",
    "removal_lease",
    "install_pointer_provider",
    "pointer_state",
)


# This module is the facade of Dev Fleet's live-target code, and every name is
# reached through it as ``live.<name>`` (``server.py`` re-exports ``__all__``): a read is
# served by the owner that binds the name, and a write -- ``monkeypatch.setattr``,
# ``mock.patch`` -- reaches every owner holding it (:mod:`kiro_crew._facade_mirror`). Owners
# never import this module. The shared state stays here: the pointer provider, the
# live-worktree cache, the removal lock, lease acquisition and the backend's lease client.
# New work goes to the owner of its responsibility:
#   ``live_leases`` -- the removal-lease and pod-start registries
#   ``live_service`` -- the checkout probes discovery uses (own package, launchd program,
#     running checkout, staged target, the local staged-cancel check) and the live gateway
#     as a service: unit, backend, probes
#   ``live_plan`` -- the operator-facing text for a service that cannot be driven and the
#     manual restart command

#: Owner modules, lowest layer first: the first holder of a name answers its reads.
_OWNERS = (
    f"{__package__}.live_leases",
    f"{__package__}.live_service",
    f"{__package__}.live_plan",
)
for _owner in _OWNERS:
    _importlib.import_module(_owner)
#: Name the facade serves but does not bind -> the owner that answers a read of it.
_EXPORTS: dict[str, str] = {}
_EXPORTS.update(_facade_mirror.install(sys.modules[__name__], _OWNERS, excluded=()).served)
sys.modules[__name__].__class__ = _facade_mirror.MirroredModule

if TYPE_CHECKING:  # every owner-defined name in _EXPORTS, for type checkers and IDEs
    from .live_leases import (  # noqa: F401
        _REMOVAL_LEASE_GRACE_SECS,
        _renewable_removal_lease,
        confirm_removal_lease,
        removal_lease_lost,
    )
    from .live_service import (  # noqa: F401
        _CGROUP_WALK,
        _GATEWAY_SERVICE_ACTIVE,
        _GATEWAY_SERVICE_CHECK_AT,
        _GATEWAY_SERVICE_INFLIGHT,
        _GATEWAY_SERVICE_TTL,
        _GATEWAY_START_ID_CACHE,
        _GATEWAY_START_ID_INFLIGHT,
        _GATEWAY_START_ID_TTL,
        _LIVE_GATEWAY_LABEL,
        _LIVE_GATEWAY_UNIT_RUNNING,
        _LIVE_GATEWAY_UNITS,
        _PROC_READ_LIMIT,
        _UNIT_RUNNING_STATES,
        _cached_gateway_start_id,
        _gateway_label,
        _gateway_service_probe,
        _gateway_start_id_read,
        _gateway_unit_name,
        _joinable,
        _own_checkout_path,
        _own_gateway_unit,
        _parent_pid,
        _present_gateway_units,
        _read_cgroup,
        _settle_gateway_unit,
        _user_unit_dir,
        _user_unit_in_cgroup,
    )

if TYPE_CHECKING:  # names it serves from outside the owner family, from their homes
    from kiro_crew import (  # noqa: F401
        platform_compat,
    )
    from kiro_crew.instances import (  # noqa: F401
        run_marker,
    )
