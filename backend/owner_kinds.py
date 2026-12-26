"""The routes of the owner actions Dev Fleet performs itself, served in the GATEWAY.

Each kind ``owner_actions.OWN`` declares has one ``POST`` route under
``/api/apps/dev-fleet/`` (``/owner-actions/<name>``) that only Kiro Crew's own owner
action call reaches: core builds that call in the gateway and hands it to the route
(``ctx.owner_actions.call_of(request)`` is its body). Every other request is refused,
with ``403 owner_action_only``: a page session, this app's token, an agent's tool call,
another app. The page's own buttons keep their own owner-only routes
(``owner_actions.Own.page_route``).

Core calls each route twice:

* phase ``check``, before anything is asked: the route answers ``{"facts": {...}}``, the
  facts core puts in the line the owner reads (core writes every word of it), or a
  refusal ``{code, error}`` so nobody is asked at all;
* phase ``perform``, on the owner's yes (timely or late): the route reads the facts again,
  refuses ``facts_changed`` when one moved since the owner saw it, and otherwise does the
  action. Any 2xx answer is the action's result, which the model reads. An action that was
  sent and gave no answer in time is ``504 outcome_unknown``, never a refusal: it may
  still be running.

Core waits at most 60 seconds for a route, so each call to this app's own backend here is
bounded below that.
"""

from __future__ import annotations

import asyncio
from typing import Any, Awaitable, Callable

from aiohttp import web

from . import checkout_resolution, fleet_tool, hosts_seam, owner_actions, source_pods
from .app_name import API_PREFIX

PHASE_CHECK = "check"
PHASE_PERFORM = "perform"
#: The refusal of a request core did not build.
NOT_CORE = "owner_action_only"
FACTS_CHANGED = "facts_changed"
#: Core's code for an action that may or may not have been done.
OUTCOME_UNKNOWN = "outcome_unknown"
#: Seconds a perform's backend call may take: core waits 60 for the whole route.
_PERFORM_SECS = 45.0


class Refused(Exception):
    def __init__(self, code: str, error: str, status: int = 409) -> None:
        super().__init__(error)
        self.code = code
        self.error = error
        self.status = status


def _text(args: dict[str, Any], name: str) -> str:
    value = args.get(name)
    return value.strip() if isinstance(value, str) else ""


def _unchanged(seen: dict[str, Any], now: dict[str, Any]) -> None:
    """Refuse ``facts_changed`` when a fact the owner saw is not what it is now."""
    moved = [name for name, value in now.items() if not owner_actions.same_fact(seen.get(name), value)]
    if moved:
        raise Refused(FACTS_CHANGED, f"{', '.join(moved)} changed since the owner saw it; nothing was done. Ask again.")


async def _current_checkout(args: dict[str, Any]) -> str:
    current = await fleet_tool._current()
    if not current:
        raise Refused("repo_unavailable", "No checkout is chosen yet.")
    if _text(args, "checkout") != current:
        raise Refused("checkout_changed", f"Dev Fleet works on {current} now, not the checkout named.")
    return current


async def _post(path: str, body: dict[str, Any], verb: str, look: str) -> dict[str, Any]:
    """The backend's answer to one action; *look* says how to read an outcome not known."""
    try:
        status, payload = await fleet_tool._backend("POST", path, body=body, timeout=_PERFORM_SECS)
    except fleet_tool.FleetError as exc:
        if exc.code != fleet_tool.NO_ANSWER:
            raise
        raise Refused(
            OUTCOME_UNKNOWN,
            f"{verb} did not answer in time and may still be running, so whether it was done is not "
            f"known yet. Do not ask again before you read it: {look}.",
            504,
        ) from None
    refused = fleet_tool._refusal(status, payload, verb)
    if refused:
        code = payload.get("code") if isinstance(payload, dict) and isinstance(payload.get("code"), str) else "action_failed"
        raise Refused(code, refused)
    return payload if isinstance(payload, dict) else {}


# ── main.pull_build ──


async def _pull_build_facts(args: dict[str, Any]) -> dict[str, Any]:
    checkout = await _current_checkout(args)
    fleet = await fleet_tool._fleet()
    return {"checkout": checkout, "restarts": "yes" if fleet.get("gateway_service_active") else "no"}


