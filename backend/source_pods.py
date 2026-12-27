"""Any source in one step: a channel, a version, a branch, a pull request or a commit,
made into a worktree, built, and started as a pod on the chosen host.

One model for the page and for an agent: a **source** (:func:`parse_source`) resolves to
one object id the checkout's upstream remote advertises; that one ref is fetched with no
ref written; a worktree is added under ``<repo>/.worktrees/<name>``; ``pod provision``
builds it; ``pod up`` starts it here, or the remote path starts it on a launched host.

WHERE IT RUNS. In the gateway, like ``release_worktree`` (whose module docstring says
why): the fetch and the ``git worktree add`` read the repository's own ``.git/config``,
so they run through ``release_worktree``'s strict local runner and network runner, with
the same hooks-off pinning, one-ref fetch and verify-before-checkout. The owner's page
route and the agent-tool route call the same :func:`start`; each fetch and each
worktree add writes one audit row.

TRUST. Only the upstream remote (``branch.<base>.remote``, else ``origin``) is read, or,
for a channel the owner configured, a remote that already exists in the checkout. No
caller names a URL. A ref is data: :func:`valid_ref_part` mirrors ``git
check-ref-format``, then git's own ``check-ref-format`` is asked, and nothing that
starts with ``-`` reaches git as an argument. A pull request from another repository
(or one whose repository cannot be read) is a stranger's code: an agent is refused it
(``fork_needs_owner``), and the owner starts it only from the page with a confirm
naming its author, because its code builds and then runs on this computer as the owner.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Awaitable, Callable

from . import repository, runtime
from .app_name import APP_NAME, DEFAULT_APP_NAME, LEGACY_SOURCE_RECORD, owned
from .loop_lock import LoopBoundLock

# ── sources ──

#: A remote pod's name rule (``hosts_sdk``): every derived worktree name passes it.
POD_NAME_RE = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")
_MAX_NAME = 40
#: Names no source may take: the base checkout's row and the release action's tree.
_RESERVED = frozenset({"main", "release-channel-stable"})

_STABLE_RE = re.compile(r"(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})")
_INSIDER_RE = re.compile(_STABLE_RE.pattern + r"-([a-z]{1,16})\.(0|[1-9][0-9]{0,8})")
_OID_RE = re.compile(r"[0-9a-f]{40}|[0-9a-f]{64}")
_SHORT_OID_RE = re.compile(r"[0-9a-f]{7,64}")
_PR_RE = re.compile(r"[1-9][0-9]{0,8}")
_CHANNEL_ID_RE = re.compile(r"[a-z0-9][a-z0-9-]{0,31}")
_MAX_REF = 200

_LTS_PREFIX = "lts-v"

#: What the nightly is, said wherever it is offered: a main commit, found through the feed.
NIGHTLY_TEXT = (
    "The nightly is the main commit the newest published nightly build was made from. It "
    "writes no git ref, so Dev Fleet finds it through the public nightly feed (or, when the "
    "feed cannot be read, the nightly workflow's newest successful run, with the GitHub CLI)."
)

#: The public nightly feed (``docs/build/release.md``: the feed base is
#: ``https://updates.crew.kiro.dev/feed``). Its ``pub_date`` is the source commit's commit
#: time (``publish-cli.yml``). A fixed URL in code: no caller names one. The feed only picks
#: a commit of the upstream's own main, which is then fetched from the upstream itself, so a
#: wrong feed can name no code outside main.
NIGHTLY_FEED_URL = "https://updates.crew.kiro.dev/feed/nightly/latest-cli.json"
_NIGHTLY_WORKFLOW = "nightly.yml"

#: How a pod from source differs from the shipped build: said once, in the picker and the tools.
SOURCE_BUILD_NOTE = (
    "A pod runs its commit from source, so it differs from the shipped build in three ways: a "
    "main or nightly pod reports the bare next version, it reports a source build, and it uses "
    "this computer's engine, not the one bundled in the release."
)

SOURCE_KINDS = ("main", "nightly", "insider", "stable", "lts", "branch", "pr", "commit", "channel")
#: The kinds that are a release line: a bare word picks the newest, ``<kind>:<x.y.z>`` one.
_RELEASE_KINDS = ("stable", "insider", "lts")


class SourceError(ValueError):
    """A source or a request the chain refuses, with its code and its sentence."""

    def __init__(self, code: str, text: str) -> None:
        super().__init__(text)
        self.code = code
        self.text = text


@dataclass(frozen=True)
class Source:
    """One parsed source: its kind and its value (a version, a name, a number)."""

    kind: str
    value: str = ""
    version: str = ""

    @property
    def spelling(self) -> str:
        if self.kind in ("main", "nightly") or (self.kind in _RELEASE_KINDS and not self.value):
            return self.kind
        if self.kind == "channel":
            return f"channel:{self.value}" + (f":{self.version}" if self.version else "")
        return f"{self.kind}:{self.value}"


def valid_ref_part(name: object) -> bool:
    """Whether *name* is a ref name git's ``check-ref-format --branch`` accepts, and safe as data.

    git's rules: no ASCII control character, space, ``~ ^ : ? * [ \\``, no ``..``, no
    ``@{``, not ``@`` alone, no component starting with ``.`` or ending with ``.lock``,
    no ``//``, not starting or ending with ``/`` or ending with ``.``. Also refused here:
    a leading ``-`` (it could read as an option) and more than :data:`_MAX_REF` characters.
    """
    if not isinstance(name, str) or not name or len(name) > _MAX_REF:
        return False
    if name.startswith(("-", "/")) or name.endswith(("/", ".")) or name == "@":
        return False
    if ".." in name or "@{" in name or "//" in name:
        return False
    if any(ord(c) < 0x21 or ord(c) == 0x7F or c in "~^:?*[\\" for c in name):
        return False
    for part in name.split("/"):
        if part.startswith(".") or part.endswith(".lock"):
            return False
    return True


def parse_source(text: object) -> Source:
    """*text* as a :class:`Source`, or :class:`SourceError` ``invalid_source``.

    ``main`` | ``nightly`` | ``insider`` | ``insider:<version>`` | ``stable`` |
    ``stable:<x.y.z>`` | ``lts`` | ``lts:<x.y.z>`` | ``branch:<name>`` | ``pr:<n>``
    (``#<n>`` too) | ``commit:<oid>`` | ``channel:<id>[:<version>]``. An insider version is
    ``x.y.z-rc.N`` (``x.y.z-insider.N`` before 0.10) or a bare ``x.y.z``: the insider
    channel serves a stable build when it is newer than every candidate. A bare word that
    is none of the kinds is read as a branch name, a bare number as a pull request.
    """
    if not isinstance(text, str) or not text.strip() or len(text) > 260:
        raise SourceError("invalid_source", "Name a source: main, stable, a branch, pr:<n> or a commit.")
    raw = text.strip()
    if raw in ("main", "nightly", *_RELEASE_KINDS):
        return Source(raw)
    if raw.startswith("#") and _PR_RE.fullmatch(raw[1:]):
        return Source("pr", raw[1:])
    if _PR_RE.fullmatch(raw):
        return Source("pr", raw)
    kind, sep, value = raw.partition(":")
    if not sep:
        if valid_ref_part(raw):
            return Source("branch", raw)
        raise SourceError("invalid_ref", f"{raw[:80]!r} is not a branch name git accepts.")
    value = value.strip()
    if kind in ("stable", "lts"):
        ver = value[len(_LTS_PREFIX):] if kind == "lts" and value.startswith(_LTS_PREFIX) else value
        ver = ver[1:] if ver.startswith("v") else ver
        if not _STABLE_RE.fullmatch(ver):
            raise SourceError("invalid_source", f"A {kind} version is x.y.z, for example {kind}:0.16.1.")
        return Source(kind, ver)
    if kind == "insider":
        ver = value[1:] if value.startswith("v") else value
        if not (_INSIDER_RE.fullmatch(ver) or _STABLE_RE.fullmatch(ver)):
            raise SourceError(
                "invalid_source", "An insider version is x.y.z-rc.N, for example insider:0.18.0-rc.1."
            )
        return Source("insider", ver)
    if kind == "branch":
        if not valid_ref_part(value):
            raise SourceError("invalid_ref", f"{value[:80]!r} is not a branch name git accepts.")
        return Source("branch", value)
    if kind == "pr":
        num = value[1:] if value.startswith("#") else value
        if not _PR_RE.fullmatch(num):
            raise SourceError("invalid_source", "A pull request is pr:<number>, for example pr:1234.")
        return Source("pr", num)
    if kind == "commit":
        oid = value.lower()
        if not _SHORT_OID_RE.fullmatch(oid):
            raise SourceError("invalid_source", "A commit is commit:<7 to 64 hex characters>.")
        return Source("commit", oid)
    if kind == "channel":
        cid, _, ver = value.partition(":")
        if not _CHANNEL_ID_RE.fullmatch(cid) or (ver and not valid_ref_part(ver)):
            raise SourceError("invalid_source", "A channel is channel:<id> or channel:<id>:<version>.")
        return Source("channel", cid, ver)
    raise SourceError("invalid_source", f"Unknown source kind {kind[:20]!r}: use one of {', '.join(SOURCE_KINDS)}.")


def _slug(text: str) -> str:
    out = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return out[:_MAX_NAME].rstrip("-")


def derive_name(source: Source, oid: str, taken: set[str] | frozenset[str] = frozenset()) -> str:
    """The worktree (and pod) name for *source* at *oid*: always passes :data:`POD_NAME_RE`.

    ``pr-<n>``, ``stable-<x-y-z>``, ``insider-<...>``, ``lts-<x-y-z>``, ``main-head``,
    ``nightly``, ``commit-<12 hex>``, ``<channel>-<version>``, a branch's own slug. A name in *taken*
    (another worktree) or reserved gets ``-<4 hex>`` of the source's own digest, cut to fit.
    """
    if source.kind == "pr":
        base = f"pr-{source.value}"
    elif source.kind in _RELEASE_KINDS:
        base = f"{source.kind}-{_slug(source.value)}" if source.value else f"{source.kind}-{oid[:7]}"
    elif source.kind == "main":
        # One worktree follows main: "update and rebuild" moves it to the newest commit.
        base = "main-head"
    elif source.kind == "nightly":
        base = "nightly"
    elif source.kind == "commit":
        base = f"commit-{oid[:12]}"
    elif source.kind == "channel":
        base = _slug(f"{source.value}-{source.version}") or source.value
    else:
        base = _slug(source.value)
    if not base or not POD_NAME_RE.fullmatch(base):
        base = f"src-{oid[:12]}"
    if base in taken or base in _RESERVED:
        tag = hashlib.sha1(source.spelling.encode()).hexdigest()[:4]
        base = f"{base[: _MAX_NAME - 5].rstrip('-')}-{tag}"
    return base


def release_tag(kind: str, version: str) -> str:
    """The tag a release kind publishes *version* under: ``lts-vX.Y.Z`` or ``vX...``."""
    return f"{_LTS_PREFIX}{version}" if kind == "lts" else f"v{version}"


def classify_tag(tag: str) -> tuple[str, str] | None:
    """``("stable", "x.y.z")``, ``("insider", "x.y.z-label.N")`` or ``("lts", "x.y.z")``, else None."""
    if tag.startswith(_LTS_PREFIX):
        body = tag[len(_LTS_PREFIX):]
        return ("lts", body) if _STABLE_RE.fullmatch(body) else None
    if not tag.startswith("v"):
        return None
    body = tag[1:]
    if _STABLE_RE.fullmatch(body):
        return "stable", body
    if _INSIDER_RE.fullmatch(body):
        return "insider", body
    return None


def _version_key(version: str) -> tuple:
    m = _INSIDER_RE.fullmatch(version)
    if m:
        a, b, c, label, n = m.groups()
        return (int(a), int(b), int(c), 0, label, int(n))
    m = _STABLE_RE.fullmatch(version)
    if m:
        return (int(m[1]), int(m[2]), int(m[3]), 1, "", 0)
    return (-1, -1, -1, -1, version, 0)


# ── the fork rule and the fast-forward rule ──


@dataclass(frozen=True)
class PullRequest:
    number: int
    title: str = ""
    author: str = ""
    head_branch: str = ""
    head_oid: str = ""
    #: True for a head in another repository; None when it could not be read.
    cross_repository: bool | None = None
    state: str = ""


def fork_refusal(
    pr: PullRequest, *, caller: str, confirm_fork: object = None, confirm_head: object = None, head: str = "",
) -> SourceError | None:
    """Why *caller* (``owner`` or ``agent``) may not start *pr* at commit *head*, or None.

    A head in the same repository is the owner's project: anyone the route admits may
    start it. A head in another repository, or one whose repository is unknown, is a
    stranger's code: an agent never, the owner only with ``confirm_fork`` equal to its
    number and ``confirm_head`` equal to the commit that is started (the page's confirm,
    or the facts of the owner's yes). The author can push after the owner looked, so a
    yes to the number alone is not a yes to the code that would run.
    """
    if pr.cross_repository is False:
        return None
    who = pr.author or "an unknown author"
    if caller != "owner":
        return SourceError(
            "fork_needs_owner",
            f"Pull request #{pr.number} comes from another repository ({who}), so its code is "
            "a stranger's. Only the owner can start it: from the Dev Fleet page after a confirm, or "
            "after their yes in a chat (pod_source_up ask_owner=true).",
        )
    if str(confirm_fork) != str(pr.number):
        return SourceError(
            "fork_needs_confirm",
            f"Pull request #{pr.number} by {who} comes from another repository. Its code builds "
            "and then runs on this computer as you. Confirm to start it.",
        )
    confirmed = confirm_head.strip().lower() if isinstance(confirm_head, str) else ""
    if not _OID_RE.fullmatch(confirmed):
        return SourceError(
            "fork_head_unconfirmed",
            f"The confirm for pull request #{pr.number} names no head commit, so nothing was started. "
            "Confirm it again on the page, which shows the commit it starts.",
        )
    if not _OID_RE.fullmatch(head or ""):
        return SourceError(
            "fork_head_unknown",
            f"The head commit of pull request #{pr.number} could not be read, so nothing was started.",
        )
    if confirmed != head:
        return SourceError(
            "fork_head_moved",
            f"Pull request #{pr.number} is at {head[:12]} now, not at {confirmed[:12]} that you confirmed. "
            "Nothing was started; look at it again and confirm the new head.",
        )
    return None


def fast_forward_refusal(*, dirty: bool | None, at: str, to: str, is_ancestor: bool | None) -> SourceError | None:
    """Why a worktree at *at* may not move to *to*, or None. Never discards work."""
    if at == to:
        return SourceError("up_to_date", "The worktree is already at the source's newest commit.")
    if dirty is None:
        return SourceError("state_unknown", "The worktree's status could not be read, so nothing was changed.")
    if dirty:
        return SourceError(
            "dirty",
            "The worktree has local changes, so it was not updated. Commit or remove them first.",
        )
    if not is_ancestor:
        return SourceError(
            "diverged",
            "The worktree has commits the source does not have, so it can only be rebuilt by "
            "hand. Nothing was changed.",
        )
    return None


# ── configured channels (generic: an edition or the owner supplies them) ──


@dataclass(frozen=True)
class Channel:
    """One ``dev_fleet.channels`` entry, validated.

    ``pattern`` is the full ref pattern (``refs/tags/<ref_pattern>`` or
    ``refs/heads/<ref_pattern>``). With ``pin_trailer`` the channel's code lives in another
    repository that vendors this one with ``git subtree``: the channel resolves to the
    commit of THIS project its newest commit names in that trailer, fetched from
    ``pin_remote``.
    """

    id: str
    label: str
    remote: str
    kind: str
    pattern: str
    order: str = "version"
    pin_trailer: str = ""
    pin_remote: str = ""


_REF_PATTERN_RE = re.compile(r"[A-Za-z0-9._/-]*\*?[A-Za-z0-9._/-]*")
_TRAILER_RE = re.compile(r"[A-Za-z][A-Za-z0-9-]{0,63}")
_MAX_CHANNELS = 20
CHANNEL_KINDS = ("tag", "branch")
CHANNEL_ORDERS = ("version", "newest_commit")


def _valid_ref_pattern(pattern: object) -> bool:
    if not isinstance(pattern, str) or not pattern or len(pattern) > 120:
        return False
    if not _REF_PATTERN_RE.fullmatch(pattern) or pattern.count("*") > 1:
        return False
    return valid_ref_part(pattern.replace("*", "x"))


def _channel(entry: dict, remotes: set[str], seen: set[str], i: int) -> Channel | str:
    """One entry as a :class:`Channel`, or the sentence that says why it is skipped."""
    cid = entry.get("id")
    if not isinstance(cid, str) or not _CHANNEL_ID_RE.fullmatch(cid) or cid in seen:
        return f"channel {i + 1}: id must be lower-case letters, digits and -, unique"
    if cid in SOURCE_KINDS:
        return f"channel {cid}: that id is a built-in source"
    label = entry.get("label")
    if not isinstance(label, str) or not label.strip() or len(label) > 60 or not label.isprintable():
        return f"channel {cid}: label must be one printable line of at most 60 characters"
    remote = entry.get("remote")
    if not isinstance(remote, str) or remote not in remotes:
        return f"channel {cid}: remote must name a git remote the checkout already has (never a URL)"
    kind = entry.get("kind")
    if kind not in CHANNEL_KINDS:
        return f"channel {cid}: kind must be tag or branch"
    pattern = entry.get("ref_pattern")
    if not _valid_ref_pattern(pattern):
        return f"channel {cid}: ref_pattern must be a ref name with at most one *"
    order = entry.get("order", "version")
    if order not in CHANNEL_ORDERS:
        return f"channel {cid}: order must be version or newest_commit"
    trailer, pin_remote = entry.get("pin_trailer"), entry.get("pin_remote")
    if (trailer is None) != (pin_remote is None):
        return f"channel {cid}: pin_trailer and pin_remote go together"
    if trailer is not None:
        if not isinstance(trailer, str) or not _TRAILER_RE.fullmatch(trailer):
            return f"channel {cid}: pin_trailer must be a trailer key such as git-subtree-split"
        if not isinstance(pin_remote, str) or pin_remote not in remotes:
            return f"channel {cid}: pin_remote must name a git remote the checkout already has"
    space = "refs/tags/" if kind == "tag" else "refs/heads/"
    return Channel(
        cid, label.strip(), remote, str(kind), space + str(pattern), str(order),
        trailer or "", pin_remote or "",
    )


def channels_from_config(section: object, remotes: set[str]) -> tuple[list[Channel], list[str]]:
    """The ``dev_fleet.channels`` entries that pass, and a note for each one skipped.

    Each entry is ``{id, label, remote, kind, ref_pattern, order}``, plus the optional pair
    ``{pin_trailer, pin_remote}``: ``remote`` is the NAME of a remote already configured in
    the checkout, ``kind`` is ``tag`` or ``branch``, ``ref_pattern`` a ref name below
    ``refs/tags/`` or ``refs/heads/`` with at most one ``*`` (the version), ``order`` is
    ``version`` (version order) or ``newest_commit``. An invalid entry is skipped with a
    note, never an error.
    """
    raw = section.get("channels") if isinstance(section, dict) else None
    if raw is None:
        return [], []
    if not isinstance(raw, list):
        return [], ["dev_fleet.channels must be a list"]
    out: list[Channel] = []
    problems: list[str] = []
    seen: set[str] = set()
    for i, entry in enumerate(raw):
        if i >= _MAX_CHANNELS:
            problems.append(f"only the first {_MAX_CHANNELS} channels are read")
            break
        got = _channel(entry, remotes, seen, i) if isinstance(entry, dict) else f"channel {i + 1} is not an object"
        if isinstance(got, str):
            problems.append(got)
            continue
        seen.add(got.id)
        out.append(got)
    return out, problems


def _pattern_match(pattern: str, ref: str) -> str | None:
    """The part of *ref* the ``*`` of *pattern* stands for (the ref's last part without a star), or None."""
    if "*" not in pattern:
        return ref.rsplit("/", 1)[-1] if ref == pattern else None
    head, tail = pattern.split("*", 1)
    if ref.startswith(head) and ref.endswith(tail) and len(ref) > len(head) + len(tail):
        part = ref[len(head) : len(ref) - len(tail)] if tail else ref[len(head) :]
        return part if valid_ref_part(part) else None
    return None


# ── git, through release_worktree's runners (seams the tests replace) ──


def _rw() -> Any:
    from . import release_worktree

    return release_worktree


async def _network_tier() -> str:
    return await asyncio.to_thread(_rw()._network_tier)


async def _ls_remote(repo: str, remote: str, patterns: list[str], mode: str) -> dict[str, str]:
    """``{ref: oid}`` the *remote* advertises for *patterns*; a peeled tag's commit wins."""
    # An annotated tag's commit is on its own ``<tag>^{}`` line, which ls-remote lists
    # only for a pattern that matches it: a tag named exactly, or ending after its ``*``.
    peeled = [f"{p}^{{}}" for p in patterns if p.startswith("refs/tags/")]
    rc, out, err = await _rw()._run_network_git(
        ["git", "-C", repo, "ls-remote", remote, *patterns, *peeled], mode=mode, timeout=60
    )
    if rc != 0:
        raise SourceError(
            "ls_remote_failed",
            (_rw()._error_detail(err) or "git ls-remote failed") + _rw()._private_remote_hint(mode),
        )
    refs: dict[str, str] = {}
    for line in (out or "").splitlines():
        parts = line.split()
        if len(parts) != 2 or not _OID_RE.fullmatch(parts[0]):
            continue
        oid, ref = parts
        if ref.endswith("^{}"):
            refs[ref[:-3]] = oid
        else:
            refs.setdefault(ref, oid)
    return refs


async def _fetch_one(repo: str, remote: str, ref: str, mode: str) -> None:
    """Fetch the objects of one ref, writing no ref (``release_worktree``'s flags)."""
    rc, _out, err = await _rw()._run_network_git(
        [
            "git", "-C", repo, "-c", "fetch.bundleURI=", "fetch", "--no-auto-maintenance",
            "--no-tags", "--no-write-fetch-head", "--refmap=", "--no-recurse-submodules",
            remote, ref,
        ],
        mode=mode,
        timeout=300,
    )
    if rc != 0:
        raise SourceError(
            "fetch_failed",
            f"cannot fetch {runtime._redact(ref)}: {_rw()._error_detail(err)}" + _rw()._private_remote_hint(mode),
        )


async def _git(args: list[str], cwd: str) -> Any:
    """One strict local git step (``release_worktree._local_git``)."""
    return await _rw()._local_git(args, cwd)


async def _git_ok(args: list[str], cwd: str, what: str) -> str:
    try:
        proc = await _git(args, cwd)
    except Exception as exc:  # noqa: BLE001 - every failure is one refusal
        code = "sandbox_unavailable" if type(exc).__name__ == "SandboxUnavailableError" else "git_failed"
        raise SourceError(code, f"{what}: {runtime._redact(str(exc))}") from None
    if proc.returncode != 0:
        raise SourceError("git_failed", f"{what}: {_rw()._error_detail(proc.stderr)}")
    return str(proc.stdout or "")


async def _git_rc(args: list[str], cwd: str) -> int:
    try:
        return int((await _git(args, cwd)).returncode)
    except Exception:  # noqa: BLE001
        return -1


async def _check_ref_format(ref: str, repo: str) -> None:
    """git's own ``check-ref-format`` on *ref* (a full ``refs/...`` name)."""
    if await _git_rc(["check-ref-format", ref], repo) != 0:
        raise SourceError("invalid_ref", f"git refuses the ref {runtime._redact(ref)!r}.")


async def _remotes(repo: str) -> set[str]:
    out = await _git_ok(["remote"], repo, "cannot list the checkout's remotes")
    return {line.strip() for line in out.splitlines() if line.strip()}


# ── pull requests (gh, when it is signed in) ──


async def read_pr(number: str) -> PullRequest | None:
    """``gh pr view`` of one pull request of the upstream, or None when gh cannot answer."""
    from . import fleet_state

    owner_repo = await fleet_state._get_owner_repo()
    if not owner_repo:
        return None
    rc, out, _ = await runtime._run_cmd(
        [
            "gh", "pr", "view", number, "--repo", owner_repo, "--json",
            "number,title,author,headRefName,headRefOid,isCrossRepository,state",
        ],
        timeout=15,
    )
    if rc != 0:
        return None
    try:
        row = json.loads(out)
    except ValueError:
        return None
    return _pr_from_row(row)


def _pr_from_row(row: object) -> PullRequest | None:
    if not isinstance(row, dict) or not isinstance(row.get("number"), int):
        return None
    author = row.get("author")
    cross = row.get("isCrossRepository")
    oid = row.get("headRefOid") if isinstance(row.get("headRefOid"), str) else ""
    head = row.get("headRefName") if isinstance(row.get("headRefName"), str) else ""
    return PullRequest(
        number=row["number"],
        title=runtime._redact(str(row.get("title") or ""))[:200],
        author=str(author.get("login") or "")[:64] if isinstance(author, dict) else "",
        head_branch=head if valid_ref_part(head) else "",
        head_oid=oid if _OID_RE.fullmatch(oid) else "",
        cross_repository=cross if isinstance(cross, bool) else None,
        state=str(row.get("state") or ""),
    )


def _pr_row(pr: PullRequest) -> dict[str, Any]:
    """A pull request as the picker reads it."""
    return {"number": pr.number, "title": pr.title, "author": pr.author, "head": pr.head_branch,
            "commit": pr.head_oid, "fork": pr.cross_repository is not False}


async def one_pr(number: str) -> dict[str, Any] | None:
    """The picker's row of one pull request its list does not hold, or None when gh cannot answer."""
    _checkout()
    pr = await read_pr(parse_source(f"pr:{number}").value)
    return _pr_row(pr) if pr is not None else None


async def open_prs(limit: int = 100) -> list[PullRequest] | None:
    """The upstream's open pull requests, newest first, or None when gh cannot answer."""
    from . import fleet_state

    owner_repo = await fleet_state._get_owner_repo()
    if not owner_repo:
        return None
    rc, out, _ = await runtime._run_cmd(
        [
            "gh", "pr", "list", "--repo", owner_repo, "--state", "open", "--limit", str(limit),
            "--json", "number,title,author,headRefName,headRefOid,isCrossRepository,state",
        ],
        timeout=20,
    )
    if rc != 0:
        return None
    try:
        rows = json.loads(out)
    except ValueError:
        return None
    return [pr for pr in (_pr_from_row(r) for r in rows if isinstance(rows, list)) if pr]


# ── resolve ──


@dataclass
class Resolved:
    source: Source
    remote: str
    #: The ref the worktree's record follows ("" for a source that follows none).
    ref: str
    oid: str
    #: The local branch to create and track, or "" for a detached worktree.
    branch: str = ""
    label: str = ""
    pr: PullRequest | None = None
    #: The owner's own judgement is needed before an agent may start it.
    owner_only: str = ""
    #: What the chain fetches from *remote* when it is not *ref* (main for the nightly,
    #: the pinned commit for a vendored channel).
    fetch_ref: str = ""
    #: When the nightly was built, as the feed or the workflow run says it.
    built: str = ""


def release_versions(refs: dict[str, str]) -> dict[str, dict[str, str]]:
    """``{kind: {version: commit}}`` of every release tag in an ``ls-remote`` answer."""
    out: dict[str, dict[str, str]] = {k: {} for k in _RELEASE_KINDS}
    for ref, oid in refs.items():
        if ref.startswith("refs/tags/"):
            got = classify_tag(ref[len("refs/tags/") :])
            if got:
                out[got[0]][got[1]] = oid
    return out


def newest(kind: str, versions: dict[str, dict[str, str]]) -> str:
    """The version ``<kind>`` with no version picks: the insider channel's newest is the
    newest across candidates and bare releases (it serves a stable build that is newer)."""
    pool = set(versions[kind]) | (set(versions["stable"]) if kind == "insider" else set())
    return max(pool, key=_version_key) if pool else ""


async def _resolve_release(source: Source, *, repo: str, remote: str, mode: str) -> Resolved:
    kind = source.kind
    if kind == "insider" and source.value and _STABLE_RE.fullmatch(source.value):
        # A bare version on the insider channel is that stable release.
        kind = "stable"
    if not source.value:
        prefix = f"refs/tags/{_LTS_PREFIX}*" if kind == "lts" else "refs/tags/v*"
        versions = release_versions(await _ls_remote(repo, remote, [prefix], mode))
        pick = newest(kind, versions)
        if not pick:
            raise SourceError("not_advertised", f"No {kind} release is published on {remote} yet.")
        if kind == "insider" and _STABLE_RE.fullmatch(pick):
            kind = "stable"
        source = Source(kind, pick)
    tag = release_tag(kind, source.value)
    ref = f"refs/tags/{tag}"
    refs = await _ls_remote(repo, remote, [ref], mode)
    if ref not in refs:
        raise SourceError("not_advertised", f"{remote} does not advertise {tag}.")
    return Resolved(Source(kind, source.value), remote, ref, refs[ref], label=tag)


# ── the nightly: a main commit, found through the public feed ──

_PUB_DATE_RE = re.compile(r"(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z")
_DEV_STAMP_RE = re.compile(r"\.dev(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})")
_MAX_FEED_BYTES = 64 * 1024


async def _read_feed() -> dict | None:
    """The nightly feed's manifest, or None when it cannot be read."""
    import aiohttp

    try:
        timeout = aiohttp.ClientTimeout(total=15)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get(NIGHTLY_FEED_URL, allow_redirects=False) as resp:
                if resp.status != 200:
                    return None
                raw = await resp.content.read(_MAX_FEED_BYTES + 1)
    except Exception:  # noqa: BLE001 - an unreadable feed takes the GitHub path
        return None
    if len(raw) > _MAX_FEED_BYTES:
        return None
    try:
        doc = json.loads(raw.decode("utf-8"))
    except ValueError:
        return None
    return doc if isinstance(doc, dict) else None


def feed_commit_time(doc: dict) -> int | None:
    """The feed's ``pub_date`` as seconds since the epoch, or None."""
    import calendar

    m = _PUB_DATE_RE.fullmatch(str(doc.get("pub_date") or ""))
    if not m:
        return None
    return calendar.timegm(tuple(int(x) for x in m.groups()) + (0, 0, 0))  # type: ignore[arg-type]


def built_on(version: object, fallback: str = "") -> str:
    """When a nightly was built, from its wheel stamp (``<base>.devYYYYMMDDhhmm...``)."""
    m = _DEV_STAMP_RE.search(str(version or ""))
    if m:
        y, mo, d, h, mi = m.groups()
        return f"{y}-{mo}-{d} {h}:{mi} UTC"
    return fallback


async def _nightly_from_gh() -> tuple[str, str] | None:
    """``(head_sha, created)`` of the nightly workflow's newest successful run, or None."""
    from . import fleet_state

    owner_repo = await fleet_state._get_owner_repo()
    if not owner_repo:
        return None
    rc, out, _ = await runtime._run_cmd(
        [
            "gh", "run", "list", "--repo", owner_repo, "--workflow", _NIGHTLY_WORKFLOW,
            "--status", "success", "--limit", "1", "--json", "headSha,createdAt",
        ],
        timeout=20,
    )
    if rc != 0:
        return None
    try:
        rows = json.loads(out)
    except ValueError:
        return None
    row = rows[0] if isinstance(rows, list) and rows and isinstance(rows[0], dict) else {}
    sha, created = str(row.get("headSha") or ""), str(row.get("createdAt") or "")
    if not _OID_RE.fullmatch(sha):
        return None
    m = _PUB_DATE_RE.fullmatch(created)
    return sha, (f"{m[1]}-{m[2]}-{m[3]} {m[4]}:{m[5]} UTC" if m else "")


async def _resolve_nightly(*, repo: str, remote: str, mode: str) -> Resolved:
    """The main commit the newest nightly was built from.

    The feed's ``pub_date`` is that commit's commit time: the one first-parent commit of
    the remote's main with exactly that time. None or more than one is refused with the
    reason. Only when the feed cannot be read, the nightly workflow's newest successful run
    (with the GitHub CLI) names it, and it must be on main.
    """
    base = repository.BASE_BRANCH
    main_ref = f"refs/heads/{base}"
    refs = await _ls_remote(repo, remote, [main_ref], mode)
    if main_ref not in refs:
        raise SourceError("not_advertised", f"{remote} does not advertise {base}.")
    main_oid = refs[main_ref]
    feed = await _read_feed()
    when = feed_commit_time(feed) if feed is not None else None
    if feed is not None and when is None:
        raise SourceError("nightly_unmatched", "The nightly feed names no readable build date.")
    if when is None:
        found = await _nightly_from_gh()
        if found is None:
            raise SourceError(
                "nightly_unreadable",
                "The nightly feed could not be read, and the GitHub CLI is not signed in to ask "
                "the nightly workflow instead. Start from main for the newest code.",
            )
        oid, built = found
    else:
        built = built_on(feed.get("version") if feed else "", "")
    await _fetch_one(repo, remote, main_ref, mode)
    await _verify_fetched(repo, main_oid)
    if when is not None:
        out = await _git_ok(
            ["--no-replace-objects", "rev-list", "--first-parent", f"--max-age={when}",
             f"--min-age={when}", main_oid, "--"],
            repo,
            "cannot read main's history",
        )
        matches = [line.strip() for line in out.splitlines() if _OID_RE.fullmatch(line.strip())]
        if len(matches) != 1:
            raise SourceError(
                "nightly_unmatched",
                (f"No commit on {base}" if not matches else f"{len(matches)} commits on {base}")
                + f" has the nightly's commit time ({feed.get('pub_date') if feed else ''}), so "
                "Dev Fleet cannot tell which commit it was built from.",
            )
        oid = matches[0]
    elif await _git_rc(["--no-replace-objects", "merge-base", "--is-ancestor", oid, main_oid], repo) != 0:
        raise SourceError(
            "nightly_unmatched",
            f"The nightly workflow's newest successful run built {oid[:12]}, which is not on {base}.",
        )
    label = f"nightly: {base} at {oid[:7]}" + (f", built {built}" if built else "")
    return Resolved(Source("nightly"), remote, "", oid, label=label, fetch_ref=main_ref, built=built)


# ── configured channels, resolved ──


async def _newest_by_commit(repo: str, ch: Channel, versions: dict[str, tuple[str, str]], mode: str) -> str:
    """The version whose commit is the newest: its candidates fetched, their times read."""
    if len(versions) > _MAX_CHANNELS:
        raise SourceError(
            "name_a_version",
            f"Channel {ch.label} lists {len(versions)} versions; name one (channel:{ch.id}:<version>).",
        )
    best, best_time = "", -1
    for part, (ref, oid) in versions.items():
        await _fetch_one(repo, ch.remote, ref, mode)
        when = (await _git_ok(["--no-replace-objects", "show", "-s", "--format=%ct", oid, "--"], repo,
                              "cannot read a channel commit")).strip()
        if when.isdigit() and int(when) > best_time:
            best, best_time = part, int(when)
    return best


async def _pinned(repo: str, ch: Channel, ref: str, oid: str, mode: str) -> str:
    """The commit of this project the channel's commit vendors: the newest ``pin_trailer``."""
    await _fetch_one(repo, ch.remote, ref, mode)
    await _verify_fetched(repo, oid)
    out = await _git_ok(
        ["--no-replace-objects", "log", "-n", "500", f"--format=%(trailers:key={ch.pin_trailer},valueonly,separator=%x20)",
         oid, "--"],
        repo,
        "cannot read the channel's history",
    )
    for line in out.splitlines():
        value = line.strip().split(" ")[0].lower() if line.strip() else ""
        if _OID_RE.fullmatch(value):
            return value
    raise SourceError(
        "no_pin", f"Channel {ch.label}'s newest 500 commits carry no {ch.pin_trailer} trailer naming a commit."
    )


def _no_version(ch: Channel) -> str:
    """The one line for a channel whose pattern matches nothing on its remote."""
    return f"Channel {ch.label} lists no version on {ch.remote}."


async def _resolve_channel(source: Source, *, repo: str, remote: str, mode: str) -> Resolved:
    section = await asyncio.to_thread(repository._load_dev_fleet_cfg)
    channels, _ = channels_from_config(section, await _remotes(repo))
    ch = next((c for c in channels if c.id == source.value), None)
    if ch is None:
        raise SourceError("unknown_channel", f"No channel {source.value!r} is configured (or its entry is invalid).")
    refs = await _ls_remote(repo, ch.remote, [ch.pattern], mode)
    versions = {part: (ref, oid) for ref, oid in refs.items() if (part := _pattern_match(ch.pattern, ref)) is not None}
    if not versions:
        raise SourceError("not_advertised", _no_version(ch))
    if source.version:
        pick = source.version
    elif ch.order == "newest_commit":
        pick = await _newest_by_commit(repo, ch, versions, mode)
    else:
        pick = max(versions, key=_version_key)
    if pick not in versions:
        raise SourceError("not_advertised", f"Channel {ch.label} has no version {pick!r}.")
    ref, oid = versions[pick]
    own = "" if ch.remote == remote else "remote"
    chosen = Source("channel", ch.id, pick)
    if not ch.pin_trailer:
        return Resolved(chosen, ch.remote, ref, oid, label=f"{ch.label} {pick}".strip(), owner_only=own)
    pin = await _pinned(repo, ch, ref, oid, mode)
    return Resolved(
        chosen, ch.pin_remote, "", pin,
        label=f"{ch.label}: this project at {pin[:7]}",
        owner_only="" if ch.remote == remote and ch.pin_remote == remote else "remote",
        fetch_ref=pin,
    )


async def resolve(source: Source, *, repo: str, mode: str) -> Resolved:
    """*source* as the one object the remote advertises for it."""
    remote = await repository._upstream_remote()
    base = repository.BASE_BRANCH
    if source.kind == "nightly":
        return await _resolve_nightly(repo=repo, remote=remote, mode=mode)
    if source.kind == "main":
        ref = f"refs/heads/{base}"
        refs = await _ls_remote(repo, remote, [ref], mode)
        if ref not in refs:
            raise SourceError("not_advertised", f"{remote} does not advertise {base}.")
        return Resolved(source, remote, ref, refs[ref], label=f"{base} at {refs[ref][:7]}")
    if source.kind in _RELEASE_KINDS:
        return await _resolve_release(source, repo=repo, remote=remote, mode=mode)
    if source.kind == "branch":
        if source.value == base:
            return await resolve(Source("main"), repo=repo, mode=mode)
        ref = f"refs/heads/{source.value}"
        await _check_ref_format(ref, repo)
        refs = await _ls_remote(repo, remote, [ref], mode)
        if ref not in refs:
            raise SourceError("not_advertised", f"{remote} has no branch {source.value!r}.")
        return Resolved(source, remote, ref, refs[ref], branch=source.value, label=source.value)
    if source.kind == "pr":
        pr = await read_pr(source.value) or PullRequest(int(source.value))
        if pr.state and pr.state != "OPEN":
            raise SourceError("pr_not_open", f"Pull request #{pr.number} is {pr.state.lower()}.")
        if pr.cross_repository is False and pr.head_branch:
            ref = f"refs/heads/{pr.head_branch}"
            await _check_ref_format(ref, repo)
            refs = await _ls_remote(repo, remote, [ref], mode)
            if ref not in refs:
                raise SourceError("not_advertised", f"{remote} has no branch {pr.head_branch!r}.")
            return Resolved(
                Source("branch", pr.head_branch), remote, ref, refs[ref],
                branch=pr.head_branch, label=f"#{pr.number} {pr.title}", pr=pr,
            )
        ref = f"refs/pull/{pr.number}/head"
        refs = await _ls_remote(repo, remote, [ref], mode)
        if ref not in refs:
            raise SourceError("not_advertised", f"{remote} does not advertise pull request #{pr.number}.")
        if pr.head_oid and pr.head_oid != refs[ref]:
            raise SourceError(
                "provenance_mismatch",
                f"GitHub and the remote disagree on pull request #{pr.number}'s head; try again.",
            )
        return Resolved(source, remote, ref, refs[ref], label=f"#{pr.number} {pr.title}", pr=pr, owner_only="fork")
    if source.kind == "commit":
        out = await _git_ok(
            ["--no-replace-objects", "rev-parse", "--verify", "--quiet", "--end-of-options", f"{source.value}^{{commit}}"],
            repo,
            f"no commit {source.value} in this checkout (fetch its branch first)",
        )
        oid = out.strip()
        if not _OID_RE.fullmatch(oid):
            raise SourceError("not_found", f"no commit {source.value} in this checkout.")
        return Resolved(Source("commit", oid), remote, "", oid, label=oid[:12])
    if source.kind == "channel":
        return await _resolve_channel(source, repo=repo, remote=remote, mode=mode)
    raise SourceError("invalid_source", "Unknown source.")


# ── worktrees and their recorded source ──

#: The record of the source a worktree was made from, in its git admin folder, named by
#: this app so another app's record there is never read or overwritten.
_RECORD = owned("source.json")
#: The names a record is read under, newest first.
_RECORD_NAMES = (_RECORD, LEGACY_SOURCE_RECORD) if APP_NAME == DEFAULT_APP_NAME else (_RECORD,)


def worktrees_dir(repo: str) -> str:
    return str(Path(repo) / ".worktrees")


async def _registered(repo: str) -> list[dict]:
    out = await _git_ok(["worktree", "list", "--porcelain"], repo, "cannot list the worktrees")
    return repository._parse_worktree_porcelain(out)


async def _admin_dir(path: str) -> str | None:
    try:
        out = await _git_ok(["rev-parse", "--absolute-git-dir"], path, "")
    except SourceError:
        return None
    return out.strip() or None


async def read_record(path: str) -> dict | None:
    """The source a worktree was made from (its git admin folder's record), or None."""
    admin = await _admin_dir(path)
    if not admin:
        return None
    doc = await asyncio.to_thread(_read_record_file, Path(admin))
    if not isinstance(doc, dict):
        return None
    try:
        parse_source(doc.get("source"))
    except SourceError:
        return None
    if not isinstance(doc.get("ref"), str) or (doc["ref"] and not doc["ref"].startswith("refs/")):
        return None
    return doc


def _read_record_file(admin: Path) -> object:
    """The first record :data:`_RECORD_NAMES` finds in *admin*, parsed, or None."""
    for name in _RECORD_NAMES:
        try:
            raw = (admin / name).read_text(encoding="utf-8")[:4096]
        except FileNotFoundError:
            continue
        except OSError:
            return None
        try:
            return json.loads(raw)
        except ValueError:
            return None
    return None


async def _write_record(path: str, record: dict) -> None:
    admin = await _admin_dir(path)
    if not admin:
        return
    text = json.dumps(record, sort_keys=True)
    await asyncio.to_thread(lambda: (Path(admin) / _RECORD).write_text(text, encoding="utf-8"))


#: The record's keys for the commit the chain last built in the worktree and the commit its
#: pod on this computer last booted from: a later run skips a step only for that commit.
BUILT = "built"
BOOTED = "booted"


async def _mark(path: str, key: str, oid: str) -> None:
    """Record in *path*'s source record that step *key* finished for *oid*.

    A worktree with no record (a branch checked out by hand) keeps none, and so never
    skips a step."""
    record = await read_record(path)
    if record is not None:
        record[key] = oid
        await _write_record(path, record)


async def _marked(path: str, key: str) -> str:
    record = await read_record(path) if path else None
    value = record.get(key) if record else None
    return value if isinstance(value, str) else ""


async def find_existing(repo: str, resolved: Resolved) -> dict | None:
    """The worktree already made from *resolved*'s source (or checked out on its branch)."""
    for entry in await _registered(repo):
        path = entry.get("path") or ""
        if not path or repository._same_path(path, repo):
            continue
        if resolved.branch and entry.get("branch") in (resolved.branch, f"refs/heads/{resolved.branch}"):
            return {"path": path, "name": os.path.basename(path), "head": entry.get("head") or ""}
        record = await read_record(path)
        if record and record.get("source") == resolved.source.spelling:
            return {"path": path, "name": os.path.basename(path), "head": entry.get("head") or ""}
    return None


async def _add_worktree(repo: str, resolved: Resolved, name: str) -> str:
    """Claim ``.worktrees/<name>``, add the worktree at the verified oid, read it back."""
    rw = _rw()
    parent = worktrees_dir(repo)
    dest = os.path.join(parent, name)
    await asyncio.to_thread(os.makedirs, parent, exist_ok=True)
    try:
        await asyncio.to_thread(os.mkdir, dest)
    except FileExistsError:
        raise SourceError("path_exists", f"{name} already exists under .worktrees; remove it first.") from None
    branch_exists = bool(resolved.branch) and await _git_rc(
        ["show-ref", "--verify", "--quiet", f"refs/heads/{resolved.branch}"], repo
    ) == 0
    if resolved.branch and branch_exists:
        await rw._release_claim(dest)
        raise SourceError(
            "branch_exists",
            f"This checkout already has a local branch {resolved.branch!r} that no worktree uses. "
            "Check it out in a worktree, or delete it, then try again.",
        )
    args = ["--no-replace-objects", "worktree", "add"]
    args += ["-b", resolved.branch, dest, resolved.oid] if resolved.branch else ["--detach", dest, resolved.oid]
    try:
        proc = await _git(args, repo)
    except Exception as exc:  # noqa: BLE001
        await rw._release_claim(dest)
        raise SourceError("git_failed", f"git worktree add did not complete: {runtime._redact(str(exc))}") from None
    if proc.returncode != 0:
        await rw._release_claim(dest)
        raise SourceError("git_failed", f"git worktree add failed: {rw._error_detail(proc.stderr)}")
    landed = (await _git_ok(["--no-replace-objects", "rev-parse", "HEAD"], dest, "cannot read the new worktree")).strip()
    if landed != resolved.oid:
        left = await rw._remove_own_worktree(repo, dest)
        raise SourceError("git_failed", f"the new worktree is not at the resolved commit{left}")
    if resolved.branch:
        await _git_ok(["config", f"branch.{resolved.branch}.remote", resolved.remote], repo, "cannot set the branch's remote")
        await _git_ok(["config", f"branch.{resolved.branch}.merge", resolved.ref], repo, "cannot set the branch's upstream")
    await _write_record(
        dest,
        {"source": resolved.source.spelling, "remote": resolved.remote, "ref": resolved.ref, "oid": resolved.oid,
         "label": resolved.label, "created_at": time.time()},
    )
    return dest


async def _preflight(repo: str) -> None:
    """``release_worktree``'s early refusals: a checkout filter, a partial clone."""
    from ._host import checkout_filter_reason

    try:
        offending = await asyncio.to_thread(checkout_filter_reason, repo)
    except Exception as exc:  # noqa: BLE001
        raise SourceError("git_failed", f"cannot read the checkout-filter config: {runtime._redact(str(exc))}") from None
    if offending:
        raise SourceError(
            "filter_declared",
            f"this repository configures a content filter ({runtime._redact(offending)}) that git would run on checkout.",
        )
    listing = await _git_ok(["config", "--list", "-z"], repo, "cannot read the clone's config")
    if _rw()._promisor_in_force(listing):
        raise SourceError("partial_clone", "the main checkout is a partial clone; hydrate it first.")


async def _verify_fetched(repo: str, oid: str) -> None:
    out = await _git_ok(
        ["--no-replace-objects", "rev-parse", "--verify", "--quiet", f"{oid}^{{commit}}"],
        repo,
        "the remote did not provide the advertised commit",
    )
    if out.strip() != oid:
        raise SourceError("provenance_mismatch", "the remote did not provide the advertised commit")


async def fast_forward(path: str, oid: str, *, branch_mode: bool) -> None:
    """Move *path* to *oid*, fast-forward only; refuse with the reason otherwise."""
    head = (await _git_ok(["--no-replace-objects", "rev-parse", "HEAD"], path, "cannot read the worktree")).strip()
    dirty = await repository._real_dirty(path)
    ancestor = await _git_rc(["--no-replace-objects", "merge-base", "--is-ancestor", head, oid], path) == 0
    refused = fast_forward_refusal(dirty=dirty, at=head, to=oid, is_ancestor=ancestor)
    if refused is not None:
        raise refused
    if branch_mode:
        await _git_ok(["--no-replace-objects", "merge", "--ff-only", "--no-edit", oid], path, "fast-forward failed")
    else:
        await _git_ok(["--no-replace-objects", "checkout", "--detach", oid], path, "fast-forward failed")


# ── the chain ──

STEPS = ("resolve", "fetch", "worktree", "build", "start")
STOP_AFTER = ("worktree", "build", "start")


@dataclass
class Job:
    id: str
    source: str
    host: str
    stop_after: str
    caller: str
    status: str = "running"
    steps: dict[str, str] = field(default_factory=lambda: {s: "pending" for s in STEPS})
    name: str = ""
    label: str = ""
    oid: str = ""
    updated: bool = False
    code: str = ""
    error: str = ""
    detail: str = ""
    port: int | None = None
    #: The owner's yes to stopping a Windows pod, and so deleting its data, to update it.
    confirm_reset: bool = False
    created_at: float = field(default_factory=time.time)

    def view(self) -> dict[str, Any]:
        return {
            "id": self.id, "source": self.source, "host": self.host or "local", "stop_after": self.stop_after,
            "status": self.status, "steps": [{"key": k, "state": v} for k, v in self.steps.items()],
            "name": self.name, "label": self.label, "commit": self.oid[:12], "updated": self.updated,
            "code": self.code, "error": self.error, "detail": self.detail, "port": self.port,
        }


_JOBS: dict[str, Job] = {}
_MAX_JOBS = 20
_CHAIN_LOCK = LoopBoundLock()
#: The calls the chain makes to start, build and restart: the pod tools' own verbs.
PodVerbs = Callable[[str, dict[str, Any]], Awaitable[dict[str, Any]]]
_PROVISION_POLL_SECS = 3.0
_PROVISION_MAX_SECS = 1800.0
#: How long a start on another host is followed until its pod answers: the host builds
#: the pod as part of the start, which takes minutes.
_REMOTE_UP_MAX_SECS = 2700.0
#: Status reads of a pod on another host that may fail in a row before the start is
#: reported as not confirmed (one failed read is a host that did not answer once).
_REMOTE_READ_MISSES = 5


def job(job_id: object) -> Job | None:
    return _JOBS.get(job_id) if isinstance(job_id, str) else None


def _remember(new: Job) -> None:
    _JOBS[new.id] = new
    for old in sorted(_JOBS.values(), key=lambda j: j.created_at)[: max(0, len(_JOBS) - _MAX_JOBS)]:
        if old.status != "running":
            _JOBS.pop(old.id, None)


def _audit(operation: str, outcome: str, target: str, error: str = "") -> None:
    from ._host import audit

    try:
        audit(operation, outcome, resources=runtime._redact(target), error=runtime._redact(error))
    except Exception:  # noqa: BLE001 - an audit row never breaks the chain
        runtime.logger.warning("%s: source-pod audit row failed", APP_NAME, exc_info=True)


async def _default_verbs(verb: str, body: dict[str, Any]) -> dict[str, Any]:
    """The pod tools' own verbs (``agent_pod_api``), so every gate they hold holds here."""
    from . import agent_pod_api

    call = {
        "up": agent_pod_api.pod_up_response,
        "restart": agent_pod_api.pod_restart_response,
        "reset": agent_pod_api.page_pod_restart_response,
        "provision": agent_pod_api.pod_provision_start_response,
        "provision_status": agent_pod_api.pod_provision_status_response,
        "status": lambda b: agent_pod_api.pod_status_response(b.get("worktree"), b.get("host")),
    }[verb]
    resp = await call(body)
    raw = resp.body.decode("utf-8", "replace") if isinstance(resp.body, bytes) else "{}"
    try:
        doc = json.loads(raw)
    except ValueError:
        doc = {}
    doc = doc if isinstance(doc, dict) else {}
    doc["_status"] = resp.status
    return doc


def _failed(doc: dict[str, Any]) -> str | None:
    if int(doc.get("_status") or 200) >= 400 or doc.get("ok") is False:
        return str(doc.get("error") or doc.get("code") or "the call failed")
    return None


async def start(
    source_text: object,
    *,
    host: object = None,
    stop_after: object = "start",
    caller: str = "agent",
    confirm_fork: object = None,
    confirm_head: object = None,
    confirm_reset: object = None,
    verbs: PodVerbs | None = None,
) -> Job:
    """Check the request, then run the chain in the background; returns the job at once.

    A refusal found before anything runs (a bad source, a stop step, a busy chain) is a
    :class:`SourceError`. Everything after is the job's state.
    """
    source = parse_source(source_text)
    if stop_after not in STOP_AFTER:
        raise SourceError("invalid_stop_after", "stop_after is worktree, build or start.")
    from . import hosts_seam

    refused = hosts_seam.pod_host_refusal(host)
    if refused is not None:
        raise SourceError(str(refused["code"]), str(refused["error"]))
    host_id = "" if hosts_seam.is_local(host) else str(host).strip()
    _checkout()  # refused before a job starts, as every other refusal found now
    if not repository.owner_chose():
        # A fetch and a worktree land in its git directory: not into a checkout nobody chose.
        raise SourceError(repository.NOT_CHOSEN, repository.NOT_CHOSEN_TEXT)
    if any(j.status == "running" for j in _JOBS.values()):
        raise SourceError("chain_busy", "Another source is being set up; wait for it, then try again.")
    new = Job(
        uuid.uuid4().hex[:12], source.spelling, host_id, str(stop_after), caller,
        confirm_reset=confirm_reset is True,
    )
    _remember(new)
    task = asyncio.ensure_future(_run(new, source, (confirm_fork, confirm_head), verbs or _default_verbs))
    _TASKS.add(task)
    task.add_done_callback(_TASKS.discard)
    return new


_TASKS: set[asyncio.Future] = set()


def _checkout() -> str:
    """The resolved checkout, or the one-sentence refusal when there is none to use (one
    place for every source call: nothing set, gone, moved, not a Kiro Crew checkout)."""
    try:
        return repository._repo()
    except repository.RepoUnavailable as exc:
        raise SourceError("repo_unavailable", str(exc)) from None


async def _run(j: Job, source: Source, confirm: tuple[object, object], verbs: PodVerbs) -> None:
    step = "resolve"
    try:
        async with _CHAIN_LOCK:
            repo = _checkout()
            mode = await _network_tier()
            j.steps[step] = "active"
            resolved = await resolve(source, repo=repo, mode=mode)
            j.label, j.oid = resolved.label, resolved.oid
            if resolved.pr is not None or resolved.owner_only == "fork":
                pr = resolved.pr or PullRequest(int(source.value))
                if resolved.owner_only == "fork":
                    refused = fork_refusal(
                        pr, caller=j.caller, confirm_fork=confirm[0], confirm_head=confirm[1], head=resolved.oid,
                    )
                    if refused is not None:
                        raise refused
            if resolved.owner_only == "remote" and j.caller != "owner":
                raise SourceError(
                    "channel_needs_owner",
                    "That channel reads a remote other than the checkout's own, so only the owner "
                    "can start it: from the Dev Fleet page, or after their yes in a chat "
                    "(pod_source_up ask_owner=true).",
                )
            j.steps[step] = "done"
            step = "fetch"
            j.steps[step] = "active"
            existing = await find_existing(repo, resolved)
            want = resolved.fetch_ref or resolved.ref
            if want:
                await _fetch_one(repo, resolved.remote, want, mode)
            await _verify_fetched(repo, resolved.oid)
            _audit("dev_fleet_source_fetch", "success", f"{resolved.source.spelling} {resolved.oid[:12]}")
            j.steps[step] = "done"
            step = "worktree"
            j.steps[step] = "active"
            await _preflight(repo)
            current = False
            path = ""
            if existing is not None:
                j.name, path = existing["name"], existing["path"]
                j.updated = True
                try:
                    await fast_forward(existing["path"], resolved.oid, branch_mode=bool(resolved.branch))
                    _audit("dev_fleet_source_update", "success", f"{j.name} {resolved.oid[:12]}")
                except SourceError as exc:
                    if exc.code != "up_to_date":
                        raise
                    current, j.detail = True, exc.text
            else:
                taken = {os.path.basename(e.get("path") or "") for e in await _registered(repo)}
                j.name = derive_name(resolved.source, resolved.oid, taken)
                path = await _add_worktree(repo, resolved, j.name)
                _audit("dev_fleet_source_worktree", "success", f"{j.name} {resolved.source.spelling}")
            j.steps[step] = "done"
        if j.stop_after == "worktree":
            _skip(j, ("build", "start"))
            j.status = "done"
            return
        step = "build"
        if j.host or (current and await _marked(path, BUILT) == resolved.oid):
            # On a launched host the pod is built there, as part of its start; a
            # worktree at the source's commit that a run already built has nothing new
            # to build. Being at the commit alone is not that: a build may have failed,
            # or a run may have stopped after the worktree.
            j.steps[step] = "skipped"
        else:
            j.steps[step] = "active"
            await _build(j, verbs)
            await _mark(path, BUILT, resolved.oid)
            j.steps[step] = "done"
        if j.stop_after == "build" and not j.host:
            j.steps["start"] = "skipped"
            j.status = "done"
            return
        step = "start"
        j.steps[step] = "active"
        if (current and not j.host and await _marked(path, BOOTED) == resolved.oid
                and await _running(j.name)):
            # Its pod runs and was booted from this commit; one booted from an older
            # commit is restarted below.
            j.steps[step] = "skipped"
        else:
            # Marked only when the pod was started: an ``up`` that found it running
            # left it on the commit it booted from, so a later run still restarts it.
            if await _start_pod(j, verbs) and not j.host:
                await _mark(path, BOOTED, resolved.oid)
            if j.host:
                # A start on another host is only sent: the host builds and boots the
                # pod. The step stays active until the pod answers, or fails as it did.
                await _await_remote_up(j, verbs)
            j.steps[step] = "done"
        j.status = "done"
    except SourceError as exc:
        j.steps[step] = "failed"
        j.status, j.code, j.error = "failed", exc.code, exc.text
        _audit(f"dev_fleet_source_{step}", "denied", f"{j.source} {j.name}", exc.text)
    except Exception as exc:  # noqa: BLE001 - every failure is one line on the job
        j.steps[step] = "failed"
        j.status, j.code = "failed", "chain_failed"
        j.error = f"{step} did not complete ({type(exc).__name__})"
        runtime.logger.warning("%s: source chain failed at %s", APP_NAME, step, exc_info=True)


def _skip(j: Job, steps: tuple[str, ...]) -> None:
    for s in steps:
        if j.steps[s] == "pending":
            j.steps[s] = "skipped"


async def _build(j: Job, verbs: PodVerbs) -> None:
    started = await verbs("provision", {"worktree": j.name})
    why = _failed(started)
    run_id = started.get("run_id")
    if why and not run_id:
        raise SourceError("build_failed", why)
    waited = 0.0
    while waited < _PROVISION_MAX_SECS:
        snap = await verbs("provision_status", {"worktree": j.name, "run_id": run_id})
        status = snap.get("status")
        if status and status != "running":
            if status == "done" and snap.get("exit_code") in (0, None):
                return
            tail = [str(x) for x in (snap.get("output") or [])][-3:]
            raise SourceError("build_failed", "The build failed: " + (" | ".join(tail) or str(status)))
        if _failed(snap):
            raise SourceError("build_failed", _failed(snap) or "")
        await asyncio.sleep(_PROVISION_POLL_SECS)
        waited += _PROVISION_POLL_SECS
    raise SourceError("build_failed", "The build did not finish within 30 minutes.")


#: A Windows pod to update is running, and nobody has said its data may be deleted.
RESET_NEEDS_YES = "pod_reset_needs_yes"
_RESET_TEXT = (
    "The worktree is updated and built, but its pod still runs the older commit. A Windows pod "
    "cannot restart: updating it stops the pod and deletes its data. The owner confirms that on "
    "the Dev Fleet page; or stop the pod (pod_down), then start the source again."
)

#: What ``up`` answers for a pod it found running and left running, not started.
_NOT_STARTED = ("already_running", "recorded_for_next_boot")


async def _start_pod(j: Job, verbs: PodVerbs) -> bool:
    """Start or restart the job's pod; whether it was started from the worktree now.

    A Windows pod cannot restart and keep its data. Its update is the fleet row's Restart
    (``reset``: stop, which deletes the data, then start), and only after the owner's yes.
    """
    body: dict[str, Any] = {"worktree": j.name}
    if j.host:
        body["host"] = j.host
    verb = "restart" if j.updated and not j.host and await _running(j.name) else "up"
    if verb == "restart" and runtime.IS_WINDOWS:
        if not j.confirm_reset:
            raise SourceError(RESET_NEEDS_YES, _RESET_TEXT)
        verb = "reset"
    doc = await verbs(verb, body)
    why = _failed(doc)
    if why:
        # Another process's lock on the worktree keeps its own code.
        raise SourceError("busy_elsewhere" if doc.get("code") == "busy_elsewhere" else "start_failed", why)
    port = doc.get("port")
    j.port = port if isinstance(port, int) else None
    return verb == "restart" or doc.get("code") not in _NOT_STARTED


async def _await_remote_up(j: Job, verbs: PodVerbs) -> None:
    """Follow the pod on ``j.host`` until it is up; raise :class:`SourceError` when it fails."""
    body = {"worktree": j.name, "host": j.host}
    waited, misses = 0.0, 0
    while waited < _REMOTE_UP_MAX_SECS:
        snap = await verbs("status", body)
        if _failed(snap):
            misses += 1
            if misses >= _REMOTE_READ_MISSES:
                raise SourceError(
                    "start_unconfirmed",
                    "The start was sent, but the host did not answer whether the pod runs: "
                    + (_failed(snap) or ""),
                )
        else:
            misses = 0
            if snap.get("failed") is True or snap.get("phase") == "failed":
                raise SourceError(
                    "start_failed", str(snap.get("error") or "The pod did not start on the host.")
                )
            if snap.get("stuck") is True and snap.get("stuck_reason") == "job_not_running":
                raise SourceError("start_failed", "The host's start job ended before the pod was up.")
            if snap.get("status") == "up" and not snap.get("in_flight") and not snap.get("stuck"):
                port = snap.get("port")
                if isinstance(port, int):
                    j.port = port
                return
        await asyncio.sleep(_PROVISION_POLL_SECS)
        waited += _PROVISION_POLL_SECS
    raise SourceError("start_unconfirmed", "The pod was not up on the host within 45 minutes.")


async def _running(name: str) -> bool:
    from . import pod_cli

    try:
        return name in (await pod_cli.listing()).pods
    except Exception:  # noqa: BLE001 - unknown reads as not running: up is the safe verb
        return False


# ── the picker's list ──


def _line(version: str) -> tuple[int, int]:
    key = _version_key(version)
    return (key[0], key[1])


def recent_lines(versions: dict[str, dict[str, str]]) -> set[tuple[int, int]]:
    """The current and the previous release line (``x.y``) across stable and insider tags."""
    lines = {_line(v) for kind in ("stable", "insider") for v in versions[kind]}
    return set(sorted(lines, reverse=True)[:2])


def _rows(found: dict[str, str], keep: set[tuple[int, int]] | None) -> list[dict[str, str]]:
    rows = [{"version": v, "commit": oid[:12]} for v, oid in found.items() if keep is None or _line(v) in keep]
    rows.sort(key=lambda r: _version_key(r["version"]), reverse=True)
    return rows


async def _nightly_row(repo: str, mode: str) -> dict[str, Any]:
    try:
        got = await _resolve_nightly(repo=repo, remote=await repository._upstream_remote(), mode=mode)
    except SourceError as exc:
        return {"available": False, "label": "", "commit": "", "built": "", "note": exc.text, "code": exc.code}
    return {"available": True, "label": got.label, "commit": got.oid[:12], "built": got.built, "note": NIGHTLY_TEXT,
            "code": ""}


async def _existing(repo: str) -> dict[str, str]:
    """``{spelling: worktree}`` for each worktree a source made, and each branch checked out."""
    out: dict[str, str] = {}
    for entry in await _registered(repo):
        path = entry.get("path") or ""
        if not path or repository._same_path(path, repo):
            continue
        name = os.path.basename(path)
        branch = str(entry.get("branch") or "")
        if branch.startswith("refs/heads/"):
            out.setdefault(f"branch:{branch[len('refs/heads/'):]}", name)
        record = await read_record(path)
        if record:
            out[str(record["source"])] = name
    return out


async def list_sources(*, with_prs: bool = True) -> dict[str, Any]:
    """What the picker and ``pod_sources`` show: channels, versions, branches, pull requests.

    Stable and insider list the current and previous release line only; ``older`` counts
    the rest, which the picker finds by its typed version (``stable:0.9.0``).
    """
    repo = _checkout()
    mode = await _network_tier()
    remote = await repository._upstream_remote()
    refs = await _ls_remote(repo, remote, ["refs/heads/*", "refs/tags/v*", f"refs/tags/{_LTS_PREFIX}*"], mode)
    versions = release_versions(refs)
    keep = recent_lines(versions)
    branches = []
    for ref, oid in refs.items():
        if ref.startswith("refs/heads/"):
            name = ref[len("refs/heads/") :]
            if valid_ref_part(name) and name != repository.BASE_BRANCH:
                branches.append({"name": name, "commit": oid[:12]})
    branches.sort(key=lambda r: r["name"])
    stable, insider = _rows(versions["stable"], keep), _rows(versions["insider"], keep)
    prs = await open_prs() if with_prs else None
    section = await asyncio.to_thread(repository._load_dev_fleet_cfg)
    channels, problems = channels_from_config(section, await _remotes(repo))
    extra = []
    for ch in channels:
        row: dict[str, Any] = {
            "id": ch.id, "label": ch.label, "remote": ch.remote, "kind": ch.kind, "order": ch.order,
            "pinned": bool(ch.pin_trailer), "versions": [], "error": "",
            "owner_only": ch.remote != remote or (bool(ch.pin_remote) and ch.pin_remote != remote),
        }
        try:
            found = await _ls_remote(repo, ch.remote, [ch.pattern], mode)
        except SourceError as exc:
            row["error"] = exc.text
            extra.append(row)
            continue
        parts = {p for r in found if (p := _pattern_match(ch.pattern, r)) is not None}
        row["versions"] = sorted(parts, key=_version_key if ch.order == "version" else str, reverse=True)[:50]
        if not parts:
            # The same line a start of it answers, so the picker says why it is empty.
            row["error"] = _no_version(ch)
        extra.append(row)
    main_oid = refs.get(f"refs/heads/{repository.BASE_BRANCH}", "")
    newest_insider = newest("insider", versions)
    return {
        "remote": remote,
        "existing": await _existing(repo),
        "note": SOURCE_BUILD_NOTE,
        "main": {"name": repository.BASE_BRANCH, "commit": main_oid[:12]},
        "nightly": await _nightly_row(repo, mode),
        "insider": insider,
        "insider_newest": newest_insider,
        "stable": stable,
        "stable_newest": newest("stable", versions),
        "lts": _rows(versions["lts"], None)[:20],
        "older": {
            "stable": len(versions["stable"]) - len(stable),
            "insider": len(versions["insider"]) - len(insider),
        },
        "branches": branches[:500],
        "prs": None if prs is None else [_pr_row(p) for p in prs],
        "channels": extra,
        "channel_problems": problems,
    }


async def moved_sources() -> list[dict[str, Any]]:
    """Each worktree made from a source whose advertised commit moved since: ``{name, source, at, now}``."""
    repo = _checkout()
    mode = await _network_tier()
    remote = await repository._upstream_remote()
    records = []
    for entry in await _registered(repo):
        path = entry.get("path") or ""
        if not path or repository._same_path(path, repo):
            continue
        record = await read_record(path)
        if record and record.get("ref") and record.get("remote") == remote:
            records.append((os.path.basename(path), entry.get("head") or "", record))
    if not records:
        return []
    refs = await _ls_remote(repo, remote, sorted({r["ref"] for _n, _h, r in records}), mode)
    out = []
    for name, head, record in records:
        now = refs.get(record["ref"], "")
        if now and head and now != head:
            out.append({"name": name, "source": record["source"], "at": head[:12], "now": now[:12]})
    return out


__all__ = (
    "Channel",
    "Job",
    "NIGHTLY_FEED_URL",
    "NIGHTLY_TEXT",
    "SOURCE_BUILD_NOTE",
    "PullRequest",
    "Source",
    "SourceError",
    "channels_from_config",
    "classify_tag",
    "derive_name",
    "fast_forward_refusal",
    "fork_refusal",
    "job",
    "list_sources",
    "moved_sources",
    "one_pr",
    "parse_source",
    "start",
    "valid_ref_part",
)
