"""Dev Fleet's calls of the ``kirocrew pod`` CLI.

Pods belong to Kiro Crew, and the CLI is their public interface. This module runs it
as Dev Fleet's own child, through ``runtime._run_cmd`` (the backend SDK's sandboxed
spawn), and parses what it prints. Each call is one CLI process, so a reader that runs
on every fleet refresh asks for everything it needs in one call.

A failed call raises :class:`PodCliError`: a non-zero exit, whose ``pod: <msg>``
refusal is kept, redacted; output that is not JSON; or JSON of another shape. A caller
never reads a failed call as "no pods".

:func:`status` runs ``pod status``, and only a user action may call it. On Windows
every ``pod status --json`` process creates and deletes one scheduled task, because its
backend probe is remembered per process only, so a refresh that asked it once per
worktree would create a task per worktree on every poll.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

from . import _vendored, repository, runtime

#: How long one listing may run: a health probe per running pod, and the CLI's start.
_LIST_TIMEOUT_SECS = 30


class PodCliError(RuntimeError):
    """The pod CLI refused, failed, or printed something other than the answer asked.

    ``refused`` is true when the CLI ran and exited with a refusal of its own, and
    false when it gave no answer: it timed out, could not be started, or printed
    something unreadable.
    """

    def __init__(self, message: str, *, refused: bool = False) -> None:
        super().__init__(message)
        self.refused = refused


@dataclass(frozen=True)
class PodListing:
    """One ``pod ls --json`` answer.

    ``pods`` maps each running pod's name to its row: ``port``, ``health`` (the CLI's
    identity-gated probe, so a port another process holds reads as foreign), ``unit``,
    ``home`` and the pod's limits. ``orphans`` is the ``--orphans`` rows (``name``,
    ``home``, ``age``, ``unused``), or ``None`` when they were not asked for or could not
    be read.
    """

    pods: dict[str, dict[str, Any]]
    orphans: tuple[dict[str, Any], ...] | None


def pod_env() -> dict:
    """Environment for pod CLI subprocesses (allowlisted base + pod repo)."""
    return {**runtime._build_env(), "KIROCREW_POD_REPO": repository._repo()}


def is_pod_name(name: str) -> bool:
    """Whether the pod CLI takes *name*: for any other name no pod exists, and it refuses."""
    return _vendored.POD_NAME_RE.match(name) is not None


async def run(args: list[str], *, timeout: int) -> str:
    """``kirocrew pod <args>``'s standard output, or :class:`PodCliError`."""
    await runtime._warm_build_path()
    rc, stdout, stderr = await runtime._run_cmd(
        runtime._find_cli() + ["pod", *args],
        cwd=repository._repo(),
        env=pod_env(),
        timeout=timeout,
    )
    if rc != 0:
        detail = runtime._redact((stderr or stdout or "").strip())
        # A spawn that never ran, or ran past its timeout, comes back as -1.
        raise PodCliError(detail or f"pod {args[0]} exited {rc}", refused=rc > 0)
    return stdout


async def run_json(args: list[str], *, timeout: int) -> Any:
    """``kirocrew pod <args>``'s parsed JSON output, or :class:`PodCliError`."""
    stdout = await run(args, timeout=timeout)
    try:
        return json.loads(stdout)
    except ValueError as exc:
        raise PodCliError(f"pod {args[0]} returned unparseable JSON") from exc


async def status(name: str) -> dict[str, Any]:
    """``pod status <name> --json``, for a user action only; a backend it cannot ask raises."""
    doc = await run_json(["status", name, "--json"], timeout=_LIST_TIMEOUT_SECS)
    if not (
        isinstance(doc, dict)
        and isinstance(doc.get("backend_present"), bool)
        and doc.get("status") in ("up", "down")
    ):
        raise PodCliError("pod status returned an unexpected shape")
    return doc


def _named_rows(value: object, what: str) -> list[dict[str, Any]]:
    if not isinstance(value, list) or not all(
        isinstance(row, dict) and isinstance(row.get("name"), str) for row in value
    ):
        raise PodCliError(f"pod ls returned an unexpected {what} shape")
    return value


async def listing(*, orphans: bool = False) -> PodListing:
    """The running pods, and with *orphans* the pod homes left behind, from one call.

    ``pod ls --json --orphans`` refuses whole when the pod root cannot be listed, but
    the running pods are still knowable then, so a refusal is followed by a plain
    ``pod ls --json`` and the orphans read as unknown. A call that gave no answer is not
    repeated: a second one would wait as long. Every other failure raises.
    """
    if not orphans:
        rows = _named_rows(await run_json(["ls", "--json"], timeout=_LIST_TIMEOUT_SECS), "row")
        return PodListing({row["name"]: row for row in rows}, None)
    try:
        doc = await run_json(["ls", "--json", "--orphans"], timeout=_LIST_TIMEOUT_SECS)
    except PodCliError as exc:
        if not exc.refused:
            raise
        runtime.logger.warning("dev-fleet: pod homes left behind are unknown: %s", exc)
        return await listing()
    if not isinstance(doc, dict):
        raise PodCliError("pod ls --orphans returned an unexpected shape")
    rows = _named_rows(doc.get("pods"), "row")
    left = _named_rows(doc.get("orphans"), "orphan")
    return PodListing({row["name"]: row for row in rows}, tuple(left))
