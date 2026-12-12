"""Pod starts, stops and reads run in the gateway, not in the sandboxed backend.

A pod is a user service, and Kiro Crew's sandbox does not let a sandboxed process reach
the user service manager. So the fleet row's Up, Restart and Down are gateway routes for
the dashboard owner (``pod-up``, ``pod-restart``, ``pod-down``), and the backend's own
pod reads and pinned stops go through the gateway's ``pod-relay``
(``pod_cli.relayable``), which Dev Fleet's app token may call because nothing it runs
starts a pod or returns a credential. These tests pin which calls relay, the relay
route's gates, the page routes' gates, and the backend's client.
"""

from __future__ import annotations

import json
from typing import Any
from unittest.mock import AsyncMock

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from backend import agent_pod_api, gateway_routes, pod_cli, pointer_broker, repository, runtime

# --- which calls relay ---


@pytest.mark.parametrize(
    "args, timeout, ok",
    [
        (["ls", "--json"], 30, True),
        (["ls", "--json", "--orphans", "--usage"], 30, True),
        (["ls", "--json", "--usage"], 30, True),
        (["status", "wt-a", "--json"], 30, True),
        (["down", "wt-a", "--json", "--expect-checkout", "/repo/.worktrees/wt-a"], 60, True),
        (
            ["down", "wt-a", "--json", "--expect-checkout", "/x", "--expect-missing"],
            60,
            True,
        ),
        (["ls"], 30, False),
        (["ls", "--json", "--json"], 30, False),
        (["ls", "--json", "--checkout", "/x"], 30, False),
        (["status", "../x", "--json"], 30, False),
        (["status", "wt-a"], 30, False),
        (["down", "wt-a", "--json"], 60, False),
        (["down", "wt-a", "--json", "--expect-checkout", "rel/path"], 60, False),
        (["down", "wt-a", "--json", "--expect-checkout", "/x", "--force"], 60, False),
        (["up", "wt-a", "--json"], 60, False),
        (["restart", "wt-a", "--json"], 60, False),
        (["provision", "wt-a"], 60, False),
        (["logs", "wt-a", "--json", "-n", "50"], 30, False),
        (["token", "wt-a"], 30, False),
        (["api", "wt-a", "GET", "/api/health"], 30, False),
        (["exec", "wt-a", "--", "status"], 30, False),
        (["ls", "--json"], 0, False),
        (["ls", "--json"], 10_000, False),
        (["ls", "--json"], True, False),
        ("ls --json", 30, False),
        ([], 30, False),
        ([1], 30, False),
    ],
)
def test_only_the_reads_and_the_pinned_stop_relay(args: Any, timeout: Any, ok: bool) -> None:
    assert pod_cli.relayable(args, timeout) is ok


@pytest.fixture
def no_relay():
    pod_cli.install_relay(None)
    yield
    pod_cli.install_relay(None)


@pytest.mark.asyncio
async def test_the_backend_relays_a_read_and_runs_a_start_itself(monkeypatch, no_relay) -> None:
    relayed: list[list[str]] = []
    local: list[list[str]] = []

    async def _relay(args: list[str], timeout: int) -> tuple[int, str, str]:
        relayed.append(args)
        return 0, "[]", ""

    async def _here(args: list[str], *, timeout: int) -> tuple[int, str, str]:
        local.append(args)
        return 0, "ok", ""

    monkeypatch.setattr(pod_cli, "spawn_here", _here)
    pod_cli.install_relay(_relay)
    assert (await pod_cli.listing()).pods == {}
    await pod_cli.run(["up", "wt-a", "--json"], timeout=60)
    assert relayed == [["ls", "--json"]]
    assert local == [["up", "wt-a", "--json"]]


@pytest.mark.asyncio
async def test_with_no_relay_every_call_runs_here(monkeypatch, no_relay) -> None:
    local: list[list[str]] = []

    async def _here(args: list[str], *, timeout: int) -> tuple[int, str, str]:
        local.append(args)
        return 0, "[]", ""

    monkeypatch.setattr(pod_cli, "spawn_here", _here)
    await pod_cli.listing()
    assert local == [["ls", "--json"]]


@pytest.mark.asyncio
async def test_a_relay_that_gave_no_answer_is_not_read_as_no_pods(no_relay) -> None:
    async def _relay(args: list[str], timeout: int) -> tuple[int, str, str]:
        return -1, "", "the gateway's pod relay is unreachable: refused"

    pod_cli.install_relay(_relay)
    with pytest.raises(pod_cli.PodCliError) as caught:
        await pod_cli.listing()
    assert caught.value.refused is False


# --- the gateway routes ---


