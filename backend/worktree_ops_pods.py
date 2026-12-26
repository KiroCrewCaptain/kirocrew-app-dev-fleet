"""Pod actions for one Dev Fleet worktree, and the per-worktree mutation lock.

Start, stop, restart, the owner's sign-in token, API reads, logs, status and
provisioning of the pod a worktree runs as -- the actions that reach a pod run behind
the pin guard that refuses a pod pinned to another checkout -- and the host-wide pod
listing. The token and the reads go through the gateway's ``ctx.pods`` seam
(``pods_seam``), so no pod credential is held here. ``_wt_lock`` is the lock a pod
start, a removal and a rebase each take for their worktree; it lives here, in the
lowest layer that takes it. Reached through ``worktree_ops``, its facade.
"""

from __future__ import annotations

import asyncio
import functools
import json
import math
from pathlib import Path
from typing import Any

from . import checkout_lock, fleet_state, live, pod_cli, pod_trust, pods_seam, repository, runtime
from ._host import IS_WINDOWS, read_bytes_nofollow, sandboxed_argv_async, spawn_limited
from .thread_pool import blocking_executor
from .loop_lock import LoopBoundLock
from ._vendored import ENV_OVERRIDE_KEYS, POD_HOLD_BUDGET_SECS, RETIRED_ENV_KEYS, SYSTEMCTL_STOP_WAIT_SECS
from .pod_cli import pod_env as _pod_env

#: How long ``kirocrew pod down`` may run: the wait for the pod's lock while a
#: ``ctx.pods`` read or mint holds it, the ``systemctl stop`` wait, plus the unit
#: refresh and state queries before it, the cgroup drain after it, and the CLI's own
#: start. Shorter than that, a pod still stopping is reported as failed. Whole seconds,
#: the hold budget rounded up: the backend's relay (``pod_cli.relayable``) admits an int
#: timeout only, and a stop it does not admit runs in the sandboxed backend, which
#: cannot reach the user service manager the pod runs under.
_POD_DOWN_TIMEOUT_SECS = math.ceil(POD_HOLD_BUDGET_SECS) + SYSTEMCTL_STOP_WAIT_SECS + 45


def _read_pin_strict(cfg: Any, name: str) -> tuple[bool, str | None]:
    """Read the pod's pinned CHECKOUT with failures PROPAGATED.

    Returns ``(env_file_exists, checkout_or_none)``; :func:`_read_env_strict` reads it."""
    env = _read_env_strict(cfg, name)
    if env is None:
        return False, None
    return True, env.get("CHECKOUT") or None


def _read_env_strict(cfg: Any, name: str) -> dict[str, str] | None:
    """The pod's env file as ``{key: value}``, None when there is none; failures PROPAGATED.

    Unlike the pod runtime's
    ``read_env_file`` (which swallows OSError and returns ``{}``), a read
    failure raises — the caller must treat "file exists but cannot be
    positively read" as deny, never as "unpinned". The pin file must be a
    regular non-symlink file resolving inside the pods dir and must not be a
    sensitive path (the pods dir is agent-writable; a symlinked ``.env``
    must never pull a protected file into the gateway). Runs on the executor.
    """
    env_path = cfg.env_file(name)
    if not env_path.exists():
        return None
    # TOCTOU-safe: O_NOFOLLOW open + fstat validation of the DESCRIPTOR
    # (symlink/regular-file/containment/sensitivity checked atomically
    # against the opened inode, not a raceable path). Raises -> caller denies.
    data = read_bytes_nofollow(str(env_path), within_root=str(cfg.pods_dir))
    if data is None:
        # the gateway's read gate refused (symlink/hardlink/containment/sensitive/IO):
        # "exists but cannot be positively read" is a DENY, never "unpinned".
        raise OSError(f"pin file refused by hooks read gate: {env_path}")
    # A leading UTF-8 byte-order mark (a Windows editor's "UTF-8") would
    # otherwise ride on the first key, so a CHECKOUT pin on line one reads as
    # absent -- the same mark the pod runtime's ``_parse_env_text`` drops.
    text = data.decode("utf-8", errors="replace").removeprefix("\ufeff")
    out: dict[str, str] = {}
    for ln in text.splitlines():
        ln = ln.strip()
        if not ln or ln.startswith("#") or "=" not in ln:
            continue
        key, val = ln.split("=", 1)
        raw = val.strip()
        if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in "\"'":
            raw = raw[1:-1]
        out.setdefault(key.strip(), raw)
    return out


