"""Exclusion that holds across processes, named for the CHECKOUT, not for the app.

The pods, worktrees and Pull+Build of a checkout belong to the computer: another
installed app, a second copy of this one, or a script may act on the same repository
from another process, where an ``asyncio`` lock in this one cannot see it. So the
places where two actors must not run at once also take a file lock in the
repository's common git directory (``git rev-parse --git-common-dir``, shared by
every worktree of the repository), in ``kirocrew-checkout/``:

- ``sync.lock``: Pull+Build of the main checkout, held for the whole run;
- ``worktree-<digest>.lock``: one worktree's pod start, remote ship and removal, the
  digest taken over the worktree's real path;
- ``fetch.stamp``: when the repository's base branch was last fetched, so a second
  process skips a background fetch that just ran (a stamp, not a lock).

The lock is the platform's own advisory file lock (``fcntl.flock`` on POSIX,
``msvcrt.locking`` on Windows), taken without waiting: the operating system drops
it when the file closes, when the process exits and when it crashes, so a stale file
never holds anyone out. A holder removes its file as it releases it, and the files of
holders that ended (a crash leaves its file) are swept when the folder is next used; a
busy answer never names a process that ended. The holder writes who it is into the file (the process id,
the app's name, what it does and since when); a process refused reads that back and
answers "busy elsewhere" as an ordinary outcome, naming the holder when it can.

The names carry no app name on purpose: two apps driving the same checkout must meet
on the same file.
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import os
import time
from dataclasses import dataclass
from pathlib import Path
from typing import IO, Any, AsyncIterator, Iterator

from ._host import pid_identity_alive
from .app_name import APP_NAME

#: The folder under the repository's common git directory.
LOCK_DIR = "kirocrew-checkout"
#: The lock of Pull+Build of the main checkout.
SYNC = "sync"
#: The code an action answers when another process holds its lock.
BUSY_ELSEWHERE = "busy_elsewhere"
#: The stamp of the last background fetch of the base branch.
FETCH_STAMP = "fetch.stamp"
#: The longest holder note read back.
_MAX_NOTE = 2048
#: Where Windows locks the one byte it locks: past any note, so another process can still
#: read and write the note (``msvcrt.locking`` keeps others out of the bytes it locks).
_WINDOWS_LOCK_AT = 1 << 20

try:  # POSIX
    import fcntl
except ImportError:  # pragma: no cover - Windows
    fcntl = None  # type: ignore[assignment]
try:  # Windows
    import msvcrt  # type: ignore[import-not-found]
except ImportError:
    msvcrt = None  # type: ignore[assignment]


@dataclass(frozen=True)
class Held:
    """One lock this process holds: its path and the open file that holds it."""

    path: Path
    handle: IO[str]

    def release(self) -> None:
        """Release the lock and remove its file (closing the file releases the lock).

        The file is removed while it is still locked, so a process that opened it before
        and takes the lock after finds it no longer at the path and opens the new one
        (the retry in :func:`try_hold`). Where an open file cannot be removed (Windows) it stays;
        an unlocked file holds nobody out.
        """
        with contextlib.suppress(OSError):
            if _same_file(self.path, self.handle):
                os.unlink(self.path)
        with contextlib.suppress(OSError):
            _unlock(self.handle)
        with contextlib.suppress(OSError):
            self.handle.close()


@dataclass(frozen=True)
class Busy:
    """Another process holds the lock: who, as it wrote itself, when that could be read."""

    path: Path
    holder: dict[str, Any]

    def sentence(self, what: str) -> str:
        """``<what> is running in another process`` with who holds it, when known."""
        who = self.holder.get("app") if isinstance(self.holder.get("app"), str) else ""
        pid = self.holder.get("pid") if isinstance(self.holder.get("pid"), int) else 0
        doing = self.holder.get("what") if isinstance(self.holder.get("what"), str) else ""
        named = ", ".join(p for p in (f"app {who}" if who else "", f"process {pid}" if pid else "", doing) if p)
        return f"busy elsewhere: {what} is running in another process" + (f" ({named})" if named else "")

    def refusal(self, what: str) -> dict[str, Any]:
        """The ordinary answer of an action this lock held out."""
        return {"ok": False, "code": BUSY_ELSEWHERE, "error": self.sentence(what), "holder": holder_view(self.holder)}

    def held_here(self) -> bool:
        """Whether the holder is this very process (another of its own actions)."""
        return self.holder.get("pid") == os.getpid()


def _alive(pid: object) -> bool:
    """Whether process *pid* still runs (a holder's note can outlive its writer)."""
    if not isinstance(pid, int) or isinstance(pid, bool) or pid <= 0:
        return False
    if pid == os.getpid():
        return True
    # The gateway's own probe: ``os.kill(pid, 0)`` asks on POSIX but TERMINATES the
    # process on Windows. ``None`` (cannot probe) reads as alive: unsure means hands off.
    return pid_identity_alive(pid, None, None) is not False


def _same_file(path: Path, handle: IO[str]) -> bool:
    """Whether *path* still names the file *handle* has open."""
    try:
        a, b = os.fstat(handle.fileno()), os.stat(path)
    except OSError:
        return False
    return (a.st_dev, a.st_ino) == (b.st_dev, b.st_ino)


def _sweep(folder: Path, keep: Path) -> None:
    """Remove the lock files of holders that ended (the OS released their locks), and the
    stamp temp files of writers that ended. A file another process still holds cannot
    be locked here, so it is left; *keep* is the file this call is about to take."""
    try:
        entries = list(os.scandir(folder))
    except OSError:
        return
    for entry in entries:
        path = Path(entry.path)
        if path == keep or not entry.is_file(follow_symlinks=False):
            continue
        if entry.name.endswith(".lock"):
            # Only a file whose note names a process that ended: a live holder's file is
            # never touched, not even for a moment.
            if _alive(_read_note(path).get("pid")):
                continue
            try:
                fd = os.open(path, os.O_RDWR)
            except OSError:
                continue
            with os.fdopen(fd, "r+", encoding="utf-8") as handle:
                if _lock(handle):
                    with contextlib.suppress(OSError):
                        if _same_file(path, handle):
                            os.unlink(path)
                    with contextlib.suppress(OSError):
                        _unlock(handle)
        elif entry.name.startswith(f"{FETCH_STAMP}.") and entry.name.endswith(".tmp"):
            pid = entry.name[len(FETCH_STAMP) + 1 : -len(".tmp")]
            if pid.isdigit() and not _alive(int(pid)):
                with contextlib.suppress(OSError):
                    os.unlink(path)


def holder_view(holder: object) -> dict[str, Any]:
    """Who holds a lock, as an answer names it: ``pid`` and ``app``, each when known."""
    if not isinstance(holder, dict):
        return {}
    out: dict[str, Any] = {}
    pid = holder.get("pid")
    if isinstance(pid, int) and not isinstance(pid, bool) and pid > 0:
        out["pid"] = pid
    app = holder.get("app")
    if isinstance(app, str) and app:
        out["app"] = app[:64]
    return out


def _lock(handle: IO[str]) -> bool:
    """Take an exclusive lock on *handle* without waiting; False when another holds it."""
    if fcntl is not None:
        try:
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return False
        return True
    if msvcrt is not None:  # pragma: no cover - Windows
        try:
            handle.seek(_WINDOWS_LOCK_AT)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            return False
        return True
    return True  # pragma: no cover - no file lock on this platform: this process only


def _unlock(handle: IO[str]) -> None:
    if fcntl is not None:
        fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
    elif msvcrt is not None:  # pragma: no cover - Windows
        handle.seek(_WINDOWS_LOCK_AT)
        msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)


