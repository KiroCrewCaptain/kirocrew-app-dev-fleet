"""A pod from any source in one step (``source_pods``), its page routes and its tools.

Three layers:

* **Pure rules**: the source spelling, ref names as data, the derived worktree names,
  the fork rule, the fast-forward rule, the configured channels.
* **Resolve and the chain**, over fakes of the git layer: what each source resolves to on
  the remote, the nightly found through the feed (or the workflow run), each step's
  stop, the update path and its refusals, the remote host, one chain at a time, the
  audit rows.
* **Real git**, for the worktree itself: added at the commit, its record written in the
  git admin folder, moved fast-forward only, refused when it has local changes.
"""

from __future__ import annotations

import asyncio
import json
import shutil
import subprocess
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

import pytest
from kiro_crew.testing.wait import async_wait_until
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from backend import agent_tools, gateway_source_routes, hosts_seam, repository, runtime
from backend import source_pods as sp

A = "a" * 40
B = "b" * 40
#: The chain's own read of the running pods, before a fixture stands in for it.
_REAL_RUNNING = sp._running
C = "c" * 40
D = "d" * 40
E = "e" * 40

requires_git = pytest.mark.skipif(shutil.which("git") is None, reason="git not available")


# ── the source spelling ──


@pytest.mark.parametrize(
    "text,kind,value",
    [
        ("main", "main", ""),
        ("nightly", "nightly", ""),
        ("stable", "stable", ""),
        ("insider", "insider", ""),
        ("lts", "lts", ""),
        ("stable:0.16.1", "stable", "0.16.1"),
        ("stable:v0.16.1", "stable", "0.16.1"),
        ("lts:0.3.0", "lts", "0.3.0"),
        ("lts:lts-v0.3.0", "lts", "0.3.0"),
        ("insider:0.17.0-rc.3", "insider", "0.17.0-rc.3"),
        ("insider:0.9.0-insider.4", "insider", "0.9.0-insider.4"),
        ("insider:0.16.1", "insider", "0.16.1"),
        ("branch:feat/x", "branch", "feat/x"),
        ("feat/x", "branch", "feat/x"),
        ("pr:12", "pr", "12"),
        ("#12", "pr", "12"),
        ("12", "pr", "12"),
        ("commit:ABCDEF1", "commit", "abcdef1"),
        ("channel:partner-beta", "channel", "partner-beta"),
    ],
)
def test_each_source_kind_parses(text: str, kind: str, value: str) -> None:
    got = sp.parse_source(text)
    assert (got.kind, got.value) == (kind, value)


def test_a_channel_takes_a_version() -> None:
    got = sp.parse_source("channel:partner-beta:2.1.0")
    assert (got.value, got.version, got.spelling) == ("partner-beta", "2.1.0", "channel:partner-beta:2.1.0")


@pytest.mark.parametrize(
    "text",
    ["", "   ", 7, None, "-x", "branch:-x", "a..b", "branch:a..b", "x@{1}", "x.lock", "feat/.hidden",
     "a b", "a~1", "a^", "a:b:c", "stable:1.2", "insider:1.2.3-RC.1", "pr:0", "pr:-1", "commit:xyz",
     "channel:UPPER", "nope:thing", "x" * 300, "/abs", "trailing/", "dot."],
)
def test_a_bad_source_is_refused(text: object) -> None:
    with pytest.raises(sp.SourceError) as err:
        sp.parse_source(text)
    assert err.value.code in ("invalid_source", "invalid_ref")


@pytest.mark.parametrize(
    "name,ok",
    [("feat/a-b_c.d", True), ("-rf", False), ("a..b", False), ("@", False), ("a@{b", False),
     ("a.lock", False), ("a/.b", False), ("a//b", False), ("a\\b", False), ("a\x7fb", False),
     ("a*", False), ("a?", False), ("a[", False), ("x" * 201, False), ("", False)],
)
def test_ref_names_are_data(name: str, ok: bool) -> None:
    assert sp.valid_ref_part(name) is ok


def test_the_spelling_round_trips() -> None:
    for text in ("main", "nightly", "stable", "lts", "insider", "stable:0.16.1", "pr:3", "branch:a/b",
                 "commit:" + A, "channel:x:1.0"):
        assert sp.parse_source(sp.parse_source(text).spelling).spelling == sp.parse_source(text).spelling


# ── names ──


@pytest.mark.parametrize(
    "source,name",
    [
        (sp.Source("pr", "42"), "pr-42"),
        (sp.Source("stable", "0.16.1"), "stable-0-16-1"),
        (sp.Source("insider", "0.17.0-rc.3"), "insider-0-17-0-rc-3"),
        (sp.Source("lts", "0.3.0"), "lts-0-3-0"),
        (sp.Source("main"), "main-head"),
        (sp.Source("nightly"), "nightly"),
        (sp.Source("commit", A), "commit-" + A[:12]),
        (sp.Source("branch", "Feat/Some_Thing"), "feat-some-thing"),
        (sp.Source("channel", "partner-beta", "2.1.0"), "partner-beta-2-1-0"),
    ],
)
def test_every_derived_name_is_a_pod_name(source: sp.Source, name: str) -> None:
    got = sp.derive_name(source, A)
    assert got == name
    assert sp.POD_NAME_RE.fullmatch(got)


def test_a_taken_or_reserved_name_gets_a_suffix() -> None:
    taken = sp.derive_name(sp.Source("pr", "42"), A, {"pr-42"})
    assert taken.startswith("pr-42-") and len(taken) == len("pr-42-") + 4
    assert sp.derive_name(sp.Source("branch", "main"), A) != "main"
    assert sp.derive_name(sp.Source("branch", "release-channel-stable"), A).startswith("release-channel-stable-")
    long = sp.derive_name(sp.Source("branch", "x" * 120), A, {"x" * 40})
    assert sp.POD_NAME_RE.fullmatch(long) and len(long) <= 40


def test_a_name_with_no_letters_left_falls_back_to_the_commit() -> None:
    assert sp.derive_name(sp.Source("branch", "___"), A) == "src-" + A[:12]


# ── tags ──


@pytest.mark.parametrize(
    "tag,want",
    [("v0.16.1", ("stable", "0.16.1")), ("v0.17.0-rc.3", ("insider", "0.17.0-rc.3")),
     ("v0.9.0-insider.4", ("insider", "0.9.0-insider.4")), ("lts-v0.3.0", ("lts", "0.3.0")),
     ("lts-v0.3", None), ("v01.2.3", None), ("kiro-crew-ts-v1.0.0-preview.0", None), ("surfaces-poc-ref", None)],
)
def test_release_tags_are_classified(tag: str, want: Any) -> None:
    assert sp.classify_tag(tag) == want


def test_versions_sort_by_number_and_an_rc_before_its_release() -> None:
    vs = ["0.9.0", "0.10.0-rc.1", "0.10.0", "0.10.0-insider.5", "0.12.0-rc.10", "0.12.0-rc.9"]
    assert sorted(vs, key=sp._version_key) == [
        "0.9.0", "0.10.0-insider.5", "0.10.0-rc.1", "0.10.0", "0.12.0-rc.9", "0.12.0-rc.10",
    ]


def test_the_newest_insider_is_the_newest_across_candidates_and_releases() -> None:
    versions = {"stable": {"0.16.1": A}, "insider": {"0.16.1-rc.1": B, "0.16.0-rc.4": C}, "lts": {}}
    assert sp.newest("insider", versions) == "0.16.1"
    versions["insider"]["0.17.0-rc.3"] = D
    assert sp.newest("insider", versions) == "0.17.0-rc.3"
    assert sp.newest("stable", versions) == "0.16.1"
    assert sp.newest("lts", versions) == ""


def test_the_recent_lines_are_the_current_and_the_previous() -> None:
    versions = {"stable": {"0.15.0": A, "0.16.1": A, "0.9.0": A}, "insider": {"0.17.0-rc.1": A}, "lts": {}}
    assert sp.recent_lines(versions) == {(0, 17), (0, 16)}


# ── the fork rule and the fast-forward rule ──


def test_a_same_repository_pr_is_anyones() -> None:
    pr = sp.PullRequest(5, author="someone", cross_repository=False)
    assert sp.fork_refusal(pr, caller="agent") is None
    assert sp.fork_refusal(pr, caller="owner") is None


@pytest.mark.parametrize("cross", [True, None])
def test_a_fork_or_an_unknown_head_is_the_owners_after_a_confirm(cross: Any) -> None:
    pr = sp.PullRequest(5, author="stranger", cross_repository=cross)
    agent = sp.fork_refusal(pr, caller="agent", confirm_fork=5)
    assert agent is not None and agent.code == "fork_needs_owner"
    owner = sp.fork_refusal(pr, caller="owner")
    assert owner is not None and owner.code == "fork_needs_confirm"
    assert "stranger" in owner.text and "runs on this computer as you" in owner.text
    assert sp.fork_refusal(pr, caller="owner", confirm_fork=6, confirm_head=D, head=D) is not None
    assert sp.fork_refusal(pr, caller="owner", confirm_fork=5, confirm_head=D, head=D) is None
    assert sp.fork_refusal(pr, caller="owner", confirm_fork="5", confirm_head=D, head=D) is None