async def _pull_build(args: dict[str, Any], seen: dict[str, Any]) -> dict[str, Any]:
    _unchanged(seen, await _pull_build_facts(args))
    body = await _post("/sync", {}, "pull and build", "pod_fleet action=list names the Pull + Build run")
    run_id = body.get("run_id")
    return {"ok": True, "run_id": run_id,
            "text": f"Pull + Build started: run {run_id}. Read it with pod_fleet action=run run_id={run_id}."}


# ── worktree.discard ──


async def _discard_facts(args: dict[str, Any]) -> dict[str, Any]:
    name = _text(args, "worktree")
    if not name:
        raise Refused("invalid_worktree", "Name the worktree.", 400)
    try:
        detail = await fleet_tool._detail(name)
    except fleet_tool.FleetError as exc:
        raise Refused(exc.code, exc.text, 404) from None
    if detail.get("dirty_tracked"):
        # The removal refuses changed tracked files every time, merged or not: the owner is
        # not asked for a discard that cannot happen.
        raise Refused(
            "tracked_changes",
            f"{name} has changes to tracked files, which Dev Fleet does not discard; commit "
            "or restore them first.",
        )
    files = [p for p in detail.get("dirty_untracked_paths") or [] if isinstance(p, str)]
    if int(detail.get("dirty_untracked") or len(files)) > len(files):
        # The backend lists at most a sample: the owner cannot consent to files never shown.
        raise Refused("too_many_files", f"{name} has more untracked files than can be shown; clean it by hand.")
    commits = detail.get("unmerged_commits") or detail.get("own_commits") or 0
    return {
        "worktree": name,
        "files": files,
        "tracked": "changed" if detail.get("dirty_tracked") else "unchanged",
        "commits": f"{commits} not merged into main" if commits else "none",
    }


async def _discard(args: dict[str, Any], seen: dict[str, Any]) -> dict[str, Any]:
    now = await _discard_facts(args)
    _unchanged(seen, now)
    body: dict[str, Any] = {"name": now["worktree"], "force": True, "background": True}
    if now["files"]:
        # Exactly the files the owner was shown, never a wider set; the backend checks again.
        body["discard_untracked_paths"] = now["files"]
    answer = await _post(
        "/worktree/remove", body, f"discard {now['worktree']!r}",
        f"pod_fleet action=worktree worktree={now['worktree']} (not found means it was removed)",
    )
    running = fleet_tool.removal_text(now["worktree"], answer)
    if running:
        return {"ok": True, "run_id": answer.get("run_id"), "text": running}
    return {"ok": True, "text": f"Removed worktree {now['worktree']} and discarded its work."}


# ── source.owner_only ──


def _host_word(args: dict[str, Any]) -> str:
    return "this computer" if hosts_seam.is_local(args.get("host")) else _text(args, "host")


async def _source_facts(args: dict[str, Any]) -> dict[str, Any]:
    try:
        parsed = source_pods.parse_source(args.get("source"))
    except source_pods.SourceError as exc:
        raise Refused(exc.code, exc.text, 400) from None
    head = ""
    if parsed.kind == "pr":
        # The owner's yes names the commit, not only the number: its author can push after
        # the owner looked, and the start refuses any other head (``fork_refusal``).
        pr = await source_pods.read_pr(parsed.value)
        head = pr.head_oid if pr is not None else ""
        if not head:
            raise Refused(
                "fork_head_unknown",
                f"The head commit of pull request #{parsed.value} could not be read, so the owner is not asked.",
            )
    return {"source": parsed.spelling, "host": _host_word(args), "head": head}


async def _source(args: dict[str, Any], seen: dict[str, Any]) -> dict[str, Any]:
    now = await _source_facts(args)
    _unchanged(seen, now)
    spelling = now["source"]
    try:
        job = await source_pods.start(
            spelling, host=args.get("host"), stop_after=args.get("stop_after") or "start", caller="owner",
            # The owner's yes names this one pull request at the head they saw: the page's confirm.
            confirm_fork=spelling.split(":", 1)[1] if spelling.startswith("pr:") else None,
            confirm_head=now["head"] or None,
        )
    except source_pods.SourceError as exc:
        raise Refused(exc.code, exc.text) from None
    from .agent_tools import _job_text

    view = job.view()
    return {"ok": True, "job_id": view["id"], "text": _job_text(view)}


# ── checkout.choose ──


async def _checkout_facts(args: dict[str, Any]) -> dict[str, Any]:
    checkout, code, err = await asyncio.to_thread(checkout_resolution.validate, args.get("path"))
    if code:
        raise Refused(code, err, 400)
    return {"path": checkout, "current": await fleet_tool._current() or "none"}