def common_dir(repo: str) -> Path | None:
    """The repository's common git directory (shared by all its worktrees), or None.

    Read from the files git keeps, with no git process: ``<checkout>/.git`` is the
    directory itself for the main checkout, or a file ``gitdir: <admin>`` for a linked
    worktree, whose admin folder names the common directory in ``commondir``.
    """
    try:
        dot = Path(repo) / ".git"
        if dot.is_dir():
            admin = dot
        elif dot.is_file():
            line = dot.read_text(encoding="utf-8")[:4096].strip()
            if not line.startswith("gitdir:"):
                return None
            admin = Path(line[len("gitdir:"):].strip())
            if not admin.is_absolute():
                admin = (Path(repo) / admin)
        else:
            return None
        pointer = admin / "commondir"
        if pointer.is_file():
            rel = pointer.read_text(encoding="utf-8")[:4096].strip()
            common = Path(rel) if Path(rel).is_absolute() else admin / rel
        else:
            common = admin
        common = Path(os.path.realpath(common))
    except (OSError, ValueError):
        return None
    return common if common.is_dir() else None


def worktree_lock_name(path: str) -> str:
    """The lock name of one worktree: a digest of its real path, the same in every process."""
    real = os.path.realpath(path)
    return "worktree-" + hashlib.sha256(real.encode("utf-8", "surrogatepass")).hexdigest()[:16]