async def _overrides_to_clear(name: str) -> bool:
    """Whether ``pod up`` with no ``--env`` would clear an override pod *name* still has.

    The CLI writes each override it is not given empty, so a running pod's next boot
    drops it. A file that cannot be read reads as yes: the CLI is the one to judge it.
    """
    cfg = runtime._load_cfg()
    if cfg is None:
        return False
    try:
        env = await asyncio.get_running_loop().run_in_executor(blocking_executor(), _read_env_strict, cfg, name)
    except Exception:  # noqa: BLE001 - unread: let the CLI record what it must
        return True
    return any((env or {}).get(key) for key in (*ENV_OVERRIDE_KEYS, *RETIRED_ENV_KEYS))


def _same_checkout(pinned: str, path: str) -> bool:
    """Whether *pinned* and *path* resolve to one checkout. Blocking; raises OSError."""
    return Path(pinned).resolve() == Path(path).resolve()


async def _pod_checkout_guard(name: str) -> str | None:
    """Pod identities are global basenames while Dev Fleet scopes worktrees to
    MAIN_REPO. Before ANY pod operation, verify the pod's pinned ``CHECKOUT``
    matches THIS repo's worktree of that name — otherwise the operation would
    land on an unrelated repository's pod (stop it, delete its isolated HOME,
    or provision the wrong checkout). Returns an error string to refuse, or
    None to proceed. Fail closed on any uncertainty."""
    target, ferr = await repository._find_worktree(name)
    if target is None:
        return ferr or f"unknown worktree: {name!r}"
    cfg = runtime._load_cfg()
    if cfg is None:
        if not runtime._POD_AVAILABLE:
            # Pod subsystem entirely absent -> nothing to collide with; the
            # pod op itself will fail with its own clear error.
            return None
        # Pods exist on this host but config cannot be loaded -> we cannot
        # verify pod identity; fail closed.
        return "cannot load pod configuration to verify pod identity"
    loop = asyncio.get_running_loop()
    try:
        env_exists, pinned = await loop.run_in_executor(
            blocking_executor(), _read_pin_strict, cfg, name
        )
    except Exception as exc:  # noqa: BLE001
        # Pin state exists but cannot be positively read -> deny, never
        # treat as "unpinned" (that ambiguity is exactly the cross-repo hole).
        return f"cannot verify pod checkout pin: {runtime._redact(str(exc))}"
    if not env_exists:
        # No pin file: only safe when no pod under this global name is
        # ACTIVE — an active unit with a missing pin is a foreign pod we
        # cannot attribute; acting on it would stop/expose another repo's
        # gateway. Fail closed on active or unverifiable.
        try:
            active = (await pod_cli.listing()).pods
        except Exception as exc:  # noqa: BLE001
            return f"cannot verify active pods: {runtime._redact(str(exc))}"
        if name in active:
            return (
                f"pod {name!r} is active but has no checkout pin — refusing "
                "pod operation (unattributable pod identity)"
            )
        return None
    if not pinned:
        # Pin file EXISTS but carries no verifiable CHECKOUT -> ambiguous
        # pod identity; refuse rather than risk acting on a foreign pod.
        return (
            f"pod {name!r} has a pin file without a verifiable CHECKOUT — "
            "refusing pod operation (ambiguous pod identity)"
        )
    try:
        # Two realpath walks: off the loop, so a slow disk stalls only this guard.
        same = await asyncio.to_thread(_same_checkout, pinned, target["path"])
        if not same:
            return (
                f"pod {name!r} is pinned to a different checkout — refusing "
                "cross-repository pod operation (basename collision)"
            )
    except OSError as exc:
        return f"cannot resolve checkout paths for pod guard: {runtime._redact(str(exc))}"
    return None


#: What a pod start answers while its worktree is being removed or rebased.
_POD_START_REFUSAL = (
    "refusing: this worktree is being removed or rebased -- start its pod once that finishes"
)


