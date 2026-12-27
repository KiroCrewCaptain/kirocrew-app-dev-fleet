"""Dev Fleet's in-gateway routes, and its backend's client of Kiro Crew's live-target routes.

Why the pointer stays out of the backend, in one paragraph: ``live_target.json``
decides which checkout the gateway ``execve``s into next, so it is bind-masked from
every sandboxed process. Dev Fleet's backend is one, and its ``npm ci`` / build
children share its namespace (a nested sandbox is denied by design) — a carve-out for
the backend was a carve-out for any worktree's lifecycle script. So the pointer stays
masked, the cutover is Kiro Crew's owner-only ``POST /api/gateway/live-target/cutover``,
and the backend reads pointer state through Kiro Crew's ``GET /api/gateway/live-target``
and holds removal leases through its lease route, with its App Kit token.

These tests pin the app's side of that boundary: the in-gateway namespace serves only
the pod token, the release worktree, the pod buttons and the backend's pod relay, the backend never serves a pointer route, its
client speaks Kiro Crew's routes, the gateway's lease registry is the one those routes
hold, and a broker outage is a loud refusal on the destructive paths rather than a
silent "nothing is live".
"""

from __future__ import annotations

import ast
import asyncio
import inspect
import json
import sys
import time
from pathlib import Path
from typing import Any

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from dev_fleet_sdk_starts import issued_plan

from backend import gateway_routes, live, pointer_broker, server
from kiro_crew.testing.wait import async_wait_until, await_until


class TestRegistration:
    def test_the_hook_routes_carry_every_gateway_route(self) -> None:
        """``backend.hooks.routes`` is what mounts these routes in the gateway; the hook
        composes the agent pod routes with these gateway routes, so what is pinned is
        that the hook hands the registry every gateway route, made relative."""
        from backend import gateway_hooks

        manifest = json.loads((Path(__file__).resolve().parents[1] / "app.json").read_text("utf-8"))
        assert manifest["backend"]["hooks"]["routes"] == "backend.gateway_hooks:register_routes"
        mounted = {(r.method, "/api/apps/dev-fleet" + r.path) for r in gateway_hooks.register_routes(None)}
        direct = web.Application()
        gateway_routes.register_routes(direct)
        expected = {
            (r.method, r.resource.canonical) for r in direct.router.routes() if r.method != "HEAD"
        }
        assert expected <= mounted, sorted(expected - mounted)

    def test_register_routes_mounts_exactly_these(self) -> None:
        """No cutover, restart, pointer read or lease of its own: those are Kiro Crew's.
        The pod buttons and the backend's pod relay run here because a pod is a user
        service the sandboxed backend cannot reach."""
        app = web.Application()
        gateway_routes.register_routes(app)
        mounted = sorted(
            (r.method, r.resource.canonical) for r in app.router.routes() if r.method != "HEAD"
        )
        assert mounted == [
            ("POST", "/api/apps/dev-fleet/create-release-worktree"),
            ("POST", "/api/apps/dev-fleet/pod-down"),
            ("POST", "/api/apps/dev-fleet/pod-relay"),
            ("POST", "/api/apps/dev-fleet/pod-restart"),
            ("POST", "/api/apps/dev-fleet/pod-token"),
            ("POST", "/api/apps/dev-fleet/pod-up"),
        ]

    @pytest.mark.asyncio
    async def test_the_startup_hook_makes_sure_the_record_exists(self, monkeypatch) -> None:
        """``backend.hooks.on_startup`` runs the pod trust baseline, so a first write that
        did not land is tried again before a pod start can read the record."""
        from backend import gateway_hooks, pod_trust

        manifest = json.loads((Path(__file__).resolve().parents[1] / "app.json").read_text("utf-8"))
        assert manifest["backend"]["hooks"]["on_startup"] == "backend.gateway_hooks:on_startup"
        calls: list[bool] = []

        async def _baseline() -> None:
            calls.append(True)

        monkeypatch.setattr(pod_trust, "ensure_baseline", _baseline)
        assert await gateway_hooks.on_startup(None) is None
        assert calls == [True]

    def test_the_app_keeps_no_lease_registry_of_its_own(self) -> None:
        """An agent's pod start runs in the gateway and must see the leases the backend
        takes on Kiro Crew's lease route, so the registry is that route's own and the
        app holds none: the start reserves through the App Kit context instead."""
        from kiro_crew.gateway_cutover import leases as gateway_leases

        from backend import live_leases

        assert live_leases is not gateway_leases
        for name in ("_REMOVAL_LEASES", "_POD_STARTS", "acquire_removal_lease"):
            assert not hasattr(live, name), name
            assert not hasattr(live_leases, name), name
        assert "kiro_crew" not in Path(live_leases.__file__).read_text(encoding="utf-8")

    def test_the_backend_no_longer_serves_the_pointer_routes(self) -> None:
        """The sandboxed backend must not carry a route that touches the pointer."""
        paths = {r.resource.canonical for r in server.create_app().router.routes()}
        assert "/api/make-live" not in paths
        assert "/api/restart-gateway" not in paths
        assert not hasattr(server.http_api, "api_dev_fleet_make_live")
        assert not hasattr(server.http_api, "api_dev_fleet_restart_gateway")


# --- a gateway stand-in: the token middleware's contract, not its implementation ---


#: The one Security Event Log row mounting the routes leaves on a fresh data home: the
#: empty pod-trust baseline, written through the app's sealed record.
_BASELINE_WRITE = ("app:dev-fleet", "dev-fleet.sealed_record.write", "allowed")


def _make_app(*, principal_app: str | None, user: str = "owner", owner_id: str = "owner"):
    """An aiohttp app with the routes mounted and ``request['app']`` / ``request['user']``
    pre-stamped the way ``token_auth_middleware`` does: ``""`` for a dashboard user,
    the app name for an app token, ABSENT when unauthenticated. Mounting them writes the
    pod-trust baseline (:data:`_BASELINE_WRITE`)."""

    @web.middleware
    async def _stamp(request: web.Request, handler):
        if principal_app is not None:
            request["app"] = principal_app
            request["user"] = user
        return await handler(request)

    app = web.Application(middlewares=[_stamp])

    class _State:
        pass

    state = _State()
    state.owner_id = owner_id  # type: ignore[attr-defined]
    app["state"] = state
    gateway_routes.register_routes(app)
    return app


@pytest.fixture
def enabled(monkeypatch):
    """The app is on, read through the context's own ``lifecycle`` for its own name."""
    monkeypatch.setattr(
        "kiro_crew.apps.manager.is_app_enabled", lambda name: name == "dev-fleet"
    )


@pytest.fixture
def recorded(monkeypatch, audit_rows):
    """Record the repository discovery and keep the audit rows off the real log."""
    calls: dict[str, Any] = {}

    async def _ensure():
        calls["discovered"] = True

    monkeypatch.setattr(gateway_routes.repository, "ensure_main_repo_discovered", _ensure)
    return calls


async def _client(app) -> TestClient:
    client = TestClient(TestServer(app))
    await client.start_server()
    return client


