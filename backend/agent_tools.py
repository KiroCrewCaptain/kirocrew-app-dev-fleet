"""Dev Fleet's agent tools, served from the gateway through the manifest ``agentTools`` seam.

``app.json`` declares pod tools under the namespace ``pod``, including the five
lifecycle tools, so they keep the names agents,
skills and policies already know. ``kirocrew-core`` lists them and forwards each call
to ``POST /api/app-tools/call``, which hands it to the ONE route registered here,
``POST /api/apps/dev-fleet/agent-tools``. This app has a backend process too, but that
process is sandboxed: it cannot reach the systemd user bus a pod verb needs, and a
pod refuses a token minted from inside it. So the route is registered in the gateway
(``backend.hooks.routes``, through ``gateway_hooks.py``), and the seam serves a tool from
an app's own gateway route whenever the app registered one at the declared route.

Each tool calls the same verb ``agent_pod_api`` serves on its own routes, and formats
the answer the model reads exactly as the core tool these replaced did. The verb's
response is first read the way the core's gateway client read it (a refusal becomes
``{"error", "code"}`` with its message scrubbed), so a refusal reads the same too.

The tools are declared ``result: "text"``, and each answer is the text the core tool
rendered, scrubbed here where the core tool scrubbed it, by the app context's outbound
pass (``_host.scrub``). The core redacts it again as it relays it. No answer carries a
credential: a pod start hands back the pod's address and no token, and ``pod_api``
reads go through the gateway's ``ctx.pods`` seam, which keeps the pod's token to itself.
"""

from __future__ import annotations

import json
import re
import time
from typing import Any

from aiohttp import web

from . import (
    agent_pod_api, cli_text, fleet_tool, grant_card, hosts_attach, hosts_seam, owner_actions, pod_cli,
    pod_sign_in, remote_pods, source_pods,
)
from ._host import scrub as redact

#: The route ``app.json`` names in ``agentTools.route``, relative to the app's namespace.
TOOL_ROUTE = "/agent-tools"

#: A refusal's ``code`` survives only in this shape, as the gateway client keeps it.
_CODE_RE = re.compile(r"[a-z0-9_.-]{1,64}")


def _client_view(resp: web.Response) -> dict[str, Any]:
    """*resp* as the core's gateway client handed it to the tool it served.

    A 2xx answer is its JSON body. A refusal is ``{"error": <message>}`` plus its
    ``code`` when that is identifier-shaped, with the message scrubbed of exfiltration
    URLs and credentials, as ``mcp_core_parts.gateway._http_error_body`` does, by the
    outbound pass, which runs those two passes and then the active policy's own.
    """
    raw = resp.body.decode("utf-8", "replace") if isinstance(resp.body, bytes) else ""
    try:
        parsed: Any = json.loads(raw) if raw else {}
    except ValueError:
        parsed = None
    if resp.status < 400:
        return parsed if isinstance(parsed, dict) else {}
    message = raw or f"HTTP {resp.status}"
    code = ""
    if isinstance(parsed, dict) and "error" in parsed:
        message = str(parsed["error"])
        raw_code = parsed.get("code")
        if isinstance(raw_code, str) and _CODE_RE.fullmatch(raw_code):
            code = raw_code
    out: dict[str, Any] = {"error": redact(message)}
    if code:
        out["code"] = code
    return out


#: Refusals about which checkout the app acts on; the tool says where that is changed.
_CHECKOUT_CODES = frozenset({"repo_unavailable", "checkout_mismatch", "own_source_checkout"})
#: Where the checkout is changed: by the owner, on the page or after their yes in a chat.
CHECKOUT_CHANGED_ON_PAGE = (
    "The owner chooses the checkout on the Dev Fleet page (Change, beside the checkout "
    "path), or pod_fleet action=choose_checkout asks them in this chat."
)


def _pod_failure(payload: dict[str, Any], verb: str) -> str | None:
    """The error line for a refused pod call, or None when it succeeded.

    Two failure shapes arrive here and both must read as errors: a refusal read by
    :func:`_client_view` as ``{"error": ..., "code": ...}``, and an answer that is not
    ``ok``. Reporting only the first would let a refused pod boot read as a success
    with no handle in it.
    """
    if payload.get("error") and not payload.get("ok"):
        _code = payload.get("code")
        _suffix = f" [{_code}]" if _code else ""
        # The whole reason, minus the logger records a CLI wrote on the way.
        _why = cli_text.relayed(str(payload["error"]), "it gave no reason beyond its log records")
        if _code in _CHECKOUT_CODES:
            _why += " " + CHECKOUT_CHANGED_ON_PAGE
        return f"Error: {verb} failed{_suffix}: {redact(_why)}"
    if not payload.get("ok"):
        return f"Error: {verb} returned no result: {redact(json.dumps(payload, default=str))}"
    return None


def _answer(text: str) -> dict[str, Any]:
    """The wire answer for *text*: ``{"text": <str>}``."""
    return {"text": text}


def _pod_limit_body(args: dict[str, Any]) -> dict[str, str]:
    """The optional ``memory`` / ``cpu`` fields a pod start forwards."""
    return {k: args[k] for k in ("memory", "cpu") if args.get(k)}


#: What a pod tool says once on a host whose pods are detached processes (no systemd).
NOT_ENFORCED_TEXT = (
    "This host has no systemd, so pods run as detached processes: memory, CPU and task "
    "limits are not enforced, and a pod that crashes stays down until pod_up starts it again."
)


def _ceilings(row: dict[str, Any]) -> str:
    """`` memory=… cpu=…`` for a pod whose backend enforces them, else ``""``.

    A detached pod's ceilings are recorded but nothing enforces them, so they are not
    shown as if they held (``pod_cli.limits_not_enforced``).
    """
    if pod_cli.limits_not_enforced(row):
        return ""
    if row.get("memory") or row.get("cpu"):
        return f" memory={row.get('memory')} cpu={row.get('cpu')}"
    return ""


def _pod_start_reply(args: dict[str, Any], _pu_resp: dict[str, Any], verb: str) -> dict[str, Any]:
    """The answer for a pod that ``up`` or ``restart`` brought up: its prose handle.

    The handle names the pod's address and no credential. The agent reads and writes the
    pod's API through ``pod_api``, and the owner opens a signed-in pod from its Dev Fleet
    card.
    """
    _pu_worktree = args["worktree"]
    _pu_err = _pod_failure(_pu_resp, f"pod {verb} {_pu_worktree!r}")
    if _pu_err:
        return _answer(_pu_err)
    _pu_port = _pu_resp.get("port")
    _pu_base = _pu_resp.get("base_url") or (f"http://127.0.0.1:{_pu_port}" if _pu_port else "")
    # A pod that already ran was left running: settings given now wait for its restart.
    _pu_recorded = _pu_resp.get("code") == "recorded_for_next_boot"
    if verb == "restart":
        _pu_state = "restarted with its data kept"
    elif _pu_recorded or _pu_resp.get("code") == "already_running":
        _pu_state = "already up"
    else:
        _pu_state = "up"
    _pu_lines = [
        f"Pod `{_pu_worktree}` is {_pu_state} on port {_pu_port}.",
        f"base_url: {_pu_base}",
    ]
    if _pu_resp.get("notice"):
        _pu_lines.append(f"note: {_pu_resp['notice']}")
    if _pu_resp.get("checkout"):
        _pu_lines.append(f"checkout: {_pu_resp['checkout']}")
    if pod_cli.limits_not_enforced(_pu_resp):
        _pu_lines.append(NOT_ENFORCED_TEXT)
    elif not _pu_recorded and (_pu_resp.get("memory") or _pu_resp.get("cpu")):
        _pu_lines.append(f"limits: memory={_pu_resp.get('memory')} cpu={_pu_resp.get('cpu')}")
    _pu_lines.append(
        "Read and drive its API with pod_api (GET and HEAD to read; POST, PUT, PATCH and "
        "DELETE to turn on YOLO, open a chat or send it a message). The owner opens a "
        "signed-in pod from its Dev Fleet card."
    )
    _pu_lines.append(f"Stop it with pod_down when you are done: {_pu_worktree}")
    return _answer("\n".join(_pu_lines))


