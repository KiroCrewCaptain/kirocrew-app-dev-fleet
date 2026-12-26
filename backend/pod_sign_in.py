"""The ``pod_sign_in`` agent tool's side of Kiro Crew's ``/api/pods/sign-in`` routes.

How the pods ``kirocrew pod up`` starts sign in to Kiro is Kiro Crew's own setting
(``pods.sign_in``): ``host`` (as before), ``api_key`` (with the Kiro API key the owner
saved for pods) or, on a Kiro Crew that has it, ``host_login`` (each pod borrows this
computer's Kiro Crew sign-in, the one ``kirocrew kas login`` stores; the owner turns it on
first). Kiro Crew serves it at ``GET`` and ``POST /api/pods/sign-in``, and its ``GET``
says, per mode, whether a pod booted in it would be signed in (``usable``).

The KEY is typed only on the Dev Fleet page, which sends it straight to that core route
on the owner's own dashboard session (``ui/src/devFleetHosts.ts``). It never passes
through this app's backend, its gateway hooks, an agent tool or a log. This module
reads the mode and sets it, and nothing else: its requests carry no ``key``, and core
refuses one from an app token anyway (``key_needs_owner``).

The call is made with this app's own token (``ctx.app_token()``) to the gateway's own
loopback origin (``ctx.gateway_origin()``), so the token middleware holds it to the
``permissions.api`` entries the owner approved (``=/api/pods/sign-in``). The token is
sent as the ``token`` query parameter, as the backend's pointer client sends its own,
and never logged or answered.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any

import aiohttp

from . import _host

#: Kiro Crew's own route.
ROUTE = "/api/pods/sign-in"

#: The modes ``GET /api/pods/sign-in`` may answer (``host_login`` only on a Kiro Crew that has it).
MODES = ("host", "api_key", "host_login")
#: The two a person or an agent chooses. The old ``host`` lends only through a Feature
#: Preview, so it is shown as "not set up", never offered.
CHOICES = ("host_login", "api_key")

_TIMEOUT_SECS = 10.0

#: What the agent is told when a key is needed: only the owner can save one.
OWNER_SAVES_THE_KEY = (
    "No Kiro API key is saved for pods, and only the owner can save one: pod_sign_in key=enter "
    "asks them to type it into a field no chat sees, or they type it on the Dev Fleet page "
    "under Pod sign-in. The key never passes through a chat."
)
NEEDS_NEWER = "Choosing the pod sign-in needs a newer Kiro Crew."
_NOT_GRANTED = (
    "Dev Fleet's pod sign-in access waits for the owner's approval: the owner approves it "
    "once on Dev Fleet's page in the Apps list, then try again."
)
_UNREACHABLE = "Dev Fleet could not reach this gateway's pod sign-in route. Try again."

#: What to do when this computer has no Kiro Crew sign-in to lend.
SIGN_IN_FIRST = (
    "this computer is not signed in to Kiro: the owner signs in under Settings, Kiro account, "
    "or with `kirocrew kas login`, then checks again."
)

#: Each refusal ``code`` core answers, as the sentence the agent reads.
_TEXTS = {
    "no_key": OWNER_SAVES_THE_KEY,
    "key_needs_owner": OWNER_SAVES_THE_KEY,
    "app_not_granted": _NOT_GRANTED,
    "owner_only": _NOT_GRANTED,
    "invalid_mode": "mode must be 'host_login' or 'api_key'.",
    "host_login_needs_owner": (
        "Only the owner turns on lending this computer's sign-in to pods: ask them to open Dev "
        "Fleet, choose Pod sign-in and pick it there once. After that this tool can choose it."
    ),
    "host_not_signed_in": "This computer has no Kiro Crew sign-in to lend: " + SIGN_IN_FIRST,
}


class SignInError(Exception):
    """A refused or failed sign-in call: ``code`` and the sentence the agent reads."""

    def __init__(self, code: str, text: str) -> None:
        super().__init__(text)
        self.code = code
        self.text = text


async def _call(method: str, body: dict[str, Any] | None = None) -> tuple[int, Any]:
    """``(status, parsed body)`` of one call to :data:`ROUTE` with this app's token."""
    origin = _host.gateway_origin()
    token = await _host.app_token()
    if not origin or not token:
        raise SignInError("sign_in_unavailable", NEEDS_NEWER)
    timeout = aiohttp.ClientTimeout(total=_TIMEOUT_SECS)
    try:
        async with aiohttp.ClientSession(timeout=timeout) as session:
            # The token rides in the query string because Kiro Crew's token middleware
            # reads an app token only from ``?token=`` or the session cookie
            # (``Authorization: Bearer`` only on Crew API paths). Move it to a header
            # once core accepts one there.
            async with session.request(
                method, origin + ROUTE, params={"token": token}, json=body
            ) as resp:
                raw = await resp.text()
                status = resp.status
    except (aiohttp.ClientError, asyncio.TimeoutError, OSError):
        # Nothing of the exception is shown: its text can name the request URL.
        raise SignInError("sign_in_unreachable", _UNREACHABLE) from None
    try:
        parsed: Any = json.loads(raw) if raw else {}
    except ValueError:
        parsed = None
    return status, parsed