class TestADisabledApp:
    @pytest.mark.asyncio
    async def test_disabled_app_has_no_routes(self, recorded, audit_rows, monkeypatch) -> None:
        """A disabled app answers 404 on every gateway route — and each such answer is a
        refused access, so it leaves the same SEL record every other denial here does
        (an authenticated caller probing a disabled app is exactly what an audit reads)."""
        monkeypatch.setattr("kiro_crew.apps.manager.is_app_enabled", lambda name: False)
        rows = audit_rows
        client = await _client(_make_app(principal_app=""))
        try:
            r = await client.post("/api/apps/dev-fleet/pod-token", json={"name": "feat"})
            assert r.status == 404 and (await r.json())["code"] == "app_not_enabled"
            r = await client.post("/api/apps/dev-fleet/create-release-worktree")
            assert r.status == 404
        finally:
            await client.close()
        assert [(r["operation"], r["outcome"], r["resources"]) for r in rows] == [
            (*_BASELINE_WRITE[1:], "dev-fleet.record.json bytes=2"),
            (
                "dev-fleet.dev_fleet_gateway_route_disabled",
                "denied",
                "/api/apps/dev-fleet/pod-token",
            ),
            (
                "dev-fleet.dev_fleet_gateway_route_disabled",
                "denied",
                "/api/apps/dev-fleet/create-release-worktree",
            ),
        ]
        assert {(r["caller"], r["source"]) for r in rows} == {("app:dev-fleet", "app")}
        assert "discovered" not in recorded


class TestThePodTokenRoute:
    """``POST pod-token`` mints through the gateway's ``ctx.pods``, for the machine
    owner only.

    The backend's app token is readable by its build children, so the app's owner gate
    refuses every app token; the seam gates the request again and mints for the host
    owner alone, so a Shared Crew member who is not the host owner is refused as well.
    """

    @pytest.fixture
    def minted(self, monkeypatch, enabled, recorded):
        from backend import worktree_ops

        calls: list[str] = []

        async def _pod_token(name, request):
            calls.append(name)
            return {"ok": True, "token": "SECRET", "url": "http://127.0.0.1:9/?token=SECRET"}

        monkeypatch.setattr(worktree_ops, "_pod_token", _pod_token)
        return calls

    @pytest.mark.asyncio
    async def test_owner_human_gets_the_token(self, minted, recorded) -> None:
        client = await _client(_make_app(principal_app=""))
        try:
            resp = await client.post("/api/apps/dev-fleet/pod-token", json={"name": "feat"})
            assert resp.status == 200
            body = await resp.json()
            assert body["ok"] is True and body["url"].endswith("?token=SECRET")
            assert minted == ["feat"]
            assert recorded["discovered"] is True, "the gateway must discover the repo first"
        finally:
            await client.close()

    @pytest.mark.asyncio
    @pytest.mark.parametrize("principal", ["dev-fleet", "md-notebook"])
    async def test_any_app_token_is_refused(self, minted, principal) -> None:
        client = await _client(_make_app(principal_app=principal))
        try:
            resp = await client.post("/api/apps/dev-fleet/pod-token", json={"name": "feat"})
            assert resp.status == 403
            assert minted == []
        finally:
            await client.close()

    @pytest.mark.asyncio
    async def test_a_non_owner_human_is_refused(self, minted) -> None:
        client = await _client(_make_app(principal_app="", user="guest", owner_id="owner"))
        try:
            resp = await client.post("/api/apps/dev-fleet/pod-token", json={"name": "feat"})
            assert resp.status in (401, 403)
            assert minted == []
        finally:
            await client.close()

    @pytest.mark.asyncio
    @pytest.mark.parametrize("bad", ["", "a\x00b", 7, "x" * 201])
    async def test_a_malformed_name_is_refused_before_the_mint(self, minted, bad) -> None:
        client = await _client(_make_app(principal_app=""))
        try:
            resp = await client.post("/api/apps/dev-fleet/pod-token", json={"name": bad})
            assert resp.status == 400
            assert (await resp.json())["code"] == "invalid_name"
            assert minted == []
        finally:
            await client.close()

    @pytest.mark.asyncio
    async def test_the_audit_row_never_carries_the_token(self, minted, audit_rows) -> None:
        rows = audit_rows
        client = await _client(_make_app(principal_app=""))
        try:
            resp = await client.post("/api/apps/dev-fleet/pod-token", json={"name": "feat"})
            assert resp.status == 200
        finally:
            await client.close()
        assert [(r["caller"], r["operation"], r["outcome"]) for r in rows] == [
            _BASELINE_WRITE,
            ("app:dev-fleet", "dev-fleet.dev_fleet_pod_token", "success"),
        ]
        assert "SECRET" not in json.dumps(rows)

    @pytest.mark.asyncio
    async def test_an_unconfigured_checkout_is_a_409(self, enabled, recorded, monkeypatch) -> None:
        from backend import worktree_ops

        async def _raise(name, request):
            raise gateway_routes.repository.RepoNotConfigured("no checkout configured")

        monkeypatch.setattr(worktree_ops, "_pod_token", _raise)
        client = await _client(_make_app(principal_app=""))
        try:
            resp = await client.post("/api/apps/dev-fleet/pod-token", json={"name": "feat"})
            assert resp.status == 409
            assert (await resp.json())["code"] == "repo_not_configured"
        finally:
            await client.close()

    @pytest.mark.asyncio
    async def test_pod_token_refuses_a_shared_crew_member(
        self, enabled, recorded, monkeypatch, tmp_path
    ) -> None:
        """A member the app's owner gate lets in is still no host owner: the real seam
        refuses with no pod config read and nothing minted."""
        from unittest.mock import AsyncMock

        from backend import repository, worktree_ops
        from kiro_crew.apps import pods_sdk
        from kiro_crew.pod import runtime as rt
        from kiro_crew.pod.config import PodConfig
        from kiro_crew.shared_crew import teammate_access

        reached: list[str] = []

        def _never(*_a: Any, **_k: Any) -> Any:
            reached.append("mint")
            raise AssertionError("the seam reached the mint")

        monkeypatch.setattr(teammate_access, "teammate_passes_owner_gate", lambda _r: True)
        monkeypatch.setattr(pods_sdk, "grant_refusal", lambda _app: "")
        monkeypatch.setattr(worktree_ops, "_pod_checkout_guard", AsyncMock(return_value=None))
        monkeypatch.setattr(
            repository, "_find_worktree", AsyncMock(return_value=({"path": str(tmp_path)}, None))
        )
        monkeypatch.setattr(PodConfig, "load", _never)
        monkeypatch.setattr(rt, "mint_token", _never)
        client = await _client(_make_app(principal_app="", user="member", owner_id="owner"))
        try:
            resp = await client.post("/api/apps/dev-fleet/pod-token", json={"name": "feat"})
            assert resp.status == 403
            body = await resp.json()
            assert body["ok"] is False and body["code"] == "not_owner"
            assert "token" not in body
        finally:
            await client.close()
        assert reached == []

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("code", "status"),
        [
            ("not_declared", 403),
            ("not_approved", 403),
            ("not_enabled", 403),
            ("invalid_argument", 400),
            ("checkout_mismatch", 409),
            ("no_request", 403),
            ("app_token", 403),
            ("not_owner", 403),
            ("ownership_unproven", 409),
            ("pod_failed", 409),
        ],
    )
    async def test_each_mint_refusal_answers_its_code_and_status(
        self, enabled, recorded, monkeypatch, tmp_path, code, status
    ) -> None:
        """The seam's code reaches the page as it is, with the status ``pods_seam`` gives."""
        from unittest.mock import AsyncMock

        from backend import pods_seam, repository, worktree_ops
        from kiro_crew.apps.pods_sdk import AppPodFailed, AppPodRefused

        error = AppPodFailed("no answer") if code == "pod_failed" else AppPodRefused(code)

        class _Seam:
            Refused, Failed = AppPodRefused, AppPodFailed

            async def mint_token(self, name, *, expected_checkout, request):
                raise error

        monkeypatch.setattr(pods_seam, "seam", lambda: _Seam())
        monkeypatch.setattr(worktree_ops, "_pod_checkout_guard", AsyncMock(return_value=None))
        monkeypatch.setattr(
            repository, "_find_worktree", AsyncMock(return_value=({"path": str(tmp_path)}, None))
        )
        client = await _client(_make_app(principal_app=""))
        try:
            resp = await client.post("/api/apps/dev-fleet/pod-token", json={"name": "feat"})
            assert resp.status == status
            assert await resp.json() == {
                "ok": False,
                "code": code,
                "error": pods_seam.failure(error)["error"],
            }
        finally:
            await client.close()