async def _pod_up(
    name: str,
    memory: str = "",
    cpu: str = "",
    env: dict[str, str] | None = None,
    sign_in: str = "",
) -> dict:
    """Start the worktree's pod while holding the worktree's lock and reservation.

    The pod runs from the checkout a removal deletes, and its unit goes active from
    the ``pod up`` child at a moment no in-process check can observe. So the start
    holds ``_wt_lock(name)`` from its guard through its verification: a removal or
    rebase already holding the lock refuses this start, and a removal that arrives
    mid-start refuses itself. The check and the acquisition are adjacent with no
    intervening await, as in ``_worktree_remove``.

    ``_wt_lock`` is per process, and an agent's start runs in the gateway
    (``agent_pod_api``) while every removal runs in the backend. So the start also holds
    :func:`live.pod_start_reservation` on the checkout for the same span: the gateway
    refuses a removal lease on it meanwhile, and refuses this start while a removal
    holds one. In the backend the reservation grants and records nothing.

    The name is resolved first, because ``_wt_lock`` keeps its row for good: a name
    that names no worktree gets no row. The guard under the lock resolves it again,
    so a removal that lands in between still refuses the start.

    *memory* and *cpu* are passed to the CLI as ``--memory`` / ``--cpu``, which
    validates them against the host and records them in the pod's env file.
    *env* entries become ``--env=KEY=VALUE``, one argv element each so a value
    can never read as a flag; the CLI checks them against its allowlist.
    *sign_in* is ``host``, ``api-key``, ``host-login`` or ``none``, passed as ``--sign-in`` (the CLI
    records it for the pod); ``""`` leaves it out, so the saved ``pods.sign_in`` applies.
    """
    env_argv = [f"--env={key}={val}" for key, val in (env or {}).items()]
    sign_in_argv = [f"--sign-in={sign_in}"] if sign_in else []
    return await _pod_start(name, "up", [*_limit_argv(memory, cpu), *env_argv, *sign_in_argv])


def _limit_argv(memory: str, cpu: str) -> list[str]:
    """``--memory`` / ``--cpu`` argv for the CLI; the CLI is the validator."""
    argv: list[str] = []
    if memory:
        argv += ["--memory", memory]
    if cpu:
        argv += ["--cpu", cpu]
    return argv


#: What a start answers for a pod that already runs from this worktree's checkout.
ALREADY_RUNNING_NOTE = "already running: it was started outside this action, and is left as it is"
#: What it answers when that start also had settings to record for the pod's next boot.
RECORDED_NOTE = (
    "already running, and left running: the memory, cpu, env and sign_in given here (and any env "
    "override this call clears) are recorded and take effect when the pod restarts (pod_restart; "
    "on Windows, pod_down then pod_up)"
)
#: What a stop answers for a pod that was not running when it was asked.
ALREADY_STOPPED_NOTE = "already stopped: it was stopped outside this action"


async def _already_running(name: str, path: str) -> dict | None:
    """The answer for a pod *name* already up from *path*, read fresh; else None.

    Pods belong to the computer, and another app or a terminal may have started this
    one since the page last read it. ``pod up`` on a running pod does not restart it: it
    records the boot settings it is given for the next boot. So a start with nothing to
    record answers here, and one with settings still runs the CLI (:func:`_pod_start`).
    A pod that cannot be read, or that runs from another checkout, is the start's own
    checks' to refuse. ``health`` is what the pod's own API answered, 0 for no answer yet:
    :func:`_pod_start` answers from this read only for a pod that serves.
    """
    if not runtime._POD_AVAILABLE:
        return None
    try:
        doc = await pod_cli.status(name)
    except Exception:  # noqa: BLE001 - an unread pod is the start's own checks' to judge
        return None
    checkout = doc.get("checkout")
    if (
        doc.get("status") == "up"
        and doc.get("pin") == pod_cli.PIN_PINNED
        and isinstance(checkout, str)
        and await asyncio.to_thread(_same_checkout_or_false, checkout, path)
    ):
        return {
            "ok": True,
            "code": "already_running",
            "notice": ALREADY_RUNNING_NOTE,
            "name": name,
            "checkout": checkout,
            "port": doc.get("port") if isinstance(doc.get("port"), int) else None,
            "health": doc.get("health"),
        }
    return None


