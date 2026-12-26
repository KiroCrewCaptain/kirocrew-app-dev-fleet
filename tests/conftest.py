"""Test-suite floor for the Dev Fleet app.

The suite is Kiro Crew's own Dev Fleet tests, moved here with the app. In Kiro
Crew they ran under that repository's conftest floor; this file restates the part
of that floor they rely on:

* **Data home and HOME.** Kiro Crew (a pinned test dependency, see
  ``tests/requirements.txt``) resolves its data home from ``KIROCREW_HOME`` and
  per-user paths from ``HOME``. Both are pointed at a throwaway directory BEFORE
  anything imports Kiro Crew, so no test reads or writes the operator's real
  ``~/.kiro/crew`` or home.
* **Git.** Git's auto maintenance is turned off for every git a test starts, and
  a fixed identity is set through the environment, so a commit works on a runner
  with no account identity (``git_maintenance_helpers.py``).
* **Imports.** The helper modules beside the tests are imported by name, and the
  app's ``backend`` package from the repository root, as the gateway's backend
  launcher (``backend/launch.py``) imports it.
"""

from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
from collections.abc import Iterator
from pathlib import Path

import pytest

TESTS = Path(__file__).resolve().parent
ROOT = TESTS.parent
for _p in (str(TESTS), str(ROOT)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

_SESSION_HOME = Path(tempfile.mkdtemp(prefix="kca-dev-fleet-home-"))
(_SESSION_HOME / "home").mkdir()
os.environ["HOME"] = str(_SESSION_HOME / "home")
os.environ["USERPROFILE"] = str(_SESSION_HOME / "home")
os.environ["KIROCREW_HOME"] = str(_SESSION_HOME / "crew")
# Repository discovery must not find the checkout this suite happens to run in.
os.environ.pop("KIROCREW_DEVFLEET_REPO", None)
os.environ.pop("KIROCREW_PROJECT_DIR", None)

from git_maintenance_helpers import git_global_config_text  # noqa: E402

_GIT_GLOBAL = _SESSION_HOME / "gitconfig"
_GIT_GLOBAL.write_text(git_global_config_text(), encoding="utf-8")
os.environ["GIT_CONFIG_GLOBAL"] = str(_GIT_GLOBAL)
os.environ["GIT_CONFIG_NOSYSTEM"] = "1"
for _k, _v in (
    ("GIT_AUTHOR_NAME", "Dev Fleet Tests"),
    ("GIT_AUTHOR_EMAIL", "dev-fleet-tests@example.invalid"),
    ("GIT_COMMITTER_NAME", "Dev Fleet Tests"),
    ("GIT_COMMITTER_EMAIL", "dev-fleet-tests@example.invalid"),
):
    os.environ[_k] = _v

# Kiro Crew's test tree exposes this helper from its conftest; the moved tests
# import it from there by name.
from kiro_crew.testing.links import make_dir_link  # noqa: E402,F401

# The host-service floor (no real systemctl/launchctl/schtasks mutation, no
# systemd user session for the test process tree), as Kiro Crew's suite has it.
from host_service_floor import (  # noqa: E402,F401
    _block_host_service_mutation,
    _fail_on_refused_real_reclaim_write,
    _no_real_cgroup_reclaim_write,
    _no_systemd_user_session,
    real_user_session,
)


def pytest_unconfigure(config: pytest.Config) -> None:
    shutil.rmtree(_SESSION_HOME, ignore_errors=True)


@pytest.fixture(autouse=True, scope="session")
def _per_run_temp_base(tmp_path_factory: pytest.TempPathFactory) -> Iterator[Path]:
    """Give each pytest process (each xdist worker) its own temp root.

    Kiro Crew's rootdir conftest does the same. The sync tests stage snapshots
    under the temp root and ``_sweep_staged_sync_tempdirs`` removes the ones a
    test left behind; with one shared root a worker's sweep deletes another
    worker's staging mid-write. pytest's ``basetemp`` is resolved first so it
    stays outside this root, which is removed at the end.
    """
    tmp_path_factory.getbasetemp()
    previous_tempdir = tempfile.tempdir
    names = ("TMPDIR", "TEMP", "TMP")
    previous_env = {name: os.environ.get(name) for name in names}
    base = Path(tempfile.mkdtemp(prefix=f"kc-df-{os.getpid()}-"))
    tempfile.tempdir = str(base)
    for name in names:
        os.environ[name] = str(base)
    try:
        yield base
    finally:
        tempfile.tempdir = previous_tempdir
        for name, value in previous_env.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value
        shutil.rmtree(base, ignore_errors=True)


@pytest.fixture
def _floor_monkeypatch() -> Iterator[pytest.MonkeyPatch]:
    """The floor's OWN ``MonkeyPatch``, never the shared ``monkeypatch``.

    As in Kiro Crew's rootdir conftest: a test that calls ``monkeypatch.undo()``
    mid-way must not also drop the floor's data-home pin, so the floor patches
    through an instance of its own, undone after the test's.
    """
    mp = pytest.MonkeyPatch()
    yield mp
    mp.undo()


@pytest.fixture(scope="session")
def _xdg_config_root(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tmp_path_factory.mktemp("xdg")


@pytest.fixture(autouse=True)
def _isolate_xdg_and_launchd(_xdg_config_root: Path, _floor_monkeypatch: pytest.MonkeyPatch) -> None:
    """No test writes a real systemd drop-in or launchd agent.

    Kiro Crew's ``test/conftest_floor_seams.py``: the Make Live drop-in resolves
    under ``$XDG_CONFIG_HOME`` (falling back to ``~/.config``), and the launchd
    paths are module globals bound from ``Path.home()`` at import, so both are
    pinned under a session temp directory.
    """
    import importlib

    _floor_monkeypatch.setenv("XDG_CONFIG_HOME", str(_xdg_config_root))
    root = _xdg_config_root / "launchd"
    launcher = root / "live-gateway"
    plist_dir = root / "LaunchAgents"
    plist_path = plist_dir / "dev.kirocrew.gateway.plist"
    log_dir = root / "Logs"
    eager: dict[str, dict[str, object]] = {
        "kiro_crew.service.macos": {
            "PLIST_DIR": plist_dir,
            "PLIST_PATH": plist_path,
            "LOG_DIR": log_dir,
            "STDOUT_LOG": log_dir / "gateway.log",
            "STDERR_LOG": log_dir / "gateway.err",
            "LIVE_PROGRAM": launcher,
        },
        "kiro_crew.service.common": {"launchd_live_program": lambda: launcher},
    }
    for name, attrs in eager.items():
        try:
            module = importlib.import_module(name)
        except Exception:  # noqa: BLE001 - a missing module must not break collection
            continue
        for attr, value in attrs.items():
            _floor_monkeypatch.setattr(module, attr, value, raising=False)


@pytest.fixture(autouse=True)
def _isolated_data_home(tmp_path: Path, _floor_monkeypatch: pytest.MonkeyPatch) -> None:
    """A fresh data home per test, so no test sees another's app records."""
    home = tmp_path / "_crew_home"
    home.mkdir()
    _floor_monkeypatch.setenv("KIROCREW_HOME", str(home))


@pytest.fixture(autouse=True)
def gateway_ctx(
    tmp_path: Path, _isolated_data_home: None, _floor_monkeypatch: pytest.MonkeyPatch
) -> object:
    """The App Kit context the gateway hands this app's hooks, bound as they bind it.

    Kiro Crew's own factory builds it for ``dev-fleet``, so a gate under test reads the
    real seam (the owner gate, the local-caller gate, the enable state, the audit
    writer, the scrubber), each of which reads the data home at call time. It is built
    from the manifest's own permissions, as the gateway builds it, so ``ctx.pods`` is
    there. A test that drives a hook with another context rebinds; the floor's patch
    restores the module.
    """
    from kiro_crew.apps.context import build_app_context

    from backend import _host

    manifest = json.loads((ROOT / "app.json").read_text(encoding="utf-8"))
    ctx = build_app_context(
        _host.APP_NAME, tmp_path / "_app_data", permissions=manifest["permissions"]
    )
    _floor_monkeypatch.setattr(_host, "_ctx", ctx)
    return ctx


@pytest.fixture(autouse=True)
def _backend_lease_client(_floor_monkeypatch: pytest.MonkeyPatch) -> None:
    """The lease client ``server.main`` installs, answered by Kiro Crew's own registry.

    In the running backend each call goes to Kiro Crew's lease route, whose handler
    takes, renews and releases the lease in the gateway's registry
    (``gateway_cutover.cutover.acquire_removal_lease``, ``leases.renew_removal_lease``,
    ``leases.release_removal_lease``). A removal under test takes its lease through
    those same calls in this process, against empty tables. A test that plays the
    gateway, which runs no removal, sets the client to ``None``.
    """
    from kiro_crew.gateway_cutover import cutover, leases

    from backend import live

    _floor_monkeypatch.setattr(leases, "_REMOVAL_LEASES", {})
    _floor_monkeypatch.setattr(leases, "_POD_STARTS", {})

    async def acquire(path: str) -> str | None:
        return cutover.acquire_removal_lease(path)

    async def renew(token: str) -> bool:
        return leases.renew_removal_lease(token)

    async def release(token: str) -> None:
        leases.release_removal_lease(token)

    _floor_monkeypatch.setattr(live, "_REMOVAL_LEASE_CLIENT", (acquire, renew, release))


@pytest.fixture
def backend_pointer(_floor_monkeypatch: pytest.MonkeyPatch):
    """The pointer provider ``server.main`` installs, answering as Kiro Crew's route.

    In the running backend each read goes to ``GET /api/gateway/live-target``
    (``pointer_broker.GatewayPointerBroker``); here it answers ``state``, which reports
    nothing live or staged until a test sets it, and records each read's ``fresh``.
    Installed, this process reads pointer state as the backend does, so it is opt-in:
    a test that plays the gateway, which reads no pointer, leaves it out.
    """
    from backend import live

    class _RouteAnswer:
        def __init__(self) -> None:
            self.state = live.PointerState(live=None, staged=None, staged_cancel_available=False)
            self.reads: list[bool] = []

        async def __call__(self, fresh: bool) -> live.PointerState:
            self.reads.append(fresh)
            return self.state

    answer = _RouteAnswer()
    _floor_monkeypatch.setattr(live, "_POINTER_PROVIDER", answer)
    return answer


@pytest.fixture
def audit_rows(monkeypatch: pytest.MonkeyPatch) -> list[dict]:
    """Every row the app's audit writer (``ctx.audit`` or ``audit_log``) records."""
    from kiro_crew.apps import audit_sdk

    rows: list[dict] = []

    class _Log:
        def log_api_access(self, **kw: object) -> None:
            rows.append(kw)

    monkeypatch.setattr(audit_sdk, "sel", lambda: _Log())
    return rows


@pytest.fixture
def nonbundled_python_without_user_site(monkeypatch: pytest.MonkeyPatch) -> None:
    """Model a non-bundled venv whose user site is already unavailable."""
    import site

    from kiro_crew import platform_compat

    monkeypatch.setattr(site, "ENABLE_USER_SITE", False)
    monkeypatch.setattr(platform_compat, "is_bundled_interpreter", lambda: False)


#: Module globals the backend rebinds that are lifecycle objects, not state: the pool is
#: rebuilt on its first use after a stop, so restoring a stopped one would hand it out.
_NOT_RESTORED = frozenset({("thread_pool", "_pool")})


def _rebound_globals() -> list[tuple[str, str]]:
    """Every ``(module, name)`` the backend rebinds through a ``global`` statement.

    Derived from the source, so a module global added later is covered with no list
    to keep: the defining property is "this module rebinds it", not a name pattern.
    """
    import ast

    found: list[tuple[str, str]] = []
    for path in sorted((ROOT / "backend").glob("*.py")):
        names: set[str] = set()
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Global):
                names.update(node.names)
        found += [(path.stem, n) for n in sorted(names) if (path.stem, n) not in _NOT_RESTORED]
    return found


_REBOUND = _rebound_globals()

#: The methods that change a dict, list or set in place.
_MUTATORS = frozenset({"pop", "popitem", "clear", "update", "setdefault", "append", "extend", "insert", "remove", "add", "discard"})


def _mutated_containers() -> list[tuple[str, str]]:
    """Every ``(module, name)`` of a module-level dict, list or set the backend changes in place.

    Derived from the source like :func:`_rebound_globals`: a name the module assigns a
    container at its top level and then changes inside a function (``name[k] = v``,
    ``del name[k]``, ``name.pop(...)`` and the other in-place methods). Such state needs
    no ``global`` statement, so the rebind rule alone does not see it.
    """
    import ast

    found: list[tuple[str, str]] = []
    for path in sorted((ROOT / "backend").glob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        top: set[str] = set()
        for node in tree.body:
            targets = node.targets if isinstance(node, ast.Assign) else [node.target] if isinstance(node, ast.AnnAssign) and node.value else []
            value = getattr(node, "value", None)
            container = isinstance(value, (ast.Dict, ast.List, ast.Set, ast.DictComp, ast.ListComp, ast.SetComp)) or (
                isinstance(value, ast.Call) and isinstance(value.func, ast.Name) and value.func.id in ("dict", "list", "set", "defaultdict", "OrderedDict")
            )
            if container:
                top.update(t.id for t in targets if isinstance(t, ast.Name))
        changed: set[str] = set()
        for fn in (n for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))):
            for node in ast.walk(fn):
                if isinstance(node, (ast.Assign, ast.AugAssign, ast.Delete)):
                    for t in node.targets if isinstance(node, (ast.Assign, ast.Delete)) else [node.target]:
                        if isinstance(t, ast.Subscript) and isinstance(t.value, ast.Name):
                            changed.add(t.value.id)
                elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in _MUTATORS and isinstance(node.func.value, ast.Name):
                    changed.add(node.func.value.id)
        found += [(path.stem, n) for n in sorted(top & changed) if (path.stem, n) not in _NOT_RESTORED]
    return found


