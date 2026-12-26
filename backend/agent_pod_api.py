"""Pod lifecycle for an agent session, served by the GATEWAY process.

WHY THIS EXISTS AT ALL
----------------------
An agent session runs behind a sandbox with its own user namespace. Its shells
therefore cannot ``connect(2)`` the systemd user-bus socket, and every pod verb
needs that bus: ``kirocrew pod up`` runs ``systemctl --user daemon-reload`` plus
``start``, which fails with a bare ``Permission denied``. Pod-based testing is
the QA loop for Kiro Crew development, so losing it from agent sessions means a
human has to boot each pod by hand and paste its ``base_url`` into the session.

The gateway process has no such wall: it is the process the sandbox launcher is a
CHILD of, so it holds the host namespace and the host bus. These routes are the
gateway doing the systemd part on the agent's behalf. The agent reaches them the
way it reaches every other tool -- an MCP call over the stdio pipe, then loopback
HTTP to the gateway -- and no D-Bus passthrough into the sandbox is needed. The pod
tools this app declares in ``app.json`` run each verb's ``pod_*_response`` through
the one gateway route ``agent_tools.py`` registers; the routes below serve the same
verbs over HTTP.

WHY THESE ROUTES AND NOT THE APP BACKEND'S EXISTING ONES
--------------------------------------------------------
Dev Fleet already serves ``/api/pod/up`` and friends from its backend subprocess,
reached through the gateway's ``/apps/dev-fleet/api/*`` reverse proxy. That proxy
is browser-shaped: it requires a dashboard session cookie or token, and the agent
holds neither (cookies are httpOnly, the gateway mints its internal secret
in-process and never puts it in an agent's env, and ``.local_secret`` is on the
sensitive-path denylist). Admitting an
internal-secret caller to that proxy would have opened the app's WHOLE backend
surface to anything holding the secret, so instead these five routes are named
one by one in ``server._STRICT_INTERNAL_API_PATHS`` -- the same shape
``/api/apps/issue-radar/investigation`` and the Ops Mission Control agent surface
already use, and for the same reason.

The pod work itself is NOT reimplemented here. Every handler delegates to the
``worktree_ops`` helpers the dashboard's own buttons call, which shell out to
``kirocrew pod ... --json``. One definition of what "up" means, one definition of
what a pod's status is, and an agent and a human clicking the same operation get
the same result.

WHAT GATES IT
-------------
``dev-fleet`` ships ``defaultEnabled: false``, and every handler is wrapped in
:func:`_require_enabled`. Routes are registered once at gateway startup, before any
app is known to be on, so without that wrapper an app the operator never turned on
would still be callable. Each handler additionally re-asserts that the caller is a
local process holding the internal secret (:func:`_machine_only`).

Reading a pod's API is a capability of its own: ``permissions.pods`` in ``app.json``,
which the owner approves at install and which an update that adds it holds until they
approve it once. The gateway's ``ctx.pods`` seam checks that approval and the enable
on every call, sends reads and writes to a pod pinned to this worktree's checkout,
and refuses a route that mints or returns a credential (:func:`pod_api_response`).
Approving that grant is the owner's one consent to an agent driving the pod's chats
(its approval mode, chats, messages) with no click per write. No pod start hands the agent a
token: the owner opens a signed-in pod from its Dev Fleet card.

A pod runs the code in a git worktree an agent can write, started by the user systemd
manager, so it executes outside the agent's sandbox. That is the capability this app
states when it is enabled (``app.json``'s description), and the builtin ``pod-e2e``
skill has always instructed agents to boot pods, so starting and stopping one is not
gated further. A sandboxed shell, and the sandboxed Dev Fleet backend, may not reach
the user service manager at all, which is why these routes, and the fleet row's own
pod buttons (``gateway_routes``), run in the gateway.
"""

from __future__ import annotations

import asyncio
import functools
from collections.abc import Awaitable, Callable
from functools import wraps
from typing import Any

from aiohttp import web

from . import checkout_lock, cli_text, hosts_seam, pods_seam, remote_pods, repository
from .app_name import API_PREFIX
from ._host import IS_WINDOWS, audit, host_exec_granted, is_local_internal_caller
from ._vendored import EnvOverrideError, parse_env_overrides

# Bound on a pod name accepted from a caller. The pod CLI's `validate_name` is the real
# authority (and runs inside the CLI), but a name also reaches `git worktree
# list` matching and a filesystem path before that, so an unbounded string is
# rejected here rather than carried further.
_MAX_NAME_LEN = 200


