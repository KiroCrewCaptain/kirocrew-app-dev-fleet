"""What a pod CLI child Dev Fleet spawns sees of the host, and what the page says when the
pods could not be listed.

Found on a real machine (a gateway on a ``KIROCREW_HOME`` that is not ``~/.kiro/crew``): the ``kirocrew pod up``
child lost ``KIROCREW_HOME`` to the build allowlist, recorded ``HOST_HOME=~/.kiro/crew``
and booted a pod that was not signed in, while the same command from a shell signed in.
And the page read an unanswered pod listing (the relay the owner had not approved yet
answered 403) as "no pod running" while two ran.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer
from test_dev_fleet_app_context import _fleet_with

from backend import (
    _host,
    _vendored,
    agent_tools,
    hosts_seam,
    pod_cli,
    pointer_broker,
    repository,
    runtime,
    worktree_ops,
)

_W = os.path.realpath("/w")


@pytest.fixture
def data_home(tmp_path, monkeypatch) -> Path:
    """A gateway on a data home that is not ``~/.kiro/crew``, as on the test box."""
    home = (tmp_path / "data-home").resolve()
    home.mkdir()
    monkeypatch.setenv("KIROCREW_HOME", str(home))
    monkeypatch.setattr(repository, "_repo", lambda: "/repo")
    for name in _vendored.POD_CLI_HOST_ENV:
        monkeypatch.delenv(name, raising=False)
    return home


# --- the data home ---


def test_the_gateway_child_gets_the_gateway_data_home(data_home, gateway_ctx) -> None:
    """In the gateway the data home is ``ctx.data_home``, never a guess from ``~``."""
    assert Path(gateway_ctx.data_home) == data_home
    env = pod_cli.pod_env()
    assert env["KIROCREW_HOME"] == str(data_home)
    assert env["KIROCREW_HOME"] != str(Path.home() / ".kiro" / "crew")


def test_the_context_wins_over_this_process_environment(data_home, monkeypatch) -> None:
    other = data_home.parent / "elsewhere"

    class _Ctx:
        sdk_level = 200
        data_home = other

    monkeypatch.setattr(_host, "_ctx", _Ctx())
    assert pod_cli.pod_env()["KIROCREW_HOME"] == str(other)


def test_the_spawned_backend_child_gets_the_home_its_spawn_named(data_home, monkeypatch) -> None:
    """The spawned backend binds no context; the gateway's spawn set ``KIROCREW_HOME``."""
    monkeypatch.setattr(_host, "_ctx", None)
    assert pod_cli.pod_env()["KIROCREW_HOME"] == str(data_home)


def test_the_real_pod_cli_records_the_gateway_data_home(data_home, gateway_ctx) -> None:
    """The defining check: Kiro Crew's own ``host_home_for_pod`` in a child given this env.

    It is what ``pod up`` writes as the pod's ``HOST_HOME``, the home the pod's boot reads
    the sign-in setting and key from.
    """
    sign_in = pytest.importorskip("kiro_crew.pod_host_sign_in")
    if not hasattr(sign_in, "host_home_for_pod"):
        pytest.skip("this Kiro Crew records no host home")
    env = pod_cli.pod_env()
    env["PYTHONPATH"] = os.pathsep.join(p for p in sys.path if p)
    env.pop("KIROCREW_POD", None)
    out = subprocess.run(
        [sys.executable, "-c", "from kiro_crew.pod_host_sign_in import host_home_for_pod as h; print(h())"],
        env=env, capture_output=True, text=True, timeout=120, check=True,
    )
    assert out.stdout.strip().splitlines()[-1] == str(data_home)
    # Before the fix: the allowlist alone, which drops KIROCREW_HOME.
    bare = {**runtime._build_env(), "PYTHONPATH": env["PYTHONPATH"]}
    before = subprocess.run(
        [sys.executable, "-c", "from kiro_crew.pod_host_sign_in import host_home_for_pod as h; print(h())"],
        env=bare, capture_output=True, text=True, timeout=120, check=True,
    )
    assert before.stdout.strip().splitlines()[-1] != str(data_home)


