"""Which main checkout Dev Fleet acts on: ONE answer for the gateway and the backend.

Dev Fleet runs in two processes. Its in-gateway hooks (the pod routes, the agent tools)
run inside Kiro Crew's gateway and see the gateway's environment. Its backend (the page's
fleet, Pull+Build, removals) is a process the gateway spawns with a minimal environment,
so ``KIROCREW_DEVFLEET_REPO`` may be there for one and not the other, and the backend's
own "folder Kiro Crew runs from" is the running gateway's source checkout. Each used to
resolve by itself, so the two could act on different checkouts. The rule now:

1. The gateway resolves (``repository._discover_with_source``: the environment variable,
   ``dev_fleet.repo_path`` in ``config.json``, the active project, the folder Kiro Crew
   runs from, the usual places) and publishes the path and how it was found in this
   app's sealed record (:func:`publish`), which only the gateway writes and the backend
   reads.
2. The backend takes that path. With none published it takes only the owner's own
   setting (the variable or ``dev_fleet.repo_path``), never an inferred one; with neither
   it has no checkout and the page asks for one.
3. Every request that acts on a checkout is checked (:func:`mismatch`): the page sends
   the path it shows (:data:`HEADER`), the backend also compares its path with the one
   the gateway published, and when two differ the action refuses ``checkout_mismatch``
   (409) naming both. Nothing falls back to another checkout.
4. Pull+Build refuses ``own_source_checkout`` (409) when the checkout is the running
   gateway's own source checkout and the owner did not name it
   (:func:`own_source_refusal`): pulling and rebuilding it rewrites the code the running
   gateway imports, which only the owner's explicit choice may ask for.

**The owner's choice on the page** (source ``chosen``). The page's Change dialog stores the
checkout the owner picks in this same sealed record (:data:`CHOSEN_KEY`), through an
owner-only gateway route (``gateway_checkout_routes``): only the gateway writes the record,
the sandboxed backend and every agent can only read it, and an agent tool sets it only
after the owner's yes in the chat (``pod_fleet``, ``owner_actions``). The
resolution order is ``KIROCREW_DEVFLEET_REPO`` (the operator's explicit override, set before
the gateway started), then ``chosen``, then ``dev_fleet.repo_path`` in ``config.json``, then
the inferred tiers: a choice made on the page is the owner's newest decision, so it wins over
a file edited earlier, but not over an environment the operator set for this very start. A
choice is checked first (:func:`validate`). After it the gateway re-resolves and publishes,
and the backend follows the published path at its next request (:func:`follow_published`),
after the run it may be in ends, so a running action keeps its checkout and its locks.

The same record keeps, per checkout, whether the owner agreed that a remote start may fetch
the earlier file versions a partial clone lacks (:data:`FETCH_KEY`, :func:`fetch_bases_for`).
"""

from __future__ import annotations

import logging
import os
from typing import Any
from urllib.parse import unquote

from . import repository
from .app_name import logger_name

logger = logging.getLogger(logger_name("checkout"))

#: The sealed record's key for the gateway's answer: ``{"path", "source"}``.
RECORD_KEY = "resolved"
#: The request header the page sends with the checkout it shows (URL-encoded).
HEADER = "X-Dev-Fleet-Checkout"
#: The code of an action refused because two parts name different checkouts.
MISMATCH = "checkout_mismatch"
#: The code of a Pull+Build refused on the gateway's own source checkout.
OWN_SOURCE = "own_source_checkout"
_SOURCES = frozenset({"env", "chosen", "config", "project", "own_source", "discovered"})
_MAX_PATH = 4096
#: The record's key for the owner's choice on the page: ``{"path"}``.
CHOSEN_KEY = "chosen"
#: The record's key for the checkouts chosen before (newest first, at most 5).
BEFORE_KEY = "chosen_before"
_MAX_BEFORE = 5
#: The record's key for the checkouts whose remote starts may fetch missing bases.
FETCH_KEY = "fetch_bases"
_MAX_FETCH = 32
#: The codes a choice is refused with.
NOT_FOUND, NOT_A_CHECKOUT, IN_APP_DATA = "checkout_not_found", "not_a_kirocrew_checkout", "checkout_in_app_data"


def _real(path: str) -> str:
    return os.path.realpath(path)


