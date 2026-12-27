"""The merged core contracts (``int/dev-fleet-core``), as Dev Fleet reads them.

* the rail is one ``ctx.hosts.overview()`` where the gateway has it, and reads no AWS
  profile; Add host reads the registered profiles from the registry when it opens;
* each provider row says what its ``profile`` is (an AWS profile, or a machine name
  with a prefix, a rule and a room) and whether it signs a host in with the saved key,
  and ``limits().has_saved_key`` says whether a key is saved here;
* a failed launch stays listed with its reason and takes no pod;
* on a host with no systemd, a crashed pod (no ``ls`` row, its home left) is read once
  with ``pod status`` and shown as "its process died", never per poll.
"""

from __future__ import annotations

import json
from typing import Any

import pytest
from test_dev_fleet_app_context import _fleet_with
from test_dev_fleet_hosts import FakeHosts, FakeProfiles, _client, _host, _page_app, _tool, launch_mode

from backend import hosts_seam, pod_cli, runtime
from backend._host import OPTIONAL_SEAM_LEVELS as LEVELS

_NAME_LANE = {
    "id": "crew_lane", "kind": "crew", "label": "Crew lane", "api_key_sign_in": False,
    "profile": {"kind": "name", "prefix": "app-dev-fleet-", "rule": "app-dev-fleet-[a-z0-9-]{1,26}", "max_chars": 26},
}
_EC2 = {"id": "aws_ec2", "kind": "ec2", "label": "AWS EC2", "profile": {"kind": "aws_profile"}, "api_key_sign_in": True}


class FakeMerged(FakeHosts):
    """``ctx.hosts`` on the merged core: ``overview()``, the merged rows, ``sign_in``."""

    def __init__(self, providers: list[dict[str, Any]] | None = None, *, saved: bool = True) -> None:
        super().__init__()
        self.rows = providers if providers is not None else [_EC2, _NAME_LANE]
        self.saved = saved

    async def overview(self) -> dict[str, Any]:
        self._record("overview")
        return {
            "providers": self.rows,
            "limits": {"max_live_per_app": 2, "lifetime_hours": 4, "sizes": ["light"], "live": 0,
                       "max_pods_per_host": 3, "max_bundle_bytes": 64 << 20, "max_pod_phase_secs": 1800,
                       "has_saved_key": self.saved, "has_saved_pod_key": False},
            "hosts": list(self.hosts),
        }

    async def launch(  # type: ignore[override]
        self, provider_id: str, profile: str = "", region: str = "", size_key: str = "", *,
        label: str = "", ttl_hours: Any = None, skip_signin: bool = True, sign_in: Any = None,
    ) -> dict[str, Any]:
        mode = launch_mode(sign_in, skip_signin)
        self._record("launch", provider_id, profile, region, size_key, sign_in=sign_in, skip_signin=skip_signin)
        return _host("0f0f0f0f0f0f", status="pending", profile=profile, sign_in=mode)


class CountingProfiles(FakeProfiles):
    def __init__(self) -> None:
        super().__init__()
        self.reads: list[str] = []

    def registry(self) -> dict[str, Any]:
        self.reads.append("registry")
        return super().registry()

    def discover(self) -> list[str]:
        self.reads.append("discover")
        return super().discover()


@pytest.fixture
def merged(gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch) -> FakeMerged:
    fake = FakeMerged()
    monkeypatch.setattr(gateway_ctx, "sdk_level", LEVELS["hosts"], raising=False)
    monkeypatch.setattr(gateway_ctx, "hosts", fake, raising=False)
    monkeypatch.setattr(gateway_ctx, "aws_profiles", CountingProfiles(), raising=False)
    return fake


# --- one read for the rail ---


@pytest.mark.asyncio
async def test_the_rail_is_one_overview_and_reads_no_profile(merged: FakeMerged, gateway_ctx: Any) -> None:
    view = await hosts_seam.overview()
    assert [c[0] for c in merged.calls] == ["overview"]
    assert gateway_ctx.aws_profiles.reads == []
    assert "profiles" not in view
    assert view["limits"]["has_saved_key"] is True
    assert [p["id"] for p in view["providers"]] == ["aws_ec2", "crew_lane"]


@pytest.mark.asyncio
async def test_add_host_reads_the_registry_alone_when_it_opens(merged: FakeMerged, gateway_ctx: Any, monkeypatch, audit_rows) -> None:
    monkeypatch.setattr("kiro_crew.apps.manager.is_app_enabled", lambda name: name == "dev-fleet")
    client = await _client(_page_app(principal_app=""))
    try:
        r = await client.get("/api/apps/dev-fleet/aws-profiles?registered=1")
        body = await r.json()
    finally:
        await client.close()
    assert r.status == 200
    assert [p["name"] for p in body["registered"]] == ["default", "dev"]
    assert "unregistered" not in body and "account" not in json.dumps(body)
    assert gateway_ctx.aws_profiles.reads == ["registry"]


# --- what a lane needs ---


