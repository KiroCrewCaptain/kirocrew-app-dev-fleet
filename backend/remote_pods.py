"""Pods on a host Dev Fleet launched, through ``ctx.hosts.pod*`` (the ``hosts.pod`` App Kit level).

A remote host is a machine Kiro Crew's cloud launcher started for this app
(``hosts_seam``). From the ``hosts.pod`` level the same seam runs a pod there: ``up`` ships the
commits of the worktree's ``HEAD`` that public ``main`` lacks (a git bundle over an SSM
port forward) and starts ``kirocrew pod up --provision`` on the host, and ``status``,
``restart``, ``down`` and ``logs`` run the host's own pod CLI. ``pod_api`` sends one GET
or HEAD, and ``pod_open`` gives the machine owner's own request a ``127.0.0.1`` link
through a local forward that closes after two hours (or when the pod goes down: core's
``down`` closes it).

What is shipped is ``HEAD``, never the working tree: a worktree with uncommitted changes
is started anyway, and the answer says the changes did not travel. The host builds the
pod (venv and SPA) after ``up`` returns, which takes minutes, so ``up`` answers at once
and ``status`` reports the phase: ``starting``, ``receiving``, ``fetching``,
``provisioning``, then ``up`` or ``failed``.

Every call here raises ``hosts_seam.HostCallError`` with the sentence for its code, the
same table as the host calls. No pod token reaches this module except the one
``pod_open`` answers for the owner's own request, which is handed to the page and to
nothing else (no log, no audit row, no agent tool).
"""

from __future__ import annotations

import asyncio
import math
import os
import re
import urllib.parse
from typing import Any

from . import _host, checkout_lock, checkout_resolution, cli_text, hosts_attach, hosts_seam, live, pod_trust, repository

#: A pod name the host accepts (core's ``host_pods_sdk._NAME_RE``).
POD_NAME_RE = re.compile(r"[a-z0-9][a-z0-9-]{0,39}\Z")

#: The phases of a remote pod that is still on its way up.
IN_FLIGHT_PHASES = frozenset({"starting", "receiving", "fetching", "provisioning", "key_wait"})
#: The phase of a pod that will not come up. Kiro Crew has no other: it judges a job that
#: died or stalled on every status read and answers ``failed`` with an ``error`` that
#: starts with one of :data:`FAILURE_KINDS`.
FAILED_PHASES = frozenset({"failed"})
#: The ``error`` prefixes of a failed job Kiro Crew judged dead or stuck: the job ended
#: without finishing, a phase ran past ``limits().max_pod_phase_secs``, or the host's
#: service manager stopped the job.
FAILURE_KINDS = ("job_gone", "phase_timed_out", "job_stopped")

#: Kiro Crew's bound on one phase when its ``limits()`` gives none
#: (``max_pod_phase_secs``, 1800 today).
DEFAULT_PHASE_BOUND_SECS = 30 * 60
#: How long an in-flight phase may run with the host's job not running before it reads
#: "may be stuck", on a host that sends no ``phase_since``: a job that has just handed
#: over can read stopped for a moment.
_JOB_GONE_GRACE_SECS = 120
#: The most of a status answer's ``log_tail`` handed on.
_MAX_LOG_TAIL = 8000

#: ``(job_id, name) -> (phase, first seen)``: when this gateway first read each phase.
#: An ``up``, ``restart`` or ``down`` starts the pod's timing again (:func:`_phase_restarted`):
#: the pod may report the same phase as before it, and that is a new run of the phase.
_PHASE_SEEN: dict[tuple[str, str], tuple[str, float]] = {}


#: The last send of each pod this gateway started, ``(job_id, name)`` to its facts: what
#: the status answer carries, so the row shows them whoever started the pod (the page or
#: an agent). Kept in memory: a restart of the gateway forgets them, as the page does.
_LAST_SEND: dict[tuple[str, str], dict[str, Any]] = {}
#: The send facts an ``up`` answers, the ones a status answer repeats.
SEND_KEYS = (
    "commit", "mode", "outcome", "previous_commit", "pack", "sent_bytes", "pack_note", "timings", "seconds",
    "fetch_bases", "key_delivered", "sign_in_code", "sign_in_note",
)
#: What an ``up`` on an attached host says of the pod's sign-in: whether the pods' key was
#: carried there, Kiro Crew's code for it, and its one sentence (absent on a launched host).
SIGN_IN_KEYS = ("key_delivered", "sign_in_code", "sign_in_note")
#: What an ``up`` did to the pod: ``starting`` (a new start), ``already_running`` (it runs that
#: commit: nothing sent, nothing restarted) or ``rebuilding`` (it ran another commit). A Kiro
#: Crew that does not say reads as ``starting``.
UP_OUTCOMES = ("starting", "already_running", "rebuilding")


