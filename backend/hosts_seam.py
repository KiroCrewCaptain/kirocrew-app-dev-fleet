"""Dev Fleet's side of ``ctx.hosts`` (the ``hosts`` App Kit level) and ``ctx.aws_profiles`` (39).

A host is a machine that runs Kiro Crew and its pods. "This computer" is always one.
The others are machines Kiro Crew's own cloud launcher started for this app, in the
owner's AWS account, through the gateway's ``ctx.hosts`` seam: it lists, launches and
removes only the hosts Dev Fleet launched, inside the owner's ``app_hosts`` limits (how
many at once, how long each one stands, which sizes), and writes one Security Event Log
row per call. No AWS call and no credential is in this app's code: the seam drives the
same job store, launch lock and worker as the owner's own Remote Crew launch.

The profile a launch uses must be in the owner's AWS profile registry. The registry is
read and edited through ``ctx.aws_profiles`` (names and regions only, never a key), and
only the owner's own dashboard request adds a profile to it (``gateway_hosts_routes``).

This module names no Kiro Crew module. The seam's refusals are told apart by their
``code``. A gateway without the seam (``ctx.hosts is None``) degrades: the page shows
this computer alone and says what is missing, and the agent tools say the same.

Pods on another host run through the same seam from the ``hosts.pod`` level (``remote_pods``).
:func:`pod_host_refusal` is the one place that decides whether a pod call may name a
host: this computer always, another host only on a gateway at the ``hosts.pod`` level or later.

A new host can sign in to Kiro with this computer's saved Kiro API key on a gateway whose
``ctx.hosts.launch`` takes ``sign_in`` (:func:`launch_takes_sign_in`).
"""

from __future__ import annotations

import asyncio
import inspect
import math
import time
from collections import OrderedDict
from typing import Any

from . import _host, cli_text, hosts_attach

#: The id this computer has in every host list.
LOCAL_HOST_ID = "local"

#: The code a hosts call answers when the gateway offers no ``ctx.hosts``.
UNAVAILABLE = "hosts_need_newer_kiro_crew"
UNAVAILABLE_TEXT = "Adding hosts needs a newer Kiro Crew."

#: The code and text a pod call on another host answers below the ``hosts.pod`` level.
REMOTE_PODS_UNAVAILABLE = "remote_pods_need_newer_kiro_crew"
REMOTE_PODS_TEXT = (
    "Pods on another host need a newer Kiro Crew. Leave out `host` (or pass 'local') to "
    "use this computer."
)

#: What a pod start on a full host answers, from the tool and, before the call, the page
#: (``pages.devFleetPage.host_pod_limit`` holds the same sentence).
POD_LIMIT_TEXT = (
    "That host already runs as many pods as Kiro Crew allows on one host. Stop one of "
    "them first, then try again."
)

#: What a removal answers when Kiro Crew could not confirm the machine is gone.
REMOVAL_FAILED_TEXT = (
    "Kiro Crew could not confirm that the machine is deleted. The host stays listed as "
    "removal failed, and Kiro Crew retries on its own (after 5 minutes, then up to every "
    "hour). Its row in the host list says when."
)

#: The App Kit level whose ``ctx.hosts`` runs pods on a host.
REMOTE_PODS_LEVEL = _host.OPTIONAL_SEAM_LEVELS["hosts.pod"]

#: The code and text a launch with ``sign_in="api_key"`` answers on a gateway whose
#: ``ctx.hosts.launch`` takes no ``sign_in``.
SIGN_IN_NEEDS_NEWER = "sign_in_needs_newer_kiro_crew"
SIGN_IN_NEEDS_NEWER_TEXT = (
    "Signing a new host in with the saved Kiro API key needs a newer Kiro Crew. Launch "
    "with sign_in=skip."
)

#: The ``sign_in`` values a launch from this app takes. ``device_code`` leaves the host
#: waiting (``awaiting_signin``) for the owner, who finishes it on the Dev Fleet page or
#: Kiro Crew's Remote Crew card; the code never reaches this app's backend or a tool.
LAUNCH_SIGN_IN = ("api_key", "device_code", "skip")

#: Where the owner finishes a sign-in with a code, as the tools say it.
#: How long core shows one sign-in code (``cloud/login.SIGNIN_WAIT_SECONDS``).
SIGNIN_WAIT_SECS = 150

DEVICE_CODE_TEXT = (
    "It waits for the owner's sign-in: when the host reaches that step, the owner has "
    f"{SIGNIN_WAIT_SECS} seconds to approve its code, shown on the host's row in Dev Fleet's Hosts "
    "and in the host list where this Kiro Crew lets a tool read it. After that "
    "the host is up but not signed in, and a new code (Show a new code) gives another "
    f"{SIGNIN_WAIT_SECS} seconds. An agent cannot finish it."
)

#: The seam's code for a call that was made and did not complete.
HOST_FAILED = "host_failed"
#: Why a host takes no pod, when Kiro Crew's own data says so (:func:`pods_refusal`).
NO_PODS = "host_cannot_run_pods"

#: How long a host launch takes, as the tools and the page say it.
LAUNCH_MINUTES = 10

#: Bounds on the strings a caller hands a launch; ``ctx.hosts`` checks them again.
_MAX_ID = 64
_MAX_PROFILE = 128
_MAX_REGION = 32
_MAX_LABEL = 80

_APPROVE = (
    "Host access for Dev Fleet waits for the owner's approval: the owner approves it once "
    "on Dev Fleet's page in the Apps list, then try again."
)
_ENABLE = (
    "Turn the Dev Fleet app on in the dashboard App Store (if it already shows on, turn it "
    "off and on again), then try again."
)
_OWNER_CHECK = "Nothing was launched. Ask the owner to check the provider's setup, then try again."
_OPEN_OWNER_ONLY = (
    "Only the machine owner's own dashboard session can open a pod on another host."
)

