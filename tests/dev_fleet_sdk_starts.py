"""Real backend SDK starts for tests that run a child through ``_run_cmd`` or ``_start_run``.

``spawn_limited`` takes only a plan ``sandboxed_argv_async`` issued, so a test that fakes
the sandbox preparation hands back :func:`issued_plan`, a plan the SDK's own issuer made
for the argv the test names. The child then starts as production starts it, and
``kill_and_reap(proc, tree=True)`` takes it.
"""

from __future__ import annotations

import asyncio
import functools
import os
from typing import Any, Callable

from kiro_crew.apps.backend_sdk import spawn_limited
from kiro_crew.apps.backend_sdk.limited_spawn import issue_sandboxed_plan


def issued_plan(
    argv: list[str], env: dict[str, str] | None = None, cleanup: str | None = None
) -> Any:
    """A plan for *argv* as ``sandboxed_argv_async`` returns one, unsandboxed.

    *env* defaults to this process's ``PATH`` alone, so a bare program name resolves.
    """
    if env is None:
        env = {"PATH": os.environ.get("PATH", os.defpath)}
    return issue_sandboxed_plan(list(argv), dict(env), cleanup)


def issuing_prepare(
    seen: list[tuple[list[str], dict[str, Any]]] | None = None,
    *,
    env: dict[str, str] | None = None,
    cleanup: str | None = None,
) -> Callable[..., Any]:
    """A stand-in for ``sandboxed_argv_async`` that issues a plan for the argv it gets.

    Each call is appended to *seen* as ``(argv, keywords)`` when a list is given.
    """

    async def _prepare(argv: list[str], **kw: Any) -> Any:
        if seen is not None:
            seen.append((list(argv), kw))
        return issued_plan(argv, env, cleanup)

    return _prepare


def run_start(argv: list[str], *, env: dict[str, str] | None = None) -> Callable[[], Any]:
    """A ``_start_run`` start that runs *argv* as a provision run does."""
    return functools.partial(
        spawn_limited,
        issued_plan(argv, env),
        profile="build",
        stdin=None,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
        start_new_session=True,
    )
