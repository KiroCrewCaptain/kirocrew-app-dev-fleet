"""Every value and helper this app copies from Kiro Crew equals the pinned Kiro Crew's.

The built-in imported them from private Kiro Crew modules. The app keeps its own copies
(``backend/_vendored.py``, ``backend/_facade_mirror.py``, ``backend/request_body.py``
and the lease timings and outcome in ``backend/live_leases.py``),
so it reaches the host for none of them. Kiro Crew is a pinned test dependency
(``tests/kirocrew-commit.txt``), so each copy is compared here with the pinned original:

* a value is compared for equality;
* the facade mirror is compared as code, and both facades must run on the copy;
* every other helper is given the same inputs as the original and must give the same
  answers. ``scratch_root`` is compared on the inputs it shares with the original: the
  copy leaves out the original's refusals of a Windows override it cannot check cheaply
  (``backend/_vendored.py`` says which and why).

The proxy check reads ``request.raw_path`` itself, where the built-in called Kiro Crew's
``raw_request_target``, so the two are compared on an encoded request-target.

A failure here means Kiro Crew changed one of them: update the copy, never the
comparison.
"""

from __future__ import annotations

import ast
import hashlib
import hmac
import json
import os
from dataclasses import fields
from pathlib import Path
from typing import Any, Callable
from unittest import mock

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer, make_mocked_request

from backend import (
    _facade_mirror,
    _vendored,
    http_api,
    live,
    live_leases,
    pointer_broker,
    request_body,
    runtime,
    worktree_ops,
    worktree_ops_pods,
    worktree_ops_removal,
    worktree_ops_sync,
)
from kiro_crew import _facade_mirror as host_facade_mirror
from kiro_crew import agent_scratch as host_agent_scratch
from kiro_crew import platform_compat as host_platform_compat
from kiro_crew import platform_compat_files as host_platform_compat_files
from kiro_crew.apps import backend_sdk as host_backend_sdk
from kiro_crew.apps import host_exec_grants as host_grants
from kiro_crew.apps import pods_sdk as host_pods_sdk
from kiro_crew.apps import proxy_auth as host_proxy_auth
from kiro_crew.apps import sealed_record_sdk as host_sealed_record
from kiro_crew.apps import version as host_version
from kiro_crew.config import paths as host_paths
from kiro_crew.dashboard.handlers import _shared as host_shared
from kiro_crew.gateway_cutover import cutover as host_cutover
from kiro_crew.gateway_cutover import leases as host_leases
from kiro_crew.pod import config as host_pod_config
from kiro_crew.pod import env_overrides as host_env_overrides
from kiro_crew.pod import runtime as host_pod_runtime
from kiro_crew.pod import windows as host_pod_windows
from kiro_crew.testing.clock import ManualClock


def _outcome(fn: Callable[..., Any], *args: Any, **kwargs: Any) -> tuple[str, Any]:
    """What a call answers: its value, or its exception's type and message."""
    try:
        return ("value", fn(*args, **kwargs))
    except Exception as exc:  # noqa: BLE001 - the exception IS the answer compared
        return (type(exc).__name__, str(exc))


# ---------------------------------------------------------------------------
# Values: the pod's
# ---------------------------------------------------------------------------


def test_the_pod_values_are_the_hosts():
    assert _vendored.SYSTEMCTL_STOP_WAIT_SECS == host_pod_config.SYSTEMCTL_STOP_WAIT_SECS
    assert _vendored.POD_HOLD_BUDGET_SECS == host_pods_sdk.HOLD_BUDGET_SECS
    name_re, pinned = _vendored.POD_NAME_RE, host_pod_runtime._NAME_RE
    assert (name_re.pattern, name_re.flags) == (pinned.pattern, pinned.flags)
    assert worktree_ops_pods._POD_DOWN_TIMEOUT_SECS == (
        host_pods_sdk.HOLD_BUDGET_SECS + host_pod_config.SYSTEMCTL_STOP_WAIT_SECS + 45
    )