def _phase_restarted(job_id: str, name: str) -> None:
    """Forget when this gateway first read the pod's phase: a new run of it begins."""
    _PHASE_SEEN.pop((job_id, name), None)


#: How long a link from ``pod_open`` stays open, as core sets it.
OPEN_HOURS = 2

_VERBS = ("status", "restart", "down", "logs")
_MAX_LINES = 500
_POD_START_REFUSAL = (
    "refusing: this worktree is being removed or rebased -- start its pod once that finishes"
)


def _seam() -> Any:
    """``ctx.hosts`` with its ``hosts.pod``-level calls, or the "needs a newer Kiro Crew" refusal."""
    seam = hosts_seam.seam()
    if seam is None or not hosts_seam.remote_pods_supported():
        raise hosts_seam.HostCallError(
            hosts_seam.REMOTE_PODS_UNAVAILABLE, hosts_seam.REMOTE_PODS_TEXT
        )
    return seam


async def _call(seam: Any, method: str, *args: Any, **kwargs: Any) -> Any:
    try:
        return await getattr(seam, method)(*args, **kwargs)
    except Exception as exc:  # noqa: BLE001 - every failure reads as one refusal
        raise hosts_seam.seam_error(seam, exc) from None


def _pod_name(name: str) -> str:
    if not POD_NAME_RE.fullmatch(name):
        raise hosts_seam.HostCallError("invalid_pod_name", hosts_seam.text("invalid_pod_name"))
    return name


def _text(value: object, limit: int = 400) -> str:
    return value[:limit] if isinstance(value, str) else ""


def _int(value: object) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) else 0


async def _head_and_dirty(path: str) -> tuple[str, bool]:
    """The worktree's ``HEAD`` (40 hex) and whether it has uncommitted changes."""
    head = await repository._git(path, "rev-parse", "HEAD")
    if not head or not re.fullmatch(r"[0-9a-f]{40}", head):
        raise hosts_seam.HostCallError("checkout_not_git", hosts_seam.text("checkout_not_git"))
    status = await repository._git(path, "status", "--porcelain")
    return head, bool(status)


def up_takes_fetch_bases() -> bool:
    """Whether the app may pass ``fetch_bases`` to the gateway's ``ctx.hosts.pod``.

    One rule: the LEVEL decides. The gateway must report
    ``OPTIONAL_SEAM_LEVELS["hosts.pod.fetch_bases"]`` or above, as the repository's rule
    is that an app checks the level before it passes a keyword a seam gained. The
    signature probe only guards a gateway that reports the level and still lacks the
    keyword (a build between merges): both must hold, so a host below the level is never
    sent it, whatever its ``pod`` signature says.
    """
    import inspect

    if _host.sdk_level() < _host.OPTIONAL_SEAM_LEVELS["hosts.pod.fetch_bases"]:
        return False
    call = getattr(hosts_seam.seam(), "pod", None)
    if not callable(call):
        return False
    try:
        return "fetch_bases" in inspect.signature(call).parameters
    except (TypeError, ValueError):
        return False


#: How an ``up`` went about the earlier file versions a partial clone lacks (``fetch_bases``):
#: ``unsupported`` (this Kiro Crew cannot fetch them: :func:`up_takes_fetch_bases` is false,
#: the same test that hides the page's button), ``off`` (it can, and the owner has not
#: agreed), ``fetched`` (asked, and the note says nothing was left out), ``not_fetched``
#: (asked, and Kiro Crew says why not), ``partly`` (fetched, some still missing).
FETCH_STATES = ("unsupported", "off", "fetched", "not_fetched", "partly")