#: A ``service`` object as Kiro Crew's ``GET /api/gateway/live-target`` answers it.
_SERVICE = {
    "manager": "systemd",
    "active": True,
    "start_id": "123456789",
    "reason": None,
    "manual_restart_command": "kirocrew restart",
}
_PARSED_SERVICE = live.GatewayService(
    manager="systemd",
    active=True,
    start_id="123456789",
    reason=None,
    manual_restart_command="kirocrew restart",
)


class TestTheBackendClient:
    """``GatewayPointerBroker`` against a fake gateway: token exchange, caching,
    re-exchange on a refused token, and loud failure."""

    @staticmethod
    def _fake_gateway(*, tokens: list[str], refuse_first_get: bool = False):
        seen: dict[str, Any] = {"exchanges": 0, "gets": []}

        async def token(request: web.Request):
            seen["exchanges"] += 1
            if request.headers.get("X-App-Secret") != "s3cret":
                return web.json_response({"error": "invalid secret"}, status=403)
            return web.json_response({"token": tokens[min(seen["exchanges"] - 1, len(tokens) - 1)]})

        async def state(request: web.Request):
            seen["gets"].append(dict(request.query))
            if refuse_first_get and len(seen["gets"]) == 1:
                return web.json_response({"error": "expired"}, status=401)
            if request.query.get("token") not in tokens:
                return web.json_response({"error": "bad"}, status=403)
            return web.json_response(
                {
                    "ok": True,
                    "live": "/wt/live",
                    "staged": None,
                    "staged_cancel_available": False,
                    "service": _SERVICE,
                }
            )

        app = web.Application()
        app.router.add_post("/api/apps/dev-fleet/token", token)
        app.router.add_get(pointer_broker.POINTER_ROUTE, state)
        return app, seen

    @pytest.mark.asyncio
    async def test_exchanges_once_and_caches(self) -> None:
        app, seen = self._fake_gateway(tokens=["t1"])
        client = await _client(app)
        try:
            broker = pointer_broker.GatewayPointerBroker(
                origin=f"http://127.0.0.1:{client.server.port}", app_secret="s3cret"
            )
            first = await broker(False)
            second = await broker(False)
            expected = live.PointerState("/wt/live", None, False, service=_PARSED_SERVICE)
            assert first == second == expected
            assert seen["exchanges"] == 1
            assert len(seen["gets"]) == 1, "the second read must come from the cache"
            fresh = await broker(True)
            assert fresh.live == "/wt/live"
            assert seen["gets"][-1].get("fresh") == "1"
            await broker.aclose()
        finally:
            await client.close()

    @pytest.mark.asyncio
    async def test_reexchanges_once_when_the_token_is_refused(self) -> None:
        app, seen = self._fake_gateway(tokens=["t1", "t2"], refuse_first_get=True)
        client = await _client(app)
        try:
            broker = pointer_broker.GatewayPointerBroker(
                origin=f"http://127.0.0.1:{client.server.port}", app_secret="s3cret"
            )
            state = await broker(False)
            assert state.live == "/wt/live"
            assert seen["exchanges"] == 2
            await broker.aclose()
        finally:
            await client.close()

    @pytest.mark.asyncio
    async def test_wrong_secret_is_an_outage_not_none(self) -> None:
        app, _seen = self._fake_gateway(tokens=["t1"])
        client = await _client(app)
        try:
            broker = pointer_broker.GatewayPointerBroker(
                origin=f"http://127.0.0.1:{client.server.port}", app_secret="wrong"
            )
            with pytest.raises(live.PointerUnavailable):
                await broker(False)
            await broker.aclose()
        finally:
            await client.close()

    @pytest.mark.asyncio
    async def test_unreachable_gateway_is_an_outage(self) -> None:
        broker = pointer_broker.GatewayPointerBroker(
            origin="http://127.0.0.1:1", app_secret="s3cret"
        )
        with pytest.raises(live.PointerUnavailable):
            await broker(True)
        await broker.aclose()

    def test_no_origin_is_refused(self) -> None:
        with pytest.raises(ValueError):
            pointer_broker.GatewayPointerBroker(origin="", app_secret="s")

    @pytest.mark.asyncio
    async def test_unconfigured_provider_reports_the_reason(self) -> None:
        provider = pointer_broker.unconfigured_provider("no port")
        with pytest.raises(live.PointerUnavailable, match="no port"):
            await provider(False)

    @pytest.mark.asyncio
    async def test_live_verified_crosses_the_broker(self) -> None:
        """A pointer-only live row must reach the backend as unverified, or the
        fleet view would badge it "live" as if the gateway ran from it."""
        state = pointer_broker._parse_state(
            {"live": "/wt/live", "staged": None, "live_verified": False}
        )
        assert state.live == "/wt/live"
        assert state.live_verified is False

    @pytest.mark.asyncio
    async def test_live_verified_defaults_to_true_when_absent(self) -> None:
        assert pointer_broker._parse_state({"live": "/wt/live"}).live_verified is True

    @pytest.mark.asyncio
    async def test_pinned_crosses_the_broker_and_defaults_false(self) -> None:
        """The page gates "Restore installed build" on this bit; a gateway before level
        117 omits it, which reads as not pinned."""
        assert pointer_broker._parse_state({"pinned": True}).pinned is True
        assert pointer_broker._parse_state({}).pinned is False

    @pytest.mark.asyncio
    async def test_restore_restart_pending_crosses_the_broker_and_defaults_false(self) -> None:
        state = pointer_broker._parse_state({"restore_restart_pending": True})
        assert state.restore_restart_pending is True
        assert pointer_broker._parse_state({}).restore_restart_pending is False

    @pytest.mark.parametrize(
        ("key", "value"),
        [("pinned", "yes"), ("pinned", 1), ("restore_restart_pending", 1), ("restore_restart_pending", None)],
    )
    def test_a_non_bool_restore_flag_reads_false_and_keeps_the_rows(
        self, key: str, value: object, caplog: pytest.LogCaptureFixture
    ) -> None:
        """The two restore flags only decide whether the page offers the restore, so a
        value of another type reads as false, never as an outage that would drop the live
        and staged rows the removal guards depend on."""
        with caplog.at_level("WARNING"):
            state = pointer_broker._parse_state({"live": "/wt/live", "staged": "/wt/next", key: value})
        assert getattr(state, key) is False
        assert (state.live, state.staged) == ("/wt/live", "/wt/next")
        assert key in caplog.text

    @pytest.mark.asyncio
    async def test_a_non_bool_live_verified_is_an_outage(self) -> None:
        with pytest.raises(live.PointerUnavailable, match="live_verified"):
            pointer_broker._parse_state({"live": "/wt/live", "live_verified": "no"})

    def test_parse_state_reads_the_service_object(self) -> None:
        state = pointer_broker._parse_state({"live": "/wt/live", "service": dict(_SERVICE)})
        assert state.service == _PARSED_SERVICE

        manual = {
            **_SERVICE,
            "manager": None,
            "active": False,
            "start_id": None,
            "reason": "the gateway does not run as a systemd --user service",
        }
        state = pointer_broker._parse_state({"live": None, "service": manual})
        assert state.service == live.GatewayService(
            manager=None,
            active=False,
            start_id=None,
            reason="the gateway does not run as a systemd --user service",
            manual_restart_command="kirocrew restart",
        )

    def test_parse_state_without_a_service_object(self) -> None:
        assert pointer_broker._parse_state({"live": "/wt/live"}).service is None

    def test_a_service_with_no_manual_command_is_read(self) -> None:
        """Kiro Crew sends no command when the generic one would restart another gateway."""
        state = pointer_broker._parse_state({"live": None, "service": {**_SERVICE, "manual_restart_command": None}})
        assert state.service is not None and state.service.manual_restart_command is None

    @pytest.mark.parametrize(
        "service",
        [
            None,
            "active",
            ["systemd"],
            {**_SERVICE, "manager": 1},
            {**_SERVICE, "active": "yes"},
            {**_SERVICE, "active": None},
            {**_SERVICE, "start_id": 123456789},
            {**_SERVICE, "reason": ["manual"]},
            {**_SERVICE, "manual_restart_command": 1},
            {k: v for k, v in _SERVICE.items() if k != "active"},
        ],
    )
    def test_parse_state_with_a_malformed_service_object(self, service: object) -> None:
        """A service object of another shape is an unknown service, never an outage: the
        live and staged rows the removal guards read keep working."""
        state = pointer_broker._parse_state(
            {"live": "/wt/live", "staged": "/wt/next", "service": service}
        )
        assert state.service is None
        assert (state.live, state.staged) == ("/wt/live", "/wt/next")


