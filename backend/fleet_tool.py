"""``pod_fleet``: the Dev Fleet page's worktree, checkout and live-gateway actions, from a chat.

One tool with an ``action`` argument, because Kiro Crew allows an app sixteen tools and
the pod and host tools hold the other fifteen. What each action does decides how it runs:

* Reads (``list``, ``worktree``, ``merged``, ``logs``, ``run``, ``checkout``) and the
  actions that stay inside what the page's own buttons do with no question (``rebase``,
  which aborts on a conflict; ``remove`` and ``prune`` without ``force``, which refuse a
  worktree with unsaved or unmerged work; ``dismiss``; ``close_link``; turning fetching
  bases off) run at once.
* The worktree actions go to this app's own backend (``/apps/<app>/api/...``) with this
  app's token (``ctx.app_token()``), so they run in the backend's sandbox exactly as the
  page's buttons do; the token reaches only this app's own namespace and the routes the
  owner approved.
* The owner's actions (``remove`` with ``force``, ``fetch_bases`` on, ``choose_checkout``,
  ``pull_build``, ``restart``, ``make_live``) answer Kiro Crew's owner action envelope
  (``owner_actions``): core asks the owner in this chat, then performs core's kinds
  (``restart``, ``make_live``) itself and calls this app's own route for the rest
  (``owner_kinds``). Without that seam each answers one line naming where the owner does
  it on the page.

No action takes or returns a secret: a pod's Open link carries a sign-in token, so no
action opens one (``pod_api`` reads a pod instead).
"""

from __future__ import annotations

import asyncio
import json
from typing import Any

import aiohttp

from . import _host, checkout_resolution, hosts_seam, owner_actions, remote_pods, repository
from ._host import scrub as redact
from .app_name import APP_NAME

#: The actions, in the order the declaration lists them.
READS = ("list", "worktree", "merged", "logs", "run", "checkout")
ACTS = ("rebase", "remove", "prune", "dismiss", "close_link", "fetch_bases")
OWNER = ("choose_checkout", "pull_build", "restart", "make_live")
ACTIONS = (*READS, *ACTS, *OWNER)
#: The actions that name a worktree.
NEEDS_WORKTREE = frozenset({"worktree", "logs", "rebase", "remove", "dismiss", "close_link", "make_live"})

_READ_TIMEOUT_SECS = 30.0
_ACT_TIMEOUT_SECS = 150.0
_MAX_ROWS = 80
_MAX_DETAIL_CHARS = 6000
_LOG_LINES = 120
_RUN_LINES = 20

#: Where the owner restarts the gateway and makes a worktree live: Kiro Crew's own routes.
CUTOVER_ROUTE = "/api/gateway/live-target/cutover"
RESTART_ROUTE = "/api/restart"

_UNREACHABLE = "Dev Fleet could not reach its own backend. Try again."
#: The call was sent and nothing says how it ended: the backend goes on with it when a
#: caller gives up (aiohttp does not cancel a handler whose client went away).
NO_ANSWER = "backend_no_answer"
_NO_ANSWER_TEXT = (
    "Dev Fleet's backend did not answer in time. A change it was asked for may still be running: "
    "check before you ask again."
)
_OFF = "Dev Fleet is off: the owner turns it on in the App Store, then try again."


class FleetError(Exception):
    def __init__(self, code: str, text: str) -> None:
        super().__init__(text)
        self.code = code
        self.text = text


def _answer(text: str) -> dict[str, Any]:
    return {"text": redact(text)}


async def _backend(method: str, path: str, *, query: dict[str, str] | None = None,
                   body: dict[str, Any] | None = None, timeout: float = _READ_TIMEOUT_SECS) -> tuple[int, Any]:
    """``(status, parsed body)`` of one call to this app's backend, through the gateway's proxy."""
    origin = _host.gateway_origin()
    token = await _host.app_token()
    if not origin or not token:
        raise FleetError("backend_unavailable", _UNREACHABLE)
    params = {**(query or {}), "token": token}
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=timeout)) as session:
            async with session.request(method, f"{origin}/apps/{APP_NAME}/api{path}", params=params, json=body) as resp:
                raw, status = await resp.text(), resp.status
    except aiohttp.ClientConnectorError:
        # Nothing of the exception is shown: its text names the URL, token included.
        raise FleetError("backend_unreachable", _UNREACHABLE) from None
    except (aiohttp.ClientError, asyncio.TimeoutError, OSError):
        raise FleetError(NO_ANSWER, _NO_ANSWER_TEXT) from None
    if status == 504:
        # The gateway's proxy stops waiting after 30 seconds, whatever *timeout* is.
        raise FleetError(NO_ANSWER, _NO_ANSWER_TEXT)
    # The token is this app's to spend, never to show: whatever echoes it loses it here.
    raw = raw.replace(token, "[token]")
    try:
        return status, (json.loads(raw) if raw else {})
    except ValueError:
        return status, {}


