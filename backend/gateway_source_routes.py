"""The page's "New pod from a source" routes, in the GATEWAY process (``source_pods``).

Every route is the machine owner's own dashboard request, refused for every app token,
Dev Fleet's own included (``gateway_routes._require_owner_human``): the chain fetches,
checks out and builds a ref, then starts code that runs outside the sandbox. An agent
reaches the same chain through the ``pod_source_*`` tools, whose route holds the pod
routes' own caller gate.

Routes, under ``/api/apps/dev-fleet/``:

``GET source-list``
    ``{ok, remote, main, stable, insider, nightly, branches, prs, channels,
    channel_problems}`` (``source_pods.list_sources``): one ``git ls-remote`` of the
    upstream's heads and ``v*`` tags, ``gh pr list`` when it is signed in, and each
    configured channel's own listing.
``GET source-list?pr=<number>``
    ``{ok, pr}``: that one pull request (``source_pods.one_pr``), for one the list does not
    hold, or ``null`` when the GitHub CLI cannot read it.
``POST source-pod``
    Body ``{source, host?, stop_after?, confirm_fork?, confirm_head?, confirm_reset?}``: a fork's
    pull request starts only with its number and the head commit the page showed.
    ``confirm_reset: true`` lets an update stop a running Windows pod, which deletes its data.
    Answers ``{ok, job}`` at once.
``GET source-pod?id=<job>``
    ``{ok, job}``: its steps, its worktree name and how it ended.
``GET source-moved``
    ``{ok, moved: [{name, source, at, now}]}``: worktrees whose source moved since.
"""

from __future__ import annotations

from typing import Any

from aiohttp import web

from . import _host, repository, runtime, source_pods
from .gateway_routes import API_PREFIX, _ensure_repo, _require_enabled, _require_owner_human
from .request_body import read_bounded_json

#: The status each refusal answers with; a code not listed is a 409.
_STATUSES = {
    "invalid_source": 400,
    "invalid_ref": 400,
    "invalid_stop_after": 400,
    "invalid_host": 400,
    "chain_busy": 409,
    "remote_pods_need_newer_kiro_crew": 501,
    "sandbox_unavailable": 503,
}


def _refused(exc: source_pods.SourceError) -> web.Response:
    return web.json_response(
        {"ok": False, "code": exc.code, "error": exc.text}, status=_STATUSES.get(exc.code, 409)
    )


def _repo_refused(exc: Exception) -> web.Response:
    return web.json_response(
        {
            "ok": False,
            "code": "repo_not_configured",
            "error": f"Dev Fleet main checkout unavailable: {runtime._redact(str(exc))}",
        },
        status=409,
    )


@_require_enabled
@_require_owner_human("dev_fleet_source_list")
async def handle_source_list(request: web.Request) -> web.Response:
    refused = await _ensure_repo()
    if refused is not None:
        return refused
    number = request.query.get("pr")
    try:
        if number is not None:
            return web.json_response({"ok": True, "pr": await source_pods.one_pr(number)})
        return web.json_response({"ok": True, **await source_pods.list_sources()})
    except source_pods.SourceError as exc:
        return _refused(exc)
    except repository.RepoUnavailable as exc:
        return _repo_refused(exc)


@_require_enabled
@_require_owner_human("dev_fleet_source_pod")
async def handle_source_pod(request: web.Request) -> web.Response:
    refused = await _ensure_repo()
    if refused is not None:
        return refused
    body, err = await read_bounded_json(request)
    if err is not None:
        return err
    if not isinstance(body, dict):
        return web.json_response(
            {"ok": False, "code": "invalid_body", "error": "body must be a JSON object"}, status=400
        )
    if body.get("confirm_fork") is not None:
        # The yes to a stranger's fork runs its code here as the owner: the machine
        # owner's alone, a Shared Crew teammate refused (core's host-only gate).
        refused = await _host.require_owner(request, "dev_fleet_source_fork", host_only=True)
        if refused is not None:
            return refused
    try:
        started = await source_pods.start(
            body.get("source"),
            host=body.get("host"),
            stop_after=body.get("stop_after", "start"),
            caller="owner",
            confirm_fork=body.get("confirm_fork"),
            confirm_head=body.get("confirm_head"),
            confirm_reset=body.get("confirm_reset"),
        )
    except source_pods.SourceError as exc:
        return _refused(exc)
    return web.json_response({"ok": True, "job": started.view()})


@_require_enabled
@_require_owner_human("dev_fleet_source_pod_read")
async def handle_source_pod_status(request: web.Request) -> web.Response:
    found = source_pods.job(request.query.get("id"))
    if found is None:
        return web.json_response(
            {"ok": False, "code": "unknown_job", "error": "No such source job in this gateway."},
            status=404,
        )
    return web.json_response({"ok": True, "job": found.view()})


@_require_enabled
@_require_owner_human("dev_fleet_source_moved")
async def handle_source_moved(request: web.Request) -> web.Response:
    refused = await _ensure_repo()
    if refused is not None:
        return refused
    try:
        return web.json_response({"ok": True, "moved": await source_pods.moved_sources()})
    except source_pods.SourceError as exc:
        return _refused(exc)
    except repository.RepoUnavailable as exc:
        return _repo_refused(exc)


def register_routes(app: web.Application) -> None:
    """Register the source routes (``_mod.register_routes(app)`` contract)."""
    app.router.add_get(f"{API_PREFIX}/source-list", handle_source_list)
    app.router.add_post(f"{API_PREFIX}/source-pod", handle_source_pod)
    app.router.add_get(f"{API_PREFIX}/source-pod", handle_source_pod_status)
    app.router.add_get(f"{API_PREFIX}/source-moved", handle_source_moved)


__all__: tuple[Any, ...] = (
    "handle_source_list",
    "handle_source_moved",
    "handle_source_pod",
    "handle_source_pod_status",
    "register_routes",
)