class TestThePinnedGatewaysServiceObject:
    """The ``service`` object of the pinned Kiro Crew crosses the broker as it answers it.

    Calls the pinned gateway's own ``gateway_service_facts.facts()``, the function its
    pointer route answers ``service`` with, with its probes stubbed, and reads the dict
    through ``_parse_state``. The stubs name private names of the pinned commit on
    purpose: a pin move that renames them fails here first.
    """

    @staticmethod
    def _stub_probes(monkeypatch, *, backend: object, status: str, start_id: str | None) -> None:
        from kiro_crew import gateway_service_facts
        from kiro_crew.gateway_cutover import service

        async def _status() -> str:
            return status

        async def _start_id() -> str | None:
            return start_id

        monkeypatch.setattr(gateway_service_facts, "_VERDICT", None)
        monkeypatch.setattr(gateway_service_facts, "_VERDICT_INFLIGHT", None)
        monkeypatch.setattr(service, "_gateway_backend", lambda: backend)
        monkeypatch.setattr(service, "_foreground_backend", lambda: None)
        monkeypatch.setattr(service, "_live_user_unit_status", _status)
        monkeypatch.setattr(service, "_cached_gateway_start_id", _start_id)

        async def _hits_other(_status: object) -> bool:
            return False

        # A Kiro Crew that also checks the manual restart command names this gateway.
        monkeypatch.setattr(service, "_manual_restart_hits_another_gateway", _hits_other, raising=False)

    @pytest.mark.asyncio
    async def test_a_manual_restart_crosses_with_its_reason(self, monkeypatch) -> None:
        from kiro_crew import gateway_service_facts

        self._stub_probes(monkeypatch, backend=None, status="no_systemd", start_id="123")
        facts = await gateway_service_facts.facts()

        state = pointer_broker._parse_state({"live": None, "service": facts})
        assert state.service is not None
        assert state.service.active is False
        assert state.service.manager is None
        assert state.service.start_id == "123"
        assert state.service.reason == facts["reason"]
        assert isinstance(state.service.reason, str) and state.service.reason
        assert state.service.manual_restart_command == "kirocrew restart"

    @pytest.mark.asyncio
    async def test_an_automatic_restart_crosses_with_its_manager(self, monkeypatch) -> None:
        from types import SimpleNamespace

        from kiro_crew import gateway_service_facts

        backend = SimpleNamespace(kind="systemd")
        self._stub_probes(monkeypatch, backend=backend, status="ok", start_id="987654321")
        facts = await gateway_service_facts.facts()

        state = pointer_broker._parse_state({"live": "/wt/main", "service": facts})
        assert state.service == live.GatewayService(
            manager="systemd",
            active=True,
            start_id="987654321",
            reason=None,
            manual_restart_command="kirocrew restart",
        )


class TestLiveModuleSeam:
    """``live`` reads the pointer through the backend's provider, and refuses without one."""

    @pytest.mark.asyncio
    async def test_reads_route_through_the_installed_provider(self, monkeypatch) -> None:
        calls: list[bool] = []

        async def provider(fresh: bool) -> live.PointerState:
            calls.append(fresh)
            return live.PointerState(live="/wt/a", staged="/wt/b", staged_cancel_available=True)

        live.install_pointer_provider(provider)
        try:
            assert await live._live_worktree_path(fresh=True) == "/wt/a"
            assert await live._staged_target_resolved() == "/wt/b"
            assert (await live.pointer_state()).staged_cancel_available is True
            assert live._POINTER_PROVIDER is not None
        finally:
            live.install_pointer_provider(None)
        assert calls == [True, False, False]

    @pytest.mark.asyncio
    async def test_refuses_without_a_provider_and_never_reads_the_file(self, monkeypatch) -> None:
        """A process with no provider (the gateway, which reads no pointer) is refused as
        an outage, never answered from the pointer file in the provider's place."""
        from kiro_crew.service import live_target

        def _no_read(*_args: Any, **_kwargs: Any) -> Any:
            raise AssertionError("the pointer file must not be read")

        for name in ("pointer_path", "read_target", "read_target_reason", "read_previous_target"):
            monkeypatch.setattr(live_target, name, _no_read)
        assert live._POINTER_PROVIDER is None
        for read in (live.pointer_state, live._live_worktree_path, live._staged_target_resolved):
            with pytest.raises(live.PointerUnavailable, match="no live-target provider"):
                await read()

    def test_no_backend_module_imports_the_pointer_file_reader(self) -> None:
        """Only Kiro Crew reads ``live_target.json``: no module under ``backend/``
        imports ``kiro_crew.service.live_target``, so neither process of this app can."""
        root = Path(__file__).resolve().parents[1] / "backend"
        offenders = []
        for path in sorted(root.rglob("*.py")):
            for node in ast.walk(ast.parse(path.read_text("utf-8"), filename=str(path))):
                if isinstance(node, ast.Import):
                    names = [alias.name for alias in node.names]
                elif isinstance(node, ast.ImportFrom) and node.module:
                    names = [node.module] + [f"{node.module}.{a.name}" for a in node.names]
                else:
                    continue
                if "kiro_crew.service.live_target" in names:
                    offenders.append(f"{path.relative_to(root)}:{node.lineno}")
        assert offenders == []