def _refusal(status: int, body: Any, verb: str) -> str | None:
    """The one line of a refused call, or ``None`` when it went through."""
    payload = body if isinstance(body, dict) else {}
    if status < 400 and payload.get("ok") is not False and not payload.get("error"):
        return None
    code = payload.get("code") if isinstance(payload.get("code"), str) else f"http_{status}"
    error = payload.get("error") if isinstance(payload.get("error"), str) else "the call did not complete"
    return f"Error: {verb} failed [{code}]: {error}"


def _name(args: dict[str, Any]) -> str:
    value = args.get("worktree")
    return value.strip() if isinstance(value, str) else ""


def _host_id(args: dict[str, Any]) -> str:
    value = args.get("host")
    return "" if hosts_seam.is_local(value) else str(value).strip()


# ── the rows ──


def _stage(row: dict[str, Any]) -> str:
    if row.get("running"):
        return "running"
    pr = row.get("pr") if isinstance(row.get("pr"), dict) else {}
    if str(pr.get("state") or "").upper() == "MERGED":
        return "merged"
    return "ready" if row.get("has_dist") else "not built"


def _row_line(row: dict[str, Any]) -> str:
    bits = [f"  {row.get('name')}", "main" if row.get("is_main") else _stage(row)]
    if row.get("branch"):
        bits.append(f"branch={row['branch']}")
    if row.get("behind"):
        bits.append(f"behind={row['behind']}")
    if row.get("is_live"):
        bits.append("LIVE")
    if row.get("is_staged"):
        bits.append("staged to go live at the next restart")
    if row.get("running") and row.get("port"):
        bits.append(f"pod port={row['port']}")
    if row.get("dirty"):
        bits.append("has changes")
    pr = row.get("pr") if isinstance(row.get("pr"), dict) else None
    if pr and pr.get("number"):
        bits.append(f"PR #{pr['number']} {str(pr.get('state') or '').lower()}".rstrip())
    if row.get("provision_run_id"):
        bits.append(f"last provision run={row['provision_run_id']}")
    if row.get("legacy"):
        bits.append("legacy")
    return "  ".join(str(b) for b in bits)


async def _fleet() -> dict[str, Any]:
    status, body = await _backend("GET", "/fleet")
    if not isinstance(body, dict) or status >= 400:
        raise FleetError("fleet_unreadable", _refusal(status, body, "pod fleet") or _UNREACHABLE)
    return body


async def _list(args: dict[str, Any]) -> str:
    fleet = await _fleet()
    if fleet.get("needs_setup"):
        return "No checkout is chosen yet: see pod_fleet action=checkout, then choose one with action=choose_checkout."
    if fleet.get("error"):
        return f"Error: pod fleet failed [fleet_unreadable]: {fleet['error']}"
    find = str(args.get("filter") or "").strip().lower()
    rows = [r for r in fleet.get("worktrees") or [] if isinstance(r, dict)]
    shown = [r for r in rows if not find or find in json.dumps(r, sort_keys=True).lower()]
    lines = [f"Worktrees of {fleet.get('main_repo') or 'the checkout'} ({len(shown)} of {len(rows)}):"]
    lines += [_row_line(r) for r in shown[:_MAX_ROWS]]
    if len(shown) > _MAX_ROWS:
        lines.append(f"  ... {len(shown) - _MAX_ROWS} more; narrow them with filter")
    if fleet.get("build_pending"):
        lines.append("A build of main is waiting for a restart of Kiro Crew (pod_fleet action=restart).")
    if fleet.get("sync_run_id"):
        lines.append(f"Pull + Build run: {fleet['sync_run_id']} (read it with action=run).")
    lines.append("One worktree's files and commits: action=worktree; merged ones: action=merged.")
    return "\n".join(lines)


def _bounded_json(value: Any) -> str:
    text = json.dumps(value, sort_keys=True, ensure_ascii=False)
    return text if len(text) <= _MAX_DETAIL_CHARS else text[:_MAX_DETAIL_CHARS] + " ... (cut)"