async def _pod_start(name: str, verb: str, extra: list[str]) -> dict:
    """Run ``pod up`` or ``pod restart`` under the worktree's lock and reservation.

    ``up`` first reads the pod fresh (:func:`_already_running`): one that already runs
    from this checkout is an ordinary answer when there is nothing to record or clear.
    With *extra* settings, or an env override to clear, the CLI still runs, which records
    them for the next boot and leaves the pod running; the answer says so. It also runs
    for a pod that is up and does not serve yet: it waits for the pod's health as a new
    start does, and fails when the pod never answers.
    """
    target, ferr = await repository._find_worktree(name)
    if target is None:
        return {"ok": False, "error": ferr or f"unknown worktree: {name!r}"}
    already = None
    records = False
    if verb == "up":
        already = await _already_running(name, target["path"])
        if already is not None:
            records = bool(extra) or await _overrides_to_clear(name)
            # The codes ``pod up`` itself takes for a pod that serves.
            if not records and already.get("health") in (200, 401, 403):
                return already
    worktree_lock = _wt_lock(name)
    if worktree_lock.locked():
        return {"ok": False, "error": _POD_START_REFUSAL}
    async with worktree_lock:
        # The worktree's lock holds in this process; the checkout's file lock holds
        # against another process (another app, a second copy) on the same worktree.
        async with checkout_lock.holding(
            target["path"], checkout_lock.worktree_lock_name(target["path"]), what=f"pod {verb} {name}"
        ) as busy:
            if busy is not None:
                return busy.refusal(f"a pod start or removal of {name}")
            async with live.pod_start_reservation(target["path"]) as reserved:
                if not reserved:
                    return {"ok": False, "error": _POD_START_REFUSAL}
                answer = await _pod_up_locked(name, verb, extra)
    if already is not None and answer.get("ok"):
        if records:
            answer.update(code="recorded_for_next_boot", notice=RECORDED_NOTE)
        else:
            answer.update(code="already_running", notice=ALREADY_RUNNING_NOTE)
    return answer


async def _pod_up_locked(name: str, verb: str = "up", extra: list[str] | None = None) -> dict:
    guard = await _pod_checkout_guard(name) or await pod_trust.start_refusal(name)
    if guard:
        return {"ok": False, "error": guard}
    # Resolve the node toolchain off the loop before building the pod env:
    # `pod up` runs the provision chain (npm ci + vite) when asked to.
    await runtime._warm_build_path()
    target, ferr = await repository._find_worktree(name)
    if target is None:
        return {"ok": False, "error": ferr or f"unknown worktree: {name!r}"}
    # `pod up --checkout` pins and boots this path under the lock; the handle names it back.
    checkout = await pods_seam.checkout(target["path"])
    cmd = runtime._find_cli() + ["pod", verb, name, "--json", *(extra or [])]
    # Every boot mints nothing: the handle an agent gets carries no credential, and the
    # owner's sign-in is the Open button's (``_pod_token``, through ``ctx.pods``).
    # `pod restart` never mints, so it takes no --no-token.
    if verb == "up":
        cmd += ["--checkout", checkout, "--no-token"]
    # On a host whose pods are detached processes (no systemd), the gateway runs the
    # pod CLI outside the sandbox (``ctx.pods.cli``); ``restart`` names the checkout the
    # pod must be pinned to. Elsewhere it is the sandboxed spawn, as before.
    answer = await pod_cli.gateway_cli(
        cmd[len(runtime._find_cli()) + 1 :], 180, checkout if verb == "restart" else None
    )
    if answer is not None:
        rc, stdout, stderr = answer
    else:
        rc, stdout, stderr = await runtime._run_cmd(
            cmd,
            cwd=repository._repo(),
            env=_pod_env(),
            timeout=180,
            keep_session_services=pod_cli.keeps_session_services([verb, *(extra or [])]),
        )
    if rc != 0:
        return {"ok": False, "error": runtime._redact(stderr or stdout)}
    try:
        handle = json.loads(stdout)
    except ValueError:
        handle = None
    booted = handle.get("checkout") if isinstance(handle, dict) else None
    # `pod restart` names the pin it booted, which an older pin may spell another way.
    if not isinstance(booted, str) or not (
        booted == checkout
        or (verb != "up" and await asyncio.to_thread(_same_checkout_or_false, booted, checkout))
    ):
        return await _refuse_another_checkout(name, checkout, booted)
    # Post-start verification (symmetry with _pod_down): rc==0 is not proof the
    # pod is up. Confirm the unit is actually active, else fail closed rather
    # than flash a false "started" — the same false-success class as a false
    # "stopped", in the opposite direction.
    if runtime._POD_AVAILABLE:
        try:
            active = (await pod_cli.listing()).pods
        except Exception as exc:  # noqa: BLE001
            return {
                "ok": False,
                "error": f"cannot verify pod start: {runtime._redact(str(exc))}",
            }
        if name not in active:
            return {"ok": False, "error": "pod not active after start"}
    # A CLI that still printed a token key (empty under --no-token) hands on nothing.
    handle.pop("token", None)
    handle["ok"] = True
    return handle