_MUTATED = _mutated_containers()


@pytest.fixture(autouse=True)
def _symbolic_checkouts_stand(request: pytest.FixtureRequest, _floor_monkeypatch: pytest.MonkeyPatch) -> None:
    """Let a test name a checkout path that is not on disk (``/opt/kc``, ``/fake/main``).

    ``repository._repo()`` refuses a resolved checkout that is no longer a folder. Most
    tests stand in a symbolic path and fake git around it; for them the folder check
    answers yes. A test of the check itself is marked ``checkout_gate``.
    """
    if request.node.get_closest_marker("checkout_gate") is None:
        from backend import repository

        _floor_monkeypatch.setattr(repository, "_still_there", lambda _path: True)


@pytest.fixture(autouse=True)
def _backend_containers_put_back() -> Iterator[None]:
    """Every module-level container the backend changes in place is put back after each test.

    In place (cleared and refilled), so a module that imported the same object by name
    keeps the one it holds. Shallow: the container's own keys and items are put back.
    """
    import importlib

    kept = []
    for module, name in _MUTATED:
        value = getattr(importlib.import_module(f"backend.{module}"), name, None)
        if isinstance(value, (dict, list, set)):
            kept.append((value, value.copy()))
    yield
    for value, before in kept:
        value.clear()
        if isinstance(value, dict):
            value.update(before)
        elif isinstance(value, list):
            value.extend(before)
        else:
            value.update(before)