def test_pointer_state_payload_is_json_shaped() -> None:
    state = live.PointerState(live=None, staged=None, staged_cancel_available=False)
    assert json.loads(json.dumps(state.__dict__)) == {
        "live": None,
        "staged": None,
        "staged_cancel_available": False,
        "previous": None,
        "live_verified": True,
        "service": None,
        "pinned": False,
        "restore_restart_pending": False,
    }


@pytest.fixture
def clean_leases():
    """The gateway's lease registry, Kiro Crew's (the conftest empties its tables), with
    no loss event left in this process's holder state."""
    from kiro_crew.gateway_cutover import leases as gateway_leases

    live._LEASE_LOSS_EVENTS.clear()
    yield gateway_leases
    live._LEASE_LOSS_EVENTS.clear()


class TestRemovalLeasesInTheGateway:
    """Gateway-held CAPABILITIES replace a shared lock file: nothing a sandboxed child
    can unlink, recreate, or name by path decides whether a cutover and a removal
    exclude each other. The registry is Kiro Crew's (``gateway_cutover``), the one the
    backend's lease client reaches through the lease route; these tests pin the
    properties the app's removals rely on."""

    @staticmethod
    def _acquire(path: str) -> str | None:
        from kiro_crew.gateway_cutover import cutover

        return cutover.acquire_removal_lease(path)

    def test_a_lease_is_a_token_and_is_released_by_it(self, clean_leases) -> None:
        leases = clean_leases
        token = self._acquire("/wt/a")
        assert isinstance(token, str) and len(token) >= 24
        assert leases.removal_in_progress() is True
        assert leases.removal_in_progress() is True
        leases.release_removal_lease(token)
        assert leases.removal_in_progress() is False
        leases.release_removal_lease(token)  # idempotent

    def test_a_forged_release_is_a_no_op(self, clean_leases) -> None:
        """Knowing the PATH (or holding the shared app credential) is not enough: only
        the capability returned at acquisition releases the lease."""
        leases = clean_leases
        token = self._acquire("/wt/a")
        leases.release_removal_lease("/wt/a")
        leases.release_removal_lease("not-the-token")
        assert leases.removal_in_progress() is True
        leases.release_removal_lease(token)
        assert leases.removal_in_progress() is False

    def test_renewal_extends_and_a_lapsed_lease_refuses_renewal(
        self, clean_leases, monkeypatch
    ) -> None:
        leases = clean_leases
        token = self._acquire("/wt/a")
        assert token is not None
        leases._REMOVAL_LEASES[token].expires_at = time.monotonic() + 0.5
        assert leases.renew_removal_lease(token) is True
        assert leases._REMOVAL_LEASES[token].expires_at > time.monotonic() + 1
        leases._REMOVAL_LEASES[token].expires_at = time.monotonic() - 1  # TTL passed
        assert leases.renew_removal_lease(token) is False, (
            "a holder that fell behind must learn the lease is lost, even while the "
            "grace barrier still blocks cutovers"
        )

    def test_a_lapsed_lease_keeps_blocking_for_the_grace_barrier(
        self, clean_leases, monkeypatch
    ) -> None:
        """A lease that expired WITHOUT release means its holder may be inside the
        uninterruptible git mutation with no way to be told; cutovers and restarts
        stay excluded for the mutation timeout plus margin, then the barrier lifts."""
        leases = clean_leases
        token = self._acquire("/wt/a")
        assert token is not None
        leases._REMOVAL_LEASES[token].expires_at = time.monotonic() - 1
        assert leases.removal_in_progress() is True
        assert leases.removal_in_progress() is True
        leases._REMOVAL_LEASES[token].expires_at = (
            time.monotonic() - live._REMOVAL_LEASE_GRACE_SECS - 1
        )
        assert leases.removal_in_progress() is False
        assert token not in leases._REMOVAL_LEASES

    def test_release_ends_the_barrier_early(self, clean_leases) -> None:
        leases = clean_leases
        token = self._acquire("/wt/a")
        assert token is not None
        leases._REMOVAL_LEASES[token].expires_at = time.monotonic() - 1
        assert leases.removal_in_progress()
        leases.release_removal_lease(token)
        assert not leases.removal_in_progress()

    def test_grace_covers_the_git_mutation_timeout(self) -> None:
        """The barrier shields a mutation only while the mutation cannot outlive it:
        pinned against the REAL `git worktree remove` timeout, so a future bump there
        cannot silently reopen the overlap window."""
        from backend import worktree_ops

        assert (
            live._REMOVAL_LEASE_GRACE_SECS
            >= worktree_ops._GIT_WORKTREE_REMOVE_TIMEOUT_SECS + live._REMOVAL_LEASE_RENEW_SECS
        )

    @pytest.mark.asyncio
    async def test_no_lease_while_a_cutover_holds_the_lock(self, clean_leases) -> None:
        from kiro_crew.gateway_cutover import cutover

        async with cutover._MAKE_LIVE_LOCK:
            assert self._acquire("/wt/a") is None
        assert self._acquire("/wt/a") is not None

    def test_outstanding_leases_are_capped_and_the_cap_is_a_refusal(
        self, clean_leases, monkeypatch
    ) -> None:
        """The app token that leases is readable by every build child in the backend's
        namespace, so a child looping on acquire must not grow the gateway's lease table
        without bound (each entry outlives its TTL by the grace barrier). At the cap the
        acquisition is refused — the ordinary ``busy`` answer — and recovers once a lease
        is released or its barrier passes."""
        leases = clean_leases
        cap = leases._REMOVAL_LEASE_MAX_OUTSTANDING
        tokens = [self._acquire(f"/wt/{i}") for i in range(cap)]
        assert all(tokens)
        assert self._acquire("/wt/overflow") is None
        assert len(leases._REMOVAL_LEASES) == cap, "the refusal must not mint a token"
        leases.release_removal_lease(tokens[0])
        assert self._acquire("/wt/again") is not None
        assert self._acquire("/wt/overflow") is None
        # Expiry past the grace barrier frees the slots too.
        far = time.monotonic() + live._REMOVAL_LEASE_TTL_SECS + live._REMOVAL_LEASE_GRACE_SECS + 1
        monkeypatch.setattr(leases.time, "monotonic", lambda: far)
        assert self._acquire("/wt/late") is not None

    def test_the_cap_exceeds_the_parallel_prune_width(self, clean_leases) -> None:
        from backend import worktree_ops

        assert clean_leases._REMOVAL_LEASE_MAX_OUTSTANDING >= 4 * worktree_ops._PRUNE_CONCURRENCY

    @pytest.mark.asyncio
    async def test_a_process_with_no_lease_client_is_refused_a_removal_lease(
        self, clean_leases, monkeypatch
    ) -> None:
        """The gateway runs no removal, so with no lease client there is nothing to
        lease from: the removal is refused as unavailable, and no lease is minted."""
        monkeypatch.setattr(live, "_REMOVAL_LEASE_CLIENT", None)
        async with live.removal_lease("/wt/a") as outcome:
            assert outcome.granted is False and outcome.refusal == "unavailable"
            assert not outcome
            assert not clean_leases.removal_in_progress()
            assert "/wt/a" not in live._LEASE_LOSS_EVENTS
        assert not clean_leases._REMOVAL_LEASES