#: What each code ``ctx.hosts`` raises says to the person or agent that made the call.
_TEXTS = {
    "not_declared": "Dev Fleet's manifest does not declare host access.",
    "not_approved": _APPROVE,
    "not_enabled": _ENABLE,
    "invalid_argument": "The host call was refused as malformed.",
    "hosts_unavailable": (
        "This gateway cannot launch hosts right now: its cloud launcher is not running. "
        "Try again after the gateway restarts."
    ),
    "unknown_provider": (
        "That provider is not offered to Dev Fleet. Use a provider the host list shows."
    ),
    "unknown_profile": (
        "That AWS profile is not registered with Kiro Crew. Only the owner can register "
        "one: ask them to open Dev Fleet, choose Add host and register the profile there. "
        "Then try again with a profile the host list shows."
    ),
    "size_not_allowed": (
        "That size is not allowed. Use one of the sizes the host list shows under limits; the "
        "owner sets them with `kirocrew config set app_hosts.sizes`."
    ),
    "lifetime_too_long": (
        "That lifetime is longer than the owner allows. Use at most the lifetime the host list "
        "shows under limits."
    ),
    "host_limit_reached": (
        "Dev Fleet already runs as many hosts as the owner allows. Remove one "
        "first, or ask the owner to raise app_hosts.max_live_per_app."
    ),
    "launch_already_running": (
        "Another host launch is running on this gateway, and one runs at a time. Wait for "
        "it to finish (about ten minutes), then try again."
    ),
    "launch_record_unreadable": (
        "The gateway could not read its launch records, so it started nothing. Ask the "
        "owner to check the gateway's log."
    ),
    "unknown_host": "No Dev Fleet host has that job id. Use a job id the host list shows.",
    "driver_unsupported": (
        "This host cannot run a pod: it has neither a Kiro Crew with the pod verbs nor a Python "
        "new enough to run the sent checkout."
    ),
    NO_PODS: "This host cannot run pods until a check of it passes.",
    hosts_attach.KEY_REMOVE_FAILED: (
        "The pods' Kiro API key could not be removed from this host, so nothing was started. "
        "Check the host again, then try again."
    ),
    # Kiro Crew retries a taken port itself (three tries); this is what is left after that.
    "port_busy": (
        "The host had no free port for the pod after three tries, so nothing started. Try "
        "again in a minute."
    ),
    # A status read of a pod recorded up whose host says it is not (``host_pod_job_probe``).
    "host_restarted": "The host restarted since the pod went up, so the pod is not running. Start it again.",
    "pod_stopped": "The pod stopped running on the host. Start it again.",
    "attach_only": (
        "That provider attaches machines the owner already has; nothing is launched there. "
        "Name the machine with destination."
    ),
    "unknown_provisioner": "That provider is not installed on this gateway. " + _OWNER_CHECK,
    "invalid_launch_request": "The launch request was refused as malformed.",
    "config_alias_refused": (
        "The gateway refused its cloud settings file (a link or a hardlinked file), so "
        "nothing was launched. The owner fixes it on this computer; the detail names the file."
    ),
    "recipient_moved": "The provider's setup changed during the launch. " + _OWNER_CHECK,
    "lane_cannot_confirm": "The provider cannot confirm its setup. " + _OWNER_CHECK,
    "no_saved_key": (
        "This computer has no Kiro API key saved, so the host cannot be signed in with it. "
        "The owner saves one in Settings > Kiro account; or launch with sign_in=skip."
    ),
    "api_key_sign_in_unsupported": (
        "That provider cannot sign a new host in with the saved key. Launch with "
        "sign_in=skip."
    ),
    SIGN_IN_NEEDS_NEWER: SIGN_IN_NEEDS_NEWER_TEXT,
    # pods on a host (the ``hosts.pod`` level)
    REMOTE_PODS_UNAVAILABLE: REMOTE_PODS_TEXT,
    "invalid_pod_name": (
        "A pod on another host needs a worktree name of lowercase letters, digits and "
        "hyphens, at most 40 characters, starting with a letter or a digit. Use another "
        "worktree, or start the pod on this computer."
    ),
    "unknown_verb": "That pod call is not one Kiro Crew runs on a host.",
    "unknown_pod": (
        "Dev Fleet has no pod of that name on that host. Start it there, or list the "
        "pods that run there."
    ),
    "host_not_ready": (
        "That host takes no pod call now: it is still being launched, or it is being "
        "removed or was removed. Check its row in the host list; start pods only on a host that "
        "reads online."
    ),
    "pods_unsupported": (
        "Pods do not run on this host's lane. The host list marks the providers whose hosts "
        "carry pods; add a host on one of those."
    ),
    "pod_send_unsupported": (
        "This host can run only a commit its upstream already has: push the commit, or "
        "start the pod on another host."
    ),
    "pod_open_unsupported": (
        "This host's lane cannot open a pod in a browser. Read its API instead."
    ),
    "no_tools": "The host lacks a tool a pod needs (base64, gunzip or git), so nothing ran.",
    "no_python": "The host has no Python 3.7 or later, so nothing ran.",
    "transport_timed_out": "The host's lane did not answer in time. Try again in a minute.",
    "pod_limit_reached": POD_LIMIT_TEXT,
    "pod_busy": "That pod is busy with another call on the host. Wait a minute, then try again.",
    "pod_not_up": (
        "That pod is not up on the host. Check its status, then start it again."
    ),
    "forward_limit_reached": (
        "Dev Fleet has as many pods open in a browser as Kiro Crew allows. Stop one of "
        "those pods, or wait for a link to close (after 2 hours), then try again."
    ),
    "write_not_allowed": (
        "A pod's API is read with GET and HEAD only. A write to a pod on another host is the owner's "
        "own, on that host."
    ),
    "credential_route": (
        "This route mints, returns or manages a credential, or is a read only the pod's "
        "owner may make, so it is not sent."
    ),
    "no_request": _OPEN_OWNER_ONLY,
    "app_token": _OPEN_OWNER_ONLY,
    "not_owner": _OPEN_OWNER_ONLY,
    "checkout_not_git": (
        "The worktree is not a git checkout Kiro Crew can ship. Check it with git status "
        "in the worktree."
    ),
    "commit_mismatch": "The worktree's HEAD moved while it was being shipped. Try again.",
    "no_public_base": (
        "The worktree's repository has no fetched main of github.com/kirodotdev/KiroCrew, "
        "so Kiro Crew cannot tell which commits to ship. Run `git fetch origin main` in "
        "the main checkout (with a remote for that repository), then try again."
    ),
    "bundle_too_large": (
        "The worktree's commits that public main lacks are larger than Kiro Crew ships "
        "(64 MiB). Rebase onto a fresher main or squash, then try again."
    ),
    "git_unavailable": (
        "Kiro Crew could not run git to ship the worktree. Ask the owner to check git on "
        "this computer."
    ),
    # Kiro Crew's own reason follows in the detail (a partial clone that lacks an object,
    # say): it is relayed as it is, with no remedy about the worktree's state added.
    "git_failed": "git could not bundle the worktree's commits.",
    "removal_failed": REMOVAL_FAILED_TEXT,
    # Refusals a pod on a host answers from the host itself; Kiro Crew's detail follows.
    "no_linger": (
        "The host cannot keep a pod's job running after the login ends (lingering is off)."
    ),
    "partial_clone_missing": (
        "The worktree is a partial clone that lacks objects its commits need."
    ),
    "answer_too_large": "The host's answer was larger than Kiro Crew can read back.",
    "handout_failed": "The host could not start handing over the pod's sign-in.",
    "no_taker": "Nothing took the pod's sign-in in time. Try again.",
    "token_failed": "The pod on the host gave no sign-in token.",
    HOST_FAILED: "The host call did not complete.",
    # The host no longer had the commits a send was cut against; Kiro Crew sent again.
    "bases_gone": "The host no longer had the earlier commits, so Kiro Crew sent them again; start the pod once more.",
    UNAVAILABLE: UNAVAILABLE_TEXT,
}

#: The HTTP status each code answers with on the page's routes.
_STATUSES = {
    "not_declared": 403,
    "not_approved": 403,
    "not_enabled": 403,
    "invalid_argument": 400,
    "invalid_launch_request": 400,
    "unknown_provider": 400,
    "unknown_profile": 400,
    "size_not_allowed": 400,
    "lifetime_too_long": 400,
    "unknown_host": 404,
    "attach_only": 400,
    NO_PODS: 409,
    hosts_attach.KEY_REMOVE_FAILED: 409,
    "driver_unsupported": 502,
    "removal_failed": 502,
    "hosts_unavailable": 503,
    UNAVAILABLE: 501,
    SIGN_IN_NEEDS_NEWER: 501,
    REMOTE_PODS_UNAVAILABLE: 501,
    "api_key_sign_in_unsupported": 400,
    "invalid_pod_name": 400,
    "unknown_verb": 400,
    "unknown_pod": 404,
    "unknown_worktree": 404,
    "pod_send_unsupported": 409,
    "pod_open_unsupported": 409,
    "no_tools": 502,
    "no_python": 502,
    "transport_timed_out": 504,
    "write_not_allowed": 403,
    "credential_route": 403,
    "no_request": 403,
    "app_token": 403,
    "not_owner": 403,
}

