"""Pods on a Linux host with no systemd: the gateway runs the pod CLI (``ctx.pods.cli``).

On such a host (a container, for example) Kiro Crew runs each pod as a detached process,
which a sandboxed CLI can neither start nor see, so the gateway runs the pod CLI itself
for the calls it admits, and only where ``ctx.pods.cli_required()`` is True. These tests
fake that seam beside the others and pin the three kinds of host:

* a host with a service manager (``systemd --user``, launchd, Task Scheduler), where
  ``cli_required()`` is False or the seam is absent: every call runs as before;
* a detached host, where every pod CLI call the app makes goes through the seam, with
  the arguments and the checkout it admits, and a refusal is one sentence;
* the spawned backend, which binds no context: it learns the host's backend from the
  gateway's answer to a relayed call.

And what a detached host shows: it CAN run pods (``_POD_AVAILABLE``), its pods' limits
are said once to be unenforced, and no memory ceiling is shown as if it held.
"""

from __future__ import annotations

import importlib.util
import json
import os
import sys
import uuid
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer
from test_dev_fleet_app_context import _fleet_with
from test_dev_fleet_pod_relay import _client, _make_app, gates  # noqa: F401 - fixture

from backend import (
    _host,
    _vendored,
    agent_pod_api,
    agent_tools,
    pod_cli,
    pods_seam,
    pointer_broker,
    repository,
    runtime,
    worktree_ops,
)

_W = os.path.realpath("/w")
_NOT_ENFORCED = ["memory", "cpu", "tasks", "restart"]
_DETACHED = {"backend": "detached", "not_enforced": _NOT_ENFORCED}


class _Refused(Exception):
    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


class _Failed(Exception):
    code = "pod_failed"


class _Pods:
    """``ctx.pods`` with the CLI seam: ``cli_required`` and ``cli``, recorded.

    *required* is what ``cli_required()`` answers; *answers* maps an argv tuple to what
    ``cli`` returns, or to an exception it raises.
    """

    Refused = _Refused
    Failed = _Failed

    def __init__(self, required: bool, answers: dict[tuple[str, ...], Any] | None = None):
        self.required = required
        self.answers = answers or {}
        self.calls: list[tuple[list[str], int, str | None]] = []

    def cli_required(self) -> bool:
        return self.required

    async def cli(
        self, args: list[str], *, timeout: int, expected_checkout: str | None = None
    ) -> tuple[int, str, str]:
        self.calls.append((list(args), timeout, expected_checkout))
        answer = self.answers.get(tuple(args), (0, "{}", ""))
        if isinstance(answer, BaseException):
            raise answer
        return answer


class _OldPods:
    """``ctx.pods`` from a Kiro Crew with no CLI seam: the API and the mint only."""

    async def api(self, *a: Any, **kw: Any) -> None:  # pragma: no cover - never called
        raise AssertionError("not called")


@pytest.fixture(autouse=True)
def _no_relayed_fact(monkeypatch):
    monkeypatch.setattr(pod_cli, "_relayed_backend", None)


@pytest.fixture
def seam(monkeypatch):
    """Bind a fake ``ctx.pods`` on a level-106 gateway; the test says whether the host
    needs the gateway's CLI."""

    def _bind(pods: object | None, level: int = _host.OPTIONAL_SEAM_LEVELS["pods.cli"]) -> object | None:
        monkeypatch.setattr(_host, "pods", lambda: pods)
        monkeypatch.setattr(_host, "sdk_level", lambda ctx=None: level)
        return pods

    return _bind


@pytest.fixture
def sandboxed(monkeypatch):
    """The sandboxed spawn, recorded: what a host with a service manager runs."""
    run = AsyncMock(return_value=(0, "[]", ""))
    monkeypatch.setattr(runtime, "_run_cmd", run)
    monkeypatch.setattr(runtime, "_find_cli", lambda: ["kc"])
    monkeypatch.setattr(runtime, "_warm_build_path", AsyncMock())
    monkeypatch.setattr(runtime, "_build_env", lambda **_kw: {"PATH": "/trusted"})
    monkeypatch.setattr(repository, "_repo", lambda: "/repo")
    return run


