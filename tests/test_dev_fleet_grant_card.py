"""An install enabled before Kiro Crew #30816 gets its host-exec grant only from the owner's yes.

The record (``apps/dev-fleet/installed.json``) says Dev Fleet is on but no grant
exists. An agent's pod tool call then raises one person-only approval card
(``grant_card``). The grant is written only when the card's shared-decision record
names the owner as the responder. Kiro Crew's own suite drives the same module
through its real decide route (``test/test_dev_fleet_grant_card.py`` there); here the
gateway state is a stand-in that records the answer the way the decide route does.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any

import pytest
from aiohttp import web

from backend import agent_pod_api, agent_tools, grant_card
from kiro_crew.apps.host_exec_grants import host_exec_granted
from kiro_crew.shared_crew.collab import DecisionKind
from kiro_crew.shared_crew.contracts import Principal, PrincipalKind
from kiro_crew.shared_crew.decisions import decisions_for, state_approval_decision_id
from kiro_crew.shared_crew.owner import owner_principal

SLOT = "dashboard:selected"


@pytest.fixture(autouse=True)
def _fresh_card():
    grant_card.reset()
    yield
    grant_card.reset()


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("KIROCREW_HOME", str(tmp_path))
    return tmp_path


@pytest.fixture
def enabled_record(home) -> None:
    """``installed.json`` says enabled -- what a pre-#30816 install and a forger both have."""
    from kiro_crew.apps.manager import is_app_enabled

    app = home / "apps" / "dev-fleet"
    app.mkdir(parents=True)
    (app / "installed.json").write_text(
        '{"name":"dev-fleet","version":"1","enabled":true,"origin":"builtin"}',
        encoding="utf-8",
    )
    assert is_app_enabled("dev-fleet") is True
    assert host_exec_granted("dev-fleet") is False


@pytest.fixture
def pod_work(monkeypatch) -> list[Any]:
    calls: list[Any] = []

    async def _down(body: Any) -> web.Response:
        calls.append(body)
        return web.json_response({"ok": True})

    monkeypatch.setattr(agent_pod_api, "pod_down_response", _down)
    return calls


class _State:
    """The gateway state's approval surface, as the coordinator and decide route use it."""

    def __init__(self) -> None:
        self.cards: list[dict[str, Any]] = []
        self._futures: dict[str, asyncio.Future[bool]] = {}

    async def request_approval(self, approval_id: str, source: str, tool: str, **kw: Any) -> bool:
        decisions_for(self).open(
            state_approval_decision_id(approval_id),
            DecisionKind.APPROVAL,
            kw.get("slot") or "state",
            Principal.system(source),
        )
        fut: asyncio.Future[bool] = asyncio.get_running_loop().create_future()
        self._futures[approval_id] = fut
        self.cards.append({"id": approval_id, "tool": tool, **kw})
        return await fut

    def answer(self, approval_id: str, approved: bool, responder: Principal) -> None:
        decisions_for(self).resolve(
            state_approval_decision_id(approval_id),
            response_id="r",
            responder=responder,
            outcome="approved" if approved else "rejected",
            apply=lambda: True,
        )
        self._futures[approval_id].set_result(approved)

    def settle_with_nobody(self, approval_id: str, approved: bool) -> None:
        """A sweep, a channel button or an expiry: no verified person decided."""
        self._futures[approval_id].set_result(approved)


class _ToolReq:
    def __init__(self, state: Any) -> None:
        self.remote = "127.0.0.1"
        self._data = {"internal_auth": True}
        self._body = {"tool": "pod_down", "arguments": {"worktree": "w"}}
        self.can_read_body = True
        self.query: dict[str, str] = {}
        self.path = "/api/apps/dev-fleet/agent-tools"
        self.transport = None
        self.headers = {"X-Session-Key": SLOT}
        self.app = {"state": state}

    def get(self, key: str, default: Any = None) -> Any:
        return self._data.get(key, default)

    async def json(self) -> Any:
        return self._body


def _text(resp: web.Response) -> str:
    return json.loads(resp.body.decode())["text"]


def _call(state: Any) -> "asyncio.Task[web.Response]":
    return asyncio.get_running_loop().create_task(
        agent_tools.handle_agent_tool(_ToolReq(state))  # type: ignore[arg-type]
    )


async def _card(state: _State) -> dict[str, Any]:
    for _ in range(200):
        if state.cards:
            return state.cards[-1]
        await asyncio.sleep(0.01)
    raise AssertionError("no grant card was raised")


