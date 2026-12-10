"""``backend.pod_cli``: Dev Fleet's reads of pod state through the ``kirocrew pod`` CLI.

No real CLI runs. ``runtime._run_cmd`` is replaced with a recorder that answers each
``pod`` verb, so each test sees the exact argv a reader hands the CLI and what each kind
of failure becomes: a refusal or a run with no answer is raised, never read as "no pods".
"""

from __future__ import annotations

import json
from unittest.mock import AsyncMock

import pytest
from test_dev_fleet_app_context import _fleet_with

from backend import pod_cli, repository, runtime

_ROW = {"name": "repo-wt-a", "port": 7811, "health": 200, "unit": "u-a", "home": "/h/a"}
_ORPHAN = {"name": "repo-wt-gone", "home": "/h/gone", "age": 60, "unused": True}


class _Cli:
    """A recorded ``runtime._run_cmd`` answering each ``pod`` argv tail from *answers*.

    Any other command (a ``gh`` batch the fleet build asks) fails without running.
    """

    def __init__(self, answers: dict[tuple[str, ...], tuple[int, str, str]]):
        self.answers = answers
        self.calls: list[dict] = []

    @property
    def verbs(self) -> list[list[str]]:
        return [call["argv"][2:] for call in self.calls]

    async def __call__(self, cmd, **kw):
        if cmd[:2] != ["kc", "pod"]:
            return 1, "", "not run in this test"
        self.calls.append({"argv": list(cmd), **kw})
        return self.answers[tuple(cmd[2:])]


@pytest.fixture
def cli(monkeypatch):
    """Install a :class:`_Cli` as the only way to the pod CLI; the test fills its answers."""
    recorder = _Cli({})
    monkeypatch.setattr(runtime, "_run_cmd", recorder)
    monkeypatch.setattr(runtime, "_find_cli", lambda: ["kc"])
    monkeypatch.setattr(runtime, "_warm_build_path", AsyncMock())
    monkeypatch.setattr(runtime, "_build_env", lambda **_kw: {"PATH": "/trusted"})
    monkeypatch.setattr(repository, "_repo", lambda: "/repo")
    return recorder


@pytest.mark.asyncio
async def test_a_call_is_the_apps_own_cli_child_in_the_repo(cli):
    cli.answers[("ls", "--json")] = (0, json.dumps([_ROW]), "")

    listed = await pod_cli.listing()

    assert listed == pod_cli.PodListing({"repo-wt-a": _ROW}, None)
    [call] = cli.calls
    assert call["argv"] == ["kc", "pod", "ls", "--json"]
    assert call["cwd"] == "/repo"
    assert call["env"] == {"PATH": "/trusted", "KIROCREW_POD_REPO": "/repo"}
    assert call["timeout"] == pod_cli._LIST_TIMEOUT_SECS
    # The sandboxed standard tier every other pod CLI call of the app runs at.
    assert "mode" not in call


@pytest.mark.asyncio
async def test_a_refusal_is_raised_with_the_clis_message_redacted(cli, monkeypatch):
    monkeypatch.setattr(runtime, "_redact", lambda text: f"<redacted {text}>")
    cli.answers[("ls", "--json")] = (1, "", "pod: cannot read the pod root\n")

    with pytest.raises(pod_cli.PodCliError) as caught:
        await pod_cli.listing()

    assert str(caught.value) == "<redacted pod: cannot read the pod root>"
    assert caught.value.refused is True


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("answer", "message", "refused"),
    [
        ((-1, "", "timeout (30s)"), "timeout (30s)", False),
        ((2, "", ""), "pod ls exited 2", True),
        ((0, "not json", ""), "pod ls returned unparseable JSON", False),
        ((0, json.dumps({"pods": []}), ""), "pod ls returned an unexpected row shape", False),
        ((0, json.dumps([{"port": 1}]), ""), "pod ls returned an unexpected row shape", False),
    ],
)
async def test_no_failure_reads_as_no_pods(cli, answer, message, refused):
    cli.answers[("ls", "--json")] = answer

    with pytest.raises(pod_cli.PodCliError) as caught:
        await pod_cli.listing()

    assert str(caught.value) == message
    assert caught.value.refused is refused


@pytest.mark.asyncio
async def test_the_orphans_form_is_one_call_for_both_answers(cli):
    doc = {"pods": [_ROW], "orphans": [_ORPHAN]}
    cli.answers[("ls", "--json", "--orphans")] = (0, json.dumps(doc), "")

    listed = await pod_cli.listing(orphans=True)

    assert listed == pod_cli.PodListing({"repo-wt-a": _ROW}, (_ORPHAN,))
    assert cli.verbs == [["ls", "--json", "--orphans"]]