def _machine_only(
    handler: Callable[[web.Request], Awaitable[web.Response]],
) -> Callable[[web.Request], Awaitable[web.Response]]:
    """Re-assert that the caller is a local process holding the internal secret.

    Being listed in ``server._STRICT_INTERNAL_API_PATHS`` does NOT prove the secret
    was checked. With the header absent the middleware deliberately falls through to
    cookie auth, and a ``local_only=False`` deployment reclassifies every strict path
    as "mixed" -- either way a caller holding only a dashboard cookie or an
    app-scoped token would arrive here. These routes start and stop local services
    and delete a data directory, so the caller is re-checked at the handler, the way
    ``/api/computer-use/frame`` does.

    The check is the context's ``is_local_internal_caller`` (``_host``): the
    middleware's own verification of the secret or an agent-socket capability, on the
    gateway's unix socket or a loopback peer, and never a request the SSM listener
    admitted. Local origin is a union because ``mcp_core`` prefers the AF_UNIX socket,
    where ``request.remote`` is empty. The seam writes the denial row; the claim the
    middleware recorded only picks the refusal's wording.
    """

    @wraps(handler)
    async def _wrapped(request: web.Request) -> web.Response:
        if is_local_internal_caller(request):
            return await handler(request)
        if request.get("internal_auth") is True:
            return web.json_response(
                {"ok": False, "code": "loopback_only", "error": "local callers only"}, status=403
            )
        return web.json_response(
            {
                "ok": False,
                "code": "internal_secret_required",
                "error": (
                    "pod lifecycle is reachable only by a local Kiro Crew process "
                    "holding the internal secret"
                ),
            },
            status=403,
        )

    return _wrapped


def _require_enabled(
    handler: Callable[[web.Request], Awaitable[web.Response]],
) -> Callable[[web.Request], Awaitable[web.Response]]:
    """Deny unless Dev Fleet holds a gateway-written host-exec grant (deny-by-default).

    The gate reads ``host_exec_granted`` (the context's ``lifecycle``, for this app's
    own name) -- a marker the gateway writes under the sealed, un-rename-around-able
    ``host-exec-grants/`` crew-home directory on an owner-authenticated enable -- NOT
    ``is_enabled``, the read of ``apps/dev-fleet/installed.json``. That file sits under
    the agent-writable, renamable ``apps/dev-fleet`` directory: a sandboxed shell can
    rename that directory aside and plant a forged ``enabled: true`` at the original
    path, and starting a pod on that would run its code outside the sandbox. The
    grant cannot be forged (the directory is sealed read-only and only the gateway's
    enable path writes it), so a pod starts only on a real owner enable. A
    ``to_thread`` for the blocking stat, matching the former check.
    """

    @wraps(handler)
    async def _wrapped(request: web.Request) -> web.Response:
        refusal = await enabled_refusal()
        if refusal is not None:
            return refusal
        return await handler(request)

    return _wrapped


async def enabled_refusal() -> web.Response | None:
    """The 403 :func:`_require_enabled` answers without a host-exec grant, or None."""
    if await asyncio.to_thread(host_exec_granted):
        return None
    return web.json_response(
        {
            "ok": False,
            "code": "app_not_enabled",
            "error": (
                "Turn the Dev Fleet app on in the dashboard App Store (if it "
                "already shows on, turn it off and on again), then try again. "
                "Dev Fleet holds no grant to start pods on this machine yet."
            ),
        },
        status=403,
    )


def _audit(op: str, target: str, outcome: str, *, error: str = "") -> None:
    """Record the lifecycle decision in the Security Event Log.

    Pod boot and teardown start and stop a long-lived local service and delete an
    isolated HOME, and the caller here is an agent rather than a person clicking a
    button -- so the trail is what makes an unattended run reviewable afterwards.
    Fire-and-forget: the HTTP response is decided by the caller either way. The row
    is the context's (``_host.audit``): caller ``app:dev-fleet``, operation
    ``dev-fleet.dev_fleet.agent.<op>``.
    """
    audit(f"dev_fleet.agent.{op}", outcome, resources=target, error=error[:200] if error else "")


def _clean_name(raw: Any) -> tuple[str, web.Response | None]:
    """The pod/worktree name from a caller, or a 400 saying what was wrong."""
    if not isinstance(raw, str) or not raw.strip():
        return "", web.json_response(
            {
                "ok": False,
                "code": "invalid_worktree",
                "error": "'worktree' must be a non-empty string naming a git worktree",
            },
            status=400,
        )
    name = raw.strip()
    if len(name) > _MAX_NAME_LEN:
        return "", web.json_response(
            {
                "ok": False,
                "code": "invalid_worktree",
                "error": f"'worktree' is longer than {_MAX_NAME_LEN} characters",
            },
            status=400,
        )
    return name, None