#: What each code ``ctx.aws_profiles`` raises says (``HostDataRefused.reason``).
_PROFILE_TEXTS = {
    "not_declared": "Dev Fleet's manifest does not declare AWS profile access.",
    "not_approved": (
        "AWS profile access for Dev Fleet waits for the owner's approval on Dev Fleet's page "
        "in the Apps list."
    ),
    "not_enabled": _ENABLE,
    "invalid_names": "That is not a profile name Kiro Crew accepts.",
    "invalid_region": "That is not an AWS region name, such as us-east-1.",
    "unknown_profile": "The AWS CLI on this computer does not report that profile.",
    "profiles_unavailable": (
        "This gateway cannot list AWS profiles: it needs AWS CLI v2 on Linux or macOS."
    ),
    "registry_unreadable": "Kiro Crew could not read its list of AWS profiles.",
    "registry_unwritable": "Kiro Crew could not save its list of AWS profiles.",
    "consent_unwritable": "Kiro Crew could not save its list of AWS profiles.",
}
_PROFILES_MISSING = "Reading AWS profiles needs a newer Kiro Crew."


class HostCallError(Exception):
    """A refused or failed host or profile call: ``code`` and the sentence to show."""

    def __init__(self, code: str, text: str) -> None:
        super().__init__(text)
        self.code = code
        self.text = text
        #: The seam's own reason, scrubbed, when it gave one; ``""`` otherwise.
        self.detail = ""
        #: Who holds the lock a ``busy_elsewhere`` refusal names (``pid``, ``app``), else empty.
        self.holder: dict[str, Any] = {}


def seam() -> Any | None:
    """``ctx.hosts`` of the bound context, or ``None`` when the gateway offers none."""
    return _host.hosts()


#: The ``ctx.hosts`` methods a pod on a host needs.
_POD_METHODS = ("pod", "pod_api", "pod_open", "pod_close")


def remote_pods_supported() -> bool:
    """Whether the gateway's ``ctx.hosts`` runs pods on a host.

    Probed on the seam itself: every method in :data:`_POD_METHODS` must be there and
    callable. The level (``hosts.pod``, where core publishes them) is checked as well, because
    core's contract tells an app to check it before calling them.
    """
    host_seam = seam()
    return (
        host_seam is not None
        and all(callable(getattr(host_seam, m, None)) for m in _POD_METHODS)
        and _host.sdk_level() >= REMOTE_PODS_LEVEL
    )


def launch_takes_sign_in() -> bool:
    """Whether the gateway's ``ctx.hosts.launch`` takes ``sign_in`` (the saved-key sign-in)."""
    launch_call = getattr(seam(), "launch", None)
    if not callable(launch_call):
        return False
    try:
        return "sign_in" in inspect.signature(launch_call).parameters
    except (TypeError, ValueError):
        return False


def profiles_seam() -> Any | None:
    """``ctx.aws_profiles`` of the bound context, or ``None`` when the gateway offers none."""
    return _host.aws_profiles()


def status(code: object) -> int:
    """The HTTP status a refusal *code* answers with; a code not listed is a 409."""
    return _STATUSES.get(code, 409) if isinstance(code, str) else 409


def text(code: str) -> str:
    """The sentence for *code*; the generic failure for a code not listed."""
    return _TEXTS.get(code, _TEXTS[HOST_FAILED])


#: The failures core names by a code at the start of its detail.
_FAILURE_CODES = frozenset({"no_tools", "no_python", "transport_timed_out", "port_busy"})


def seam_error(host_seam: Any, exc: BaseException) -> HostCallError:
    """*exc* from ``ctx.hosts`` as a :class:`HostCallError`, its detail scrubbed.

    Only the seam's own ``Refused`` and ``Failed`` classes carry a code and a detail
    this app shows: core redacts that detail, and it is scrubbed again here. Anything
    else is the generic failure, with no text from the exception.
    """
    own = tuple(
        cls
        for cls in (getattr(host_seam, "Refused", None), getattr(host_seam, "Failed", None))
        if isinstance(cls, type)
    )
    code, detail = HOST_FAILED, ""
    if own and isinstance(exc, own):
        raw_code = getattr(exc, "code", None)
        if isinstance(raw_code, str) and raw_code:
            code = raw_code
        raw_detail = getattr(exc, "detail", "")
        detail = raw_detail if isinstance(raw_detail, str) else ""
    if code == HOST_FAILED and detail.lstrip().startswith("bases_gone"):
        # Kiro Crew's own retry after the host lost its bases did not land either.
        code, detail = "bases_gone", ""
    elif code == HOST_FAILED:
        # A failure core names by a code before its detail (``no_tools: missing: git``,
        # ``transport_timed_out: ...``) reads as that code's sentence, with the rest.
        head, sep, rest = detail.lstrip().partition(":")
        if sep and head in _FAILURE_CODES:
            code, detail = head, rest.strip()
    sentence = text(code)
    # The seam's reason without logger records; text that was only records adds nothing
    # to the code's own sentence, which already names what failed.
    detail = cli_text.relayed(detail, "")
    if detail and code == NO_PODS:
        # Kiro Crew's detail is the check's own sentences and the next step: it is the reason.
        sentence = _NO_PODS_PREFLIGHT.format(why=_host.scrub(detail)[:300])
    elif detail and code == hosts_attach.KEY_REMOVE_FAILED:
        # Kiro Crew's own sentence names why the removal failed and what to do.
        sentence = _host.scrub(detail)[:400]
    elif detail:
        sentence = f"{sentence} ({_host.scrub(detail)[:300]})"
    err = HostCallError(code, sentence)
    err.detail = _host.scrub(detail)[:MAX_HOST_ERROR_DETAIL_CHARS] if detail else ""
    return err


def _profile_error(exc: BaseException) -> HostCallError:
    reason = getattr(exc, "reason", None)
    if isinstance(reason, str) and reason in _PROFILE_TEXTS:
        return HostCallError(reason, _PROFILE_TEXTS[reason])
    return HostCallError("profiles_failed", "Kiro Crew could not read its list of AWS profiles.")


def _need_seam() -> Any:
    host_seam = seam()
    if host_seam is None:
        raise HostCallError(UNAVAILABLE, UNAVAILABLE_TEXT)
    return host_seam


# ── pods on a host ──


def is_local(host: object) -> bool:
    """Whether *host* names this computer: left out, ``""`` or ``"local"``."""
    return host is None or host == "" or host == LOCAL_HOST_ID


def pod_host_refusal(host: object) -> dict[str, Any] | None:
    """``None`` when a pod call may name *host*; otherwise its refusal.

    THE one place that decides where a pod may run: this computer always; another host
    only on a gateway whose ``ctx.hosts`` runs pods (the ``hosts.pod`` level, :func:`remote_pods_supported`).
    Whether the host is this app's and ready is the seam's own check, on the call.
    """
    if is_local(host):
        return None
    if not isinstance(host, str) or len(host) > _MAX_ID or not host.strip():
        return {
            "ok": False,
            "code": "invalid_host",
            "error": "'host' must be 'local' or a host's job id from the host list",
            "status": 400,
        }
    if remote_pods_supported():
        return None
    return {"ok": False, "code": REMOTE_PODS_UNAVAILABLE, "error": REMOTE_PODS_TEXT, "status": 501}


# ── shapes ──


def _text(value: object, limit: int = 200) -> str:
    return value[:limit] if isinstance(value, str) else ""


#: The most of a host's error this app hands on. A launch refusal can be several
#: sentences (the account's own reason and its remedy), and it is the one place the owner
#: and an agent read why a host failed, so it is kept whole up to this length.
MAX_HOST_ERROR_CHARS = 1200