@pytest.fixture
def startable(monkeypatch):
    """A worktree ``/w`` whose start passes its guards, with no post-start listing."""
    from backend import pod_trust

    monkeypatch.setattr(worktree_ops, "_pod_checkout_guard", AsyncMock(return_value=None))
    monkeypatch.setattr(pod_trust, "start_refusal", AsyncMock(return_value=None))
    monkeypatch.setattr(runtime, "_load_cfg", lambda: None)
    monkeypatch.setattr(runtime, "_POD_AVAILABLE", False)
    monkeypatch.setattr(
        repository, "_find_worktree", AsyncMock(return_value=({"path": "/w"}, None))
    )


# --- the probe ---


def test_the_probe_is_the_seam_and_its_level(seam) -> None:
    """``ctx.pods`` with callable ``cli_required`` and ``cli`` at level 106; nothing else counts."""
    pods = _Pods(required=True)
    seam(pods)
    assert _host.pods_cli() is pods
    seam(pods, level=_host.OPTIONAL_SEAM_LEVELS["pods.cli"] - 1)
    assert _host.pods_cli() is None
    seam(_OldPods())
    assert _host.pods_cli() is None
    seam(None)
    assert _host.pods_cli() is None
    half = _Pods(required=True)
    half.cli = "not callable"  # type: ignore[assignment]
    seam(half)
    assert _host.pods_cli() is None


def test_the_pinned_kiro_crew_has_no_cli_seam_and_nothing_changes(gateway_ctx) -> None:
    """With the Kiro Crew the tests pin, the gateway context has no CLI seam unless it has one."""
    pods = getattr(gateway_ctx, "pods", None)
    has_seam = callable(getattr(pods, "cli_required", None)) and callable(getattr(pods, "cli", None))
    assert (_host.pods_cli() is not None) is has_seam
    if not has_seam:
        assert pod_cli.gateway_backend() is None
        assert pod_cli.host_backend() is None


# --- a host with a service manager: nothing changes ---


@pytest.mark.asyncio
@pytest.mark.parametrize("pods", [None, _OldPods(), _Pods(required=False)])
async def test_a_service_manager_host_spawns_in_the_sandbox_as_before(
    seam, sandboxed, pods
) -> None:
    seam(pods)
    assert await pod_cli.gateway_cli(["ls", "--json"], 30, None) is None
    assert await pod_cli.spawn_here(["ls", "--json"], timeout=30) == (0, "[]", "")
    assert sandboxed.await_args.args[0] == ["kc", "pod", "ls", "--json"]
    if isinstance(pods, _Pods):
        assert pods.calls == []


@pytest.mark.asyncio
@pytest.mark.parametrize("verb", ["up", "restart"])
async def test_a_service_manager_host_starts_a_pod_with_the_sandboxed_spawn(
    seam, sandboxed, startable, monkeypatch, verb
) -> None:
    pods = seam(_Pods(required=False))
    monkeypatch.setattr(worktree_ops_pods_mod(), "IS_WINDOWS", False)
    sandboxed.return_value = (0, json.dumps({"checkout": _W, "port": 7811}), "")
    start = worktree_ops._pod_up if verb == "up" else worktree_ops._pod_restart
    assert (await start("feat"))["ok"] is True
    argv = sandboxed.await_args.args[0]
    assert argv[:4] == ["kc", "pod", verb, "feat"]
    assert sandboxed.await_args.kwargs["keep_session_services"] is True
    assert pods.calls == []


def test_a_service_manager_host_reports_no_backend_fact(seam) -> None:
    seam(_Pods(required=False))
    assert pod_cli.gateway_backend() == {}
    assert pod_cli.host_backend() == {}
    assert pod_cli.limits_not_enforced(None) == []
    assert pod_cli.limits_not_enforced({"memory": "8G"}) == []


@pytest.mark.parametrize("platform", ["darwin", "win32", "freebsd"])
def test_only_linux_ever_selects_detached_pods(tmp_path, platform) -> None:
    env = {_vendored.POD_BACKEND_ENV: "detached"}
    assert _vendored.detached_pods_selected(env, platform=platform, marker=tmp_path / "x") is False