@pytest.fixture(autouse=True)
def _backend_globals_put_back(_floor_monkeypatch: pytest.MonkeyPatch) -> None:
    """Every module global the backend rebinds is put back after each test.

    The discovered checkout, the latched remote, the fleet's epochs, a sync's run id: a
    test that runs discovery or a startup hook used to leave them set for the next test
    on its worker, which then failed with "no Kiro Crew checkout found" or a stale cache,
    depending on which tests xdist happened to put before it. Each value is replaced by
    a shallow copy for the test, so a container it mutates in place is put back too.
    """
    import copy
    import importlib

    for module, name in _REBOUND:
        mod = importlib.import_module(f"backend.{module}")
        if hasattr(mod, name):
            value = getattr(mod, name)
            _floor_monkeypatch.setattr(mod, name, copy.copy(value) if isinstance(value, (dict, list, set)) else value)


@pytest.fixture(scope="session", autouse=True)
def _security_event_log_in_its_own_folder(tmp_path_factory: pytest.TempPathFactory) -> Iterator[None]:
    """Give the process's Security Event Log one folder for the whole run, owned by no test.

    Kiro Crew's ``kiro_crew.sel`` log is a process singleton whose daemon thread writes
    queued audit rows later, into the folder it resolved when it was built: the data home
    of whichever test audited first. That test's ``tmp_path`` is deleted when it passes
    (``tmp_path_retention_policy = failed``) and its name is reused by the next test of the
    same name prefix, so a late row from the writer recreated ``<tmp_path>/_crew_home``
    inside the NEXT test's folder, which then failed with ``FileExistsError`` (seen under
    load). Kiro Crew's own floor binds the log the same way
    (``test/conftest_floor_home.py``, ``_isolate_sel_default_dir``).
    """
    try:
        from kiro_crew import sel as _sel
    except ImportError:  # pragma: no cover - a Kiro Crew without it
        yield
        return
    original_default = _sel._default_dir
    original_instance = _sel.SecurityEventLog._instance
    folder = tmp_path_factory.mktemp("sel")
    _sel._default_dir = lambda: folder
    _sel.SecurityEventLog._instance = None
    try:
        yield
    finally:
        _sel.flush_audit_queue()
        _sel._default_dir = original_default
        _sel.SecurityEventLog._instance = original_instance