def _error_text(value: object) -> str:
    """A host's error, whole, or cut at a word before :data:`MAX_HOST_ERROR_CHARS` with "…"."""
    if not isinstance(value, str):
        return ""
    text = value.strip()
    if len(text) <= MAX_HOST_ERROR_CHARS:
        return text
    cut = text[: MAX_HOST_ERROR_CHARS - 1]
    space = cut.rfind(" ")
    return (cut[:space] if space > MAX_HOST_ERROR_CHARS // 2 else cut).rstrip() + "\u2026"


#: The most of a host's whole error (``error_detail``, the page's Details) this app hands on.
MAX_HOST_ERROR_DETAIL_CHARS = 4000

#: The last removal failure this app saw for each host, by job id: the FALLBACK for
#: Details on a Kiro Crew whose host view has no ``error_detail`` key (see :func:`_detail`).
_REMOVAL_ERRORS: OrderedDict[str, str] = OrderedDict()
_MAX_REMOVAL_ERRORS = 64


def _remember_removal_error(job_id: str, detail: str) -> None:
    if not detail:
        return
    _REMOVAL_ERRORS[job_id] = detail[:MAX_HOST_ERROR_DETAIL_CHARS]
    _REMOVAL_ERRORS.move_to_end(job_id)
    while len(_REMOVAL_ERRORS) > _MAX_REMOVAL_ERRORS:
        _REMOVAL_ERRORS.popitem(last=False)


#: Kiro Crew's wait before the next try after failed removals (``hosts_sdk``'s
#: ``REMOVAL_BACKOFF_SECS`` doubling up to ``REMOVAL_BACKOFF_MAX_SECS``): the FALLBACK
#: for the next try's time on a Kiro Crew whose host view does not say it.
REMOVAL_BACKOFF_SECS = 300.0
REMOVAL_BACKOFF_MAX_SECS = 3600.0

#: ``job_id -> (removal_failures, when this app first saw that count)``.
_FAILURES_SEEN: OrderedDict[str, tuple[int, float]] = OrderedDict()


def _removal_next_try(raw: dict[str, Any], job_id: str, failures: int) -> float:
    """When Kiro Crew tries a failed removal again (epoch seconds), 0 when none waits.

    Path 1, a host view with ``removal_retry_at``: Kiro Crew's time. Path 2, the
    fallback: Kiro Crew's backoff after *failures*, counted from when this app first saw
    that many failures (a read after the failure, so the time can be a little late).
    """
    if failures < 1:
        _FAILURES_SEEN.pop(job_id, None)
        return 0.0
    if "removal_retry_at" in raw:
        return _number(raw.get("removal_retry_at"))
    seen = _FAILURES_SEEN.get(job_id)
    at = seen[1] if seen and seen[0] == failures else time.time()
    _FAILURES_SEEN[job_id] = (failures, at)
    _FAILURES_SEEN.move_to_end(job_id)
    while len(_FAILURES_SEEN) > _MAX_REMOVAL_ERRORS:
        _FAILURES_SEEN.popitem(last=False)
    wait = min(REMOVAL_BACKOFF_SECS * (2 ** min(failures - 1, 16)), REMOVAL_BACKOFF_MAX_SECS)
    return at + wait


def _forget_at(raw: dict[str, Any]) -> float:
    """When the owner may forget *raw*'s record (epoch seconds), or 0 for never.

    Kiro Crew's ``forget_allowed_at`` alone. A Kiro Crew whose host view has no such key
    has no forget route either (the key and ``POST /api/cloud/launch/<job>/forget`` came
    together), so no time is computed for it: 0, and the page offers no Forget there.
    """
    return _number(raw.get("forget_allowed_at"))


def _detail(raw: dict[str, Any], job_id: str, failing_removal: bool) -> str:
    """The whole error for Details.

    Path 1, a Kiro Crew whose host view has ``error_detail``: that text, even when empty.
    Path 2, the fallback for one without the key: for a removal that keeps failing, the
    last failure this app saw from ``remove()`` (:data:`_REMOVAL_ERRORS`); else ``""``.
    """
    if "error_detail" in raw:
        detail = raw["error_detail"] if isinstance(raw["error_detail"], str) else ""
    else:
        detail = _REMOVAL_ERRORS.get(job_id, "") if failing_removal else ""
    return detail.strip()[:MAX_HOST_ERROR_DETAIL_CHARS]


def _number(value: object) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0.0
    return float(value) if math.isfinite(value) else 0.0


def _int(value: object) -> int:
    return int(value) if isinstance(value, int) and not isinstance(value, bool) else 0


def host_view(raw: object) -> dict[str, Any] | None:
    """One ``ctx.hosts`` host as this app answers it, or ``None`` for a malformed one.

    Ids, states, times and the error, whole up to :data:`MAX_HOST_ERROR_CHARS`. The error is redacted by core and
    scrubbed again here. ``pod_names`` are the pods Dev Fleet runs there (the ``hosts.pod`` level;
    ``[]`` below it). ``signin_failed`` is a host that is up but whose hand-over of the
    saved key failed: ``error`` then says why.
    """
    if not isinstance(raw, dict) or not isinstance(raw.get("job_id"), str) or not raw["job_id"]:
        return None
    steps = []
    for step in raw.get("steps") or []:
        if isinstance(step, dict) and isinstance(step.get("key"), str):
            row = {"key": step["key"], "label": _text(step.get("label"), 80), "state": _text(step.get("state"), 16)}
            # The step's sub-phase as Kiro Crew words it (redacted there, scrubbed here);
            # absent on a Kiro Crew that sends none.
            detail = _text(step.get("detail"), _MAX_STEP_DETAIL).strip()
            if detail:
                row["detail"] = _host.scrub(detail)
            steps.append(row)
    error = _error_text(raw.get("error"))
    job_id = raw["job_id"][:_MAX_ID]
    # A launch Kiro Crew proved made nothing in the cloud: not live, counted for nothing,
    # and a removal drops it at once. ``False`` on a Kiro Crew that does not say.
    created_nothing = raw.get("created_nothing") is True
    pod_names = [p[:_MAX_ID] for p in raw.get("pods") or [] if isinstance(p, str) and p] if isinstance(raw.get("pods"), list) else []
    sign_in = _text(raw.get("sign_in"), 16) or ("skip" if raw.get("signin_skipped") is True else "")
    status = _text(raw.get("status"), 32)
    removal_failures = _int(raw.get("removal_failures"))
    removing = raw.get("removing") is True and not created_nothing
    signin_failed = status == "done" and any(
        s["key"] == "signin" and s["state"] == "failed" for s in steps
    )
    # Newer core says whether the host is signed in, whichever way, and while a code waits
    # for the owner since when; ``None`` where it does not say.
    awaiting = raw.get("awaiting_owner_signin") is True or status == "awaiting_signin"
    # Kiro Crew signs a host in only as a step of its launch (a code, or the saved key). A
    # host with no launch steps (one the owner attached: Kiro Crew sends ``steps: []``) has
    # no sign-in Dev Fleet tracks: no state, no code, no "Show a new code".
    signs_in = awaiting or bool(steps)
    signed_in = raw.get("signed_in") if isinstance(raw.get("signed_in"), bool) and signs_in else None
    if not signs_in:
        sign_in = ""
    since = _number(raw.get("signin_waiting_since")) if awaiting else 0
    # A code nobody approved in time: the launch ended up, not signed in, not skipped.
    lapsed = (
        signs_in
        and status == "done"
        and signed_in is False
        and raw.get("signin_skipped") is not True
        and not signin_failed
        and sign_in == "device_code"
    )
    label = _text(raw.get("label"), _MAX_LABEL)
    detail = _detail(raw, job_id, removing and removal_failures > 0)
    return {
        "id": job_id,
        "job_id": job_id,
        "kind": _text(raw.get("provider_id"), _MAX_ID),
        "name": label or job_id,
        "label": label,
        "provider_id": _text(raw.get("provider_id"), _MAX_ID),
        "profile": _text(raw.get("profile"), _MAX_PROFILE),
        "region": _text(raw.get("region"), _MAX_REGION),
        "size_key": _text(raw.get("size_key"), _MAX_ID),
        "status": status,
        "steps": steps,
        "sign_in": sign_in,
        "signin_failed": signin_failed,
        "removing": removing,
        # When the owner asked for the removal (0 when none): the page counts from it,
        # and Kiro Crew confirms the machine gone about 30, 60 and 120 seconds after.
        "removal_requested_at": _number(raw.get("removal_requested_at")),
        "removal_failures": removal_failures,
        # When the owner may forget the host on the page (epoch seconds), 0 for never:
        # Kiro Crew's own value only (:func:`_forget_at`).
        "forget_allowed_at": _forget_at(raw) if removing else 0.0,
        # What a failed removal may have left in the cloud, by name, for the Forget confirm.
        "may_remain": may_remain_of(raw.get("may_remain")),
        # When Kiro Crew tries the failed removal again, 0 when none waits
        # (:func:`_removal_next_try`).
        "removal_next_try_at": _removal_next_try(raw, job_id, removal_failures if removing else 0),
        "removed_at": _number(raw.get("removed_at")),
        # Kiro Crew always sends a string; it is copied through as it is.
        "tag": raw["tag"] if isinstance(raw.get("tag"), str) else "",
        "instance_id": _text(raw.get("instance_id"), 64),
        "signin_skipped": raw.get("signin_skipped") is True,
        "signed_in": signed_in,
        "awaiting_owner_signin": awaiting,
        # Whether Kiro Crew signs this host in at all (a launch's ``signin`` step).
        "signs_in": signs_in,
        "signin_waiting_since": since,
        "signin_expires_at": since + SIGNIN_WAIT_SECS if since else 0,
        "signin_lapsed": lapsed,
        "pod_key_sent": raw.get("pod_key_sent") if isinstance(raw.get("pod_key_sent"), bool) else None,
        "created_at": _number(raw.get("created_at")),
        "expires_at": _number(raw.get("expires_at")),
        "live": raw.get("live") is True and not created_nothing,
        # Kiro Crew's own counting rule (false during a preflight); ``None`` on a Kiro
        # Crew that does not say, where the page counts from ``live``.
        "counts_against_limit": (
            raw["counts_against_limit"] and not created_nothing
            if isinstance(raw.get("counts_against_limit"), bool)
            else None
        ),
        "created_nothing": created_nothing,
        # Which failure ``error`` and ``error_detail`` carry: ``removal``, ``launch`` or ``""``.
        "error_source": raw["error_source"] if raw.get("error_source") in ("removal", "launch") else "",
        "error": _host.scrub(error) if error else "",
        # The whole error, for Details: Kiro Crew's ``error_detail``, or on a Kiro Crew
        # without it the last removal failure this app saw (:func:`_detail`).
        "error_detail": _host.scrub(detail) if detail else "",
        "pod_names": pod_names,
        "pods": len(pod_names),
    }


_NO_PODS_LANE = "This host's lane carries no pods."
_NO_PODS_PREFLIGHT = "This host cannot run pods yet: {why}"
_NO_PODS_UNCHECKED = "it has not passed a check yet."


def can_run_pods(raw: object) -> bool | None:
    """Kiro Crew's ``can_run_pods`` for a host (its lane carries pods and, on an attached
    host, the last preflight passed), or ``None`` on a Kiro Crew that does not say."""
    value = raw.get("can_run_pods") if isinstance(raw, dict) else None
    return value if isinstance(value, bool) else None


def pods_refusal(raw: object, view: dict[str, Any]) -> str:
    """One sentence for why *view*'s host takes no pod, or ``""`` when nothing says so.

    From Kiro Crew's keys only. Its ``can_run_pods`` decides where it sends it; the
    sentence names the lane, or the attached host's first missing thing. On a Kiro Crew
    without that key: the host's ``pods_offered`` (``False`` for a lane with no pod
    transport), and an attached host's last preflight (``ok`` false, which includes the
    ``driver`` ``none``); a host before its first preflight is not refused there.
    """
    offered = not (isinstance(raw, dict) and raw.get("pods_offered") is False)
    pre = view.get("preflight") if view.get("attached") else None
    pre = pre if isinstance(pre, dict) and pre else None
    said = can_run_pods(raw)
    if said is True:
        return ""
    if not offered:
        return _NO_PODS_LANE
    if said is False or (pre is not None and not pre.get("ok")):
        why = (
            next(iter((pre or {}).get("missing") or []), "")
            or (pre or {}).get("driver_reason")
            or (pre or {}).get("code")
            or (_NO_PODS_UNCHECKED if pre is None or pre.get("ok") else "its preflight did not pass.")
        )
        return _NO_PODS_PREFLIGHT.format(why=why)
    return ""


def local_host() -> dict[str, Any]:
    """This computer, first in every list: always there, always the default."""
    return {
        "id": LOCAL_HOST_ID,
        "job_id": "",
        "kind": "local",
        "name": "This computer",
        "status": "online",
        "steps": [],
        "live": True,
        "error": "",
        "expires_at": 0.0,
        "pod_names": [],
        "removing": False,
        "removal_failures": 0,
        "created_nothing": False,
        "counts_against_limit": None,
        "error_source": "",
        "removal_next_try_at": 0.0,
        "error_detail": "",
        "forget_allowed_at": 0.0,
        # This computer runs pods (when this platform can) and bills nobody.
        "carries_pods": True,
        "bills": False,
        "attached": False,
    }


#: The longest ``rule`` a named lane's profile this app hands on.
_MAX_RULE = 256


def profile_need(raw: object) -> dict[str, Any]:
    """What a lane's ``profile`` argument is, from its ``providers()`` row.

    ``{"kind": "aws_profile"}``: a profile from the owner's AWS profile registry.
    ``{"kind": "name", "prefix", "rule", "max_chars"}``: a machine name; core adds
    ``prefix``, the whole name must fullmatch ``rule``, and ``max_chars`` is the room
    the app's part has (``None`` when the lane does not say, ``0`` when no name fits).
    A row that says nothing (a Kiro Crew before the merged contract) is read as an AWS
    profile, which is what every lane of that build took. A name lane whose fields
    are not that shape offers no name: ``max_chars`` 0.
    """
    if not isinstance(raw, dict) or raw.get("kind") in (None, "aws_profile"):
        return {"kind": "aws_profile"}
    if raw.get("kind") != "name":
        return {"kind": "name", "prefix": "", "rule": "", "max_chars": 0}
    prefix, rule, room = raw.get("prefix"), raw.get("rule"), raw.get("max_chars")
    ok = (
        isinstance(prefix, str)
        and len(prefix) <= _MAX_PROFILE
        and isinstance(rule, str)
        and 0 < len(rule) <= _MAX_RULE
        and (room is None or (isinstance(room, int) and not isinstance(room, bool) and room >= 0))
    )
    if not ok:
        return {"kind": "name", "prefix": "", "rule": "", "max_chars": 0}
    return {"kind": "name", "prefix": prefix, "rule": rule, "max_chars": room}


#: The built-in lane: the one lane Kiro Crew runs pods on when a row does not say.
BUILTIN_LANE = "aws_ec2"


def lane_facts(row: object, provider_id: str) -> dict[str, bool]:
    """Whether a lane's hosts carry pods and whether it bills: the ONE place that says.

    ``carries_pods`` is the row's own boolean ``carries_pods``, else whether the row's
    ``pods`` is not ``False`` (a provider row without ``carries_pods``), else whether the
    lane is :data:`BUILTIN_LANE` (Kiro Crew refuses pods on every other lane with
    ``pods_unsupported``). ``bills`` is the row's own boolean ``bills``, else ``True``:
    a lane that says nothing creates a machine someone pays for. Every provider row and
    every host row carries both, so the page, the tools and the texts read one answer.
    """
    row = row if isinstance(row, dict) else {}
    pods = row.get("carries_pods")
    offered = row.get("pods")
    if not isinstance(pods, bool) and (offered is False or isinstance(offered, dict)):
        pods = offered is not False
    bills = row.get("bills")
    return {
        "carries_pods": pods if isinstance(pods, bool) else provider_id == BUILTIN_LANE,
        "bills": bills if isinstance(bills, bool) else True,
    }


#: The keys of a ``providers()`` row this app reads, as core names them (the contract
#: test holds them to core's ``hosts_sdk.lane_row``). A row that lacks one gets the
#: fallback each line below names.
ROW_KEYS = (
    "id", "kind", "label", "short_label", "profile", "api_key_sign_in",
    "pods", "carries_pods", "bills", "sizes", "default_size", *hosts_attach.ROW_KEYS,
)


#: The keys a lane row may add, each passed on only when the row has it.
LANE_ROW_KEYS = ("billing", "shapes", "status_cache_secs")
#: The longest step sub-phase kept.
_MAX_STEP_DETAIL = 400
#: What a lane's machines are billed for (``billing``), and the keys of one size's shape.
BILLING = ("instance", "run_command", "session")
SHAPE_KEYS = ("machine", "vcpu", "memory_gb")
#: The names of what a failed removal may have left, as Kiro Crew's ``may_remain`` gives them,
#: in the order the Forget confirm lists them; ``delete_by_hand`` is its sentence.
MAY_REMAIN_KEYS = (
    "region", "lightsail_instance", "managed_node", "stack", "role", "instance_profile", "instance_id",
    "tag", "delete_by_hand",
)


def billing_of(value: object) -> list[str] | None:
    """A row's ``billing`` (the known words, in its order), or ``None`` when it gives none."""
    if not isinstance(value, list):
        return None
    return [b for b in value if isinstance(b, str) and b in BILLING]


def shapes_of(value: object, sizes: list[str]) -> dict[str, dict[str, Any]] | None:
    """A row's ``shapes`` for the sizes it offers (``machine``, ``vcpu``, ``memory_gb``), or
    ``None`` when it gives none."""
    if not isinstance(value, dict):
        return None
    out: dict[str, dict[str, Any]] = {}
    for size in sizes:
        shape = value.get(size)
        if not isinstance(shape, dict):
            continue
        vcpu, memory = shape.get("vcpu"), shape.get("memory_gb")
        out[size] = {
            "machine": _text(shape.get("machine"), _MAX_ID),
            "vcpu": vcpu if isinstance(vcpu, (int, float)) and not isinstance(vcpu, bool) and vcpu > 0 else 0,
            "memory_gb": memory if isinstance(memory, (int, float)) and not isinstance(memory, bool) and memory > 0 else 0,
        }
    return out


def one_size_per_machine(sizes: list[str], shapes: dict[str, dict[str, Any]] | None) -> list[str]:
    """*sizes* with a later size dropped when its machine is one an earlier size already names."""
    if not shapes:
        return sizes
    seen: set[str] = set()
    kept = []
    for size in sizes:
        machine = (shapes.get(size) or {}).get("machine") or ""
        if machine and machine in seen:
            continue
        seen.add(machine)
        kept.append(size)
    return kept


def status_cache_secs_of(value: object) -> float:
    """A row's ``status_cache_secs`` (seconds a pod's status read is kept, at most 900), or ``0.0``."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not value > 0:
        return 0.0
    return float(min(value, 900))


def may_remain_of(value: object) -> dict[str, str]:
    """Kiro Crew's ``may_remain`` of a host whose removal failed: the known names only, each
    value once (a Lightsail ``instance_id`` is its ``managed_node`` again), scrubbed; ``{}``
    when it names nothing, or does not say."""
    if not isinstance(value, dict):
        return {}
    out: dict[str, str] = {}
    for key in MAY_REMAIN_KEYS:
        raw = value.get(key)
        if isinstance(raw, str) and raw.strip() and raw not in (value.get(k) for k in out):
            out[key] = _host.scrub(raw[:600])
    return out


def _size_keys(value: object) -> list[str] | None:
    """A row's ``sizes``, or ``None`` when it gives none (the owner's limits then apply)."""
    if not isinstance(value, list):
        return None
    return [s[:_MAX_ID] for s in value if isinstance(s, str) and s][:32]


def _pod_parts(value: object, carries: bool) -> dict[str, bool]:
    """What the lane's hosts do with pods: ``send`` (ship a commit) and ``open`` (a browser
    link). From the row's ``pods`` (``false`` or ``{send, open}``); a row that does not say
    takes both when its hosts carry pods."""
    if value is False:
        return {"send": False, "open": False}
    if isinstance(value, dict):
        return {k: value.get(k) is True for k in ("send", "open")}
    return {"send": carries, "open": carries}


def _providers(raw: object, *, key_sign_in: bool, limits: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """The provider rows, each read from the row's own keys (:data:`ROW_KEYS`).

    ``api_key_sign_in`` is the row's own on a gateway whose ``launch`` takes ``sign_in``
    (``False`` when the row does not say). ``short_label`` falls back to ``label``;
    ``sizes`` to the owner's limits, and ``default_size`` to the first size; the lane
    facts to :func:`lane_facts`.
    """
    owner_sizes = list((limits or {}).get("sizes") or [])
    out = []
    for row in raw if isinstance(raw, list) else []:
        if isinstance(row, dict) and isinstance(row.get("id"), str) and row["id"]:
            pid = row["id"][:_MAX_ID]
            label = _text(row.get("label"), 80) or pid
            sizes = _size_keys(row.get("sizes"))
            sizes = owner_sizes if sizes is None else sizes
            shapes = shapes_of(row.get("shapes"), sizes)
            sizes = one_size_per_machine(sizes, shapes)
            billing = billing_of(row.get("billing"))
            keep = status_cache_secs_of(row.get("status_cache_secs"))
            default = _text(row.get("default_size"), _MAX_ID)
            facts = lane_facts(row, pid)
            out.append(
                {
                    "id": pid,
                    "kind": _text(row.get("kind"), _MAX_ID),
                    "label": label,
                    "short_label": _text(row.get("short_label"), 40) or label,
                    "profile": profile_need(row.get("profile")),
                    "api_key_sign_in": key_sign_in and row.get("api_key_sign_in") is True,
                    **facts,
                    "pods": _pod_parts(row.get("pods"), facts["carries_pods"]),
                    "sizes": sizes,
                    "default_size": default if default in sizes else (sizes[0] if sizes else ""),
                    # An existing machine the owner attaches (``hosts_attach``), and what
                    # removing its host does; a row that does not say launches and deletes.
                    "attach": hosts_attach.is_attach_row(row),
                    # Kiro Crew's two risk sentences, ``{user}`` still in them: the page shows
                    # the one core's attach answer names, these only before it answers.
                    "notice": hosts_attach.notice_of(row),
                    "key_notice": hosts_attach.key_notice_of(row),
                    "notice_id": hosts_attach.notice_id_of(row, key=False),
                    "key_notice_id": hosts_attach.notice_id_of(row, key=True),
                    "removal": hosts_attach.removal_of(row),
                    # What its machines are billed for, and each size's machine, by presence:
                    # a row that gives neither keeps the row as before.
                    **({"billing": billing} if billing is not None else {}),
                    **({"shapes": {k: v for k, v in shapes.items() if k in sizes}} if shapes is not None else {}),
                    # How long Kiro Crew keeps a pod's status read on the lane, where it says.
                    **({"status_cache_secs": keep} if keep else {}),
                }
            )
    return out


def _limits(raw: object) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    sizes = [s for s in raw.get("sizes") or [] if isinstance(s, str) and s]
    return {
        "max_live_per_app": _int(raw.get("max_live_per_app")),
        "lifetime_hours": _int(raw.get("lifetime_hours")),
        "sizes": sizes,
        "live": _int(raw.get("live")),
        "max_pods_per_host": _int(raw.get("max_pods_per_host")),
        "max_bundle_bytes": _int(raw.get("max_bundle_bytes")),
        # The longest per-phase deadline of a pod on a host (``provisioning``); 0 when
        # Kiro Crew does not say.
        "max_pod_phase_secs": _int(raw.get("max_pod_phase_secs")),
        # Whether this computer's ``.env`` holds a Kiro API key core accepts: presence
        # only. ``False`` on a Kiro Crew that does not say, so the saved-key sign-in is
        # offered only where core vouches for a key.
        "has_saved_key": raw.get("has_saved_key") is True,
        # Pods are set to ``api_key`` and a usable pod key is saved, so an ``api_key``
        # launch carries it and pods on the new host sign in too. ``None`` on a Kiro Crew
        # that does not say.
        "has_saved_pod_key": raw.get("has_saved_pod_key") if isinstance(raw.get("has_saved_pod_key"), bool) else None,
    }


def capabilities(
    *,
    launch: bool,
    register_profile: bool,
    remote_pods: bool = False,
    api_key_sign_in: bool = False,
) -> dict[str, Any]:
    """What this gateway supports, so the page hides what it cannot do.

    ``ssh`` (a machine the owner already has) and Windows and macOS hosts have no seam
    in core yet, so they are ``False``. ``remote_pods`` is the ``hosts.pod`` level; ``api_key_sign_in``
    is a ``ctx.hosts.launch`` that takes ``sign_in``.
    """
    return {
        "launch": launch,
        "register_profile": register_profile,
        "ssh": False,
        "systems": ["linux"],
        "remote_pods": remote_pods,
        "api_key_sign_in": api_key_sign_in,
    }


# ── profiles ──


def _registry_blocking(profiles: Any) -> list[dict[str, Any]]:
    reg = profiles.registry()
    default = reg.get("default") if isinstance(reg, dict) else ""
    out = []
    for entry in (reg.get("profiles") if isinstance(reg, dict) else None) or []:
        name = entry.get("name") if isinstance(entry, dict) else None
        if isinstance(name, str) and name:
            # The account id the registry also holds is not handed on.
            out.append(
                {
                    "name": name[:_MAX_PROFILE],
                    "region": _text(entry.get("region"), _MAX_REGION),
                    "default": name == default,
                }
            )
    out.sort(key=lambda p: (not p["default"], p["name"]))
    return out


async def registered_profiles() -> list[dict[str, Any]]:
    """The owner's registered AWS profiles: ``[{name, region, default}]``, default first."""
    profiles = profiles_seam()
    if profiles is None:
        raise HostCallError("profiles_need_newer_kiro_crew", _PROFILES_MISSING)
    try:
        return await asyncio.to_thread(_registry_blocking, profiles)
    except Exception as exc:  # noqa: BLE001 - every failure reads as one refusal
        raise _profile_error(exc) from None


