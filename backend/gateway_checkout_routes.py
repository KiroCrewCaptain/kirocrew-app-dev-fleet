"""The owner's choice of checkout and of fetching missing bases, served in the GATEWAY.

The choice is stored in this app's sealed record (``checkout_resolution``), which only the
gateway writes; so these routes run here, and each is the machine owner's own dashboard
request, refused for every app token, Dev Fleet's own included
(``gateway_routes._require_owner_human``). No agent tool reaches these routes: ``pod_fleet``
reads the same record in the gateway and writes it only after the owner's yes in the chat.

Routes, under ``/api/apps/dev-fleet/``:

``GET checkout``
    What the Change dialog offers (``checkout_resolution.choices``): the current checkout and
    how it was found, the owner's choice, whether ``KIROCREW_DEVFLEET_REPO`` overrides it, the
    folder Kiro Crew runs from, and the checkouts the app can find.
``POST checkout``
    Body ``{path}`` (``null`` or ``""`` clears the choice). Checks the path
    (``checkout_resolution.validate``), stores it, resolves again and publishes, so the
    backend follows at its next request. Answers ``{ok, path, current, source}`` or
    ``{ok: false, code, error}`` (400).
``GET fetch-bases``
    ``{checkout, on, supported}``: whether a remote start from the current checkout may
    fetch the earlier file versions a partial clone lacks, and whether this Kiro Crew can.
``POST fetch-bases``
    Body ``{on}`` (a bool). Remembers the owner's answer for the current checkout.
"""

from __future__ import annotations

import asyncio
from typing import Any

from aiohttp import web

from . import checkout_resolution, remote_pods, repository
from ._host import audit
from .gateway_routes import API_PREFIX, _require_enabled, _require_owner_human
from .request_body import read_bounded_json


async def _object_body(request: web.Request) -> tuple[dict[str, Any] | None, web.Response | None]:
    body, err = await read_bounded_json(request)
    if err is not None:
        return None, err
    if not isinstance(body, dict):
        return None, web.json_response(
            {"ok": False, "code": "invalid_body", "error": "body must be a JSON object"}, status=400
        )
    return body, None


async def _current() -> str:
    try:
        await repository.ensure_main_repo_discovered()
        return repository._repo()
    except repository.RepoUnavailable:
        return ""


@_require_enabled
@_require_owner_human("dev_fleet_checkout_read")
async def handle_checkout(request: web.Request) -> web.Response:
    """GET /api/apps/dev-fleet/checkout: what the Change dialog offers."""
    await _current()
    return web.json_response({"ok": True, **await asyncio.to_thread(checkout_resolution.choices)})


@_require_enabled
@_require_owner_human("dev_fleet_checkout_choose")
async def handle_checkout_choose(request: web.Request) -> web.Response:
    """POST /api/apps/dev-fleet/checkout: store the owner's choice, then resolve again."""
    body, err = await _object_body(request)
    if err is not None:
        return err
    assert body is not None
    path = body.get("path")
    if path is not None and not isinstance(path, str):
        return web.json_response({"ok": False, "code": "invalid_body", "error": "path must be a string or null"}, status=400)
    try:
        result = await asyncio.to_thread(checkout_resolution.choose, path)
    except (OSError, PermissionError) as exc:
        audit("dev_fleet_checkout_choose", "failure", error=type(exc).__name__)
        return web.json_response(
            {"ok": False, "code": "choice_not_saved", "error": "Kiro Crew could not save the choice. Try again."},
            status=500,
        )
    if not result.get("ok"):
        audit("dev_fleet_checkout_choose", "denied", error=str(result.get("code")))
        return web.json_response(result, status=400)
    audit("dev_fleet_checkout_choose", "allowed", resources=str(result.get("path") or "cleared"))
    await checkout_resolution.reresolve()
    current = await _current()
    return web.json_response(
        {"ok": True, "path": result["path"], "current": current, "source": repository.MAIN_REPO_SOURCE if current else ""}
    )


@_require_enabled
@_require_owner_human("dev_fleet_fetch_bases_read")
async def handle_fetch_bases(request: web.Request) -> web.Response:
    """GET /api/apps/dev-fleet/fetch-bases: the owner's answer for the current checkout."""
    current = await _current()
    on = bool(current) and await asyncio.to_thread(checkout_resolution.fetch_bases_for, current)
    return web.json_response({"ok": True, "checkout": current, "on": on, "supported": remote_pods.up_takes_fetch_bases()})


@_require_enabled
@_require_owner_human("dev_fleet_fetch_bases_set")
async def handle_fetch_bases_set(request: web.Request) -> web.Response:
    """POST /api/apps/dev-fleet/fetch-bases: remember the owner's answer for the current checkout."""
    body, err = await _object_body(request)
    if err is not None:
        return err
    assert body is not None
    on = body.get("on")
    if not isinstance(on, bool):
        return web.json_response({"ok": False, "code": "invalid_body", "error": "on must be true or false"}, status=400)
    current = await _current()
    if not current:
        return web.json_response({"ok": False, "code": "repo_unavailable", "error": "No checkout is chosen yet."}, status=409)
    try:
        await asyncio.to_thread(checkout_resolution.set_fetch_bases, current, on)
    except (OSError, PermissionError) as exc:
        audit("dev_fleet_fetch_bases_set", "failure", error=type(exc).__name__)
        return web.json_response(
            {"ok": False, "code": "choice_not_saved", "error": "Kiro Crew could not save the choice. Try again."},
            status=500,
        )
    audit("dev_fleet_fetch_bases_set", "allowed", resources=f"{current} on={on}")
    return web.json_response({"ok": True, "checkout": current, "on": on, "supported": remote_pods.up_takes_fetch_bases()})


def register_routes(app: web.Application) -> None:
    app.router.add_get(f"{API_PREFIX}/checkout", handle_checkout)
    app.router.add_post(f"{API_PREFIX}/checkout", handle_checkout_choose)
    app.router.add_get(f"{API_PREFIX}/fetch-bases", handle_fetch_bases)
    app.router.add_post(f"{API_PREFIX}/fetch-bases", handle_fetch_bases_set)