# Per-test resets of process-global Kiro Crew state the moved tests drive. Each is
# Kiro Crew's own floor fixture (``test/conftest_resets.py``), restated here.


@pytest.fixture(autouse=True)
def _fresh_reexec_environment(_floor_monkeypatch: pytest.MonkeyPatch) -> None:
    """Start every test with nothing kept for an exec successor.

    Consuming the managed-service launch marker keeps it for the gateway's own exec
    restart, and ``launched_as_managed_service`` reads it there; a value one test
    consumed must not make a later test's gateway read as service-launched.
    """
    from kiro_crew import platform_compat, platform_compat_runtime

    fresh: dict[str, str] = {}
    _floor_monkeypatch.setattr(platform_compat, "_KEPT_FOR_REEXEC", fresh)
    _floor_monkeypatch.setattr(platform_compat_runtime, "_KEPT_FOR_REEXEC", fresh)


@pytest.fixture(autouse=True)
def _drop_live_config_snapshot() -> Iterator[None]:
    """Give every test an unstarted config watcher, and leave none behind."""
    from kiro_crew.config import live

    live.reset_for_tests()
    yield
    live.reset_for_tests()


@pytest.fixture(autouse=True)
def _forget_host_exec_grant_cards() -> Iterator[None]:
    """Give every test no open host-exec grant card and no owner's no remembered.

    Kiro Crew's card (``ctx.lifecycle.request_host_exec_grant``) keeps each app's one
    open card task and the apps whose owner said no for the gateway's life; left set,
    the next test on the worker would find the card already open, or none raised at
    all. Kiro Crew's own floor clears it the same way (``test/conftest_resets_apps.py``).
    """
    card = sys.modules.get("kiro_crew.apps.host_exec_grant_card")
    if card is not None:
        card.reset()
    yield
    card = sys.modules.get("kiro_crew.apps.host_exec_grant_card")
    if card is not None:
        card.reset()