def test_a_yes_to_a_fork_names_the_commit_it_starts() -> None:
    pr = sp.PullRequest(5, author="stranger", cross_repository=True)
    codes = {
        "number only": sp.fork_refusal(pr, caller="owner", confirm_fork=5, head=D),
        "short head": sp.fork_refusal(pr, caller="owner", confirm_fork=5, confirm_head=D[:12], head=D),
        "head unread": sp.fork_refusal(pr, caller="owner", confirm_fork=5, confirm_head=D, head=""),
        "moved": sp.fork_refusal(pr, caller="owner", confirm_fork=5, confirm_head=C, head=D),
    }
    assert {k: v.code if v else None for k, v in codes.items()} == {
        "number only": "fork_head_unconfirmed", "short head": "fork_head_unconfirmed",
        "head unread": "fork_head_unknown", "moved": "fork_head_moved"}
    assert sp.fork_refusal(pr, caller="owner", confirm_fork=5, confirm_head=D.upper(), head=D) is None


@pytest.mark.parametrize(
    "kw,code",
    [
        ({"dirty": False, "at": A, "to": A, "is_ancestor": True}, "up_to_date"),
        ({"dirty": None, "at": A, "to": B, "is_ancestor": True}, "state_unknown"),
        ({"dirty": True, "at": A, "to": B, "is_ancestor": True}, "dirty"),
        ({"dirty": False, "at": A, "to": B, "is_ancestor": False}, "diverged"),
        ({"dirty": False, "at": A, "to": B, "is_ancestor": None}, "diverged"),
    ],
)
def test_each_fast_forward_refusal(kw: dict, code: str) -> None:
    got = sp.fast_forward_refusal(**kw)
    assert got is not None and got.code == code


def test_a_clean_ancestor_moves() -> None:
    assert sp.fast_forward_refusal(dirty=False, at=A, to=B, is_ancestor=True) is None


# ── configured channels ──

_GOOD = {"id": "partner-beta", "label": "Partner beta", "remote": "partner", "kind": "tag",
         "ref_pattern": "beta-v*", "order": "version"}


def test_a_good_channel_is_read() -> None:
    got, problems = sp.channels_from_config({"channels": [_GOOD]}, {"origin", "partner"})
    assert problems == []
    assert got == [sp.Channel("partner-beta", "Partner beta", "partner", "tag", "refs/tags/beta-v*", "version")]


def test_a_pinned_channel_names_its_trailer_and_its_remote() -> None:
    entry = {**_GOOD, "kind": "branch", "ref_pattern": "release", "order": "newest_commit",
             "pin_trailer": "git-subtree-split", "pin_remote": "origin"}
    got, problems = sp.channels_from_config({"channels": [entry]}, {"origin", "partner"})
    assert problems == [] and got[0].pattern == "refs/heads/release"
    assert (got[0].pin_trailer, got[0].pin_remote, got[0].order) == ("git-subtree-split", "origin", "newest_commit")


@pytest.mark.parametrize(
    "change,phrase",
    [
        ({"remote": "https://example.com/x.git"}, "remote must name a git remote"),
        ({"remote": "nowhere"}, "remote must name a git remote"),
        ({"id": "Bad Id"}, "id must be"),
        ({"id": "main"}, "built-in source"),
        ({"label": ""}, "label"),
        ({"label": "x" * 61}, "label"),
        ({"kind": "release"}, "kind must be"),
        ({"ref_pattern": "a*b*"}, "ref_pattern"),
        ({"ref_pattern": "../x"}, "ref_pattern"),
        ({"ref_pattern": "-x*"}, "ref_pattern"),
        ({"ref_pattern": ""}, "ref_pattern"),
        ({"order": "random"}, "order must be"),
        ({"pin_trailer": "git-subtree-split"}, "go together"),
        ({"pin_trailer": "bad key", "pin_remote": "origin"}, "pin_trailer must be"),
        ({"pin_trailer": "git-subtree-split", "pin_remote": "nowhere"}, "pin_remote must name"),
    ],
)
def test_an_invalid_channel_is_skipped_with_a_note(change: dict, phrase: str) -> None:
    got, problems = sp.channels_from_config({"channels": [{**_GOOD, **change}, _GOOD]}, {"origin", "partner"})
    assert [c.id for c in got] == ["partner-beta"]
    assert len(problems) == 1 and phrase in problems[0]


def test_channels_are_capped_and_a_non_list_is_a_note() -> None:
    many = [{**_GOOD, "id": f"c{i}"} for i in range(25)]
    got, problems = sp.channels_from_config({"channels": many}, {"partner"})
    assert len(got) == 20 and problems == ["only the first 20 channels are read"]
    assert sp.channels_from_config({"channels": "x"}, set()) == ([], ["dev_fleet.channels must be a list"])
    assert sp.channels_from_config({}, set()) == ([], [])
    assert sp.channels_from_config({"channels": [1]}, set())[1] == ["channel 1 is not an object"]


def test_a_pattern_match_is_the_starred_part() -> None:
    assert sp._pattern_match("refs/tags/beta-v*", "refs/tags/beta-v2.1.0") == "2.1.0"
    assert sp._pattern_match("refs/tags/beta-v*", "refs/tags/beta-v") is None
    assert sp._pattern_match("refs/tags/beta-v*", "refs/tags/other") is None
    assert sp._pattern_match("refs/heads/release", "refs/heads/release") == "release"


# ── resolve, over a fake remote ──


class Remote:
    """What ``git ls-remote`` advertises, by remote."""

    def __init__(self) -> None:
        self.refs: dict[str, dict[str, str]] = {
            "origin": {
                "refs/heads/main": A,
                "refs/heads/feat/x": B,
                "refs/tags/v0.16.1": C,
                "refs/tags/v0.17.0-rc.3": D,
                "refs/tags/v0.9.0": E,
                "refs/tags/lts-v0.3.0": E,
                "refs/pull/9/head": D,
            },
            "partner": {"refs/tags/beta-v2.0.0": B, "refs/tags/beta-v2.1.0": C, "refs/heads/release": D},
        }
        self.calls: list[tuple[str, list[str]]] = []

    async def ls(self, repo: str, remote: str, patterns: list[str], mode: str) -> dict[str, str]:
        self.calls.append((remote, list(patterns)))
        out = {}
        for ref, oid in self.refs.get(remote, {}).items():
            for pat in patterns:
                head, star, tail = pat.partition("*")
                if (star and ref.startswith(head) and ref.endswith(tail)) or ref == pat:
                    out[ref] = oid
        return out


@pytest.fixture
def remote(monkeypatch: pytest.MonkeyPatch) -> Remote:
    fake = Remote()

    async def _upstream() -> str:
        return "origin"

    async def _remotes(_repo: str) -> set[str]:
        return {"origin", "partner"}

    async def _check(_ref: str, _repo: str) -> None:
        return None

    monkeypatch.setattr(sp, "_ls_remote", fake.ls)
    monkeypatch.setattr(repository, "_upstream_remote", _upstream)
    monkeypatch.setattr(sp, "_remotes", _remotes)
    monkeypatch.setattr(sp, "_check_ref_format", _check)
    monkeypatch.setattr(repository, "_load_dev_fleet_cfg", lambda: {"channels": [_GOOD]})
    return fake


async def _resolve(text: str) -> sp.Resolved:
    return await sp.resolve(sp.parse_source(text), repo="/repo", mode="standard")


@pytest.mark.asyncio
async def test_main_is_its_newest_commit(remote: Remote) -> None:
    got = await _resolve("main")
    assert (got.ref, got.oid, got.branch) == ("refs/heads/main", A, "")


@pytest.mark.asyncio
async def test_stable_is_the_newest_bare_release(remote: Remote) -> None:
    got = await _resolve("stable")
    assert (got.source.spelling, got.ref, got.oid) == ("stable:0.16.1", "refs/tags/v0.16.1", C)
    old = await _resolve("stable:0.9.0")
    assert old.oid == E


@pytest.mark.asyncio
async def test_insider_is_the_newest_across_candidates_and_releases(remote: Remote) -> None:
    got = await _resolve("insider")
    assert (got.source.spelling, got.oid) == ("insider:0.17.0-rc.3", D)
    del remote.refs["origin"]["refs/tags/v0.17.0-rc.3"]
    newer_release = await _resolve("insider")
    assert newer_release.source.spelling == "stable:0.16.1"
    assert (await _resolve("insider:0.16.1")).source.spelling == "stable:0.16.1"