# Bound on a ``memory`` / ``cpu`` value. ``kirocrew pod up`` is the validator
# (syntax, floor and host cap); this only stops an unbounded string reaching argv.
_MAX_LIMIT_LEN = 16


def _clean_limits(body: dict[str, Any]) -> tuple[dict[str, str], web.Response | None]:
    """Optional ``memory`` / ``cpu`` strings from a body, or a 400."""
    out: dict[str, str] = {}
    for key in ("memory", "cpu"):
        raw = body.get(key)
        if raw is None or raw == "":
            continue
        if not isinstance(raw, str) or len(raw) > _MAX_LIMIT_LEN or raw.strip().startswith("-"):
            return {}, web.json_response(
                {
                    "ok": False,
                    "code": "invalid_limit",
                    "error": (
                        f"'{key}' must be a string of at most {_MAX_LIMIT_LEN} "
                        "characters, such as '16G' or '800%'"
                    ),
                },
                status=400,
            )
        out[key] = raw.strip()
    return out, None


def _clean_env(body: dict[str, Any]) -> tuple[dict[str, str], web.Response | None]:
    """The optional ``env`` overrides (``KEY=VALUE`` strings) from a body, or a 400.

    Checked here with this app's copy of the CLI's allowlist and checks
    (``_vendored.parse_env_overrides``), so a refused key never reaches argv;
    ``kirocrew pod up --env`` checks the same rules again.
    """
    raw = body.get("env")
    if raw is None or raw == []:
        return {}, None
    try:
        if not isinstance(raw, list):
            raise EnvOverrideError("'env' must be a list of KEY=VALUE strings")
        return parse_env_overrides(raw), None
    except EnvOverrideError as exc:
        return {}, web.json_response(
            {"ok": False, "code": "invalid_env", "error": str(exc)}, status=400
        )


def _host_refusal(host: Any) -> web.Response | None:
    """The refusal for a pod call on a host other than this computer, or None.

    ``hosts_seam.pod_host_refusal`` decides it, the one place that does, so a pod call
    on another host answers the same sentence from every verb, button and tool.
    """
    refused = hosts_seam.pod_host_refusal(host)
    if refused is None:
        return None
    return web.json_response(
        {"ok": False, "code": refused["code"], "error": refused["error"]},
        status=refused["status"],
    )


async def _remote(call: Awaitable[dict[str, Any]]) -> web.Response:
    """Run one ``remote_pods`` call and answer it, or its refusal with its status."""
    try:
        return web.json_response(await call)
    except hosts_seam.HostCallError as exc:
        return web.json_response(
            hosts_seam.refusal_body(exc), status=hosts_seam.status(exc.code)
        )
    except repository.RepoUnavailable as exc:
        # The checkout is gone, moved or not set: the one sentence that says so and where
        # it is changed, never the route's bare failure.
        return repo_unavailable(str(exc))


#: What a pod call on another host answers when it names an option only a pod on this
#: computer takes.
REMOTE_OPTIONS_UNSUPPORTED = (
    "memory, cpu, env and sign_in apply to a pod on this computer only. A pod on another "
    "host runs with that host's defaults and its own sign-in; leave them out."
)


def _remote_options_refusal(body: dict[str, Any], keys: tuple[str, ...]) -> web.Response | None:
    if any(body.get(k) not in (None, "", []) for k in keys):
        return web.json_response(
            {"ok": False, "code": "remote_options_unsupported", "error": REMOTE_OPTIONS_UNSUPPORTED},
            status=400,
        )
    return None


#: What the provision calls answer for a pod on another host.
REMOTE_PROVISION = (
    "On another host, pod_up provisions the pod as part of its start. Call pod_up with "
    "the host, then follow it with pod_status and the host until its phase reads up."
)


def _remote_provision() -> web.Response:
    return web.json_response(
        {"ok": False, "code": "remote_provision_is_part_of_up", "error": REMOTE_PROVISION},
        status=409,
    )


#: ``pod_up``'s ``sign_in`` values, as ``kirocrew pod up --sign-in`` spells each.
_SIGN_IN_FLAGS = {"host": "host", "api_key": "api-key", "host_login": "host-login", "none": "none"}

#: What a pod start answers when this Kiro Crew's ``pod up`` has no ``--sign-in``.
SIGN_IN_UNSUPPORTED = (
    "Choosing a pod's sign-in needs a newer Kiro Crew. Leave out sign_in to start the "
    "pod as before."
)