def published() -> dict[str, str] | None:
    """The gateway's published answer, ``{"path", "source"}``, or ``None``. Blocking.

    ``None`` for no record, a record that cannot be read, or an answer that is not one
    (not an absolute path, an unknown source).
    """
    from . import pod_trust

    record = pod_trust._sealed_store() or {}
    raw = record.get(RECORD_KEY)
    if not isinstance(raw, dict):
        return None
    path, source = raw.get("path"), raw.get("source")
    if not isinstance(path, str) or not path or len(path) > _MAX_PATH or not os.path.isabs(path):
        return None
    if source not in _SOURCES:
        return None
    return {"path": path, "source": source}


def _record() -> dict[str, Any]:
    from . import pod_trust

    return pod_trust._sealed_store() or {}


def _update(change: Any) -> None:
    """Apply *change* to a copy of the sealed record and write it. GATEWAY ONLY; raises
    ``OSError`` or ``PermissionError`` when it did not land."""
    from . import _host, pod_trust

    pod_trust.mark_fresh_baseline()
    with pod_trust._WRITE_LOCK:
        record = _host.read_record()
        record = dict(record) if isinstance(record, dict) else {}
        change(record)
        _host.write_record(record)


def _abs(value: object) -> str:
    return value if isinstance(value, str) and 0 < len(value) <= _MAX_PATH and os.path.isabs(value) else ""


def chosen() -> str:
    """The checkout the owner chose on the page, or ``""``. Blocking."""
    raw = _record().get(CHOSEN_KEY)
    return _abs(raw.get("path")) if isinstance(raw, dict) else ""


def chosen_before() -> list[str]:
    """The checkouts the owner chose before, newest first. Blocking."""
    raw = _record().get(BEFORE_KEY)
    return [p for p in (_abs(v) for v in raw) if p][:_MAX_BEFORE] if isinstance(raw, list) else []


def _inside(path: str, folder: str) -> bool:
    try:
        return os.path.commonpath([_real(path), _real(folder)]) == _real(folder)
    except ValueError:
        return False


def validate(path: object) -> tuple[str, str, str]:
    """``(checkout, code, sentence)`` for a path the owner offers; *code* ``""`` when it may be
    chosen. Blocking. The checkout is the path's primary checkout (a linked worktree names its
    main one). It must exist, carry a checkout's markers (the check discovery uses), and not
    lie inside Kiro Crew's data folder, where this app's own data lives."""
    from . import _host

    raw = path.strip() if isinstance(path, str) else ""
    raw = os.path.expanduser(raw) if raw.startswith("~") else raw
    if not raw or len(raw) > _MAX_PATH or not os.path.isabs(raw) or "\x00" in raw:
        return "", NOT_FOUND, "Give the full path of a folder, starting with /."
    if not os.path.isdir(raw):
        return "", NOT_FOUND, f"There is no folder at {raw}."
    try:
        home = str(_host.data_home())
    except Exception:  # noqa: BLE001 - with no data home there is nothing to be inside
        home = ""
    if home and _inside(raw, home):
        return "", IN_APP_DATA, f"{raw} is inside Kiro Crew's data folder, where this app keeps its own data."
    if not repository._is_kirocrew_checkout(raw):
        return "", NOT_A_CHECKOUT, f"{raw} is not a Kiro Crew checkout (it needs .git, src/ and pyproject.toml)."
    primary = repository._resolve_primary_checkout(raw)
    if home and _inside(primary, home):
        return "", IN_APP_DATA, f"{primary} is inside Kiro Crew's data folder, where this app keeps its own data."
    return primary, "", ""


def choose(path: object) -> dict[str, Any]:
    """Store the owner's choice (``None`` or ``""`` clears it). GATEWAY ONLY. Blocking.

    ``{"ok": True, "path"}`` or the refusal ``{"ok": False, "code", "error"}``.
    """
    if path in (None, ""):
        _update(lambda r: r.pop(CHOSEN_KEY, None))
        return {"ok": True, "path": ""}
    checkout, code, sentence = validate(path)
    if code:
        return {"ok": False, "code": code, "error": sentence}

    def change(record: dict[str, Any]) -> None:
        before = [p for p in record.get(BEFORE_KEY) or [] if isinstance(p, str) and _real(p) != _real(checkout)]
        record[CHOSEN_KEY] = {"path": checkout}
        record[BEFORE_KEY] = [checkout, *before][:_MAX_BEFORE]

    _update(change)
    return {"ok": True, "path": checkout}