@pytest.mark.asyncio
async def test_pod_up_spawns_the_cli_with_the_gateway_data_home(data_home, gateway_ctx, monkeypatch) -> None:
    from backend import pod_trust

    monkeypatch.setattr(runtime, "_find_cli", lambda: ["kc"])
    monkeypatch.setattr(runtime, "_warm_build_path", AsyncMock())
    monkeypatch.setattr(runtime, "_POD_AVAILABLE", False)
    monkeypatch.setattr(worktree_ops, "_pod_checkout_guard", AsyncMock(return_value=None))
    monkeypatch.setattr(pod_trust, "start_refusal", AsyncMock(return_value=None))
    monkeypatch.setattr(
        repository, "_find_worktree", AsyncMock(return_value=({"path": "/w"}, None))
    )
    monkeypatch.setenv("KIROCREW_POD_BACKEND", "systemd")
    run = AsyncMock(return_value=(0, json.dumps({"checkout": _W}), ""))
    monkeypatch.setattr(runtime, "_run_cmd", run)
    assert (await worktree_ops._pod_up("feat"))["ok"] is True
    env = run.await_args.kwargs["env"]
    assert env["KIROCREW_HOME"] == str(data_home)
    assert env["KIROCREW_POD_BACKEND"] == "systemd"
    assert env["KIROCREW_POD_REPO"] == "/repo"


# --- the owner's pod settings ---


def test_the_owners_pod_settings_reach_the_child_and_nothing_else(data_home, monkeypatch) -> None:
    for name in _vendored.POD_CLI_HOST_ENV:
        monkeypatch.setenv(name, f"v-{name.lower()}")
    monkeypatch.setenv("KIROCREW_POD", "1")
    monkeypatch.setenv("KIROCREW_POD_RUN_ID", "run-1")
    monkeypatch.setenv("KIROCREW_POD_HOST_SIGN_IN_SOCKET", "/tmp/s")
    monkeypatch.setenv("KIRO_API_KEY", "ksk_test_placeholder")
    monkeypatch.setenv("SLACK_BOT_TOKEN", "xoxb-test-placeholder")
    env = pod_cli.pod_env()
    for name in _vendored.POD_CLI_HOST_ENV:
        assert env[name] == f"v-{name.lower()}"
    for name in ("KIROCREW_POD", "KIROCREW_POD_RUN_ID", "KIROCREW_POD_HOST_SIGN_IN_SOCKET",
                 "KIRO_API_KEY", "SLACK_BOT_TOKEN"):
        assert name not in env
    # The build steps' own environment is unchanged: only the pod CLI child gets these.
    assert "KIROCREW_POD_BACKEND" not in runtime._build_env()


def test_an_unset_or_empty_setting_is_left_out(data_home, monkeypatch) -> None:
    monkeypatch.setenv("KIROCREW_POD_BACKEND", "")
    assert "KIROCREW_POD_BACKEND" not in pod_cli.pod_env()


def test_every_host_setting_the_pod_cli_reads_is_forwarded() -> None:
    """Against the Kiro Crew under test: each ``KIROCREW_POD_*`` its ``PodConfig.load``
    reads, and the other host-side names, are in :data:`_vendored.POD_CLI_HOST_ENV`."""
    import re

    config = pytest.importorskip("kiro_crew.pod.config")
    import inspect

    src = inspect.getsource(config.PodConfig.load)
    read = set(re.findall(r'"(KIROCREW_POD_[A-Z_]+)"', src)) - {"KIROCREW_POD_REPO"}
    assert read and read <= set(_vendored.POD_CLI_HOST_ENV), sorted(read - set(_vendored.POD_CLI_HOST_ENV))
    for module, attr in (
        ("kiro_crew.pod.detached", "BACKEND_ENV"),
        ("kiro_crew.pod.cli", "POD_HEALTH_WAIT_SECS_ENV"),
        ("kiro_crew.pod.provision", "USE_UV_ENV"),
    ):
        try:
            value = getattr(__import__(module, fromlist=[attr]), attr)
        except (ImportError, AttributeError):
            continue
        assert value in _vendored.POD_CLI_HOST_ENV, (module, attr)


# --- pods that could not be listed (F4) ---


@pytest.mark.asyncio
async def test_an_unanswered_listing_is_named_not_read_as_no_pods() -> None:
    async def _refused(**_kw: Any) -> Any:
        raise pod_cli.PodCliError(
            "the gateway's pod relay answered HTTP 403: App \"Dev Fleet\" cannot call "
            "/api/apps/dev-fleet/pod-relay yet."
        )

    fleet = await _fleet_with(
        [{"path": "/repo", "branch": "main", "is_main": True}],
        _POD_AVAILABLE=True, _POD_ERROR="", _load_cfg=lambda: None, listing=_refused,
    )
    assert "pod-relay" in fleet["pods_unreadable"]
    assert fleet["pods_available"] is True


