"""The owner chooses the checkout on the page, and agrees to fetch missing bases.

``checkout_resolution`` keeps both in this app's sealed record, which only the gateway
writes, through owner-only gateway routes (``gateway_checkout_routes``). Pinned here:

1. a choice is checked first: the folder exists, is a Kiro Crew checkout, is not inside
   Kiro Crew's data folder; a linked worktree names its main checkout; the gateway's own
   source may be chosen and is then the owner's explicit choice;
2. the order: the environment variable, then the choice, then ``dev_fleet.repo_path``;
3. only the owner's page session reaches the routes, never an app token;
4. a real second process (the gateway) changes the choice and this process, as the
   backend, follows it with no restart and drops what it cached for the old checkout; a
   run still going here keeps the old checkout until it ends;
5. a remote start passes ``fetch_bases`` only when the owner agreed for that checkout and
   Kiro Crew takes it, and the tool says what happened; ``bases_gone`` has its own sentence.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from test_dev_fleet_checkout_resolution import _checkout, as_backend, fresh  # noqa: F401 - fixtures
from test_dev_fleet_hosts import _Failed, _tool
from test_dev_fleet_remote_pods import HEAD, JOB, FakeHosts105, _up_answers, seam105, worktree  # noqa: F401 - fixtures

from backend import _host, checkout_resolution, fleet_state, gateway_checkout_routes, hosts_seam, pod_trust, remote_pods, repository

ROOT = Path(__file__).resolve().parents[1]

#: The gateway: binds a real context for the app, chooses *path* as the owner's page does,
#: resolves again and prints what it now publishes.
_GATEWAY_CHOOSES = r"""
import asyncio, json, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from kiro_crew.apps.context import build_app_context
from backend import _host, checkout_resolution, repository, thread_pool
manifest = json.loads((Path(sys.argv[1]) / "app.json").read_text(encoding="utf-8"))
ctx = build_app_context(_host.APP_NAME, Path(sys.argv[2]), permissions=manifest["permissions"])
_host.bind(ctx)
repository.set_role("gateway")
thread_pool.start_blocking_executor()
answer = checkout_resolution.choose(sys.argv[3])
asyncio.run(checkout_resolution.reresolve())
print(json.dumps({"answer": answer, "repo": repository._repo(), "source": repository.MAIN_REPO_SOURCE,
                  "published": checkout_resolution.published()}), flush=True)