# ── pods on another host (``remote_pods``, the ``hosts.pod`` App Kit level) ──


def _remote(args: dict[str, Any]) -> str | None:
    """The host a pod call names, or None for this computer."""
    host = args.get("host")
    return None if hosts_seam.is_local(host) else str(host).strip()


def _remote_failure(payload: dict[str, Any], verb: str, worktree: str, host: str) -> str | None:
    return _pod_failure(payload, f"{verb} {worktree!r} on host {host}")


async def _remote_pod_up(args: dict[str, Any], host: str) -> dict[str, Any]:
    body: dict[str, Any] = {"worktree": args["worktree"], "host": host}
    for key in ("memory", "cpu", "env", "sign_in"):
        if args.get(key):
            body[key] = args[key]
    resp = _client_view(await agent_pod_api.pod_up_response(body))
    err = _remote_failure(resp, "pod up", args["worktree"], host)
    if err:
        return _answer(err)
    if resp.get("outcome") == "already_running":
        # One line: the pod runs that commit; nothing was sent, nothing restarted.
        lines = [f"Pod `{args['worktree']}` on host {host} is already up: {remote_pods.send_line(resp)}."]
        if resp.get("status"):
            # The pod's state as Kiro Crew read it on the host for this answer.
            lines.append(
                f"status={resp['status']}"
                + (f" port={resp['port']}" if resp.get("port") else "")
                + (f" health={resp['health']}" if resp.get("health") is not None else "")
            )
    else:
        lines = [
            f"Pod `{args['worktree']}` is starting on host {host}: {remote_pods.send_line(resp)}. "
            f"Phase: {resp.get('phase')}.",
            "The host builds the pod (venv and SPA) now, which takes several minutes. Follow "
            f"it with pod_status worktree={args['worktree']} host={host} until its phase reads "
            "up (or failed: then read pod_status for the error).",
        ]
        if resp.get("outcome") == "rebuilding":
            lines.insert(1, f"It ran {(resp.get('previous_commit') or 'another commit')[:12]} and is rebuilt on this one.")
    _fb = resp.get("fetch_bases")
    if _fb in ("fetched", "partly", "not_fetched"):
        lines.append(
            {
                "fetched": "Missing earlier file versions: fetched first, as the owner agreed for this checkout.",
                "partly": "Missing earlier file versions: fetched as the owner agreed, but some are still missing.",
                "not_fetched": "Missing earlier file versions: not fetched (the note says why), though the owner agreed.",
            }[_fb]
        )
    note_line = ""
    if resp.get("pack_note"):
        # Scrubbed once already, keeping its command's object ids (``remote_pods.scrub_note``);
        # a second whole pass here would mask them again.
        note_line = f"The commits went as a whole pack: {resp['pack_note']}"
        lines.append(note_line)
        if _fb == "off":
            lines.append(
                "Fetching those versions first makes the next send small; pod_fleet "
                "action=fetch_bases on=true asks the owner to turn that on."
            )
        elif _fb == "unsupported":
            lines.append(
                "This Kiro Crew cannot fetch those versions before a send, so each send "
                "goes whole until Kiro Crew is updated; there is nothing to turn on."
            )
    if resp.get("sign_in_note"):
        # Kiro Crew's own sentence for the pod's sign-in on an attached host.
        lines.append(f"Sign-in: {resp['sign_in_note']}")
        if resp.get("sign_in_code") == "pod_key_not_acknowledged":
            lines.append(f"pod_host_ls action=check acknowledged=true job_id={host} asks the owner for it.")
    if resp.get("dirty"):
        lines.append(
            "The worktree has uncommitted changes. They were NOT shipped: the pod runs "
            "HEAD. Commit them and call pod_up again to ship them."
        )
    lines.append(
        f"Read its API with pod_api and host={host}. Stop it with pod_down when you are done."
    )
    return _answer("\n".join(line if note_line and line is note_line else redact(line) for line in lines))


#: How many of a failed remote pod's log lines a pod_status answer carries.
_LOG_TAIL_LINES = 20


async def _remote_pod_state(args: dict[str, Any], host: str, verb: str) -> dict[str, Any]:
    worktree = args["worktree"]
    if verb == "restart":
        resp = _client_view(
            await agent_pod_api.pod_restart_response(
                {"worktree": worktree, "host": host, **_pod_limit_body(args)}
            )
        )
    else:
        resp = _client_view(await agent_pod_api.pod_status_response(worktree, host))
    err = _remote_failure(resp, f"pod {verb}", worktree, host)
    if err:
        return _answer(err)
    head = (
        f"Pod `{worktree}` on host {host}: {resp.get('status') or 'unknown'} "
        f"health={resp.get('health')}"
    )
    if resp.get("phase"):
        head += f" phase={resp.get('phase')}"
    if resp.get("commit"):
        head += f" commit={str(resp.get('commit'))[:12]}"
    # How the pod on the host is signed in, as its own ``pod status --json`` says (core
    # passes it through), the same words as a pod on this computer.
    if isinstance(resp.get("sign_in"), str) and resp.get("sign_in"):
        head += f" sign_in={resp['sign_in']}"
    lines = [head]
    _rs_problem = pod_sign_in.problem_text(resp.get("sign_in_problem"))
    if _rs_problem:
        lines.append(_rs_problem)
    if resp.get("sign_in_note"):
        # Kiro Crew's sentence for the pod's sign-in on an attached host, and why its key did not arrive.
        lines.append(f"Sign-in: {resp['sign_in_note']}")
    if resp.get("key_error"):
        lines.append(f"The pods' Kiro API key did not arrive [{resp['key_error']}]: the pod starts signed out.")
    _rs_mins = int(resp.get("phase_secs") or 0) // 60
    if resp.get("failed"):
        lines.append(
            f"It failed on the host ({resp.get('phase')})"
            + (f": {resp['error']}" if resp.get("error") else ".")
        )
        tail = [ln for ln in str(resp.get("log_tail") or "").splitlines() if ln.strip()][-_LOG_TAIL_LINES:]
        if tail:
            lines.append("The host job's last log lines:\n" + "\n".join(tail))
    elif resp.get("stuck"):
        lines.append(
            f"It may be stuck: its phase has read {resp.get('phase')} for {_rs_mins} min"
            + (
                " and the host's job is not running."
                if resp.get("stuck_reason") == "job_not_running"
                else " with no change."
            )
            + " Call pod_status again to see whether it moves; pod_fleet action=logs with the host "
            "reads the host's job log. pod_down stops it."
        )
    elif resp.get("in_flight"):
        lines.append(
            f"Still on its way up ({_rs_mins} min in this phase so far): call pod_status again in a minute."
        )
    if resp.get("error") and not resp.get("failed"):
        lines.append(f"error: {resp['error']}")
    return _answer(redact("\n".join(lines)))


async def _remote_pod_down(args: dict[str, Any], host: str) -> dict[str, Any]:
    worktree = args["worktree"]
    resp = _client_view(await agent_pod_api.pod_down_response({"worktree": worktree, "host": host}))
    err = _remote_failure(resp, "pod down", worktree, host)
    if err:
        return _answer(err)
    return _answer(
        f"Pod `{worktree}` on host {host} is stopped ({resp.get('outcome') or 'done'}); "
        "its open link, if any, is closed. The host itself keeps running: remove it with "
        "pod_host_rm."
    )


async def pod_up(args: dict[str, Any]) -> dict[str, Any]:
    _pu_host = _remote(args)
    if _pu_host:
        return await _remote_pod_up(args, _pu_host)
    body = {"worktree": args["worktree"], **_pod_limit_body(args)}
    if args.get("env"):
        body["env"] = args["env"]
    if args.get("sign_in"):
        body["sign_in"] = args["sign_in"]
    resp = await agent_pod_api.pod_up_response(body)
    return _pod_start_reply(args, _client_view(resp), "up")


