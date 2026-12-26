"""A second lane, read from its own row; and a checkout with its own branch and remote names.

* ``hosts_seam.lane_facts`` is the one place that says whether a lane's hosts carry pods
  and whether it bills; every provider row and host row carries its answer.
* The texts and tools read those facts, not the built-in lane's.
* A checkout whose default branch is ``trunk`` and whose only remote is ``upstream``
  (with no tracking entry) fetches and compares against ``upstream``, never ``origin``.
* Pull requests are read only for a remote on GitHub.
"""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

import pytest

from backend import agent_tools, fleet_state, hosts_seam, repository, runtime
from test_dev_fleet_remote_pods import FakeHosts105, seam105  # noqa: F401 - fixtures
from test_dev_fleet_hosts import _host, _tool

ROOT = Path(__file__).resolve().parents[1]

#: A second lane: machines named by the app, carrying no pods, billing nobody.
OTHER = {
    "id": "other_lane", "kind": "other", "label": "Other lane",
    "profile": {"kind": "name", "prefix": "df-", "rule": "[a-z0-9-]{1,30}", "max_chars": 20},
    "api_key_sign_in": False, "carries_pods": False, "bills": False,
}


@pytest.fixture
def two_lanes(seam105: FakeHosts105, monkeypatch: pytest.MonkeyPatch) -> FakeHosts105:  # noqa: F811
    builtin = {"id": "aws_ec2", "kind": "ec2", "label": "AWS EC2", "profile": {"kind": "aws_profile"}, "api_key_sign_in": True}

    async def providers() -> list[dict[str, Any]]:
        return [builtin, OTHER]

    monkeypatch.setattr(seam105, "providers", providers)
    seam105.hosts = [
        _host("a1b2c3d4e5f6", status="done", pods=["feat-a"]),
        _host("0f0f0f0f0f0f", status="done", provider_id="other_lane", pods=[]),
        _host("1e1e1e1e1e1e", status="done", provider_id="gone_lane", pods=[]),
    ]
    return seam105


# ── the one place ──


@pytest.mark.parametrize(
    "row, provider_id, facts",
    [
        (None, "aws_ec2", {"carries_pods": True, "bills": True}),
        ({}, "other_lane", {"carries_pods": False, "bills": True}),
        ({"carries_pods": True, "bills": False}, "other_lane", {"carries_pods": True, "bills": False}),
        ({"carries_pods": "yes", "bills": 0}, "other_lane", {"carries_pods": False, "bills": True}),
        ({"carries_pods": False}, "aws_ec2", {"carries_pods": False, "bills": True}),
    ],
)
def test_a_lanes_facts_are_its_rows_or_the_one_rule(row: Any, provider_id: str, facts: dict) -> None:
    assert hosts_seam.lane_facts(row, provider_id) == facts


@pytest.mark.asyncio
async def test_every_provider_and_host_row_carries_its_lanes_facts(two_lanes: FakeHosts105) -> None:
    view = await hosts_seam.overview()
    lanes = {p["id"]: (p["carries_pods"], p["bills"]) for p in view["providers"]}
    assert lanes == {"aws_ec2": (True, True), "other_lane": (False, False)}
    hosts = {h["id"]: (h["carries_pods"], h["bills"]) for h in view["hosts"]}
    # The pod count keeps its own key.
    assert next(h for h in view["hosts"] if h["id"] == "a1b2c3d4e5f6")["pods"] == 1
    # This computer; a built-in host; a host of the second lane; one of a lane no longer offered.
    assert hosts == {"local": (True, False), "a1b2c3d4e5f6": (True, True),
                     "0f0f0f0f0f0f": (False, False), "1e1e1e1e1e1e": (False, True)}


# ── the texts and tools ──


@pytest.mark.asyncio
async def test_pod_host_ls_says_each_lanes_facts_and_counts_pods_only_where_they_run(two_lanes: FakeHosts105) -> None:
    text = await _tool("pod_host_ls")
    assert "aws_ec2 (AWS EC2; its hosts carry pods, billed)" in text
    assert "other_lane (Other lane; its hosts carry no pods, not billed)" in text
    lines = {ln.split()[0]: ln for ln in text.splitlines() if ln.startswith("  ") and ln.split()}
    assert "of 3 pods" in lines["a1b2c3d4e5f6"]
    assert "of 3 pods" not in lines["0f0f0f0f0f0f"] and "its lane carries no pods" in lines["0f0f0f0f0f0f"]