@pytest.mark.asyncio
async def test_lts_reads_its_own_tags(remote: Remote) -> None:
    got = await _resolve("lts")
    assert (got.ref, got.source.spelling) == ("refs/tags/lts-v0.3.0", "lts:0.3.0")


@pytest.mark.asyncio
async def test_an_unadvertised_version_is_refused(remote: Remote) -> None:
    with pytest.raises(sp.SourceError) as err:
        await _resolve("stable:0.1.0")
    assert err.value.code == "not_advertised"


@pytest.mark.asyncio
async def test_a_branch_is_tracked(remote: Remote) -> None:
    got = await _resolve("feat/x")
    assert (got.branch, got.ref, got.oid) == ("feat/x", "refs/heads/feat/x", B)
    assert (await _resolve("branch:main")).source.kind == "main"
    with pytest.raises(sp.SourceError) as err:
        await _resolve("branch:gone")
    assert err.value.code == "not_advertised"


@pytest.mark.asyncio
async def test_a_same_repository_pr_is_its_branch(remote: Remote, monkeypatch: pytest.MonkeyPatch) -> None:
    async def _pr(_n: str) -> sp.PullRequest:
        return sp.PullRequest(7, "Add x", "someone", "feat/x", B, False, "OPEN")

    monkeypatch.setattr(sp, "read_pr", _pr)
    got = await _resolve("pr:7")
    assert (got.branch, got.oid, got.owner_only, got.label) == ("feat/x", B, "", "#7 Add x")


@pytest.mark.asyncio
async def test_a_fork_pr_is_its_pull_ref_and_the_owners(remote: Remote, monkeypatch: pytest.MonkeyPatch) -> None:
    async def _pr(_n: str) -> sp.PullRequest:
        return sp.PullRequest(9, "Fork change", "stranger", "patch-1", D, True, "OPEN")

    monkeypatch.setattr(sp, "read_pr", _pr)
    got = await _resolve("#9")
    assert (got.ref, got.oid, got.owner_only, got.branch) == ("refs/pull/9/head", D, "fork", "")


@pytest.mark.asyncio
async def test_a_pr_whose_head_disagrees_is_a_provenance_mismatch(remote: Remote, monkeypatch) -> None:
    async def _pr(_n: str) -> sp.PullRequest:
        return sp.PullRequest(9, "x", "stranger", "patch-1", E, True, "OPEN")

    monkeypatch.setattr(sp, "read_pr", _pr)
    with pytest.raises(sp.SourceError) as err:
        await _resolve("pr:9")
    assert err.value.code == "provenance_mismatch"


@pytest.mark.asyncio
async def test_a_closed_pr_is_refused(remote: Remote, monkeypatch) -> None:
    async def _pr(_n: str) -> sp.PullRequest:
        return sp.PullRequest(9, "x", "someone", "feat/x", B, False, "MERGED")

    monkeypatch.setattr(sp, "read_pr", _pr)
    with pytest.raises(sp.SourceError) as err:
        await _resolve("pr:9")
    assert err.value.code == "pr_not_open"


@pytest.mark.asyncio
async def test_a_pr_gh_cannot_read_is_treated_as_a_fork(remote: Remote, monkeypatch) -> None:
    async def _pr(_n: str) -> None:
        return None

    monkeypatch.setattr(sp, "read_pr", _pr)
    got = await _resolve("pr:9")
    assert got.owner_only == "fork" and got.pr is not None and got.pr.cross_repository is None


@pytest.mark.asyncio
async def test_a_channel_on_another_remote_is_the_owners(remote: Remote) -> None:
    got = await _resolve("channel:partner-beta")
    assert (got.remote, got.ref, got.oid, got.owner_only) == ("partner", "refs/tags/beta-v2.1.0", C, "remote")
    assert got.label == "Partner beta 2.1.0"
    assert (await _resolve("channel:partner-beta:2.0.0")).oid == B
    with pytest.raises(sp.SourceError) as err:
        await _resolve("channel:nope")
    assert err.value.code == "unknown_channel"


@pytest.mark.asyncio
async def test_a_pinned_channel_resolves_to_the_vendored_commit(remote: Remote, monkeypatch) -> None:
    entry = {"id": "vendored", "label": "Vendored", "remote": "partner", "kind": "branch",
             "ref_pattern": "release", "order": "version", "pin_trailer": "git-subtree-split",
             "pin_remote": "origin"}
    monkeypatch.setattr(repository, "_load_dev_fleet_cfg", lambda: {"channels": [entry]})
    fetched: list[tuple[str, str]] = []

    async def _fetch(_repo: str, rem: str, ref: str, _mode: str) -> None:
        fetched.append((rem, ref))

    async def _verify(_repo: str, _oid: str) -> None:
        return None

    async def _git_ok(args: list[str], _cwd: str, _what: str) -> str:
        assert args[:2] == ["--no-replace-objects", "log"]
        assert "--format=%(trailers:key=git-subtree-split,valueonly,separator=%x20)" in args
        return f"\n\n{E}\n"

    monkeypatch.setattr(sp, "_fetch_one", _fetch)
    monkeypatch.setattr(sp, "_verify_fetched", _verify)
    monkeypatch.setattr(sp, "_git_ok", _git_ok)
    got = await _resolve("channel:vendored")
    assert fetched == [("partner", "refs/heads/release")]
    assert (got.remote, got.oid, got.fetch_ref, got.ref) == ("origin", E, E, "")
    assert got.label == "Vendored: this project at " + E[:7]
    assert got.owner_only == "remote"


@pytest.mark.asyncio
async def test_a_channel_in_commit_order_picks_the_newest_commit(remote: Remote, monkeypatch) -> None:
    entry = {**_GOOD, "order": "newest_commit"}
    monkeypatch.setattr(repository, "_load_dev_fleet_cfg", lambda: {"channels": [entry]})

    async def _fetch(*_a: Any) -> None:
        return None

    async def _git_ok(args: list[str], _cwd: str, _what: str) -> str:
        return {B: "2000", C: "1000"}[args[-2]]

    monkeypatch.setattr(sp, "_fetch_one", _fetch)
    monkeypatch.setattr(sp, "_git_ok", _git_ok)
    got = await _resolve("channel:partner-beta")
    assert got.source.version == "2.0.0" and got.oid == B


@pytest.mark.asyncio
async def test_a_commit_must_already_be_in_the_checkout(remote: Remote, monkeypatch) -> None:
    async def _git_ok(args: list[str], _cwd: str, _what: str) -> str:
        assert args[-1] == "abcdef1^{commit}" and "--end-of-options" in args
        return A + "\n"

    monkeypatch.setattr(sp, "_git_ok", _git_ok)
    got = await _resolve("commit:abcdef1")
    assert (got.oid, got.ref, got.source.spelling) == (A, "", "commit:" + A)


# ── the nightly ──


def test_the_feed_date_is_the_commit_time() -> None:
    assert sp.feed_commit_time({"pub_date": "1970-01-02T00:00:01Z"}) == 86401
    assert sp.feed_commit_time({"pub_date": "yesterday"}) is None
    assert sp.built_on("0.18.0.dev20261221060752") == "2026-12-21 06:07 UTC"
    assert sp.built_on("0.18.0", "x") == "x"


def _nightly(monkeypatch: pytest.MonkeyPatch, *, feed: Any, rev_list: str = "", gh: Any = None,
             on_main: bool = True) -> list[list[str]]:
    seen: list[list[str]] = []

    async def _feed() -> Any:
        return feed

    async def _gh() -> Any:
        return gh

    async def _fetch(*_a: Any) -> None:
        return None

    async def _verify(*_a: Any) -> None:
        return None

    async def _git_ok(args: list[str], _cwd: str, _what: str) -> str:
        seen.append(args)
        return rev_list

    async def _git_rc(args: list[str], _cwd: str) -> int:
        seen.append(args)
        return 0 if on_main else 1

    monkeypatch.setattr(sp, "_read_feed", _feed)
    monkeypatch.setattr(sp, "_nightly_from_gh", _gh)
    monkeypatch.setattr(sp, "_fetch_one", _fetch)
    monkeypatch.setattr(sp, "_verify_fetched", _verify)
    monkeypatch.setattr(sp, "_git_ok", _git_ok)
    monkeypatch.setattr(sp, "_git_rc", _git_rc)
    return seen


_FEED = {"pub_date": "1970-01-02T00:00:01Z", "version": "0.18.0.dev20261221060752"}


