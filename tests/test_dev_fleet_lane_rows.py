"""A ``providers()`` row read by its own keys, as core names them.

Core's ``hosts_sdk.lane_row`` names each lane's ``short_label``, ``pods``, ``carries_pods``,
``bills``, ``sizes`` and ``default_size``. On a core that has it, the
app's :data:`hosts_seam.ROW_KEYS` must hold every key it sends; on one that does not, each
key the row lacks takes the app's fallback. The new refusals core gives get one sentence.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from backend import hosts_attach, hosts_seam

#: The keys an app adds on top of core's lane row, from other parts of core's answer.
_NOT_LANE_KEYS = {"profile", "api_key_sign_in"}
#: Keys an earlier core sent and a later one dropped; the app derives each when absent.
_DERIVED_KEYS = {"carries_pods", "default_size"}

_LIMITS = {"sizes": ["light", "light-x86", "balanced"]}


def _core_lane_row():
    try:
        from kiro_crew.apps.hosts_sdk import lane_row
    except ImportError:
        return None
    return lane_row


def test_every_key_of_cores_lane_row_is_one_the_app_reads() -> None:
    lane_row = _core_lane_row()
    if lane_row is None:
        pytest.skip("this Kiro Crew has no lane row; the fallbacks below apply")
    lane = SimpleNamespace(id="other", kind="other", label="Another lane", short_label="Other",
                           pod_transport=("run",), billed_to_owner=False)
    row = lane_row(lane, ["balanced"])
    assert set(row) <= set(hosts_seam.ROW_KEYS), set(row) - set(hosts_seam.ROW_KEYS)
    # ``attach`` and ``removal`` come with the attach lane; a Kiro Crew before it has neither.
    attach_keys = set(hosts_attach.ROW_KEYS)
    assert attach_keys <= set(row) or not attach_keys & set(row)
    assert set(hosts_seam.ROW_KEYS) - set(row) - attach_keys - _DERIVED_KEYS == _NOT_LANE_KEYS
    read = hosts_seam._providers([row], key_sign_in=False, limits=_LIMITS)[0]
    assert (read["label"], read["short_label"]) == ("Another lane", "Other")
    assert (read["carries_pods"], read["bills"]) == (row["pods"] is not False, False)
    assert read["pods"] == ({"send": row["pods"]["send"], "open": row["pods"]["open"]} if row["pods"] else {"send": False, "open": False})
    assert (read["sizes"], read["default_size"]) == (["balanced"], "balanced")


def test_a_row_with_its_own_keys_is_read_by_them() -> None:
    row = {"id": "other", "kind": "other", "label": "Another lane", "short_label": "Other", "pods": {"send": False, "open": True},
           "carries_pods": True, "bills": False, "sizes": ["balanced", "light"], "default_size": "light"}
    read = hosts_seam._providers([row], key_sign_in=True, limits=_LIMITS)[0]
    assert read["short_label"] == "Other"
    assert read["pods"] == {"send": False, "open": True}
    assert (read["carries_pods"], read["bills"]) == (True, False)
    assert (read["sizes"], read["default_size"]) == (["balanced", "light"], "light")


def test_a_row_without_them_takes_the_fallbacks() -> None:
    read = hosts_seam._providers([{"id": "aws_ec2", "kind": "ec2", "label": "AWS EC2"}], key_sign_in=False, limits=_LIMITS)[0]
    assert read["short_label"] == "AWS EC2"
    assert (read["carries_pods"], read["bills"]) == (True, True)
    assert read["pods"] == {"send": True, "open": True}
    assert (read["sizes"], read["default_size"]) == (_LIMITS["sizes"], "light")
    other = hosts_seam._providers([{"id": "other", "label": "x"}], key_sign_in=False, limits=None)[0]
    assert (other["carries_pods"], other["pods"], other["sizes"], other["default_size"]) == (False, {"send": False, "open": False}, [], "")


def _lane(pods) -> dict:
    """A lane that is not the built-in one, as core sends it with the two repeated keys."""
    return {"id": "other", "kind": "other", "label": "Other lane", "short_label": "Other", "pods": pods,
            "carries_pods": pods is not False, "bills": True, "sizes": ["balanced", "light"],
            "default_size": "balanced"}


_PODS = [({"send": True, "open": False}, True), ({"send": False, "open": False}, True), (False, False)]


@pytest.mark.parametrize("pods, carries", _PODS)
def test_a_core_that_sends_carries_pods_and_default_size_is_read(pods, carries) -> None:
    row = _lane(pods)
    read = hosts_seam._providers([row], key_sign_in=False, limits=_LIMITS)[0]
    assert (read["carries_pods"], read["default_size"]) == (carries, "balanced")
    # A host of the lane is judged by the same row.
    assert hosts_seam.lane_facts(row, "other")["carries_pods"] is carries


@pytest.mark.parametrize("pods, carries", _PODS)
def test_a_core_without_carries_pods_and_default_size_reads_the_same(pods, carries) -> None:
    row = {k: v for k, v in _lane(pods).items() if k not in _DERIVED_KEYS}
    read = hosts_seam._providers([row], key_sign_in=False, limits=_LIMITS)[0]
    assert (read["carries_pods"], read["default_size"]) == (carries, "balanced")
    assert hosts_seam.lane_facts(row, "other")["carries_pods"] is carries
    assert read == hosts_seam._providers([_lane(pods)], key_sign_in=False, limits=_LIMITS)[0]


def test_a_default_size_the_lane_does_not_take_is_not_kept() -> None:
    read = hosts_seam._providers([{"id": "a", "sizes": ["light"], "default_size": "power"}], key_sign_in=False, limits=_LIMITS)[0]
    assert read["default_size"] == "light"


@pytest.mark.parametrize(
    "code, said",
    [
        ("pods_unsupported", "Pods do not run on this host's lane."),
        ("pod_send_unsupported", "only a commit its upstream already has"),
        ("pod_open_unsupported", "cannot open a pod in a browser"),
        ("no_tools", "lacks a tool a pod needs"),
        ("no_python", "no Python 3.7 or later"),
        ("transport_timed_out", "did not answer in time"),
    ],
)
def test_each_new_refusal_has_its_sentence(code: str, said: str) -> None:
    assert said in hosts_seam.text(code)
    assert hosts_seam.text(code) != hosts_seam.text(hosts_seam.HOST_FAILED)


@pytest.mark.parametrize(
    "detail, code, rest",
    [
        ("no_tools: missing: git", "no_tools", "missing: git"),
        ("no_python: no Python 3.7 or later", "no_python", "no Python 3.7 or later"),
        ("transport_timed_out: the host's lane did not run within 75 s", "transport_timed_out", "the host's lane did not run within 75 s"),
        ("something_else: x", hosts_seam.HOST_FAILED, None),
    ],
)
def test_a_failure_core_names_by_a_code_reads_as_that_code(detail: str, code: str, rest: str | None) -> None:
    class Failed(Exception):
        def __init__(self, detail: str) -> None:
            self.code, self.detail = "host_failed", detail

    seam = SimpleNamespace(Refused=type("Refused", (Exception,), {}), Failed=Failed)
    err = hosts_seam.seam_error(seam, Failed(detail))
    assert err.code == code
    if rest is not None:
        assert err.text.startswith(hosts_seam.text(code)) and rest in err.text
