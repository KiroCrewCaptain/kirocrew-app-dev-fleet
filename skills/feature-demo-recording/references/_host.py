#!/usr/bin/env python3
"""
_host.py -- the one place the demo-recording scripts reach Kiro Crew.

The scripts use the gateway's own controls: the read and write sensitive-path
gates, the descriptor-pinned read and copy of an input, the outbound redaction
pass and the aws CLI lookup. They reach them through Kiro Crew's public backend
SDK only, never a private module, because a private name moves with the wheel
and a script that names it breaks on the first release that moves it. This module
names that one package and looks each name up when a script first needs it.

The name is detected, not the level (the App Kit rule), so an interpreter whose
Kiro Crew lacks one refuses with exit 78 and says which, instead of running
without the check. deps.py asks with sdk(), which answers None instead, so the
doctor still runs on an interpreter that cannot import Kiro Crew at all.
"""

import importlib
import sys

#: The public backend SDK package, the one host module these scripts name.
SDK = "kiro_crew.apps.backend_sdk"

#: The App Kit seam level that publishes every name in SDK_NAMES:
#: copy_file_nofollow is level 62, is_sensitive_write_path and aws_executable
#: level 60, the rest older.
REQUIRED_SDK_LEVEL = 62

#: Every backend SDK name the scripts use, pinned by
#: tests/test_feature_demo_host_imports.py against the level each is published at.
SDK_NAMES = (
    "aws_executable",
    "copy_file_nofollow",
    "is_sensitive_path",
    "is_sensitive_write_path",
    "read_bytes_nofollow",
    "scrub_outbound",
)


def sdk(name):
    """The backend SDK's *name*, or None when this interpreter's Kiro Crew lacks it."""
    try:
        module = importlib.import_module(SDK)
    except Exception:  # noqa: BLE001 - any import failure means "not provided"
        return None
    try:
        return getattr(module, name, None)
    except Exception:  # noqa: BLE001 - a lazy binding that fails is not provided
        return None


def require(name):
    """The backend SDK's *name*; exit 78 (EX_CONFIG) when it is not provided."""
    value = sdk(name)
    if value is None:
        print(
            f"FATAL: this interpreter cannot reach {SDK}.{name} (Kiro Crew with App "
            f"Kit level {REQUIRED_SDK_LEVEL} or later), so the check it makes cannot "
            "run. Use an interpreter whose Kiro Crew is current: a provisioned "
            "worktree venv (.venv/bin/python) of a recent main, or the gateway's own.",
            file=sys.stderr,
        )
        sys.exit(78)
    return value


def scrub(text):
    """``(cleaned, removed)``: *text* after the gateway's outbound redaction pass.

    backend_sdk.scrub_outbound, the pass an app runs before its content leaves the
    machine: credentials and exfiltration URLs through the active policy. *removed*
    is a count only, since naming what was removed would print the secret. When the
    pass cannot run (the policy failed to compose) nothing may be sent, so exit 78.
    """
    scrub_outbound = require("scrub_outbound")
    try:
        result = scrub_outbound(text)
    except Exception as exc:  # noqa: BLE001 - no redaction pass means no send
        print(
            f"FATAL: the outbound redaction pass could not run ({type(exc).__name__}); "
            "nothing was sent.",
            file=sys.stderr,
        )
        sys.exit(78)
    return result.text, result.credentials_removed + result.urls_removed