@pytest.mark.asyncio
async def test_a_failed_removal_says_it_may_bill_only_on_a_lane_that_bills(two_lanes: FakeHosts105) -> None:
    two_lanes.hosts = [
        _host("a1b2c3d4e5f6", status="done", removing=True, removal_failures=1, pods=[]),
        _host("0f0f0f0f0f0f", status="done", provider_id="other_lane", removing=True, removal_failures=1, pods=[]),
    ]
    text = await _tool("pod_host_ls")
    lines = {ln.split()[0]: ln for ln in text.splitlines() if ln.startswith("  ") and ln.split()}
    assert "may still bill" in lines["a1b2c3d4e5f6"]
    assert "may still bill" not in lines["0f0f0f0f0f0f"]


def test_the_pods_unsupported_text_names_no_lane() -> None:
    text = hosts_seam._TEXTS["pods_unsupported"]
    assert "aws_ec2" not in text and "pod_host_ls" not in text and "host list" in text


def test_the_host_tools_describe_the_providers_machine_not_one_cloud() -> None:
    tools = {t["name"]: t for t in json.loads((ROOT / "app.json").read_text())["agentTools"]["tools"]}
    rm = tools["pod_host_rm"]["description"]
    assert "AWS" not in rm and "what its launch made" in rm and "its provider confirms" in rm
    add = tools["pod_host_add"]
    assert "AWS" not in add["description"] and "a machine name" in add["inputSchema"]["properties"]["profile"]["description"]
    assert "AWS confirms" not in agent_tools.__loader__.get_source(agent_tools.__name__)


# ── a checkout with its own branch and remote names ──


def _git(*args: str, cwd: Path | None = None) -> str:
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout


@pytest.fixture
def _plain_git(monkeypatch: pytest.MonkeyPatch) -> None:
    """These tests read real repositories; a CI runner has no OS sandbox backend, so each
    command runs as the backend's runner would, with its git environment, unsandboxed."""

    async def run_cmd(cmd: list[str], *, cwd: Any = None, env: Any = None, timeout: int = 30, **_kw: Any) -> tuple[int, str, str]:
        full = {**os.environ, **runtime._GIT_ENV_NEUTRALIZERS, **(env or {})}
        p = await asyncio.to_thread(
            subprocess.run, cmd, cwd=cwd, env=full, capture_output=True, text=True, encoding="utf-8", timeout=timeout
        )
        return p.returncode, p.stdout, p.stderr

    monkeypatch.setattr(runtime, "_run_cmd", run_cmd)