def choices() -> dict[str, Any]:
    """What the Change dialog offers. Blocking.

    ``current`` (path and source, or ``""``), ``chosen``, ``own_source`` (the folder Kiro Crew
    runs from, as its primary checkout), and ``checkouts``: each path once, with what it is
    (``current``, ``own_source``, ``before``, ``found``), every one passing :func:`validate`.
    """
    from . import pod_trust

    try:
        current = repository._repo()
    except repository.RepoUnavailable:
        current = ""
    own = pod_trust._own_primary_checkout()
    seen: dict[str, dict[str, Any]] = {}

    def add(path: str, kind: str, checked: bool = False) -> None:
        if not path:
            return
        key = _real(path)
        if key in seen:
            seen[key]["kinds"].append(kind)
            return
        if not checked and validate(path)[1]:
            return
        seen[key] = {"path": path, "kinds": [kind]}

    add(current, "current", checked=True)
    add(own, "own_source")
    for before in chosen_before():
        add(before, "before")
    for found in (os.environ.get("KIROCREW_PROJECT_DIR", ""), *repository._candidate_checkouts()):
        if found:
            add(repository._resolve_primary_checkout(found) if repository._is_kirocrew_checkout(found) else found, "found")
    return {
        "current": current,
        "source": repository.MAIN_REPO_SOURCE if current else "",
        "chosen": chosen(),
        "env_override": bool(os.environ.get("KIROCREW_DEVFLEET_REPO", "").strip()),
        "own_source": own,
        "checkouts": list(seen.values()),
    }


def fetch_bases_for(path: str) -> bool:
    """Whether the owner agreed that remote starts from checkout *path* fetch missing bases."""
    if not path:
        return False
    raw = _record().get(FETCH_KEY)
    return isinstance(raw, list) and any(isinstance(p, str) and _real(p) == _real(path) for p in raw)


def set_fetch_bases(path: str, on: bool) -> None:
    """Remember (or forget) the owner's agreement for checkout *path*. GATEWAY ONLY."""

    def change(record: dict[str, Any]) -> None:
        kept = [p for p in record.get(FETCH_KEY) or [] if isinstance(p, str) and _real(p) != _real(path)]
        record[FETCH_KEY] = ([path] if on else []) + kept[: _MAX_FETCH - 1]

    _update(change)


def forget_checkout_state() -> None:
    """Drop every cache this process keys by the checkout (the fleet, PRs, sizes, disk)."""
    from . import fleet_state

    fleet_state.forget_checkout_caches()


async def reresolve() -> None:
    """Resolve the checkout again now (after the owner's choice changed), and drop what was
    cached for the old one. In the gateway this also publishes the new answer."""
    repository._reopen_discovery()
    await repository.ensure_main_repo_discovered()
    forget_checkout_state()


def _busy_here() -> bool:
    from . import runtime, worktree_ops_sync

    return bool(runtime._ACTIVE_RUNS) or worktree_ops_sync._SYNC_HELD is not None


async def follow_published() -> bool:
    """In the backend, take the gateway's published checkout when it moved; True if it did.

    Deferred while a run of this process is going (its checkout and locks stay its own):
    the next request after it ends follows. A request meanwhile that names the new path is
    refused ``checkout_mismatch`` by :func:`mismatch`.
    """
    import asyncio

    if repository.ROLE != "backend":
        return False
    answer = await asyncio.to_thread(published)
    if answer is None:
        return False
    try:
        here = repository._repo()
    except repository.RepoUnavailable:
        here = ""
    # The same folder moves too when the owner just chose the one this process only found:
    # its writes wait for that choice (``repository.owner_chose``).
    newly_chosen = answer.get("source") not in repository.INFERRED_SOURCES and not repository.owner_chose()
    if here and _real(here) == _real(answer["path"]) and not newly_chosen:
        return False
    if _busy_here():
        return False
    try:
        await reresolve()
    except Exception:  # noqa: BLE001 - the request answers the checkout it can resolve
        logger.warning("could not follow the gateway's checkout", exc_info=True)
        return False
    return True


