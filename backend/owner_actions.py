"""The owner actions a chat asks for: every name Dev Fleet reads of Kiro Crew's owner action seam.

Some of Dev Fleet's actions need the owner's yes: they run code on a machine the owner's
ssh reaches, delete or forget something that may still cost money, lend a sign-in, take
a secret, move every later action to another tree, or restart the gateway every chat
runs on. On the page the owner's own click is that yes. From a chat, a tool answers with
Kiro Crew's envelope (``ctx.owner_actions.ask(kind, args)``,
``{"owner_action": {"kind", "args", "wait"}}``) and does nothing itself. The
``kirocrew-core`` server that forwarded the call asks core with the calling chat's own
identity, and the model reads core's outcome in the envelope's place. Dev Fleet never
reads that outcome.

* :data:`CORE` names each of core's kinds this app asks for: core performs it.
* :data:`OWN` declares each kind Dev Fleet performs itself (``ownerActions.own`` in
  ``app.json``, :func:`manifest_block`): a fixed verb, object, risk class, route, the
  arguments a tool passes and the facts the card shows. Core writes every line the owner
  reads from those; this app sends facts only, from its route's ``check`` phase
  (``owner_kinds``), and does the action at its ``perform`` phase.
* :func:`answer` is a tool's answer: the envelope, or on a Kiro Crew without the seam one
  line naming where on the page the owner does it.

No argument carries a secret: a key is typed by the owner into core's own field, and the
answer of that kind is ``{"saved": bool}`` alone, read by the model, never by this app.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from typing import Any

from . import _host
from .app_name import APP_NAME

#: The context attribute, the method that builds the envelope, and the envelope's key.
SEAM = "owner_actions"
ASK = "ask"
ENVELOPE_KEY = "owner_action"

#: Core's outcome states, as the model reads them in the envelope's place.
DONE = "done"
ASKED = "asked"
DECLINED = "declined"
OWNER_NO_ANSWER = "owner_no_answer"
OWNER_ABSENT = "owner_absent"
REFUSED = "refused"
STATES = (DONE, ASKED, DECLINED, OWNER_NO_ANSWER, OWNER_ABSENT, REFUSED)
#: The refusals that mean this chat has no way to ask the owner.
NO_APPROVAL_SURFACE = "no_approval_surface"
NEEDS_DASHBOARD = "needs_dashboard"

#: Argument names that would carry a secret: never sent (core refuses them too).
SECRET_NAMES = frozenset(
    {"key", "api_key", "apikey", "token", "access_token", "password", "secret", "credential"}
)

#: How the model reads core's answer. One line, after the tool's own.
READING = (
    "The owner_action line is Kiro Crew's answer: done means it was done (result is its answer); "
    "declined, the owner said no; owner_no_answer, no answer yet, and a later yes still acts "
    "(request_id names it; do not ask again); owner_absent, nobody can be asked here (message says "
    "what can); refused, not done (code, error; no_approval_surface or needs_dashboard: this chat "
    "cannot ask, the owner does it on the Dev Fleet page)."
)


@dataclass(frozen=True)
class Core:
    """One of core's kinds this app asks for: what it does, whether core asks, and the page's place."""

    name: str
    what: str
    page: str
    asks: bool = True


CORE: dict[str, Core] = {
    k.name: k
    for k in (
        Core("host.attach", "attaching the machine", "Add host, Existing machine"),
        Core("host.check", "checking the host again", "the host's Details, Check again", asks=False),
        Core("host.sign_in_code", "showing the host's sign-in code", "the host in the rail, Sign in", asks=False),
        Core("host.detach", "detaching the host and deleting its host pods folder", "the host in the rail, Detach"),
        Core("host.forget", "forgetting the host", "the host in the rail, Forget"),
        Core("pod_sign_in.set_mode", "lending this computer's sign-in to pods", "Pod sign-in"),
        Core("pod_sign_in.set_key", "saving a Kiro API key for pods", "Pod sign-in, Key"),
        Core("pod_sign_in.remove_key", "removing the pods' Kiro API key", "Pod sign-in, Remove key"),
        Core("gateway.restart", "restarting Kiro Crew", "the main row, Restart"),
        Core("gateway.cutover", "making that worktree live", "the worktree's row, Make live"),
    )
}


@dataclass(frozen=True)
class Own:
    """One kind Dev Fleet performs itself, as ``ownerActions.own`` declares it.

    ``verb``, ``object``, ``risk``, ``route``, ``args`` and ``facts`` are the manifest's
    fields. ``what`` and ``page`` say it in the no-seam line; ``page_route`` is the route
    the page's own button uses (owner only), never the one core calls.
    """

    name: str
    verb: str
    object: str
    risk: str
    route: str
    args: tuple[str, ...]
    facts: tuple[str, ...]
    what: str
    page: str
    page_route: str

    def declaration(self) -> dict[str, Any]:
        return {
            "name": self.name, "verb": self.verb, "object": self.object, "risk": self.risk,
            "route": self.route, "args": list(self.args), "facts": list(self.facts),
        }


OWN: dict[str, Own] = {
    k.name: k
    for k in (
        Own("main.pull_build", "build", "main in the checkout Dev Fleet works on", "low",
            "/owner-actions/pull-build", ("checkout",), ("checkout", "restarts"),
            "pulling and building main", "the main row, Pull + Build", f"POST /apps/{APP_NAME}/api/sync"),
        Own("worktree.discard", "discard", "a worktree and its uncommitted work", "high",
            "/owner-actions/discard", ("worktree",), ("worktree", "files", "tracked", "commits"),
            "removing the worktree and its unsaved work", "the worktree's row, Remove",
            f"POST /apps/{APP_NAME}/api/worktree/remove"),
        Own("source.owner_only", "start", "a pod from code outside this checkout's repository", "high",
            "/owner-actions/source", ("source", "host", "stop_after"), ("source", "host", "head"),
            "starting that source", "New pod from a source", f"POST /api/apps/{APP_NAME}/source-pod"),
        Own("checkout.choose", "choose", "the checkout Dev Fleet works on", "low",
            "/owner-actions/checkout", ("path",), ("path", "current"),
            "choosing that checkout", "the main row, Change", f"POST /api/apps/{APP_NAME}/checkout"),
        Own("fetch_bases.allow", "allow", "fetching missing file versions for host pods", "low",
            "/owner-actions/fetch-bases", ("checkout",), ("checkout",),
            "fetching the missing bases", "the pod row, Fetch them", f"POST /api/apps/{APP_NAME}/fetch-bases"),
        Own("aws_profile.register", "register", "an AWS profile Dev Fleet may launch hosts with", "low",
            "/owner-actions/aws-profile", ("profile", "region"), ("profile", "region"),
            "registering that AWS profile", "Add host, New machine, Profile",
            f"POST /api/apps/{APP_NAME}/aws-profiles"),
    )
}

#: Every kind this app asks for, core's first: ``ownerActions.kinds``.
KINDS: tuple[str, ...] = (*CORE, *OWN)


def manifest_block() -> dict[str, Any]:
    """The ``ownerActions`` block ``app.json`` ships (a test pins the two equal)."""
    return {"kinds": list(KINDS), "own": [k.declaration() for k in OWN.values()]}


def _what_and_page(kind: str) -> tuple[str, str, bool]:
    if kind in CORE:
        c = CORE[kind]
        return c.what, c.page, c.asks
    o = OWN[kind]
    return o.what, o.page, True


def seam() -> Any | None:
    """``ctx.owner_actions`` when the bound Kiro Crew has it at its level, else ``None``."""
    found = _host.seam(SEAM, level=_host.OPTIONAL_SEAM_LEVELS[SEAM])
    return found if callable(getattr(found, ASK, None)) else None


def available() -> bool:
    return seam() is not None


def no_seam_text(kind: str) -> str:
    """The one line a tool answers on a Kiro Crew without the seam: where the owner does it."""
    what, page, asks = _what_and_page(kind)
    place = f"the Dev Fleet page ({page})"
    if asks:
        return (f"{what[:1].upper()}{what[1:]} needs the owner's yes; asking for it from a chat needs a "
                f"newer Kiro Crew, so the owner does it on {place}.")
    return f"{what[:1].upper()}{what[1:]} from a chat needs a newer Kiro Crew: the owner does it on {place}."


def envelope(kind: str, args: dict[str, Any]) -> dict[str, Any] | None:
    """Core's envelope for *kind* with *args*, or ``None`` without the seam.

    Raises ``ValueError`` for a secret-named argument or one an own kind does not declare,
    before the seam is touched; core's own ``ask`` checks again.
    """
    if kind not in CORE and kind not in OWN:
        raise ValueError(f"{kind!r} is not a kind this app declares")
    if any(str(k).lower() in SECRET_NAMES for k in args):
        raise ValueError("an owner action's arguments never carry a secret")
    if kind in OWN and set(args) - set(OWN[kind].args):
        raise ValueError(f"{kind} takes only {', '.join(OWN[kind].args)}")
    found = seam()
    if found is None:
        return None
    built = getattr(found, ASK)(kind, dict(args))
    if not isinstance(built, dict) or not isinstance(built.get(ENVELOPE_KEY), dict):
        return None
    return built


def answer(kind: str, args: dict[str, Any], lead: str) -> dict[str, Any]:
    """A tool's answer: *lead*, how to read core's answer, and the envelope; or the no-seam line."""
    try:
        built = envelope(kind, args)
    except ValueError as exc:
        return {"text": f"Error: {_what_and_page(kind)[0]} failed [invalid_argument]: {exc}"}
    if built is None:
        return {"text": no_seam_text(kind)}
    return {"text": _host.scrub(f"{lead} {READING}".strip()), **built}


async def call_of(request: Any) -> dict[str, Any] | None:
    """The ``owner_action`` body of core's own call to an own kind's route, else ``None``.

    ``None`` for anything core did not build: a page session, this app's token, an agent's
    tool call, another app, and every request on a Kiro Crew without the seam.
    """
    found = seam()
    reader = getattr(found, "call_of", None) if found is not None else None
    if not callable(reader):
        return None
    try:
        body = await reader(request)
    except Exception:  # noqa: BLE001 - a call core did not make is refused
        return None
    return body if isinstance(body, dict) else None


# ── facts, as core keeps them ──

#: Core keeps a string fact as one line of at most this many characters, and a list fact
#: as its first names, a count and a digest (``owner_actions.app_kinds``).
FACT_CHARS = 120
LIST_SHOWN = 20


def whole(value: Any) -> str:
    """*value* as one printable line, never cut (core's ``request_kinds.whole``)."""
    text = " ".join(str(value if value is not None else "").split())
    return "".join(ch for ch in text if ch.isprintable())


def shown(value: Any) -> str:
    """*value* as core shows a fact: one line, printable, at most :data:`FACT_CHARS`."""
    text = whole(value)
    return text if len(text) <= FACT_CHARS else text[: FACT_CHARS - 1] + "…"


def scalar_fact(value: Any) -> str:
    """A string fact as core keeps it: shown, and when cut, ending in a digest of its whole
    text, so two values that differ past the cut stay apart (``_scalar_fact``)."""
    text, full = shown(value), whole(value)
    if text == full:
        return text
    return f"{text} ({hashlib.sha256(full.encode('utf-8', 'surrogatepass')).hexdigest()[:12]})"


def list_fact(values: list[Any]) -> dict[str, Any]:
    """A list fact as core keeps it: ``{names, count, digest}``, the digest of the whole
    names, so a name that differs past what is shown still changes it (``_list_fact``)."""
    full = sorted(whole(v) for v in values)
    digest = hashlib.sha256("\n".join(full).encode("utf-8", "surrogatepass")).hexdigest()
    names = sorted(shown(v) for v in values)
    return {"names": names[:LIST_SHOWN], "count": len(names), "digest": digest[:16]}


def same_fact(seen: Any, now: Any) -> bool:
    """Whether the fact the owner saw (*seen*, as core kept it) is still *now*."""
    if isinstance(now, list):
        kept = list_fact(now)
        return isinstance(seen, dict) and seen.get("digest") == kept["digest"] and seen.get("count") == kept["count"]
    return seen == scalar_fact(now)


__all__ = [
    "ASK", "ASKED", "CORE", "DECLINED", "DONE", "ENVELOPE_KEY", "KINDS", "NEEDS_DASHBOARD",
    "NO_APPROVAL_SURFACE", "OWN", "OWNER_ABSENT", "OWNER_NO_ANSWER", "READING", "REFUSED", "SEAM",
    "SECRET_NAMES", "STATES", "Core", "Own", "answer", "available", "call_of", "envelope",
    "list_fact", "manifest_block", "no_seam_text", "same_fact", "scalar_fact", "seam", "shown", "whole",
]