def _make_app(principal_app: str | None) -> web.Application:
    @web.middleware
    async def _stamp(request: web.Request, handler):
        if principal_app is not None:
            request["app"] = principal_app
            request["user"] = "owner"
        return await handler(request)

    app = web.Application(middlewares=[_stamp])
    app.router.add_post(f"{gateway_routes.API_PREFIX}/pod-relay", gateway_routes.handle_pod_relay)
    for verb in ("up", "restart", "down"):
        app.router.add_post(
            f"{gateway_routes.API_PREFIX}/pod-{verb}",
            getattr(gateway_routes, f"handle_page_pod_{verb}"),
        )
    return app


async def _client(app: web.Application) -> TestClient:
    client = TestClient(TestServer(app))
    await client.start_server()
    return client


@pytest.fixture
def gates(monkeypatch, audit_rows) -> dict[str, Any]:
    """App on, repository found, and a recorder in place of the owner gate's answer."""
    state: dict[str, Any] = {"owner": True, "spawned": []}
    monkeypatch.setattr(gateway_routes, "is_enabled", lambda: True)
    monkeypatch.setattr("backend.agent_pod_api.host_exec_granted", lambda: True)

    async def _ensure() -> None:
        return None

    monkeypatch.setattr(gateway_routes.repository, "ensure_main_repo_discovered", _ensure)

    async def _owner(request, operation):
        if state["owner"] and not request.get("app"):
            return None
        return web.json_response({"ok": False, "code": "forbidden"}, status=403)

    monkeypatch.setattr(gateway_routes, "require_owner", _owner)

    async def _here(args: list[str], *, timeout: int) -> tuple[int, str, str]:
        state["spawned"].append((args, timeout))
        return 0, '[{"name": "wt-a"}]', ""

    monkeypatch.setattr(pod_cli, "spawn_here", _here)
    return state


class TestThePodRelayRoute:
    @pytest.mark.asyncio
    async def test_the_app_token_runs_a_read_here(self, gates) -> None:
        client = await _client(_make_app("dev-fleet"))
        try:
            resp = await client.post(
                "/api/apps/dev-fleet/pod-relay", json={"args": ["ls", "--json"], "timeout": 30}
            )
            assert resp.status == 200
            assert await resp.json() == {"rc": 0, "stdout": '[{"name": "wt-a"}]', "stderr": ""}
        finally:
            await client.close()
        assert gates["spawned"] == [(["ls", "--json"], 30)]

    @pytest.mark.asyncio
    async def test_a_start_is_refused_with_nothing_run(self, gates) -> None:
        client = await _client(_make_app("dev-fleet"))
        try:
            resp = await client.post(
                "/api/apps/dev-fleet/pod-relay",
                json={"args": ["up", "wt-a", "--json"], "timeout": 60},
            )
            assert resp.status == 400
            assert (await resp.json())["code"] == "not_relayable"
        finally:
            await client.close()
        assert gates["spawned"] == []

    @pytest.mark.asyncio
    async def test_another_apps_token_is_refused(self, gates) -> None:
        client = await _client(_make_app("other-app"))
        try:
            resp = await client.post(
                "/api/apps/dev-fleet/pod-relay", json={"args": ["ls", "--json"], "timeout": 30}
            )
            assert resp.status == 403
        finally:
            await client.close()
        assert gates["spawned"] == []

    @pytest.mark.asyncio
    async def test_the_owner_may_call_it_and_a_stranger_may_not(self, gates) -> None:
        client = await _client(_make_app(""))
        try:
            ok = await client.post(
                "/api/apps/dev-fleet/pod-relay", json={"args": ["ls", "--json"], "timeout": 30}
            )
            assert ok.status == 200
            gates["owner"] = False
            refused = await client.post(
                "/api/apps/dev-fleet/pod-relay", json={"args": ["ls", "--json"], "timeout": 30}
            )
            assert refused.status == 403
        finally:
            await client.close()
        assert gates["spawned"] == [(["ls", "--json"], 30)]

    @pytest.mark.asyncio
    async def test_a_disabled_app_has_no_relay(self, gates, monkeypatch) -> None:
        monkeypatch.setattr(gateway_routes, "is_enabled", lambda: False)
        client = await _client(_make_app("dev-fleet"))
        try:
            resp = await client.post(
                "/api/apps/dev-fleet/pod-relay", json={"args": ["ls", "--json"], "timeout": 30}
            )
            assert resp.status == 404
        finally:
            await client.close()
        assert gates["spawned"] == []


#: The real ``spawn_here``, which the ``gates`` fixture replaces with a recorder.
_SPAWN_HERE = pod_cli.spawn_here

