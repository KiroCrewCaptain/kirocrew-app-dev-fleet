"""The name this app is installed under: THE one place it is spelled.

The gateway hands every process it spawns for an app the app's installed name in
``KIROCREW_APP_NAME`` (the manifest's ``name``). Everything Dev Fleet owns is named by
it: its routes under ``/api/apps/<name>``, its audit rows, its loggers and threads, and
every file and lock it writes. So a second copy installed under another name owns
nothing of this one's, and the pods, worktrees and live target, which belong to the
computer, are the only state the two share.

Inside the gateway process (the hook routes and agent tools) the variable is not set,
so the manifest's name is the fallback. A value that is not a valid app name falls
back too, because the name is spelled into routes and file names.

``tests/test_dev_fleet_app_name.py`` fails when the literal appears anywhere else in
the backend or the page.
"""

from __future__ import annotations

import os
import re

#: The manifest's ``name``: the fallback when the gateway gives none.
DEFAULT_APP_NAME = "dev-fleet"

_VALID = re.compile(r"[a-z0-9][a-z0-9-]{0,63}\Z")


def _read(value: str | None) -> str:
    name = (value or "").strip()
    return name if _VALID.fullmatch(name) else DEFAULT_APP_NAME


#: The name the gateway installed this app under.
APP_NAME = _read(os.environ.get("KIROCREW_APP_NAME"))

#: Where the gateway serves this app's hook routes.
API_PREFIX = f"/api/apps/{APP_NAME}"

#: The prefix of this app's loggers: ``kirocrew.app.<name>``.
LOGGER_PREFIX = f"kirocrew.app.{APP_NAME}"


#: The source record an earlier build wrote in a worktree's git admin folder, before the
#: record was named by the app. Read only, and only by the copy installed under the
#: manifest's name, which is the copy that wrote it.
LEGACY_SOURCE_RECORD = "devfleet-source.json"


def logger_name(part: str) -> str:
    """``kirocrew.app.<name>.<part>``."""
    return f"{LOGGER_PREFIX}.{part}"


def owned(suffix: str) -> str:
    """A file, lock or temp prefix this app writes: ``<name>.<suffix>``."""
    return f"{APP_NAME}.{suffix}"


__all__ = (
    "API_PREFIX",
    "APP_NAME",
    "DEFAULT_APP_NAME",
    "LEGACY_SOURCE_RECORD",
    "LOGGER_PREFIX",
    "logger_name",
    "owned",
)