class TestRemovalLeasesFromTheBackend:
    """The heartbeat is driven by a real 20 ms interval, so these tests wait for the
    renewals or the loss they assert on, never for a fixed span of wall clock: a loaded
    runner (or Windows' coarse timer) fits fewer ticks into any span."""

    @staticmethod
    def _install(acquire, renew, release):
        live.install_removal_lease_client((acquire, renew, release))

    @pytest.mark.asyncio
    async def test_lease_goes_through_the_installed_client(self, clean_leases) -> None:
        calls: list[tuple[str, str]] = []

        async def acquire(path: str) -> str | None:
            calls.append(("acquire", path))
            return "cap-1"

        async def renew(token: str) -> bool:
            calls.append(("renew", token))
            return True

        async def release(token: str) -> None:
            calls.append(("release", token))

        self._install(acquire, renew, release)
        try:
            async with live.removal_lease("/wt/a") as granted:
                assert granted.granted is True and granted.refusal is None
                assert not clean_leases._REMOVAL_LEASES, "the backend must not touch gateway state"
        finally:
            live.install_removal_lease_client(None)
        assert calls == [("acquire", "/wt/a"), ("release", "cap-1")]

    @pytest.mark.asyncio
    async def test_the_heartbeat_renews_with_the_capability(
        self, clean_leases, monkeypatch
    ) -> None:
        monkeypatch.setattr(live, "_REMOVAL_LEASE_RENEW_SECS", 0.02)
        renewals: list[str] = []
        third_renewal = asyncio.Event()

        async def acquire(path: str) -> str | None:
            return "cap-hb"

        async def renew(token: str) -> bool:
            renewals.append(token)
            if len(renewals) >= 3:
                third_renewal.set()
            return True

        async def release(token: str) -> None:
            pass

        self._install(acquire, renew, release)
        try:
            async with live.removal_lease("/wt/a") as granted:
                assert granted
                await await_until(third_renewal, what="the third lease renewal")
                assert live.removal_lease_lost("/wt/a") is False
        finally:
            live.install_removal_lease_client(None)
        assert len(renewals) >= 3 and set(renewals) == {"cap-hb"}

    @pytest.mark.asyncio
    async def test_a_refused_renewal_marks_the_lease_lost(self, clean_leases, monkeypatch) -> None:
        """The removal checks this at its mutation boundary and refuses to start."""
        monkeypatch.setattr(live, "_REMOVAL_LEASE_RENEW_SECS", 0.02)

        async def acquire(path: str) -> str | None:
            return "cap-lost"

        async def renew(token: str) -> bool:
            return False

        async def release(token: str) -> None:
            pass

        def lease_lost() -> bool:
            return live.removal_lease_lost("/wt/a")

        self._install(acquire, renew, release)
        try:
            async with live.removal_lease("/wt/a") as granted:
                assert granted
                await async_wait_until(lease_lost)
        finally:
            live.install_removal_lease_client(None)

    @pytest.mark.asyncio
    async def test_a_transient_renewal_outage_is_not_a_loss(
        self, clean_leases, monkeypatch
    ) -> None:
        monkeypatch.setattr(live, "_REMOVAL_LEASE_RENEW_SECS", 0.02)
        failures: list[str] = []

        async def acquire(path: str) -> str | None:
            return "cap-flaky"

        async def renew(token: str) -> bool:
            failures.append(token)
            raise live.PointerUnavailable("blip")

        def third_failure_or_loss() -> bool:
            # Stop at whichever comes first: a regression that loses the lease on the
            # first failure then fails fast at the assertion below, not at the bound.
            return len(failures) >= 3 or live.removal_lease_lost("/wt/a")

        async def release(token: str) -> None:
            pass

        self._install(acquire, renew, release)
        try:
            async with live.removal_lease("/wt/a") as granted:
                assert granted
                await async_wait_until(
                    third_failure_or_loss, describe=lambda: f"{len(failures)} failed renewals"
                )
                assert live.removal_lease_lost("/wt/a") is False
        finally:
            live.install_removal_lease_client(None)

    @pytest.mark.asyncio
    async def test_a_refused_lease_is_not_released(self, clean_leases) -> None:
        calls: list[str] = []

        async def acquire(path: str) -> str | None:
            return None

        async def renew(token: str) -> bool:
            return True

        async def release(token: str) -> None:
            calls.append(token)

        self._install(acquire, renew, release)
        try:
            async with live.removal_lease("/wt/a") as granted:
                assert granted.granted is False and granted.refusal == "busy"
        finally:
            live.install_removal_lease_client(None)
        assert calls == []

    @pytest.mark.asyncio
    async def test_a_broker_outage_is_not_granted(self, clean_leases) -> None:
        async def acquire(path: str) -> str | None:
            raise live.PointerUnavailable("down")

        async def renew(token: str) -> bool:
            raise AssertionError("never renewed what was never granted")

        async def release(token: str) -> None:
            raise AssertionError("never released what was never granted")

        self._install(acquire, renew, release)
        try:
            async with live.removal_lease("/wt/a") as granted:
                assert granted.granted is False and granted.refusal == "unavailable"
        finally:
            live.install_removal_lease_client(None)

    @pytest.mark.asyncio
    async def test_unconfigured_lease_client_refuses(self) -> None:
        acquire, renew, release = pointer_broker.unconfigured_lease_client("no port")
        for call in (acquire("/wt/a"), renew("t"), release("t")):
            with pytest.raises(live.PointerUnavailable, match="no port"):
                await call

    @pytest.mark.asyncio
    async def test_broker_client_round_trips_the_lease_routes(self, clean_leases) -> None:
        seen: list[tuple[str, dict]] = []

        async def token(request: web.Request):
            return web.json_response({"token": "t1"})

        async def lease(request: web.Request):
            body = await request.json()
            seen.append((request.method, body))
            if request.method == "POST":
                busy = body["path"] == "/wt/busy"
                return web.json_response(
                    {"ok": True, "granted": not busy, "token": None if busy else "cap-9"}
                )
            if request.method == "PUT":
                return web.json_response({"ok": True, "renewed": body["token"] == "cap-9"})
            return web.json_response({"ok": True})

        app = web.Application()
        app.router.add_post("/api/apps/dev-fleet/token", token)
        for method in ("POST", "PUT", "DELETE"):
            app.router.add_route(method, pointer_broker.LEASE_ROUTE, lease)
        client = await _client(app)
        try:
            broker = pointer_broker.GatewayPointerBroker(
                origin=f"http://127.0.0.1:{client.server.port}", app_secret="s3cret"
            )
            assert await broker.acquire_removal_lease("/wt/a") == "cap-9"
            assert await broker.acquire_removal_lease("/wt/busy") is None
            assert await broker.renew_removal_lease("cap-9") is True
            assert await broker.renew_removal_lease("stale") is False
            await broker.release_removal_lease("cap-9")
            await broker.aclose()
        finally:
            await client.close()
        assert seen == [
            ("POST", {"path": "/wt/a"}),
            ("POST", {"path": "/wt/busy"}),
            ("PUT", {"token": "cap-9"}),
            ("PUT", {"token": "stale"}),
            ("DELETE", {"token": "cap-9"}),
        ]