@pytest.mark.asyncio
async def test_the_nightly_is_the_one_main_commit_with_the_feeds_time(remote: Remote, monkeypatch) -> None:
    seen = _nightly(monkeypatch, feed=_FEED, rev_list=B + "\n")
    got = await _resolve("nightly")
    assert seen[0][:4] == ["--no-replace-objects", "rev-list", "--first-parent", "--max-age=86401"]
    assert "--min-age=86401" in seen[0] and A in seen[0]
    assert (got.oid, got.ref, got.fetch_ref) == (B, "", "refs/heads/main")
    assert got.label == f"nightly: main at {B[:7]}, built 2026-12-21 06:07 UTC"
    assert got.built == "2026-12-21 06:07 UTC"
    row = await sp._nightly_row("/repo", "standard")
    assert row["available"] is True and row["built"] == "2026-12-21 06:07 UTC" and row["commit"] == B[:12]


@pytest.mark.asyncio
@pytest.mark.parametrize("rev_list,phrase", [("", "No commit on main"), (f"{B}\n{C}\n", "2 commits on main")])
async def test_no_match_or_two_is_refused_with_the_reason(remote: Remote, monkeypatch, rev_list: str, phrase: str) -> None:
    _nightly(monkeypatch, feed=_FEED, rev_list=rev_list)
    with pytest.raises(sp.SourceError) as err:
        await _resolve("nightly")
    assert err.value.code == "nightly_unmatched" and phrase in err.value.text


@pytest.mark.asyncio
async def test_an_unreadable_feed_asks_the_workflow_run(remote: Remote, monkeypatch) -> None:
    _nightly(monkeypatch, feed=None, gh=(C, "2026-12-21 06:07 UTC"))
    got = await _resolve("nightly")
    assert got.oid == C and got.label.endswith("built 2026-12-21 06:07 UTC")


@pytest.mark.asyncio
async def test_a_workflow_run_off_main_is_refused(remote: Remote, monkeypatch) -> None:
    _nightly(monkeypatch, feed=None, gh=(C, ""), on_main=False)
    with pytest.raises(sp.SourceError) as err:
        await _resolve("nightly")
    assert err.value.code == "nightly_unmatched" and "not on main" in err.value.text


@pytest.mark.asyncio
async def test_no_feed_and_no_gh_says_so(remote: Remote, monkeypatch) -> None:
    _nightly(monkeypatch, feed=None, gh=None)
    with pytest.raises(sp.SourceError) as err:
        await _resolve("nightly")
    assert err.value.code == "nightly_unreadable" and "Start from main" in err.value.text


def test_the_feed_url_is_fixed_and_public() -> None:
    assert sp.NIGHTLY_FEED_URL == "https://updates.crew.kiro.dev/feed/nightly/latest-cli.json"


# ── the chain, over fakes ──


class Chain:
    def __init__(self) -> None:
        self.registered: list[dict] = [{"path": "/repo", "branch": "refs/heads/main", "head": A}]
        self.records: dict[str, dict] = {}
        self.fetched: list[tuple[str, str]] = []
        self.added: list[tuple[str, str, str]] = []
        self.ff: list[tuple[str, str, bool]] = []
        self.ff_raises: sp.SourceError | None = None
        self.running: set[str] = set()
        self.verbs: list[tuple[str, dict]] = []
        self.audit: list[tuple[str, str, str]] = []
        self.build_fails = False
        self.up_code = ""
        self.gate = asyncio.Event()
        self.gate.set()
        #: What each status read of a pod on another host answers, in turn; the last stays.
        self.remote: list[dict] = [{"ok": True, "status": "up", "phase": "up", "in_flight": False, "_status": 200}]

    async def verb(self, verb: str, body: dict) -> dict:
        self.verbs.append((verb, dict(body)))
        if verb == "status":
            return dict(self.remote.pop(0) if len(self.remote) > 1 else self.remote[0])
        if verb == "provision":
            await self.gate.wait()
            return {"ok": True, "run_id": "r1", "_status": 200}
        if verb == "provision_status":
            if self.build_fails:
                return {"status": "done", "exit_code": 1, "output": ["boom"], "_status": 200}
            return {"status": "done", "exit_code": 0, "_status": 200}
        if verb == "up" and self.up_code:
            return {"ok": True, "port": 9123, "code": self.up_code, "_status": 200}
        return {"ok": True, "port": 9123, "_status": 200}


@pytest.fixture
def chain(remote: Remote, monkeypatch: pytest.MonkeyPatch) -> Chain:
    c = Chain()
    sp._JOBS.clear()
    monkeypatch.setattr(sp, "_PROVISION_POLL_SECS", 0.0)
    monkeypatch.setattr(repository, "_repo", lambda: "/repo")

    async def _tier() -> str:
        return "standard"

    async def _fetch(_repo: str, rem: str, ref: str, _mode: str) -> None:
        c.fetched.append((rem, ref))

    async def _noop(*_a: Any, **_k: Any) -> None:
        return None

    async def _registered(_repo: str) -> list[dict]:
        return list(c.registered)

    async def _record(path: str) -> dict | None:
        return dict(c.records[path]) if path in c.records else None

    async def _write(path: str, record: dict) -> None:
        c.records[path] = dict(record)

    async def _add(_repo: str, resolved: sp.Resolved, name: str) -> str:
        c.added.append((name, resolved.oid, resolved.branch))
        c.records[f"/repo/.worktrees/{name}"] = {"source": resolved.source.spelling, "ref": resolved.ref,
                                                 "oid": resolved.oid}
        return f"/repo/.worktrees/{name}"

    async def _ff(path: str, oid: str, *, branch_mode: bool) -> None:
        c.ff.append((path, oid, branch_mode))
        if c.ff_raises is not None:
            raise c.ff_raises

    async def _running(name: str) -> bool:
        return name in c.running

    monkeypatch.setattr(sp, "_network_tier", _tier)
    monkeypatch.setattr(sp, "_fetch_one", _fetch)
    monkeypatch.setattr(sp, "_verify_fetched", _noop)
    monkeypatch.setattr(sp, "_preflight", _noop)
    monkeypatch.setattr(sp, "_registered", _registered)
    monkeypatch.setattr(sp, "read_record", _record)
    monkeypatch.setattr(sp, "_write_record", _write)
    monkeypatch.setattr(sp, "_add_worktree", _add)
    monkeypatch.setattr(sp, "fast_forward", _ff)
    monkeypatch.setattr(sp, "_running", _running)
    monkeypatch.setattr(sp, "_audit", lambda op, outcome, target, error="": c.audit.append((op, outcome, target)))
    monkeypatch.setattr(repository, "_same_path", lambda a, b: a == b)
    return c


async def _finish(c: Chain, text: str, **kw: Any) -> dict:
    j = await sp.start(text, verbs=c.verb, **kw)
    # Waits on the job's state with a time bound, never a count of loop turns: a step
    # that runs in a thread takes as long as the machine is busy.
    await async_wait_until(lambda: j.status != "running", describe=lambda: j.view())
    return j.view()


def _steps(view: dict) -> dict[str, str]:
    return {s["key"]: s["state"] for s in view["steps"]}


@pytest.mark.asyncio
async def test_a_branch_goes_all_the_way_to_a_running_pod(chain: Chain) -> None:
    view = await _finish(chain, "branch:feat/x")
    assert view["status"] == "done", view
    assert _steps(view) == {"resolve": "done", "fetch": "done", "worktree": "done", "build": "done", "start": "done"}
    assert chain.fetched == [("origin", "refs/heads/feat/x")]
    assert chain.added == [("feat-x", B, "feat/x")]
    assert [v for v, _ in chain.verbs] == ["provision", "provision_status", "up"]
    assert view["name"] == "feat-x" and view["port"] == 9123 and view["commit"] == B[:12]
    assert [a[0] for a in chain.audit] == ["dev_fleet_source_fetch", "dev_fleet_source_worktree"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "stop,verbs,steps",
    [
        ("worktree", [], {"build": "skipped", "start": "skipped"}),
        ("build", ["provision", "provision_status"], {"build": "done", "start": "skipped"}),
    ],
)
async def test_each_step_can_stop_there(chain: Chain, stop: str, verbs: list, steps: dict) -> None:
    view = await _finish(chain, "stable", stop_after=stop)
    assert view["status"] == "done"
    assert [v for v, _ in chain.verbs] == verbs
    assert {k: _steps(view)[k] for k in steps} == steps
    assert chain.added[0][0] == "stable-0-16-1"