@pytest.mark.parametrize(
    "value", [None, "", "pods-here", "~/pods-there"], ids=["unset", "empty", "relative", "home"]
)
def test_the_pod_env_files_are_the_hosts(monkeypatch, value):
    """Unset or empty, the folder is ``pods`` under the default data home; a set one is
    anchored the way the pod CLI anchors it."""
    if value is None:
        monkeypatch.delenv(_vendored.POD_ENV_DIR_ENV, raising=False)
    else:
        monkeypatch.setenv(_vendored.POD_ENV_DIR_ENV, value)
    mine, host = _vendored.pod_env_files(), host_pod_config.PodConfig.load()
    assert (mine.pods_dir, mine.env_file("wt-1")) == (host.pods_dir, host.env_file("wt-1"))


def test_the_windows_pod_check_is_the_hosts():
    """The ``schtasks.exe`` the pod gate looks for is the pod CLI's: from the fixed system
    folders, so ``None`` off Windows."""
    assert runtime.trusted_system_bin("schtasks") == host_pod_windows.schtasks_bin()
    assert runtime.trusted_system_bin is host_backend_sdk.trusted_system_bin


# ---------------------------------------------------------------------------
# Pod env overrides: the ``env`` check of ``pod_up``
# ---------------------------------------------------------------------------


def _file(path: Path, text: str, mode: int) -> Path:
    path.write_text(text, encoding="utf-8")
    path.chmod(mode)
    return path


def _env_entries(root: Path) -> dict[str, list[Any]]:
    """Each case's ``KEY=VALUE`` entries, with the files they name made under *root*."""
    runnable = _file(root / "fake-kiro.cmd", "#!/bin/sh\nexit 1\n", 0o755)
    not_run = _file(root / "fake-kiro.txt", "#!/bin/sh\nexit 1\n", 0o644)
    empty = _file(root / "empty.cmd", "", 0o755)
    script = _file(root / "replies.json", "[]\n", 0o644)
    key = _vendored.KIRO_BIN_KEY
    fake = _vendored.FAKE_FILE_KEYS[0]
    return {
        "a runnable file": [f"{key}={runnable}"],
        "a relative path": [f"{key}=relative/kiro"],
        "a missing file": [f"{key}={root / 'missing.cmd'}"],
        "a file it would not run": [f"{key}={not_run}"],
        "an empty file": [f"{key}={empty}"],
        "two lines": [f"{key}={runnable}\nX=1"],
        "a long value": [f"{key}=/{'x' * 1024}"],
        "an unknown key": ["AWS_REGION=us-east-1"],
        "a key given twice": [f"{key}={runnable}", f"{key}={runnable}"],
        "no equals sign": [key],
        "not a string": [7],
        "an empty value": [f"{key}="],
        "a fake file": [f"{fake}={script}", f"{_vendored.FAKE_FILE_KEYS[1]}={script}"],
        "a fake file by a relative path": [f"{fake}=replies.json"],
        "a fake file that is missing": [f"{fake}={root / 'missing.json'}"],
        "a fake file that is a folder": [f"{fake}={root}"],
    }


def test_the_env_check_values_are_the_hosts():
    assert _vendored.KIRO_BIN_KEY == host_env_overrides.KIRO_BIN_KEY
    assert _vendored.ENV_OVERRIDE_KEYS == host_env_overrides.ALLOWED_KEYS
    assert _vendored.FAKE_FILE_KEYS == host_env_overrides.FAKE_FILE_KEYS
    assert _vendored.ENV_OVERRIDE_MAX_LEN == host_env_overrides.MAX_VALUE_LEN
    assert (
        _vendored.WINDOWS_RUNNABLE_SUFFIXES
        == host_platform_compat_files._WINDOWS_RUNNABLE_HOOK_SUFFIXES
    )
    assert issubclass(_vendored.EnvOverrideError, ValueError)


@pytest.mark.parametrize(
    "case",
    [
        "a runnable file",
        "a relative path",
        "a missing file",
        "a file it would not run",
        "an empty file",
        "two lines",
        "a long value",
        "an unknown key",
        "a key given twice",
        "no equals sign",
        "not a string",
        "an empty value",
        "a fake file",
        "a fake file by a relative path",
        "a fake file that is missing",
        "a fake file that is a folder",
    ],
)
def test_the_env_check_answers_as_the_hosts(tmp_path, case):
    entries = _env_entries(tmp_path)[case]
    assert _outcome(_vendored.parse_env_overrides, entries) == _outcome(
        host_env_overrides.parse_assignments, entries
    )