def _same_checkout_or_false(pinned: str, path: str) -> bool:
    """:func:`_same_checkout`, with a path that cannot be resolved read as another one."""
    try:
        return _same_checkout(pinned, path)
    except OSError:
        return False


async def _refuse_another_checkout(name: str, checkout: str, booted: object) -> dict:
    """Refuse a pod that did not boot *checkout*, stopping it only while its pin names it."""
    # ``--json`` (``pod_cli.down``): the shape the gateway's ``ctx.pods.cli`` admits
    # on a detached host, and a stop whose outcome is read rather than its exit alone.
    try:
        report = await pod_cli.down(name, checkout, timeout=_POD_DOWN_TIMEOUT_SECS)
        stopped = (
            "it was stopped"
            if report.outcome in (pod_cli.STOPPED, pod_cli.RECLAIMED)
            else f"it was not stopped: {report.error or report.refused or report.outcome}"
        )
    except pod_cli.PodCliError as exc:
        stopped = f"it was not stopped: {exc}"
    return {
        "ok": False,
        "error": runtime._redact(
            f"refusing: pod {name!r} did not report booting {checkout!r} "
            f"(it named {booted!r}); {stopped}"
        ),
    }


async def _pod_down(name: str) -> dict:
    """Stop the pod of worktree *name* and reclaim its home, through ``kirocrew pod down``.

    Each stop is one ``pod down --json --expect-checkout <checkout>``, so the CLI
    compares the pin with this checkout under the pod's name lock and tears down in the
    same hold: a ``pod up`` from another checkout cannot claim the name in between.

    A worktree still on disk is guarded first (:func:`_pod_checkout_guard`). Its stop
    answers ``ok`` for ``stopped`` and ``reclaimed``, and for a pin refusal with no pin
    at all: nothing this checkout started is there to stop, and a home left behind
    under no pin is attributable to no checkout, so it is left to ``kirocrew pod
    prune``. Either way the pod must then be gone from ``pod ls``, so a pod still
    running under no pin reports a failure.

    A worktree whose files are gone but whose git record is retained is torn down
    with ``--expect-missing`` against that recorded path: the CLI refuses while
    anything is back at it, because a new pod may own the name.
    """
    target, ferr = await repository._find_worktree(name)
    if target is not None:
        guard = await _pod_checkout_guard(name)
        if guard:
            return {"ok": False, "error": guard}
        # Read fresh: a pod stopped outside this action is an ordinary answer. The stop
        # still runs, as it reclaims a home the pod left.
        was_down = await _reads_down(name)
        # Against another process starting or removing this worktree's pod: the
        # checkout's file lock, as a start holds it. This process's own start or
        # removal holding it is not "elsewhere"; the CLI's name lock orders those.
        async with checkout_lock.holding(
            target["path"], checkout_lock.worktree_lock_name(target["path"]), what=f"pod down {name}"
        ) as busy:
            if busy is not None and not busy.held_here():
                return busy.refusal(f"a pod start, stop or removal of {name}")
            try:
                report = await pod_cli.down(name, target["path"], timeout=_POD_DOWN_TIMEOUT_SECS)
            except pod_cli.PodCliError as exc:
                return {"ok": False, "error": str(exc)}
        nothing_to_stop = (
            report.outcome == pod_cli.FAILED
            and report.refused == pod_cli.REFUSED_EXPECT_CHECKOUT
            and report.pin == pod_cli.PIN_ABSENT
        )
        if not (report.done or nothing_to_stop):
            return {"ok": False, "error": f"pod {name!r} was not stopped: {report.describe()}"}
        # Post-stop verification: the CLI's answer is NOT proof the unit stopped (a
        # broken `-m` entry point can no-op, and an unpinned pod is never stopped
        # here). Re-check the live unit state and fail CLOSED if the pod is still
        # active -- mirrors the post-shutdown recheck in _worktree_remove so
        # "Stopped" is never reported for a pod still running.
        if runtime._POD_AVAILABLE:
            try:
                active = (await pod_cli.listing()).pods
            except Exception as exc:  # noqa: BLE001
                return {
                    "ok": False,
                    "error": f"cannot verify pod shutdown: {runtime._redact(str(exc))}",
                }
            if name in active:
                return {"ok": False, "error": "pod still active after shutdown"}
        # A stop the CLI reports as ``stopped`` stopped a running pod, whatever the read
        # before it saw; only a stop that found nothing running is "already stopped".
        if was_down and report.outcome != pod_cli.STOPPED:
            return {"ok": True, "error": None, "code": "already_stopped", "notice": ALREADY_STOPPED_NOTE}
        return {"ok": True, "error": None}

    recorded, rerr = await repository._find_retained_worktree_path(name)
    if recorded is None:
        return {"ok": False, "error": ferr or rerr or f"worktree not found: {name!r}"}
    if not runtime._POD_AVAILABLE:
        return {"ok": False, "error": ferr or f"worktree not found: {name!r}"}
    try:
        report = await pod_cli.down(
            name, recorded, expect_missing=True, timeout=_POD_DOWN_TIMEOUT_SECS
        )
    except pod_cli.PodCliError as exc:
        return {"ok": False, "error": f"cannot reclaim pod: {exc}"}
    if report.done:
        return {"ok": True, "error": None}
    return {"ok": False, "error": f"pod {name!r} was not reclaimed: {report.describe()}"}


