"""Which checkout and which venv a Dev Fleet pod start may boot.

A pod runs its worktree's ``.venv/bin/kirocrew`` outside the agent sandbox. So every
Dev Fleet start (the dashboard's Up and Restart, the agent ``pod_up`` and
``pod_restart`` tools) passes :func:`start_refusal` first, which asks two things:

* Is the main checkout one the owner registered? A checkout set by
  ``KIROCREW_DEVFLEET_REPO`` or ``dev_fleet.repo_path`` is registered by the owner's
  own setting, and the checkout this gateway runs from is too. A checkout Dev Fleet
  only DISCOVERED is registered when the gateway recorded it (see below).
* Was the worktree's venv built by Dev Fleet's own Provision? Its identity is
  recorded when a Provision run succeeds and compared at start.

Both records live in one file under the sealed ``host-exec-grants/`` crew-home
directory (``apps/host_exec_grants.py``): read-only in every sandbox, including the
Dev Fleet backend's, and written only by the gateway process. App names are kebab
case, so the dotted file name never reads as an app's grant marker.

Recording happens in the gateway on three paths: a Provision the gateway runs (the
``pod_provision_start`` tool), the owner's dashboard after a Provision the backend ran
(``POST /api/apps/dev-fleet/pod-venv-record``, owner-only), and once, when the file
does not exist yet, :func:`adopt_existing` records the checkout and the venvs already
on disk so an upgraded install keeps working with nothing to do.

shortcut: the check runs at start; a file swapped inside the worktree after it, or
code the worktree's editable install imports, is not covered. That code is
agent-writable by design (the app's own description says so). A boot-time check would
need the unit to exec a trusted launcher instead of the worktree's binary.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import sys
import threading
from pathlib import Path
from typing import Any

from kiro_crew import platform_compat
from . import repository
from kiro_crew.apps.host_exec_grants import GRANTS_LEAF, host_exec_granted
from kiro_crew.atomic_write import atomic_write
from kiro_crew.config.paths import config_dir
from kiro_crew.executors import subprocess_executor
from kiro_crew.pod import provision as prov

logger = logging.getLogger("kirocrew.app.dev-fleet.pod-trust")

APP_NAME = "dev-fleet"
_STORE_NAME = f"{APP_NAME}.pod-trust.json"
#: One writer process (the gateway), several threads: provision callbacks, the owner
#: route and adoption may land together, and each is a read-modify-write.
_WRITE_LOCK = threading.Lock()


def _store_path() -> Path:
    return config_dir() / GRANTS_LEAF / _STORE_NAME


def _read_store() -> dict[str, Any] | None:
    """The record, ``{}`` when it is unreadable, or None when there is none yet."""
    try:
        raw = _store_path().read_text(encoding="utf-8")
    except FileNotFoundError:
        return None
    except OSError:
        return {}
    try:
        data = json.loads(raw)
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _write_store(data: dict[str, Any]) -> None:
    path = _store_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    atomic_write(path, json.dumps(data, sort_keys=True, indent=1))


def _real(path: str) -> str:
    return os.path.realpath(path)


#: Largest file the identity reads. The files it hashes are a script, a small config
#: and an interpreter launcher; anything bigger is refused unread, because the
#: worktree that owns it is agent-writable and the gateway must not read it whole.
_MAX_IDENTITY_FILE = 64 * 1024 * 1024


def _digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        # The size check refuses a big file unread; the count still bounds one that grows.
        if os.fstat(fh.fileno()).st_size > _MAX_IDENTITY_FILE:
            raise OSError(f"{path} is too large to be a venv launcher")
        read = 0
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            read += len(chunk)
            if read > _MAX_IDENTITY_FILE:
                raise OSError(f"{path} is too large to be a venv launcher")
            h.update(chunk)
    return h.hexdigest()


def venv_identity(checkout: str) -> str | None:
    """A digest of what booting *checkout*'s pod executes first, or None when absent.

    The ``kirocrew`` entry point, ``pyvenv.cfg`` (its ``home`` picks the base
    interpreter) and the venv's ``python``: by its link text when it is a symlink, as on
    Linux and macOS, so a patch update of the system Python does not void it; by content
    when it is a copied launcher, as on Windows.
    """
    entry, cfg, py = _identity_files(Path(checkout))
    try:
        parts = [_digest(entry), _digest(cfg)]
        # One hop, not realpath: a Homebrew ``opt/`` link resolves on into a
        # versioned Cellar path, which a patch upgrade moves.
        parts.append("link:" + os.readlink(py) if py.is_symlink() else _digest(py))
    except OSError:
        return None
    return hashlib.sha256("\n".join(parts).encode("utf-8")).hexdigest()


def _identity_files(root: Path) -> list[Path]:
    py = prov.venv_bin_dir(root) / ("python.exe" if platform_compat.IS_WINDOWS else "python")
    return [prov.venv_bin(root), root / ".venv" / "pyvenv.cfg", py]


def clear_unrecorded_launcher(checkout: str) -> None:
    """Before a Dev Fleet Provision: delete the files the identity covers unless they
    match the record, so the run rebuilds them rather than leaving them as found.

    ``ensure_venv`` skips a venv that looks current, and a Provision that ends with
    exit 0 is recorded, so without this a launcher swapped in after the last
    Provision would be recorded as Provision's own. ``python -m venv`` and the
    editable install recreate all three files. The venv this process runs from is
    never touched. Raises ``OSError`` when a file cannot be removed, so the caller
    refuses the run instead of recording what is left.
    """
    root = Path(checkout)
    try:
        if Path(sys.prefix).resolve() == (root / ".venv").resolve():
            return
    except OSError:
        return
    store = _read_store() or {}
    venvs = store.get("venvs")
    want = venvs.get(_real(checkout)) if isinstance(venvs, dict) else None
    if want and venv_identity(checkout) == want:
        return
    for path in _identity_files(root):
        try:
            path.unlink()
        except FileNotFoundError:
            pass


async def prepare_provision(name: str) -> str | None:
    """Run :func:`clear_unrecorded_launcher` for worktree *name*; why not, or None."""
    target, err = await repository._find_worktree(name)
    if target is None:
        return err or f"unknown worktree: {name!r}"
    try:
        await asyncio.get_running_loop().run_in_executor(
            subprocess_executor(), clear_unrecorded_launcher, target["path"]
        )
    except OSError as exc:
        return f"cannot clear the old .venv launcher of {name!r}: {exc}"
    return None


def _own_primary_checkout() -> str:
    own = repository._own_source_checkout()
    return repository._resolve_primary_checkout(own) if own else ""


def _checkout_registered(main_repo: str, inferred: bool, store: dict[str, Any]) -> bool:
    if not inferred:
        return True
    real = _real(main_repo)
    recorded = store.get("checkout")
    if isinstance(recorded, str) and recorded and _real(recorded) == real:
        return True
    own = _own_primary_checkout()
    return bool(own) and _real(own) == real


def _refusal_sync(main_repo: str, inferred: bool, name: str, checkout: str) -> str | None:
    store = _read_store() or {}
    if not _checkout_registered(main_repo, inferred, store):
        return (
            f"refusing to start {name!r}: Dev Fleet found the checkout {main_repo} "
            "by discovery and it is not one you registered. Set dev_fleet.repo_path "
            "in config.json to it, then start the pod again."
        )
    if not prov.has_venv(Path(checkout)):
        return (
            f"refusing to start {name!r}: its .venv is missing or out of date. "
            "Run Provision for it on the Dev Fleet page (or pod_provision_start), "
            "then start it again."
        )
    venvs = store.get("venvs")
    want = venvs.get(_real(checkout)) if isinstance(venvs, dict) else None
    if not want or venv_identity(checkout) != want:
        return (
            f"refusing to start {name!r}: its .venv was not built by Dev Fleet's "
            "Provision, or changed after it. Run Provision for it on the Dev Fleet "
            "page (or pod_provision_start), then start it again."
        )
    return None


async def start_refusal(name: str) -> str | None:
    """Why the pod for worktree *name* must not start, or None when it may."""
    target, err = await repository._find_worktree(name)
    if target is None:
        return err or f"unknown worktree: {name!r}"
    return await asyncio.get_running_loop().run_in_executor(
        subprocess_executor(),
        _refusal_sync,
        repository._repo(),
        repository.MAIN_REPO_INFERRED,
        name,
        target["path"],
    )


async def pin_checked_checkout(cfg: Any, name: str, checkout: str) -> str | None:
    """Pin the checkout :func:`start_refusal` checked, so ``pod up`` boots that one.

    With no pin the CLI resolves *name* through ``git worktree list``, where another
    worktree's branch can answer to the same name. Why not, or None.

    shortcut: the pin file sits in the agent-writable pods directory and the pod's
    boot reads it again; rewriting it between this start and a later re-exec is the
    same residual as the worktree's own files (see the module docstring).
    """
    from kiro_crew.pod import runtime as rt

    try:
        await asyncio.get_running_loop().run_in_executor(
            subprocess_executor(), rt.pin_checkout, cfg, name, Path(checkout)
        )
    except (OSError, rt.PodError) as exc:
        return f"cannot pin the checkout of {name!r}: {exc}"
    return None


def _record_venv_sync(checkout: str) -> bool:
    if not prov.has_venv(Path(checkout)):
        return False
    identity = venv_identity(checkout)
    if identity is None:
        return False
    with _WRITE_LOCK:
        store = _read_store() or {}
        venvs = store.get("venvs")
        if not isinstance(venvs, dict):
            venvs = store["venvs"] = {}
        venvs[_real(checkout)] = identity
        try:
            _write_store(store)
        except OSError:
            logger.warning("could not record the provisioned venv of %s", checkout, exc_info=True)
            return False
    return True


async def record_venv(name: str) -> tuple[bool, str]:
    """Record worktree *name*'s current venv as provisioned. GATEWAY ONLY.

    Only a caller that saw a Provision succeed calls this. ``(False, why)`` when the
    worktree is unknown, its checkout is unregistered or its venv is missing or stale.
    """
    target, err = await repository._find_worktree(name)
    if target is None:
        return False, err or f"unknown worktree: {name!r}"
    # A first record must not stand in for the baseline: once the file exists,
    # adoption never runs, and the other worktrees' venvs would go unrecorded.
    await adopt_existing()
    loop = asyncio.get_running_loop()
    main_repo, inferred = repository._repo(), repository.MAIN_REPO_INFERRED
    store = await loop.run_in_executor(subprocess_executor(), _read_store)
    registered = await loop.run_in_executor(
        subprocess_executor(), _checkout_registered, main_repo, inferred, store or {}
    )
    if not registered:
        return False, f"the checkout {main_repo} is not registered"
    if not await loop.run_in_executor(subprocess_executor(), _record_venv_sync, target["path"]):
        return False, f"{name!r} has no current .venv to record"
    return True, ""


def _adopt_sync(main_repo: str, paths: list[str]) -> None:
    with _WRITE_LOCK:
        if _read_store() is not None:
            return
        venvs = {}
        for path in paths:
            identity = venv_identity(path)
            if identity is not None:
                venvs[_real(path)] = identity
        try:
            _write_store({"checkout": _real(main_repo), "venvs": venvs})
        except OSError:
            logger.warning("could not record the Dev Fleet pod trust baseline", exc_info=True)


async def adopt_existing() -> None:
    """Record today's checkout and venvs once, so an upgraded install keeps working.

    GATEWAY ONLY. Runs only while Dev Fleet holds its owner-enable grant and no record
    exists yet, so it trusts what the owner already ran before this check existed.
    After the first write it is a single stat. Never raises.
    """
    try:
        loop = asyncio.get_running_loop()
        store_exists = await loop.run_in_executor(
            subprocess_executor(), lambda: _store_path().exists()
        )
        if store_exists or not await asyncio.to_thread(host_exec_granted, APP_NAME):
            return
        await repository.ensure_main_repo_discovered()
        main_repo = repository._repo()
        paths = [w["path"] for w in await repository._discover_worktrees()]
        await loop.run_in_executor(subprocess_executor(), _adopt_sync, main_repo, paths)
    except repository.RepoUnavailable:
        return  # no checkout yet; the next call tries again
    except Exception:  # noqa: BLE001 - adoption is best-effort; the start gate decides
        logger.warning("dev-fleet: pod trust adoption skipped", exc_info=True)