@pytest.fixture(autouse=True)
def _checkout_locks_only_in_test_repositories(
    _floor_monkeypatch: pytest.MonkeyPatch, tmp_path_factory: pytest.TempPathFactory
) -> None:
    """Take checkout locks and fetch stamps only in repositories a test made.

    Many tests sync or start pods against the real checkout a test run resolves; the
    cross-process lock would then be written into that repository's git directory,
    and parallel workers would hold each other out. Outside the session's temporary
    folder ``common_dir`` reads as None, so the action runs on its in-process
    exclusion alone, as on a checkout with no git directory.
    """
    from backend import checkout_lock

    base = os.path.realpath(tmp_path_factory.getbasetemp())
    real = checkout_lock.common_dir

    def _only_test_repos(repo: str):
        found = real(repo)
        return found if found is not None and os.path.realpath(found).startswith(base + os.sep) else None

    _floor_monkeypatch.setattr(checkout_lock, "common_dir", _only_test_repos)


@pytest.fixture(autouse=True)
def _give_back_the_sync_lock() -> Iterator[None]:
    """Release a checkout sync lock a test's stubbed run never ended.

    A real run gives it back when it ends; a test that stubs ``_start_run`` never
    ends one, and the next test's sync would find this process's own hold.
    """
    yield
    from backend import worktree_ops_sync

    worktree_ops_sync._release_sync_lock()