#: What the host mode needs, on a Kiro Crew whose route does not say whether it reaches a pod.
HOST_MODE_NEEDS = (
    "A pod borrows this computer's Kiro Crew sign-in only when this computer is signed in to "
    "Kiro (Settings, Kiro account, or `kirocrew kas login`) and, on this Kiro Crew, its pod "
    "sign-in preview is on. Dev Fleet cannot check either from here."
)
HOST_LOGIN_NEEDS_NEWER = "Using this computer's Kiro Crew sign-in for pods needs a newer Kiro Crew."

#: Why a mode would leave a pod signed out, by code: each sentence names the next step.
REASONS = {
    "no_key": OWNER_SAVES_THE_KEY,
    "locked": "it is locked by this build of Kiro Crew, which never lends its sign-in to pods.",
    "host_not_signed_in": SIGN_IN_FIRST,
    "no_lend_grant": (
        "Dev Fleet's grant to lend this computer's sign-in to pods waits for the owner's approval: "
        "the owner approves it on Dev Fleet's page in the Apps list."
    ),
    "not_allowed": (
        "only the owner turns it on the first time: pod_sign_in mode=host_login asks them in "
        "the chat, or they choose it on the Dev Fleet page, Pod sign-in."
    ),
    "preview_only": (
        "the old host mode signs a pod in only while Kiro Crew's pod sign-in Feature Preview is "
        "on; choose host_login or api_key instead."
    ),
    "needs_newer": HOST_LOGIN_NEEDS_NEWER,
    "unknown": "Kiro Crew did not say why.",
}

#: What ``pod status`` / ``pod ls`` ``sign_in_problem`` means: the pod booted signed out.
SIGN_IN_PROBLEMS = {
    "locked": "It started signed out: this build of Kiro Crew does not lend its sign-in to pods.",
    "not_allowed": (
        "It started signed out: the owner has not chosen this computer's Kiro Crew sign-in for "
        "pods (Dev Fleet, Pod sign-in)."
    ),
    "no_lend_grant": (
        "It started signed out: Dev Fleet's grant to lend this computer's sign-in waits for the "
        "owner's approval on the Apps page."
    ),
    "no_host_gateway": (
        "It started signed out: it could not reach this computer's Kiro Crew to borrow its sign-in. "
        "Restart the pod once Kiro Crew runs."
    ),
    "host_not_signed_in": (
        "It started signed out: this computer is not signed in to Kiro. Once the owner signs in "
        "(Settings, Kiro account, or `kirocrew kas login`), the pod picks it up without a restart."
    ),
}


def problem_text(code: object) -> str:
    """A pod's ``sign_in_problem`` as one sentence, or ``""`` for none or an unknown code."""
    return SIGN_IN_PROBLEMS.get(code, "") if isinstance(code, str) else ""


def facts_known(parsed: Any) -> bool:
    """Whether this Kiro Crew's ``GET /api/pods/sign-in`` says per mode whether it works."""
    return isinstance(parsed, dict) and isinstance(parsed.get("usable"), dict)


