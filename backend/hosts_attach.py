"""An existing machine the owner attaches over SSH: every name Dev Fleet reads, in one place.

Kiro Crew's ``ssh_attach`` lane: the owner types an SSH destination, Kiro Crew runs one
preflight over the owner's own ssh, and the machine becomes a host this app lists through
``ctx.hosts``. The names below are Kiro Crew's (``apps/hosts_sdk.py``,
``dashboard/handlers_hosts_attach.py``, ``cloud/attach_engine.py``);
``ui/src/devFleetAttach.ts`` holds the page's copy, a test holds the two equal, and a
contract test holds them to Kiro Crew's code (it skips on a Kiro Crew without the lane).

Who may attach: the owner, on Kiro Crew's own owner routes, from the page or, through
``owner_actions`` (the owner's yes in the chat), from a chat. ``pod_host_rm`` on an
attached host detaches it without cleaning (``ctx.hosts.remove``): the machine and its
files stay. A detach that also deletes the host pods folder is the owner's.
"""

from __future__ import annotations

import re
from typing import Any

from . import _host

#: The lane of attached machines.
LANE = "ssh_attach"
#: The ``providers()`` row keys only this lane fills: ``attach`` is ``False`` for a lane
#: that launches, else ``{"notice", "key_notice"}`` (the one line shown before the owner
#: attaches, with ``{user}`` the remote user; ``key_notice`` is the line while pods sign in
#: with the Kiro API key saved for them, which a pod there then receives); ``removal`` is
#: ``detach`` or ``delete``.
ROW_ATTACH = "attach"
ROW_REMOVAL = "removal"
NOTICE = "notice"
KEY_NOTICE = "key_notice"
#: The two risk sentences' ids (Kiro Crew's ``attach_engine.ATTACH_NOTICE_ID`` and
#: ``ATTACH_KEY_NOTICE_ID``): a page shows its own translation under the id, and an
#: acknowledgment of the pods' key counts only when it sends ``notice_id`` back.
NOTICE_ID = "attach_notice"
KEY_NOTICE_ID = "attach_key_notice"
NOTICE_IDS = (NOTICE_ID, KEY_NOTICE_ID)
#: The keys of a lane row's ``attach`` object (an older Kiro Crew sends fewer of them).
ROW_ATTACH_KEYS = (NOTICE, KEY_NOTICE, "notice_id", "key_notice_id")
#: The key acknowledgment a Shared Crew teammate (not the machine owner) answered: the check
#: ran, nothing was acknowledged, and the owner must read the sentence and answer it.
OWNER_MUST_READ = "owner_must_read"
#: Kiro Crew's word for a remote user it could not name, in its sentences.
NO_USER = "the ssh user"
REMOVAL_DETACH = "detach"
REMOVAL_DELETE = "delete"
ROW_KEYS = (ROW_ATTACH, ROW_REMOVAL)

#: Kiro Crew's owner routes, and the ``permissions.api`` entries that admit them and nothing else.
ROUTE = "/api/hosts/attached"
CHECK_ROUTE = ROUTE + "/{job_id}/check"
DETACH_ROUTE = ROUTE + "/{job_id}/detach"
PAGE_ENTRIES = ("=" + ROUTE, ROUTE + "/*/check", ROUTE + "/*/detach")
#: The attach body's keys; ``acknowledged`` must be ``true`` after the page showed the notice.
BODY_KEYS = ("app", "destination", "port", "label", "acknowledged", "notice", "notice_id", "page_app")
#: What a ``not_acknowledged`` answer carries for the page to show first.
NOTICE_KEYS = ("remote_user", "hostname", "host_key_checked", "via_proxy", "notice", "notice_id", "notice_params")
#: What a detach answers.
DETACH_KEYS = ("detached", "pods_stopped", "pods_left", "cleaned", "key_left", "left_behind")