def _clean_sign_in(body: dict[str, Any]) -> tuple[str, web.Response | None]:
    """The optional ``sign_in`` as the CLI flag value (``""`` when left out), or a 400."""
    raw = body.get("sign_in")
    if raw is None or raw == "":
        return "", None
    if not isinstance(raw, str) or raw not in _SIGN_IN_FLAGS:
        return "", web.json_response(
            {
                "ok": False,
                "code": "invalid_sign_in",
                "error": "'sign_in' must be 'host_login', 'api_key', 'host' or 'none'",
            },
            status=400,
        )
    return _SIGN_IN_FLAGS[raw], None


def _cli_lacks_sign_in(error: str) -> bool:
    """Whether a ``pod up`` failure is an older CLI refusing the ``--sign-in`` flag."""
    return "--sign-in" in error and (
        "unrecognized arguments" in error or "invalid choice" in error
    )


async def _body(request: web.Request) -> tuple[dict[str, Any], web.Response | None]:
    """The request's JSON object, or a 400. A missing body reads as ``{}``."""
    if not request.can_read_body:
        return {}, None
    try:
        parsed = await request.json()
    except Exception:  # noqa: BLE001 - any decode failure is one 400
        return {}, web.json_response(
            {"ok": False, "code": "invalid_body", "error": "body must be a JSON object"},
            status=400,
        )
    if not isinstance(parsed, dict):
        return {}, web.json_response(
            {"ok": False, "code": "invalid_body", "error": "body must be a JSON object"},
            status=400,
        )
    return parsed, None


def _ops() -> Any:
    """The Dev Fleet pod operations module, imported on first use.

    Deliberately not a module-level import. ``dashboard/routes/system.py`` imports
    every builtin app package during gateway startup to find its ``register_routes``,
    and ``worktree_ops`` pulls in the frontend build, dependency sync and sandbox
    layers -- boot cost every gateway would pay for an app that is off by default
    and whose routes may never be called.
    """
    from . import worktree_ops

    return worktree_ops


def _error_text(payload: dict[str, Any]) -> str:
    """The refusal sentence from a ``worktree_ops`` result, always non-empty.

    Those helpers report failure in-band as ``{"ok": False, "error": ...}`` because
    the dashboard renders the sentence. An agent needs the same distinction on the
    STATUS LINE, plus a machine-readable ``code``, so each handler below turns a
    refusal into a 409 with a literal code of its own: the request was well-formed
    and authorized, the host just is not in a state where it can be carried out (no
    such worktree, pod already claimed, systemd refused). 500 would claim a gateway
    bug that has not happened.

    Each handler spells its own body out rather than spreading the result dict: an
    ``error-code-baseline`` bucket counts a spread body as unreadable to the static
    check, and this surface is small enough to state plainly.
    """
    return cli_text.relayed(str(payload.get("error") or ""), "the pod operation did not complete")


async def _run_op(op: Callable[[], Awaitable[dict[str, Any]]]) -> dict[str, Any]:
    """Await a ``worktree_ops`` call, turning "no usable checkout" into a refusal.

    ``repository._repo()`` RAISES (``RepoNotConfigured`` / ``RepoUnreadable``) rather
    than returning a falsy path, and it sits on EVERY branch these handlers reach:
    the subprocess cwd, ``_pod_env``, and -- less obviously -- inside
    ``_pod_checkout_guard``, whose chain runs ``repository._find_worktree`` ->
    ``_discover_worktrees`` -> ``_repo()`` (repository.py:581) before any helper-level
    guard could see it. Catching per helper therefore covers one branch and leaves
    the others answering a setup problem with a 500. One place, before the result is
    ever inspected, is the only shape that covers all of them -- and it stays correct
    when a new verb is added, because a new verb cannot forget it.
    These routes run in the gateway process, which does not run the managed backend's
    ``dev_fleet_startup`` hook. The import-time repository hint deliberately skips
    config-file and conventional-location discovery. Run the full discovery chain here
    before any operation reads the repository, so every agent verb shares one lazy
    gateway entry point.
    """
    from . import pod_trust, repository

    try:
        await repository.ensure_main_repo_discovered()
        await pod_trust.ensure_baseline()
        return await op()
    except repository.RepoUnavailable as exc:
        return {"ok": False, "repo_unavailable": True, "error": str(exc)}


def repo_unavailable(error: str) -> web.Response:
    """The 409 a pod route answers when this host has no usable checkout.

    Every agent verb and page button answers it through :func:`_repo_refusal`, and the
    pod relay (``gateway_routes.handle_pod_relay``) answers it too, so a caller reads
    one shape for one setup problem.
    """
    return web.json_response(
        {"ok": False, "code": "repo_unavailable", "error": error},
        status=409,
    )