async def _reads_down(name: str) -> bool:
    """Whether pod *name* is not running now; pods that cannot be listed are not down."""
    if not runtime._POD_AVAILABLE:
        return False
    try:
        return name not in (await pod_cli.listing()).pods
    except Exception:  # noqa: BLE001 - an unread listing proves nothing
        return False


async def _pod_restart(name: str, memory: str = "", cpu: str = "") -> dict:
    """Restart a pod in place through ``kirocrew pod restart``, keeping its home.

    The pod's sessions, config, installed apps and downloaded models survive, and
    a new *memory* / *cpu* ceiling takes effect. Reclaiming the home is
    ``pod down``'s job alone. Same lock and reservation as :func:`_pod_up`, so the
    caller gets the same handle shape back, with no token in it.

    On Windows ``pod restart`` refuses (a Windows pod cannot start again over the
    state its stop keeps), so there the button keeps its down-then-up behaviour
    and the home is reclaimed.
    """
    if IS_WINDOWS:
        # Check before the down: a refused up would otherwise leave the pod's home
        # reclaimed and nothing started in its place.
        refusal = await pod_trust.start_refusal(name)
        if refusal:
            return {"ok": False, "error": refusal}
        r = await _pod_down(name)
        if not r.get("ok"):
            return {"ok": False, "error": f"pod shutdown failed: {r.get('error')}"}
        r = await _pod_up(name, memory, cpu)
        if not r.get("ok"):
            r["error"] = f"the pod was stopped to restart it and did not start again, so it is stopped now: {r.get('error')}"
        return r
    return await _pod_start(name, "restart", _limit_argv(memory, cpu))


async def _pinned_checkout(name: str) -> tuple[str, str]:
    """``(checkout, "")`` for the worktree *name*, or ``("", why)`` when there is none."""
    target, ferr = await repository._find_worktree(name)
    if target is None:
        return "", ferr or f"unknown worktree: {name!r}"
    return await pods_seam.checkout(target["path"]), ""


async def _pod_token(name: str, request: Any) -> dict:
    """The owner's sign-in link for worktree *name*'s pod: ``{ok, token, url}``.

    Minted by ``ctx.pods.mint_token`` for the owner's own dashboard *request*, which
    the seam passes through the owner gate and then admits for the machine owner alone,
    so an app token and a Shared Crew member are each refused. The seam compares the
    pod's pin with this worktree's checkout under the pod's lock, in the hold the mint
    runs in; the guard before it gives the same refusals the other pod verbs give.
    """
    pods = pods_seam.seam()
    if pods is None:
        return {
            "ok": False,
            "refused": pods_seam.UNAVAILABLE,
            "error": pods_seam.SIGN_IN_UNAVAILABLE,
        }
    guard = await _pod_checkout_guard(name)
    if guard:
        return {"ok": False, "error": guard}
    checkout, error = await _pinned_checkout(name)
    if error:
        return {"ok": False, "error": error}
    try:
        signed = await pods.mint_token(name, expected_checkout=checkout, request=request)
    except (pods.Refused, pods.Failed) as exc:
        return pods_seam.failure(exc)
    return {"ok": True, "token": signed.token, "url": f"{signed.base_url}/?token={signed.token}"}


