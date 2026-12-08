"""Ask the owner on the dashboard for the host-exec grant an older install never got.

#30816 moved the pod gate's authority from ``apps/dev-fleet/installed.json`` (agent
writable, renamable) to a marker only the gateway writes (``host_exec_grants``). An
install that turned Dev Fleet on BEFORE that change has ``enabled: true`` in the
record and no marker, so every agent pod tool is refused until the owner turns the
app off and on again.

This module gives that owner a direct path. When an agent's pod tool call finds no
grant while the record says Dev Fleet is on, the gateway raises ONE approval card
(``DashboardState.request_approval``, ``person_only``) in the calling chat. Only an
approval the owner gave writes the grant:

* the card is person-only, so a Trust or YOLO sweep leaves it open, and an app
  token never resolves a state-level approval (``_resolve_app_approval``);
* the answer must be the owner's own: the shared-decision record for the card
  must name a responder ``is_owner_principal`` accepts. An answer no person gave
  (a channel button, an expiry, any path with no verified responder) or a
  teammate's answer writes nothing;
* the record is read again after the answer, under the record lock ``disable_app``
  holds too, so a disable in between wins.

The record is only the reason to ask, never the authority: a forged record raises
the card at most, and nothing is written unless the owner says yes. The owner's
"no" is remembered until the gateway restarts, so a looping agent cannot raise the
card again; an unanswered card can be asked again on a later call. At most one card
is open at a time.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from typing import Any

from aiohttp import web

from kiro_crew.apps.host_exec_grants import grant_host_exec, host_exec_granted
from kiro_crew.sel import sel

logger = logging.getLogger(__name__)

APP_NAME = "dev-fleet"

#: How long a pod tool call waits for the owner's answer before it is refused with
#: "asked, call again". Below the shortest declared ``timeoutSeconds`` of a pod tool
#: (30s, ``pod_provision_status``), so the agent always hears the answer.
ANSWER_WAIT_SECS = 20.0

CARD_TOOL = "Dev Fleet: allow agents to start pods"
CARD_TEXT = (
    "Dev Fleet was turned on before a security update. "
    "Allow agents to start pods on this machine?"
)
CARD_PURPOSE = (
    "Allow records the Dev Fleet grant, the same one turning the app on in the "
    "App Store records. Reject keeps pods refused."
)

#: The refusal while the card is still open.
ASKED_TEXT = (
    "The owner was asked on the dashboard to allow Dev Fleet pods on this machine. "
    "Call this tool again after they allow it."
)

_pending: asyncio.Task[bool] | None = None
_declined = False


def reset() -> None:
    """Forget the open card and a remembered "no" (a test starts clean)."""
    global _pending, _declined
    if _pending is not None and not _pending.done():
        _pending.cancel()
    _pending = None
    _declined = False


def _slot_of(request: web.Request) -> str:
    """The dashboard tab of the calling session, or ``""``. Where the card shows, nothing more."""
    from kiro_crew.dashboard.chat_utils_slots import dashboard_slot_key

    key = request.headers.get("X-Session-Key", "").strip()
    return dashboard_slot_key(key) if key else ""


def _owner_answered_yes(state: Any, approval_id: str) -> bool:
    """Whether the owner, as a verified person, approved *approval_id*."""
    from kiro_crew.shared_crew.collab import DecisionState
    from kiro_crew.shared_crew.decisions import decisions_for, state_approval_decision_id
    from kiro_crew.shared_crew.owner import is_owner_principal

    decision = decisions_for(state).get(state_approval_decision_id(approval_id))
    return (
        decision is not None
        and decision.state is DecisionState.RESOLVED
        and decision.outcome == "approved"
        and decision.responder is not None
        and is_owner_principal(decision.responder)
    )


def _owner_said_no(state: Any, approval_id: str) -> bool:
    """Whether the owner, as a verified person, rejected *approval_id*."""
    from kiro_crew.shared_crew.collab import DecisionState
    from kiro_crew.shared_crew.decisions import decisions_for, state_approval_decision_id
    from kiro_crew.shared_crew.owner import is_owner_principal

    decision = decisions_for(state).get(state_approval_decision_id(approval_id))
    return (
        decision is not None
        and decision.state is DecisionState.RESOLVED
        and decision.outcome != "approved"
        and decision.responder is not None
        and is_owner_principal(decision.responder)
    )


def _grant_if_still_enabled() -> str:
    """Write the grant unless the record now says off, under the record's own lock.

    ``disable_app`` holds the same lock (``app_record_lock``) while it writes the
    record and revokes the grant, so a disable cannot land between the check and
    the write and leave a disabled app holding a grant.
    """
    from kiro_crew.apps.manager import is_app_enabled
    from kiro_crew.apps.manager_records import app_record_lock

    with app_record_lock(APP_NAME):
        if not is_app_enabled(APP_NAME):
            return "disabled"
        return "granted" if grant_host_exec(APP_NAME) else "failed"


def _audit(outcome: str, error: str = "") -> None:
    sel().log_api_access(
        caller="agent:dev-fleet",
        operation="dev_fleet.agent.grant_card",
        outcome=outcome,
        source="builtin-app",
        resources=APP_NAME,
        error=error,
    )


async def _ask(state: Any, slot: str) -> bool:
    """:func:`_ask_once`, with a failure read as no grant (it runs on after the call returns)."""
    try:
        return await _ask_once(state, slot)
    except Exception:  # noqa: BLE001 -- nothing is written on a failure
        logger.warning("dev-fleet: grant card failed", exc_info=True)
        return False


async def _ask_once(state: Any, slot: str) -> bool:
    """Raise the card, wait for it, and write the grant on the owner's yes."""
    global _declined
    approval_id = f"dev-fleet-grant-{uuid.uuid4().hex}"
    approved = await state.request_approval(
        approval_id,
        "dev-fleet",
        CARD_TOOL,
        tool_input=CARD_TEXT,
        tool_purpose=CARD_PURPOSE,
        slot=slot,
        person_only=True,
    )
    if not approved:
        if _owner_said_no(state, approval_id):
            _declined = True
        _audit("denied", "owner did not allow the grant")
        return False
    if not _owner_answered_yes(state, approval_id):
        _audit("denied", "the approval was not the owner's own answer")
        return False
    # Turned off while the card was open: the disable wins.
    outcome = await asyncio.to_thread(_grant_if_still_enabled)
    if outcome == "disabled":
        _audit("denied", "dev-fleet was disabled before the answer")
        return False
    if outcome != "granted":
        _audit("error", "could not write the grant")
        return False
    _audit("allowed")
    return True


async def ask_owner_for_grant(request: web.Request) -> str:
    """Try to get the missing grant from the owner for one agent pod tool call.

    ``"granted"`` when the grant is there now; ``"asked"`` while a card waits for
    the owner; ``""`` when nobody is asked (the grant was never due, the owner
    already said no, or there is no dashboard to ask), so today's refusal stands.
    """
    global _pending
    from kiro_crew.apps.manager import is_app_enabled

    if await asyncio.to_thread(host_exec_granted, APP_NAME):
        return "granted"
    if _declined or not await asyncio.to_thread(is_app_enabled, APP_NAME):
        return ""
    state = request.app.get("state") if hasattr(request, "app") else None
    if state is None or not callable(getattr(state, "request_approval", None)):
        return ""
    if _pending is None or _pending.done():
        _pending = asyncio.ensure_future(_ask(state, _slot_of(request)))
    task = _pending
    try:
        granted = await asyncio.wait_for(asyncio.shield(task), ANSWER_WAIT_SECS)
    except asyncio.TimeoutError:
        return "asked"
    return "granted" if granted else ""