class TestThePreSpawnGate:
    """The point of no return: ``_run_cmd`` evaluates ``pre_spawn`` AFTER sandbox
    preparation and immediately before the child is spawned, and a refusal never
    spawns (and cleans up the prepared launcher)."""

    @pytest.mark.asyncio
    async def test_run_cmd_refuses_without_spawning_and_unlinks_the_launcher(
        self, monkeypatch, tmp_path
    ) -> None:
        from backend import runtime

        launcher = tmp_path / "launcher.sh"
        launcher.write_text("#!/bin/sh\n", encoding="utf-8")
        order: list[str] = []

        async def _prep(cmd, *, mode, env=None):
            order.append("prepare")
            return issued_plan(["/bin/true"], {}, str(launcher))

        async def _spawn(*a, **k):
            order.append("spawn")
            raise AssertionError("must not spawn after a refused gate")

        async def _gate() -> str | None:
            order.append("gate")
            return "refusing: the gateway could not confirm that no cutover overlaps this removal"

        monkeypatch.setattr(runtime, "sandboxed_argv_async", _prep)
        monkeypatch.setattr(runtime, "spawn_limited", _spawn)
        monkeypatch.setattr(runtime, "_trusted_bin", lambda name: "/bin/true")
        rc, out, err = await runtime._run_cmd(["true"], pre_spawn=_gate)
        assert (rc, out) == (-1, "")
        assert err.startswith("refusing: the gateway could not confirm")
        assert order == ["prepare", "gate"], "the gate must run after preparation, never before"
        assert not launcher.exists(), "a refused gate must not leak the prepared launcher"

    @pytest.mark.asyncio
    async def test_run_cmd_proceeds_when_the_gate_allows(self, monkeypatch, tmp_path) -> None:
        from backend import runtime

        order: list[str] = []
        # sys.executable exists on every CI platform; /bin/true does not (macOS
        # has /usr/bin/true, Windows has neither).
        argv = [sys.executable, "-c", "pass"]

        async def _prep(cmd, *, mode, env=None):
            order.append("prepare")
            return issued_plan(list(argv), {})

        async def _gate() -> str | None:
            order.append("gate")
            return None

        monkeypatch.setattr(runtime, "sandboxed_argv_async", _prep)
        monkeypatch.setattr(runtime, "_trusted_bin", lambda name: sys.executable)
        rc, _out, _err = await runtime._run_cmd(list(argv), pre_spawn=_gate)
        assert rc == 0
        assert order == ["prepare", "gate"]

    @pytest.mark.asyncio
    async def test_confirm_is_an_explicit_renewal(self, clean_leases) -> None:
        renewals: list[str] = []

        async def acquire(path: str) -> str | None:
            return "cap-c"

        async def renew(token: str) -> bool:
            renewals.append(token)
            return True

        async def release(token: str) -> None:
            pass

        live.install_removal_lease_client((acquire, renew, release))
        try:
            assert await live.confirm_removal_lease("/wt/a") is False, "no lease held yet"
            async with live.removal_lease("/wt/a"):
                assert await live.confirm_removal_lease("/wt/a") is True
                assert renewals == ["cap-c"]
            assert await live.confirm_removal_lease("/wt/a") is False, "released"
        finally:
            live.install_removal_lease_client(None)

    @pytest.mark.asyncio
    async def test_confirm_fails_closed_on_refusal_or_outage_and_marks_loss(
        self, clean_leases
    ) -> None:
        answers: list = [False]

        async def acquire(path: str) -> str | None:
            return "cap-d"

        async def renew(token: str) -> bool:
            a = answers.pop(0)
            if isinstance(a, Exception):
                raise a
            return a

        async def release(token: str) -> None:
            pass

        live.install_removal_lease_client((acquire, renew, release))
        try:
            async with live.removal_lease("/wt/a"):
                assert await live.confirm_removal_lease("/wt/a") is False
                assert live.removal_lease_lost("/wt/a") is True
            answers[:] = [live.PointerUnavailable("down")]
            async with live.removal_lease("/wt/b"):
                assert await live.confirm_removal_lease("/wt/b") is False
                assert live.removal_lease_lost("/wt/b") is True
        finally:
            live.install_removal_lease_client(None)

    @pytest.mark.asyncio
    async def test_a_full_ttl_of_unreachable_renewals_is_a_loss(
        self, clean_leases, monkeypatch
    ) -> None:
        """An unreachable gateway has let the lease lapse after one TTL; the holder
        must not keep believing in it just because the failures were 'transient'."""
        monkeypatch.setattr(live, "_REMOVAL_LEASE_RENEW_SECS", 0.02)
        monkeypatch.setattr(live, "_REMOVAL_LEASE_TTL_SECS", 0.08)

        renew_times: list[float] = []

        async def acquire(path: str) -> str | None:
            return "cap-e"

        async def renew(token: str) -> bool:
            renew_times.append(time.monotonic())
            raise live.PointerUnavailable("down for good")

        async def release(token: str) -> None:
            pass

        started = time.monotonic()

        def lost_or_well_past_the_ttl() -> bool:
            # A heartbeat that never gives up keeps renewing; two TTLs of failures
            # end the wait so the check below, not the wait, reports it.
            past = bool(renew_times) and renew_times[-1] - started >= 0.16
            return live.removal_lease_lost("/wt/a") or past

        live.install_removal_lease_client((acquire, renew, release))
        try:
            async with live.removal_lease("/wt/a"):
                await async_wait_until(lost_or_well_past_the_ttl)
                assert live.removal_lease_lost("/wt/a") is True
                assert await live.confirm_removal_lease("/wt/a") is False
        finally:
            live.install_removal_lease_client(None)