def _private_runtime(monkeypatch, *, platform: str, which: dict[str, str]) -> Any:
    """A private copy of ``backend.runtime``, whose pod gate runs at import."""
    monkeypatch.setattr(sys, "platform", platform)
    monkeypatch.setattr("shutil.which", lambda name, *a, **kw: which.get(name))
    name = f"backend._dev_fleet_runtime_detached_{uuid.uuid4().hex}"
    spec = importlib.util.spec_from_file_location(name, runtime.__file__)
    assert spec is not None and spec.loader is not None
    probe = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, name, probe)
    spec.loader.exec_module(probe)
    return probe


@pytest.mark.parametrize("backend_env", ["", "detached", "systemd"])
def test_a_systemd_host_admits_pods_whatever_the_backend_env_says(monkeypatch, backend_env) -> None:
    """``systemctl`` on PATH admits pods exactly as before; the new branch is never read."""
    monkeypatch.setenv(_vendored.POD_BACKEND_ENV, backend_env)
    probe = _private_runtime(monkeypatch, platform="linux", which={"systemctl": "/usr/bin/systemctl"})
    assert (probe._POD_AVAILABLE, probe._POD_ERROR) == (True, "")


def test_a_launchd_host_admits_pods_as_before(monkeypatch) -> None:
    monkeypatch.setenv(_vendored.POD_BACKEND_ENV, "detached")
    probe = _private_runtime(monkeypatch, platform="darwin", which={"launchctl": "/bin/launchctl"})
    assert (probe._POD_AVAILABLE, probe._POD_ERROR) == (True, "")
    gone = _private_runtime(monkeypatch, platform="darwin", which={})
    assert gone._POD_AVAILABLE is False
    assert "launchctl" in gone._POD_ERROR


# --- a detached host ---


def test_a_host_with_no_systemd_can_run_pods(monkeypatch) -> None:
    """No ``systemctl`` and the detached backend: pods are available, with no reason given."""
    monkeypatch.setenv(_vendored.POD_BACKEND_ENV, "detached")
    probe = _private_runtime(monkeypatch, platform="linux", which={})
    assert (probe._POD_AVAILABLE, probe._POD_ERROR) == (True, "")


@pytest.mark.parametrize(("level", "available"), [(104, False), (106, False), (107, True), (115, True)])
def test_a_host_with_no_systemd_runs_pods_only_on_a_gateway_with_detached_pods(
    monkeypatch, level, available
) -> None:
    """Stable 0.17.0 (level 104) has no detached pods: there such a host runs none, so
    Remove, Prune and the clean-up read no pod state and remove as before."""
    sdk = pytest.importorskip("kiro_crew.apps.backend_sdk")
    monkeypatch.setattr(sdk, "SDK_LEVEL", level, raising=False)
    monkeypatch.setenv(_vendored.POD_BACKEND_ENV, "detached")
    probe = _private_runtime(monkeypatch, platform="linux", which={})
    assert probe._POD_AVAILABLE is available
    assert (probe._POD_ERROR == "") is available
    if not available:
        assert "Update Kiro Crew" in probe._POD_ERROR


@pytest.mark.parametrize("level", [104, 115])
def test_a_systemd_host_admits_pods_at_every_level(monkeypatch, level) -> None:
    sdk = pytest.importorskip("kiro_crew.apps.backend_sdk")
    monkeypatch.setattr(sdk, "SDK_LEVEL", level, raising=False)
    probe = _private_runtime(monkeypatch, platform="linux", which={"systemctl": "/usr/bin/systemctl"})
    assert (probe._POD_AVAILABLE, probe._POD_ERROR) == (True, "")


def test_a_systemd_booted_host_with_no_systemctl_still_says_why(monkeypatch) -> None:
    monkeypatch.setenv(_vendored.POD_BACKEND_ENV, "systemd")
    probe = _private_runtime(monkeypatch, platform="linux", which={})
    assert probe._POD_AVAILABLE is False
    assert "systemctl" in probe._POD_ERROR and "detached" in probe._POD_ERROR