async def _detail(name: str) -> dict[str, Any]:
    status, body = await _backend("GET", "/worktree", query={"name": name})
    refused = _refusal(status, body, f"pod fleet worktree {name!r}")
    if refused:
        raise FleetError("worktree_unreadable", refused)
    return body if isinstance(body, dict) else {}


async def _merged() -> str:
    status, body = await _backend("GET", "/prune-candidates", timeout=_ACT_TIMEOUT_SECS)
    refused = _refusal(status, body, "pod fleet merged")
    if refused:
        return refused
    cands = [c for c in body.get("candidates") or [] if isinstance(c, dict)]
    kept = [k for k in body.get("kept") or [] if isinstance(k, dict)]
    lines = [f"{len(cands)} worktree(s) prune removes (action=prune), each with why:"]
    lines += [f"  {c.get('name')}  {_prune_why(c)}" for c in cands]
    if kept:
        lines.append(f"{len(kept)} kept, each with why (action=remove force=true asks the owner to discard):")
        for k in kept:
            why = "has changes" if k.get("dirty") else str(k.get("code") or "kept")
            lines.append(f"  {k.get('name')}  {why}")
    st_status, st = await _backend("GET", "/prune-status")
    if st_status < 400 and isinstance(st, dict) and st.get("running"):
        lines.append(f"A prune is running: {st.get('done')} of {st.get('total')} done.")
    return "\n".join(lines)


async def _logs(name: str, host: str) -> str:
    if host:
        try:
            raw = await remote_pods.verb(host, name, "logs", lines=_LOG_LINES)
        except hosts_seam.HostCallError as exc:
            return f"Error: pod fleet logs failed [{exc.code}]: {exc.text}"
        text = "\n".join(s for s in (raw.get("logs"), raw.get("job_log")) if isinstance(s, str) and s)
        return f"Log of pod {name} on host {host}:\n{text or '(empty)'}"
    status, body = await _backend("GET", "/pod/logs", query={"name": name, "n": str(_LOG_LINES)})
    refused = _refusal(status, body, f"pod fleet logs {name!r}")
    if refused:
        return refused
    return f"Log of pod {name}:\n{body.get('logs') or '(empty)'}"


async def _run(run_id: str) -> str:
    if not run_id:
        return "Error: pod fleet run failed [invalid_run_id]: name the run with run_id."
    status, body = await _backend("GET", "/run", query={"id": run_id})
    refused = _refusal(status, body, f"pod fleet run {run_id!r}")
    if refused:
        return refused
    tail = [str(x) for x in (body.get("output") or [])][-_RUN_LINES:]
    head = f"Run {run_id}: {body.get('status')}" + (
        f", exit code {body['exit_code']}" if body.get("exit_code") is not None else "")
    return "\n".join([head + ".", *tail])


async def _checkout_read() -> str:
    await _current()
    try:
        repository._repo()
        problem = ""
    except repository.RepoUnavailable as exc:
        # Gone, moved or not set: the one sentence, first, then what can be chosen.
        problem = str(exc)
    found = await asyncio.to_thread(checkout_resolution.choices)
    current = found.get("current") or ""
    on = bool(current) and await asyncio.to_thread(checkout_resolution.fetch_bases_for, current)
    lines = [
        f"Checkout: {current or 'none chosen'}" + (f" (found by {found.get('source')})" if found.get("source") else ""),
        f"The owner's choice: {found.get('chosen') or 'none'}"
        + ("; an environment setting overrides it" if found.get("env_override") else ""),
        "Fetching missing bases for a host pod: " + ("on" if on else "off")
        + ("" if remote_pods.up_takes_fetch_bases() else " (this Kiro Crew cannot fetch them)"),
        "Checkouts found (choose one with action=choose_checkout path=<path>):",
    ]
    if problem:
        lines.insert(0, problem)
    lines += [f"  {c.get('path')}" for c in found.get("checkouts") or [] if isinstance(c, dict)]
    return "\n".join(lines)


async def _current() -> str:
    try:
        await repository.ensure_main_repo_discovered()
        return repository._repo()
    except repository.RepoUnavailable:
        return ""


# ── the actions ──


async def _post(path: str, body: dict[str, Any], verb: str) -> tuple[str | None, dict[str, Any]]:
    status, payload = await _backend("POST", path, body=body, timeout=_ACT_TIMEOUT_SECS)
    return _refusal(status, payload, verb), payload if isinstance(payload, dict) else {}