@pytest.fixture(autouse=True)
def _forget_remote_pod_reads(_floor_monkeypatch: pytest.MonkeyPatch) -> None:
    """Give every test no remembered remote pod phase and no cached phase bound.

    ``remote_pods`` keeps when this process first saw each remote pod's phase and the
    bound it read from ``limits()``; left set, a later test reads a bound it never
    asked for, and its calls to the fake seam differ with the order the tests ran in.
    """
    from backend import remote_pods

    _floor_monkeypatch.setattr(remote_pods, "_PHASE_SEEN", {})
    _floor_monkeypatch.setattr(remote_pods, "_BOUND_CACHE", [])


@pytest.fixture(autouse=True)
def _standalone_role(_floor_monkeypatch: pytest.MonkeyPatch) -> None:
    """Every test starts as neither process: a startup hook a test runs names one
    (``repository.set_role``), and the next test must not inherit it."""
    from backend import repository

    _floor_monkeypatch.setattr(repository, "ROLE", "standalone")
    _floor_monkeypatch.setattr(repository, "MAIN_REPO_SOURCE", repository.MAIN_REPO_SOURCE)


@pytest.fixture(autouse=True)
def _forget_host_removal_reads(_floor_monkeypatch: pytest.MonkeyPatch) -> None:
    """Give every test no remembered removal failure: its reason and when it was first seen."""
    from collections import OrderedDict

    from backend import hosts_seam

    _floor_monkeypatch.setattr(hosts_seam, "_REMOVAL_ERRORS", OrderedDict())
    _floor_monkeypatch.setattr(hosts_seam, "_FAILURES_SEEN", OrderedDict())
    _floor_monkeypatch.setattr(hosts_seam, "_LAST_READ", {})


@pytest.fixture(autouse=True)
def _forget_sandbox_launch_mark() -> Iterator[None]:
    """Forget that an entry point saw the sandbox marker."""
    from kiro_crew import sandbox_launch_mark

    sandbox_launch_mark._launched_in_sandbox = False
    yield
    sandbox_launch_mark._launched_in_sandbox = False


@pytest.fixture(autouse=True)
def _disable_dev_fleet_background_tasks(_floor_monkeypatch: pytest.MonkeyPatch) -> None:
    """Stop the backend's app-startup hook from starting its background loops.

    A test that boots the real app via ``server.create_app()`` otherwise starts
    ``_status_refresher``, a genuine network ``git fetch``, as a fire-and-forget
    task that can outlive the test. A test that wants the real refresher overrides
    ``worktree_ops._background_tasks_disabled`` itself.
    """
    _floor_monkeypatch.setenv("KIROCREW_DEVFLEET_NO_BACKGROUND", "1")


@pytest.fixture(autouse=True)
def _no_developer_overrides(_floor_monkeypatch: pytest.MonkeyPatch) -> None:
    """Keep a developer's restart timeout, proxy and managed-venv variables out."""
    from kiro_crew.apps.registry_pipeline.subprocess_env import _GIT_PROXY_ENV_KEYS

    for key in (
        "KIROCREW_RESTART_READY_TIMEOUT",
        "KIROCREW_VENV",
        *_GIT_PROXY_ENV_KEYS,
        "NO_PROXY",
        "no_proxy",
    ):
        _floor_monkeypatch.delenv(key, raising=False)


_WINDOWS_IGNORED = frozenset(
    name
    for name in (
        line.split("#", 1)[0].strip()
        for line in (TESTS / "windows-collect-ignore.txt").read_text(encoding="utf-8").splitlines()
    )
    if name
)


def pytest_ignore_collect(collection_path: Path, config: pytest.Config) -> bool | None:
    """On Windows, skip the files ``windows-collect-ignore.txt`` lists, as Kiro Crew does."""
    if sys.platform == "win32" and collection_path.name in _WINDOWS_IGNORED:
        return True
    return None