@pytest.mark.parametrize(
    ("choice", "booted", "selected"),
    [
        ("detached", True, True),
        (" Detached ", True, True),
        ("systemd", False, False),
        ("", False, True),
        ("", True, False),
        ("other", False, True),
        ("other", True, False),
    ],
)
def test_detached_is_chosen_as_the_pod_cli_chooses_it(tmp_path, choice, booted, selected) -> None:
    """Kiro Crew's ``pod.detached.selected()``: the env asks, else a host not booted with systemd."""
    marker = tmp_path / "run-systemd-system"
    if booted:
        marker.mkdir()
    env = {_vendored.POD_BACKEND_ENV: choice} if choice else {}
    assert _vendored.detached_pods_selected(env, platform="linux", marker=marker) is selected


def test_the_vendored_values_match_kiro_crew_when_it_has_the_detached_backend() -> None:
    detached = pytest.importorskip("kiro_crew.pod.detached")
    assert _vendored.POD_BACKEND_ENV == detached.BACKEND_ENV
    assert _vendored.SYSTEMD_BOOTED_MARKER == Path(detached.SYSTEMD_BOOTED_MARKER)
    assert _vendored.DETACHED_NOT_ENFORCED == tuple(detached.NOT_ENFORCED)


@pytest.mark.asyncio
async def test_a_detached_host_runs_every_read_and_stop_through_the_gateway(
    seam, sandboxed
) -> None:
    down = ["down", "wt-a", "--json", "--expect-checkout", "/w"]
    pods = seam(
        _Pods(
            required=True,
            answers={
                ("ls", "--json"): (0, "[]", ""),
                ("status", "wt-a", "--json"): (0, json.dumps({"status": "up"}), ""),
                tuple(down): (0, json.dumps({"outcome": "stopped", "pin": "pinned"}), ""),
            },
        )
    )
    assert (await pod_cli.listing()).pods == {}
    assert await pod_cli.run_json(["status", "wt-a", "--json"], timeout=30) == {"status": "up"}
    assert (await pod_cli.down("wt-a", "/w", timeout=60)).done is True
    assert [c[0] for c in pods.calls] == [["ls", "--json"], ["status", "wt-a", "--json"], down]
    assert all(c[2] is None for c in pods.calls)
    sandboxed.assert_not_awaited()


@pytest.mark.asyncio
async def test_a_detached_host_starts_a_pod_through_the_gateway(seam, sandboxed, startable) -> None:
    """``pod up`` with the argv tail only, ``--checkout`` and ``--no-token``, no expected checkout."""
    pods = seam(_Pods(required=True))
    tail = (
        "up", "feat", "--json", "--memory", "8G", "--cpu", "200%", "--env=FOO=bar",
        "--sign-in=none", "--checkout", _W, "--no-token",
    )
    pods.answers[tail] = (0, json.dumps({"checkout": _W, "port": 7811}), "")
    answer = await worktree_ops._pod_up("feat", "8G", "200%", env={"FOO": "bar"}, sign_in="none")
    assert answer == {"ok": True, "checkout": _W, "port": 7811}
    assert pods.calls == [(list(tail), 180, None)]
    sandboxed.assert_not_awaited()


@pytest.mark.asyncio
async def test_a_detached_restart_names_the_checkout_the_pod_must_be_pinned_to(
    seam, sandboxed, startable, monkeypatch
) -> None:
    monkeypatch.setattr(worktree_ops_pods_mod(), "IS_WINDOWS", False)
    pods = seam(_Pods(required=True))
    pods.answers[("restart", "feat", "--json", "--memory", "4G")] = (
        0, json.dumps({"checkout": _W}), "",
    )
    assert (await worktree_ops._pod_restart("feat", "4G"))["ok"] is True
    assert pods.calls == [(["restart", "feat", "--json", "--memory", "4G"], 180, _W)]


@pytest.mark.asyncio
async def test_the_argv_tail_is_cut_after_a_cli_of_several_words(
    seam, sandboxed, startable, monkeypatch
) -> None:
    monkeypatch.setattr(runtime, "_find_cli", lambda: ["/py", "-m", "kiro_crew"])
    pods = seam(_Pods(required=True))
    pods.answers[("up", "feat", "--json", "--checkout", _W, "--no-token")] = (
        0, json.dumps({"checkout": _W}), "",
    )
    assert (await worktree_ops._pod_up("feat"))["ok"] is True
    assert pods.calls[0][0][0] == "up"