#: Where Kiro Crew's note gives its command: the git object ids are in the text after it.
#: "or run: " and "or run this in that same clone (...): " (core's wordings), and the
#: refusal's "Fetch them once: ". The clause before the colon is the note's own prose: it
#: holds no colon, and the command starts after the first ": " that follows it.
_NOTE_COMMAND = re.compile(r"(?:\bor run\b[^:]{0,80}|\bFetch them once): ")
#: A whole git object id (SHA-1 or SHA-256), not part of a longer word.
_NOTE_OID = re.compile(r"(?<![0-9A-Za-z])(?:[0-9a-f]{64}|[0-9a-f]{40})(?![0-9A-Za-z])")


def scrub_note(note: str) -> str:
    """Kiro Crew's ``pack_note``, scrubbed, keeping the object ids of the command it gives.

    The outbound pass may read a 40-character hex word as a credential, which masks every
    id of the one command the note gives. Only the ids the note's own structure places
    in that command (the text after "or run ...: " or "Fetch them once: ") are held out of
    the pass, as placeholders put back after it; the rest of the note, and any hex word
    before the command, goes through the pass as everything else does.
    """
    found = list(_NOTE_COMMAND.finditer(note))
    if not found:
        return _host.scrub(note)
    at = found[-1].end()
    head, command = note[:at], note[at:]
    ids: list[str] = []

    def _hold(m: re.Match[str]) -> str:
        ids.append(m.group(0))
        return f"__oid{len(ids) - 1}__"

    held = _NOTE_OID.sub(_hold, command)
    if any(f"__oid{i}__" in note for i in range(len(ids))):
        return _host.scrub(note)  # the note already spells a placeholder: hold nothing
    out = _host.scrub(head + held)
    for i, oid in enumerate(ids):
        out = out.replace(f"__oid{i}__", oid)
    return out


#: What Kiro Crew's app mask leaves where a 40-character word stood
#: (``launch_failure_log.masked_for_app``, through ``hosts_sdk._redacted``).
_MASKED = "<secret>"


def fill_view(value: object) -> dict[str, Any] | None:
    """Kiro Crew's ``fill`` beside ``pack_note``: the data the note's command is made from.

    ``{"checkout", "head", "boundary": [...], "remote"}``, none of it a secret, so it does
    not pass through the app mask the prose does. ``None`` for a core that does not send it,
    or for anything not in that shape (every id a whole object id).
    """
    if not isinstance(value, dict):
        return None
    head, boundary = _oid(value.get("head")), value.get("boundary")
    if not head or not isinstance(boundary, list) or len(boundary) > 64 or not all(_oid(b) for b in boundary):
        return None
    return {
        "head": head,
        "boundary": [str(b) for b in boundary],
        "checkout": _text(value.get("checkout"), 4096),
        "remote": _text(value.get("remote"), 200),
    }


def restore_note(note: str, fill: dict[str, Any] | None) -> str:
    """*note* with the ids Kiro Crew's app mask took out of its command put back from *fill*.

    The command core writes names the boundary commits (``for b in ...``) and then the head,
    in that order, and the mask leaves one ``<secret>`` for each. They are filled in that
    order only when their count is one the command can have (some boundary ids, then the
    head); otherwise, or with no *fill*, the command is cut off: a command with ``<secret>``
    in it fails in a shell, and the page's Fetch them (``fetch_bases``) does the same fetch.
    """
    found = list(_NOTE_COMMAND.finditer(note))
    if not found:
        return note
    at = found[-1].end()
    head, command = note[:at], note[at:]
    holes = command.count(_MASKED)
    if not holes:
        return note
    if fill and 1 <= holes <= len(fill["boundary"]) + 1:
        ids = [*fill["boundary"][: holes - 1], fill["head"]]
        parts = command.split(_MASKED)
        return head + "".join(part + (ids[i] if i < len(ids) else "") for i, part in enumerate(parts))
    return head[: found[-1].start()].rstrip(" ,;") + "."


def _fetch_state(supported: bool, asked: bool, note: str) -> str:
    if not supported:
        return "unsupported"
    if not asked:
        return "off"
    if note.startswith("fetch_bases not fetched"):
        return "not_fetched"
    if note.startswith("fetch_bases fetched, but"):
        return "partly"
    return "fetched"