@pytest.mark.asyncio
async def test_a_listing_that_answered_names_nothing() -> None:
    fleet = await _fleet_with(
        [{"path": "/repo", "branch": "main", "is_main": True}],
        _POD_AVAILABLE=True, _POD_ERROR="", _load_cfg=lambda: None,
        listing=AsyncMock(return_value=pod_cli.PodListing({}, ())),
    )
    assert fleet["pods_unreadable"] is None


@pytest.mark.asyncio
async def test_where_pods_cannot_run_nothing_is_unreadable() -> None:
    fleet = await _fleet_with(
        [{"path": "/repo", "branch": "main", "is_main": True}],
        _POD_AVAILABLE=False, _POD_ERROR="no", _load_cfg=lambda: None,
    )
    assert fleet["pods_unreadable"] is None


async def _relay_with(answer: Any) -> tuple[int, str, str]:
    """The broker's relay against a gateway answering every relay with ``answer()``."""
    async def _token(request: web.Request) -> web.Response:
        return web.json_response({"token": "app-token-test-placeholder", "expires_in": 3600})

    async def _relay(request: web.Request) -> web.Response:
        return answer()

    app = web.Application()
    app.router.add_post("/api/apps/dev-fleet/token", _token)
    app.router.add_post("/api/apps/dev-fleet/pod-relay", _relay)
    server = TestServer(app)
    await server.start_server()
    broker = pointer_broker.GatewayPointerBroker(
        origin=str(server.make_url("")).rstrip("/"), app_secret="s"
    )
    try:
        return await broker.pod_relay(["ls", "--json"], 30)
    finally:
        await broker.aclose()
        await server.close()


@pytest.mark.asyncio
async def test_a_held_relay_hands_on_the_gateways_remedy() -> None:
    held = (
        'App "Dev Fleet" cannot call /api/apps/dev-fleet/pod-relay yet. Its installed '
        'version asks for the new API permission "=/api/apps/dev-fleet/pod-relay", which '
        "the dashboard owner has not approved."
    )
    rc, stdout, stderr = await _relay_with(lambda: web.json_response({"error": held}, status=403))
    assert (rc, stdout) == (-1, "")
    assert stderr == f"the gateway's pod relay answered HTTP 403: {held}"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "answer",
    [lambda: web.Response(status=500, text="not json"), lambda: web.json_response({"code": "x"}, status=409)],
)
async def test_a_refusal_with_no_sentence_names_its_status(answer) -> None:
    rc, _out, stderr = await _relay_with(answer)
    assert rc == -1 and stderr.startswith("the gateway's pod relay answered HTTP ")
    assert ":" not in stderr


@pytest.mark.asyncio
async def test_a_long_refusal_is_cut() -> None:
    rc, _out, stderr = await _relay_with(lambda: web.json_response({"error": "x " * 2000}, status=403))
    assert rc == -1 and len(stderr) < 700


# --- a failed host's reason (F5) ---

_ACCOUNT_ERROR = (
    "An IAM policy named 'kirocrew-ec2-boundary' already exists in this AWS account, but its "
    "contents differ from what this version of Kiro Crew needs, so it is not used. Delete "
    "that policy (or ask your AWS admin to) and retry: Kiro Crew then creates it again, or "
    "names the admin step that does. The EC2 stack kc-2e2e15 was never created, so it is "
    "not billing."
)


def _failed(error: str) -> dict[str, Any]:
    return {
        "job_id": "4694998bb10a", "status": "failed", "label": "he2e-host", "error": error,
        "provider_id": "aws_ec2", "steps": [{"key": "provision", "label": "Provision", "state": "failed"}],
    }


def test_a_failed_hosts_account_error_is_kept_whole() -> None:
    view = hosts_seam.host_view(_failed(_ACCOUNT_ERROR))
    assert view["error"] == _ACCOUNT_ERROR
    line = agent_tools._host_line(view)
    assert _ACCOUNT_ERROR in line
    assert "failed" in line


def test_a_longer_error_than_the_old_400_cap_is_kept_whole() -> None:
    """The account error plus the request id and the admin's own note runs past 400."""
    longer = _ACCOUNT_ERROR + " " + ("The boundary is shared with three other roles in this account. " * 4)
    assert 400 < len(longer) <= hosts_seam.MAX_HOST_ERROR_CHARS
    assert hosts_seam.host_view(_failed(longer))["error"] == longer.strip()


def test_an_error_past_the_cap_is_cut_at_a_word_with_an_ellipsis() -> None:
    view = hosts_seam.host_view(_failed("word " * 600))
    assert len(view["error"]) <= hosts_seam.MAX_HOST_ERROR_CHARS
    assert view["error"].endswith("word\u2026")