@pytest.mark.asyncio
async def test_a_start_that_booted_elsewhere_is_stopped_with_the_admitted_down(
    seam, sandboxed, startable
) -> None:
    pods = seam(_Pods(required=True))
    pods.answers[("up", "feat", "--json", "--checkout", _W, "--no-token")] = (
        0, json.dumps({"checkout": "/elsewhere"}), "",
    )
    down = ("down", "feat", "--json", "--expect-checkout", _W)
    pods.answers[down] = (0, json.dumps({"outcome": "stopped", "pin": "pinned"}), "")
    answer = await worktree_ops._pod_up("feat")
    assert answer["ok"] is False and answer["error"].endswith("; it was stopped")
    assert pods.calls[-1][0] == list(down)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("exc", "code"),
    [
        (_Refused("not_admitted", "pod up: '--provision' is not admitted"), "not_admitted"),
        (_Refused("not_required"), "not_required"),
        (_Refused("checkout_mismatch"), "checkout_mismatch"),
        (_Failed("pod cli failed (OSError)"), "pod_failed"),
    ],
)
async def test_a_refusal_is_one_sentence_and_no_answer(seam, sandboxed, exc, code) -> None:
    seam(_Pods(required=True, answers={("ls", "--json"): exc}))
    rc, stdout, stderr = await pod_cli.gateway_cli(["ls", "--json"], 30, None)
    assert (rc, stdout) == (-1, "")
    assert stderr == pods_seam.failure(exc)["error"]
    assert stderr and "Traceback" not in stderr
    with pytest.raises(pod_cli.PodCliError) as caught:
        await pod_cli.listing()
    assert caught.value.refused is False
    sandboxed.assert_not_awaited()


@pytest.mark.asyncio
async def test_an_unforeseen_error_or_shape_is_no_answer(seam) -> None:
    seam(_Pods(required=True, answers={("ls", "--json"): RuntimeError("secret detail")}))
    assert await pod_cli.gateway_cli(["ls", "--json"], 30, None) == (
        -1, "", "the gateway could not run the pod command",
    )
    seam(_Pods(required=True, answers={("ls", "--json"): (0, b"[]", "")}))
    rc, _out, err = await pod_cli.gateway_cli(["ls", "--json"], 30, None)
    assert rc == -1 and "unexpected shape" in err


def test_the_new_refusal_codes_have_their_sentences() -> None:
    for code, status in (("not_admitted", 400), ("not_required", 500)):
        body = pods_seam.failure(_Refused(code))
        assert body["refused"] == code
        assert body["error"] and body["error"] != code
        assert pods_seam.status(code) == status


def test_a_raising_probe_keeps_the_sandboxed_path(seam) -> None:
    class _Raises(_Pods):
        def cli_required(self) -> bool:
            raise OSError("no")

    seam(_Raises(required=True))
    assert pod_cli.gateway_backend() is None


# --- what the host says: the backend fact ---


def test_a_detached_gateway_names_its_backend(seam) -> None:
    seam(_Pods(required=True))
    assert pod_cli.gateway_backend() == _DETACHED
    assert pod_cli.limits_not_enforced(None) == _NOT_ENFORCED


@pytest.mark.parametrize(
    ("fact", "kept"),
    [
        (_DETACHED, _DETACHED),
        ({}, {}),
        (None, None),
        ("detached", None),
        ({"backend": "detached"}, None),
        ({"backend": "systemd", "not_enforced": []}, None),
        ({**_DETACHED, "extra": 1}, _DETACHED),
    ],
)
def test_the_backend_keeps_only_a_well_formed_relayed_fact(seam, fact, kept) -> None:
    seam(None)
    pod_cli.note_relayed_backend(fact)
    assert pod_cli.host_backend() == kept


def test_a_pod_row_naming_its_backend_wins_over_the_host(seam) -> None:
    seam(_Pods(required=False))
    assert pod_cli.limits_not_enforced({"backend": "detached", "not_enforced": ["memory"]}) == [
        "memory"
    ]
    assert pod_cli.limits_not_enforced({"backend": "detached"}) == _NOT_ENFORCED