async def _pods_refusal(job_id: str) -> str:
    """``hosts_seam.pods_refusal`` for host *job_id*, or ``""`` (a host the overview cannot
    read is left to the seam's own answer)."""
    try:
        view = await hosts_seam.overview()
    except Exception:  # noqa: BLE001 - the start itself answers what went wrong
        return ""
    row = next((h for h in view.get("hosts") or [] if h.get("job_id") == job_id), None)
    return str(row.get("pods_refusal") or "") if row else ""


#: The host job's failure codes that have their own sentence (``code: detail`` in ``error``).
_JOB_CODES = ("driver_unsupported", "port_busy")
#: A status read of a pod recorded up whose host says it is not: the sentence says it all,
#: and the row offers Start pod.
POD_GONE_CODES = ("host_restarted", "pod_stopped")


def _worded(error: str) -> str:
    """A host job's ``code: detail`` with the code's own sentence first, the detail after."""
    head, sep, rest = error.partition(":")
    code = head.strip()
    if sep and code in POD_GONE_CODES:
        return hosts_seam.text(code)
    if sep and code in _JOB_CODES:
        detail = rest.strip()
        return hosts_seam.text(code) + (f" ({detail})" if detail else "")
    return error


def gone_code(error: str) -> str:
    """Which of :data:`POD_GONE_CODES` *error* starts with, or ``""``."""
    head = error.split(":", 1)[0].strip()
    return head if head in POD_GONE_CODES else ""


async def up(job_id: str, worktree: str) -> dict[str, Any]:
    """Ship the worktree's ``HEAD`` to host *job_id* and start its pod there.

    Returns at once: ``{ok, host, name, commit, mode, sent_bytes, phase, dirty}``. The
    host provisions the pod afterwards; follow it with :func:`status`.
    """
    seam = _seam()
    name = _pod_name(worktree)
    target, ferr = await repository._find_worktree(name)
    if target is None:
        raise hosts_seam.HostCallError("unknown_worktree", ferr or f"unknown worktree: {name!r}")
    refusal = await pod_trust.start_refusal(name)
    if refusal:
        raise hosts_seam.HostCallError("pod_not_trusted", refusal)
    # A host Kiro Crew says takes no pod (no pod transport, a preflight that did not pass):
    # refused here, before anything is fetched, sent or checked out there.
    cannot = await _pods_refusal(job_id)
    if cannot:
        raise hosts_seam.HostCallError(hosts_seam.NO_PODS, cannot)
    from .worktree_ops_pods import _wt_lock

    lock = _wt_lock(name)
    if lock.locked():
        raise hosts_seam.HostCallError("worktree_busy", _POD_START_REFUSAL)
    async with lock, checkout_lock.holding(
        target["path"], checkout_lock.worktree_lock_name(target["path"]), what=f"ship {name}"
    ) as busy:
        if busy is not None:
            err = hosts_seam.HostCallError(checkout_lock.BUSY_ELSEWHERE, busy.sentence(f"a pod start or removal of {name}"))
            err.holder = checkout_lock.holder_view(busy.holder)
            raise err
        # Held while the bundle is built from the checkout, so a removal lease on it is
        # refused meanwhile, as for a local start.
        async with live.pod_start_reservation(target["path"]) as reserved:
            if not reserved:
                raise hosts_seam.HostCallError("worktree_busy", _POD_START_REFUSAL)
            checkout = await asyncio.to_thread(os.path.realpath, target["path"])
            commit, dirty = await _head_and_dirty(checkout)
            # The owner's agreement, remembered per checkout on the page; never an agent's.
            fetch = await asyncio.to_thread(checkout_resolution.fetch_bases_for, repository._repo())
            supported = up_takes_fetch_bases()
            extra = {"fetch_bases": True} if fetch and supported else {}
            raw = await _call(seam, "pod", job_id, "up", name, checkout=checkout, commit=commit, **extra)
    _phase_restarted(job_id, name)
    raw = raw if isinstance(raw, dict) else {}
    answer = _up_answer(job_id, name, raw, commit, dirty, supported, bool(extra))
    _LAST_SEND[(job_id, name)] = {k: answer[k] for k in SEND_KEYS}
    return answer