async def _rebase(name: str) -> str:
    refused, body = await _post("/rebase", {"name": name}, f"pod fleet rebase {name!r}")
    if refused:
        return refused
    if body.get("conflict"):
        return f"Rebase of {name} onto main stopped at a conflict and was aborted: the worktree is as it was."
    return (f"Rebased {name} onto main" + (f": now at {body['head']}" if body.get("head") else "")
            + (f", {body['ahead']} ahead" if body.get("ahead") is not None else "") + ".")


async def _remove(name: str, force: bool) -> dict[str, Any]:
    verb = f"pod fleet remove {name!r}"
    if force:
        return _owner("worktree.discard", {"worktree": name}, (
            f"Discarding {name}'s work asks the owner, with the files it would lose. On done it is removed, "
            f"or, when that takes long, still being removed: the answer then names the run to read. "
            f"If it is not known whether it was done, read action=worktree worktree={name}: not found means removed."))
    refused, body = await _post("/worktree/remove", {"name": name, "background": True}, verb)
    if refused:
        return _answer(refused + " (to discard its work, action=remove force=true asks the owner)")
    return _answer(removal_text(name, body) or f"Removed worktree {name}.")


def removal_text(name: str, body: dict[str, Any]) -> str:
    """What to say of a removal that is still running, or ``""`` for one that has ended."""
    if body.get("code") != "still_running":
        return ""
    return (f"Removing {name} is still running, so it has not ended either way yet. Read how it ends "
            f"with pod_fleet action=run run_id={body.get('run_id')}; do not remove it again meanwhile. If that run is not "
            f"known any more, read action=worktree worktree={name}: not found means removed.")


def _owner(kind: str, args: dict[str, Any], lead: str) -> dict[str, Any]:
    return owner_actions.answer(kind, args, lead)


def _prune_why(cand: dict[str, Any]) -> str:
    """Why prune removes *cand*, in its verdict's words: a closed pull request is not merged."""
    code = cand.get("code")
    if code == "closed":
        return "pull request closed without a merge" + (
            "; it has commits main does not have" if cand.get("unmerged_commits") else "")
    if code == "empty":
        return "no commits of its own"
    return "merged" if code == "merged" else str(code or "prunable")


async def _prune() -> str:
    status, body = await _backend("GET", "/prune-candidates", timeout=_ACT_TIMEOUT_SECS)
    refused = _refusal(status, body, "pod fleet prune")
    if refused:
        return refused
    cands = [c for c in body.get("candidates") or [] if isinstance(c, dict) and c.get("name")]
    names = [str(c.get("name")) for c in cands]
    if not names:
        return "No worktree to prune: none is merged, closed and clean, or empty."
    refused, _ = await _post("/prune-run", {"names": names}, "pod fleet prune")
    if refused:
        return refused
    listed = ", ".join(f"{c.get('name')} ({_prune_why(c)})" for c in cands)
    return f"Removing {len(names)} worktree(s): {listed}. Read the progress with action=merged."


async def _dismiss(name: str) -> str:
    fleet = await _fleet()
    row = next((r for r in fleet.get("worktrees") or [] if isinstance(r, dict) and r.get("name") == name), None)
    run_id = row.get("provision_run_id") if row else None
    if not run_id:
        return f"Nothing to dismiss: {name} shows no failed provision run."
    refused, body = await _post("/pod/provision/dismiss", {"name": name, "run_id": run_id}, f"pod fleet dismiss {name!r}")
    if refused:
        return refused
    return f"Dismissed {name}'s provision run {run_id}." if body.get("dismissed") is not False else (
        f"{name}'s provision run {run_id} was already replaced; nothing dismissed.")


async def _close_link(name: str, host: str) -> str:
    if not host:
        return "Error: pod fleet close_link failed [invalid_host]: name the host (a job_id from pod_host_ls)."
    try:
        closed = (await remote_pods.close_link(host, name)).get("closed") is True
    except hosts_seam.HostCallError as exc:
        return f"Error: pod fleet close_link failed [{exc.code}]: {exc.text}"
    return f"Closed the link to pod {name} on host {host}; the pod keeps running." if closed else (
        f"No link to pod {name} on host {host} was open.")


