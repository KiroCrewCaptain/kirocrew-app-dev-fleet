"""What a lane row and a host view may add, read by presence.

A lane row may add ``billing`` (what its machines are billed for), ``shapes`` (each size's
``machine``, ``vcpu`` and ``memory_gb``) and ``status_cache_secs`` (how long a pod's status
read is kept); a host view may add a step's ``detail`` (its sub-phase) and ``may_remain``
(what a failed removal may have left). Each is passed on when Kiro Crew sends it, and a row
or a view without it reads exactly as before. Where the Kiro Crew under test builds them
itself, its own rows and views go through the app's reading too; elsewhere those cases skip.

The owner's texts name no developer tool: an owner cannot call ``pod_host_ls``.
"""

from __future__ import annotations

import re
from typing import Any

import pytest

from backend import hosts_attach, hosts_seam, pods_seam
from backend._host import OPTIONAL_SEAM_LEVELS as LEVELS
from tests.test_dev_fleet_hosts import FakeHosts, _host, _tool

_LIGHTSAIL = {
    "id": "aws_lightsail", "kind": "aws_lightsail", "label": "Lightsail in your own account", "short_label": "Lightsail",
    "pods": {"send": True, "open": True}, "carries_pods": True, "bills": True, "sizes": ["light"], "default_size": "light",
}
_BILLING = ["instance", "run_command", "session"]
_SHAPES = {"light": {"machine": "xlarge_3_0", "vcpu": 4, "memory_gb": 16}}
_MAY_REMAIN = {
    "provider_id": "aws_lightsail", "profile": "dev", "region": "us-west-2", "tag": "kc-app-x", "instance_id": "mi-0abc",
    "lightsail_instance": "kc-app-x", "managed_node": "mi-0abc",
    "delete_by_hand": "In the Lightsail console, Region us-west-2, delete the instance kc-app-x.",
}


def _read(row: dict[str, Any], sizes: list[str] | None = None) -> dict[str, Any]:
    return hosts_seam._providers([row], key_sign_in=False, limits={"sizes": sizes or ["light"]})[0]


# ── a lane row ──


def test_a_rows_billing_and_shapes_are_passed_on() -> None:
    read = _read({**_LIGHTSAIL, "billing": _BILLING, "shapes": _SHAPES})
    assert read["billing"] == _BILLING
    assert read["shapes"] == _SHAPES


def test_a_row_without_them_reads_as_before() -> None:
    read = _read(dict(_LIGHTSAIL))
    assert "billing" not in read and "shapes" not in read and "status_cache_secs" not in read
    assert read["sizes"] == ["light"]


def test_a_machine_two_sizes_launch_is_offered_once_under_the_first() -> None:
    shapes = {**_SHAPES, "light-x86": dict(_SHAPES["light"]), "big": {"machine": "2xlarge_3_0", "vcpu": 8, "memory_gb": 32}}
    read = _read({**_LIGHTSAIL, "sizes": ["light", "light-x86", "big"], "shapes": shapes})
    assert read["sizes"] == ["light", "big"]
    assert set(read["shapes"]) == {"light", "big"}
    # Without shapes nothing says two sizes are one machine: every size stays.
    assert _read({**_LIGHTSAIL, "sizes": ["light", "light-x86"]})["sizes"] == ["light", "light-x86"]


def test_only_known_billing_words_and_numeric_shapes_are_kept() -> None:
    read = _read({**_LIGHTSAIL, "billing": ["instance", "<b>", 3, "session"],
                  "shapes": {"light": {"machine": "xlarge_3_0", "vcpu": True, "memory_gb": "16"}, "other": {}}})
    assert read["billing"] == ["instance", "session"]
    assert read["shapes"] == {"light": {"machine": "xlarge_3_0", "vcpu": 0, "memory_gb": 0}}
    assert "billing" not in _read({**_LIGHTSAIL, "billing": "instance"})


@pytest.mark.parametrize("value,kept", [(600, 600.0), (1e9, 900.0), (0, None), (-5, None), (True, None), ("600", None)])
def test_a_rows_status_cache_secs_is_passed_on_within_its_bound(value: Any, kept: Any) -> None:
    read = _read({**_LIGHTSAIL, "status_cache_secs": value})
    assert read.get("status_cache_secs") == kept