@pytest.mark.parametrize("windows", [True, False])
def test_the_env_check_answers_as_the_hosts_on_either_platform(tmp_path, monkeypatch, windows):
    """Windows runs a file by its suffix and POSIX by its execute bit; the copy follows both."""
    monkeypatch.setattr(_vendored, "IS_WINDOWS", windows)
    monkeypatch.setattr(host_platform_compat_files, "IS_WINDOWS", windows)
    monkeypatch.setattr(host_platform_compat_files, "IS_POSIX", not windows)
    cases = _env_entries(tmp_path)
    picked = ("a runnable file", "a file it would not run", "an empty file", "a missing file")
    mine = [_outcome(_vendored.parse_env_overrides, cases[c]) for c in picked]
    host = [_outcome(host_env_overrides.parse_assignments, cases[c]) for c in picked]
    assert mine == host


# ---------------------------------------------------------------------------
# Values: the sealed folder's
# ---------------------------------------------------------------------------


def test_the_sealed_folder_is_the_hosts():
    """The pod trust file the sealed record replaced sits in the folder the record does."""
    assert _vendored.GRANTS_LEAF == host_grants.GRANTS_LEAF
    assert host_sealed_record._leaf() == host_paths.config_dir() / _vendored.GRANTS_LEAF


# ---------------------------------------------------------------------------
# Values: the removal lease's
# ---------------------------------------------------------------------------


def test_the_removal_lease_timings_are_the_hosts():
    """The holder renews and gives a lease up on the gateway's own clock."""
    assert live_leases._REMOVAL_LEASE_TTL_SECS == host_leases._REMOVAL_LEASE_TTL_SECS
    assert live_leases._REMOVAL_LEASE_RENEW_SECS == host_leases._REMOVAL_LEASE_RENEW_SECS
    assert live_leases._REMOVAL_LEASE_GRACE_SECS == host_leases._REMOVAL_LEASE_GRACE_SECS


def test_the_pointer_cache_ttl_is_the_hosts():
    """The broker caches the route's answer no longer than the gateway caches its own."""
    assert pointer_broker._CACHE_TTL_SECS == host_cutover._LIVE_TTL


@pytest.mark.parametrize(
    "args", [(True,), (True, None), (False, "busy"), (False, "unavailable")]
)
def test_the_lease_outcome_answers_as_the_hosts(args):
    mine, host = live_leases.LeaseOutcome(*args), host_leases.LeaseOutcome(*args)
    assert (mine.granted, mine.refusal, bool(mine)) == (host.granted, host.refusal, bool(host))
    assert [f.name for f in fields(mine)] == [f.name for f in fields(host)]


# ---------------------------------------------------------------------------
# The facade mirror, compared as code
# ---------------------------------------------------------------------------


def _code_below_the_docstring(path: str) -> str:
    tree = ast.parse(Path(path).read_text(encoding="utf-8"))
    first = tree.body[0]
    assert isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant)
    assert isinstance(first.value.value, str), "the module opens with its docstring"
    tree.body = tree.body[1:]
    return ast.dump(tree)


def test_the_facade_mirror_is_the_pinned_code():
    assert _code_below_the_docstring(_facade_mirror.__file__) == _code_below_the_docstring(
        host_facade_mirror.__file__
    )


def test_both_facades_run_on_the_apps_mirror():
    for facade in (live, worktree_ops):
        assert type(facade) is _facade_mirror.MirroredModule, facade.__name__
        assert isinstance(
            vars(facade)[_facade_mirror.INDEX_ATTRIBUTE], _facade_mirror.MirrorIndex
        ), facade.__name__


def test_a_patch_through_a_facade_reaches_every_owner_and_its_undo_restores_them():
    owners = (worktree_ops_sync, worktree_ops_pods, worktree_ops_removal)
    original = worktree_ops_pods.blocking_executor
    sentinel = object()
    with mock.patch.object(worktree_ops, "blocking_executor", sentinel):
        assert [owner.blocking_executor for owner in owners] == [sentinel] * len(owners)
    assert [owner.blocking_executor for owner in owners] == [original] * len(owners)


# ---------------------------------------------------------------------------
# Release tags
# ---------------------------------------------------------------------------