@pytest.fixture
def trunk_on_upstream(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, _plain_git: None) -> Path:
    """A checkout on ``trunk`` whose only remote is ``upstream`` and whose base tracks nothing."""
    monkeypatch.setattr(runtime, "_GIT_ENV_NEUTRALIZERS", {**runtime._GIT_ENV_NEUTRALIZERS, "GIT_ALLOW_PROTOCOL": "https:ssh:file"})
    bare = tmp_path / "remote.git"
    _git("init", "-q", "--bare", "-b", "trunk", str(bare))
    repo = tmp_path / "checkout"
    _git("init", "-q", "-b", "trunk", str(repo))
    _git("-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "one", cwd=repo)
    _git("remote", "add", "upstream", str(bare), cwd=repo)
    _git("push", "-q", "upstream", "trunk", cwd=repo)
    monkeypatch.setattr(repository, "_repo", lambda: str(repo))
    monkeypatch.setattr(repository, "BASE_BRANCH", "main")
    monkeypatch.setattr(repository, "_BASE_BRANCH_POSITIVE", False)
    monkeypatch.setattr(repository, "_UPSTREAM_REMOTE", None)
    return repo


@pytest.mark.asyncio
async def test_the_base_and_its_remote_are_the_checkouts_own_names(trunk_on_upstream: Path) -> None:
    assert subprocess.run(["git", "config", "branch.trunk.remote"], cwd=trunk_on_upstream).returncode != 0
    await repository._resolve_base_branch()
    assert (repository.BASE_BRANCH, repository._BASE_BRANCH_POSITIVE) == ("trunk", True)
    # Sync, Pull+Build, ahead/behind and the source pods all fetch from this one.
    assert await repository._upstream_remote() == "upstream"
    assert await repository._resolve_remote_for("trunk") == "upstream"
    assert await repository._resolve_base_snapshot() == ("trunk", True, "upstream")


@pytest.mark.asyncio
async def test_a_tracking_entry_and_origin_still_win(trunk_on_upstream: Path) -> None:
    _git("remote", "add", "origin", str(trunk_on_upstream.parent / "remote.git"), cwd=trunk_on_upstream)
    assert await repository._resolve_remote_for("trunk") == "origin"
    _git("config", "branch.trunk.remote", "upstream", cwd=trunk_on_upstream)
    assert await repository._resolve_remote_for("trunk") == "upstream"


@pytest.mark.asyncio
async def test_a_rebase_follows_the_checkouts_own_branch_and_remote(trunk_on_upstream: Path, monkeypatch) -> None:
    from backend import worktree_ops

    repo = trunk_on_upstream
    wt = repo.parent / "wt"
    _git("worktree", "add", "-q", "-b", "feat-x", str(wt), "trunk", cwd=repo)
    # Upstream moves on; the worktree rebases onto it.
    other = repo.parent / "other"
    _git("clone", "-q", "-b", "trunk", str(repo.parent / "remote.git"), str(other))
    _git("-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "two", cwd=other)
    _git("push", "-q", "origin", "trunk", cwd=other)
    calls: list[list[str]] = []
    real = repository._git

    async def _spy(path: str, *args: str, **kw: Any) -> str | None:
        calls.append(list(args))
        return await real(path, *args, **kw)

    monkeypatch.setattr(repository, "_git", _spy)
    result = await worktree_ops._rebase_locked({"path": str(wt), "name": "feat-x"})
    assert result.get("ok") is True, result
    assert ["fetch", "upstream", "trunk"] in calls
    assert _git("log", "-1", "--format=%s", "HEAD", cwd=wt).strip() == "two"


# ── no pull request data ──


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "url, owner_repo",
    [
        ("git@github.com:o/r.git", "o/r"),
        ("https://github.com/o/r", "o/r"),
        ("ssh://git@github.com/o/r.git", "o/r"),
        ("https://GitHub.com/o/r.git?access_token=x", "o/r"),
        ("ssh://git@code.example.com/team/r", None),
        ("https://git.example.com/o/r.git", None),
        ("/srv/git/r.git", None),
        ("git@github.com.example.com:o/r.git", None),
    ],
)
async def test_pull_requests_are_read_only_for_a_remote_on_github(url: str, owner_repo: str | None, monkeypatch) -> None:
    monkeypatch.setattr(repository, "_upstream_remote", AsyncMock(return_value="origin"))
    monkeypatch.setattr(repository, "_repo", lambda: "/tmp/checkout")
    monkeypatch.setattr(runtime, "_run_cmd", AsyncMock(return_value=(0, url + "\n", "")))
    assert await fleet_state._repo_owner_name() == owner_repo


# ── channels from the owner's own data, on a real repository ──


@pytest.fixture
def partner(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, _plain_git: None) -> dict[str, Any]:
    """A checkout with ``origin`` and a second remote ``partner`` carrying tags and a
    branch whose commits name an ``origin`` commit in a ``Vendors:`` trailer."""
    from backend import source_pods as sp

    monkeypatch.setattr(runtime, "_GIT_ENV_NEUTRALIZERS", {**runtime._GIT_ENV_NEUTRALIZERS, "GIT_ALLOW_PROTOCOL": "https:ssh:file"})
    ident = ["-c", "user.email=t@example.invalid", "-c", "user.name=t"]
    origin, part = tmp_path / "origin.git", tmp_path / "partner.git"
    for bare in (origin, part):
        _git("init", "-q", "--bare", "-b", "main", str(bare))
    repo = tmp_path / "checkout"
    _git("init", "-q", "-b", "main", str(repo))
    _git(*ident, "commit", "-q", "--allow-empty", "-m", "base", cwd=repo)
    base = _git("rev-parse", "HEAD", cwd=repo).strip()
    _git("remote", "add", "origin", str(origin), cwd=repo)
    _git("push", "-q", "origin", "main", cwd=repo)
    work = tmp_path / "partner-work"
    _git("init", "-q", "-b", "release", str(work))
    _git(*ident, "commit", "-q", "--allow-empty", "-m", "one", cwd=work)
    _git("tag", "beta-v1.0.0", cwd=work)
    _git(*ident, "commit", "-q", "--allow-empty", "-m", f"vendor it\n\nVendors: {base}", cwd=work)
    _git("tag", "beta-v1.1.0", cwd=work)
    _git("push", "-q", str(part), "release", "--tags", cwd=work)
    _git("remote", "add", "partner", str(part), cwd=repo)
    monkeypatch.setattr(repository, "_repo", lambda: str(repo))
    monkeypatch.setattr(repository, "_UPSTREAM_REMOTE", "origin")
    channels = [
        {"id": "partner-beta", "label": "Partner beta", "remote": "partner", "kind": "tag",
         "ref_pattern": "beta-v*", "order": "version"},
        {"id": "vendored", "label": "Vendored", "remote": "partner", "kind": "branch",
         "ref_pattern": "release", "order": "version", "pin_trailer": "Vendors", "pin_remote": "origin"},
        {"id": "nothing-yet", "label": "Nothing yet", "remote": "partner", "kind": "tag",
         "ref_pattern": "gamma-v*", "order": "version"},
        {"id": "Bad Id", "label": "x", "remote": "partner", "kind": "tag", "ref_pattern": "x*", "order": "version"},
    ]
    monkeypatch.setattr(repository, "_load_dev_fleet_cfg", lambda: {"channels": channels})

    async def _local_git(args: list[str], cwd: str) -> subprocess.CompletedProcess:
        # The strict-tier local step, as plain git: this test process may itself run in
        # a sandbox that refuses a stricter child. Remote reads still go through runtime.
        return subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True)

    monkeypatch.setattr(sp, "_git", _local_git)
    return {"sp": sp, "repo": str(repo), "base": base, "beta": _git("rev-parse", "beta-v1.1.0^{commit}", cwd=work).strip()}