def _op_failure(result: dict[str, Any], code: str) -> web.Response:
    """The 409 of a pod action that did not run or did not complete.

    An action another process's checkout lock held out keeps its own code,
    ``busy_elsewhere``, and names the holder (``pid``, ``app``) when it is known; every
    other failure answers *code*. The page and the agent tools read one or the other.
    """
    if result.get("code") == checkout_lock.BUSY_ELSEWHERE:
        body: dict[str, Any] = {"ok": False, "code": checkout_lock.BUSY_ELSEWHERE, "error": _error_text(result)}
        holder = checkout_lock.holder_view(result.get("holder"))
        if holder:
            body["holder"] = holder
        return web.json_response(body, status=409)
    return web.json_response({"ok": False, "code": code, "error": _error_text(result)}, status=409)


def _repo_refusal(payload: dict[str, Any]) -> web.Response | None:
    """A 409 naming the setup problem, or None when the checkout was usable."""
    if not payload.get("repo_unavailable"):
        return None
    return repo_unavailable(_error_text(payload))


@_machine_only
@_require_enabled
async def handle_pod_up(request: web.Request) -> web.Response:
    """POST /api/apps/dev-fleet/pod/up -- boot a pod, answer with its handle.

    The response carries the ``base_url``, ``port`` and ``checkout`` the CLI's
    ``--json`` prints, and no token: every boot passes ``--no-token``. The agent reads
    the pod's API with ``pod_api``, and the owner opens a signed-in pod from its Dev
    Fleet card.

    Provisioning is deliberately NOT part of this call. A cold venv plus an SPA
    build is minutes of work, and holding one request -- and one MCP tool call --
    open for that long is a shape that dies to any harness timeout or gateway
    restart with no way to learn the outcome. So it is a run of its own, started by
    :func:`pod_provision_start_response` and read by
    :func:`pod_provision_status_response`, as the dashboard's Provision button
    streams it under a run id. Without a built dist the CLI refuses and names the
    remedy.
    """
    body, err = await _body(request)
    if err is not None:
        return err
    return await pod_up_response(body)


async def pod_up_response(body: dict[str, Any]) -> web.Response:
    """What ``POST pod/up`` answers for *body*, past its caller and enablement gates."""
    name, err = _clean_name(body.get("worktree"))
    if err is not None:
        return err
    limits, err = _clean_limits(body)
    if err is not None:
        return err
    env, err = _clean_env(body)
    if err is not None:
        return err
    sign_in, err = _clean_sign_in(body)
    if err is not None:
        return err
    refused = _host_refusal(body.get("host"))
    if refused is not None:
        return refused
    if not hosts_seam.is_local(body.get("host")):
        refused = _remote_options_refusal(body, ("memory", "cpu", "env", "sign_in"))
        if refused is not None:
            return refused
        return await _remote(remote_pods.up(body["host"].strip(), name))
    limits_and_env: dict[str, Any] = dict(limits)
    if env:
        limits_and_env["env"] = env
    if sign_in:
        limits_and_env["sign_in"] = sign_in
    result = await _run_op(functools.partial(_ops()._pod_up, name, **limits_and_env))
    refusal = _repo_refusal(result)
    if refusal is not None:
        return refusal
    _audit(
        "pod_up",
        name,
        "granted" if result.get("ok") else "failed",
        error=str(result.get("error") or ""),
    )
    if not result.get("ok"):
        if sign_in and _cli_lacks_sign_in(_error_text(result)):
            return web.json_response(
                {"ok": False, "code": "sign_in_unsupported", "error": SIGN_IN_UNSUPPORTED},
                status=409,
            )
        return _op_failure(result, "pod_up_failed")
    return web.json_response(result)


@_machine_only
@_require_enabled
async def handle_pod_restart(request: web.Request) -> web.Response:
    """POST /api/apps/dev-fleet/pod/restart -- restart a pod and KEEP its home.

    The agent's way to apply a new ``memory`` / ``cpu`` ceiling, or to revive a
    crashed pod, without the ``pod_down`` that deletes sessions, config, apps and
    models. Answers with the same handle as ``pod/up``, with no token in it.
    """
    body, err = await _body(request)
    if err is not None:
        return err
    return await pod_restart_response(body)