#: The two ways a host has no usable checkout, each with the sentence it carries.
_NO_CHECKOUT = {
    "none found": repository.RepoNotConfigured("no Kiro Crew checkout found to manage"),
    "not a checkout": repository.RepoUnreadable(
        "not a Kiro Crew checkout: /srv/elsewhere exists but does not carry the markers"
    ),
}


class TestARelayWithNoCheckout:
    """The relay answers a host with no usable checkout as pod-up does, and runs nothing."""

    @pytest.fixture
    def no_checkout(self, gates, monkeypatch, request) -> dict[str, Any]:
        exc = request.param
        ran = AsyncMock(return_value=(0, "", ""))

        def _no_repo() -> str:
            raise exc

        monkeypatch.setattr(pod_cli, "spawn_here", _SPAWN_HERE)
        monkeypatch.setattr(repository, "_repo", _no_repo)
        monkeypatch.setattr(runtime, "_warm_build_path", AsyncMock())
        monkeypatch.setattr(runtime, "_find_cli", lambda: ["kirocrew"])
        monkeypatch.setattr(runtime, "_run_cmd", ran)
        return {"exc": exc, "ran": ran}

    @pytest.mark.asyncio
    @pytest.mark.parametrize("no_checkout", list(_NO_CHECKOUT.values()), ids=list(_NO_CHECKOUT), indirect=True)
    @pytest.mark.parametrize("caller", ["dev-fleet", ""], ids=["app token", "owner"])
    async def test_it_answers_409_repo_unavailable(self, no_checkout, caller) -> None:
        client = await _client(_make_app(caller))
        try:
            resp = await client.post(
                "/api/apps/dev-fleet/pod-relay", json={"args": ["ls", "--json"], "timeout": 30}
            )
            assert resp.status == 409
            assert await resp.json() == {
                "ok": False,
                "code": "repo_unavailable",
                "error": str(no_checkout["exc"]),
            }
        finally:
            await client.close()
        no_checkout["ran"].assert_not_awaited()

    @pytest.mark.asyncio
    @pytest.mark.parametrize("no_checkout", list(_NO_CHECKOUT.values()), ids=list(_NO_CHECKOUT), indirect=True)
    async def test_its_answer_is_the_one_pod_up_gives(self, no_checkout, monkeypatch) -> None:
        exc = no_checkout["exc"]

        class _Ops:
            async def _pod_up(self, name: str, **_limits: Any) -> dict[str, Any]:
                raise exc

        monkeypatch.setattr(agent_pod_api, "_ops", lambda: _Ops())
        pod_up = await agent_pod_api.pod_up_response({"worktree": "wt-a"})
        client = await _client(_make_app("dev-fleet"))
        try:
            resp = await client.post(
                "/api/apps/dev-fleet/pod-relay", json={"args": ["ls", "--json"], "timeout": 30}
            )
            assert (resp.status, await resp.json()) == (pod_up.status, json.loads(pod_up.text))
        finally:
            await client.close()


class TestThePagePodRoutes:
    @pytest.fixture
    def verbs(self, monkeypatch) -> list[tuple[str, dict[str, Any]]]:
        calls: list[tuple[str, dict[str, Any]]] = []
        for verb in ("up", "restart", "down"):

            async def _respond(body, verb=verb):
                calls.append((verb, body))
                return web.json_response({"ok": True})

            monkeypatch.setattr(agent_pod_api, f"pod_{verb}_response", _respond)
        return calls

    @pytest.mark.asyncio
    @pytest.mark.parametrize("verb", ["up", "restart", "down"])
    async def test_the_owner_runs_the_agent_verb(self, gates, verbs, verb) -> None:
        client = await _client(_make_app(""))
        try:
            resp = await client.post(f"/api/apps/dev-fleet/pod-{verb}", json={"name": "wt-a"})
            assert resp.status == 200 and (await resp.json())["ok"] is True
        finally:
            await client.close()
        assert verbs == [(verb, {"worktree": "wt-a"})]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("verb", ["up", "restart", "down"])
    async def test_an_app_token_is_refused(self, gates, verbs, verb) -> None:
        client = await _client(_make_app("dev-fleet"))
        try:
            resp = await client.post(f"/api/apps/dev-fleet/pod-{verb}", json={"name": "wt-a"})
            assert resp.status == 403
        finally:
            await client.close()
        assert verbs == []

    @pytest.mark.asyncio
    async def test_no_owner_enable_grant_means_no_start(self, gates, verbs, monkeypatch) -> None:
        monkeypatch.setattr("backend.agent_pod_api.host_exec_granted", lambda: False)
        client = await _client(_make_app(""))
        try:
            resp = await client.post("/api/apps/dev-fleet/pod-up", json={"name": "wt-a"})
            assert resp.status != 200
        finally:
            await client.close()
        assert verbs == []


# --- the backend's client ---