def _read_note(path: Path) -> dict[str, Any]:
    try:
        with open(path, encoding="utf-8") as f:
            doc = json.loads(f.read(_MAX_NOTE) or "{}")
    except (OSError, ValueError):
        return {}
    return doc if isinstance(doc, dict) else {}


def try_hold(repo: str, name: str, *, what: str) -> Held | Busy | None:
    """Take lock *name* of *repo*'s checkout now: :class:`Held`, :class:`Busy`, or
    None when the lock cannot be made at all (no git directory, not writable), which
    leaves the action to this process's own exclusion as before."""
    base = common_dir(repo)
    if base is None:
        return None
    folder = base / LOCK_DIR
    path = folder / f"{name}.lock"
    try:
        folder.mkdir(mode=0o700, exist_ok=True)
    except OSError:
        return None
    _sweep(folder, path)
    for _attempt in range(3):
        try:
            # Opened for update so a refused open never truncates the holder's note.
            fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o600)
            handle = os.fdopen(fd, "r+", encoding="utf-8")
        except OSError:
            return None
        if not _lock(handle):
            handle.close()
            note = _read_note(path)
            if _alive(note.get("pid")):
                return Busy(path, note)
            if _attempt == 0:
                # A note of a process that ended: another process is sweeping that file
                # or has just taken it and not written its note yet. Ask once more.
                time.sleep(0.05)
                continue
            # Never name a process that ended.
            return Busy(path, {})
        if _same_file(path, handle):
            break
        # Its holder removed the file as it released it: take the new one at the path.
        with contextlib.suppress(OSError):
            _unlock(handle)
        handle.close()
    else:
        return None
    note = {"pid": os.getpid(), "app": APP_NAME, "what": what, "since": time.time()}
    try:
        handle.seek(0)
        handle.truncate()
        handle.write(json.dumps(note))
        handle.flush()
    except OSError:
        pass
    return Held(path, handle)


@contextlib.asynccontextmanager
async def holding(repo: str, name: str, *, what: str) -> AsyncIterator[Busy | None]:
    """Hold lock *name* for the block; yields the :class:`Busy` refusal instead when
    another process holds it (the block then must not act), else None."""
    got = await asyncio.to_thread(try_hold, repo, name, what=what)
    if isinstance(got, Busy):
        yield got
        return
    try:
        yield None
    finally:
        if isinstance(got, Held):
            got.release()


@contextlib.contextmanager
def holding_sync(repo: str, name: str, *, what: str) -> Iterator[Busy | None]:
    """:func:`holding` for a caller off the event loop."""
    got = try_hold(repo, name, what=what)
    if isinstance(got, Busy):
        yield got
        return
    try:
        yield None
    finally:
        if isinstance(got, Held):
            got.release()


def fetched_recently(repo: str, within: float) -> bool:
    """Whether any process stamped a fetch of *repo* in the last *within* seconds."""
    base = common_dir(repo)
    if base is None:
        return False
    stamp = _read_note(base / LOCK_DIR / FETCH_STAMP).get("at")
    return isinstance(stamp, (int, float)) and 0 <= time.time() - stamp < within


def stamp_fetch(repo: str) -> None:
    """Record that this process fetched *repo*'s base branch now (atomically)."""
    base = common_dir(repo)
    if base is None:
        return
    folder = base / LOCK_DIR
    try:
        folder.mkdir(mode=0o700, exist_ok=True)
        tmp = folder / f"{FETCH_STAMP}.{os.getpid()}.tmp"
        tmp.write_text(json.dumps({"at": time.time(), "pid": os.getpid(), "app": APP_NAME}), encoding="utf-8")
        os.replace(tmp, folder / FETCH_STAMP)  # rename-ok: a stamp only this app family reads
    except OSError:
        pass


__all__ = (
    "BUSY_ELSEWHERE",
    "holder_view",
    "Busy",
    "FETCH_STAMP",
    "Held",
    "LOCK_DIR",
    "SYNC",
    "common_dir",
    "fetched_recently",
    "holding",
    "holding_sync",
    "stamp_fetch",
    "try_hold",
    "worktree_lock_name",
)