def _up_answer(job_id: str, name: str, raw: dict[str, Any], commit: str, dirty: bool, supported: bool, asked: bool) -> dict[str, Any]:
    """:func:`up`'s answer from Kiro Crew's *raw* one."""
    timings = _timings(raw.get("timings"))
    note = restore_note(_text(raw.get("pack_note"), 1200), fill_view(raw.get("fill")))
    already = raw.get("outcome") == "already_running"
    health = raw.get("health")
    return {
        "ok": True,
        "host": job_id,
        "name": name,
        "commit": _text(raw.get("commit"), 40) or commit,
        "outcome": raw.get("outcome") if raw.get("outcome") in UP_OUTCOMES else "starting",
        # The commit a ``rebuilding`` pod ran before; ``""`` otherwise.
        "previous_commit": _oid(raw.get("previous_commit")) if raw.get("outcome") == "rebuilding" else "",
        # ``bundle`` (commits sent), ``github`` (public main has it) or ``present`` (the
        # host already holds it); nothing is sent for the last two.
        "mode": _text(raw.get("mode"), 16),
        "pack": _text(raw.get("pack"), 16),
        "sent_bytes": _int(raw.get("sent_bytes")),
        # Why a bundle went whole (missing objects named, with the fetch that fills
        # them), redacted by Kiro Crew and scrubbed again; ``""`` when none.
        "pack_note": scrub_note(note) if note else "",
        "timings": timings,
        "seconds": round(sum(timings.values()), 1),
        "fetch_bases": _fetch_state(supported, asked, note),
        "phase": _text(raw.get("phase"), 32) or "starting",
        "dirty": dirty,
        # A pod that already runs that commit: its state as Kiro Crew read it on the host
        # (``status``, ``port``, ``health``); ``None`` for any other outcome.
        # Kiro Crew sends plain ints, ``0`` when the pod did not print one: read as not known.
        "status": (_text(raw.get("status"), 16) or None) if already else None,
        "port": (_int(raw.get("port")) or None) if already else None,
        "health": (_int(health) or None) if already else None,
        **sign_in_facts(raw),
    }


def sign_in_facts(raw: dict[str, Any]) -> dict[str, Any]:
    """:data:`SIGN_IN_KEYS` of an ``up`` or a ``status`` answer: ``key_delivered`` (``None``
    when not said), Kiro Crew's code (``pod_key_pending``, ``pod_key_not_acknowledged``,
    ``pod_key_not_carried``, ``""`` once delivered) and its sentence, scrubbed."""
    delivered = raw.get("key_delivered")
    code = _text(raw.get("sign_in_code"), 48)
    note = _host.scrub(_text(raw.get("sign_in_note"), 400))
    if code == KEY_NOT_CARRIED and _host.sdk_level() < _host.OPTIONAL_SEAM_LEVELS["hosts.attach_key"]:
        # This Kiro Crew carries no key to an attached host at all: the pod is signed out.
        delivered, note = False, KEY_NEEDS_NEWER
    return {
        "key_delivered": delivered if isinstance(delivered, bool) else None,
        "sign_in_code": code if code in hosts_attach.SIGN_IN_CODES else "",
        "sign_in_note": note,
    }


#: Kiro Crew's code for a pod on an attached host that got no key.
KEY_NOT_CARRIED = "pod_key_not_carried"
#: What a signed-out pod on an attached host says below ``hosts.attach_key``.
KEY_NEEDS_NEWER = (
    "Signing a pod on an attached host in with the pods' Kiro API key needs a newer Kiro Crew; "
    "this pod starts signed out."
)


def key_error_of(raw: dict[str, Any]) -> str:
    """Why the pods' key did not arrive (a status's ``key_error``), or ``""``."""
    code = _text(raw.get("key_error"), 40)
    return code if code in hosts_attach.KEY_ERRORS else ("key_failed" if code else "")


#: A step name Kiro Crew times (``build``, ``start``, ``send`` today), as the page shows it.
_TIMING_KEY = re.compile(r"[a-z][a-z_]{0,23}")
#: The most steps of one ``up`` handed on.
_MAX_TIMINGS = 8


def _timings(value: object) -> dict[str, float]:
    """``timings`` of an ``up`` answer: seconds per step, rounded to 0.1, in core's order.

    Whatever steps core sends (no step is required: an older core also sent ``check``,
    the merged one has ``build``, ``start`` and ``send``); a name that is not a short
    lower-case word, or a value that is not a finite non-negative number, is left out.
    """
    if not isinstance(value, dict):
        return {}
    out: dict[str, float] = {}
    for key, secs in value.items():
        if len(out) >= _MAX_TIMINGS:
            break
        if not isinstance(key, str) or not _TIMING_KEY.fullmatch(key):
            continue
        if isinstance(secs, (int, float)) and not isinstance(secs, bool) and math.isfinite(secs) and secs >= 0:
            out[key] = round(float(secs), 1)
    return out