async def pod_restart_response(body: dict[str, Any]) -> web.Response:
    """What ``POST pod/restart`` answers for *body*, past its caller and enablement gates."""
    name, err = _clean_name(body.get("worktree"))
    if err is not None:
        return err
    limits, err = _clean_limits(body)
    if err is not None:
        return err
    refused = _host_refusal(body.get("host"))
    if refused is not None:
        return refused
    if not hosts_seam.is_local(body.get("host")):
        return await _remote_restart(body, name)
    if IS_WINDOWS:
        # `pod restart` cannot keep a Windows pod's home, and the only Windows
        # restart there is (the dashboard button's down-then-up) deletes it. This
        # tool promises the home is kept, so it refuses before any pod work.
        return web.json_response(
            {
                "ok": False,
                "code": "pod_restart_unsupported",
                "error": (
                    "pod_restart is not supported on Windows: a Windows pod cannot "
                    "restart and keep its data directory. Nothing was stopped. Use "
                    "pod_down then pod_up to restart it with a fresh one."
                ),
            },
            status=409,
        )
    return await _restart_response(name, limits)


async def page_pod_restart_response(body: dict[str, Any]) -> web.Response:
    """What the fleet row's Restart answers for *body*, past its caller and enablement gates.

    The same restart as :func:`pod_restart_response`, but for the owner's button, so on
    Windows it is the button's down-then-up (``worktree_ops_pods._pod_restart``), which
    reclaims the pod's home, instead of the agent tool's refusal.
    """
    name, err = _clean_name(body.get("worktree"))
    if err is not None:
        return err
    limits, err = _clean_limits(body)
    if err is not None:
        return err
    refused = _host_refusal(body.get("host"))
    if refused is not None:
        return refused
    if not hosts_seam.is_local(body.get("host")):
        return await _remote_restart(body, name)
    return await _restart_response(name, limits)


async def _remote_restart(body: dict[str, Any], name: str) -> web.Response:
    refused = _remote_options_refusal(body, ("memory", "cpu"))
    if refused is not None:
        return refused
    return await _remote(remote_pods.verb(body["host"].strip(), name, "restart"))


async def _restart_response(name: str, limits: dict[str, Any]) -> web.Response:
    """Restart pod *name* with *limits* and answer the handle or the failure."""
    result = await _run_op(functools.partial(_ops()._pod_restart, name, **limits))
    refusal = _repo_refusal(result)
    if refusal is not None:
        return refusal
    _audit(
        "pod_restart",
        name,
        "granted" if result.get("ok") else "failed",
        error=str(result.get("error") or ""),
    )
    if not result.get("ok"):
        return _op_failure(result, "pod_restart_failed")
    return web.json_response(result)


@_machine_only
@_require_enabled
async def handle_pod_down(request: web.Request) -> web.Response:
    """POST /api/apps/dev-fleet/pod/down -- stop a pod and reclaim its HOME."""
    body, err = await _body(request)
    if err is not None:
        return err
    return await pod_down_response(body)


async def pod_down_response(body: dict[str, Any]) -> web.Response:
    """What ``POST pod/down`` answers for *body*, past its caller and enablement gates."""
    name, err = _clean_name(body.get("worktree"))
    if err is not None:
        return err
    refused = _host_refusal(body.get("host"))
    if refused is not None:
        return refused
    if not hosts_seam.is_local(body.get("host")):
        # Core's ``down`` also closes the pod's open link, if any.
        return await _remote(remote_pods.verb(body["host"].strip(), name, "down"))
    result = await _run_op(functools.partial(_ops()._pod_down, name))
    refusal = _repo_refusal(result)
    if refusal is not None:
        return refusal
    _audit(
        "pod_down",
        name,
        "granted" if result.get("ok") else "failed",
        error=str(result.get("error") or ""),
    )
    if not result.get("ok"):
        return _op_failure(result, "pod_down_failed")
    return web.json_response(result)


@_machine_only
@_require_enabled
async def handle_pod_status(request: web.Request) -> web.Response:
    """GET /api/apps/dev-fleet/pod/status?worktree=<name> -- one pod's state."""
    return await pod_status_response(request.query.get("worktree"), request.query.get("host"))


async def pod_status_response(worktree: Any, host: Any = None) -> web.Response:
    """What ``GET pod/status`` answers for *worktree*, past its caller and enablement gates."""
    name, err = _clean_name(worktree)
    if err is not None:
        return err
    refused = _host_refusal(host)
    if refused is not None:
        return refused
    if not hosts_seam.is_local(host):
        return await _remote(remote_pods.verb(str(host).strip(), name, "status"))
    result = await _run_op(functools.partial(_ops()._pod_status, name))
    refusal = _repo_refusal(result)
    if refusal is not None:
        return refusal
    if not result.get("ok"):
        return web.json_response(
            {"ok": False, "code": "pod_status_failed", "error": _error_text(result)}, status=409
        )
    return web.json_response(result)