def test_a_name_lane_carries_its_prefix_rule_and_room() -> None:
    assert hosts_seam.profile_need(_NAME_LANE["profile"]) == _NAME_LANE["profile"]
    assert hosts_seam.profile_need({"kind": "name", "prefix": "p-", "rule": "p-.+", "max_chars": None})["max_chars"] is None


@pytest.mark.parametrize("raw", [
    None, {}, {"kind": "aws_profile"},
])
def test_a_row_that_says_nothing_is_an_aws_profile(raw: Any) -> None:
    assert hosts_seam.profile_need(raw) == {"kind": "aws_profile"}


@pytest.mark.parametrize("raw", [
    {"kind": "name"},
    {"kind": "name", "prefix": "p-", "rule": "", "max_chars": 5},
    {"kind": "name", "prefix": "p-", "rule": "x", "max_chars": -1},
    {"kind": "name", "prefix": "p-", "rule": "x", "max_chars": True},
    {"kind": "name", "prefix": 3, "rule": "x", "max_chars": 5},
    {"kind": "something-new"},
])
def test_a_name_lane_of_another_shape_offers_no_name(raw: Any) -> None:
    assert hosts_seam.profile_need(raw)["max_chars"] == 0


@pytest.mark.asyncio
async def test_the_saved_key_sign_in_follows_the_row_and_the_launch(merged: FakeMerged) -> None:
    view = await hosts_seam.overview()
    assert {p["id"]: p["api_key_sign_in"] for p in view["providers"]} == {"aws_ec2": True, "crew_lane": False}
    assert view["capabilities"]["api_key_sign_in"] is True


@pytest.mark.asyncio
async def test_a_launch_that_takes_no_sign_in_signs_no_lane_in(gateway_ctx: Any, monkeypatch) -> None:
    class _Old(FakeHosts):
        async def providers(self) -> list[dict[str, Any]]:
            return [_EC2]

    monkeypatch.setattr(gateway_ctx, "sdk_level", LEVELS["hosts"], raising=False)
    monkeypatch.setattr(gateway_ctx, "hosts", _Old(), raising=False)
    view = await hosts_seam.overview()
    assert view["providers"][0]["api_key_sign_in"] is False
    assert view["limits"]["has_saved_key"] is False


@pytest.mark.asyncio
async def test_host_ls_says_what_each_lane_takes_and_whether_a_key_is_saved(merged: FakeMerged, gateway_ctx: Any) -> None:
    text = await _tool("pod_host_ls")
    assert "aws_ec2 (AWS EC2; its hosts carry pods, billed): profile is one of the AWS profiles below" in text
    assert "crew_lane (Crew lane; its hosts carry no pods, billed): profile is a machine name; Kiro Crew puts 'app-dev-fleet-' before it, at most 26 characters" in text
    assert "AWS profiles registered: default (default), dev" in text
    assert "pod_host_add sign_in=api_key signs a new host on aws_ec2 in" in text
    assert gateway_ctx.aws_profiles.reads == ["registry"]


@pytest.mark.asyncio
async def test_host_ls_with_no_key_saved_says_so(gateway_ctx: Any, monkeypatch) -> None:
    monkeypatch.setattr(gateway_ctx, "sdk_level", LEVELS["hosts"], raising=False)
    monkeypatch.setattr(gateway_ctx, "hosts", FakeMerged([_NAME_LANE, _EC2], saved=False), raising=False)
    monkeypatch.setattr(gateway_ctx, "aws_profiles", CountingProfiles(), raising=False)
    text = await _tool("pod_host_ls")
    assert "sign_in=api_key" not in text
    assert "No Kiro API key is saved on this computer" in text


@pytest.mark.asyncio
async def test_host_ls_reads_no_profile_when_no_lane_takes_one(gateway_ctx: Any, monkeypatch) -> None:
    monkeypatch.setattr(gateway_ctx, "sdk_level", LEVELS["hosts"], raising=False)
    monkeypatch.setattr(gateway_ctx, "hosts", FakeMerged([_NAME_LANE]), raising=False)
    monkeypatch.setattr(gateway_ctx, "aws_profiles", CountingProfiles(), raising=False)
    text = await _tool("pod_host_ls")
    assert "AWS profiles" not in text
    assert gateway_ctx.aws_profiles.reads == []


@pytest.mark.asyncio
async def test_a_name_lane_launch_hands_the_name_part_to_core(merged: FakeMerged) -> None:
    text = await _tool("pod_host_add", {"provider": "crew_lane", "profile": "build-2", "size": "light"})
    name, args, _kw = merged.calls[-1]
    assert (name, args) == ("launch", ("crew_lane", "build-2", "", "light"))
    assert "Launch started" in text


# --- a failed launch ---


@pytest.mark.asyncio
async def test_a_failed_launch_is_listed_with_its_reason(merged: FakeMerged) -> None:
    merged.hosts = [_host(status="failed", live=False, error="The account refused the launch.")]
    view = await hosts_seam.overview()
    failed = view["hosts"][1]
    assert (failed["status"], failed["live"], failed["error"]) == ("failed", False, "The account refused the launch.")
    text = await _tool("pod_host_ls")
    assert "failed (takes no pod; remove it with pod_host_rm, or it goes 24 h after it ended)" in text
    assert "error: The account refused the launch." in text