async def _pod_api(name: str, method: str, path: str, body: str | None = None) -> dict:
    """One request to worktree *name*'s pod API, through ``ctx.pods.api``.

    The gateway mints the pod's credential, spends it on this one request and drops
    it, and scrubs it from the answer, so nothing here holds it. A read goes as ``GET``
    and a write as named with *body*; a route that mints or returns a credential, or a
    read only the pod's owner may make, is refused with nothing sent. The pod must be pinned to this
    worktree's checkout, compared under the pod's lock. The seam writes the call's one
    Security Event Log row.
    """
    pods = pods_seam.seam()
    if pods is None:
        return {"ok": False, "refused": pods_seam.UNAVAILABLE, "error": pods_seam.READ_UNAVAILABLE}
    checkout, error = await _pinned_checkout(name)
    if error:
        return {"ok": False, "error": error}
    try:
        answer = await pods.api(name, method, path, body, expected_checkout=checkout)
    except (pods.Refused, pods.Failed) as exc:
        return pods_seam.failure(exc)
    return {"ok": True, "status": answer.status, "body": answer.body}


async def _pod_logs(name: str, n: int = 120) -> dict:
    guard = await _pod_checkout_guard(name)
    if guard:
        return {"ok": False, "error": guard}
    if not pod_cli.is_pod_name(name):
        return {"ok": True, "logs": ""}  # no pod can have logged under it
    try:
        doc = await pod_cli.run_json(["logs", name, "--json", "-n", str(n)], timeout=30)
    except pod_cli.PodCliError as exc:
        return {"ok": False, "error": str(exc)}
    if not isinstance(doc, dict) or not isinstance(doc.get("log"), str):
        return {"ok": False, "error": "pod logs returned an unexpected shape"}
    return {"ok": True, "logs": runtime._redact(doc["log"])}


async def _pod_status(name: str) -> dict:
    """One pod's unit state, port and health, as ``kirocrew pod status`` reports it.

    Delegated to the CLI rather than recomposed from the pod runtime's ``is_active``,
    ``derive_port`` and ``health`` so there is ONE definition of what a pod's
    status is. A second composition here would drift from the CLI's the first time
    either side learned a new health verdict (``HEALTH_FOREIGN`` is already one),
    and an agent comparing the two would be told different things about one pod.
    """
    guard = await _pod_checkout_guard(name)
    if guard:
        return {"ok": False, "error": guard}
    try:
        parsed = await pod_cli.run_json(["status", name, "--json"], timeout=30)
    except pod_cli.PodCliError as exc:
        return {"ok": False, "error": str(exc)}
    if not isinstance(parsed, dict):
        return {"ok": False, "error": "pod status returned an unexpected shape"}
    return {"ok": True, **parsed}


async def _pod_ls() -> dict:
    """Every pod ACTIVE on this host, not only this repo's.

    Deliberately unscoped: the answer's whole use is collision reasoning (which
    ports are taken, what is already running), and a list filtered to one repo's
    worktrees would omit exactly the pod that explains a refusal. Read-only and
    name/port/health only -- it exposes no other checkout's contents.

    ``repository._repo()`` raises when no main checkout is configured. That is NOT
    caught here: it is raised on every branch of every pod verb (cwd, ``_pod_env``,
    and inside ``_pod_checkout_guard``'s discovery chain), so the agent surface
    catches it once at the handler instead of each helper catching its own branch.
    """
    try:
        parsed = await pod_cli.run_json(["ls", "--json"], timeout=30)
    except pod_cli.PodCliError as exc:
        return {"ok": False, "error": str(exc)}
    if not isinstance(parsed, list):
        return {"ok": False, "error": "pod ls returned an unexpected shape"}
    return {"ok": True, "pods": parsed}


