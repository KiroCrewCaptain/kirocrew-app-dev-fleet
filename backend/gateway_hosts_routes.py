"""The page's host routes, served in the GATEWAY process through ``ctx.hosts``.

``ctx.hosts`` and ``ctx.aws_profiles`` exist only in the gateway's context of this app,
so the hosts rail and Add host are served here, not by the sandboxed backend. Each route
is the machine owner's own dashboard request and is refused for every app token, Dev
Fleet's own included (``gateway_routes._require_owner_human``), as the pod buttons are:
a launch starts a machine in the owner's AWS account. An agent reaches the same calls
through the ``host_*`` tools, on the agent-tool route.

Routes, under ``/api/apps/dev-fleet/``:

``GET hosts``
    ``{hosts, providers, limits, capabilities, unavailable}`` (``hosts_seam.overview``:
    one ``ctx.hosts.overview()`` where the gateway has it). "This computer" is first. A
    gateway without ``ctx.hosts`` answers this computer alone, with ``unavailable``
    saying what is missing. The rail polls this; it reads no AWS profile.
``POST hosts``
    Body ``{provider_id, profile, region, size_key, label, ttl_hours}``. Answers
    ``{ok, host}`` at once; the launch runs in the background for about ten minutes.
``POST hosts/remove``
    Body ``{job_id}``. DELETES the machine Dev Fleet launched. Answers ``{ok, host}``.
    The machine's owner alone: a Shared Crew teammate is refused, as core refuses them
    the delete of a remote Crew (``remote_crew.delete``).
``POST host-pod``
    Body ``{job_id, name, verb, lines?}`` with ``verb`` ``status``, ``logs`` or ``close``:
    a pod on another host, for the rail's "Pods on <host>", the logs panel, and closing
    the link Open made without stopping the pod (``ctx.hosts.pod_close``).
    Starting, restarting, stopping and opening one go through the pod buttons' own
    routes with a ``host``.
``GET aws-profiles``
    ``{registered, unregistered}``: the owner's registered profiles, and the names the
    AWS CLI reports that are not registered yet (``null`` when it cannot be asked).
    With ``?registered=1`` only ``registered``, from the registry alone: what Add host
    reads when it opens. The AWS CLI runs only when the owner asks to register one.
``POST aws-profiles``
    Body ``{name, region}``. Registers a profile the AWS CLI reports. Only here: no agent
    tool registers a profile. The machine's owner alone: a Shared Crew
    teammate is refused, as core refuses them its own profile routes
    (``saved_credentials.write``).

A refusal is ``{ok: false, code, error}`` with the status ``hosts_seam.status`` gives.
No answer carries a key, a token or a profile credential: the registry holds names and
regions, and ``ctx.hosts`` answers ids, states, times and a redacted error line.
"""

from __future__ import annotations

from typing import Any

from aiohttp import web

from . import hosts_seam, remote_pods
from .gateway_routes import API_PREFIX, _require_enabled, _require_owner_human
from .request_body import read_bounded_json


def _refused(err: hosts_seam.HostCallError) -> web.Response:
    return web.json_response(hosts_seam.refusal_body(err), status=hosts_seam.status(err.code))


async def _object_body(request: web.Request) -> tuple[dict[str, Any] | None, web.Response | None]:
    body, err = await read_bounded_json(request)
    if err is not None:
        return None, err
    if not isinstance(body, dict):
        return None, web.json_response(
            {"ok": False, "code": "invalid_body", "error": "body must be a JSON object"},
            status=400,
        )
    return body, None


@_require_enabled
@_require_owner_human("dev_fleet_hosts_read")
async def handle_hosts(request: web.Request) -> web.Response:
    """GET /api/apps/dev-fleet/hosts: the rail's hosts, and what Add host offers."""
    return web.json_response(await hosts_seam.overview())


@_require_enabled
@_require_owner_human("dev_fleet_host_add")
async def handle_host_add(request: web.Request) -> web.Response:
    """POST /api/apps/dev-fleet/hosts: launch a host for the owner."""
    body, err = await _object_body(request)
    if err is not None:
        return err
    assert body is not None
    try:
        return web.json_response(await hosts_seam.launch(body))
    except hosts_seam.HostCallError as exc:
        return _refused(exc)