#: The owner routes' refusals.
REFUSALS = (
    "invalid_destination", "invalid_port", "unknown_app", "not_owner", "app_token",
    "target_not_granted", "attach_limit_reached", "already_attached", "not_acknowledged",
    "not_this_app", "unknown_host", "ssh_config_unreadable",
    # An acknowledged check: pods do not use the key, or the answer was not the owner's own.
    "pod_key_not_used", "owner_must_read",
)
#: The launch route's refusal on this lane (``ctx.hosts.launch``).
ATTACH_ONLY = "attach_only"
#: Why a preflight could not run, or what it found (one code, one sentence in ``missing``).
PREFLIGHT_ERRORS = (
    "host_key_unknown", "host_key_changed", "auth_failed", "cannot_reach",
    "proxy_tool_missing", "ssh_missing", "ssh_failed", "control_wedged",
    "platform_unsupported", "transport_timed_out", "no_answer", "host_not_ready",
    "no_tools", "no_python",
)
#: The code whose fix is one command in the owner's own terminal.
HOST_KEY_UNKNOWN = "host_key_unknown"
#: How pods run there: Kiro Crew installed on the host, bootstrapped from the sent
#: checkout, or neither yet.
DRIVERS = ("installed", "bootstrap", "none")

#: The keys of a host view's ``attach`` object (``False`` on a launched host); an older Kiro
#: Crew sends no ``destination``.
HOST_KEYS = (
    "destination", "port", "remote_user", "hostname", "host_key_checked", "via_proxy", "attached_at", "preflight",
    # The pods' Kiro API key on this host (absent on an older Kiro Crew).
    "key_acknowledged", "key_delivered", "key_remove_pending", "key_remove_error",
)
#: How an ``up`` on an attached host says the pod signs in: the key goes and the host waits
#: for it (``key_wait``), the owner has not acknowledged the key for this host, or no key goes.
SIGN_IN_CODES = ("pod_key_pending", "pod_key_not_acknowledged", "pod_key_not_carried")
#: Why the key did not arrive (``key_error`` on a status).
KEY_ERRORS = (
    "key_wait_timed_out", "key_pack_refused", "key_not_waiting", "key_python_unusable",
    "key_not_confined", "key_save_failed", "key_busy", "key_removed",
)
#: An ``up`` refused while a pending removal of the key from the host fails.
KEY_REMOVE_FAILED = "pod_key_remove_failed"
#: The preflight's keys this app reads. ``reached`` (the host job answered), ``tool_paths``
#: (where each tool was found: ``non_login``, ``login`` or ``""``) and ``missing_command``
#: (the program a proxy command could not find) are absent on an older Kiro Crew.
PREFLIGHT_KEYS = (
    "ok", "code", "platform", "arch", "driver", "driver_reason", "missing", "warnings", "checked_at",
    "reached", "tool_paths", "missing_command",
)
#: The tools a preflight says it found, and where.
TOOL_NAMES = ("git", "node", "npm", "kirocrew", "python")
TOOL_ORIGINS = ("non_login", "login", "")
#: Kiro Crew's ``left_behind`` for a detach of a host it never reached.
NOTHING_MADE = "Nothing was made on the host: this product never reached it."
#: The limits' keys of attached hosts, counted apart from launched ones.
LIMIT_KEYS = ("max_attached_per_app", "attached")

#: Core's refusal of a check or a detach of a host attached for another app.
NOT_THIS_APP = "not_this_app"
#: What ``pod_host_rm`` answers for an attached host.
DETACHED_TEXT = (
    "Host {job_id} is detached: Dev Fleet forgets it here, and the machine stays."
)


def _str(value: object, limit: int) -> str:
    return value[:limit] if isinstance(value, str) else ""


def _strings(value: object, limit: int = 12) -> list[str]:
    if not isinstance(value, list):
        return []
    return [m[:300] for m in value if isinstance(m, str) and m][:limit]


def is_attach_row(row: object) -> bool:
    """Whether a ``providers()`` row is a lane the owner attaches machines on."""
    return isinstance(row, dict) and isinstance(row.get(ROW_ATTACH), dict)


def notice_of(row: object) -> str:
    """The lane's notice line (``{user}`` still in it), or ``""``."""
    attach = row.get(ROW_ATTACH) if isinstance(row, dict) else None
    return _str(attach.get(NOTICE), 400) if isinstance(attach, dict) else ""