@pytest.mark.usefixtures("gates")
class TestTheRelayCarriesTheBackend:
    @pytest.mark.asyncio
    @pytest.mark.parametrize(("pods", "fact"), [(_Pods(True), _DETACHED), (_Pods(False), {})])
    async def test_the_relay_answer_names_the_backend(self, seam, pods, fact) -> None:
        seam(pods)
        client = await _client(_make_app("dev-fleet"))
        try:
            resp = await client.post(
                "/api/apps/dev-fleet/pod-relay", json={"args": ["ls", "--json"], "timeout": 30}
            )
            assert resp.status == 200
            assert (await resp.json())["pod_backend"] == fact
        finally:
            await client.close()

    @pytest.mark.asyncio
    async def test_with_no_seam_the_answer_is_unchanged(self, seam) -> None:
        seam(None)
        client = await _client(_make_app("dev-fleet"))
        try:
            resp = await client.post(
                "/api/apps/dev-fleet/pod-relay", json={"args": ["ls", "--json"], "timeout": 30}
            )
            assert set(await resp.json()) == {"rc", "stdout", "stderr"}
        finally:
            await client.close()


@pytest.mark.asyncio
async def test_the_broker_keeps_the_fact_the_relay_answered_with(seam) -> None:
    seam(None)

    async def _token(request: web.Request) -> web.Response:
        return web.json_response({"token": "app-token-test-placeholder", "expires_in": 3600})

    async def _relay(request: web.Request) -> web.Response:
        return web.json_response({"rc": 0, "stdout": "[]", "stderr": "", "pod_backend": _DETACHED})

    app = web.Application()
    app.router.add_post("/api/apps/dev-fleet/token", _token)
    app.router.add_post("/api/apps/dev-fleet/pod-relay", _relay)
    server = TestServer(app)
    await server.start_server()
    broker = pointer_broker.GatewayPointerBroker(
        origin=str(server.make_url("")).rstrip("/"), app_secret="s"
    )
    try:
        assert await broker.pod_relay(["ls", "--json"], 30) == (0, "[]", "")
    finally:
        await broker.aclose()
        await server.close()
    assert pod_cli.host_backend() == _DETACHED


@pytest.mark.asyncio
@pytest.mark.parametrize("fact", [None, {}, _DETACHED])
async def test_the_fleet_payload_names_the_hosts_pod_backend(seam, monkeypatch, fact) -> None:
    seam(None)
    monkeypatch.setattr(pod_cli, "_relayed_backend", fact)
    fleet = await _fleet_with(
        [{"path": "/repo", "branch": "main", "is_main": True}], _load_cfg=lambda: None
    )
    assert fleet["pod_backend"] == fact


# --- what the pod tools say ---


def _json(doc: dict[str, Any]) -> web.Response:
    return web.json_response(doc)


@pytest.mark.asyncio
@pytest.mark.parametrize("state", ["up", "down", "failed", "unknown", "activating"])
async def test_pod_status_shows_the_clis_state_and_no_unenforced_ceiling(
    seam, monkeypatch, state
) -> None:
    seam(_Pods(required=True))
    doc = {
        "ok": True, "name": "feat", "status": state, "port": 7811, "health": 200,
        "memory": "8G", "cpu": "200%", **_DETACHED,
    }
    monkeypatch.setattr(agent_pod_api, "pod_status_response", AsyncMock(return_value=_json(doc)))
    text = (await agent_tools.pod_status({"worktree": "feat"}))["text"]
    assert text.startswith(f"Pod `feat`: {state} port=7811")
    assert "memory=" not in text and "8G" not in text
    assert text.count(agent_tools.NOT_ENFORCED_TEXT) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize("process", ["died", "unknown", "something-new"])
async def test_a_crashed_detached_pod_reads_as_the_cli_names_it(seam, monkeypatch, process) -> None:
    """``status: down`` with ``process: died``: shown as is, never mapped to running."""
    seam(_Pods(required=True))
    doc = {"ok": True, "name": "feat", "status": "down", "port": 7811, "health": None,
           "process": process, **_DETACHED}
    monkeypatch.setattr(agent_pod_api, "pod_status_response", AsyncMock(return_value=_json(doc)))
    text = (await agent_tools.pod_status({"worktree": "feat"}))["text"]
    assert text.startswith("Pod `feat`: down port=7811")
    assert f" process={process}" in text
    assert "running" not in text