async def _checkout(args: dict[str, Any], seen: dict[str, Any]) -> dict[str, Any]:
    now = await _checkout_facts(args)
    _unchanged(seen, now)
    result = await asyncio.to_thread(checkout_resolution.choose, now["path"])
    if not result.get("ok"):
        raise Refused(str(result.get("code") or "choice_not_saved"), str(result.get("error") or "not saved"), 400)
    await checkout_resolution.reresolve()
    return {"ok": True, "text": f"Dev Fleet now works on {await fleet_tool._current() or result.get('path')}."}


# ── fetch_bases.allow ──


async def _fetch_facts(args: dict[str, Any]) -> dict[str, Any]:
    return {"checkout": await _current_checkout(args)}


async def _fetch(args: dict[str, Any], seen: dict[str, Any]) -> dict[str, Any]:
    now = await _fetch_facts(args)
    _unchanged(seen, now)
    await asyncio.to_thread(checkout_resolution.set_fetch_bases, now["checkout"], True)
    return {"ok": True,
            "text": f"A pod started on a host from {now['checkout']} now fetches the earlier file versions it lacks."}


# ── aws_profile.register ──


async def _profile_facts(args: dict[str, Any]) -> dict[str, Any]:
    profile = _text(args, "profile")
    if not profile:
        raise Refused("invalid_names", "Name the AWS profile.", 400)
    return {"profile": profile, "region": _text(args, "region") or "the profile's own"}


async def _profile(args: dict[str, Any], seen: dict[str, Any]) -> dict[str, Any]:
    now = await _profile_facts(args)
    _unchanged(seen, now)
    try:
        await hosts_seam.register_profile(now["profile"], _text(args, "region"))
    except hosts_seam.HostCallError as exc:
        raise Refused(exc.code, exc.text) from None
    return {"ok": True, "text": f"AWS profile {now['profile']} is registered: pod_host_add with it launches now."}


Facts = Callable[[dict[str, Any]], Awaitable[dict[str, Any]]]
Perform = Callable[[dict[str, Any], dict[str, Any]], Awaitable[dict[str, Any]]]

#: Each own kind's two phases.
PHASES: dict[str, tuple[Facts, Perform]] = {
    "main.pull_build": (_pull_build_facts, _pull_build),
    "worktree.discard": (_discard_facts, _discard),
    "source.owner_only": (_source_facts, _source),
    "checkout.choose": (_checkout_facts, _checkout),
    "fetch_bases.allow": (_fetch_facts, _fetch),
    "aws_profile.register": (_profile_facts, _profile),
}


def _refuse(code: str, error: str, status: int) -> web.Response:
    return web.json_response({"ok": False, "code": code, "error": error}, status=status)


def _handler(kind: str) -> Callable[[Any], Awaitable[web.Response]]:
    facts_of, perform = PHASES[kind]

    async def handle(request: Any) -> web.Response:
        call = await owner_actions.call_of(request)
        if call is None:
            return _refuse(NOT_CORE, "Only Kiro Crew's owner action call reaches this route; the page has its own.", 403)
        args = call.get("args") if isinstance(call.get("args"), dict) else {}
        if call.get("kind") != kind or set(args) - set(owner_actions.OWN[kind].args):
            return _refuse("invalid_argument", f"This route performs {kind} with its declared arguments only.", 400)
        try:
            if call.get("phase") == PHASE_CHECK:
                return web.json_response({"facts": await facts_of(args)})
            if call.get("phase") == PHASE_PERFORM:
                seen = call.get("facts") if isinstance(call.get("facts"), dict) else {}
                return web.json_response(await perform(args, seen))
        except Refused as exc:
            return _refuse(exc.code, exc.error, exc.status)
        except fleet_tool.FleetError as exc:
            return _refuse(exc.code, exc.text, 502)
        return _refuse("invalid_phase", "phase is check or perform.", 400)

    handle.__name__ = f"handle_{kind.replace('.', '_')}"
    return handle


def register_routes(app: web.Application) -> None:
    for kind, own in owner_actions.OWN.items():
        app.router.add_post(f"{API_PREFIX}{own.route}", _handler(kind))


__all__ = ["FACTS_CHANGED", "NOT_CORE", "OUTCOME_UNKNOWN", "PHASES", "PHASE_CHECK", "PHASE_PERFORM", "Refused", "register_routes"]