@pytest.mark.asyncio
async def test_the_broker_relays_with_its_app_token() -> None:
    seen: dict[str, Any] = {}

    async def _token(request: web.Request) -> web.Response:
        return web.json_response({"token": "app-tok", "expires_in": 3600})

    async def _relay(request: web.Request) -> web.Response:
        seen["token"] = request.query.get("token")
        seen["body"] = await request.json()
        return web.json_response({"rc": 0, "stdout": "[]", "stderr": ""})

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
    assert seen == {"token": "app-tok", "body": {"args": ["ls", "--json"], "timeout": 30}}


@pytest.mark.asyncio
async def test_a_bad_relay_answer_is_no_answer() -> None:
    async def _token(request: web.Request) -> web.Response:
        return web.json_response({"token": "app-tok", "expires_in": 3600})

    async def _relay(request: web.Request) -> web.Response:
        return web.json_response({"rc": "0"})

    app = web.Application()
    app.router.add_post("/api/apps/dev-fleet/token", _token)
    app.router.add_post("/api/apps/dev-fleet/pod-relay", _relay)
    server = TestServer(app)
    await server.start_server()
    broker = pointer_broker.GatewayPointerBroker(
        origin=str(server.make_url("")).rstrip("/"), app_secret="s"
    )
    try:
        rc, stdout, _stderr = await broker.pod_relay(["ls", "--json"], 30)
    finally:
        await broker.aclose()
        await server.close()
    assert rc == -1 and stdout == ""


# --- the user manager stays reachable for pod unit calls only ---


@pytest.mark.parametrize(
    "args, keeps",
    [
        (["up", "wt-a", "--json"], True),
        (["restart", "wt-a", "--json"], True),
        (["down", "wt-a", "--json"], True),
        (["status", "wt-a", "--json"], True),
        (["ls", "--json"], True),
        (["up", "wt-a", "--json", "--provision"], False),
        (["provision", "wt-a"], False),
        (["logs", "wt-a"], False),
        ([], False),
    ],
)
def test_only_pod_unit_calls_keep_the_user_manager(args: list[str], keeps: bool) -> None:
    assert pod_cli.keeps_session_services(args) is keeps


def _spawn_with_the_keyword(seen: list[dict[str, Any]]):
    """A stand-in with the exact signature of a core whose spawn takes the keyword."""

    async def sandboxed_argv_async(cmd, mode="standard", *, env=None, keep_session_services=False):
        seen.append({"mode": mode, "env": env, "keep_session_services": keep_session_services})
        raise RuntimeError("stop before the spawn")

    return sandboxed_argv_async


def _spawn_without_the_keyword(seen: list[dict[str, Any]]):
    """A stand-in with the exact signature of a core whose spawn has no such keyword.

    It accepts no other keyword, so a call that passes one raises ``TypeError`` here as
    it would on that core.
    """

    async def sandboxed_argv_async(cmd, mode="standard", *, env=None):
        seen.append({"mode": mode, "env": env})
        raise RuntimeError("stop before the spawn")

    return sandboxed_argv_async


@pytest.mark.asyncio
@pytest.mark.parametrize("keep", [True, False])
async def test_a_core_whose_spawn_takes_the_keyword_is_asked_only_on_a_pod_unit_call(
    monkeypatch, keep: bool
) -> None:
    from backend import runtime

    seen: list[dict[str, Any]] = []
    monkeypatch.setattr(runtime, "sandboxed_argv_async", _spawn_with_the_keyword(seen))
    rc, _out, err = await runtime._run_cmd(["/bin/true"], keep_session_services=keep)
    assert rc == -1 and "sandbox unavailable" in err
    assert seen[0]["keep_session_services"] is keep


@pytest.mark.asyncio
@pytest.mark.parametrize("keep", [True, False])
async def test_a_core_whose_spawn_lacks_the_keyword_is_never_passed_it(
    monkeypatch, keep: bool
) -> None:
    """Whatever App Kit level it reports: a level is no proof the keyword shipped."""
    from backend import runtime

    seen: list[dict[str, Any]] = []
    monkeypatch.setattr(runtime, "sandboxed_argv_async", _spawn_without_the_keyword(seen))
    rc, _out, err = await runtime._run_cmd(["/bin/true"], keep_session_services=keep)
    assert rc == -1 and "sandbox unavailable" in err
    assert seen == [{"mode": seen[0]["mode"], "env": seen[0]["env"]}]


def test_an_unreadable_signature_leaves_the_keyword_out(monkeypatch) -> None:
    from backend import runtime

    def _unreadable(obj):
        raise ValueError("no signature")

    monkeypatch.setattr(runtime.inspect, "signature", _unreadable)
    assert runtime._spawn_takes_keep_session_services() is False