@_require_enabled
@_require_owner_human("dev_fleet_host_remove", host_only=True)
async def handle_host_remove(request: web.Request) -> web.Response:
    """POST /api/apps/dev-fleet/hosts/remove: delete a host Dev Fleet launched."""
    body, err = await _object_body(request)
    if err is not None:
        return err
    assert body is not None
    try:
        return web.json_response(await hosts_seam.remove(body.get("job_id")))
    except hosts_seam.HostCallError as exc:
        return _refused(exc)


#: The verbs the page reads through ``POST host-pod``.
_PAGE_POD_VERBS = ("status", "logs", "close")


@_require_enabled
@_require_owner_human("dev_fleet_host_pod")
async def handle_host_pod(request: web.Request) -> web.Response:
    """POST /api/apps/dev-fleet/host-pod: a remote pod's state or its log, for the owner."""
    body, err = await _object_body(request)
    if err is not None:
        return err
    assert body is not None
    job_id, name, verb = body.get("job_id"), body.get("name"), body.get("verb")
    lines = body.get("lines", 100)
    if (
        verb not in _PAGE_POD_VERBS
        or not isinstance(name, str)
        or not name
        or isinstance(lines, bool)
        or not isinstance(lines, int)
    ):
        return web.json_response(
            {
                "ok": False,
                "code": "invalid_argument",
                "error": "body must be {job_id, name, verb: 'status' | 'logs' | 'close', lines?}",
            },
            status=400,
        )
    refusal = hosts_seam.pod_host_refusal(job_id)
    if refusal is None and hosts_seam.is_local(job_id):
        refusal = {"code": "invalid_host", "error": "'job_id' must name another host", "status": 400}
    if refusal is not None:
        return web.json_response(
            {"ok": False, "code": refusal["code"], "error": refusal["error"]}, status=refusal["status"]
        )
    try:
        if verb == "close":
            return web.json_response(await remote_pods.close_link(str(job_id).strip(), name))
        return web.json_response(
            await remote_pods.verb(str(job_id).strip(), name, verb, lines=lines)
        )
    except hosts_seam.HostCallError as exc:
        return _refused(exc)


@_require_enabled
@_require_owner_human("dev_fleet_aws_profiles_read")
async def handle_profiles(request: web.Request) -> web.Response:
    """GET /api/apps/dev-fleet/aws-profiles: registered and not-yet-registered names."""
    try:
        if request.query.get("registered") == "1":
            return web.json_response(
                {"ok": True, "registered": await hosts_seam.registered_profiles()}
            )
        return web.json_response({"ok": True, **await hosts_seam.profile_choices()})
    except hosts_seam.HostCallError as exc:
        return _refused(exc)


@_require_enabled
@_require_owner_human("dev_fleet_aws_profile_add", host_only=True)
async def handle_profile_add(request: web.Request) -> web.Response:
    """POST /api/apps/dev-fleet/aws-profiles: register a profile, for the owner alone."""
    body, err = await _object_body(request)
    if err is not None:
        return err
    assert body is not None
    try:
        return web.json_response(
            await hosts_seam.register_profile(body.get("name"), body.get("region"))
        )
    except hosts_seam.HostCallError as exc:
        return _refused(exc)


def register_routes(app: web.Application) -> None:
    """Register the page's host routes (``_mod.register_routes(app)`` contract)."""
    app.router.add_get(f"{API_PREFIX}/hosts", handle_hosts)
    app.router.add_post(f"{API_PREFIX}/hosts", handle_host_add)
    app.router.add_post(f"{API_PREFIX}/hosts/remove", handle_host_remove)
    app.router.add_post(f"{API_PREFIX}/host-pod", handle_host_pod)
    app.router.add_get(f"{API_PREFIX}/aws-profiles", handle_profiles)
    app.router.add_post(f"{API_PREFIX}/aws-profiles", handle_profile_add)


__all__ = (
    "handle_host_add",
    "handle_host_pod",
    "handle_host_remove",
    "handle_hosts",
    "handle_profile_add",
    "handle_profiles",
    "register_routes",
)