async def pod_restart(args: dict[str, Any]) -> dict[str, Any]:
    _pr_host = _remote(args)
    if _pr_host:
        return await _remote_pod_state(args, _pr_host, "restart")
    resp = await agent_pod_api.pod_restart_response(
        {"worktree": args["worktree"], **_pod_limit_body(args)}
    )
    return _pod_start_reply(args, _client_view(resp), "restart")


async def pod_down(args: dict[str, Any]) -> dict[str, Any]:
    _pd_host = _remote(args)
    if _pd_host:
        return await _remote_pod_down(args, _pd_host)
    _pd_worktree = args["worktree"]
    resp = await agent_pod_api.pod_down_response({"worktree": _pd_worktree})
    _pd_err = _pod_failure(_client_view(resp), f"pod down {_pd_worktree!r}")
    if _pd_err:
        return _answer(_pd_err)
    return _answer(f"Pod `{_pd_worktree}` is stopped and its data directory reclaimed.")


#: Longest pod reply body ``pod_api`` hands the model. ``app.json`` declares the
#: tool's ``maxResultChars`` above this, so the cut is made here, where it is said.
_POD_API_BODY_CHARS = 50_000


async def pod_api(args: dict[str, Any]) -> dict[str, Any]:
    _pa_worktree = args["worktree"]
    body = {"worktree": _pa_worktree, "method": args.get("method"), "path": args.get("path")}
    _pa_host = _remote(args)
    if _pa_host:
        body["host"] = _pa_host
    if args.get("body") is not None:
        body["body"] = args.get("body")
    _pa_resp = _client_view(await agent_pod_api.pod_api_response(body))
    _pa_where = f" on host {_pa_host}" if _pa_host else ""
    _pa_err = _pod_failure(_pa_resp, f"pod api {_pa_worktree!r}{_pa_where}")
    if _pa_err:
        return _answer(_pa_err)
    _pa_body = _pa_resp.get("body")
    _pa_status = _pa_resp.get("status")
    if not isinstance(_pa_status, int) or isinstance(_pa_status, bool) or not 100 <= _pa_status <= 599:
        # No HTTP status (core answered 0, or nothing) is not the pod's answer: the read
        # itself did not complete, and says nothing about whether the pod is up.
        _pa_state = f"pod_status worktree={_pa_worktree}" + (f" host={_pa_host}" if _pa_host else "")
        return _answer(redact(
            f"Error: pod api {_pa_worktree!r}{_pa_where} failed [read_failed]: the read of "
            f"{_pa_resp.get('method')} {_pa_resp.get('path')} did not complete (no HTTP status"
            + (", no body" if not _pa_body else "")
            + "), so this says nothing about the pod. Do not report it as the pod's answer. "
            f"The pod's state is in {_pa_state}."
        ))
    if _pa_resp.get("method") == "HEAD":
        # A HEAD answers the status and no body.
        return _answer(redact(
            f"Pod `{_pa_worktree}`{_pa_where} answered HEAD {_pa_resp.get('path')}: HTTP {_pa_status} (HEAD: no body)"
        ))
    _pa_text = _pa_body if isinstance(_pa_body, str) else json.dumps(_pa_body, default=str)
    # Redact before cutting so credentials split at the boundary cannot leak.
    _pa_text = redact(_pa_text)
    _pa_cut = ""
    if len(_pa_text) > _POD_API_BODY_CHARS:
        _pa_cut = f"\n[body cut at {_POD_API_BODY_CHARS} of {len(_pa_text)} characters]"
        _pa_text = _pa_text[:_POD_API_BODY_CHARS]
    _pa_header = redact(
        f"Pod `{_pa_worktree}`{_pa_where} answered {_pa_resp.get('method')} {_pa_resp.get('path')}: "
        f"HTTP {_pa_resp.get('status')}"
    )
    return _answer(f"{_pa_header}\n{_pa_text}{_pa_cut}")


async def pod_provision_start(args: dict[str, Any]) -> dict[str, Any]:
    _pv_worktree = args["worktree"]
    _pv_body: dict[str, Any] = {"worktree": _pv_worktree}
    if _remote(args):
        _pv_body["host"] = _remote(args)
    _pv_resp = _client_view(await agent_pod_api.pod_provision_start_response(_pv_body))
    _pv_err = _pod_failure(_pv_resp, f"pod provision {_pv_worktree!r}")
    if _pv_err:
        return _answer(_pv_err)
    return _answer(
        redact(
            f"Provisioning `{_pv_worktree}` started (venv and SPA build; usually several "
            f"minutes). run_id: {_pv_resp.get('run_id')}\n"
            "Check it with pod_provision_status; call pod_up once it reports done."
        )
    )


async def pod_provision_status(args: dict[str, Any]) -> dict[str, Any]:
    _pq_worktree = args["worktree"]
    _pq_resp = _client_view(
        await agent_pod_api.pod_provision_status_response(
            {"worktree": _pq_worktree, "run_id": args.get("run_id"), "host": args.get("host")}
        )
    )
    _pq_err = _pod_failure(_pq_resp, f"pod provision status {_pq_worktree!r}")
    if _pq_err:
        return _answer(_pq_err)
    _pq_status = _pq_resp.get("status")
    _pq_head = f"Provision run {_pq_resp.get('run_id')} for `{_pq_worktree}`: {_pq_status}"
    if _pq_status != "running":
        _pq_head += f" (exit code {_pq_resp.get('exit_code')})"
    _pq_tail = [str(line) for line in (_pq_resp.get("output") or [])]
    return _answer(redact("\n".join([_pq_head, *_pq_tail])))


async def pod_status(args: dict[str, Any]) -> dict[str, Any]:
    _ps_host = _remote(args)
    if _ps_host:
        return await _remote_pod_state(args, _ps_host, "status")
    _ps_worktree = args["worktree"]
    _ps_resp = _client_view(await agent_pod_api.pod_status_response(_ps_worktree))
    _ps_err = _pod_failure(_ps_resp, f"pod status {_ps_worktree!r}")
    if _ps_err:
        return _answer(_ps_err)
    _ps_limits = _ceilings(_ps_resp)
    # The state as the CLI names it: a value this app does not know is shown as is.
    _ps_text = (
        f"Pod `{_ps_resp.get('name') or _ps_worktree}`: "
        f"{_ps_resp.get('status') or 'unknown'} "
        f"port={_ps_resp.get('port')} health={_ps_resp.get('health')}{_ps_limits}"
        # ``pod status --json`` names the sign-in the last boot applied (newer Kiro
        # Crew); an older one sends no such field.
        + (f" sign_in={_ps_resp.get('sign_in')}" if _ps_resp.get("sign_in") else "")
        # A detached pod's process as the CLI names it (``running``, ``died`` after a
        # crash, ``none``, ``unknown``); a systemd host's answer has no such field.
        + (f" process={_ps_resp.get('process')}" if _ps_resp.get("process") else "")
    )
    # Why a pod booted signed out (newer Kiro Crew), as one sentence on its own line.
    _ps_problem = pod_sign_in.problem_text(_ps_resp.get("sign_in_problem"))
    if _ps_problem:
        _ps_text += "\n" + _ps_problem
    if pod_cli.limits_not_enforced(_ps_resp):
        _ps_text += "\n" + NOT_ENFORCED_TEXT
    return _answer(redact(_ps_text))


def _remote_ls_lines(resp: dict[str, Any]) -> list[str]:
    """The lines ``pod_ls`` adds for the pods Dev Fleet runs on other hosts."""
    rows = [r for r in resp.get("remote") or [] if isinstance(r, dict)]
    lines = []
    if rows:
        lines.append(f"{len(rows)} pod(s) on other hosts (state: pod_status with the host):")
        for row in rows:
            lines.append(f"  {row.get('name')}  host={row.get('host')} ({row.get('host_name')})")
    if resp.get("remote_error"):
        lines.append(f"Pods on other hosts could not be read: {resp['remote_error']}")
    return lines