async def _pod_provision(name: str) -> dict:
    guard = await _pod_checkout_guard(name)
    if guard:
        return {"ok": False, "error": guard}
    # Check, start, and record under ONE lock — releasing between the check
    # and the record lets two queued requests both observe "no active run".
    async with fleet_state._PROVISION_LOCK:
        prev = fleet_state._PROVISION_INFLIGHT.get(name)
        if prev:
            async with runtime._RUNS_LOCK:
                running = runtime._RUNS.get(prev, {}).get("status") == "running"
            if running:
                return {"ok": False, "error": "provision already running", "run_id": prev}
        await runtime._warm_build_path()
        plan = await sandboxed_argv_async(
            runtime._find_cli() + ["pod", "provision", name], mode="strict", env=_pod_env()
        )
        p_cleanup = plan[2]
        rid = await runtime._start_run(
            "provision " + name,
            # The issued plan, started by the backend SDK under the build resource
            # profile: provisioning runs worktree-controlled pip/npm code, and vite/npm
            # need more descriptors than the tool profile's 1024.
            functools.partial(
                spawn_limited,
                plan,
                profile="build",
                stdin=None,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
                cwd=repository._repo(),
                start_new_session=True,
            ),
            cleanup_paths=[p_cleanup] if p_cleanup else None,
            # Provisioning builds .venv and the SPA dist INSIDE the worktree
            # that `du -sm` measures, so a completed (or killed-partway) run
            # materially changes disk use: drop the disk cache's freshness
            # stamp at every terminal state so the next /disk poll
            # re-aggregates instead of serving pre-provision totals.
            on_finish=fleet_state._disk_invalidate,
        )
        fleet_state._PROVISION_INFLIGHT[name] = rid
    return {"ok": True, "run_id": rid}


#: Output lines a provision status answer carries, newest last.
_PROVISION_TAIL_LINES = 40

#: The start of the line ``kirocrew pod provision`` refuses with while another
#: provision of the same pod holds its lock (core's ``pod.cli._provision_lock``): another
#: app, a terminal or a chat is building that worktree now.
_PROVISION_ELSEWHERE_MARK = "another provision of "


def provision_code(run: dict | None) -> str:
    """``"provision_elsewhere"`` for a provision that found another one running; else ``""``.

    Read from the run's own output, as the CLI prints it, so this app's record of its
    own runs (``_PROVISION_INFLIGHT``) is never taken for the computer's.
    """
    if not isinstance(run, dict) or not str(run.get("label") or "").startswith("provision "):
        return ""
    if run.get("status") == "running" or run.get("exit_code") == 0:
        return ""
    out = run.get("output") or []
    return "provision_elsewhere" if any(_PROVISION_ELSEWHERE_MARK in str(line) for line in out) else ""


async def _pod_provision_status(name: str, run_id: str) -> dict | None:
    """The state of provision run *run_id* for *name*, or None when it is not that run.

    Only the run this process recorded for that worktree answers, so a run id from
    another worktree or another process reads as unknown. Lines are redacted.
    """
    async with fleet_state._PROVISION_LOCK:
        if fleet_state._PROVISION_INFLIGHT.get(name) != run_id:
            return None
    async with runtime._RUNS_LOCK:
        run = runtime._RUNS.get(run_id)
        if run is None:
            return None
        return {
            "status": run.get("status"),
            "exit_code": run.get("exit_code"),
            "code": provision_code(run),
            "output": [
                runtime._redact(line)
                for line in list(run.get("output") or [])[-_PROVISION_TAIL_LINES:]
            ],
        }


async def _pod_provision_dismiss(name: str, run_id: str) -> dict:
    """Forget one terminal provision run without racing a replacement run."""
    async with fleet_state._PROVISION_LOCK:
        if fleet_state._PROVISION_INFLIGHT.get(name) != run_id:
            return {"ok": True, "dismissed": False}
        async with runtime._RUNS_LOCK:
            if runtime._RUNS.get(run_id, {}).get("status") == "running":
                return {"ok": False, "error": "cannot dismiss a running provision"}
        fleet_state._PROVISION_INFLIGHT.pop(name, None)
    return {"ok": True, "dismissed": True}


# Per-worktree mutation locks: two concurrent /rebase requests for the same
# checkout could both pass the clean-state check, then one's failure path
# would `rebase --abort` the OTHER's in-flight rebase.
_WT_LOCKS: dict[str, LoopBoundLock] = {}


def _wt_lock(name: str) -> LoopBoundLock:
    return _WT_LOCKS.setdefault(name, LoopBoundLock())