@pytest.mark.asyncio
async def test_an_owners_channel_on_a_configured_remote_resolves_from_its_refs(partner: dict) -> None:
    sp = partner["sp"]
    got = await sp.resolve(sp.parse_source("channel:partner-beta"), repo=partner["repo"], mode="standard")
    assert (got.remote, got.ref, got.oid, got.label) == ("partner", "refs/tags/beta-v1.1.0", partner["beta"], "Partner beta 1.1.0")


@pytest.mark.asyncio
async def test_a_pinned_channel_resolves_to_the_commit_its_trailer_names(partner: dict) -> None:
    sp = partner["sp"]
    got = await sp.resolve(sp.parse_source("channel:vendored"), repo=partner["repo"], mode="standard")
    assert (got.remote, got.oid) == ("origin", partner["base"])


@pytest.mark.asyncio
async def test_a_channel_that_resolves_to_nothing_says_so_in_one_line(partner: dict, monkeypatch) -> None:
    sp = partner["sp"]
    with pytest.raises(sp.SourceError) as err:
        await sp.resolve(sp.parse_source("channel:nothing-yet"), repo=partner["repo"], mode="standard")
    assert err.value.code == "not_advertised"
    assert err.value.text == "Channel Nothing yet lists no version on partner."

    async def _none(*_a: Any, **_k: Any) -> dict:
        return {}

    monkeypatch.setattr(sp, "_nightly_row", _none)
    monkeypatch.setattr(sp, "_existing", _none)
    listing = await sp.list_sources(with_prs=False)
    rows = {c["id"]: c for c in listing["channels"]}
    assert rows["nothing-yet"]["versions"] == []
    assert rows["nothing-yet"]["error"] == "Channel Nothing yet lists no version on partner."
    assert rows["partner-beta"]["versions"] == ["1.1.0", "1.0.0"] and rows["partner-beta"]["error"] == ""
    # An entry that cannot be read is skipped with one line naming it.
    assert listing["channel_problems"] == ["channel 4: id must be lower-case letters, digits and -, unique"]
    assert "\n" not in listing["channel_problems"][0]