def publish(path: str, source: str) -> None:
    """Write the gateway's answer into the sealed record when it changed. GATEWAY ONLY.

    The pod trust baseline runs first, so the record's first-run rules stay theirs; a
    record that cannot be read is left alone, as pod trust leaves it. Never raises: with
    nothing published the backend takes only the owner's own setting.
    """
    from . import _host, pod_trust

    if source not in _SOURCES:
        return
    try:
        pod_trust.mark_fresh_baseline()
        with pod_trust._WRITE_LOCK:
            try:
                record = _host.read_record()
            except Exception:  # noqa: BLE001 - an unreadable record is not overwritten
                return
            record = dict(record) if isinstance(record, dict) else {}
            answer = {"path": path, "source": source}
            if record.get(RECORD_KEY) == answer:
                return
            record[RECORD_KEY] = answer
            _host.write_record(record)
    except Exception:  # noqa: BLE001
        logger.warning("could not publish the resolved checkout", exc_info=True)


def claimed(headers: Any) -> str:
    """The checkout a request says it acts on (:data:`HEADER`), or ``""``."""
    try:
        raw = headers.get(HEADER, "") if headers is not None else ""
    except Exception:  # noqa: BLE001
        return ""
    value = unquote(raw).strip() if isinstance(raw, str) else ""
    return value if 0 < len(value) <= _MAX_PATH else ""


def _refusal(here: str, there: str, there_is: str) -> dict[str, Any]:
    return {
        "ok": False,
        "code": MISMATCH,
        "error": (
            "Dev Fleet's parts name different checkouts, so nothing was done. "
            f"This side acts on {here}. {there_is} names {there}. "
            "Choose the one you mean on the Dev Fleet page (Change, beside the path)."
        ),
        "checkouts": {"here": here, "other": there},
    }


def mismatch(claimed_path: str = "") -> dict[str, Any] | None:
    """The ``checkout_mismatch`` refusal for this request, or ``None``. Blocking.

    In the backend, its checkout against the gateway's published one; in either
    process, against the one the page says (*claimed_path*). A process with no checkout
    yet refuses nothing here: the action itself answers that.
    """
    try:
        here = repository._repo()
    except repository.RepoUnavailable:
        return None
    if repository.ROLE == "backend":
        answer = published()
        if answer is not None and _real(answer["path"]) != _real(here):
            return _refusal(here, answer["path"], "The gateway")
    if claimed_path and _real(claimed_path) != _real(here):
        return _refusal(here, claimed_path, "The page")
    return None


def is_own_source(path: str) -> bool:
    """Whether *path* is the primary checkout of the source the running gateway runs."""
    from . import pod_trust

    own = pod_trust._own_primary_checkout()
    return bool(own) and _real(own) == _real(path)


def own_source_refusal() -> dict[str, Any] | None:
    """The ``own_source_checkout`` refusal of a Pull+Build, or ``None``. Blocking.

    In the deployed processes (``backend``, ``gateway``); a ``standalone`` process (a
    test, a script run by hand from the checkout it means) is not checked.
    """
    if repository.ROLE == "standalone":
        return None
    try:
        here = repository._repo()
    except repository.RepoUnavailable:
        return None
    source = repository.MAIN_REPO_SOURCE
    if source in repository.OWNER_SOURCES:
        return None
    if source != "own_source" and not is_own_source(here):
        return None
    return {
        "ok": False,
        "code": OWN_SOURCE,
        "error": (
            "Pull+Build would rebuild the code this Kiro Crew is running, so it did not "
            f"run. {here} was found as the folder Kiro Crew runs from, not chosen by you. "
            "To use it anyway, choose it on the Dev Fleet page (Change, beside the path)."
        ),
    }


__all__ = (
    "HEADER",
    "MISMATCH",
    "OWN_SOURCE",
    "RECORD_KEY",
    "CHOSEN_KEY",
    "FETCH_KEY",
    "choices",
    "choose",
    "chosen",
    "claimed",
    "fetch_bases_for",
    "follow_published",
    "reresolve",
    "set_fetch_bases",
    "validate",
    "is_own_source",
    "mismatch",
    "own_source_refusal",
    "publish",
    "published",
)