async def _remote_pod_ls(host: str) -> dict[str, Any]:
    resp = _client_view(await agent_pod_api.pod_list_response(host))
    err = _pod_failure(resp, f"pod ls on host {host}")
    if err:
        return _answer(err)
    pods = [r for r in resp.get("pods") or [] if isinstance(r, dict)]
    if not pods:
        return _answer(f"No Dev Fleet pods run on host {host}.")
    lines = [f"{len(pods)} pod(s) on host {host}:"]
    for row in pods:
        line = f"  {row.get('name')}  {row.get('status')} health={row.get('health')}"
        if row.get("phase"):
            line += f" phase={row.get('phase')}"
        if row.get("error"):
            line += f" error: {row.get('error')}"
        lines.append(line)
    return _answer(redact("\n".join(lines)))


async def pod_ls(args: dict[str, Any]) -> dict[str, Any]:
    _pl_host = _remote(args)
    if _pl_host:
        return await _remote_pod_ls(_pl_host)
    _pl_resp = _client_view(await agent_pod_api.pod_list_response())
    _pl_err = _pod_failure(_pl_resp, "pod ls")
    if _pl_err:
        return _answer(_pl_err)
    _pl_pods = _pl_resp.get("pods") or []
    _pl_remote = _remote_ls_lines(_pl_resp)
    if not _pl_pods:
        return _answer(redact("\n".join(["No pods are active on this host.", *_pl_remote])))
    _pl_lines = [f"{len(_pl_pods)} pod(s) active:"]
    for _pl_row in _pl_pods:
        if not isinstance(_pl_row, dict):
            continue
        _pl_lines.append(
            f"  {_pl_row.get('name')}  port={_pl_row.get('port')} "
            f"health={_pl_row.get('health')}" + _ceilings(_pl_row)
        )
    if pod_cli.limits_not_enforced(None):
        _pl_lines.append(NOT_ENFORCED_TEXT)
    return _answer(redact("\n".join([*_pl_lines, *_pl_remote])))


def _when(epoch: float) -> str:
    """*epoch* as a UTC time the model reads unambiguously, or ``""`` when unset."""
    if epoch <= 0:
        return ""
    return time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime(epoch))


def _still_runs(host: dict[str, Any]) -> bool:
    """A failed launch whose machine Kiro Crew still counts as live: it runs and bills."""
    return host.get("live") is True or host.get("counts_against_limit") is True


def _not_running(host: dict[str, Any]) -> bool:
    """A launch that failed, was cancelled or made nothing: a record, not a host.

    Not one whose machine still runs (:func:`_still_runs`): that bills until it is removed.
    """
    if host.get("kind") == "local" or host.get("attached") or _still_runs(host):
        return False
    return bool(host.get("created_nothing")) or host.get("status") in ("failed", "cancelled")


def _host_line(host: dict[str, Any], max_pods: int = 0) -> str:
    """One host of ``pod_host_ls``: id, name, where it runs, its state and when it goes."""
    if host.get("kind") == "local":
        return "  local  This computer  online  (pods run here; the default host)"
    if host.get("attached"):
        # The owner's own machine: no size, no region, no lifetime; how pods run there.
        pre = host.get("preflight") or {}
        bits = [f"  {host.get('job_id')}  {host.get('name')}", "attached"]
        if pre.get("driver"):
            bits.append(f"driver={pre['driver']}" + (f" ({pre['driver_reason']})" if pre.get("driver_reason") else ""))
        if pre.get("platform"):
            bits.append(f"platform={pre['platform']}")
        # Kiro Crew's ``can_run_pods`` where it says (the preflight's ``ok`` before that).
        ready = host.get("can_run_pods") if isinstance(host.get("can_run_pods"), bool) else pre.get("ok") is True
        if ready:
            bits.append("ready for pods")
        else:
            bits.append("not ready: " + ((pre.get("missing") or [pre.get("code") or "not checked yet"])[0]))
        if not host.get("host_key_checked", True):
            bits.append("its ssh configuration does not check the host key")
        if host.get("key_remove_pending"):
            # Kiro Crew retries it before the host's next pod call; an up waits for it.
            bits.append("the pods' Kiro API key is still to be removed from it"
                        + (f" ({host['key_remove_error']})" if host.get("key_remove_error") else ""))
        if host.get("pod_names"):
            bits.append("pods: " + ", ".join(host["pod_names"]))
        if max_pods:
            bits.append(f"{len(host.get('pod_names') or [])} of {max_pods} pods")
        return "  ".join(bits)
    state = host.get("status") or "unknown"
    if host.get("awaiting_owner_signin") or state == "awaiting_signin":
        left = int(float(host.get("signin_expires_at") or 0) - time.time())
        state = (
            "waiting for the owner's sign-in (pod_host_ls action=sign_in_code shows the code"
            + (f"; {left} s left" if left > 0 else "")
            + ")"
        )
    if state == "failed" and host.get("created_nothing"):
        # Kiro Crew proved the launch made nothing in the cloud: nothing bills, it counts
        # against no limit, and a removal drops it at once.
        state = (
            "failed, created nothing (nothing bills and it counts against no limit; "
            "pod_host_rm drops it at once)"
        )
    elif state == "failed" and _still_runs(host):
        # The launch failed but left a machine that runs: it bills until it is removed.
        state = "failed, but its machine still runs and bills (takes no pod; remove it with pod_host_rm)"
    elif state == "failed":
        # Core keeps a failed launch listed with its reason until it is removed, or for
        # 24 hours after it ended; it takes no pod call meanwhile.
        state = "failed (takes no pod; remove it with pod_host_rm, or it goes 24 h after it ended)"
    if state == "done":
        state = "online" if host.get("live") else "stopped"
        if host.get("live") and host.get("signin_failed"):
            state = "up, not signed in"
        elif host.get("live") and host.get("signin_lapsed"):
            state = (
                "up, not signed in (nobody approved the code in time; pod_host_ls "
                "action=sign_in_code asks for a new one)"
            )
        elif host.get("live") and host.get("signed_in") is True:
            state = "online, signed in to Kiro"
        elif host.get("live") and host.get("sign_in") == "api_key":
            state = "online, signed in with the saved Kiro API key"
        elif host.get("live"):
            state = "online, not signed in to Kiro"
    if host.get("removing"):
        failures = int(host.get("removal_failures") or 0)
        state = (
            f"removal failed {failures} time(s), Kiro Crew will retry"
            if failures
            else "removing (Kiro Crew is deleting the machine)"
        )
        next_try = float(host.get("removal_next_try_at") or 0)
        if failures and next_try > time.time():
            state += f" (next try about {_when(next_try)})"
        forget_at = float(host.get("forget_allowed_at") or 0)
        if failures and forget_at:
            # Forgetting is the owner's: pod_host_rm forget=true asks them in the chat.
            when = "now" if forget_at <= time.time() else f"from {_when(forget_at)}"
            state += f"; it can be forgotten ({when}: pod_host_rm forget=true asks the owner)"
        if failures and host.get("bills") is not False:
            state += "; it may still bill until it is gone"
    active = next((s for s in host.get("steps") or [] if s.get("state") == "active"), None)
    if host.get("removing"):
        active = None
    parts = [
        f"  {host.get('job_id')}  {host.get('name')}",
        f"{host.get('provider_id')} size={host.get('size_key')} region={host.get('region') or '-'}",
        f"profile={host.get('profile') or '-'}",
        state + (f" ({active.get('label') or active.get('key')})" if active else ""),
    ]
    expires = _when(float(host.get("expires_at") or 0))
    if expires:
        parts.append(f"removed automatically at {expires}")
    if host.get("pod_key_sent") is True:
        parts.append("pods sign in with the pod key it was sent")
    if host.get("pod_names"):
        parts.append("pods: " + ", ".join(host["pod_names"]))
    if max_pods and host.get("carries_pods") is not False:
        parts.append(f"{len(host.get('pod_names') or [])} of {max_pods} pods")
    elif host.get("carries_pods") is False:
        parts.append("its lane carries no pods")
    line = "  ".join(parts)
    if host.get("error"):
        reason = "not signed in because" if host.get("signin_failed") else "error"
        line += f"\n    {reason}: {host['error']}"
    return line