_VERSIONS = (
    "1.2.3",
    "v1.2.3",
    "0.4.0rc3",
    "1.2.0-rc.1",
    "1.0+build.42",
    "1.0",
    "7",
    "1.2.3.4",
    "  2.0.1",
    "10.20.30",
    "",
    "v",
    "x1.0",
    "1..2",
)


@pytest.mark.parametrize("version", _VERSIONS)
def test_parse_version_answers_as_the_hosts(version):
    assert _outcome(_vendored.parse_version, version) == _outcome(
        host_version.parse_version, version
    )


# ---------------------------------------------------------------------------
# Child environments
# ---------------------------------------------------------------------------

_ENV_KEYS = ("PATH", "Path", "path", "SYSTEMROOT", "SystemRoot", "systemroot", "SLACK_BOT_TOKEN", "")
_ALLOWLISTS = (
    runtime._SAFE_ENV_KEYS,
    frozenset({"PATH", "SystemRoot"}),
    ("Path",),
)


def _env_answers(fn: Callable[[str, Any], bool]) -> list[bool]:
    return [fn(key, allowed) for allowed in _ALLOWLISTS for key in _ENV_KEYS]


def test_env_key_allowed_answers_as_the_hosts_on_this_platform():
    assert _vendored.IS_WINDOWS == host_platform_compat.IS_WINDOWS
    assert _env_answers(_vendored.env_key_allowed) == _env_answers(
        host_platform_compat.env_key_allowed
    )


@pytest.mark.parametrize("windows", [True, False])
def test_env_key_allowed_answers_as_the_hosts_on_either_platform(monkeypatch, windows):
    monkeypatch.setattr(_vendored, "IS_WINDOWS", windows)
    monkeypatch.setattr(host_platform_compat, "IS_WINDOWS", windows)
    assert _env_answers(_vendored.env_key_allowed) == _env_answers(
        host_platform_compat.env_key_allowed
    )


# ---------------------------------------------------------------------------
# Agent scratch
# ---------------------------------------------------------------------------


def _same(a: Path, b: Path) -> bool:
    return os.path.realpath(a) == os.path.realpath(b)


def test_the_scratch_root_is_the_hosts():
    assert _same(_vendored.scratch_root(), host_agent_scratch.scratch_root())


def test_the_scratch_root_follows_a_relocated_data_home(tmp_path, monkeypatch):
    monkeypatch.setenv("KIROCREW_HOME", str(tmp_path / "relocated-home"))
    assert _same(_vendored.scratch_root(), host_agent_scratch.scratch_root())


@pytest.mark.parametrize("override", ["a folder", "a filesystem root"])
def test_the_scratch_root_override_is_read_as_the_host_reads_it(tmp_path, monkeypatch, override):
    """Kiro Crew honours the override on Windows only, and never a root; so does the copy."""
    value = str(tmp_path / "relocated-scratch") if override == "a folder" else os.path.abspath(os.sep)
    monkeypatch.setenv(_vendored.SCRATCH_ROOT_ENV, value)
    assert _vendored.SCRATCH_ROOT_ENV == host_paths.SCRATCH_ROOT_ENV
    assert _same(_vendored.scratch_root(), host_agent_scratch.scratch_root())


def test_the_data_home_falls_back_as_the_hosts(monkeypatch):
    monkeypatch.delenv("KIROCREW_HOME", raising=False)
    assert _vendored._data_home() == host_paths._default_home()
    monkeypatch.setenv("KIROCREW_HOME", os.path.abspath(os.sep))
    assert host_paths._valid_override_home() is None
    assert _vendored._data_home() == host_paths._default_home()


@pytest.mark.parametrize(
    "path",
    ["/", "/usr", "/usr/local/x", "/etc", "/System/x", "/private/etc/x", "/private/var/x", "/home/u"],
)
def test_the_unsafe_home_check_answers_as_the_hosts(path):
    assert _vendored._is_unsafe_home(Path(path)) == host_paths._is_unsafe_home(Path(path))


# ---------------------------------------------------------------------------
# Request bodies
# ---------------------------------------------------------------------------

_CAP = 64 * 1024
_JSON = {"Content-Type": "application/json"}


async def _chunks(total: int, size: int = 8192):
    sent = 0
    while sent < total:
        n = min(size, total - sent)
        yield b" " * n
        sent += n