def test_cores_own_lane_rows_are_read_whole() -> None:
    """Kiro Crew's own lanes, where it declares their billing and shapes."""
    sdk = pytest.importorskip("kiro_crew.apps.hosts_sdk")
    defaults = pytest.importorskip("kiro_crew.platform.defaults")
    lane = getattr(defaults, "LIGHTSAIL_REMOTE_PROVISIONER", None)
    if lane is None or not getattr(lane, "billing", None):
        pytest.skip("this Kiro Crew has no lane that declares its billing and shapes")
    row = sdk.lane_row(lane, ["light", "light-x86"])
    assert set(row) <= set(hosts_seam.ROW_KEYS) | set(hosts_seam.LANE_ROW_KEYS), set(row) - set(hosts_seam.ROW_KEYS)
    read = _read(row, ["light", "light-x86"])
    assert read["billing"] == list(lane.billing) == _BILLING
    assert read["sizes"] == row["sizes"] == ["light"]
    assert read["shapes"] == row["shapes"]
    ec2 = _read(sdk.lane_row(defaults.BUILTIN_REMOTE_PROVISIONER, ["light", "light-x86"]), ["light", "light-x86"])
    assert ec2["billing"] == ["instance"] and ec2["sizes"] == ["light", "light-x86"]
    assert {k: v["vcpu"] for k, v in ec2["shapes"].items()} == {"light": 4, "light-x86": 4}


# ── a host view ──


def _view(**kw: Any) -> dict[str, Any]:
    view = hosts_seam.host_view(_host(**kw))
    assert view is not None
    return view


def test_a_steps_sub_phase_is_passed_on_scrubbed() -> None:
    steps = [{"key": "provision", "label": "Provisioning", "state": "active",
              "detail": "Installing Kiro Crew on the host (about 10 minutes)"}]
    assert _view(steps=steps)["steps"][0]["detail"] == "Installing Kiro Crew on the host (about 10 minutes)"
    # Kiro Crew redacts the detail; the gateway's outbound pass runs on it here too.
    leaky = [{**steps[0], "detail": "Signing in with password=hunter2xyz"}]
    assert "hunter2xyz" not in _view(steps=leaky)["steps"][0]["detail"]


def test_a_step_without_one_reads_as_before() -> None:
    assert _view()["steps"][1] == {"key": "provision", "label": "Provisioning", "state": "active"}
    blank = [{"key": "provision", "label": "Provisioning", "state": "active", "detail": "  "}]
    assert "detail" not in _view(steps=blank)["steps"][0]


def test_what_a_failed_removal_may_have_left_is_named() -> None:
    view = _view(removing=True, removal_failures=2, may_remain=_MAY_REMAIN)
    # ``instance_id`` and ``tag`` repeat the node and the instance: each value is named once.
    assert list(view["may_remain"]) == ["region", "lightsail_instance", "managed_node", "delete_by_hand"]
    ec2 = {"region": "us-west-2", "tag": "kc-app-x", "instance_id": "i-0abc", "stack": "kirocrew-ec2-kc-app-x", "role": ""}
    assert list(_view(may_remain=ec2)["may_remain"]) == ["region", "stack", "instance_id", "tag"]
    assert view["may_remain"]["delete_by_hand"] == _MAY_REMAIN["delete_by_hand"]


def test_a_host_that_names_nothing_left_has_an_empty_may_remain() -> None:
    assert _view()["may_remain"] == {}
    assert _view(may_remain={"region": "", "secret": "x"})["may_remain"] == {}
    assert _view(may_remain="kc-app-x")["may_remain"] == {}