def _limits_line(limits: dict[str, Any] | None) -> str:
    if not limits:
        return "Limits: unknown"
    sizes = ", ".join(limits.get("sizes") or []) or "none"
    return (
        f"Limits: {limits.get('live')} of {limits.get('max_live_per_app')} hosts running; "
        f"each is removed after at most {limits.get('lifetime_hours')} h; sizes: {sizes}"
        + (
            f"; at most {limits.get('max_pods_per_host')} pods a host"
            if limits.get("max_pods_per_host")
            else ""
        )
        + (
            # Attached machines have their own limit, apart from launched hosts.
            f"; attached machines: {limits.get('attached')} of {limits.get('max_attached_per_app')}"
            if limits.get("max_attached_per_app")
            else ""
        )
    )


async def _host_row(job_id: object) -> dict[str, Any] | None:
    try:
        view = await hosts_seam.overview()
    except Exception:  # noqa: BLE001 - the action itself answers what went wrong
        return None
    return next((h for h in view.get("hosts") or [] if h.get("job_id") == job_id), None)


async def _host_check(job_id: str, acknowledged: bool = False) -> dict[str, Any]:
    if not owner_actions.available():
        return _answer(owner_actions.no_seam_text("host.check"))
    row = await _host_row(job_id)
    if row is None or not row.get("attached"):
        return _answer(f"Error: host check failed [not_attached]: {job_id} is not an attached host pod_host_ls lists.")
    if acknowledged:
        # The owner reads Kiro Crew's key sentence for this host before it receives the key.
        return owner_actions.answer("host.check", {"job_id": job_id, "acknowledged": True}, (
            f"Letting host {job_id} receive the pods' Kiro API key asks the owner, with Kiro Crew's "
            "sentence. On done, the next pod_up there carries the key; pod_key_not_used: pods do not "
            "sign in with it. If result.owner_must_read is there, the check ran but someone other than "
            "the machine's owner answered: the key is not acknowledged; show the owner result.notice "
            "and ask again from the owner's own chat."))
    return owner_actions.answer("host.check", {"job_id": job_id}, (
        f"Checking host {job_id} again. On done, result.preflight says whether it can run pods (ok) and "
        "what is missing; a host attached for another app is refused not_this_app."))


async def _host_sign_in_code(job_id: str) -> dict[str, Any]:
    if not owner_actions.available():
        return _answer(owner_actions.no_seam_text("host.sign_in_code"))
    row = await _host_row(job_id)
    if row is None or row.get("attached"):
        return _answer(f"Error: host sign-in failed [unknown_host]: {job_id} is not a launched host pod_host_ls lists.")
    # A code nobody approved in time: Kiro Crew starts a new one (``renew``).
    renew = bool(row.get("signin_lapsed"))
    return owner_actions.answer("host.sign_in_code", {"job_id": job_id, **({"renew": True} if renew else {})}, (
        f"{'Asking host ' + job_id + ' for a new sign-in code' if renew else 'Reading host ' + job_id + chr(39) + 's sign-in code'}. "
        f"On done, the owner opens result.signin.url and enters result.signin.code within about "
        f"{hosts_seam.SIGNIN_WAIT_SECS // 60} minutes; no token is part of it. If result.code is signin_starting, "
        "the new code is not up yet: ask again with action=sign_in_code in a minute."))


def hosts_seam_app() -> str:
    from .app_name import APP_NAME

    return APP_NAME


async def pod_host_ls(args: dict[str, Any]) -> dict[str, Any]:
    _hl_action = args.get("action") or "list"
    if _hl_action in ("check", "sign_in_code"):
        _hl_job = str(args.get("job_id") or "").strip()
        if not _hl_job:
            return _answer(f"Error: host {_hl_action} failed [invalid_argument]: name the host with job_id.")
        if _hl_action == "check":
            return await _host_check(_hl_job, args.get("acknowledged") is True)
        return await _host_sign_in_code(_hl_job)
    _hl = await hosts_seam.overview()
    _hl_max = int((_hl.get("limits") or {}).get("max_pods_per_host") or 0)
    _hl_max = _hl_max if (_hl.get("capabilities") or {}).get("remote_pods") else 0
    # A launch that failed or made nothing is listed apart: it runs nothing and is no host
    # to count, only a record to remove.
    _hl_up = [h for h in _hl["hosts"] if not _not_running(h)]
    _hl_down = [h for h in _hl["hosts"] if _not_running(h)]

    def _line(h: dict[str, Any]) -> str:
        # A host of the last list read, when the list could not be read now.
        stale = "  (last known: the host list could not be read just now)" if h.get("read_failed") else ""
        return _host_line(h, _hl_max) + stale

    _hl_lines = [f"Hosts ({len(_hl_up)}, this computer included):", *(_line(h) for h in _hl_up)]
    if _hl_down:
        _hl_lines += [f"Not running ({len(_hl_down)}: failed or made nothing; remove each with pod_host_rm):",
                      *(_line(h) for h in _hl_down)]
    _hl_gone = _hl.get("unavailable")
    if _hl_gone:
        _hl_lines.append(f"Other hosts: unavailable [{_hl_gone['code']}]: {_hl_gone['error']}")
        return _answer(redact("\n".join(_hl_lines)))
    _hl_limits = _hl.get("limits") or {}
    _hl_lines.append(
        "Providers you may launch on: "
        + ("; ".join(_provider_line(p, _hl_limits) for p in _hl["providers"]) or "none")
    )
    _hl_lines.append(_limits_line(_hl.get("limits")))
    if any(p.get("profile", {}).get("kind") == "aws_profile" for p in _hl["providers"]):
        try:
            _hl_names = [
                p["name"] + (" (default)" if p.get("default") else "")
                for p in await hosts_seam.registered_profiles()
            ]
            _hl_lines.append(
                "AWS profiles registered: " + (", ".join(_hl_names) if _hl_names else "none")
            )
        except hosts_seam.HostCallError as exc:
            _hl_lines.append(f"AWS profiles: unreadable: {exc.text}")
    _hl_caps = _hl.get("capabilities") or {}
    if _hl_caps.get("remote_pods"):
        _hl_lines.append(
            "Start a pod on an online host with pod_up worktree=<name> host=<job_id>: it ships "
            "the worktree's HEAD and builds it there (several minutes; follow with pod_status)."
        )
    else:
        _hl_lines.append(
            "Pods run on this computer only: pods on another host need a newer Kiro Crew."
        )
    _hl_keyed = [
        p["id"] for p in _hl["providers"] if p.get("api_key_sign_in") and _hl_limits.get("has_saved_key")
    ]
    if _hl_keyed:
        _hl_lines.append(
            f"pod_host_add sign_in=api_key signs a new host on {', '.join(_hl_keyed)} in with "
            "this computer's saved Kiro API key; left out, the host is not signed in."
            + (
                " Pods on it sign in too: pods here use a saved Kiro API key, and it goes along."
                if _hl_limits.get("has_saved_pod_key") is True
                else " Pods on it are not signed in by it: pods here do not use a saved Kiro API key."
                if _hl_limits.get("has_saved_pod_key") is False
                else ""
            )
        )
    elif _hl_caps.get("api_key_sign_in") and any(p.get("api_key_sign_in") for p in _hl["providers"]):
        _hl_lines.append(
            "No Kiro API key is saved on this computer, so a new host is not signed in; the "
            "owner saves one in Settings, Kiro account."
        )
    return _answer(redact("\n".join(_hl_lines)))