class TestFleetViewDegradesWithRowsDuringAnOutage:
    def test_gateway_service_reason_treats_an_unavailable_pointer_as_unknown(self) -> None:
        """An outage is "unknown", not "no worktree": it reads as manual with its own
        reason and no hint, and no payload field raises out of it."""
        reason = live._gateway_service_reason(None)
        assert isinstance(reason, str) and reason
        assert "could not be read" in reason
        assert "does not belong to any known worktree" not in reason
        assert live._gateway_service_active(None) is False
        assert live._manual_restart_command(None) is None

    @pytest.mark.asyncio
    async def test_fleet_payload_takes_one_pointer_snapshot(self, monkeypatch) -> None:
        """All three pointer-derived fields come from ONE broker read, so a gateway that
        goes away mid-build cannot fail a later field (a second read for any of them
        would be unguarded)."""
        from backend import fleet_state

        calls: list[bool] = []

        async def provider(fresh: bool) -> live.PointerState:
            calls.append(fresh)
            if len(calls) > 1:
                raise live.PointerUnavailable("gone after the first read")
            return live.PointerState(
                live="/wt/live", staged="/wt/staged", staged_cancel_available=True
            )

        live.install_pointer_provider(provider)
        try:
            src = inspect.getsource(fleet_state._build_fleet)
        finally:
            live.install_pointer_provider(None)
        # Structural pin (the full payload needs a git repo): exactly one pointer read,
        # and the cancel flag is taken from that snapshot rather than probed again.
        assert src.count("live.pointer_state()") == 1
        assert "pointer.staged_cancel_available" in src
        # The service facts come from that snapshot too, and from no stand-in.
        assert "read_pointer = pointer if live_state_known else None" in src
        for field in (
            "_gateway_service_active",
            "_gateway_service_reason",
            "_manual_restart_command",
        ):
            assert f"live.{field}(read_pointer)" in src, field
        assert "await live._staged_cancel_available()" not in src
        assert "await live._live_worktree_path()" not in src
        assert "await live._staged_target_resolved()" not in src


class TestCreateReleaseWorktreeRouteIsOwnerOnly:
    """POST /create-release-worktree is a dashboard-owner action, like the pod token.

    The checkout reads the repo's own config and follows ``include.path``, so it has
    to run at the gateway's strict tier; an app token (readable by the backend's
    build children) must never drive it. The action itself is exercised in
    ``test_dev_fleet_release_worktree.py`` -- here we pin only the route's gate, that
    it reaches the action when the owner calls it, and that a cancelled request still
    leaves its SEL record.
    """

    @pytest.fixture
    def _action(self, monkeypatch, audit_rows):
        import backend.release_worktree as release_worktree

        calls: dict[str, Any] = {}

        async def _create():
            calls["created"] = True
            return {
                "ok": True,
                "path": "/wt/release-channel-stable",
                "name": "release-channel-stable",
                "version": "0.12.0",
                "ref": "refs/tags/v0.12.0",
                "oid": "a" * 40,
            }

        async def _ensure():
            calls["discovered"] = True

        monkeypatch.setattr(release_worktree, "create_release_worktree", _create)
        monkeypatch.setattr(gateway_routes.repository, "ensure_main_repo_discovered", _ensure)
        return calls

    @pytest.mark.asyncio
    async def test_owner_human_can_create_and_the_repo_is_discovered_first(
        self, enabled, _action
    ) -> None:
        client = await _client(_make_app(principal_app=""))
        try:
            resp = await client.post("/api/apps/dev-fleet/create-release-worktree", json={})
            assert resp.status == 200
            body = await resp.json()
            assert body["ok"] is True and body["version"] == "0.12.0"
            assert _action["created"] is True
            assert _action["discovered"] is True, "the gateway must discover the repo first"
        finally:
            await client.close()

    @pytest.mark.asyncio
    async def test_an_app_token_is_refused_and_never_reaches_the_action(
        self, enabled, _action
    ) -> None:
        """A non-dashboard caller (here Dev Fleet's own app token) is refused 403, and
        the checkout action is never entered."""
        client = await _client(_make_app(principal_app="dev-fleet"))
        try:
            resp = await client.post("/api/apps/dev-fleet/create-release-worktree", json={})
            assert resp.status == 403
            assert "created" not in _action
        finally:
            await client.close()

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("code", "status"),
        [("sandbox_unavailable", 503), ("unresolved", 409), ("name_taken", 409)],
    )
    async def test_a_missing_sandbox_is_a_503_and_every_other_refusal_a_409(
        self, enabled, _action, monkeypatch, code, status
    ) -> None:
        """A step refused for lack of an OS sandbox backend is a failure of this request's
        own machinery (503); any other refusal is a state the operator can change (409).
        The body is passed through so the page shows the worded reason either way."""
        import backend.release_worktree as release_worktree

        async def _refuse():
            return {"ok": False, "code": code, "error": "the worded reason"}

        monkeypatch.setattr(release_worktree, "create_release_worktree", _refuse)
        client = await _client(_make_app(principal_app=""))
        try:
            resp = await client.post("/api/apps/dev-fleet/create-release-worktree", json={})
            assert resp.status == status
            body = await resp.json()
            assert body == {"ok": False, "code": code, "error": "the worded reason"}
        finally:
            await client.close()

    @pytest.mark.asyncio
    async def test_a_request_cancelled_mid_checkout_still_leaves_its_audit_record(
        self, enabled, _action, audit_rows, monkeypatch
    ) -> None:
        """A gateway restart or shutdown cancels this handler. The checkout settles before
        the cancellation lands (``_run_uninterruptible``), so the tree can exist with no
        reply sent; the route still writes the request's SEL record, then lets the
        cancellation propagate."""
        from aiohttp.test_utils import make_mocked_request

        import backend.release_worktree as release_worktree
        from backend import runtime

        records = audit_rows

        async def _owner(_request, _operation):
            return None

        started = asyncio.Event()
        finish = asyncio.Event()
        settled: list[str] = []

        async def _checkout():
            started.set()
            await finish.wait()
            settled.append("checked out")

        async def _create():
            await runtime._run_uninterruptible(_checkout())
            return {"ok": True, "ref": "refs/tags/v0.12.0"}

        monkeypatch.setattr(gateway_routes, "require_owner", _owner)
        monkeypatch.setattr(release_worktree, "create_release_worktree", _create)
        request = make_mocked_request("POST", "/api/apps/dev-fleet/create-release-worktree")
        request["app"] = ""
        request["user"] = "owner"

        handler = asyncio.ensure_future(gateway_routes.handle_create_release_worktree(request))
        await await_until(started, what="the checkout to start")
        handler.cancel()
        finish.set()
        with pytest.raises(asyncio.CancelledError):
            await await_until(handler, what="the cancelled handler to settle")

        assert settled == ["checked out"], "the checkout settles before the cancellation lands"
        audited = [
            r for r in records if r["operation"] == "dev-fleet.dev_fleet_create_release_worktree"
        ]
        assert len(audited) == 1, records
        assert audited[0]["outcome"] == "cancelled"
        assert audited[0]["caller"] == "app:dev-fleet"

    @pytest.mark.asyncio
    async def test_a_disabled_app_has_no_create_route(self, _action, monkeypatch) -> None:
        """Like every builtin route: the app being off is a 404, not a live endpoint."""
        monkeypatch.setattr("kiro_crew.apps.manager.is_app_enabled", lambda name: False)
        client = await _client(_make_app(principal_app=""))
        try:
            resp = await client.post("/api/apps/dev-fleet/create-release-worktree", json={})
            assert resp.status == 404
            assert "created" not in _action
        finally:
            await client.close()