"""


def _gateway_chooses(tmp_path: Path, path: Path) -> dict:
    env = {**os.environ}
    for key in ("KIROCREW_APP_NAME", "KIROCREW_DEVFLEET_REPO"):
        env.pop(key, None)
    out = subprocess.run([sys.executable, "-c", _GATEWAY_CHOOSES, str(ROOT), str(tmp_path / "_gw"), str(path)],
                         env=env, capture_output=True, text=True, timeout=120)
    assert out.returncode == 0, out.stderr[-2000:]
    return json.loads(out.stdout.strip().splitlines()[-1])


# ── 1. a choice is checked ──


def test_a_choice_must_be_a_checkout_outside_the_data_folder(tmp_path: Path) -> None:
    good = _checkout(tmp_path / "good")
    assert checkout_resolution.validate(str(good)) == (str(good), "", "")
    assert checkout_resolution.validate(str(tmp_path / "nope"))[1] == "checkout_not_found"
    assert checkout_resolution.validate("relative/path")[1] == "checkout_not_found"
    plain = tmp_path / "plain"
    plain.mkdir()
    assert checkout_resolution.validate(str(plain))[1] == "not_a_kirocrew_checkout"
    inside = _checkout(_host.data_home() / "apps" / "x")
    assert checkout_resolution.validate(str(inside))[1] == "checkout_in_app_data"


def test_a_linked_worktree_names_its_main_checkout(tmp_path: Path) -> None:
    main = _checkout(tmp_path / "main")
    subprocess.run(["git", "worktree", "add", "-q", "-b", "w", str(main / ".worktrees" / "w")], cwd=main,
                   check=True, capture_output=True, env={**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"})
    linked = main / ".worktrees" / "w"
    (linked / "src" / "kiro_crew").mkdir(parents=True, exist_ok=True)
    (linked / "pyproject.toml").write_text("", encoding="utf-8")
    assert checkout_resolution.validate(str(linked))[0] == str(main)


def test_the_gateways_own_source_may_be_chosen_and_is_then_explicit(monkeypatch) -> None:
    own = pod_trust._own_primary_checkout()
    assert own
    result = checkout_resolution.choose(own)
    assert result == {"ok": True, "path": own}
    assert checkout_resolution.chosen() == own
    offered = checkout_resolution.choices()
    row = next(c for c in offered["checkouts"] if c["path"] == own)
    assert "own_source" in row["kinds"] and "before" in row["kinds"]
    assert offered["own_source"] == own and offered["chosen"] == own
    monkeypatch.setattr(repository, "MAIN_REPO", own)
    monkeypatch.setattr(repository, "MAIN_REPO_SOURCE", "chosen")
    repository.set_role("backend")
    monkeypatch.setattr(checkout_resolution, "published", lambda: None)
    assert checkout_resolution.own_source_refusal() is None


# ── 2. the order ──


def test_the_variable_wins_over_the_choice_which_wins_over_the_config(tmp_path: Path, monkeypatch) -> None:
    a, b, c = (_checkout(tmp_path / n) for n in "abc")
    monkeypatch.setattr(repository, "_load_dev_fleet_cfg", lambda: {"repo_path": str(c)})
    monkeypatch.setattr(repository, "_load_dev_fleet_cfg_checked", lambda failed=None: ({"repo_path": str(c)}, True))
    monkeypatch.delenv("KIROCREW_DEVFLEET_REPO", raising=False)
    assert repository._configured_main_repo() == str(c) and repository._configured_source() == "config"
    checkout_resolution.choose(str(b))
    assert repository._configured_main_repo() == str(b) and repository._configured_source() == "chosen"
    assert repository._configured_main_repo_checked() == (str(b), True)
    monkeypatch.setenv("KIROCREW_DEVFLEET_REPO", str(a))
    assert repository._configured_main_repo() == str(a) and repository._configured_source() == "env"
    monkeypatch.delenv("KIROCREW_DEVFLEET_REPO")
    checkout_resolution.choose(None)
    assert repository._configured_main_repo() == str(c)


# ── 3. owner only ──


def _page_app(*, app_token: bool) -> web.Application:
    @web.middleware
    async def _stamp(request: web.Request, handler):
        request["app"] = "dev-fleet" if app_token else ""
        request["user"] = "owner"
        return await handler(request)

    app = web.Application(middlewares=[_stamp])

    class _State:
        owner_id = "owner"

    app["state"] = _State()
    gateway_checkout_routes.register_routes(app)
    return app


@pytest.fixture
def enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("kiro_crew.apps.manager.is_app_enabled", lambda name: name == "dev-fleet")


@pytest.mark.asyncio
async def test_only_the_owners_page_chooses(tmp_path: Path, enabled, fresh, monkeypatch) -> None:  # noqa: F811
    target = _checkout(tmp_path / "target")
    monkeypatch.delenv("KIROCREW_DEVFLEET_REPO", raising=False)
    monkeypatch.setattr(repository, "_load_dev_fleet_cfg_checked", lambda failed=None: ({}, True))
    monkeypatch.setattr(repository, "_load_dev_fleet_cfg", lambda: {})
    repository.set_role("gateway")
    async with TestClient(TestServer(_page_app(app_token=True))) as client:
        for method, path in (("GET", "checkout"), ("POST", "checkout"), ("GET", "fetch-bases"), ("POST", "fetch-bases")):
            r = await client.request(method, f"/api/apps/dev-fleet/{path}", json={"path": str(target), "on": True})
            assert r.status == 403, (method, path)
    assert checkout_resolution.chosen() == ""
    async with TestClient(TestServer(_page_app(app_token=False))) as client:
        r = await client.post("/api/apps/dev-fleet/checkout", json={"path": str(tmp_path / "missing")})
        assert r.status == 400 and (await r.json())["code"] == "checkout_not_found"
        r = await client.post("/api/apps/dev-fleet/checkout", json={"path": str(target)})
        body = await r.json()
        assert r.status == 200 and body == {"ok": True, "path": str(target), "current": str(target), "source": "chosen"}
        assert checkout_resolution.published() == {"path": str(target), "source": "chosen"}
        r = await client.post("/api/apps/dev-fleet/fetch-bases", json={"on": True})
        assert (await r.json())["on"] is True and checkout_resolution.fetch_bases_for(str(target))
        r = await client.get("/api/apps/dev-fleet/fetch-bases")
        assert (await r.json())["checkout"] == str(target)
        r = await client.post("/api/apps/dev-fleet/fetch-bases", json={"on": False})
        assert (await r.json())["on"] is False and not checkout_resolution.fetch_bases_for(str(target))


def test_only_the_owners_yes_chooses_and_a_tool_says_where() -> None:
    from backend import agent_tools, fleet_tool

    tools = json.loads((ROOT / "app.json").read_text(encoding="utf-8"))["agentTools"]
    text = json.dumps(tools).lower()
    assert "repo_path" not in text
    # Choosing and turning fetching on are the owner's (``owner_actions``); pod_fleet asks.
    assert {"choose_checkout", "fetch_bases"} <= set(fleet_tool.ACTIONS)
    line = agent_tools._pod_failure({"ok": False, "code": "checkout_mismatch", "error": "two checkouts"}, "pod up 'w'")
    assert line is not None and line.endswith(agent_tools.CHECKOUT_CHANGED_ON_PAGE)


# ── 4. the backend follows with no restart ──


@pytest.mark.asyncio
async def test_the_backend_follows_the_owner_choosing_the_checkout_it_found(tmp_path: Path, as_backend, monkeypatch) -> None:  # noqa: F811
    found = _checkout(tmp_path / "found")
    for name, value in (("MAIN_REPO", str(found)), ("MAIN_REPO_SOURCE", "discovered"), ("_DISCOVERY_DONE", True)):
        monkeypatch.setattr(repository, name, value)
    assert not repository.owner_chose()
    assert _gateway_chooses(tmp_path, found)["published"] == {"path": str(found), "source": "chosen"}
    assert await checkout_resolution.follow_published() is True
    assert repository._repo() == str(found) and repository.owner_chose()
    assert await checkout_resolution.follow_published() is False


@pytest.mark.asyncio
async def test_the_backend_follows_a_new_choice_with_no_restart(tmp_path: Path, as_backend, monkeypatch) -> None:  # noqa: F811
    first, second = _checkout(tmp_path / "first"), _checkout(tmp_path / "second")
    assert _gateway_chooses(tmp_path, first)["published"] == {"path": str(first), "source": "chosen"}
    await repository.ensure_main_repo_discovered()
    assert repository._repo() == str(first) and repository.MAIN_REPO_SOURCE == "chosen"
    fleet_state._FLEET_CACHE.update({"data": {"main_repo": str(first)}, "ts": 1.0})
    fleet_state._PR_CACHE["feat"] = {"x": 1}
    gateway = _gateway_chooses(tmp_path, second)
    assert gateway["repo"] == str(second) and gateway["published"]["path"] == str(second)
    # A run of this process still going keeps its checkout: nothing moves yet.
    monkeypatch.setattr(checkout_resolution, "_busy_here", lambda: True)
    assert await checkout_resolution.follow_published() is False and repository._repo() == str(first)
    monkeypatch.setattr(checkout_resolution, "_busy_here", lambda: False)
    assert await checkout_resolution.follow_published() is True
    assert repository._repo() == str(second)
    assert fleet_state._FLEET_CACHE["data"] is None and not fleet_state._PR_CACHE
    assert await checkout_resolution.follow_published() is False


@pytest.mark.asyncio
async def test_a_build_for_the_old_checkout_stores_nothing(monkeypatch) -> None:
    import asyncio

    started = asyncio.Event()
    release = asyncio.Event()

    async def _build() -> dict:
        started.set()
        await release.wait()
        return {"main_repo": "/old"}

    monkeypatch.setattr(fleet_state, "_build_fleet", _build)
    fleet_state._FLEET_CACHE.update({"data": None, "ts": 0.0})
    task = asyncio.ensure_future(fleet_state._fleet_build())
    await started.wait()
    fleet_state.forget_checkout_caches()
    release.set()
    assert (await task) == {"main_repo": "/old"}
    assert fleet_state._FLEET_CACHE["data"] is None


# ── 5. fetching missing bases ──


class FakeHostsFetch(FakeHosts105):
    """``ctx.hosts`` whose ``pod`` takes ``fetch_bases`` (a newer Kiro Crew)."""

    def __init__(self, note: str = "") -> None:
        super().__init__()
        self.note = note

    async def pod(self, job_id: str, verb: str, name: str, *, checkout: str = "", commit: str = "",
                  lines: int = 50, fetch_bases: bool = False) -> dict[str, Any]:
        if verb != "up":
            return await super().pod(job_id, verb, name, checkout=checkout, commit=commit, lines=lines)
        self._record("pod", job_id, verb, name, checkout=checkout, commit=commit, fetch_bases=fetch_bases)
        whole = not fetch_bases
        return {"job_id": job_id, "name": name, "commit": commit, "mode": "bundle",
                "pack": "whole" if whole or self.note else "thin", "sent_bytes": 900 if whole else 90,
                "pack_note": self.note or ("sent whole (900 bytes): this partial clone lacks 35 earlier file version(s) a thin bundle deltas against (such as a.py). Fetching them once, about 2.4 MiB before compression, makes the next one thin." if whole else ""),
                "timings": {"build": 1.0, "start": 2.0, "send": 0.5}, "phase": "fetching"}


@pytest.fixture
def seam_fetch(seam105: FakeHosts105, gateway_ctx: Any, monkeypatch: pytest.MonkeyPatch, worktree: dict) -> FakeHostsFetch:  # noqa: F811
    fake = FakeHostsFetch()
    monkeypatch.setattr(gateway_ctx, "hosts", fake, raising=False)
    monkeypatch.setattr(gateway_ctx, "sdk_level", _host.OPTIONAL_SEAM_LEVELS["hosts"], raising=False)
    monkeypatch.setattr(repository, "_repo", lambda: worktree["path"])
    return fake


def _up_kwargs(fake: FakeHosts105) -> dict[str, Any]:
    return next(kw for name, args, kw in reversed(fake.calls) if name == "pod" and args[1] == "up")


@pytest.mark.asyncio
async def test_without_the_owners_yes_nothing_is_fetched_and_the_tool_says_who_can(seam_fetch: FakeHostsFetch, worktree: dict) -> None:  # noqa: F811
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert _up_kwargs(seam_fetch)["fetch_bases"] is False
    assert "The commits went as a whole pack:" in text
    assert "pod_fleet action=fetch_bases on=true asks the owner to turn that on" in text


@pytest.mark.asyncio
async def test_with_the_owners_yes_the_start_fetches_and_says_so(seam_fetch: FakeHostsFetch, worktree: dict) -> None:  # noqa: F811
    checkout_resolution.set_fetch_bases(worktree["path"], True)
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert _up_kwargs(seam_fetch)["fetch_bases"] is True
    assert "(bundle, thin pack, 90 bytes, 3.5 s)" in text
    assert "Missing earlier file versions: fetched first, as the owner agreed for this checkout." in text
    seam_fetch.note = "fetch_bases not fetched: 30000 version(s), about 900.0 MiB, is over the 20000 or 512.0 MiB an up fetches. sent whole (900 bytes): ..."
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert "not fetched (the note says why), though the owner agreed" in text


@pytest.mark.asyncio
async def test_a_kiro_crew_without_fetch_bases_gets_no_such_argument(seam105: FakeHosts105, worktree: dict, monkeypatch) -> None:  # noqa: F811
    monkeypatch.setattr(repository, "_repo", lambda: worktree["path"])
    checkout_resolution.set_fetch_bases(worktree["path"], True)
    assert remote_pods.up_takes_fetch_bases() is False
    answer = await remote_pods.up(JOB, "feat-a")
    assert answer["fetch_bases"] == "unsupported"
    assert "fetch_bases" not in _up_kwargs(seam105)


@pytest.mark.asyncio
@pytest.mark.parametrize("owner_yes", [False, True])
async def test_where_fetch_bases_cannot_run_the_tool_points_at_no_control(
    seam105: FakeHosts105, worktree: dict, monkeypatch, owner_yes: bool  # noqa: F811
) -> None:
    monkeypatch.setattr(repository, "_repo", lambda: worktree["path"])
    checkout_resolution.set_fetch_bases(worktree["path"], owner_yes)
    _up_answers(seam105, monkeypatch, mode="bundle", pack="whole", sent_bytes=900,
                pack_note="sent whole (900 bytes): this partial clone lacks 35 earlier file version(s).",
                timings={"build": 1.0})
    text = await _tool("pod_up", {"worktree": "feat-a", "host": JOB})
    assert "The commits went as a whole pack:" in text
    assert "cannot fetch those versions" in text and "nothing to turn on" in text
    assert "Dev Fleet page" not in text and "owner" not in text


@pytest.mark.asyncio
@pytest.mark.parametrize("supported", [False, True])
async def test_the_up_answer_reads_support_from_the_test_the_page_reads(
    seam_fetch: FakeHostsFetch, supported: bool, monkeypatch  # noqa: F811
) -> None:
    # The page's button shows on ``up_takes_fetch_bases()``; the up answer follows the same call.
    monkeypatch.setattr(remote_pods, "up_takes_fetch_bases", lambda: supported)
    answer = await remote_pods.up(JOB, "feat-a")
    assert answer["fetch_bases"] == ("off" if supported else "unsupported")


def test_bases_gone_has_its_own_sentence() -> None:
    class Seam:
        Refused = Exception
        Failed = _Failed

    err = hosts_seam.seam_error(Seam, _Failed("bases_gone: the host lost what it was sent"))
    assert err.code == "bases_gone"
    assert err.text == "The host no longer had the earlier commits, so Kiro Crew sent them again; start the pod once more."
    assert hosts_seam.status("bases_gone") == 409


@pytest.mark.parametrize("level_delta,keyword,expected", [(0, True, True), (-1, True, False), (0, False, False)])
def test_the_level_decides_and_the_signature_only_guards(gateway_ctx: Any, monkeypatch, level_delta: int, keyword: bool, expected: bool) -> None:
    """At the level with the keyword: passed. Below the level with it, or at it without: not."""
    class WithKw:
        async def pod(self, job_id, verb, name, *, checkout="", commit="", lines=50, fetch_bases=False):  # noqa: ANN001
            return {}

    class WithoutKw:
        async def pod(self, job_id, verb, name, *, checkout="", commit="", lines=50):  # noqa: ANN001
            return {}

    monkeypatch.setattr(gateway_ctx, "sdk_level", _host.OPTIONAL_SEAM_LEVELS["hosts.pod.fetch_bases"] + level_delta, raising=False)
    monkeypatch.setattr(hosts_seam, "seam", lambda: WithKw() if keyword else WithoutKw())
    assert remote_pods.up_takes_fetch_bases() is expected


@pytest.mark.asyncio
async def test_this_kiro_crew_offers_fetch_bases_only_where_the_app_may_pass_it(gateway_ctx: Any, enabled, monkeypatch) -> None:
    """On the Kiro Crew under test, with its own level and its own ``pod``: the page's
    ``supported`` (which shows the button) is true only at the level with the keyword."""
    import inspect

    from kiro_crew.apps.app_sdk_level import APP_SDK_LEVEL

    try:
        from kiro_crew.apps.hosts_sdk import AppHostsSDK

        pod = AppHostsSDK.pod
    except ImportError:  # a Kiro Crew before ctx.hosts: the fake's pod, which has no keyword
        pod = FakeHosts105.pod
    keyword = "fetch_bases" in inspect.signature(pod).parameters
    expected = APP_SDK_LEVEL >= _host.OPTIONAL_SEAM_LEVELS["hosts.pod.fetch_bases"] and keyword

    class Seam:
        pass

    Seam.pod = pod
    monkeypatch.setattr(gateway_ctx, "sdk_level", APP_SDK_LEVEL, raising=False)
    monkeypatch.setattr(hosts_seam, "seam", lambda: Seam())
    monkeypatch.setattr(repository, "_repo", lambda: "/x")
    async with TestClient(TestServer(_page_app(app_token=False))) as client:
        body = await (await client.get("/api/apps/dev-fleet/fetch-bases")).json()
    assert body["supported"] is expected, (APP_SDK_LEVEL, keyword)


def test_the_page_reads_the_owners_sources_as_the_backend_names_them() -> None:
    """The Change dialog's Save takes a checkout Dev Fleet only found as it is: the page's
    list of the owner's sources is the backend's, and with the found ones they are all."""
    import re

    from backend import repository

    page = (ROOT / "ui" / "src" / "DevFleetPageHostDialogs.tsx").read_text(encoding="utf-8")
    listed = re.search(r"export const OWNER_SOURCES = \[([^\]]*)\]", page)
    assert listed and set(re.findall(r"'([a-z_]+)'", listed.group(1))) == set(repository.OWNER_SOURCES)
    assert repository.OWNER_SOURCES | repository.INFERRED_SOURCES == checkout_resolution._SOURCES
    assert not repository.OWNER_SOURCES & repository.INFERRED_SOURCES