@_machine_only
@_require_enabled
async def handle_pod_list(request: web.Request) -> web.Response:
    """GET /api/apps/dev-fleet/pod/list -- every pod active on this host."""
    return await pod_list_response(request.query.get("host"))


async def pod_list_response(host: Any = None) -> web.Response:
    """What ``GET pod/list`` answers, past its caller and enablement gates."""
    refused = _host_refusal(host)
    if refused is not None:
        return refused
    if not hosts_seam.is_local(host):
        return await _remote(_remote_host_pods(str(host).strip()))
    result = await _run_op(_ops()._pod_ls)
    refusal = _repo_refusal(result)
    if refusal is not None:
        return refusal
    if not result.get("ok"):
        return web.json_response(
            {"ok": False, "code": "pod_list_failed", "error": _error_text(result)}, status=409
        )
    # Every other host's pods, by name, after this computer's. A failed read of them
    # is named, never a failure of the local list.
    try:
        remote = await remote_pods.listing()
        result = {**result, "remote": remote}
    except hosts_seam.HostCallError as exc:
        result = {**result, "remote": [], "remote_error": exc.text}
    return web.json_response(result)


async def _remote_host_pods(job_id: str) -> dict[str, Any]:
    """The pods Dev Fleet runs on host *job_id*, each with its state (one call each)."""
    pods = []
    for row in await remote_pods.listing():
        if row["host"] != job_id:
            continue
        try:
            state = await remote_pods.verb(job_id, row["name"], "status")
        except hosts_seam.HostCallError as exc:
            state = {"name": row["name"], "status": "unknown", "error": exc.text}
        pods.append({**state, "host": job_id, "host_name": row["host_name"]})
    return {"ok": True, "host": job_id, "pods": pods}


#: Longest method name ``pod_api`` accepts; the seam itself names the methods it sends.
_MAX_POD_API_METHOD = 16

#: Longest request path ``pod_api`` accepts.
_MAX_POD_API_PATH = 2048

#: Longest write body ``pod_api`` accepts, as the tool declares it.
_MAX_POD_API_BODY = 65536


def _pod_api_refusal(code: str, error: str) -> web.Response:
    return web.json_response({"ok": False, "code": code, "error": error}, status=400)


async def pod_api_response(body: dict[str, Any]) -> web.Response:
    """What a ``pod_api`` call answers for *body*, past its caller and enablement gates.

    One request through the gateway's ``ctx.pods.api`` (``worktree_ops._pod_api``): the
    gateway mints the pod's credential, spends it on that one request and scrubs it
    from the answer, so the agent never holds it. The seam sends a read as ``GET`` and
    a write (``POST``, ``PUT``, ``PATCH``, ``DELETE``) as named with *body*'s ``body``
    text, refuses a route that mints or returns a credential or that only the
    pod's owner may read, and writes one Security Event Log row per call. Its refusal
    is answered as ``pod_api_<code>``, with the status :mod:`pods_seam` gives it, and a
    call that did not complete as ``pod_api_failed``.
    """
    name, err = _clean_name(body.get("worktree"))
    if err is not None:
        return err
    method = body.get("method")
    if not isinstance(method, str) or not method or len(method) > _MAX_POD_API_METHOD:
        return _pod_api_refusal(
            "invalid_method", "'method' must be GET, HEAD, POST, PUT, PATCH or DELETE"
        )
    path = body.get("path")
    if not isinstance(path, str) or not path.strip() or len(path) > _MAX_POD_API_PATH:
        return _pod_api_refusal(
            "invalid_path", f"'path' must be a non-empty string of at most {_MAX_POD_API_PATH}"
        )
    payload = body.get("body")
    if payload is not None and (
        not isinstance(payload, str) or len(payload) > _MAX_POD_API_BODY
    ):
        return _pod_api_refusal(
            "invalid_body", f"'body' must be JSON text of at most {_MAX_POD_API_BODY}"
        )
    refused = _host_refusal(body.get("host"))
    if refused is not None:
        return refused
    if not hosts_seam.is_local(body.get("host")):
        if method.upper() not in ("GET", "HEAD") or payload is not None:
            return _pod_api_refusal(
                "invalid_method", "A pod on another host is read with GET or HEAD only"
            )
        return await _remote_api(body["host"].strip(), name, method, path)
    result = await _run_op(functools.partial(_ops()._pod_api, name, method, path, payload))
    refusal = _repo_refusal(result)
    if refusal is not None:
        return refusal
    if not result.get("ok"):
        code = result.get("refused")
        if isinstance(code, str) and code != pods_seam.POD_FAILED:
            return web.json_response(
                {"ok": False, "code": f"pod_api_{code}", "error": _error_text(result)},
                status=pods_seam.status(code),
            )
        return web.json_response(
            {"ok": False, "code": "pod_api_failed", "error": _error_text(result)}, status=409
        )
    return web.json_response(
        {
            "ok": True,
            "status": result.get("status"),
            "method": method,
            "path": path,
            "body": result.get("body", ""),
        }
    )