def _provider_line(provider: dict[str, Any], limits: dict[str, Any]) -> str:
    """One provider of ``pod_host_ls``: its id, label, its lane facts and what its ``profile`` is."""
    if provider.get("attach"):
        return (
            f"{provider['id']} ({provider['label']}): existing machines; attach one with pod_host_add "
            f"destination=<alias or user@host> provider={provider['id']} (the owner is asked)"
        )
    need = provider.get("profile") or {}
    facts = [
        "its hosts carry pods" if provider.get("carries_pods") else "its hosts carry no pods",
        "billed" if provider.get("bills", True) else "not billed",
    ]
    sizes = provider.get("sizes")
    if isinstance(sizes, list) and sizes != list(limits.get("sizes") or []):
        # A lane that takes fewer sizes than the owner allows names its own.
        facts.append("sizes " + (", ".join(sizes) or "none"))
    line = f"{provider['id']} ({provider['label']}; {', '.join(facts)})"
    if need.get("kind") == "name":
        room = need.get("max_chars")
        if room == 0:
            return line + ": no machine name fits this lane, so it cannot launch now"
        return (
            line
            + f": profile is a machine name; Kiro Crew puts '{need.get('prefix')}' before it"
            + (f", at most {room} characters" if isinstance(room, int) else "")
            + f", and the whole name must match {need.get('rule')}"
        )
    return line + ": profile is one of the AWS profiles below"


def _launch_body(args: dict[str, Any]) -> dict[str, Any]:
    """``pod_host_add``'s arguments as the launch body ``hosts_seam.launch`` reads."""
    return {
        "provider_id": args.get("provider"),
        "profile": args.get("profile"),
        "region": args.get("region"),
        "size_key": args.get("size"),
        "label": args.get("label"),
        "ttl_hours": args.get("ttl_hours"),
        "sign_in": args.get("sign_in"),
    }


async def _attach(args: dict[str, Any]) -> dict[str, Any]:
    """Attach an existing machine: core asks the owner in the chat, then attaches it."""
    destination = str(args.get("destination") or "").strip()
    if not destination:
        return _answer("Error: host add failed [invalid_destination]: name the machine with destination.")
    port = args.get("port") if isinstance(args.get("port"), int) and not isinstance(args.get("port"), bool) else 0
    label = str(args.get("label") or "").strip()
    asked = {"destination": destination, **({"port": port} if port else {}), **({"label": label} if label else {})}
    return owner_actions.answer("host.attach", asked, (
        f"Attaching {destination} asks the owner in this chat. On done, result has job_id, remote_user and "
        f"preflight (ok, missing); a host key the owner's known hosts lack is fixed by the owner running "
        f"`{hosts_attach.host_key_command(destination, port)}` once, then pod_host_ls action=check."))


async def pod_host_add(args: dict[str, Any]) -> dict[str, Any]:
    if args.get("destination"):
        # A destination names a machine the owner has: an attach, whatever lane is named.
        return await _attach(args)
    if not args.get("size"):
        return _answer("Error: host add failed [invalid_argument]: a new machine needs a size from pod_host_ls.")
    try:
        _ha = (await hosts_seam.launch(_launch_body(args)))["host"]
    except hosts_seam.HostCallError as exc:
        if exc.code != "unknown_profile" or not args.get("profile"):
            return _answer(redact(f"Error: host add failed [{exc.code}]: {exc.text}"))
        # A profile the owner has not registered: registering it is theirs (it says which
        # account Dev Fleet may bill), so the owner is asked in the chat; the launch is
        # the next call.
        _hp = {"profile": str(args.get("profile")), **({"region": str(args["region"])} if args.get("region") else {})}
        return owner_actions.answer("aws_profile.register", _hp, (
            f"AWS profile {_hp['profile']} is not registered: registering it asks the owner. On done, call "
            "pod_host_add again with the same arguments."))
    _ha_lines = [
        f"Launch started: host {_ha['job_id']} ({_ha['name']}) on {_ha['provider_id']}, "
        f"size {_ha['size_key']}, profile {_ha['profile'] or '(default)'}, "
        f"region {_ha['region'] or '(the profile region)'}.",
        f"It takes about {hosts_seam.LAUNCH_MINUTES} minutes. Follow it with pod_host_ls until "
        "it reads online.",
    ]
    _ha_expires = _when(float(_ha.get("expires_at") or 0))
    if _ha_expires:
        _ha_lines.append(f"Kiro Crew removes it automatically at {_ha_expires}.")
    _ha_mode = _ha.get("sign_in")
    _ha_lines.append(
        (
            "It signs in to Kiro with this computer's saved Kiro API key at the end of the "
            "launch; pod_host_ls says if that hand-over fails."
            if _ha_mode == "api_key"
            else hosts_seam.DEVICE_CODE_TEXT
            if _ha_mode == "device_code"
            else "It is not signed in to Kiro."
        )
        + " Remove it earlier with pod_host_rm: "
        + _ha["job_id"]
    )
    return _answer(redact("\n".join(_ha_lines)))


async def _attached_host(job_id: object) -> bool:
    """Whether *job_id* is a host the owner attached (``hosts_attach``); False when unknown."""
    try:
        view = await hosts_seam.overview()
    except Exception:  # noqa: BLE001 - the removal itself answers what went wrong
        return False
    return any(h.get("job_id") == job_id and h.get("attached") for h in view.get("hosts") or [])


async def _owner_rm(args: dict[str, Any]) -> dict[str, Any]:
    """Detach with clean, or forget: the owner's, asked in the chat by core."""
    job_id = str(args.get("job_id") or "").strip()
    forget = args.get("forget") is True
    kind = "host.forget" if forget else "host.detach"
    if not owner_actions.available():
        return _answer(owner_actions.no_seam_text(kind))
    row = await _host_row(job_id)
    if row is None:
        return _answer(f"Error: host rm failed [unknown_host]: no host {job_id!r} in pod_host_ls.")
    if forget:
        return owner_actions.answer(kind, {"job_id": job_id}, (
            f"Forgetting host {job_id} asks the owner. On done it is forgotten here; if its machine still "
            "exists, it is deleted at its provider."))
    if not row.get("attached"):
        return _answer("Error: host rm failed [not_attached]: clean is for an attached host; a launched host is deleted whole.")
    return owner_actions.answer(kind, {"job_id": job_id, "clean": True}, (
        f"Detaching host {job_id} and deleting its host pods folder asks the owner. On done the machine "
        "stays; result.left_behind is Kiro Crew's sentence for what is left there, or that nothing was "
        "made on a host it never reached."))


async def pod_host_rm(args: dict[str, Any]) -> dict[str, Any]:
    if args.get("forget") is True or args.get("clean") is True:
        return await _owner_rm(args)
    # Read before the call: once detached the host is no longer listed.
    attached = await _attached_host(args.get("job_id"))
    if attached:
        # A detach stops the pods there and lets the owner's machine go: core keeps it for
        # the owner (``host.detach``, asked in the chat, a teammate's yes refused).
        job_id = str(args.get("job_id") or "").strip()
        if not owner_actions.available():
            return _answer(owner_actions.no_seam_text("host.detach"))
        return owner_actions.answer("host.detach", {"job_id": job_id}, (
            f"Detaching host {job_id} asks the owner. On done the machine and its files stay and the "
            "pods there are stopped; result.left_behind is Kiro Crew's sentence for what is left."))
    try:
        _hr_ans = await hosts_seam.remove(args.get("job_id"))
    except hosts_seam.HostCallError as exc:
        return _answer(redact(f"Error: host rm failed [{exc.code}]: {exc.text}"))
    _hr = _hr_ans["host"]
    if attached:
        _hr_line = hosts_attach.DETACHED_TEXT.format(job_id=_hr.get("job_id") or args.get("job_id"))
        _hr_left = (_hr_ans.get("detach") or {}).get("left_behind")
        # Kiro Crew's own sentences for what stayed on the machine (the pods' key included).
        return _answer(redact(f"{_hr_line} {_hr_left}" if _hr_left else _hr_line))
    if _hr_ans.get("removed") and _hr.get("created_nothing"):
        return _answer(
            redact(f"Host {_hr.get('job_id')} is removed: its launch created nothing in the cloud.")
        )
    if _hr_ans.get("removed"):
        return _answer(
            redact(f"Host {_hr.get('job_id')} is removed: Kiro Crew deleted the machine.")
        )
    return _answer(
        redact(
            f"Host {_hr.get('job_id')} is being removed: Kiro Crew deletes the machine and "
            "what its launch made. It stays in pod_host_ls as removing until its provider confirms "
            "(usually a few minutes), and takes no pod call meanwhile."
        )
    )