@pytest.mark.asyncio
async def test_an_orphans_refusal_still_lists_the_running_pods(cli):
    """``--orphans`` refuses whole on an unlistable pod root; the pods are still known."""
    cli.answers[("ls", "--json", "--orphans")] = (1, "", "pod: cannot list the pod homes")
    cli.answers[("ls", "--json")] = (0, json.dumps([_ROW]), "")

    listed = await pod_cli.listing(orphans=True)

    assert listed == pod_cli.PodListing({"repo-wt-a": _ROW}, None)
    assert cli.verbs == [["ls", "--json", "--orphans"], ["ls", "--json"]]


@pytest.mark.asyncio
async def test_an_orphans_call_with_no_answer_is_not_repeated(cli):
    cli.answers[("ls", "--json", "--orphans")] = (-1, "", "timeout (30s)")

    with pytest.raises(pod_cli.PodCliError, match="timeout"):
        await pod_cli.listing(orphans=True)

    assert cli.verbs == [["ls", "--json", "--orphans"]]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "doc",
    [[_ROW], {"pods": [_ROW]}, {"pods": [_ROW], "orphans": [{"home": "/h"}]}],
)
async def test_an_orphans_document_of_another_shape_raises(cli, doc):
    cli.answers[("ls", "--json", "--orphans")] = (0, json.dumps(doc), "")

    with pytest.raises(pod_cli.PodCliError, match="unexpected"):
        await pod_cli.listing(orphans=True)


@pytest.mark.asyncio
async def test_a_status_is_one_call_for_one_pod(cli):
    doc = {"name": "repo-wt-a", "status": "down", "backend_present": False, "home": "/h/a"}
    cli.answers[("status", "repo-wt-a", "--json")] = (0, json.dumps(doc), "")

    assert await pod_cli.status("repo-wt-a") == doc
    assert cli.verbs == [["status", "repo-wt-a", "--json"]]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "doc", [[], {"status": "up"}, {"status": "up", "backend_present": "no"}, {"status": "?"}]
)
async def test_a_status_of_another_shape_raises(cli, doc):
    cli.answers[("status", "w", "--json")] = (0, json.dumps(doc), "")

    with pytest.raises(pod_cli.PodCliError, match="unexpected shape"):
        await pod_cli.status("w")


@pytest.mark.asyncio
async def test_a_backend_the_cli_could_not_ask_is_a_refusal_not_absent(cli):
    """NOTE-3: no ``launchctl`` on macOS is a ``pod status`` refusal, never an absent backend."""
    refusal = "pod: pods need `launchctl`, which was not found on PATH."
    cli.answers[("status", "w", "--json")] = (1, "", refusal + "\n")

    with pytest.raises(pod_cli.PodCliError) as caught:
        await pod_cli.status("w")

    assert (str(caught.value), caught.value.refused) == (refusal, True)


@pytest.mark.asyncio
async def test_a_fleet_refresh_runs_one_pod_ls_and_never_pod_status(cli, monkeypatch):
    """NOTE-2: a refresh asks the CLI once, whatever the number of worktrees and pods.

    On Windows every ``pod status --json`` process creates a scheduled task, so a poll
    that asked it per worktree would create one per worktree on every refresh.
    """
    rows = [{**_ROW, "name": f"repo-wt-{i}", "unit": f"u-{i}"} for i in range(3)]
    doc = {"pods": rows, "orphans": [_ORPHAN]}
    cli.answers[("ls", "--json", "--orphans")] = (0, json.dumps(doc), "")
    monkeypatch.setattr(
        "backend.fleet_state._pod_resources_sync", lambda units: {nm: {} for nm in units}
    )
    monkeypatch.setattr("backend.fleet_state._pod_home_size", AsyncMock(return_value=5))
    worktrees = [
        {"path": "/repo", "branch": "main", "is_main": True},
        *({"path": f"/repo-wt-{i}", "branch": f"b{i}", "is_main": False} for i in range(4)),
    ]

    fleet = await _fleet_with(
        worktrees, _POD_AVAILABLE=True, _POD_IMPORTED=False, listing=pod_cli.listing
    )

    assert cli.verbs == [["ls", "--json", "--orphans"]]
    by_name = {w["name"]: w for w in fleet["worktrees"]}
    assert [n for n in sorted(by_name) if by_name[n]["running"]] == [
        "repo-wt-0",
        "repo-wt-1",
        "repo-wt-2",
    ]
    assert by_name["repo-wt-0"]["port"] == 7811
    assert fleet["fleet_totals"]["orphan_pods"] == 1
    assert fleet["fleet_totals"]["pod_home_bytes"] == 15


@pytest.mark.asyncio
async def test_a_fleet_refresh_the_cli_cannot_answer_shows_no_pod_state(cli):
    cli.answers[("ls", "--json", "--orphans")] = (-1, "", "timeout (30s)")

    fleet = await _fleet_with(
        [{"path": "/repo-wt-a", "branch": "b", "is_main": False}],
        _POD_AVAILABLE=True,
        _POD_IMPORTED=False,
        listing=pod_cli.listing,
    )

    [row] = fleet["worktrees"]
    assert row["running"] is False
    assert fleet["fleet_totals"]["orphan_pods"] is None