@pytest.mark.asyncio
async def test_pod_status_on_a_systemd_host_is_as_before(seam, monkeypatch) -> None:
    seam(_Pods(required=False))
    doc = {"ok": True, "name": "feat", "status": "up", "port": 7811, "health": 200,
           "memory": "8G", "cpu": "200%"}
    monkeypatch.setattr(agent_pod_api, "pod_status_response", AsyncMock(return_value=_json(doc)))
    text = (await agent_tools.pod_status({"worktree": "feat"}))["text"]
    assert text == "Pod `feat`: up port=7811 health=200 memory=8G cpu=200%"


@pytest.mark.asyncio
@pytest.mark.parametrize("required", [True, False])
async def test_pod_ls_says_it_once_and_hides_the_ceilings(seam, monkeypatch, required) -> None:
    seam(_Pods(required=required))
    rows = [
        {"name": n, "port": p, "health": 200, "memory": "8G", "cpu": "100%"}
        for n, p in (("a", 7811), ("b", 7812))
    ]
    resp = _json({"ok": True, "pods": rows, "remote": []})
    monkeypatch.setattr(agent_pod_api, "pod_list_response", AsyncMock(return_value=resp))
    text = (await agent_tools.pod_ls({}))["text"]
    if required:
        assert "memory=" not in text
        assert text.count(agent_tools.NOT_ENFORCED_TEXT) == 1
    else:
        assert text.count("memory=8G cpu=100%") == 2
        assert agent_tools.NOT_ENFORCED_TEXT not in text


@pytest.mark.asyncio
@pytest.mark.parametrize("required", [True, False])
async def test_pod_up_names_the_limits_only_where_they_hold(seam, monkeypatch, required) -> None:
    seam(_Pods(required=required))
    doc = {"ok": True, "port": 7811, "checkout": _W, "memory": "8G", "cpu": "100%"}
    monkeypatch.setattr(agent_pod_api, "pod_up_response", AsyncMock(return_value=_json(doc)))
    text = (await agent_tools.pod_up({"worktree": "feat", "memory": "8G"}))["text"]
    assert ("limits: memory=8G" in text) is (not required)
    assert (agent_tools.NOT_ENFORCED_TEXT in text) is required


def worktree_ops_pods_mod() -> Any:
    from backend import worktree_ops_pods

    return worktree_ops_pods


# --- the real seam's grammar, when the Kiro Crew under test has it ---


def _every_app_call() -> list[tuple[list[str], str | None]]:
    """Every pod CLI argv the app builds for this computer, with its expected checkout."""
    return [
        (["ls", "--json"], None),
        (["ls", "--json", "--orphans"], None),
        (["ls", "--json", "--usage"], None),
        (["ls", "--json", "--orphans", "--usage"], None),
        (["status", "feat", "--json"], None),
        (["logs", "feat", "--json", "-n", "200"], None),
        (["logs", "feat", "--json", "-n", str(pod_cli.MAX_LOG_LINES)], None),
        (["down", "feat", "--json", "--expect-checkout", _W], None),
        (["down", "feat", "--json", "--expect-checkout", _W, "--expect-missing"], None),
        (["up", "feat", "--json", "--checkout", _W, "--no-token"], None),
        (
            [
                "up", "feat", "--json", "--memory", "8G", "--cpu", "200%", "--env=FOO=bar",
                "--sign-in=api-key", "--checkout", _W, "--no-token",
            ],
            None,
        ),
        (["restart", "feat", "--json"], _W),
        (["restart", "feat", "--json", "--memory", "4G", "--cpu", "50%"], _W),
    ]


@pytest.mark.parametrize(("args", "expected"), _every_app_call())
def test_every_app_call_is_one_the_real_seam_admits(args, expected) -> None:
    pods_cli = pytest.importorskip("kiro_crew.apps.pods_cli")
    assert pods_cli.admission(args, expected) == ""


@pytest.mark.parametrize(
    "args",
    [["provision", "feat"], ["up", "feat", "--json", "--provision", "--checkout", _W, "--no-token"]],
)
def test_provisioning_is_not_admitted_and_stays_sandboxed(args) -> None:
    pods_cli = pytest.importorskip("kiro_crew.apps.pods_cli")
    assert pods_cli.admission(args, None) != ""