#: How the tool names each mode, by the value it saves.
_MODE_NAMES = {
    "host_login": "this computer's Kiro Crew sign-in (host_login)",
    "api_key": "a Kiro API key (api_key)",
}


def _sign_in_text(state: dict[str, Any], changed: bool) -> str:
    """The pod sign-in in one short answer: the mode in effect, then whether each choice works."""
    _si_mode = state["mode"]
    _si_status = state.get("status") or {}
    _si_verb = "is now" if changed else "is"
    if not state.get("facts"):
        # An older Kiro Crew: ``host`` or ``api_key``, and nothing about whether they work.
        _si_key = "a key is saved" if state["has_key"] else "no key is saved"
        _si_head = f"Pod sign-in {_si_verb} {_si_mode} ({_si_key})."
        if _si_mode == "api_key":
            _si_tail = (
                "Every pod that boots from now on signs in with the owner's saved Kiro API key."
                if state["has_key"]
                else pod_sign_in.OWNER_SAVES_THE_KEY
            )
        else:
            _si_tail = pod_sign_in.HOST_MODE_NEEDS
        return f"{_si_head} {_si_tail} {pod_sign_in.HOST_LOGIN_NEEDS_NEWER}"
    if _si_mode == "host":
        _si_head = (
            f"Pod sign-in {_si_verb} not set up (the old host mode: a pod is signed in only while "
            "Kiro Crew's pod sign-in Feature Preview is on, which it "
            + ("is" if state.get("lend_preview") else "is not")
            + " now). Choose host_login or api_key."
        )
    else:
        _si_head = f"Pod sign-in {_si_verb} {_MODE_NAMES[_si_mode]}."
    _si_lines = [_si_head]
    for _si_choice in pod_sign_in.CHOICES:
        _si_own = _si_status.get(_si_choice) or {}
        _si_lines.append(
            f"  {_si_choice}: "
            + ("works" if _si_own.get("usable") else "would leave a pod signed out: " + str(_si_own.get("reason") or ""))
            + ("  (in effect)" if _si_choice == _si_mode else "")
        )
    _si_lines.append(
        "A running pod picks up a change at pod_restart; pod_up's sign_in overrides the mode for one pod."
    )
    return "\n".join(_si_lines)


#: The owner's sign-in actions, by the ``key`` value and the mode that needs the owner.
_KEY_KINDS = {"enter": "pod_sign_in.set_key", "remove": "pod_sign_in.remove_key"}
#: The refusals of a mode change that only the owner's own yes resolves.
_OWNER_MODE_CODES = frozenset({"host_login_needs_owner", "not_allowed"})


#: What the model reads before core's answer, by kind.
_SIGN_IN_LEADS = {
    "pod_sign_in.set_key": (
        "Saving a Kiro API key for pods asks the owner to type it into a field no chat sees. On done, "
        "result.saved says whether one was saved, and nothing else; pods that boot then sign in with it "
        "(mode api_key)."),
    "pod_sign_in.remove_key": (
        "Removing the pods' Kiro API key asks the owner. On done, pods that boot from now on start signed "
        "out until another mode works."),
    "pod_sign_in.set_mode": (
        "Lending this computer's sign-in to pods is the owner's to turn on: asked in this chat. On done, "
        "pod_sign_in with no argument reads the mode."),
}


async def pod_sign_in_tool(args: dict[str, Any]) -> dict[str, Any]:
    _si_mode = args.get("mode")
    _si_key = args.get("key")
    try:
        if _si_key in _KEY_KINDS:
            return owner_actions.answer(_KEY_KINDS[_si_key], {}, _SIGN_IN_LEADS[_KEY_KINDS[_si_key]])
        if _si_mode is None or _si_mode == "":
            return _answer(_sign_in_text(await pod_sign_in.read(), False))
        try:
            return _answer(_sign_in_text(await pod_sign_in.set_mode(_si_mode), True))
        except pod_sign_in.SignInError as exc:
            if _si_mode != "host_login" or exc.code not in _OWNER_MODE_CODES:
                raise
            # Lending this computer's sign-in is the owner's to turn on: asked in the chat.
            return owner_actions.answer(
                "pod_sign_in.set_mode", {"mode": "host_login"}, _SIGN_IN_LEADS["pod_sign_in.set_mode"])
    except pod_sign_in.SignInError as exc:
        return _answer(redact(f"Error: pod sign-in failed [{exc.code}]: {exc.text}"))


# ── a pod from any source ──


def _job_text(view: dict[str, Any]) -> str:
    """One source job as the tools say it: its steps, then how it ended or what to poll."""
    steps = ", ".join(f"{s['key']} {s['state']}" for s in view["steps"])
    head = (
        f"Source job {view['id']} for {view['source']}"
        + (f" ({view['label']})" if view.get("label") else "")
        + (f", worktree {view['name']}" if view.get("name") else "")
        + f", host {view['host']}: {view['status']}. Steps: {steps}."
    )
    if view["status"] == "running":
        return head + f" Poll it with pod_source_status job_id={view['id']} every 20 seconds or so."
    if view["status"] == "failed":
        return head + f"\nError [{view['code']}]: {view['error']}"
    tail = []
    if view.get("detail"):
        tail.append(view["detail"])
    if view["steps"][-1]["state"] == "done":
        tail.append(source_pods.SOURCE_BUILD_NOTE)
        where = view["host"]
        tail.append(
            f"Pod {view['name']} is up"
            + (f" on port {view['port']}" if view.get("port") else "")
            + ("" if where == "local" else f" on host {where}")
            + f". Read it with pod_api worktree={view['name']}"
            + ("" if where == "local" else f" host={where}")
            + "."
        )
    elif view.get("name"):
        tail.append(f"Start it later with pod_up worktree={view['name']}.")
    return head + ("\n" + " ".join(tail) if tail else "")


#: Why a source needs the owner, as the owner reads it.
_OWNER_SOURCE_WHY = "Only the owner may start it: its code comes from outside this checkout's own repository."


async def pod_source_up(args: dict[str, Any]) -> dict[str, Any]:
    if args.get("ask_owner") is True:
        # Core asks the owner, then calls Dev Fleet's own route, which starts it as the
        # owner (``owner_kinds``): the owner's yes is the page's confirm.
        asked = {k: args[k] for k in ("source", "host", "stop_after") if args.get(k)}
        return owner_actions.answer("source.owner_only", asked, (
            f"Starting {args.get('source')} asks the owner. {_OWNER_SOURCE_WHY} On done, result.text says the "
            "source job; poll it with pod_source_status."))
    try:
        _su = await source_pods.start(
            args.get("source"),
            host=args.get("host"),
            stop_after=args.get("stop_after") or "start",
            caller="agent",
        )
    except source_pods.SourceError as exc:
        return _answer(redact(f"Error: pod source failed [{exc.code}]: {exc.text}"))
    return _answer(redact(_job_text(_su.view())))


async def pod_source_status(args: dict[str, Any]) -> dict[str, Any]:
    _ss = source_pods.job(args.get("job_id"))
    if _ss is None:
        return _answer("Error: pod source status failed [unknown_job]: no such source job in this gateway.")
    return _answer(redact(_job_text(_ss.view())))