def _oid(value: object) -> str:
    return value if isinstance(value, str) and re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", value) else ""


def send_line(answer: dict[str, Any]) -> str:
    """What an ``up`` sent, in one line: the mode, the pack, the size and the seconds."""
    commit = str(answer.get("commit") or "")[:12]
    secs = answer.get("seconds") or 0
    took = f", {secs:g} s" if secs else ""
    mode = answer.get("mode")
    if answer.get("outcome") == "already_running":
        return f"it already runs HEAD {commit}, so nothing was sent and it was not restarted{took}"
    if mode == "present":
        return f"the host already has HEAD {commit}, so nothing was sent{took}"
    if mode == "github":
        return f"public main has HEAD {commit}, so nothing was sent; the host fetches it{took}"
    pack = f"{answer['pack']} pack, " if answer.get("pack") else ""
    return f"shipped HEAD {commit} ({mode or 'bundle'}, {pack}{answer.get('sent_bytes') or 0} bytes{took})"


def _epoch(value: object) -> float:
    """Epoch seconds, or ``0.0`` (Kiro Crew's "unknown") for anything else."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0.0
    return float(value) if value > 0 and value == value and value != float("inf") else 0.0


def failure_kind(error: str) -> str:
    """Which of :data:`FAILURE_KINDS` *error* starts with, or ``""``."""
    head = error.split(":", 1)[0].strip()
    return head if head in FAILURE_KINDS else ""


#: The status keys Kiro Crew's ``ctx.hosts.pod(..., "status")`` answers itself; every
#: other key in the answer is one the host's own ``pod status --json`` printed and core
#: passed through (redacted, a value over its size cap ``None``): ``sign_in``,
#: ``sign_in_problem``, ``backend``, ``not_enforced`` and ``process`` today. Core keeps
#: that list (``host_pods_sdk.STATUS_PASS_KEYS``) off the seam, so this app takes what
#: core sends rather than a second copy of the list.
_CORE_STATUS_KEYS = frozenset({
    "job_id", "name", "phase", "commit", "job_running", "error", "log_tail",
    "phase_since", "updated_at", "status", "port", "health",
    "key_delivered", "sign_in_code", "sign_in_note", "key_error",
})
#: The longest passed-through value this app hands on, encoded.
_MAX_PASSED_CHARS = 4000
_PASSED_KEY = re.compile(r"[a-z][a-z0-9_]{0,39}\Z")


def _passed_value(value: object) -> object:
    """A passed-through value as it can be shown: a short string, a bool, ``None``, or a
    list of short strings; anything else is ``None``."""
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, str):
        return _host.scrub(value[:_MAX_PASSED_CHARS])
    if isinstance(value, list) and all(isinstance(v, str) for v in value):
        kept = [_host.scrub(v[:200]) for v in value[:32]]
        return kept if sum(len(v) for v in kept) <= _MAX_PASSED_CHARS else None
    return None


def passed_through(raw: dict[str, Any]) -> dict[str, Any]:
    """Every key core passed on from the host's ``pod status --json``, shown safely."""
    return {
        key: _passed_value(value)
        for key, value in raw.items()
        if isinstance(key, str) and key not in _CORE_STATUS_KEYS and _PASSED_KEY.fullmatch(key)
    }


def _pod_state(raw: dict[str, Any]) -> dict[str, Any]:
    raw_error = _text(raw.get("error"))
    error = _worded(raw_error)
    log_tail = raw.get("log_tail")
    return {
        **passed_through(raw),
        "status": _text(raw.get("status"), 16) or "down",
        "port": _int(raw.get("port")),
        "health": _int(raw.get("health")),
        "phase": _text(raw.get("phase"), 32),
        "commit": _text(raw.get("commit"), 40),
        "job_running": raw.get("job_running") is True,
        "error": _host.scrub(cli_text.relayed(error, "the host gave no reason beyond its log records")) if error else "",
        "failure_kind": failure_kind(raw_error),
        # The pod went down under a status read (the host restarted, or the pod stopped).
        "gone": gone_code(raw_error),
        # The pods' key on an attached host: how this pod signs in, and why the key did not arrive.
        **sign_in_facts(raw),
        "key_error": key_error_of(raw),
        "log_tail": _host.scrub(log_tail[-_MAX_LOG_TAIL:]) if isinstance(log_tail, str) else "",
        "phase_since": _epoch(raw.get("phase_since")),
        "updated_at": _epoch(raw.get("updated_at")),
    }