def notice_id_of(row: object, *, key: bool) -> str:
    """The lane's id for one of its two sentences (``notice_id``, ``key_notice_id``), or ``""``."""
    attach = row.get(ROW_ATTACH) if isinstance(row, dict) else None
    value = attach.get("key_notice_id" if key else "notice_id") if isinstance(attach, dict) else None
    return value if value in NOTICE_IDS else ""


def key_notice_of(row: object) -> str:
    """The lane's line while pods sign in with the key (``{user}`` still in it), or ``""``."""
    attach = row.get(ROW_ATTACH) if isinstance(row, dict) else None
    return _str(attach.get(KEY_NOTICE), 400) if isinstance(attach, dict) else ""


def removal_of(row: object) -> str:
    """What removing a host of the lane does: ``detach`` or ``delete`` (a row that does not say)."""
    value = row.get(ROW_REMOVAL) if isinstance(row, dict) else None
    return REMOVAL_DETACH if value == REMOVAL_DETACH else REMOVAL_DELETE


#: A program name a preflight may name: one word, no path separators beyond a plain path.
_COMMAND = re.compile(r"[A-Za-z0-9._+/-]{1,64}")


def _missing_command(raw: dict[str, Any]) -> str:
    value = raw.get("missing_command")
    return value if isinstance(value, str) and _COMMAND.fullmatch(value) else ""


def _tool_paths(value: object) -> dict[str, str] | None:
    """Where the preflight found each tool, or ``None`` on a Kiro Crew that does not say."""
    if not isinstance(value, dict):
        return None
    return {name: value[name] if value.get(name) in TOOL_ORIGINS else "" for name in TOOL_NAMES}


def _named(missing: list[str], command: str) -> list[str]:
    """*missing* with its first sentence naming *command* when it does not already."""
    if not command:
        return missing
    if not missing:
        return [f"Your ssh configuration's proxy command could not find {command}."]
    if command in missing[0]:
        return missing
    return [f"{missing[0].rstrip()} (missing: {command})", *missing[1:]]


def preflight_view(raw: object) -> dict[str, Any] | None:
    """The preflight an attached host carries, or ``None`` before the first one."""
    if not isinstance(raw, dict) or not raw:
        return None
    code = _str(raw.get("code"), 48)
    driver = _str(raw.get("driver"), 16)
    checked = raw.get("checked_at")
    command = _missing_command(raw)
    return {
        "ok": raw.get("ok") is True,
        "platform": _str(raw.get("platform"), 32),
        "arch": _str(raw.get("arch"), 32),
        "missing": _named(_strings(raw.get("missing")), command),
        "warnings": _strings(raw.get("warnings")),
        "driver": driver if driver in DRIVERS else "",
        "driver_reason": _str(raw.get("driver_reason"), 300),
        "code": code if code in PREFLIGHT_ERRORS else ("host_failed" if code else ""),
        "checked_at": float(checked) if isinstance(checked, (int, float)) and not isinstance(checked, bool) else 0.0,
        # For the Details only: whether the host job answered (``None``: not said), where
        # each tool was found, and the program a proxy command lacked.
        "reached": raw["reached"] if isinstance(raw.get("reached"), bool) else None,
        "tool_paths": _tool_paths(raw.get("tool_paths")),
        "missing_command": command,
    }


def host_removal(raw: object, row: object) -> str:
    """What removing this host does: the host's own ``removal``, else its lane row's.

    Never the lane's id: a Kiro Crew without the attach lane sends neither, and every host
    reads ``delete`` there, as before.
    """
    own = raw.get(ROW_REMOVAL) if isinstance(raw, dict) else None
    if own in (REMOVAL_DETACH, REMOVAL_DELETE):
        return str(own)
    return removal_of(row)