def _bodies() -> list[tuple[str, dict[str, str], Any]]:
    """Each case's request headers and body; an async generator is sent chunked."""
    return [
        ("an object", _JSON, b'{"name": "wt-1"}'),
        ("a structured suffix", {"Content-Type": "application/merge-patch+json"}, b'{"a": 1}'),
        (
            "a declared charset",
            {"Content-Type": "application/json; charset=latin-1"},
            '{"n": "é"}'.encode("latin-1"),
        ),
        ("an unknown charset", {"Content-Type": "application/json; charset=nope-9"}, b"{}"),
        ("a list", _JSON, b"[1, 2]"),
        ("a number", _JSON, b"7"),
        ("not JSON", _JSON, b"{"),
        ("too deep to parse", _JSON, b"[" * 30000 + b"]" * 30000),
        ("an empty body", _JSON, b""),
        ("text/plain", {"Content-Type": "text/plain"}, b'{"a": 1}'),
        ("no content type", {}, b'{"a": 1}'),
        ("declared too large", _JSON, b'{"a": "' + b"x" * _CAP + b'"}'),
        ("declared too large as text/plain", {"Content-Type": "text/plain"}, b"x" * (_CAP + 1)),
        ("streamed too large", _JSON, _chunks(_CAP + 1)),
        ("streamed within the cap", _JSON, _chunks(_CAP)),
    ]


def _bodies_app() -> web.Application:
    async def answer(request: web.Request, read: Callable[..., Any]) -> web.Response:
        body, err = await read(request)
        if err is not None:
            return err
        return web.json_response({"body": body})

    async def app_copy(request: web.Request) -> web.Response:
        return await answer(request, request_body.read_bounded_json)

    async def host(request: web.Request) -> web.Response:
        return await answer(request, host_shared.read_bounded_json)

    app = web.Application()
    app.router.add_post("/copy", app_copy)
    app.router.add_post("/host", host)
    return app


@pytest.mark.asyncio
async def test_read_bounded_json_answers_as_the_hosts():
    async with TestClient(TestServer(_bodies_app())) as client:
        for (label, headers, copy_body), (_, _, host_body) in zip(_bodies(), _bodies()):
            copy_resp = await client.post("/copy", data=copy_body, headers=headers)
            host_resp = await client.post("/host", data=host_body, headers=headers)
            copy_answer = (copy_resp.status, await copy_resp.text())
            host_answer = (host_resp.status, await host_resp.text())
            assert copy_answer == host_answer, label


# ---------------------------------------------------------------------------
# The proxy signature's request-target
# ---------------------------------------------------------------------------


class _Sink:
    def __init__(self) -> None:
        self.events: list[dict] = []

    def record(self, operation: str, outcome: str, **kw: Any) -> None:
        self.events.append({"operation": operation, "outcome": outcome, **kw})


@pytest.mark.asyncio
async def test_the_proxy_signature_covers_the_raw_request_target(monkeypatch):
    """The gateway signs the request-target as sent; the decoded form must not verify."""
    monkeypatch.setattr(runtime, "_audit", _Sink)
    monkeypatch.setattr(http_api, "_load_app_secret", lambda: "s3cr3t")
    clock = ManualClock()
    clock.install(monkeypatch, http_api)
    ts = int(clock.time())
    target = "/api/worktree?name=wt%201&q=a%2Bb%C3%A9"

    async def handler(request: web.Request) -> web.Response:
        return web.json_response({"ok": True})

    def signed(over: str) -> web.Request:
        msg = f"{ts}:GET:{over}:{hashlib.sha256(b'').hexdigest()}"
        sig = hmac.new(b"s3cr3t", msg.encode(), hashlib.sha256).hexdigest()
        return make_mocked_request("GET", target, headers={"X-KiroCrew-Proxy": f"{ts}:{sig}"})

    probe = make_mocked_request("GET", target)
    assert probe.raw_path == host_proxy_auth.raw_request_target(probe) == target
    decoded = f"{probe.path}?{probe.query_string}"
    assert decoded != target, "the decoded form must differ for this to test anything"

    accepted = await http_api.hmac_proxy_middleware(signed(target), handler)
    assert accepted.status == 200
    refused = await http_api.hmac_proxy_middleware(signed(decoded), handler)
    assert refused.status == 401
    assert "invalid proxy signature" in json.loads(refused.text)["error"]