#: The bound read from core's ``limits()``, when, and from which seam, so a status read
#: costs no extra call: ``[bound, read_at, id(seam)]``. A rebound context reads it again.
_BOUND_CACHE: list[float] = []
_BOUND_TTL_SECS = 600


async def _phase_bound() -> int:
    """Kiro Crew's bound on one phase (``limits().max_pod_phase_secs``); else 30 minutes.

    Read only when the fallback timer needs it (a host that sends no ``phase_since``),
    and at most once per :data:`_BOUND_TTL_SECS` per seam (``limits()`` writes an audit row).
    """
    import time

    seam = _seam()
    if _BOUND_CACHE and _BOUND_CACHE[2] == id(seam) and time.time() - _BOUND_CACHE[1] < _BOUND_TTL_SECS:
        return int(_BOUND_CACHE[0])
    bound = DEFAULT_PHASE_BOUND_SECS
    try:
        limits = await _call(seam, "limits")
    except Exception:  # noqa: BLE001 - no bound read is the default bound
        limits = None
    raw = limits.get("max_pod_phase_secs") if isinstance(limits, dict) else None
    if isinstance(raw, int) and not isinstance(raw, bool) and raw > 0:
        bound = raw
    _BOUND_CACHE[:] = [float(bound), time.time(), float(id(seam))]
    return bound


async def _stuck(job_id: str, name: str, state: dict[str, Any]) -> dict[str, Any]:
    """``phase_secs`` and, on a host that sends no ``phase_since``, ``stuck`` with its reason.

    Kiro Crew judges a stalled or dead job itself on every status read, from the
    ``phase_since`` it sends, and answers ``failed`` (:data:`FAILURE_KINDS`). Only a host
    that sends no ``phase_since`` (``0.0``) leaves it to this gateway: then the phase is
    timed from when this gateway first read it, and an in-flight phase that has not
    moved past *bound*, or whose job is not running, reads "may be stuck".
    """
    import time

    now = time.time()
    phase = state["phase"]
    key = (job_id, name)
    since = state.get("phase_since") or 0.0
    reported = 0 < since <= now
    if reported:
        first = since
    else:
        seen = _PHASE_SEEN.get(key)
        first = seen[1] if seen and seen[0] == phase else now
    _PHASE_SEEN[key] = (phase, first)
    secs = int(now - first)
    out: dict[str, Any] = {"phase_secs": secs, "stuck": False, "stuck_reason": ""}
    if reported or phase not in IN_FLIGHT_PHASES:
        return out
    if secs >= await _phase_bound():
        out.update(stuck=True, stuck_reason="phase_unchanged")
    elif not state["job_running"] and secs >= _JOB_GONE_GRACE_SECS:
        out.update(stuck=True, stuck_reason="job_not_running")
    return out


async def verb(job_id: str, worktree: str, name_of_verb: str, *, lines: int = 100) -> dict[str, Any]:
    """``status``, ``restart``, ``down`` or ``logs`` of the pod on host *job_id*."""
    if name_of_verb not in _VERBS:
        raise hosts_seam.HostCallError("unknown_verb", hosts_seam.text("unknown_verb"))
    seam = _seam()
    name = _pod_name(worktree)
    kwargs: dict[str, Any] = {}
    if name_of_verb == "logs":
        kwargs["lines"] = max(1, min(_MAX_LINES, lines))
    raw = await _call(seam, "pod", job_id, name_of_verb, name, **kwargs)
    if name_of_verb in ("restart", "down"):
        # Before the stuck check below: the restarted pod's phase is timed from now.
        _phase_restarted(job_id, name)
    raw = raw if isinstance(raw, dict) else {}
    out: dict[str, Any] = {"ok": True, "host": job_id, "name": name}
    if name_of_verb == "down":
        _LAST_SEND.pop((job_id, name), None)
    if name_of_verb in ("status", "restart"):
        out.update(_pod_state(raw))
        # The last send this gateway made of the pod, whoever asked for it; ``None`` when
        # it made none since it started.
        out["send"] = _LAST_SEND.get((job_id, name))
        out["failed"] = out["phase"] in FAILED_PHASES
        out.update(await _stuck(job_id, name, out))
        out["in_flight"] = out["phase"] in IN_FLIGHT_PHASES and not out["stuck"]
    elif name_of_verb == "logs":
        out["logs"] = _host.scrub(_text(raw.get("pod_log"), 24_000))
        out["job_log"] = _host.scrub(_text(raw.get("job_log"), 24_000))
    else:
        out["outcome"] = _text(raw.get("outcome"), 64)
    return out