@pytest.mark.asyncio
async def test_the_owners_yes_writes_the_grant_and_the_call_proceeds(
    enabled_record, pod_work
) -> None:
    state = _State()
    task = _call(state)
    card = await _card(state)
    assert card["person_only"] is True
    assert card["tool_input"] == grant_card.CARD_TEXT

    state.answer(card["id"], True, owner_principal())
    resp = await asyncio.wait_for(task, 10)

    assert host_exec_granted("dev-fleet") is True
    assert pod_work == [{"worktree": "w"}]
    assert _text(resp) == "Pod `w` is stopped and its data directory reclaimed."


@pytest.mark.asyncio
async def test_the_owners_no_writes_nothing_and_is_not_asked_again(
    enabled_record, pod_work
) -> None:
    state = _State()
    task = _call(state)
    card = await _card(state)
    state.answer(card["id"], False, owner_principal())
    text = _text(await asyncio.wait_for(task, 10))

    assert host_exec_granted("dev-fleet") is False
    assert pod_work == []
    assert "[app_not_enabled]: Turn the Dev Fleet app" in text
    await agent_tools.handle_agent_tool(_ToolReq(state))  # type: ignore[arg-type]
    assert len(state.cards) == 1


@pytest.mark.asyncio
async def test_an_unanswered_card_writes_nothing_and_only_one_card_is_open(
    enabled_record, pod_work, monkeypatch
) -> None:
    monkeypatch.setattr(grant_card, "ANSWER_WAIT_SECS", 0.05)
    state = _State()
    first = _text(await agent_tools.handle_agent_tool(_ToolReq(state)))  # type: ignore[arg-type]
    second = _text(await agent_tools.handle_agent_tool(_ToolReq(state)))  # type: ignore[arg-type]

    assert grant_card.ASKED_TEXT in first and grant_card.ASKED_TEXT in second
    assert len(state.cards) == 1
    assert host_exec_granted("dev-fleet") is False
    assert pod_work == []


@pytest.mark.asyncio
async def test_a_yes_no_person_gave_writes_nothing(enabled_record, pod_work) -> None:
    state = _State()
    task = _call(state)
    card = await _card(state)
    state.settle_with_nobody(card["id"], True)
    await asyncio.wait_for(task, 10)

    assert host_exec_granted("dev-fleet") is False
    assert pod_work == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "responder",
    [
        Principal(id="p_teammate", kind=PrincipalKind.HUMAN),
        Principal.system("internal"),
    ],
)
async def test_a_yes_from_anyone_but_the_owner_writes_nothing(
    enabled_record, pod_work, responder
) -> None:
    state = _State()
    task = _call(state)
    card = await _card(state)
    state.answer(card["id"], True, responder)
    await asyncio.wait_for(task, 10)

    assert host_exec_granted("dev-fleet") is False
    assert pod_work == []


@pytest.mark.asyncio
async def test_a_disable_before_the_answer_wins(enabled_record, pod_work, home) -> None:
    state = _State()
    task = _call(state)
    card = await _card(state)
    (home / "apps" / "dev-fleet" / "installed.json").write_text(
        '{"name":"dev-fleet","version":"1","enabled":false,"origin":"builtin"}',
        encoding="utf-8",
    )
    state.answer(card["id"], True, owner_principal())
    await asyncio.wait_for(task, 10)

    assert host_exec_granted("dev-fleet") is False
    assert pod_work == []


@pytest.mark.asyncio
async def test_a_policy_that_denies_dev_fleet_raises_no_card(
    enabled_record, pod_work, monkeypatch
) -> None:
    from kiro_crew.apps import manager

    monkeypatch.setattr(manager, "_app_activation_denied", lambda _n: "denied by policy")
    state = _State()
    text = _text(await agent_tools.handle_agent_tool(_ToolReq(state)))  # type: ignore[arg-type]
    assert "[app_not_enabled]" in text
    assert state.cards == []
    assert grant_card._grant_if_still_enabled() == "disabled"
    assert host_exec_granted("dev-fleet") is False


@pytest.mark.asyncio
async def test_an_app_never_enabled_raises_no_card(home, pod_work) -> None:
    state = _State()
    text = _text(await agent_tools.handle_agent_tool(_ToolReq(state)))  # type: ignore[arg-type]
    assert "[app_not_enabled]" in text
    assert state.cards == []
    assert pod_work == []