async def _remote_api(job_id: str, name: str, method: str, path: str) -> web.Response:
    """``pod_api`` on host *job_id*: the answer in the local shape, or the seam's refusal."""
    try:
        answer = await remote_pods.api(job_id, name, method, path)
    except hosts_seam.HostCallError as exc:
        return web.json_response(
            {"ok": False, "code": f"pod_api_{exc.code}", "error": exc.text},
            status=hosts_seam.status(exc.code),
        )
    return web.json_response(
        {
            "ok": True,
            "host": job_id,
            "status": answer["status"],
            "method": method,
            "path": path,
            "body": answer["body"],
        }
    )


async def pod_provision_start_response(body: dict[str, Any]) -> web.Response:
    """Start provisioning a worktree (venv + SPA build) in the background.

    The Dev Fleet page's own Provision run (``worktree_ops._pod_provision``), started
    here in the gateway and answered at once with its run id: the build takes
    minutes, longer than one tool call should be held, so its progress is read
    with :func:`pod_provision_status_response`.
    """
    name, err = _clean_name(body.get("worktree"))
    if err is not None:
        return err
    refused = _host_refusal(body.get("host"))
    if refused is not None:
        return refused
    if not hosts_seam.is_local(body.get("host")):
        return _remote_provision()
    result = await _run_op(functools.partial(_ops()._pod_provision, name))
    refusal = _repo_refusal(result)
    if refusal is not None:
        return refusal
    _audit(
        "pod_provision",
        name,
        "granted" if result.get("ok") else "failed",
        error=str(result.get("error") or ""),
    )
    if not result.get("ok"):
        # A run already in flight is named, so the caller can follow it instead.
        running = result.get("run_id")
        suffix = f" (run_id: {running})" if isinstance(running, str) else ""
        return web.json_response(
            {"ok": False, "code": "pod_provision_failed", "error": _error_text(result) + suffix},
            status=409,
        )
    return web.json_response({"ok": True, "run_id": result["run_id"]})


async def pod_provision_status_response(body: dict[str, Any]) -> web.Response:
    """The state of the provision run *run_id* for *worktree*: running or how it ended.

    Only the run this gateway started for that worktree answers, so a run id from
    another worktree or another process reads as unknown.
    """
    name, err = _clean_name(body.get("worktree"))
    if err is not None:
        return err
    refused = _host_refusal(body.get("host"))
    if refused is not None:
        return refused
    if not hosts_seam.is_local(body.get("host")):
        return _remote_provision()
    run_id = body.get("run_id")
    if not isinstance(run_id, str) or not run_id or len(run_id) > 64:
        return web.json_response(
            {"ok": False, "code": "invalid_run_id", "error": "'run_id' must name a provision run"},
            status=400,
        )
    snap = await _ops()._pod_provision_status(name, run_id)
    if snap is None:
        return web.json_response(
            {
                "ok": False,
                "code": "unknown_run",
                "error": (
                    f"no provision run {run_id!r} for {name!r} in this gateway; "
                    "start one with pod_provision_start"
                ),
            },
            status=404,
        )
    return web.json_response({"ok": True, "run_id": run_id, **snap})


def register_routes(app: web.Application) -> None:
    """Register the agent-facing pod routes on the gateway's aiohttp app.

    Single-argument signature with hardcoded paths, matching every other builtin
    (the call site in ``dashboard/routes/system.py`` passes only ``app``).

    Each path here is also named in ``server._STRICT_INTERNAL_API_PATHS``. That
    table is exact-or-prefix, so ``/api/apps/dev-fleet/pod`` is deliberately NOT
    listed as a prefix: a future route under it must be admitted on purpose rather
    than inherit the internal-secret grant by sitting in the same directory.
    """
    app.router.add_post(f"{API_PREFIX}/pod/up", handle_pod_up)
    app.router.add_post(f"{API_PREFIX}/pod/restart", handle_pod_restart)
    app.router.add_post(f"{API_PREFIX}/pod/down", handle_pod_down)
    app.router.add_get(f"{API_PREFIX}/pod/status", handle_pod_status)
    app.router.add_get(f"{API_PREFIX}/pod/list", handle_pod_list)