def host_fields(raw: object, row: object) -> dict[str, Any]:
    """``removal`` for every host, and what an attached host adds to its view.

    A host is attached when removing it detaches (:func:`host_removal`) or when it carries
    an ``attach`` object.
    """
    raw = raw if isinstance(raw, dict) else {}
    facts = raw.get("attach") if isinstance(raw.get("attach"), dict) else {}
    removal = host_removal(raw, row)
    if not facts and removal != REMOVAL_DETACH:
        return {"attached": False, "removal": removal}
    port = facts.get("port")
    # The SSH destination the owner typed: Kiro Crew's own key where it sends one, else the
    # record's ``profile``, which holds that destination for an attached host.
    destination = _str(facts.get("destination"), 255) or _str(raw.get("destination"), 255) or _str(raw.get("profile"), 255)
    return {
        "attached": True,
        "destination": destination,
        "removal": REMOVAL_DETACH,
        "preflight": preflight_view(facts.get("preflight")),
        "host_key_checked": facts.get("host_key_checked") is True,
        "via_proxy": facts.get("via_proxy") is True,
        "remote_user": _str(facts.get("remote_user"), 64) or _str(raw.get("remote_user"), 64),
        "hostname": _str(facts.get("hostname"), 255),
        "port": port if isinstance(port, int) and not isinstance(port, bool) and 0 < port < 65536 else 0,
        **key_fields(facts, row),
    }


def _flag(value: object) -> bool | None:
    return value if isinstance(value, bool) else None


def key_fields(facts: dict[str, Any], row: object) -> dict[str, Any]:
    """The pods' key on an attached host, as Kiro Crew's ``attach`` says it (``None``: not said),
    and the lane's key sentence with the host's remote user in it (``""`` on a lane without it)."""
    user = _str(facts.get("remote_user"), 64) or NO_USER
    if _host.sdk_level() < _host.OPTIONAL_SEAM_LEVELS["hosts.attach_key"]:
        facts, row = {"remote_user": user}, None
    notice = key_notice_of(row)
    return {
        "key_acknowledged": _flag(facts.get("key_acknowledged")),
        "key_delivered": _flag(facts.get("key_delivered")),
        "key_remove_pending": facts.get("key_remove_pending") is True,
        "key_remove_error": _str(facts.get("key_remove_error"), 400),
        "key_notice": notice.replace("{user}", user) if notice else "",
        # Under which id the page translates it, and the value it fills in (``""``: no id).
        "key_notice_id": notice_id_of(row, key=True),
        "notice_params": {"user": user},
    }


def host_name(view: dict[str, Any]) -> str:
    """What a host is called: its label, else (an attached host) its destination, else its id."""
    return view.get("label") or (view.get("destination") if view.get("attached") else "") or view.get("job_id") or ""


def limits_fields(raw: object) -> dict[str, int]:
    """``max_attached_per_app`` and ``attached`` (0 on a Kiro Crew that does not say)."""
    raw = raw if isinstance(raw, dict) else {}
    out = {}
    for key in LIMIT_KEYS:
        value = raw.get(key)
        out[key] = value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else 0
    return out


def host_key_command(destination: str, port: int) -> str:
    """The one command the owner runs in their own terminal to accept an unknown host key."""
    return f"ssh {f'-p {port} ' if port else ''}{destination} true"


__all__ = [
    "ATTACH_ONLY", "BODY_KEYS", "NOT_THIS_APP", "host_removal", "CHECK_ROUTE", "DETACHED_TEXT", "DETACH_KEYS", "DETACH_ROUTE",
    "DRIVERS", "HOST_KEYS", "HOST_KEY_UNKNOWN", "LANE", "LIMIT_KEYS", "NOTHING_MADE", "NOTICE", "NOTICE_KEYS",
    "PAGE_ENTRIES", "PREFLIGHT_ERRORS", "PREFLIGHT_KEYS", "REFUSALS", "REMOVAL_DELETE",
    "REMOVAL_DETACH", "ROUTE", "ROW_ATTACH", "ROW_KEYS", "ROW_REMOVAL", "TOOL_NAMES", "TOOL_ORIGINS",
    "KEY_ERRORS", "KEY_NOTICE", "KEY_NOTICE_ID", "KEY_REMOVE_FAILED", "NOTICE_ID", "NOTICE_IDS", "NO_USER",
    "OWNER_MUST_READ", "SIGN_IN_CODES", "notice_id_of",
    "host_fields", "host_key_command", "host_name", "is_attach_row", "key_fields", "key_notice_of", "limits_fields", "notice_of",
    "preflight_view", "removal_of",
]