@pytest.mark.asyncio
async def test_a_source_with_a_worktree_is_updated_and_its_pod_restarted(chain: Chain, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(runtime, "IS_WINDOWS", False)  # ``restart`` is not a Windows verb
    chain.registered.append({"path": "/repo/.worktrees/feat-x", "branch": "refs/heads/feat/x", "head": A})
    chain.running.add("feat-x")
    view = await _finish(chain, "feat/x")
    assert view["status"] == "done" and view["updated"] is True
    assert chain.ff == [("/repo/.worktrees/feat-x", B, True)] and chain.added == []
    assert [v for v, _ in chain.verbs] == ["provision", "provision_status", "restart"]
    assert ("dev_fleet_source_update", "success", f"feat-x {B[:12]}") in chain.audit


@pytest.mark.asyncio
async def test_main_follows_one_worktree_by_its_record(chain: Chain) -> None:
    chain.registered.append({"path": "/repo/.worktrees/main-head", "branch": "", "head": E})
    chain.records["/repo/.worktrees/main-head"] = {"source": "main", "ref": "refs/heads/main"}
    view = await _finish(chain, "main", stop_after="worktree")
    assert view["name"] == "main-head" and chain.ff == [("/repo/.worktrees/main-head", A, False)]


@pytest.mark.asyncio
async def test_an_up_to_date_worktree_skips_the_build_and_a_running_pod(chain: Chain) -> None:
    chain.registered.append({"path": "/repo/.worktrees/feat-x", "branch": "refs/heads/feat/x", "head": B})
    chain.records["/repo/.worktrees/feat-x"] = {"source": "branch:feat/x", "ref": "refs/heads/feat/x",
                                                "built": B, "booted": B}
    chain.ff_raises = sp.SourceError("up_to_date", "The worktree is already at the source's newest commit.")
    chain.running.add("feat-x")
    view = await _finish(chain, "feat/x")
    assert view["status"] == "done" and chain.verbs == []
    assert _steps(view)["build"] == "skipped" and _steps(view)["start"] == "skipped"
    assert "already at" in view["detail"]


def _current_at_b(chain: Chain, **marks: str) -> str:
    """A worktree of feat/x already at its newest commit, with the record's *marks*."""
    path = "/repo/.worktrees/feat-x"
    chain.registered.append({"path": path, "branch": "refs/heads/feat/x", "head": B})
    chain.records[path] = {"source": "branch:feat/x", "ref": "refs/heads/feat/x", **marks}
    chain.ff_raises = sp.SourceError("up_to_date", "The worktree is already at the source's newest commit.")
    return path


@pytest.mark.asyncio
async def test_a_worktree_at_the_commit_whose_build_failed_is_built_again(chain: Chain) -> None:
    path = _current_at_b(chain)
    chain.build_fails = True
    failed = await _finish(chain, "feat/x")
    assert failed["code"] == "build_failed" and "built" not in chain.records[path]
    chain.build_fails = False
    chain.verbs.clear()
    view = await _finish(chain, "feat/x", stop_after="build")
    assert view["status"] == "done" and _steps(view)["build"] == "done"
    assert [v for v, _ in chain.verbs] == ["provision", "provision_status"]
    assert chain.records[path]["built"] == B


@pytest.mark.asyncio
async def test_a_worktree_a_run_stopped_after_is_built_and_started_next_time(chain: Chain) -> None:
    first = await _finish(chain, "feat/x", stop_after="worktree")
    assert first["status"] == "done" and chain.verbs == []
    path = "/repo/.worktrees/feat-x"
    chain.registered.append({"path": path, "branch": "refs/heads/feat/x", "head": B})
    chain.ff_raises = sp.SourceError("up_to_date", "The worktree is already at the source's newest commit.")
    view = await _finish(chain, "feat/x")
    assert view["status"] == "done" and _steps(view)["build"] == "done" and _steps(view)["start"] == "done"
    assert [v for v, _ in chain.verbs] == ["provision", "provision_status", "up"]
    assert (chain.records[path]["built"], chain.records[path]["booted"]) == (B, B)


@pytest.mark.asyncio
async def test_a_pod_still_on_an_older_commit_is_restarted(chain: Chain, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(runtime, "IS_WINDOWS", False)  # ``restart`` is not a Windows verb
    path = _current_at_b(chain, built=B, booted=A)
    chain.running.add("feat-x")
    view = await _finish(chain, "feat/x")
    assert view["status"] == "done" and _steps(view)["build"] == "skipped" and _steps(view)["start"] == "done"
    assert [v for v, _ in chain.verbs] == ["restart"] and chain.records[path]["booted"] == B


@pytest.mark.asyncio
@pytest.mark.parametrize("yes", [None, "true", 1])
async def test_on_windows_a_running_pod_is_not_touched_without_the_yes(
    chain: Chain, monkeypatch: pytest.MonkeyPatch, yes: object,
) -> None:
    """A Windows pod cannot restart: its update deletes its data, which needs a yes that is one."""
    path = _current_at_b(chain, built=B, booted=A)
    chain.running.add("feat-x")
    monkeypatch.setattr(runtime, "IS_WINDOWS", True)
    view = await _finish(chain, "feat/x", confirm_reset=yes)
    assert view["status"] == "failed" and view["code"] == sp.RESET_NEEDS_YES, view
    assert "deletes its data" in view["error"]
    assert chain.verbs == [] and chain.records[path]["booted"] == A


@pytest.mark.asyncio
async def test_on_windows_the_yes_stops_the_pod_and_starts_it(chain: Chain, monkeypatch: pytest.MonkeyPatch) -> None:
    path = _current_at_b(chain, built=B, booted=A)
    chain.running.add("feat-x")
    monkeypatch.setattr(runtime, "IS_WINDOWS", True)
    view = await _finish(chain, "feat/x", confirm_reset=True)
    assert view["status"] == "done" and _steps(view)["start"] == "done", view
    assert [v for v, _ in chain.verbs] == ["reset"] and chain.records[path]["booted"] == B


@pytest.mark.asyncio
async def test_the_reset_verb_is_the_owners_restart_button(monkeypatch: pytest.MonkeyPatch) -> None:
    """It checks that a start is allowed BEFORE the stop that deletes the pod's data."""
    from backend import agent_pod_api

    button = AsyncMock(return_value=web.json_response({"ok": True}))
    monkeypatch.setattr(agent_pod_api, "page_pod_restart_response", button)
    assert (await sp._default_verbs("reset", {"worktree": "feat-x"}))["ok"] is True
    button.assert_awaited_once_with({"worktree": "feat-x"})


@pytest.mark.asyncio
@pytest.mark.parametrize("code", ["already_running", "recorded_for_next_boot"])
async def test_a_pod_up_left_running_is_not_marked_booted(
    chain: Chain, monkeypatch: pytest.MonkeyPatch, code: str,
) -> None:
    """``pod ls`` fails, so the chain uses ``up``; the pod runs on, still on the older commit."""
    from backend import pod_cli

    async def _no_listing() -> Any:
        raise RuntimeError("pod ls failed")

    path = _current_at_b(chain, built=B, booted=A)
    monkeypatch.setattr(sp, "_running", _REAL_RUNNING)
    monkeypatch.setattr(pod_cli, "listing", _no_listing)
    chain.up_code = code
    view = await _finish(chain, "feat/x")
    assert view["status"] == "done" and [v for v, _ in chain.verbs] == ["up"]
    assert chain.records[path]["booted"] == A


@pytest.mark.asyncio
@pytest.mark.parametrize("code", ["dirty", "diverged", "state_unknown"])
async def test_a_worktree_that_cannot_fast_forward_is_left_alone(chain: Chain, code: str) -> None:
    chain.registered.append({"path": "/repo/.worktrees/feat-x", "branch": "refs/heads/feat/x", "head": A})
    chain.ff_raises = sp.SourceError(code, f"refused: {code}")
    view = await _finish(chain, "feat/x")
    assert view["status"] == "failed" and view["code"] == code
    assert _steps(view)["worktree"] == "failed" and chain.verbs == []
    assert chain.audit[-1][:2] == ("dev_fleet_source_worktree", "denied")


@pytest.mark.asyncio
async def test_a_remote_host_builds_there(chain: Chain, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(hosts_seam, "pod_host_refusal", lambda _h: None)
    view = await _finish(chain, "feat/x", host="0f0f0f0f0f0f")
    assert view["status"] == "done" and view["host"] == "0f0f0f0f0f0f"
    assert _steps(view)["build"] == "skipped"
    assert chain.verbs == [
        ("up", {"worktree": "feat-x", "host": "0f0f0f0f0f0f"}),
        ("status", {"worktree": "feat-x", "host": "0f0f0f0f0f0f"}),
    ]


_STARTING = {"ok": True, "status": "down", "phase": "provisioning", "in_flight": True, "_status": 200}


@pytest.mark.asyncio
async def test_a_remote_start_is_starting_until_the_pod_answers(chain: Chain, monkeypatch: pytest.MonkeyPatch) -> None:
    """Sending the start is not the pod being up: the step stays active while the host builds."""
    monkeypatch.setattr(hosts_seam, "pod_host_refusal", lambda _h: None)
    monkeypatch.setattr(sp, "_PROVISION_POLL_SECS", 0.0)
    chain.remote = [dict(_STARTING), {"ok": False, "error": "no answer", "_status": 502}, dict(_STARTING),
                    {"ok": True, "status": "up", "phase": "up", "in_flight": False, "port": 7400, "_status": 200}]
    seen: list[str] = []
    real = chain.verb

    async def _verb(verb: str, body: dict) -> dict:
        if verb == "status":
            seen.append(_steps(sp._JOBS[next(iter(sp._JOBS))].view())["start"] + "/" + sp._JOBS[next(iter(sp._JOBS))].status)
        return await real(verb, body)

    chain.verb = _verb  # type: ignore[method-assign]
    view = await _finish(chain, "feat/x", host="0f0f0f0f0f0f")
    assert seen and set(seen) == {"active/running"}
    assert view["status"] == "done" and _steps(view)["start"] == "done" and view["port"] == 7400
    assert [v for v, _b in chain.verbs].count("status") == 4


@pytest.mark.asyncio
async def test_a_failed_build_on_the_host_fails_the_start(chain: Chain, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(hosts_seam, "pod_host_refusal", lambda _h: None)
    chain.remote = [dict(_STARTING), {"ok": True, "status": "failed", "phase": "failed", "failed": True,
                                      "error": "The build failed: npm ERR", "_status": 200}]
    view = await _finish(chain, "feat/x", host="0f0f0f0f0f0f")
    assert view["status"] == "failed" and _steps(view)["start"] == "failed"
    assert view["code"] == "start_failed" and "npm ERR" in view["error"]


@pytest.mark.asyncio
async def test_a_host_that_never_answers_leaves_the_start_unconfirmed(chain: Chain, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(hosts_seam, "pod_host_refusal", lambda _h: None)
    chain.remote = [{"ok": False, "error": "no answer", "_status": 502}]
    view = await _finish(chain, "feat/x", host="0f0f0f0f0f0f")
    assert view["status"] == "failed" and view["code"] == "start_unconfirmed"


@pytest.mark.asyncio
async def test_a_host_the_seam_refuses_is_refused_before_anything_runs(chain: Chain) -> None:
    with pytest.raises(sp.SourceError) as err:
        await sp.start("main", host=7, verbs=chain.verb)
    assert err.value.code == "invalid_host" and sp._JOBS == {}


@pytest.mark.asyncio
async def test_one_chain_at_a_time(chain: Chain) -> None:
    chain.gate.clear()
    first = await sp.start("feat/x", verbs=chain.verb)
    await async_wait_until(lambda: bool(chain.verbs), describe=lambda: "the chain never reached a pod verb")
    with pytest.raises(sp.SourceError) as err:
        await sp.start("main", verbs=chain.verb)
    assert err.value.code == "chain_busy"
    chain.gate.set()
    await async_wait_until(lambda: first.status != "running", describe=lambda: first.view())
    assert first.status == "done"


@pytest.mark.asyncio
async def test_a_failed_build_stops_the_chain(chain: Chain) -> None:
    chain.build_fails = True
    view = await _finish(chain, "feat/x")
    assert view["status"] == "failed" and view["code"] == "build_failed" and "boom" in view["error"]
    assert _steps(view)["start"] == "pending"


@pytest.mark.asyncio
async def test_an_agent_is_refused_a_fork_and_the_owner_needs_the_confirm(chain: Chain, monkeypatch) -> None:
    async def _pr(_n: str) -> sp.PullRequest:
        return sp.PullRequest(9, "Fork change", "stranger", "patch-1", D, True, "OPEN")

    monkeypatch.setattr(sp, "read_pr", _pr)
    agent = await _finish(chain, "pr:9", caller="agent", confirm_fork=9)
    assert agent["code"] == "fork_needs_owner" and chain.fetched == []
    owner = await _finish(chain, "pr:9", caller="owner")
    assert owner["code"] == "fork_needs_confirm" and chain.fetched == []
    number_only = await _finish(chain, "pr:9", caller="owner", confirm_fork=9, stop_after="worktree")
    assert number_only["code"] == "fork_head_unconfirmed" and chain.fetched == []
    ok = await _finish(chain, "pr:9", caller="owner", confirm_fork=9, confirm_head=D, stop_after="worktree")
    assert ok["status"] == "done" and chain.fetched == [("origin", "refs/pull/9/head")]
    assert chain.added == [("pr-9", D, "")]


@pytest.mark.asyncio
async def test_a_fork_whose_head_moved_before_the_pages_start_is_refused(chain: Chain, monkeypatch) -> None:
    async def _pr(_n: str) -> sp.PullRequest:
        return sp.PullRequest(9, "Fork change", "stranger", "patch-1", D, True, "OPEN")

    monkeypatch.setattr(sp, "read_pr", _pr)
    # The page showed C; the author pushed D before the owner pressed Start.
    moved = await _finish(chain, "pr:9", caller="owner", confirm_fork=9, confirm_head=C, stop_after="worktree")
    assert moved["status"] == "failed" and moved["code"] == "fork_head_moved"
    assert D[:12] in moved["error"] and C[:12] in moved["error"]
    assert chain.fetched == [] and chain.added == []


@pytest.mark.asyncio
async def test_an_agent_is_refused_a_channel_on_another_remote(chain: Chain) -> None:
    agent = await _finish(chain, "channel:partner-beta", caller="agent")
    assert agent["code"] == "channel_needs_owner" and chain.fetched == []
    owner = await _finish(chain, "channel:partner-beta", caller="owner", stop_after="worktree")
    assert owner["status"] == "done" and chain.fetched == [("partner", "refs/tags/beta-v2.1.0")]


@pytest.mark.asyncio
async def test_the_nightly_fetches_main_and_checks_out_its_commit(chain: Chain, monkeypatch) -> None:
    async def _feed() -> dict:
        return _FEED

    async def _git_ok(_args: list[str], _cwd: str, _what: str) -> str:
        return E + "\n"

    monkeypatch.setattr(sp, "_read_feed", _feed)
    monkeypatch.setattr(sp, "_git_ok", _git_ok)
    view = await _finish(chain, "nightly", stop_after="worktree")
    assert view["status"] == "done" and view["name"] == "nightly"
    assert chain.added == [("nightly", E, "")]
    assert ("origin", "refs/heads/main") in chain.fetched


@pytest.mark.asyncio
async def test_a_bad_request_is_refused_before_a_job(chain: Chain) -> None:
    for text, kw, code in (("a..b", {}, "invalid_ref"), ("main", {"stop_after": "deploy"}, "invalid_stop_after")):
        with pytest.raises(sp.SourceError) as err:
            await sp.start(text, verbs=chain.verb, **kw)
        assert err.value.code == code
    assert sp._JOBS == {}


# ── the list ──


@pytest.mark.asyncio
async def test_the_list_shows_recent_lines_and_counts_the_rest(chain: Chain, monkeypatch) -> None:
    async def _prs(limit: int = 100) -> list[sp.PullRequest]:
        return [sp.PullRequest(9, "Fork change", "stranger", "patch-1", D, True, "OPEN"),
                sp.PullRequest(7, "Add x", "someone", "feat/x", B, False, "OPEN")]

    async def _nightly_row(_repo: str, _mode: str) -> dict:
        return {"available": True, "label": "nightly: main at aaaaaaa", "commit": A[:12], "note": "", "code": ""}

    monkeypatch.setattr(sp, "open_prs", _prs)
    monkeypatch.setattr(sp, "_nightly_row", _nightly_row)
    chain.registered.append({"path": "/repo/.worktrees/feat-x", "branch": "refs/heads/feat/x", "head": B})
    chain.registered.append({"path": "/repo/.worktrees/stable-0-16-1", "branch": "", "head": C})
    chain.records["/repo/.worktrees/stable-0-16-1"] = {"source": "stable:0.16.1", "ref": "refs/tags/v0.16.1"}
    got = await sp.list_sources()
    assert got["existing"] == {"branch:feat/x": "feat-x", "stable:0.16.1": "stable-0-16-1"}
    assert [r["version"] for r in got["stable"]] == ["0.16.1"]
    assert [r["version"] for r in got["insider"]] == ["0.17.0-rc.3"]
    assert got["older"] == {"stable": 1, "insider": 0}
    assert got["insider_newest"] == "0.17.0-rc.3" and got["stable_newest"] == "0.16.1"
    assert [r["version"] for r in got["lts"]] == ["0.3.0"]
    assert got["branches"] == [{"name": "feat/x", "commit": B[:12]}]
    assert [(p["number"], p["fork"], p["commit"]) for p in got["prs"]] == [(9, True, D), (7, False, B)]
    assert got["channels"][0]["versions"] == ["2.1.0", "2.0.0"] and got["channels"][0]["owner_only"] is True
    assert got["note"] == sp.SOURCE_BUILD_NOTE


@pytest.mark.asyncio
async def test_moved_sources_name_the_worktrees_whose_ref_moved(chain: Chain) -> None:
    chain.registered.append({"path": "/repo/.worktrees/feat-x", "branch": "refs/heads/feat/x", "head": A})
    chain.records["/repo/.worktrees/feat-x"] = {"source": "branch:feat/x", "ref": "refs/heads/feat/x", "remote": "origin"}
    chain.registered.append({"path": "/repo/.worktrees/stable-0-16-1", "branch": "", "head": C})
    chain.records["/repo/.worktrees/stable-0-16-1"] = {"source": "stable:0.16.1", "ref": "refs/tags/v0.16.1",
                                                       "remote": "origin"}
    got = await sp.moved_sources()
    assert got == [{"name": "feat-x", "source": "branch:feat/x", "at": A[:12], "now": B[:12]}]


# ── the tools ──


@pytest.mark.asyncio
async def test_the_up_tool_answers_at_once_with_what_to_poll(chain: Chain, monkeypatch) -> None:
    chain.gate.clear()
    real = sp.start

    async def _start(*a: Any, **k: Any) -> sp.Job:
        assert k["caller"] == "agent"
        return await real(*a, verbs=chain.verb, **k)

    monkeypatch.setattr(sp, "start", _start)
    text = (await agent_tools.pod_source_up({"source": "feat/x"}))["text"]
    assert "running" in text and "Poll it with pod_source_status job_id=" in text
    job_id = text.split("job_id=")[1].split()[0]
    chain.gate.set()
    await async_wait_until(lambda: sp.job(job_id).status != "running", describe=lambda: sp.job(job_id).view())  # type: ignore[union-attr]
    done = (await agent_tools.pod_source_status({"job_id": job_id}))["text"]
    assert "Pod feat-x is up on port 9123" in done and sp.SOURCE_BUILD_NOTE in done
    assert "pod_api worktree=feat-x" in done


@pytest.mark.asyncio
async def test_the_tools_say_a_refusal_as_text(chain: Chain) -> None:
    text = (await agent_tools.pod_source_up({"source": "-rf"}))["text"]
    assert text.startswith("Error: pod source failed [invalid_ref]")
    gone = (await agent_tools.pod_source_status({"job_id": "nope"}))["text"]
    assert "[unknown_job]" in gone


@pytest.mark.asyncio
async def test_the_list_tool_names_every_spelling(chain: Chain, monkeypatch) -> None:
    async def _prs(limit: int = 100) -> list[sp.PullRequest]:
        return [sp.PullRequest(9, "Fork change", "stranger", "patch-1", D, True, "OPEN")]

    async def _nightly_row(_repo: str, _mode: str) -> dict:
        return {"available": False, "label": "", "commit": "", "note": "feed down", "code": "nightly_unreadable"}

    monkeypatch.setattr(sp, "open_prs", _prs)
    monkeypatch.setattr(sp, "_nightly_row", _nightly_row)
    text = (await agent_tools.pod_sources({}))["text"]
    for phrase in ("main  (", "nightly: not available now: feed down", "insider  (newest: 0.17.0-rc.3)",
                   "stable:0.16.1", "lts:0.3.0", "1 older stable", "branch:feat/x", "pr:9  Fork change (by stranger)",
                   "FORK", "channel:partner-beta", sp.SOURCE_BUILD_NOTE):
        assert phrase in text, phrase
    narrowed = (await agent_tools.pod_sources({"filter": "zzz"}))["text"]
    assert "branch:feat/x" not in narrowed


def test_the_source_tools_are_pod_tools_and_name_no_worktree() -> None:
    for name in ("pod_source_up", "pod_source_status", "pod_sources"):
        assert name in agent_tools._POD_TOOLS and name in agent_tools._NO_WORKTREE
    assert agent_tools._VERBS["pod_source_up"] == "pod source"


def test_the_up_tool_declares_the_spelling() -> None:
    root = Path(__file__).resolve().parents[1]
    tools = {t["name"]: t for t in json.loads((root / "app.json").read_text())["agentTools"]["tools"]}
    desc = tools["pod_source_up"]["description"]
    spelling = tools["pod_source_up"]["inputSchema"]["properties"]["source"]["description"]
    for phrase in ("main", "nightly", "lts", "stable:<x.y.z>", "pr:<n>", "commit:<oid>", "channel:<id>"):
        assert phrase in spelling, phrase
    assert "fork" in desc and "only after the owner says yes" in desc and "ask_owner=true" in desc
    assert tools["pod_source_up"]["inputSchema"]["required"] == ["source"]
    assert tools["pod_source_up"]["inputSchema"]["properties"]["stop_after"]["enum"] == ["worktree", "build", "start"]


# ── the page routes ──


def _page(principal_app: str | None) -> web.Application:
    @web.middleware
    async def _stamp(request: web.Request, handler: Any) -> Any:
        if principal_app is not None:
            request["app"] = principal_app
            request["user"] = "owner"
        return await handler(request)

    app = web.Application(middlewares=[_stamp])

    class _State:
        owner_id = "owner"

    app["state"] = _State()
    gateway_source_routes.register_routes(app)
    return app


@pytest.fixture
def page_ready(gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch, audit_rows: list) -> None:
    monkeypatch.setattr("kiro_crew.apps.manager.is_app_enabled", lambda name: name == "dev-fleet")

    async def _ready() -> None:
        return None

    monkeypatch.setattr(gateway_source_routes, "_ensure_repo", _ready)


async def _client(app: web.Application) -> TestClient:
    client = TestClient(TestServer(app))
    await client.start_server()
    return client


def test_the_hook_serves_the_source_routes() -> None:
    from backend import gateway_hooks

    mounted = {(r.method, r.path) for r in gateway_hooks.register_routes(None)}
    assert {("GET", "/source-list"), ("POST", "/source-pod"), ("GET", "/source-pod"),
            ("GET", "/source-moved")} <= mounted


@pytest.mark.asyncio
@pytest.mark.parametrize("method,path", [("GET", "source-list"), ("POST", "source-pod"),
                                         ("GET", "source-pod?id=x"), ("GET", "source-moved")])
async def test_an_app_token_is_refused_every_source_route(page_ready: None, method: str, path: str) -> None:
    client = await _client(_page("dev-fleet"))
    try:
        r = await client.request(method, f"/api/apps/dev-fleet/{path}", json={"source": "main"})
        assert r.status == 403
        assert (await r.json())["code"] == "forbidden"
    finally:
        await client.close()


@pytest.mark.asyncio
async def test_the_owner_starts_and_reads_a_job(page_ready: None, chain: Chain, monkeypatch, gateway_ctx: Any) -> None:
    from backend._host import OPTIONAL_SEAM_LEVELS

    real = sp.start
    seen: dict = {}
    real_gate = gateway_ctx.require_owner

    async def _gate(request: Any, operation: str, *, host_only: bool = False) -> Any:
        # A gateway with core's host-only gate: the owner passes it.
        return await real_gate(request, operation)

    monkeypatch.setattr(gateway_ctx, "require_owner", _gate, raising=False)
    monkeypatch.setattr(gateway_ctx, "sdk_level", max(OPTIONAL_SEAM_LEVELS["require_owner.host_only"], gateway_ctx.sdk_level), raising=False)

    async def _start(*a: Any, **k: Any) -> sp.Job:
        seen.update(k)
        return await real(*a, verbs=chain.verb, **k)

    monkeypatch.setattr(sp, "start", _start)
    client = await _client(_page(""))
    try:
        r = await client.post("/api/apps/dev-fleet/source-pod",
                              json={"source": "feat/x", "stop_after": "worktree", "confirm_fork": 3,
                                    "confirm_head": D, "confirm_reset": True})
        assert r.status == 200, await r.text()
        job = (await r.json())["job"]
        assert seen["caller"] == "owner" and seen["confirm_fork"] == 3 and seen["confirm_head"] == D
        assert seen["confirm_reset"] is True
        await async_wait_until(lambda: sp.job(job["id"]).status != "running", describe=lambda: sp.job(job["id"]).view())  # type: ignore[union-attr]
        read = await (await client.get(f"/api/apps/dev-fleet/source-pod?id={job['id']}")).json()
        assert read["job"]["status"] == "done" and read["job"]["name"] == "feat-x"
        bad = await client.post("/api/apps/dev-fleet/source-pod", json={"source": "a..b"})
        assert bad.status == 400 and (await bad.json())["code"] == "invalid_ref"
        missing = await client.get("/api/apps/dev-fleet/source-pod?id=nope")
        assert missing.status == 404
    finally:
        await client.close()


@pytest.mark.asyncio
async def test_the_page_reads_one_pull_request_the_list_does_not_hold(
    page_ready: None, chain: Chain, monkeypatch: pytest.MonkeyPatch
) -> None:
    asked: list[str] = []

    async def _read(number: str) -> sp.PullRequest | None:
        asked.append(number)
        return sp.PullRequest(1234, "Old fork", "stranger", "patch-1", D, True, "OPEN") if number == "1234" else None

    monkeypatch.setattr(sp, "read_pr", _read)
    client = await _client(_page(""))
    try:
        got = await (await client.get("/api/apps/dev-fleet/source-list?pr=1234")).json()
        assert got == {"ok": True, "pr": {"number": 1234, "title": "Old fork", "author": "stranger",
                                          "head": "patch-1", "commit": D, "fork": True}}
        # gh cannot answer: no row, and not a failure of the route.
        assert await (await client.get("/api/apps/dev-fleet/source-list?pr=5")).json() == {"ok": True, "pr": None}
        # Only a number reaches gh.
        bad = await client.get("/api/apps/dev-fleet/source-list?pr=--web")
        assert bad.status == 400 and (await bad.json())["code"] == "invalid_source"
    finally:
        await client.close()
    assert asked == ["1234", "5"]


# ── real git: the worktree itself ──


def _git(cwd: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-c", "core.hooksPath=/dev/null", *args], cwd=cwd, check=True, capture_output=True, text=True
    ).stdout


@pytest.fixture
def real_repo(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    repo = tmp_path / "repo"
    repo.mkdir()
    _git(repo, "init", "-q", "-b", "main")
    _git(repo, "config", "user.email", "dev@example.com")
    _git(repo, "config", "user.name", "Dev")
    (repo / "a.txt").write_text("one\n")
    _git(repo, "add", "a.txt")
    _git(repo, "commit", "-q", "-m", "one")

    async def _direct(args: list[str], cwd: str) -> Any:
        return await asyncio.to_thread(
            subprocess.run, ["git", "-c", "core.hooksPath=/dev/null", *args], cwd=cwd, capture_output=True, text=True
        )

    monkeypatch.setattr(sp, "_git", _direct)

    async def _dirty(path: str) -> bool:
        return bool(_git(Path(path), "status", "--porcelain").strip())

    monkeypatch.setattr(repository, "_real_dirty", _dirty)
    return repo


@requires_git
@pytest.mark.asyncio
async def test_a_detached_worktree_lands_on_the_commit_with_its_record(real_repo: Path) -> None:
    head = _git(real_repo, "rev-parse", "HEAD").strip()
    resolved = sp.Resolved(sp.Source("stable", "0.16.1"), "origin", "refs/tags/v0.16.1", head, label="v0.16.1")
    path = await sp._add_worktree(str(real_repo), resolved, "stable-0-16-1")
    assert path == str(real_repo / ".worktrees" / "stable-0-16-1")
    assert _git(Path(path), "rev-parse", "HEAD").strip() == head
    record = await sp.read_record(path)
    assert record is not None and record["source"] == "stable:0.16.1" and record["oid"] == head
    assert not (Path(path) / sp._RECORD).exists()  # kept in the git admin folder
    with pytest.raises(sp.SourceError) as err:
        await sp._add_worktree(str(real_repo), resolved, "stable-0-16-1")
    assert err.value.code == "path_exists"


@requires_git
@pytest.mark.asyncio
async def test_a_branch_worktree_tracks_its_remote_and_moves_fast_forward_only(real_repo: Path) -> None:
    one = _git(real_repo, "rev-parse", "HEAD").strip()
    resolved = sp.Resolved(sp.Source("branch", "feat/x"), "origin", "refs/heads/feat/x", one, branch="feat/x")
    path = await sp._add_worktree(str(real_repo), resolved, "feat-x")
    assert _git(real_repo, "config", "branch.feat/x.merge").strip() == "refs/heads/feat/x"
    assert _git(real_repo, "config", "branch.feat/x.remote").strip() == "origin"
    (real_repo / "a.txt").write_text("two\n")
    _git(real_repo, "commit", "-q", "-am", "two")
    two = _git(real_repo, "rev-parse", "HEAD").strip()
    with pytest.raises(sp.SourceError) as err:
        await sp.fast_forward(path, one, branch_mode=True)
    assert err.value.code == "up_to_date"
    (Path(path) / "a.txt").write_text("local\n")
    with pytest.raises(sp.SourceError) as err:
        await sp.fast_forward(path, two, branch_mode=True)
    assert err.value.code == "dirty"
    assert (Path(path) / "a.txt").read_text() == "local\n"
    _git(Path(path), "checkout", "--", "a.txt")
    await sp.fast_forward(path, two, branch_mode=True)
    assert _git(Path(path), "rev-parse", "HEAD").strip() == two


@requires_git
@pytest.mark.asyncio
async def test_a_diverged_worktree_is_refused(real_repo: Path) -> None:
    one = _git(real_repo, "rev-parse", "HEAD").strip()
    resolved = sp.Resolved(sp.Source("commit", one), "origin", "", one)
    path = await sp._add_worktree(str(real_repo), resolved, "commit-x")
    (Path(path) / "b.txt").write_text("own\n")
    _git(Path(path), "add", "b.txt")
    _git(Path(path), "commit", "-q", "-m", "own")
    (real_repo / "a.txt").write_text("two\n")
    _git(real_repo, "commit", "-q", "-am", "two")
    two = _git(real_repo, "rev-parse", "HEAD").strip()
    with pytest.raises(sp.SourceError) as err:
        await sp.fast_forward(path, two, branch_mode=False)
    assert err.value.code == "diverged"


@pytest.mark.asyncio
@pytest.mark.parametrize("level_ok", [True, False])
async def test_a_teammates_yes_to_a_fork_starts_nothing(
    page_ready: None, gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch, level_ok: bool
) -> None:
    """A stranger's fork runs here as the owner: only the machine owner's yes counts."""
    from backend._host import OPTIONAL_SEAM_LEVELS

    started: list = []

    async def _start(*a: Any, **k: Any) -> Any:
        started.append(k)
        raise sp.SourceError("x", "x")

    monkeypatch.setattr(sp, "start", _start)
    asked: list[bool] = []

    async def _gate(request: Any, operation: str, *, host_only: bool = False) -> Any:
        asked.append(host_only)
        if host_only:
            return web.json_response({"error": "owner authorization required", "code": "owner_only"}, status=403)
        return None

    level = OPTIONAL_SEAM_LEVELS["require_owner.host_only"]
    monkeypatch.setattr(gateway_ctx, "require_owner", _gate, raising=False)
    monkeypatch.setattr(gateway_ctx, "sdk_level", level if level_ok else level - 1, raising=False)
    client = await _client(_page(""))
    try:
        r = await client.post("/api/apps/dev-fleet/source-pod", json={"source": "pr:9", "confirm_fork": 9, "confirm_head": "9f" * 20})
        assert r.status == 403
        assert started == []
        assert asked == ([False, True] if level_ok else [False])
    finally:
        await client.close()


@requires_git
@pytest.mark.asyncio
async def test_a_release_published_as_an_annotated_tag_resolves_to_its_commit(
    real_repo: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A release tag is annotated: the remote advertises the tag object by name, and the
    commit only on the ``^{}`` line, which ``ls-remote`` lists for a pattern that matches it."""
    head = _git(real_repo, "rev-parse", "HEAD").strip()
    _git(real_repo, "tag", "-a", "-m", "release", "v0.16.1")
    _git(real_repo, "tag", "-a", "-m", "lts", "lts-v0.3.0")
    _git(real_repo, "tag", "-a", "-m", "candidate", "v0.17.0-rc.3")
    assert _git(real_repo, "rev-parse", "v0.16.1").strip() != head
    clone = tmp_path / "clone"
    _git(tmp_path, "clone", "-q", "--no-tags", str(real_repo), str(clone))

    async def _network(cmd: list[str], *, mode: str, timeout: int) -> tuple[int, str, str]:
        done = await asyncio.to_thread(subprocess.run, cmd, capture_output=True, text=True, timeout=timeout)
        return done.returncode, done.stdout, done.stderr

    async def _upstream() -> str:
        return "origin"

    monkeypatch.setattr(sp._rw(), "_run_network_git", _network)
    monkeypatch.setattr(repository, "_upstream_remote", _upstream)

    for text, ref in (
        ("stable:0.16.1", "refs/tags/v0.16.1"),
        ("insider:0.17.0-rc.3", "refs/tags/v0.17.0-rc.3"),
        ("lts:0.3.0", "refs/tags/lts-v0.3.0"),
        ("stable", "refs/tags/v0.16.1"),
    ):
        got = await sp.resolve(sp.parse_source(text), repo=str(clone), mode="standard")
        assert (got.ref, got.oid) == (ref, head), text
        await sp._fetch_one(str(clone), got.remote, got.ref, "standard")
        await sp._verify_fetched(str(clone), got.oid)

    # A channel's pattern may end after its ``*``, which the ``^{}`` line does not.
    found = await sp._ls_remote(str(clone), "origin", ["refs/tags/*-rc.3"], "standard")
    assert found == {"refs/tags/v0.17.0-rc.3": head}