# --- a crashed pod on a detached host ---


def _listing(pods: dict[str, dict], orphans: list[dict] | None) -> pod_cli.PodListing:
    return pod_cli.PodListing(pods, None if orphans is None else tuple(orphans))


class _Calls(list):
    """The ``pod status`` argv each call made, with the answer per pod name."""

    def __init__(self) -> None:
        super().__init__()
        self.answers: dict[str, dict] = {}


@pytest.fixture
def status_calls(monkeypatch) -> _Calls:
    calls = _Calls()
    answers = calls.answers

    async def _run_json(args: list[str], *, timeout: int) -> Any:
        calls.append(list(args))
        return answers.get(args[1], {"process": "died"})

    monkeypatch.setattr(pod_cli, "run_json", _run_json)
    monkeypatch.setattr(pod_cli, "_died_seen", {})
    monkeypatch.setattr(pod_cli, "_relayed_backend", {"backend": "detached", "not_enforced": []})
    monkeypatch.setattr(pod_cli, "gateway_backend", lambda: None)
    monkeypatch.setattr(runtime, "IS_WINDOWS", False)
    return calls


_ORPHAN = {"name": "wt-a", "home": "/pods/wt-a", "age": 30, "unused": True}


@pytest.mark.asyncio
async def test_a_crashed_pod_is_asked_once_and_reads_died(status_calls) -> None:
    listing = _listing({}, [_ORPHAN])
    assert await pod_cli.died(listing, {"wt-a"}) == {"wt-a"}
    assert await pod_cli.died(listing, {"wt-a"}) == {"wt-a"}
    assert status_calls == [["status", "wt-a", "--json"]]


@pytest.mark.asyncio
async def test_a_home_left_for_another_reason_is_not_died(status_calls) -> None:
    status_calls.answers["wt-a"] = {"process": "none"}
    assert await pod_cli.died(_listing({}, [_ORPHAN]), {"wt-a"}) == set()


@pytest.mark.asyncio
async def test_a_pod_that_runs_again_is_forgotten_and_asked_after_its_next_crash(status_calls) -> None:
    await pod_cli.died(_listing({}, [_ORPHAN]), {"wt-a"})
    assert await pod_cli.died(_listing({"wt-a": {"name": "wt-a"}}, []), {"wt-a"}) == set()
    assert await pod_cli.died(_listing({}, [{**_ORPHAN, "home": "/pods/wt-a"}]), {"wt-a"}) == {"wt-a"}
    assert len(status_calls) == 2


@pytest.mark.asyncio
async def test_no_status_call_for_another_fleets_home_or_past_the_cap(status_calls) -> None:
    orphans = [{**_ORPHAN, "name": f"wt-{i}", "home": f"/pods/wt-{i}"} for i in range(6)]
    names = {f"wt-{i}" for i in range(6)}
    await pod_cli.died(_listing({}, [*orphans, {**_ORPHAN, "name": "someone-else"}]), names)
    assert len(status_calls) == 3
    assert ["status", "someone-else", "--json"] not in status_calls
    await pod_cli.died(_listing({}, orphans), names)
    assert len(status_calls) == 6


@pytest.mark.asyncio
@pytest.mark.parametrize("case", ["service_manager", "windows", "orphans_unknown"])
async def test_nothing_is_asked_off_a_detached_host(status_calls, monkeypatch, case) -> None:
    listing = _listing({}, [_ORPHAN])
    if case == "service_manager":
        monkeypatch.setattr(pod_cli, "_relayed_backend", {})
    elif case == "windows":
        monkeypatch.setattr(runtime, "IS_WINDOWS", True)
    else:
        listing = _listing({}, None)
    assert await pod_cli.died(listing, {"wt-a"}) == set()
    assert status_calls == []


@pytest.mark.asyncio
async def test_a_row_naming_the_detached_backend_is_enough(status_calls, monkeypatch) -> None:
    monkeypatch.setattr(pod_cli, "_relayed_backend", None)
    listing = _listing({"wt-b": {"name": "wt-b", "backend": "detached"}}, [_ORPHAN])
    assert await pod_cli.died(listing, {"wt-a", "wt-b"}) == {"wt-a"}


@pytest.mark.asyncio
async def test_the_fleet_row_reads_its_process_died(status_calls) -> None:
    async def _listed(**_kw: Any) -> pod_cli.PodListing:
        return _listing({}, [{**_ORPHAN, "name": "feat"}])

    fleet = await _fleet_with(
        [{"path": "/repo", "branch": "main", "is_main": True},
         {"path": "/repo/.worktrees/feat", "branch": "feat", "is_main": False}],
        _POD_AVAILABLE=True, _POD_ERROR="", _load_cfg=lambda: None, listing=_listed,
    )
    rows = {w["name"]: w for w in fleet["worktrees"]}
    assert rows["feat"]["running"] is False
    assert rows["feat"]["pod_process"] == "died"
    assert rows["main"]["pod_process"] is None
