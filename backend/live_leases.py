"""The holder's side of a removal lease: what the backend's removal checks while it runs.

The leases themselves live in the gateway's memory, in Kiro Crew's registry, and the
backend holds one on Kiro Crew's lease route (``/api/gateway/live-target/removal-lease``,
App Kit seam level 34) through :mod:`pointer_broker`. An agent's pod start in the
gateway is held against them through the App Kit context
(``ctx.checkout_start_reservation``, level 57, :func:`live.pod_start_reservation`). So
this app keeps no registry of its own: this module holds only the process-local state
of the leases this process holds (``live.removal_lease`` fills it) and the lease
timings that holder state is paced by, copied from Kiro Crew's
``gateway_cutover.leases`` (``tests/test_vendored_host_values.py`` holds them equal to
the pinned Kiro Crew's).
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Awaitable, Callable

#: How long the gateway keeps a lease without a renewal. The holder renews at a third of
#: it, and treats a whole TTL without a successful renewal as a loss.
_REMOVAL_LEASE_TTL_SECS = 30.0
_REMOVAL_LEASE_RENEW_SECS = _REMOVAL_LEASE_TTL_SECS / 3
#: How long the gateway keeps a lapsed lease blocking cutovers and restarts: past the
#: TTL by the ``git worktree remove`` timeout plus margin, so a mutation already under
#: way when the holder stopped renewing is never overlapped.
_REMOVAL_LEASE_GRACE_SECS = 90.0

#: worktree path -> "lost" event for the lease this process currently holds on it.
_LEASE_LOSS_EVENTS: dict[str, asyncio.Event] = {}
#: worktree path -> "confirm" (explicit renewal) for the lease this process holds on it.
_LEASE_CONFIRMS: dict[str, Callable[[], Awaitable[bool]]] = {}


def removal_lease_lost(path: str) -> bool:
    """Whether a lease this process holds on *path* has been lost (renewal refused, or
    no renewal succeeded for a whole TTL).

    Checked by the removal at its mutation boundaries: a lost lease means a cutover or
    restart is not excluded any more, so the mutation must not start.
    """
    event = _LEASE_LOSS_EVENTS.get(path)
    return event is not None and event.is_set()


async def confirm_removal_lease(path: str) -> bool:
    """Prove, by renewing it NOW, that this process's lease on *path* still holds.

    A removal passes this as its spawn's ``pre_spawn`` gate, immediately before ``git
    worktree remove`` is spawned, so a successful renewal here means the gateway
    excludes cutovers from this worktree for at least a TTL. ``False`` when no lease is
    held, it was lost, or the gateway cannot be reached to renew it.
    """
    confirm = _LEASE_CONFIRMS.get(path)
    if confirm is None:
        return False
    return await confirm()


@dataclass(frozen=True)
class LeaseOutcome:
    """What ``live.removal_lease`` yields: granted, or refused with its cause.

    ``refusal`` is ``"busy"`` when the gateway answered and declined (a cutover is in
    flight or has committed, a restart of the gateway is claimed or pending, a start
    from that checkout is running, or the gateway holds as many leases as it allows)
    and ``"unavailable"`` when the gateway could not be reached, or this process has
    no lease client. The two have opposite remedies (wait, versus check the gateway),
    so callers word them separately. Truthy iff granted.
    """

    granted: bool
    refusal: str | None = None

    def __bool__(self) -> bool:
        return self.granted