async def api(job_id: str, worktree: str, method: str, path: str) -> dict[str, Any]:
    """One GET or HEAD to the pod's API on host *job_id*: ``{ok, status, body}``."""
    seam = _seam()
    name = _pod_name(worktree)
    raw = await _call(seam, "pod_api", job_id, name, method, path)
    raw = raw if isinstance(raw, dict) else {}
    body = raw.get("body")
    # Kiro Crew answers a HEAD with the status alone (the pod saw a GET; its body is dropped).
    if method == "HEAD":
        body = ""
    return {"ok": True, "status": _int(raw.get("status")), "body": body if isinstance(body, str) else ""}


#: A pod link's host on this computer: ``127.0.0.1``, or the ``kc-pod-<port>[-<tag>].localhost``
#: name Kiro Crew opens a pod at so it gets a cookie jar of its own.
_LOOPBACK_POD_HOST = re.compile(r"127\.0\.0\.1|kc-pod-[0-9]{1,5}(-[a-z0-9]{1,16})?\.localhost")


def is_loopback_link(url: object) -> bool:
    """Whether *url* is an ``http`` link to a local forward on this computer, with a port."""
    if not isinstance(url, str):
        return False
    try:
        parts = urllib.parse.urlsplit(url)
        port = parts.port
    except ValueError:
        return False
    return parts.scheme == "http" and bool(port) and bool(_LOOPBACK_POD_HOST.fullmatch(parts.hostname or ""))


async def open_link(job_id: str, worktree: str, request: Any) -> dict[str, Any]:
    """A link to the pod for the machine owner's own *request*: ``{ok, url, expires_at}``.

    The URL carries the pod's sign-in token and goes to the page alone. It points at a
    local forward that closes after :data:`OPEN_HOURS` hours or when the pod goes down.
    """
    seam = _seam()
    name = _pod_name(worktree)
    raw = await _call(seam, "pod_open", job_id, name, request=request)
    raw = raw if isinstance(raw, dict) else {}
    url = raw.get("url")
    if not is_loopback_link(url):
        raise hosts_seam.HostCallError(hosts_seam.HOST_FAILED, hosts_seam.text(hosts_seam.HOST_FAILED))
    expires = raw.get("expires_at")
    return {
        "ok": True,
        "url": url,
        "forward": True,
        "expires_at": float(expires) if isinstance(expires, (int, float)) and not isinstance(expires, bool) else 0.0,
        "open_hours": OPEN_HOURS,
    }


async def close_link(job_id: str, worktree: str) -> dict[str, Any]:
    """Close the link :func:`open_link` opened: ``{ok, closed}``."""
    seam = _seam()
    raw = await _call(seam, "pod_close", job_id, _pod_name(worktree))
    return {"ok": True, "closed": isinstance(raw, dict) and raw.get("closed") is True}


async def listing() -> list[dict[str, Any]]:
    """Every remote host's pods by name: ``[{host, host_name, name}]``; ``[]`` below 105."""
    seam = hosts_seam.seam()
    if seam is None or not hosts_seam.remote_pods_supported():
        return []
    raw = await _call(seam, "list")
    out = []
    for host in raw if isinstance(raw, list) else []:
        view = hosts_seam.host_view(host)
        if view is None:
            continue
        for pod in view["pod_names"]:
            out.append({"host": view["job_id"], "host_name": view["name"], "name": pod})
    return out