async def profile_choices() -> dict[str, Any]:
    """The registered profiles, and the names the AWS CLI reports that are not yet.

    ``unregistered`` is ``None`` when the gateway could not ask the AWS CLI (an AWS CLI
    v1, or Windows). Only the owner's own request reads this: it runs the AWS CLI.
    """
    registered = await registered_profiles()
    profiles = profiles_seam()
    try:
        names = await asyncio.to_thread(profiles.discover)
    except Exception as exc:  # noqa: BLE001
        raise _profile_error(exc) from None
    known = {p["name"] for p in registered}
    unregistered = (
        None
        if names is None
        else sorted({n for n in names if isinstance(n, str) and n and n not in known})
    )
    return {"registered": registered, "unregistered": unregistered}


async def register_profile(name: object, region: object = "") -> dict[str, Any]:
    """Add *name* (with *region*, ``""`` for none) to the owner's registry.

    For the owner's own dashboard request (``gateway_hosts_routes``), and for
    ``pod_host_add`` once the owner said yes in the chat (``owner_actions``). The gateway
    checks that the AWS CLI reports the name.
    """
    if not isinstance(name, str) or not name.strip() or len(name) > _MAX_PROFILE:
        raise HostCallError("invalid_names", _PROFILE_TEXTS["invalid_names"])
    if region is None:
        region = ""
    if not isinstance(region, str) or len(region) > _MAX_REGION:
        raise HostCallError("invalid_region", _PROFILE_TEXTS["invalid_region"])
    profiles = profiles_seam()
    if profiles is None:
        raise HostCallError("profiles_need_newer_kiro_crew", _PROFILES_MISSING)
    clean, where = name.strip(), region.strip()
    try:
        answer = await asyncio.to_thread(profiles.add, [clean], {clean: where} if where else None)
    except Exception as exc:  # noqa: BLE001
        raise _profile_error(exc) from None
    answer = answer if isinstance(answer, dict) else {}
    added = [n for n in answer.get("added") or [] if isinstance(n, str)]
    skipped = [n for n in answer.get("skipped") or [] if isinstance(n, str)]
    return {"ok": True, "name": clean, "added": added, "skipped": skipped}