def test_cores_own_host_view_is_read_whole(tmp_path) -> None:
    """Kiro Crew's own view of a Lightsail host while it launches and once its removal failed."""
    sdk = pytest.importorskip("kiro_crew.apps.hosts_sdk")
    lj = pytest.importorskip("kiro_crew.cloud.launch_job")
    store = lj.LaunchJobStore(root=tmp_path / "launch-jobs")
    job = store.create(profile="p", region="us-west-2", size_key="light", launched_by="app")
    job.provider_id, job.tag, job.instance_id = "aws_lightsail", "kc-app-x", "mi-0abc"
    if "may_remain" not in sdk.host_view(job):
        pytest.skip("this Kiro Crew's host view sends no sub-phase or may_remain")
    job.status = lj.RUNNING
    step = job.step(lj.STEP_PROVISION)
    step.state, step.detail = lj.STEP_ACTIVE, "Closing the host's public ports"
    row = next(s for s in hosts_seam.host_view(sdk.host_view(job))["steps"] if s["key"] == lj.STEP_PROVISION)
    assert row["detail"] == "Closing the host's public ports"
    job.status, job.removal_requested_at, job.removal_failures = lj.DONE, 1000.0, 2
    left = hosts_seam.host_view(sdk.host_view(job))["may_remain"]
    assert left["lightsail_instance"] == "kc-app-x" and left["managed_node"] == "mi-0abc" and left["region"] == "us-west-2"
    assert "delete the instance kc-app-x" in left["delete_by_hand"]


# ── the agent's host list ──


class _Lanes(FakeHosts):
    async def providers(self) -> list[dict[str, Any]]:
        self._record("providers")
        return [{**_LIGHTSAIL, "billing": _BILLING, "shapes": _SHAPES}]


@pytest.fixture
def lanes(gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch) -> _Lanes:
    fake = _Lanes()
    monkeypatch.setattr(gateway_ctx, "sdk_level", max(LEVELS["hosts"], gateway_ctx.sdk_level), raising=False)
    monkeypatch.setattr(gateway_ctx, "hosts", fake, raising=False)
    return fake


@pytest.mark.asyncio
async def test_host_ls_counts_running_hosts_and_lists_the_rest_apart(lanes: _Lanes) -> None:
    lanes.hosts = [
        _host("a1b2c3d4e5f6", status="done"),
        _host("0f0f0f0f0f0f", status="failed", live=False, error="the launch failed"),
        _host("0e0e0e0e0e0e", status="failed", live=False, created_nothing=True, error="refused at preflight"),
    ]
    text = await _tool("pod_host_ls")
    head, _, rest = text.partition("Not running (2: failed or made nothing; remove each with pod_host_rm):")
    assert "Hosts (2, this computer included):" in head
    assert "a1b2c3d4e5f6" in head and "0f0f0f0f0f0f" not in head and "0e0e0e0e0e0e" not in head
    assert "0f0f0f0f0f0f" in rest and "0e0e0e0e0e0e" in rest


@pytest.mark.asyncio
async def test_host_ls_with_every_host_running_has_no_second_list(lanes: _Lanes) -> None:
    lanes.hosts = [_host("a1b2c3d4e5f6", status="done")]
    text = await _tool("pod_host_ls")
    assert "Hosts (2, this computer included):" in text and "Not running" not in text


# ── the owner's texts ──

_TOOL = re.compile(r"\bpod_[a-z_]+\b|\bctx\.[a-z]")


def _owner_texts() -> dict[str, str]:
    """Every sentence the page can show from this app's backend, by where it lives."""
    out = {f"hosts_seam._TEXTS[{k}]": v for k, v in hosts_seam._TEXTS.items()}
    out.update({f"hosts_seam._PROFILE_TEXTS[{k}]": v for k, v in hosts_seam._PROFILE_TEXTS.items()})
    out.update({f"pods_seam._TEXTS[{k}]": v for k, v in pods_seam._TEXTS.items()})
    for module in (hosts_seam, pods_seam, hosts_attach):
        for name, value in vars(module).items():
            if name.endswith("_TEXT") and isinstance(value, str):
                out[f"{module.__name__}.{name}"] = value
    return {k: v for k, v in out.items() if isinstance(v, str)}


def test_no_owner_text_names_a_developer_tool() -> None:
    texts = _owner_texts()
    assert len(texts) > 40
    assert {k: v for k, v in texts.items() if _TOOL.search(v)} == {}