async def _fetch_bases(on: object) -> dict[str, Any]:
    if not isinstance(on, bool):
        return _answer("Error: pod fleet fetch_bases failed [invalid_argument]: on must be true or false.")
    if on and not owner_actions.available():
        return _answer(owner_actions.no_seam_text("fetch_bases.allow"))
    current = await _current()
    if not current:
        return _answer("Error: pod fleet fetch_bases failed [repo_unavailable]: no checkout is chosen yet.")
    if on:
        return _owner("fetch_bases.allow", {"checkout": current}, (
            f"Fetching missing bases for host pods from {current} asks the owner. On done, a pod started on a "
            "host from it fetches the earlier file versions it lacks."))
    await asyncio.to_thread(checkout_resolution.set_fetch_bases, current, False)
    return _answer(f"A pod started on a host from {current} no longer fetches missing bases.")


async def _choose_checkout(path: object) -> dict[str, Any]:
    if not isinstance(path, str) or not path.strip():
        return _answer("Error: pod fleet choose_checkout failed [invalid_argument]: name the checkout with path.")
    if not owner_actions.available():
        return _answer(owner_actions.no_seam_text("checkout.choose"))
    checkout, code, err = await asyncio.to_thread(checkout_resolution.validate, path)
    if code:
        return _answer(f"Error: pod fleet choose_checkout failed [{code}]: {err}")
    return _owner("checkout.choose", {"path": checkout}, (
        f"Making {checkout} the checkout Dev Fleet works on asks the owner. On done, every later action "
        "works on it."))


async def _pull_build() -> dict[str, Any]:
    if not owner_actions.available():
        return _answer(owner_actions.no_seam_text("main.pull_build"))
    current = await _current()
    if not current:
        return _answer("Error: pod fleet pull_build failed [repo_unavailable]: no checkout is chosen yet.")
    return _owner("main.pull_build", {"checkout": current}, (
        f"Pulling and building main in {current} asks the owner. On done, result.run_id names the run: read "
        "it with action=run."))


async def _make_live(name: str) -> dict[str, Any]:
    if not owner_actions.available():
        return _answer(owner_actions.no_seam_text("gateway.cutover"))
    fleet = await _fleet()
    row = next((r for r in fleet.get("worktrees") or [] if isinstance(r, dict) and r.get("name") == name), None)
    if row is None or not row.get("path"):
        return _answer(f"Error: pod fleet make_live failed [unknown_worktree]: no worktree {name!r}.")
    return _owner("gateway.cutover", {"path": row["path"]}, (
        f"Making {name} the live Kiro Crew asks the owner. On done, Kiro Crew restarts on it; this chat "
        "is not resumed on its own."))


def _restart() -> dict[str, Any]:
    return _owner("gateway.restart", {}, (
        "Restarting Kiro Crew asks the owner. On done it restarts, and this chat resumes when it is back."))


async def run(args: dict[str, Any]) -> dict[str, Any]:
    """One ``pod_fleet`` call: its one answer."""
    action = args.get("action") or "list"
    if action not in ACTIONS:
        return _answer(f"Error: pod fleet failed [invalid_action]: action is one of {', '.join(ACTIONS)}.")
    name = _name(args)
    if action in NEEDS_WORKTREE and not name:
        return _answer(f"Error: pod fleet {action} failed [invalid_worktree]: name the worktree.")
    if not await asyncio.to_thread(_host.is_enabled):
        return _answer(_OFF)
    try:
        if action == "list":
            return _answer(await _list(args))
        if action == "worktree":
            return _answer(f"Worktree {name}: " + _bounded_json(await _detail(name)))
        if action == "merged":
            return _answer(await _merged())
        if action == "logs":
            return _answer(await _logs(name, _host_id(args)))
        if action == "run":
            return _answer(await _run(str(args.get("run_id") or "")))
        if action == "checkout":
            return _answer(await _checkout_read())
        if action == "rebase":
            return _answer(await _rebase(name))
        if action == "remove":
            return await _remove(name, args.get("force") is True)
        if action == "prune":
            return _answer(await _prune())
        if action == "dismiss":
            return _answer(await _dismiss(name))
        if action == "close_link":
            return _answer(await _close_link(name, _host_id(args)))
        if action == "fetch_bases":
            return await _fetch_bases(args.get("on"))
        if action == "choose_checkout":
            return await _choose_checkout(args.get("path"))
        if action == "pull_build":
            return await _pull_build()
        if action == "restart":
            return _restart()
        return await _make_live(name)
    except FleetError as exc:
        return _answer(exc.text if exc.text.startswith("Error:") else f"Error: pod fleet {action} failed [{exc.code}]: {exc.text}")


__all__ = ["ACTIONS", "ACTS", "NEEDS_WORKTREE", "OWNER", "READS", "run"]