# ── the host calls ──


async def _read_all(host_seam: Any) -> tuple[Any, Any, Any]:
    """``(providers, limits, hosts)`` from one ``ctx.hosts.overview()`` where the
    gateway has it (one job-store read, one audit row), else the three calls."""
    whole = getattr(host_seam, "overview", None)
    if callable(whole):
        raw = await whole()
        raw = raw if isinstance(raw, dict) else {}
        return raw.get("providers"), raw.get("limits"), raw.get("hosts")
    return await host_seam.providers(), await host_seam.limits(), await host_seam.list()


#: The other hosts of the last list that could be read, with its limits and
#: capabilities: what a failed read answers, each host marked ``read_failed``, so the
#: page keeps them (and never takes a click on one for this computer) and says the list
#: could not be read.
_LAST_READ: dict[str, Any] = {}


def _last_read(out: dict[str, Any]) -> dict[str, Any]:
    if _LAST_READ:
        out["hosts"].extend(dict(h, read_failed=True) for h in _LAST_READ["hosts"])
        out["limits"] = _LAST_READ["limits"]
        out["capabilities"] = dict(_LAST_READ["capabilities"], launch=False)
    return out


async def overview() -> dict[str, Any]:
    """What ``GET /hosts`` and ``pod_host_ls`` answer: hosts, providers, limits.

    This computer is first. ``unavailable`` names why nothing else can be listed or
    launched (``{"code", "error"}``), or is ``None``. The owner's AWS profiles are not
    read here: the page reads them when Add host opens (:func:`registered_profiles`),
    so the rail's poll costs one ``ctx.hosts`` read and nothing else. When the list
    cannot be read, the hosts of the last list read are answered with ``read_failed``
    (:data:`_LAST_READ`), and nothing can be launched until a read succeeds.
    """
    host_seam = seam()
    profiles = profiles_seam()
    out: dict[str, Any] = {
        "hosts": [local_host()],
        "providers": [],
        "limits": None,
        "capabilities": capabilities(launch=False, register_profile=False),
        "unavailable": None,
    }
    if host_seam is None:
        out["unavailable"] = {"code": UNAVAILABLE, "error": UNAVAILABLE_TEXT}
        return out
    try:
        key_sign_in = launch_takes_sign_in()
        raw_providers, raw_limits, listed = await _read_all(host_seam)
        limits = _limits(raw_limits)
        providers = _providers(raw_providers, key_sign_in=key_sign_in, limits=limits)
    except Exception as exc:  # noqa: BLE001 - every failure reads as one refusal
        err = seam_error(host_seam, exc)
        out["unavailable"] = {"code": err.code, "error": err.text}
        return _last_read(out)
    hosts = listed if isinstance(listed, list) else []
    rows = {r.get("id"): r for r in raw_providers if isinstance(r, dict)} if isinstance(raw_providers, list) else {}
    for view in (host_view(h) for h in hosts):
        if view is not None:
            # A host's lane facts come from its lane's row, or the rule for a lane no
            # longer offered (:func:`lane_facts`).
            view.update(lane_facts(rows.get(view["provider_id"]), view["provider_id"]))
            raw_host = next((h for h in hosts if isinstance(h, dict) and h.get("job_id") == view["job_id"]), None)
            view.update(hosts_attach.host_fields(raw_host, rows.get(view["provider_id"])))
            if view.get("key_remove_error"):
                view["key_remove_error"] = _host.scrub(view["key_remove_error"])
            view["name"] = hosts_attach.host_name(view)
            view["can_run_pods"] = can_run_pods(raw_host)
            view["pods_refusal"] = pods_refusal(raw_host, view)
            out["hosts"].append(view)
    # A host that made nothing is counted for nothing, whatever ``limits.live`` said.
    counted = sum(1 for h in hosts if isinstance(h, dict) and h.get("created_nothing") is True and h.get("live") is True)
    if limits is not None and counted:
        limits["live"] = max(0, limits["live"] - counted)
    if limits is not None:
        # Attached hosts have their own limit and count, never mixed with launched ones.
        limits.update(hosts_attach.limits_fields(raw_limits))
    out["providers"] = providers
    out["limits"] = limits
    out["capabilities"] = capabilities(
        launch=bool(providers),
        register_profile=profiles is not None,
        remote_pods=remote_pods_supported(),
        api_key_sign_in=key_sign_in,
    )
    _LAST_READ.update(
        hosts=[dict(h) for h in out["hosts"][1:]], limits=out["limits"], capabilities=out["capabilities"]
    )
    return out