def _why_not(doc: dict[str, Any], mode: str) -> str:
    """The code of the one thing that keeps *mode* from signing a pod in."""
    if mode == "api_key":
        return "no_key"
    if mode == "host":
        return "preview_only"
    if doc.get("host_login_locked") is True:
        return "locked"
    if doc.get("host_signed_in") is False:
        return "host_not_signed_in"
    if doc.get("lend_grant") is False:
        return "no_lend_grant"
    if doc.get("host_login_allowed") is not True:
        return "not_allowed"
    return "unknown"


def mode_status(parsed: Any, mode: str) -> dict[str, Any]:
    """Whether *mode* will sign a pod in: ``{"usable": True|False|None, "code", "reason"}``.

    THE one place that reads it. A Kiro Crew whose ``GET /api/pods/sign-in`` answers
    ``usable`` (one bool per mode) and the facts behind it (``host_signed_in``,
    ``lend_preview``, ``lend_grant``, ``host_login_allowed``, ``host_login_locked``) is read
    as it says, with the one thing to do when a mode would not work. An older one answers
    ``{mode, has_key}``: the key mode works exactly when a key is saved, the host mode is
    unknown (``None``) with :data:`HOST_MODE_NEEDS`, and ``host_login`` does not exist.
    """
    doc = parsed if isinstance(parsed, dict) else {}
    usable = doc.get("usable")
    if isinstance(usable, dict) and isinstance(usable.get(mode), bool):
        ok = bool(usable[mode])
        code = "" if ok else _why_not(doc, mode)
        return {"usable": ok, "code": code, "reason": REASONS.get(code, "")}
    if mode == "api_key":
        has_key = doc.get("has_key") is True
        return {"usable": has_key, "code": "" if has_key else "no_key", "reason": "" if has_key else OWNER_SAVES_THE_KEY}
    if mode == "host_login":
        return {"usable": False, "code": "needs_newer", "reason": HOST_LOGIN_NEEDS_NEWER}
    return {"usable": None, "code": "", "reason": HOST_MODE_NEEDS}


def _state(parsed: Any) -> dict[str, Any]:
    if not isinstance(parsed, dict) or parsed.get("mode") not in MODES:
        raise SignInError("sign_in_unreadable", "The pod sign-in answer was not readable.")
    return {
        "mode": parsed["mode"],
        "has_key": parsed.get("has_key") is True,
        "facts": facts_known(parsed),
        "lend_preview": parsed.get("lend_preview") is True,
        "status": {m: mode_status(parsed, m) for m in MODES},
    }


def _refusal(status: int, parsed: Any) -> SignInError:
    if status in (404, 405):
        return SignInError("sign_in_unavailable", NEEDS_NEWER)
    code = parsed.get("code") if isinstance(parsed, dict) else None
    code = code if isinstance(code, str) and code else f"http_{status}"
    if code in _TEXTS:
        return SignInError(code, _TEXTS[code])
    message = parsed.get("error") if isinstance(parsed, dict) else None
    sentence = _host.scrub(message)[:300] if isinstance(message, str) and message else f"HTTP {status}"
    return SignInError(code, sentence)


async def read() -> dict[str, Any]:
    """``{"mode", "has_key"}``: the saved mode, and whether a key is saved for pods."""
    status, parsed = await _call("GET")
    if status != 200:
        raise _refusal(status, parsed)
    return _state(parsed)


async def set_mode(mode: object) -> dict[str, Any]:
    """Save *mode* (``host_login`` or ``api_key``) and answer the new state. Never sends a key.

    Before saving, the state is read: ``host_login`` on a Kiro Crew without it, or one that
    is locked or whose lend grant is missing, is refused here with the next step, because a
    pod would start signed out. Every other refusal is core's, relayed with its next step
    (``host_login_needs_owner``, ``host_not_signed_in``, ``no_key``, ``key_needs_owner``).
    """
    if mode not in CHOICES:
        raise SignInError("invalid_mode", _TEXTS["invalid_mode"])
    if mode == "host_login":
        own = (await read())["status"]["host_login"]
        if own["code"] in ("needs_newer", "locked", "no_lend_grant"):
            raise SignInError(own["code"], own["reason"])
    status, parsed = await _call("POST", {"mode": mode})
    if status != 200:
        raise _refusal(status, parsed)
    return _state(parsed)