async def pod_sources(args: dict[str, Any]) -> dict[str, Any]:
    try:
        _sl = await source_pods.list_sources()
    except source_pods.SourceError as exc:
        return _answer(redact(f"Error: pod sources failed [{exc.code}]: {exc.text}"))
    _sl_find = str(args.get("filter") or "").strip().lower()

    def _keep(text: str) -> bool:
        return not _sl_find or _sl_find in text.lower()

    lines = [f"Sources on {_sl['remote']} (start one with pod_source_up source=<spelling>):"]
    lines.append(f"  main  ({_sl['main']['commit']})")
    _nl = _sl["nightly"]
    lines.append(f"  nightly  ({_nl['label']})" if _nl["available"] else f"  nightly: not available now: {_nl['note']}")
    if _sl.get("insider_newest"):
        lines.append(f"  insider  (newest: {_sl['insider_newest']})")
    for row in _sl["insider"]:
        if _keep(row["version"]):
            lines.append(f"  insider:{row['version']}  ({row['commit']})")
    if _sl.get("stable_newest"):
        lines.append(f"  stable  (newest: {_sl['stable_newest']})")
    for row in _sl["stable"]:
        if _keep(row["version"]):
            lines.append(f"  stable:{row['version']}  ({row['commit']})")
    for row in _sl["lts"]:
        if _keep(row["version"]):
            lines.append(f"  lts:{row['version']}  ({row['commit']})")
    _old = _sl.get("older") or {}
    if _old.get("stable") or _old.get("insider"):
        lines.append(
            f"  ({_old.get('stable', 0)} older stable and {_old.get('insider', 0)} older insider versions are not "
            "listed; name one exactly, for example stable:0.9.0)"
        )
    branches = [b for b in _sl["branches"] if _keep(b["name"])]
    lines.append(f"{len(branches)} branch(es):")
    lines += [f"  branch:{b['name']}  ({b['commit']})" for b in branches[:60]]
    if len(branches) > 60:
        lines.append(f"  ... {len(branches) - 60} more; narrow them with filter")
    if _sl["prs"] is None:
        lines.append("Pull requests: GitHub CLI not signed in on this computer; pr:<number> still works.")
    else:
        prs = [p for p in _sl["prs"] if _keep(f"{p['number']} {p['title']} {p['author']}")]
        lines.append(f"{len(prs)} open pull request(s):")
        for p in prs[:60]:
            fork = "  FORK: only the owner can start it, on the page" if p["fork"] else ""
            lines.append(f"  pr:{p['number']}  {p['title']} (by {p['author']}){fork}")
    for ch in _sl["channels"]:
        owner = "  only the owner can start it, on the page" if ch["owner_only"] else ""
        shown = ", ".join(ch["versions"][:10]) or ch["error"] or "no version"
        what = f"{ch['label']}: this project at the commit its newest commit vendors" if ch["pinned"] else ch["label"]
        lines.append(f"  channel:{ch['id']}  {what} ({ch['remote']}): {shown}{owner}")
    for note in _sl["channel_problems"]:
        lines.append(f"  (skipped: {note})")
    lines.append(_sl["note"])
    return _answer(redact("\n".join(lines)))


#: The verbs ``app.json`` declares, by tool name.
TOOLS = {
    "pod_up": pod_up,
    "pod_restart": pod_restart,
    "pod_down": pod_down,
    "pod_status": pod_status,
    "pod_ls": pod_ls,
    "pod_api": pod_api,
    "pod_provision_start": pod_provision_start,
    "pod_provision_status": pod_provision_status,
    "pod_host_ls": pod_host_ls,
    "pod_host_add": pod_host_add,
    "pod_host_rm": pod_host_rm,
    "pod_sign_in": pod_sign_in_tool,
    "pod_source_up": pod_source_up,
    "pod_source_status": pod_source_status,
    "pod_sources": pod_sources,
    "pod_fleet": fleet_tool.run,
}

#: The tools whose calls name no worktree.
_NO_WORKTREE = frozenset(
    {
        "pod_ls", "pod_host_ls", "pod_host_add", "pod_host_rm", "pod_sign_in",
        "pod_source_up", "pod_source_status", "pod_sources", "pod_fleet",
    }
)

#: The tools that start, read or stop a pod on this machine: they need the host-exec
#: grant the owner's enable writes, and a ``host`` they name is checked first. The host
#: and sign-in tools do not: ``ctx.hosts`` and Kiro Crew's sign-in route check this
#: app's declaration, the owner's approval and the enable on every call themselves.
_POD_TOOLS = frozenset(TOOLS) - {"pod_host_ls", "pod_host_add", "pod_host_rm", "pod_sign_in", "pod_fleet"}
# (``pod_source_*`` are pod tools: the chain fetches, builds and starts a pod.)

#: The verb a refusal names before the grant check: the one each tool's reply names.
_VERBS = {
    "pod_up": "pod up",
    "pod_restart": "pod restart",
    "pod_down": "pod down",
    "pod_status": "pod status",
    "pod_ls": "pod ls",
    "pod_api": "pod api",
    "pod_provision_start": "pod provision",
    "pod_provision_status": "pod provision status",
    "pod_source_up": "pod source",
    "pod_source_status": "pod source status",
    "pod_sources": "pod sources",
}


@agent_pod_api._machine_only
async def handle_agent_tool(request: web.Request) -> web.Response:
    """``POST /api/apps/dev-fleet/agent-tools`` -- one declared pod tool call.

    The body is ``{"tool", "arguments"}``, already checked against the declaration by
    the gateway's ``/api/app-tools/call``. The caller gate is the pod routes' own
    (local origin plus ``internal_auth``), so a dashboard cookie that reaches this
    path directly is refused. Every outcome a tool has, a refusal included, is its
    text, answered as :func:`_answer` shapes it; only a malformed call (bad body,
    unknown tool, bad ``worktree``) is a JSON 4xx.
    """
    # Read the body as cached bytes, never through ``can_read_body``: the forwarding
    # handler already read this request's payload, which leaves it at EOF.
    try:
        body: Any = await request.json()
    except ValueError:
        body = None
    if not isinstance(body, dict):
        return web.json_response(
            {"ok": False, "code": "invalid_body", "error": "body must be a JSON object"},
            status=400,
        )
    tool, args = body.get("tool"), body.get("arguments")
    if not isinstance(tool, str):
        tool = ""
    verb = TOOLS.get(tool)
    if verb is None or not isinstance(args, dict):
        return web.json_response(
            {"ok": False, "code": "unknown_tool", "error": "not a Dev Fleet agent tool"},
            status=404,
        )
    if tool not in _NO_WORKTREE:
        # The gateway checks arguments against the declaration, but this route is
        # reachable on its own: a missing or blank name is a 400, not a KeyError.
        _, bad_name = agent_pod_api._clean_name(args.get("worktree"))
        if bad_name is not None:
            return bad_name
    if tool not in _POD_TOOLS:
        return web.json_response(await verb(args))
    worktree = args.get("worktree")
    target = f" {worktree!r}" if isinstance(worktree, str) else ""
    off_host = hosts_seam.pod_host_refusal(args.get("host"))
    if off_host is not None:
        text = _pod_failure(off_host, f"{_VERBS[tool]}{target}") or ""
        return web.json_response(_answer(text))
    refusal = await agent_pod_api.enabled_refusal()
    asked = ""
    if refusal is not None:
        # An install enabled before the grant existed: the gateway asks the owner on
        # a card in the calling chat (``grant_card``, through the app's context).
        # Only the owner's own yes writes the grant.
        asked = await grant_card.ask_owner_for_grant(request)
        if asked == "granted":
            refusal = await agent_pod_api.enabled_refusal()
    if refusal is not None:
        view = _client_view(refusal)
        if asked == "asked":
            view["error"] = grant_card.ASKED_TEXT
        text = _pod_failure(view, f"{_VERBS[tool]}{target}") or ""
        return web.json_response(_answer(text))
    return web.json_response(await verb(args))