def _launch_args(body: dict[str, Any]) -> dict[str, Any]:
    """The checked arguments of a launch, or :class:`HostCallError` ``invalid_argument``."""

    def _str(key: str, limit: int, *, required: bool = False) -> str:
        value = body.get(key)
        if value is None:
            value = ""
        if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
            raise HostCallError(
                "invalid_argument",
                f"'{key}' must be a{' non-empty' if required else ''} string of at most "
                f"{limit} characters",
            )
        return value.strip()

    ttl = body.get("ttl_hours")
    if ttl is not None and (
        isinstance(ttl, bool) or not isinstance(ttl, (int, float)) or not math.isfinite(ttl) or ttl <= 0
    ):
        raise HostCallError("invalid_argument", "'ttl_hours' must be a positive number of hours")
    sign_in = body.get("sign_in")
    if sign_in is None or sign_in == "":
        sign_in = "skip"
    if sign_in not in LAUNCH_SIGN_IN:
        raise HostCallError("invalid_argument", "'sign_in' must be 'api_key', 'device_code' or 'skip'")
    return {
        "sign_in": sign_in,
        "provider_id": _str("provider_id", _MAX_ID, required=True),
        "profile": _str("profile", _MAX_PROFILE),
        "region": _str("region", _MAX_REGION),
        "size_key": _str("size_key", _MAX_ID, required=True),
        "label": _str("label", _MAX_LABEL),
        "ttl_hours": ttl,
    }


async def launch(body: dict[str, Any]) -> dict[str, Any]:
    """Start a host: ``{"ok": True, "host"}`` at once; the launch runs in the background.

    ``sign_in`` is ``api_key`` (the host signs in with this computer's saved Kiro API
    key, which never reaches this app), ``device_code`` (the host waits at
    ``awaiting_signin`` for the owner to approve a code) or ``skip`` (the default: not
    signed in). A gateway whose ``launch`` takes no ``sign_in`` gets ``skip_signin``
    (False only for ``device_code``), and an ``api_key`` request there is refused before
    anything starts.
    """
    host_seam = _need_seam()
    args = _launch_args(body)
    kwargs: dict[str, Any] = {"label": args["label"], "ttl_hours": args["ttl_hours"]}
    if launch_takes_sign_in():
        kwargs["sign_in"] = args["sign_in"]
    elif args["sign_in"] == "api_key":
        raise HostCallError(SIGN_IN_NEEDS_NEWER, SIGN_IN_NEEDS_NEWER_TEXT)
    else:
        # A launch with no ``sign_in``: ``skip_signin=False`` is the code sign-in.
        kwargs["skip_signin"] = args["sign_in"] != "device_code"
    try:
        raw = await host_seam.launch(
            args["provider_id"], args["profile"], args["region"], args["size_key"], **kwargs
        )
    except Exception as exc:  # noqa: BLE001
        raise seam_error(host_seam, exc) from None
    view = host_view(raw)
    if view is None:
        raise HostCallError(HOST_FAILED, text(HOST_FAILED))
    return {"ok": True, "host": view}


def _job_id(job_id: object) -> str:
    if not isinstance(job_id, str) or not job_id.strip() or len(job_id) > _MAX_ID:
        raise HostCallError("invalid_argument", "'job_id' must name a host from the host list")
    return job_id.strip()


async def remove(job_id: object) -> dict[str, Any]:
    """Remove a host Dev Fleet launched: this DELETES the machine. ``{"ok", "host"}``."""
    host_seam = _need_seam()
    jid = _job_id(job_id)
    if jid == LOCAL_HOST_ID:
        raise HostCallError("invalid_argument", "This computer cannot be removed.")
    try:
        raw = await host_seam.remove(jid)
    except Exception as exc:  # noqa: BLE001
        err = seam_error(host_seam, exc)
        if err.code == HOST_FAILED:
            # A teardown the lane could not confirm: the host stays live and listed, and
            # core's sweep retries it. Its reason is kept for the host's Details.
            _remember_removal_error(jid, err.detail)
            raise HostCallError("removal_failed", REMOVAL_FAILED_TEXT) from None
        raise err from None
    view = host_view(raw) or {"id": jid, "job_id": jid, "removing": True, "removed_at": 0.0}
    if view.get("removed_at"):
        _REMOVAL_ERRORS.pop(jid, None)
    return {"ok": True, "host": view, "removed": bool(view.get("removed_at")), "detach": detach_facts(raw)}


def detach_facts(raw: object) -> dict[str, Any] | None:
    """What Kiro Crew's ``remove`` of an attached host says stayed there: its ``left_behind``
    sentence (scrubbed), ``key_left`` and the pods it stopped or could not; ``None`` when it
    says nothing (a launched host, an older Kiro Crew)."""
    if not isinstance(raw, dict) or not isinstance(raw.get("left_behind"), str):
        return None

    def names(value: object) -> list[str]:
        return [n[:_MAX_ID] for n in value if isinstance(n, str)] if isinstance(value, list) else []

    return {
        "left_behind": _host.scrub(raw["left_behind"][:600]),
        "key_left": raw.get("key_left") is True,
        "cleaned": raw.get("cleaned") is True,
        "pods_stopped": names(raw.get("pods_stopped")),
        "pods_left": names(raw.get("pods_left")),
    }


def refusal_body(err: HostCallError) -> dict[str, Any]:
    """The JSON body a page route answers for *err*, with the lock's holder when it names one."""
    body: dict[str, Any] = {"ok": False, "code": err.code, "error": err.text}
    if err.holder:
        body["holder"] = dict(err.holder)
    return body


def hours_left(expires_at: float, now: float | None = None) -> float:
    """Hours until *expires_at* (epoch seconds), 0 when it has passed or is unset."""
    if expires_at <= 0:
        return 0.0
    return max(0.0, (expires_at - (time.time() if now is None else now)) / 3600.0)
