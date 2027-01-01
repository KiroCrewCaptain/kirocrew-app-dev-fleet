# Porting notes: built-in → external app

This repository was ported from Kiro Crew's built-in app at
`src/kiro_crew/apps/builtins/dev_fleet/` (KiroCrew `main` at
`6d07df11cfb64f4c3fda0466165c7a0ba3efe748`), its dashboard page at
`website/src/apps/dev-fleet/`, its store art at
`website/public/app-assets/dev-fleet/`, and its tests: the 41 Dev Fleet files under
Kiro Crew's `test/` (`test_dev_fleet_*.py`, `test_devfleet_*.py`,
`test_sandbox_dev_fleet_live_target.py` and the two helper modules) and the 13 test
files beside the page.

Line numbers below refer to that commit unless they name a file in this
repository. "Gap" means something the built-in gets from Kiro Crew that an
external app has no public way to get today. Each gap is a Kiro Crew change (or an
owner decision), not a change here.

Gaps 1 and 3 are closed in Kiro Crew `main`, so a pin of this tree can adopt an
existing user's built-in record. The gaps still open below block deleting the
built-in from Kiro Crew, not pinning this copy.

## What carried over unchanged

- `app.json` `name` (`dev-fleet`), `version` (`1.0.0` at the port, `1.0.1` with the
  fixes below, `1.0.2` with the changes after those, `1.0.3` with the changes
  after that, which needs Kiro Crew 0.16.0, `1.0.4` with the changes after that,
  `1.1.0` with the changes after that, which needs Kiro Crew 0.17.0, `1.1.1` with
  the changes after that, `1.1.2` with the changes after that, `1.1.3` with
  the changes after that, `1.1.4` with the changes after that, `1.1.5` with the
  changes after that, `1.1.6` with the changes after that, `1.1.7` with the
  changes after that, `1.1.8` with the changes after that, `1.1.9` with the
  changes after that, `1.1.10` with the changes after that, `1.1.11` with the
  changes after that, `1.1.12` with the changes after that, `1.2.0` with
  the hosts, remote pods and pod sign-in of
  [their own section](#hosts-remote-pods-and-pod-sign-in-120), `1.2.1` with the
  changes after that, which needs Kiro Crew 0.19.0, `1.2.2` with the changes after
  that, `1.3.0` with **Restore installed build**, and `1.3.1` with the changes
  after that),
  `permissions`
  (`api: ["/apps/dev-fleet/api", "/apps/dev-fleet/api/*"]` plus the host routes
  of gap 3, `network`; the built-in's `terminal` is dropped, since Kiro Crew
  has no such permission and it granted nothing; 1.2.0 adds `hosts`, `hostData`
  and the entries its section names),
  `platform`, `defaultEnabled` (`false`), `skills`, and every display field.
  `tests/test_manifest_contract.py` compares them with the built-in's manifest
  (`tests/fixtures/builtin-app.json`).
- The two bundled skills, `skills/pod-e2e` and `skills/feature-demo-recording`,
  byte for byte (`tests/fixtures/builtin-skills.sha256`).
- The backend's process model: an aiohttp server the gateway spawns, sandboxes and
  reverse-proxies at `/apps/dev-fleet/api/*`, `port: "auto"`,
  `healthCheck: "/health"`, HMAC-verified on every proxied request. Every module of
  the backend is the built-in's, with only the changes in the next table.
- The in-gateway routes (`agent_pod_api.py`, `gateway_routes.py`): the same paths
  under `/api/apps/dev-fleet/`, the same methods, the same handlers and gates
  (enabled state, owner-only, Dev Fleet's own app token, loopback plus internal
  auth).
- The page's markup, class strings, behaviour and the session-storage key
  `kc-dev-fleet-undo-dismissed`.

## What changed, and why

| Built-in | Here | Why |
|---|---|---|
| `"backend": {"entryPoint": "kiro_crew.apps.builtins.dev_fleet.server"}` (`app.json:48`) | `"entryPoint": "backend/launch.py"` | A module-style entry resolves only inside the Kiro Crew package. The gateway runs a file entry as a script; `launch.py` puts the app root on `sys.path`, takes its own directory off it, and runs `backend.server` as the built-in's `python -m` did (`tests/test_spawned_backend.py`). |
| Package `register_routes(app)` picked up by the `BUILTIN_NAMES` loop (`dashboard/routes/system.py:271-301`) | `"backend": {"hooks": {"routes": "backend.gateway_hooks:register_routes"}}` | The App Kit form of in-gateway routes. `gateway_hooks.py` runs the built-in's own two `register_routes` against a recorder and hands every route to `RouteRegistry` with its path made relative, so the route tables are not restated. A disabled app's hook routes are deregistered (404); the handlers' own enabled check still runs. |
| `from kiro_crew.apps.builtins.dev_fleet import ...` | `from . import ...`, and the facade owner lists as `f"{__package__}.<owner>"` | The modules are one package wherever they load: `backend` in the spawned process, the gateway's synthetic package for the hook module. |
| `Path(__file__).parents[3]` as "the running install" (`fleet_state.py:719`), `Path(__file__)` walk (`repository.py:135`) | The backend SDK's `running_package_dir()` (level 72), through `backend/_host.py`, in `fleet_state.py`, `live_checkout.py` and `repository.py` | Those files sat inside the `kiro_crew` package; these sit in the app's own directory, so the SDK is asked for the package's: `Path(kiro_crew.__file__).resolve().parent`, read at call time, which this tree read through the private package itself until the SDK published it. The walks start at that folder, as they started at its `__init__.py`, so they answer as before. |
| `logging.getLogger("kiro_crew.apps.builtins.dev_fleet.server")` (`runtime.py:33`) | `logging.getLogger(f"{__package__}.server")` | The logger is named after the package that loaded it. |
| `host_grants.py` | Not carried | Kiro Crew reads host grants only from packages in `BUILTIN_NAMES`; a copy here would be read by nothing. See gap 2. |
| `iconUrl` / `heroImage*` as absolute `/app-assets/...` SVGs | `iconPath` / `heroImage*` / `screenshots` as repo-relative PNGs under `assets/` | A registry app's art is repo-relative, and the catalog's publish step refuses SVG for a non-builtin source. The PNGs were rendered from the built-in SVGs with headless Chromium (the icon at 512x512 on the default theme's `--bg`, with `--ico-a` / `--ico-b` resolved to its `--muted` and `--accent`; heroes at 1200x675; detail banners at 1200x288). The SVGs are kept beside them. The store screenshot is the built-in's. |
| `ui.pages` `[{"route": "/dev-fleet", "icon": "Server"}]`, page compiled into the dashboard (`website/src/apps/builtinRegistry.ts:66`) | `ui.entry: "dist/index.mjs"` (a committed ESM bundle built from `ui/src/`), `ui.pages` `[{"route": "/apps/dev-fleet", "label": "Dev Fleet"}]`, no `icon` | An installed app ships its page as a bundle AppHost loads. The legacy `/dev-fleet` route and `Server` glyph of an adopted record come from Kiro Crew's adoption pin (`legacyNav`), never from this manifest. |
| No `minKiroCrewVersion`, no `license` | `"minKiroCrewVersion": "0.19.0"`, `"license": "Apache-2.0"` | The first release line with App Kit level 115, which the hosts, the owner's yes from a chat and the confirm for a fork need (0.17.0, the minimum up to 1.2.0, is level 104). The tree itself runs from App Kit level 100 (`REQUIRED_SDK_LEVEL` in `backend/_host.py`). The newest seams are `checkout_has_venv` and `checkout_has_dist` (100), the build checks `pod up` makes, read for any checkout; below them `spawn_python` (87), the start of this interpreter on a file pinned by its sha256, `ctx.pods` (79), the `service` field of `GET /api/gateway/live-target` (78), the strict git runner `run_git_isolated` (77), the pod CLI's `pod down --json --expect-checkout --expect-missing` and `pod ls --json --usage` (76), `spawn_limited` and the `tree=` keyword of `kill_and_reap` (75), `pod ls --json --orphans` and `pod up --checkout` (73), the running package's folder, the frontend build argv and the `refresh=` keyword of the Node search (72) and the `feature-demo-recording` skill's `copy_file_nofollow` (62). The 0.13.x line is level 9, the 0.14.x line level 20, the 0.15.x line level 59 and the 0.16.0 release branch level 66, so none of them can run this backend; the 0.15.x line and older cannot run the skill's media copy either. Those lines still ship the built-in Dev Fleet. The bundled copy no longer holds the release back: a host that adopted this app serves a pod tool only while its declaration equals the bundled copy's (`tests/test_manifest_contract.py`), Kiro Crew's bundled copy is already this app's 1.1.5 (kirodotdev/KiroCrew#53257), and this release declares the same tools as 1.1.5. The license is Kiro Crew's, which the code was released under. |
| `from kiro_crew.shell_quoting import shell_quoted` (`release_worktree.py`, since kirodotdev/KiroCrew#44217) | `from .shell_quoting import shell_quoted`, a copy of that one function in `backend/shell_quoting.py` | `kiro_crew.shell_quoting` was on Kiro Crew `main` only when this copy was made: no release at or above the floor of the time (0.12.0) shipped it, so importing it made **Create worktree from latest stable** a server error on every released host. The copy is core's function and `_WINDOWS_SYNTAX` as written, the Windows syntax characters of kirodotdev/KiroCrew#50267 included; the `platform_compat` it reads the platform from is the app's `backend/_host.py`, whose `IS_WINDOWS` is the backend SDK's. `tests/test_dev_fleet_shell_quoting.py` imports `release_worktree` with the core module hidden, checks the copy against core's while the pinned commit has it, and runs core's Windows cases on the copy. |
| `from kiro_crew.loop_lock import LoopBoundLock` (`fleet_state.py`, `live.py`, `release_worktree.py`, `runtime.py`, `worktree_ops*.py`) | `from .loop_lock import LoopBoundLock`, a copy of the class in `backend/loop_lock.py` | `kiro_crew.loop_lock` is a private Kiro Crew module, so a release that moves it breaks the app. The copy is Kiro Crew's code apart from the wording of its one warning, and `tests/test_vendored_loop_lock.py` drives both through the same sequence and holds them to the same answers. |
| `kiro_crew._facade_mirror` (`live.py`, `worktree_ops.py`), `agent_scratch.scratch_root` (`scratch_worktrees.py`), `apps.proxy_auth.raw_request_target` (`http_api.py`), `apps.version.parse_version` (`release_worktree.py`), `dashboard.handlers._shared.read_bounded_json` (`gateway_routes.py`), `platform_compat.env_key_allowed` (`runtime.py`), `pod.config.SYSTEMCTL_STOP_WAIT_SECS` (`worktree_ops_pods.py`) | `backend/_facade_mirror.py` (the mirror's code as written), `backend/request_body.py` (`read_bounded_json`), `backend/_vendored.py` (the rest), and `request.raw_path` | Private Kiro Crew names, so a release that moves one breaks the app. `raw_request_target` is `request.raw_path`, so the proxy check reads that directly. `read_bounded_json` keeps only the defaults this app calls it with. `scratch_root` names the root only to say why a worktree is hidden, so it creates nothing and leaves out Kiro Crew's refusals of a Windows `KIROCREW_SCRATCH_ROOT` that is a link, a crew home, the workspace, a system folder or another account's folder. `tests/test_vendored_host_values.py` holds each to the pinned Kiro Crew's. |
| `atomic_write.read_json_or` (`repository.py`), `dashboard.handlers.worktree._checkout_filter` (`release_worktree.py`), `dep_sync.__file__`, `dep_sync.installed_package_origin`, `dep_sync.locked_console_scripts`, `dep_sync.venv_not_mapped_to`, `frontend.edition_configured` and `platform_compat.pid_exists` (`worktree_ops_sync.py`), `env.find_node_tool`, `env.node_bin_dirs` and `platform_compat.kill_and_reap` (`runtime.py`), `git_config_hooks.ConfigHookScanError` (`runtime.py`, `worktree_ops_sync.py`), `git_tmp_packs.reap_stale_tmp_packs` (`worktree_ops.py`), `hooks.safe_read_file_bytes_nolink` (`worktree_ops_pods.py`), `platform_compat.IS_WINDOWS` and `IS_POSIX` (`agent_pod_api.py`, `runtime.py`, `shell_quoting.py`, `worktree_ops_pods.py`), `platform_compat.is_link_or_junction` (`fleet_state.py`), `platform_compat.open_file_no_reparse` (`git_facts.py`) | The backend SDK's names, through `backend/_host.py`: `checkout_filter_reason`, `dep_sync_module_path`, `pid_identity_alive`, `GitHookScanError` and `read_bytes_nofollow` for the five the SDK names differently, the rest by their own names | Private Kiro Crew names, so a release that moves one breaks the app. Each SDK name is the gateway's own object or calls the private function at call time, so the check is still the gateway's. `_host` takes them at App Kit level 55 (the pull-and-build reads), below the floor's 62, and a gateway without one fails the importing module's load as the private import did. `checkout_filter_reason` reports a missing sandbox as the SDK's `SandboxUnavailableError`, which `release_worktree.py` turns into the same refusal. The sync-base prune deletes a ref only on `pid_identity_alive`'s `False`: a PID it cannot probe (`None`) stays alive, and a PID that is the supervisor an in-app restart left as this process's ancestor is pruned. Clearing the memoized `node_bin_dirs` is its own `refresh=True` now (see the next row). `tests/test_dev_fleet_host_sdk.py` pins the list and the level. |
| `from kiro_crew.dashboard.handlers.worktree import SandboxUnavailable, _run_git` (`release_worktree.py`) | The backend SDK's `run_git_isolated` (level 77) and `trusted_git_bin` (18), through `backend/_host.py`; a refused step raises the SDK's `SandboxUnavailableError`, and the network steps raise the app's own `NetworkSandboxUnavailable` | A private Kiro Crew name, so a release that moves it breaks the app. `run_git_isolated` is the route's own runner looked up at call time, so the strict tier, the hook switches and the timeout are still the gateway's. It runs the git from the fixed system folders inside the strict sandbox. On a computer where the strict sandbox is not available, or with no git in those folders, each step runs through the app's own git path instead: `runtime._run_cmd` at the strict tier, with the app's git lookup, the same switches and the same 120-second bound. git then runs exactly where the route's runner ran it before, unconfined only when the operator allows unsandboxed execution and no governed floor requires a sandbox. `tests/test_dev_fleet_release_worktree.py` pins the name, the fallback's command and that only those two refusals take it, and `tests/test_dev_fleet_host_sdk.py` pins that no backend module imports a `kiro_crew.dashboard` module. |
| The `-c` child importing `frontend.build_and_stage` (`worktree_ops_sync.py`), `env.node_bin_dirs.cache_clear()` and `platform_compat.isolated_python_argv` (`runtime.py`), and the `src/kiro_crew` checkout layout written out (`fleet_state.py`, `npm_preflight.py`, `repository.py`) | The backend SDK's `frontend_build_argv`, `node_bin_dirs(refresh=True)` (level 72) and `isolated_python_argv` (22), through `backend/_host.py`, and the layout's package folder named after `running_package_dir().name` | Private Kiro Crew names, and a program that imports one by name. The build step runs the same program on the same three paths, prepared and run `strict` through the SDK's spawn as before, under the same staging lock; the SDK's argv adds `-P`, so the child's working directory never shadows the package it imports, and `-s` where the gateway's own Python children get it. It refuses a checkout, `npm` or `git` path that is not absolute (with a drive on Windows) or holds a NUL before any list is built, so the sync then refuses in its own wording and removes what it staged; the sync's trusted lookups and checkout discovery already give absolute paths, so this is a guard. The memo is no longer cleared at an `npm not found` refusal: the next build path, which the retry resolves off the event loop, passes `refresh=True`, so the Node search walks the filesystem again once per refusal, at the retry, and finds what `ensure-node.sh` recorded in between. The CLI argv is the same function as before. The layout's package folder is read once per process. The npm preflight snapshot imports nothing that knows the layout, so the sync names the folder its build fingerprint is in (`--static-dist`); a preflight not told one never proves the build current, so the frontend steps run. `tests/test_dev_fleet_host_sdk.py` pins the names. |
| `security.redact` (`runtime._redact`), `sel.sel` (`runtime._sel`, for the rows `http_api.py`, `worktree_ops.py` and `worktree_ops_pods.py` write), `sandbox_tiers.configured_sandbox_mode`, `effective_sandbox_mode`, `_clamp_sandbox_mode_to_floor` and `_SANDBOX_MODE_ALIASES` (`release_worktree.py`) | The backend SDK's `scrub_outbound` (`runtime._redact` keeps its text), `audit_log` (`runtime._audit`), and `configured_sandbox_mode`, `effective_sandbox_mode` and `stricter_sandbox_mode`, through `backend/_host.py` | Private Kiro Crew names. `scrub_outbound` is the outbound pass an app's context runs: the same two baseline passes, then the active policy's own patterns, then a link the dashboard would hold back replaced whole, so it removes at least what `redact` did. Each audit row is now the SDK's row: an API-access row attributed `app:dev-fleet` whose operation is `dev-fleet.` plus the name the row carried before (`dev_fleet_sync`, `dev-fleet:proxy-hmac`, `pod.token`, ...), where the mutation, HMAC and auto-prune rows were tool-invocation rows (`tool_kind` `dev_fleet`) and the pod-token row named its caller `dev_fleet`. Outcome, resources and error are unchanged, and the SDK redacts them again on the way in. The network steps' tier clamp is the SDK's wrapper of the same clamp and alias table, so it answers as before and only ever raises a tier. |
| `sandbox.sandboxed_spawn_argv` and `shielded_prepare_off_loop` (`runtime.py`, `worktree_ops_pods.py`, `worktree_ops_sync.py`), `git_config_hooks.config_hook_disable_args` and `config_hook_disable_args_sandboxed_async` (`runtime.py`, `worktree_ops_sync.py`) | The backend SDK's `sandboxed_argv_async`, `git_hook_disable_args` and `git_hook_disable_args_async` with `git=` (level 70), and `INSTALL_SANDBOX_MODE` (69), through `backend/_host.py` | Private Kiro Crew names. The pod provision and the Pull + Build steps are prepared at the tiers they had (`strict` for provisioning; `standard` for the fetch and `strict` for every other sync step), and `runtime._run_cmd`'s commands at the tier each caller names, off the event loop and shielded from cancellation as before, on the loop's default worker pool where they used the subprocess pool. The release worktree's network steps (the two `ls-remote` reads and the fetch) ask for `INSTALL_SANDBOX_MODE` (`_run_cmd`'s `at_install_tier`), which the gateway resolves to the install's own tier, governed floor included, on each spawn. That action runs in the gateway process, outside any sandbox, so a `cc` or `strict` install's tier can start there; from the sandboxed backend the same request would refuse on such an install (`sandbox_unavailable`). The action's own tier read (`_network_tier`) now decides only the credential helpers and the private-remote hint. The git hook-name scan lists the names with the git the real call runs (`cmd[0]`, which can be an absolute `KIROCREW_DEVFLEET_BIN_GIT` outside the trusted directories), sandboxed at the call's or step's own tier on every path, where the default and Pull + Build scans ran that git unsandboxed. So a host with no sandbox backend now refuses at the scan (`sandbox unavailable`) rather than at the call's preparation right after it, and a git that is not the absolute path of an executable file refuses as `git hook config refused` before any git runs. A Pull + Build step whose scan or spawn preparation fails refuses the sync in those two wordings and removes the snapshots staged for it, where any error but a scan refusal escaped as a server error and left them behind. The sync's later refusals (no captured runner source, a runner that cannot be staged) remove them too, and a dependency-only snapshot that cannot be staged now refuses in the preflight's and runner's staging wording, where it escaped as a server error and left the preflight snapshot behind. The `worktree_ops` facade's type-checking block no longer names the two `sandbox` functions, and `live.py`'s no longer names `platform_compat` or `instances.run_marker`: the service probes that imported them are gone (the `service` object row below). |
| `executors.subprocess_executor` (`fleet_state.py`, `gateway_service.py`, `git_facts.py`, `live.py`, `pod_trust.py`, `repository.py`, `runtime.py`, `worktree_ops.py`, `worktree_ops_pods.py`, `worktree_ops_removal.py`, `worktree_ops_sync.py`) | `backend/thread_pool.py`'s `blocking_executor()`, a pool of the app's own that it builds with the backend SDK's `blocking_pool` (level 68), through `backend/_host.py` | A private Kiro Crew name, and a pool the gateway shares with its own teardown work. Each process builds its own when it starts the app and shuts it down when it stops it: the gateway in `backend.hooks.on_startup` and `backend.hooks.on_shutdown` (a hook the manifest now declares, which the gateway runs at a disable, an uninstall and its own shutdown), the spawned backend in `dev_fleet_startup` and `dev_fleet_cleanup`. It is the shared pool's class, whose `submit` only enqueues, with the shared pool's 8 workers, so as many blocking calls run at once as before. The app's calls and the work Kiro Crew's own code hands to its pool no longer wait on each other's workers, in either process, so a process can run up to 8 more threads than before. The threads are named `dev-fleet_<n>` (`mc-subproc_<n>` before). The stop waits for nothing and cancels nothing: a call already handed to the pool finishes, so a verb in flight when the app stops is not cut off, and a call after the stop builds a new pool, which the next stop shuts down. Every call reaches the pool from a coroutine through `run_in_executor`, and no backend code waits on an event loop from a thread, so no call on the pool waits on another one. `tests/test_dev_fleet_thread_pool.py` pins that, the worker count against the pinned Kiro Crew's, and that no module under `backend/` or `skills/` names `kiro_crew.executors` or `subprocess_executor`. |
| `apps.host_exec_grants.host_exec_granted` (`agent_pod_api.py`), `apps.manager.is_app_enabled`, `dashboard.handlers._shared.require_owner_dashboard_request` and the `request["app"]` pre-check (`gateway_routes.py`), `dashboard.origin.is_loopback`, `request_is_unix_socket` and the `internal_auth` claim (`agent_pod_api.py`) | The App Kit context the gateway hands the app's hooks: `ctx.lifecycle.host_exec_granted` (level 26), `ctx.lifecycle.is_enabled` (2), `ctx.require_owner` (1) and `ctx.is_local_internal_caller` (31), through `backend/_host.py` | Private Kiro Crew names. `gateway_hooks.py` binds the context the gateway built from this app's own record (`_host.bind`) at the routes hook, the startup hook and each route call, where its route adapter used to drop it; a context named for another app binds nothing, and with none bound each gate refuses (the spawned backend binds none). The grant and enable reads answer for `dev-fleet` alone, as before. The owner gate is the one Kiro Crew's own owner-only routes run, so it refuses every app token, Dev Fleet's own included, and the claim only picks the refusal's wording; an app token's denial row is now Kiro Crew's (operation `dev-fleet.<route row>`, source `dashboard`) where the app wrote its own. The local-caller gate is the token middleware's own verdict, the internal secret or an agent-socket capability on the unix socket or a loopback peer, and it now also refuses a request the SSM listener admitted, which looked local to the old check. It writes its own denial row (`dev-fleet.local_internal_caller`) in place of the app's `machine_guard` rows, and a caller that is both remote and unverified is now told `internal_secret_required` rather than `loopback_only`. `tests/test_dev_fleet_host_sdk.py` pins the binding, each seam's level against the pinned adoption tool, and the refusals. |
| `platform.redact_via_context`, `security.redact_credentials` and `redact_exfiltration_urls` (`agent_tools.py`), `sel.sel` (`agent_pod_api.py`, `gateway_routes.py`) | The App Kit context's `ctx.scrub.outbound` and `ctx.audit` (level 0), through `backend/_host.py`, with the backend SDK's `scrub_outbound` and `audit_log` when no context is bound | Private Kiro Crew names. The agent tools' text and refusals go through the outbound pass, the two baseline passes, then the active policy's own patterns, then a link the dashboard would hold back replaced whole, so a refusal now gets the active policy's patterns too, and the scrub removes at least what the former passes did. Each gateway-side audit row is the context's: caller `app:dev-fleet`, source `app`, operation `dev-fleet.` plus the row's former name (`dev-fleet.dev_fleet.agent.pod_up`, `dev-fleet.dev_fleet_pod_token`, `dev-fleet.dev_fleet_gateway_route_disabled`, ...), where the agent rows named `agent:dev-fleet` (source `builtin-app`) and the route rows the requesting user (source `dev_fleet_gateway`). Outcome, resources and error are unchanged; a route row no longer names the person who called, and Kiro Crew's own owner-gate row still does. A failed write never raises, where an agent row's could. The grant card's rows are now Kiro Crew's own (next row). `tests/test_dev_fleet_host_sdk.py` pins the attribution, that the scrub goes through the active policy, and that it removes what the former passes removed. |
| `apps.host_exec_grants.grant_host_exec` and `host_exec_granted`, `apps.manager.app_record_lock`, `_app_activation_denied` and `is_app_enabled`, `shared_crew.collab`, `shared_crew.decisions` and `shared_crew.owner`, `dashboard.chat_utils_slots.dashboard_slot_key`, `sel.sel`, and the dashboard state read off the request (`grant_card.py`) | The App Kit context's `ctx.lifecycle.request_host_exec_grant` (level 74), through `backend/_host.py` | Private Kiro Crew names, and a grant writer in app code. Kiro Crew's card makes the same checks, for this app's name alone: one person-only card in the calling chat, raised only while the record says on and governance permits activating the app, both read again under the record lock before the grant is written, and written only on an answer the card's shared-decision record names the owner as giving. The app now writes only the card's question, which is unchanged, the first half of its detail line ("Reject keeps pods refused.") and the refusal shown while the card is open. Kiro Crew writes the title, now "dev-fleet: allow it to run its work on this machine" where it was "Dev Fleet: allow agents to start pods", and closes the detail line ("Allow does the same as turning dev-fleet on in the App Store. If you never turned dev-fleet on, reject."). Its Security Event Log rows are Kiro Crew's: caller `app:dev-fleet`, source `app`, operation `dev-fleet.host_exec_grant`, where the app wrote `agent:dev-fleet` rows under `dev_fleet.agent.grant_card` (source `builtin-app`). There is one row for every decision, an `asked` row when the card is raised and a `denied` row naming each refusal among them, and the `allowed` row is written fail-closed before the grant, so a grant the log cannot record is not written. A record or policy that cannot be read refuses the call with the usual text, where the route answered 502. The owner's no is kept until the gateway restarts, where an update or reinstall of the app forgot it, and the card's id starts `host-exec-grant-dev-fleet-` where it started `dev-fleet-grant-`. `tests/test_dev_fleet_grant_card.py` drives the card through the context with each answer, and `tests/test_dev_fleet_host_sdk.py` pins the seam's level against the pinned adoption tool and that no backend module writes the grant, raises a card or reads the dashboard state itself. |
| `backend/live_leases.py` as `sys.modules` alias of `gateway_cutover.leases`, and `live.acquire_removal_lease` / `pod_start_reservation` reading and writing its tables | An agent's pod start holds its checkout through the App Kit context's `ctx.checkout_start_reservation` (level 57), through `backend/_host.py`; `live_leases.py` holds only this process's side of the leases it holds, with the lease timings and `LeaseOutcome` copied | Private Kiro Crew names. The registry was already the gateway's own, so nothing about which removal and which start exclude each other changes: the seam checks and records in that same registry, with no await between the check and the record. Its hold needs this app's approved exact entry `=/api/gateway/live-target/removal-lease`, read on every call, so an agent's pod start is now refused, as a start of a checkout being removed is, without it; the backend's lease calls already needed it. Each hold writes Kiro Crew's own audit row (`dev-fleet.checkout_start_reservation`). The gateway-local lease (`removal_lease` with no lease client) is gone: the gateway runs no removal, and a process without a client is now refused a lease as `unavailable`. `tests/test_vendored_host_values.py` holds the copied timings and outcome equal to the pinned Kiro Crew's, and the lease tests run against Kiro Crew's registry. |
| `apps.host_exec_grants.GRANTS_LEAF`, `config.paths.config_dir`, `atomic_write.atomic_write` and `owner_only_files.mkdirs_owner_only` (`pod_trust.py`): the pod trust record as a file of the app's own, `host-exec-grants/dev-fleet.pod-trust.json` under the data home | The App Kit context's `ctx.sealed_record` (level 54) in the gateway and the backend SDK's `read_sealed_record` and `SealedRecordUnreadable` (54) in the backend, through `backend/_host.py` (`read_record`, `write_record`), with the folder's name copied into `backend/_vendored.py` | Private Kiro Crew names, and a record path the app chose itself. The record is now `dev-fleet.record.json` in the same sealed folder, written whole by the gateway through the folder opened without following a link, with one Security Event Log row per write (`dev-fleet.sealed_record.write`; the `allowed` row is written fail-closed before the record is published, so a write the log cannot record does not land). A record that exists and cannot be read as one reads as `{}`, as an unreadable file did: it registers nothing and nothing is adopted over it. That now also covers a link, a hardlinked file and one over 64 KiB, which the old read followed or read. The old file is copied into the record once, first in both the baseline and the adoption, so on every path to either (the routes hook, which also runs at an enable, the startup hook and each agent verb), and every read falls back to it until the copy lands: only a host with neither reads as having no record, so a host whose old record was empty still trusts no discovered checkout after the update. It is located through `ctx.data_home` (26) and read with `read_bytes_nofollow` inside the folder; a link, or a file that is not a readable JSON object, is copied as `{}`, and the copy keeps only the registered checkout. The old file is never written or deleted, so a downgrade to an older release reads that file alone: it does not see a checkout adopted after the update, and on a host that never had the file it finds no record. The baseline, the copy and the adoption each write one log row the first time, and a write whose row cannot land counts as not landed (the baseline then fails closed, as for any failed write). With no context bound, neither step writes and the record reads as `{}`; the spawned backend reads it only under the app name the gateway's spawn sets. `tests/test_app_sealed_record.py` pins the copy in each start state and on each path, `tests/test_dev_fleet_pod_trust.py` keeps the trust gate's cases on the new record, and `tests/test_vendored_host_values.py` holds the folder's name equal to the pinned Kiro Crew's. |
| `pod.runtime.active_names`, `derive_port`, `health`, `pod_unit`, `pod_home`, `orphan_homes` and `systemctl` (`fleet_state.py`: the fleet rows, the pod resource readout, the pod-home sizes, the orphan count and the worktree detail) | `kirocrew pod ls --json --orphans --usage` (levels 73 and 76), one CLI child per fleet refresh, run through `runtime._run_cmd` as `pod up` and `pod status` were and read by `backend/pod_cli.py`; the worktree detail runs one `kirocrew pod ls --json` | Private Kiro Crew names. A row's running state, port and health are its listing row's, and that health is the same identity-gated probe given the pod's name, so a port another process holds still reads as foreign. The probe's timeout is the CLI's 3 seconds, where the fleet asked for 2, and the CLI probes every running pod on the host. The resource readout is the row's `usage`: the memory, CPU and task counters of its unit from the CLI's one `systemctl --user show` over every running pod, with the accounting switches applied, as the fleet's own query read them. It is null where there is none (macOS, Windows, a query that failed), and that row then shows no readout. The home size reads the row's `home`. The orphan count is the `unused` orphan rows, the homes `pod prune` reclaims, which is what `orphan_homes` listed. An orphans read the CLI refuses (a pod root it cannot list) is followed by one plain `pod ls --json --usage`, and the count is then unknown. A listing that gives no answer (30 seconds, or a spawn that fails) leaves every row not running and the totals unknown, as a failed `active_names` did. Nothing in the fleet view runs `pod status`: on Windows each `pod status --json` process creates a scheduled task, so a poll must not run one per worktree. One read stays on the pod runtime in process, because the CLI does not report it for every row yet: the build state (`prov.has_venv`, `prov.has_dist`), which `pod ls` names only for a running pod's pinned checkout; see gap 4. `tests/test_dev_fleet_pod_cli.py` pins the one call per refresh, its argv and each failure. |
| `pod.runtime.active_names`, `require_backend`, `unit_state`, `pod_home`, `recent_journal` and `pin_checkout` (`worktree_ops_pods.py`: the pod guard's unpinned check, the start's pin and its post-start check, the post-stop check, `pod logs`; `worktree_ops_removal.py`: the removal's backend gate and its active checks; `pod_trust.py`'s `pin_checked_checkout`) | `kirocrew pod up NAME --json --checkout PATH` (level 73), `pod ls --json`, `pod status NAME --json`, `pod logs NAME --json -n N` and `pod down NAME --expect-checkout PATH`, through `backend/pod_cli.py` | Private Kiro Crew names. A start hands the CLI the real path of the worktree the guard attributed, and the CLI pins and boots that path under the pod's lock and names it back as the handle's `checkout`. A handle that names another path, none, or is not JSON is a pod booted from somewhere else: `pod down --expect-checkout` stops it only while its pin still names this checkout, and the start is refused. `pod restart` takes no `--checkout`, so its handle is compared by resolved path, and an unpinned pod that is not running now refuses a restart. A removal asks `pod status` once before its pod checks and once before `git worktree remove`: `backend_present` false is a proven absence, and any other refusal (macOS with no `launchctl` among them) refuses the removal. On Windows each `pod status` process creates a scheduled task, so no poll runs one. A non-zero exit, no answer or unparseable output is a refusal, with the CLI's `pod: <msg>` text redacted. A removal now starts two to seven CLI processes, and `pod logs` needs the pod backend present. Two sequences stay in process under the pod's name lock, the Open button's token mint and `pod api`, with what else no CLI verb covers; see gap 4. |
| `pod.runtime.pod_name_mutex`, `stop_pod` and `orphan_homes`, `pod.home_liveness.unused`, the pin read and the pin's clear (`worktree_ops_pods.py`'s `_reclaim_pod_locked`: Stop on a worktree whose files are gone, and removal's teardown; `worktree_ops_removal.py`: removal's orphan scan and its in-use check) | `kirocrew pod down NAME --json --expect-checkout PATH [--expect-missing]` (level 76) and the `--orphans` rows of `pod ls --json` (73), through `backend/pod_cli.py` | Private Kiro Crew names, and a sequence the CLI now runs whole. Under the pod's name lock it compares the pin with the checkout, and with `--expect-missing` refuses while anything is at that path; then, in the same hold, it stops the pod, reclaims its home and clears the pin. It prints one object on every exit, and only its `stopped` and `reclaimed` outcomes are acted on. A removal stops a running pod only on those. It reclaims a home left behind only when that home's orphan row says nothing uses it: a row that says otherwise refuses the removal, as the in-use check did. A pin refusal there for a pin that is absent, unset or another checkout's leaves the home and goes on, as before; an unreadable pin, a stop that did not complete and a hand-over refuse. When the pod root cannot be listed, a home `pod status` names that is not there needs nothing, and one that is there gets the same `pod down`, which goes on only on `stopped` or `reclaimed`: it is reclaimed behind the CLI's own in-use check and this checkout's pin, and every refusal, a pin refusal included, refuses the removal. Stop on a worktree whose files are gone passes git's retained record with `--expect-missing`. Stop on a worktree on disk no longer deletes a home left under no pin: it reports success when no pod runs, and `kirocrew pod prune` reclaims that home. `tests/test_dev_fleet_app_worktrees.py`, `tests/test_dev_fleet_app_context.py` and `tests/test_dev_fleet_pod_down_orphan.py` pin each outcome. |
| The pod relay's teardown (`gateway_routes.py`: `handle_pod_relay` with `op` `reclaim`, `_reclaim_checkout`, `repository._find_retained_worktree_path`), bound to the gateway's own worktree record of the pod's name and run against that record's path | `POST pod-relay` relays the backend's `kirocrew pod down NAME --json --expect-checkout PATH [--expect-missing]` (`pod_cli.relayable`), and the gateway runs it only for this fleet's own worktree record of that name, with the record's path in place of the caller's (`gateway_routes._fleet_record_stop`) | The built-in's backend relays service-manager calls (`service_manager.run_relayed`), and this one relays the pod CLI's argv (the rows above say why it runs the CLI), so the same check sits on the `down` argv. The lookup is the same function: every record but the primary checkout's counts, a removed checkout's record and a locked record whose files are gone included, an ambiguous name matches none, and the caller's path must resolve to the record's. Any other stop is refused `403 not_this_fleets_worktree` with a denied audit row (`dev-fleet.dev_fleet_pod_relay`), and so is a stop on a host with no usable checkout, where no record can be read; a path with a NUL byte is refused as not relayable. The stops the backend makes already name a record's own path, so their argv is unchanged. A relayed stop of the primary checkout's pod is refused; the page's Down and the agent's `pod_down` run in the gateway, not through the relay. Reads relay as before. `tests/test_dev_fleet_pod_relay.py` pins each case. |
| `pod.env_overrides` in `_clean_env`, the `env` check of `pod_up` | A copy of its allowlist and checks in `backend/_vendored.py`, held equal to the pinned Kiro Crew's by `tests/test_vendored_host_values.py` | A private Kiro Crew name. |
| `PodConfig.load()` for where a pod's pin file lives (`_load_cfg`, read by the pin guard) | A copy of that location: `KIROCREW_POD_ENV_DIR`, else `pods` under the default data home, held equal the same way | Same reason. |
| `rt.win_backend.schtasks_bin()` for whether pods can run on Windows | The backend SDK's `trusted_system_bin("schtasks")` (level 18), the lookup that function makes | Same reason. |
| `config.loader.config_dir` (`repository.py`, `live_service.py`) | `backend/_host.data_home()`: the App Kit context's `ctx.data_home` (level 26) in the gateway, and in the spawned backend the `KIROCREW_HOME` the gateway's spawn sets (`_vendored._data_home`) | Private Kiro Crew name. The folder is the same in both processes: `ctx.data_home` is the gateway's `config_dir()` read at each access, and the spawn sets `KIROCREW_HOME` to `str(config_dir())`. Read in the backend, the home is no longer created when it is missing (the gateway created it before the spawn); a missing one reads as no config file and no pod. `tests/test_dev_fleet_host_sdk.py` pins both sources against `config_dir()`, and `tests/test_vendored_host_values.py` already holds `_data_home` equal to the pinned Kiro Crew's. |
| `boot_platform(KiroCrewConfig.load())` first in `server.main()` (`config.loader`, `platform`) | No boot | Each backend SDK name resolves the process's platform context itself on first use (composed by boot's own steps, with only the edition's policy slots installed), so the spawned backend boots nothing and no longer installs the edition's full context and registrations; none of its remaining private calls reads the context. The cost: a profile whose context cannot compose no longer stops the backend at startup. It fails each call closed instead, as `sandbox unavailable: <reason>` from a command's spawn preparation, or as the composition error raised from a git call's hook-name scan, and nothing spawns either way. `tests/test_dev_fleet_server_coverage_lifecycle.py` pins both. |
| `service.live_target.read_target`, `read_previous_target`, `validate` and `InvalidTarget` (`live.py`, `live_service.py`): the local resolve of the pointer state, a copy of Kiro Crew's own `gateway_cutover.cutover` resolver, taken when no pointer provider was installed | Kiro Crew's `GET /api/gateway/live-target` (level 34), read by the backend alone through `pointer_broker.py`, the provider `server.main()` installs on both of its branches | A private Kiro Crew name, and a second copy of the resolver behind the route. The local branch ran only in a process with no provider, which is the gateway, and no gateway-side code of this app reads the pointer: its hook routes, agent verbs and startup hook reach `live` only for `pod_start_reservation()`. So the branch, its display cache and the probes it alone used (the launchd launcher parse, the running checkout, the service definition's checkout, the staged target and the local staged-cancel check) are deleted. A pointer read in a process with no provider is now refused as `PointerUnavailable`, the outage every caller already handles, instead of being answered from the file, so this app reads the hidden pointer file nowhere. The broker's cache keeps the resolver's 30-second display TTL, which `tests/test_vendored_host_values.py` holds equal to the pinned Kiro Crew's. `tests/test_dev_fleet_live_row_checkout.py`, whose one subject was the service-definition probe, is deleted with it. |
| `sandbox.create_subprocess_limited` and `RLIMIT_PROFILE_BUILD`, `platform_compat.process_descendants` and `kill_process_tree` (`runtime.py`), and the sync runner's own `-c` bootstrap (`worktree_ops_sync.py`) | The backend SDK's `spawn_limited` and `kill_and_reap(tree=True)` (level 75) and `spawn_python` (87), through `backend/_host.py`, with every stop in `runtime._stop_tree` | Private Kiro Crew names, and a bootstrap of the app's own where the SDK now has one. `_run_cmd` and a provision start the plan `sandboxed_argv_async` issued, under the `tool` and `build` resource profiles they had. The sync starts its staged runner with `spawn_python` under `build`, pinned to the runner's bytes; a mismatch now ends the child with status 1 and one line on stderr. A stop is SIGTERM to the child's own group and a grace of at most 2 seconds on POSIX, then the SDK's kill and reap; item 4 below says what that changes. `tests/test_dev_fleet_host_sdk.py` pins the names, `tests/test_dev_fleet_spawn_seams.py` what each start is handed, and `tests/test_dev_fleet_stop_tree.py` the stop. |
| `pod.provision.has_venv` and `has_dist` (`fleet_state.py`, as `runtime.prov`) | The backend SDK's `checkout_has_venv` and `checkout_has_dist` (level 100), through `backend/_host.py` | The last private Kiro Crew import in the backend. The two SDK names are those checks, looked up at call time, so a fleet row reads as built exactly when it did, main with `require_stamp=False` as before. They take no pod name, unit, token or mutex. `tests/test_dev_fleet_host_sdk.py` pins the names and `tests/test_dev_fleet_pod_reach.py` that no backend module imports `kiro_crew.pod`. |
| `cli_server_stop.desktop_app_supervisor`, `config.loader.launched_as_managed_service`, `instances.run_marker`, `platform_compat.pid_exists`, `pod.config.DEFAULT_UNIT_PREFIX`, `pod.launchd.LABEL_PREFIX`, `sandbox.agent_confinement_evidence`, `service.common.launchd_live_program` and `service.macos`'s `PLIST_PATH`, `restart_contract_current` and `loaded_restart_contract_current` (`gateway_service.py`, `live_service.py`, `live_plan.py`: whether a service manager runs the gateway, its start identity, why a restart is manual, and the manual restart command) | The `service` object of Kiro Crew's `GET /api/gateway/live-target` (level 78), `{manager, active, start_id, reason, manual_restart_command}`, read with the pointer state through `pointer_broker.py`; the three modules are deleted, and `_own_checkout_path` moves to `live_checkout.py` | Private Kiro Crew names, and a second copy of Kiro Crew's own restart check. The object is that check's answer (`gateway_backends.restart_check`, the one the cutover acts on), so Restart shows where a restart from the dashboard runs by itself. A gateway started from a terminal, with a recorded launcher and no service unit, now shows it, where the copy, run inside the backend's sandbox, refused as confined. A service unit or LaunchAgent that is running but not set up for a restart from here now shows its remedy instead. Restart is Kiro Crew's `POST /api/restart`, which re-execs the gateway in place: on a foreground gateway the pid, its start identity, is kept, and the page comes back through the dashboard's own reload after the restart. The reason text is Kiro Crew's; the app adds only the unknown-worktree hint, while no worktree is live, to every manual reason, since the object names no status code. The fleet view reads the three fields from the one pointer read it already takes, and `/api/health` reads `start_id` from the broker's cached answer, never fresh: a restart's successor reaps every app backend, so the backend that answers after one starts with no cache. With the broker's 30-second cache over the gateway's 30-second verdict, whether Restart shows can trail a service change by up to about 60 seconds, where it trailed by up to about 30. While the pointer read fails, Restart is hidden and the reason says the service state could not be read. The backend starts no `systemctl` or `launchctl` child for any of it. `tests/test_dev_fleet_gateway_routes.py` reads the pinned Kiro Crew's own `service` object through the broker, and `tests/test_dev_fleet_host_sdk.py` pins that no backend module imports the modules behind it. |
| `pod_api` with PATCH, POST, PUT and DELETE through `allow_write` (`rt.pod_api` under `pod_name_mutex`, `_pod_api_locked`) | GET and HEAD through `ctx.pods.api` (level 79); a write is the owner's own `kirocrew pod api <worktree> PATCH ... --allow-write` | No pod credential reaches app code, and the seam sends reads only. |
| Pod sign-in through the pod's `/api/kas-login` POSTs (`pod-e2e`) | The owner signs in on the pod's own page after Open | Same reason. |
| `pod_up` and `pod_restart` return `{base_url, token}`; browser E2E with `?token=` | `{base_url, ...}` only, and every `pod up` passes `--no-token`; Open goes through `ctx.pods.mint_token` (host owner only), or the owner runs `pod-e2e.sh` | Same reason. |
| `rt.mint_token` and `rt.derive_port` in `_pod_token` (Open) | `ctx.pods.mint_token(name, expected_checkout=, request=)` | It gains the pod's lock, the pin compare and the 60 second budget. |

## Remaining gaps

1. **The pod tools move to this manifest (closed by kirodotdev/KiroCrew#33159 and
   kirodotdev/KiroCrew#33141).** Kiro Crew refused every `dev-fleet` pin while its
   core MCP table (`TOOL_APPS` in `mcp_tools/apps.py`) owned `pod_up`,
   `pod_restart`, `pod_down`, `pod_status` and `pod_ls`. kirodotdev/KiroCrew#33159
   declares them in the wheel copy's `app.json` and removes the core rows, so
   `core_named_apps()` no longer names this app. This tree carries the same
   declaration (`agentTools`, namespace `pod`, so the names agents, skills and
   policies know are kept) and serves it the same way: `backend/agent_tools.py`
   runs each tool on the same `agent_pod_api` verb and renders the same text, and
   `gateway_hooks.py` registers its one route, `POST /api/apps/dev-fleet/agent-tools`,
   in the gateway (the backend is sandboxed, so a pod verb cannot run there).
   kirodotdev/KiroCrew#33141 lists an adopted record's tools only when its block
   equals the wheel copy's tool for tool (name, description, `inputSchema`,
   `maxResultChars` and the block's `route`), so this `app.json` carries the wheel
   copy's block byte for byte (`tests/test_manifest_contract.py`). The keys
   `namespace`, `timeoutSeconds` and `result` are App Kit seam level 4; the exact
   `=/api/apps` entry of gap 3 is level 7, so a pin of this tree sets
   `minAppSdkLevel` to 7.
   Since the wheel copy was deleted, that equality is checked against the pin row's
   frozen copy (`deletedCopy.agentTools`, the 1.1.9 block), which never moves. Kiro
   Crew's later rule (the `int/dev-fleet-core` branch) lists a tool equal to that
   frozen copy at once on an adopted or registry install, and holds every changed or
   new tool until the owner approves it on the app's page, re-asked when the tool
   changes; on a folder install every tool waits for that approval. From 1.2.0 on,
   eight tools take `host` and seven are new, so all fifteen wait once
   ([Hosts, remote pods and pod sign-in](#hosts-remote-pods-and-pod-sign-in-120)).
2. **Host grants come from the wheel's package.** The built-in's
   `host_grants.py` asks the host for: the BUILD rlimit profile for its backend
   (`apps/backend.py:1358-1365`), forwarding `KIROCREW_DEVFLEET_REPO` and
   `KIROCREW_DEVFLEET_BIN_*` into the backend's environment, the `dev_fleet`
   config section (no unrecognized-key warning), the five
   `/api/apps/dev-fleet/pod/*` routes in the strict-internal tier (without it every
   `pod_*` tool call 403s), and the relay refusal of the two pod-token routes.
   `apps/builtin_host_grants.py:119-131` reads these only from `BUILTIN_NAMES`
   packages, by app name, so while the wheel still ships the built-in they apply to
   an adopted record too; the release that deletes the built-in loses all of them,
   including the relay refusal of a credential-minting route. That deletion needs a
   generic, app-agnostic way for a first-party app to carry them first.
   `tests/test_dev_fleet_pod_agent_api.py::test_every_route_is_named_in_the_strict_internal_table`
   reads the host's table and goes red the day they vanish.
3. **The page's host routes are declared (closed by kirodotdev/KiroCrew#36344).** Open
   (the pod token) and Create release worktree POST to the gateway's own routes
   under `/api/apps/dev-fleet/` (`ui/src/devFleetApi.ts` `postGateway`), and the
   backend-down banner reads the app list at `/api/apps` (`backendStatus`). The
   built-in's compiled page called them as dashboard code; the bundle calls them
   through the host's scoped client, which refuses any path outside
   `permissions.api`. Under the owner ruling on Kiro Crew #26967 (an app gets what
   its built-in already uses, declared in the wheel copy first), kirodotdev/KiroCrew#36344
   declares them in the built-in's manifest, and this `app.json` declares the same
   list: the routes as bare entries (none has a child), plus the built-in's
   `create-release-worktree` (kirodotdev/KiroCrew#33391, carried here, see "Fixes
   since the port"), and the list as `=/api/apps`, the exact entry that change adds at App Kit
   seam level 7, since a bare `/api/apps` would also cover install, uninstall and
   every other app's routes. Every existing user's record approves that list
   before the pin, so adoption is no widening (`permission_refusal` answers
   `None` on that change). On a host below level 7 the exact entry matches
   nothing, so there the banner keeps its generic text. Pinned by
   `tests/test_manifest_contract.py::test_the_grant_covers_the_gateway_routes_and_the_app_list_alone`.
   Make live and Restart gateway are no longer this app's routes: under Kiro Crew's
   ruling D9 (option A) the cutover and the restart are core's generic routes, App
   Kit seam level 34. The page posts Make live, its staged cancel and Switch back to
   `POST /api/gateway/live-target/cutover` (the machine owner's alone) and Restart to
   `POST /api/restart` (`postHost`), and the backend reads the pointer state and
   holds removal leases on `GET /api/gateway/live-target` and
   `/api/gateway/live-target/removal-lease` with its app token (`pointer_broker.py`).
   The manifest declares the four by their exact entries, which the wheel copy
   declares too, and drops `make-live` and `restart-gateway`, which no route serves
   now; dropping an entry is no widening. The gateway's lease registry is Kiro
   Crew's alone: an agent's pod start in the gateway holds its checkout through the
   App Kit context's `ctx.checkout_start_reservation` (level 57), so it and a removal
   lease see each other, and `backend/live_leases.py` keeps only the holder's side of
   a lease. `backend.hooks.on_startup` makes sure the pod trust record exists; the
   only checkout it writes there is one the record kept before the seam already
   named. The app's own copy of the cutover engine, the restart and the systemd
   and launchd writers they used are deleted with their tests, so the backend holds
   no code that repoints or restarts the gateway: `live*.py` only read the pointer
   state, through Kiro Crew's route, with the service facts the page shows in the
   same answer (level 78).
4. **The backend imports no private Kiro Crew module (closed by the backend SDK's
   levels 87 and 100).** The backend starts and stops its own children through the
   public backend SDK (level 87), as the built-in did through `kiro_crew.sandbox` and
   `kiro_crew.platform_compat`:
   - `_run_cmd` starts the plan `sandboxed_argv_async` issued with `spawn_limited`, and
     a provision run starts its plan the same way under the `"build"` resource profile.
   - The Pull + Build sync starts its staged runner with `spawn_python`, under the same
     profile; the SDK's fixed bootstrap reads the runner once and runs it only when its
     bytes match the pinned sha256. A mismatch now ends the child with status 1 and one
     line on stderr, where the app's own bootstrap wrote it to stdout.
   - Every stop is `runtime._stop_tree`. On POSIX, while the child is not reaped, its
     own process group gets SIGTERM and a grace of at most 2 seconds
     (`runtime._TERM_GRACE_S`) to end, so git removes its `index.lock` and a build tool
     can stop what it started. Then the SDK's `kill_and_reap(proc, tree=True)` kills
     each descendant still bound to its start, then the child and its group, and
     reaps the child. On Windows there is no SIGTERM step: the SDK ends the tree
     through the child's exact process handles, where `taskkill /T /F` by pid ran
     before.

   What changes against the private helpers:
   - A descendant that ignores SIGTERM is now killed once the grace is over. At three
     of the eight stop sites (the output cap, the run deadline and gateway shutdown)
     the private helper sent descendants SIGTERM alone and killed only the child.
   - The kill no longer signals a descendant's process group by that descendant's pid,
     since a reused pid can name an unrelated group. So a background grandchild
     that left the child's process group and was reparented before the stop is no
     longer reached.
   - When the child ends inside the grace, asyncio reaps it, and the SDK then signals
     neither its group nor its descendants (a reaped pid may name another process): a
     group member that ignores SIGTERM, or a descendant in a session of its own, keeps
     running.
   - Past the output cap of `_communicate_capped` both drains keep reading through the
     grace and stop before the SDK's reap reads the pipes to their end, so the stderr
     tail holds what the child wrote until then.

   The build state the fleet view shows is the SDK's too: `checkout_has_venv` and
   `checkout_has_dist` (level 100) are the checks `pod up` makes, read for any
   checkout in this process, where the backend called `kiro_crew.pod.provision`'s
   `has_venv` and `has_dist`. They take no pod name and touch no pod, and the answers
   are the same, so a row reads as built exactly when it did; the backend no longer
   keeps a flag for whether it could import the pod package.
   `tests/test_dev_fleet_pod_reach.py` pins that no backend module imports
   `kiro_crew.pod`. Every pod verb the CLI covers runs through the CLI
   (`backend/pod_cli.py`); the two sequences that held the pod's name lock, and the
   Open mint, run through `ctx.pods` (level 79). The pin guard's read and the `env`
   check use this app's own copies. The teardown, removal's orphan scan and the live
   resource use run through the pod CLI (`pod down --json`, `pod ls --json --orphans
   --usage`).

   What the backend already takes from the public backend SDK and from the App Kit context the
   gateway hands its hooks comes through one module, `backend/_host.py` ("What
   changed, and why"). A Kiro Crew
   release that moves one of these breaks the app (it fails to start; it never runs
   with a check skipped). The `feature-demo-recording` skill's scripts no longer
   do: they reach Kiro Crew only through the public backend SDK,
   `kiro_crew.apps.backend_sdk`, from one module (`references/_host.py`), for
   `is_sensitive_path`, `is_sensitive_write_path`, `read_bytes_nofollow`,
   `copy_file_nofollow`, `scrub_outbound` and `aws_executable`. The highest of
   these is App Kit seam level 62 (`copy_file_nofollow`, kirodotdev/KiroCrew#48595),
   so a pin of this tree sets `minAppSdkLevel` to at least 62, and the scripts need
   an interpreter whose Kiro Crew is that new; a missing name exits 78 naming it.
   Their redaction is the outbound pass an app's context runs, which applies the
   active policy and the dashboard's blocked-link rule on top of the two baseline
   passes the built-in called, so it removes at least what those did.
   `tests/test_feature_demo_host_imports.py` pins that no skill script names
   another Kiro Crew module.
   The suite runs against a Kiro Crew source checkout at the commit in `tests/kirocrew-commit.txt` (CI clones it and installs it editable), as it ran inside Kiro Crew; that commit moves forward when a wheel-copy change is carried here.
5. **Execution trust.** A built-in's spawned backend and hook routes are admitted
   without a grant (`apps/backend.py:521`, `is_builtin_app`). This copy runs only
   when the operator trusts it; for an existing user, adoption writes that grant
   for this repository in the same transaction that moves the record.
6. **Core still names this app.** Besides gaps 1 and 2: `apps/builtins/__init__.py:12`
   (`BUILTIN_NAMES`), `apps/host_exec_grants.py:29` (its docstring names the pod
   gate here as the reader), `session_environment.py:275`, `cli_parser_admin.py`,
   `channel.py`, `validation_parts/app_schemas.py`,
   `validation_parts/server_registries.py`, `data/tips_curated.json:103`,
   `docs/apps.md:57`, `docs/system-specs/modules/dev-fleet.md`, comments in
   `frontend.py`, `dep_sync.py`, `doctor_checks/install.py`, `cli.py`,
   `cloud/aws.py`, `dashboard/stale_bundle_guard.py`; the dashboard's
   `website/src/apps/builtinRegistry.ts:66`, the `pages.devFleetPage.*` keys in
   every catalog and the three `website/src/i18n/devFleet*Plural.test.ts` files;
   and Kiro Crew's test floor (`test/conftest_resets.py:447`
   `_disable_dev_fleet_background_tasks`, `test/conftest_floor_seams.py:132`,
   `test/conftest_floor_services.py:230`) plus core tests that use this app's code
   (`test/test_core_dev_fleet_pptx_maker_decoupling.py`,
   `test/test_host_exec_grants.py`, `test/test_mcp_apps_tool_gate.py`,
   `test/campaign_facade_inventories/kiro_crew.apps.builtins.dev_fleet.*.json`,
   `test/test_worktree_ops_live_facades.py`). Each needs moving or rewording before
   the built-in can leave.
7. **README media come from a modified Kiro Crew tree.** The capture harness
   photographs whatever the throwaway home has installed, and an app named
   `dev-fleet` cannot be installed beside the built-in, so the media were captured
   on the port commit with only the built-in copy removed (`docs/media/media.json`,
   `kirocrew_tree_dirty`). `capture/capture.py` gained one setup variable,
   `{{fixture_root}}`, for the fictional checkout `capture/make_fixture.py` builds.
8. **Not in the catalog.** `KiroCrewApps` has no `git` row for this repository.
9. **Store listing localization.** No `l10n` block yet: the store row shows the
   English fields.
10. **The backend starts before its gateway routes exist (closed by the move onto
    Kiro Crew's live-target routes).** The backend's live-target read was one of this
    app's hook routes, registered only once the app's hooks were wired, so its first
    read could answer 404. It now reads Kiro Crew's `GET /api/gateway/live-target`,
    which every gateway serves from its start.

## Hosts, remote pods and pod sign-in (1.2.0)

1.2.0 adds what the built-in never had. Each part reads a Kiro Crew seam, probes it
on the seam itself (and the App Kit level where Kiro Crew's contract asks for one),
and degrades to one sentence on a Kiro Crew without it. The contracts are on Kiro
Crew `main` (kirodotdev/KiroCrew#57096, #57348, #57516, #57727, #57741 and #57742, all
merged); the levels are `_host.OPTIONAL_SEAM_LEVELS`, checked against the pinned
core's level files.

| Part | Kiro Crew seam (level) | Here |
|---|---|---|
| The **Hosts** list, **Add host**, removal | `ctx.hosts` (111; attach 110): `overview()` (one read and one audit row; the three calls `providers()`, `limits()`, `list()` on a gateway without it), `launch`, `remove`; `ctx.aws_profiles` (39) for the owner's registered profiles | `backend/hosts_seam.py`, `backend/gateway_hosts_routes.py` (owner-only routes in the gateway), `ui/src/devFleetHosts.ts`, `ui/src/DevFleetPageHosts.tsx`, `ui/src/DevFleetPageHostDialogs.tsx`. Each provider row says what its `profile` is (a registered AWS profile, or a machine name with a prefix, a rule and a room) and whether a host on it signs in with the saved key; `limits().has_saved_key` says whether a key is saved here. AWS profiles are read when Add host opens, never on the rail's poll. A failed launch stays listed for 24 hours with its reason and takes no pod. |
| Pods on a host | `ctx.hosts.pod`, `pod_api`, `pod_open`, `pod_close` (109) | `backend/remote_pods.py`; the pod buttons' routes and the pod tools take `host`. `pod_up` ships the worktree's committed `HEAD`; the host builds it. |
| **Pod sign-in** | Kiro Crew's `GET`/`POST /api/pods/sign-in` and `POST /api/pods/sign-in/remove` (exact `permissions.api` entries) | `backend/pod_sign_in.py` (the `pod_sign_in` tool, mode only); the page sends the key on the owner's own session. The key lives only in Kiro Crew's `.env`. Where the route answers `usable` per mode (and `host_login`, a pod borrowing this computer's sign-in by the owner's choice), one function on each side reads it (`pod_sign_in.mode_status`, `signInModeStatus`), and the two choices are `host_login` and `api_key` (the old `host` reads "not set up"); the first `host_login` is the owner's browser request, never the app's. `pod ls --json`'s `sign_in_problem` reaches the fleet row as `pod_sign_in_problem`, and `pod_status` says it. An older route reads as `{mode, has_key}`. |
| Forgetting a host whose removal keeps failing | Kiro Crew's own `POST /api/cloud/launch/<job>/forget` (owner only; an app token gets 403 `cloud_owner_only`; one `permissions.api` entry, `/api/cloud/launch/*/forget`, whose `*` is one path segment); the host view's `forget_allowed_at`, `error_detail` and `created_nothing` | The page only (`ui/src/devFleetHosts.ts` `forgetHost`, **Forget** on the host's row in `DevFleetPageHosts.tsx`, then the names that may remain). No tool forgets; `pod_host_ls` says the owner can. On a Kiro Crew without `forget_allowed_at` (which has no forget route) no Forget is offered; Details falls back to the last removal failure the app saw. |
| A host's code sign-in | Kiro Crew's own `POST /api/cloud/launch/<job>/signin` and `.../signin/restart` (the Remote Crew card's routes, which refuse an app token; one `permissions.api` entry, `/api/cloud/launch/*/signin`); the host view's `signed_in`, `awaiting_owner_signin`, `signin_waiting_since`, `pod_key_sent` and `limits().has_saved_pod_key` | The page only, on the owner's session (`ui/src/devFleetHosts.ts`, the code on the host's row in `DevFleetPageHosts.tsx` with its 150-second countdown and **Show a new code**); `pod_host_add sign_in=device_code` leaves the host at `awaiting_signin`. The code never reaches Dev Fleet's backend or a tool. |
| **New pod from a source** | `release_worktree`'s strict local and network git runners; the pod tools' own verbs (`agent_pod_api`) | `backend/source_pods.py` (sources, channels, the chain), `backend/gateway_source_routes.py` (owner-only page routes), the `pod_source_up`, `pod_source_status` and `pod_sources` tools, `ui/src/devFleetSources.ts`, `ui/src/DevFleetPageSources.tsx`. A pull request the list does not hold is read alone (`source-list?pr=<number>`). One ref is fetched with no ref written, verified, then checked out under `.worktrees/`. The nightly is found through the public feed's `pub_date`. |
| Pods on a Linux host with no systemd | `ctx.pods.cli_required()` and `ctx.pods.cli()` (107) | `backend/pod_cli.py` (`gateway_cli`), `backend/worktree_ops_pods.py`: there every pod CLI call the app makes runs in the gateway, outside the sandbox, through the admitted grammar. `runtime._POD_AVAILABLE` is True on such a host (`_vendored.detached_pods_selected`) only on a gateway at level 107 or later (`runtime.pod_availability`); on an older one such a host runs no pod, and removal, Prune and the clean-up read no pod state, as before. The page and the tools say once that no memory, CPU or task limit is enforced, and a crashed pod (no `ls` row, its home left) is read once with `pod status` and shown as "Process died". |
| An owner's yes asked from a chat | `ctx.owner_actions` (113): `ask`, and `call_of` on the app's own kinds' routes | `backend/owner_actions.py` (core's kinds and the app's own, `ownerActions` in `app.json`), `backend/owner_kinds.py` (each own kind's `check` facts and `perform`; a late yes reads the facts again and refuses `facts_changed`; an action that gave no answer in time is `504 outcome_unknown`, never a refusal). A yes to a fork's pull request names its head commit, and the start refuses another one. |
| The pods' key on an attached host | the attach lane's `key_notice` and the host view's key fields (114) | `backend/hosts_attach.py`; below it a pod there starts signed out and its row says so. |
| The machine owner alone, a Shared Crew teammate refused | `ctx.require_owner(..., host_only=True)` (115) | `backend/_host.py` `require_owner`, used by `POST hosts/remove`, `POST aws-profiles` and a fork's yes on `POST source-pod`; below 115 those three refuse everyone, since the plain gate lets a teammate through. |
| The pod CLI child's environment | the data home the gateway runs on (`ctx.data_home`, or the backend spawn's `KIROCREW_HOME`) | `pod_cli.pod_env()` passes `KIROCREW_HOME` and the owner's pod settings (`_vendored.POD_CLI_HOST_ENV`), so a pod Dev Fleet starts records the right `HOST_HOME` and signs in on a non-default data home. |

The manifest adds `permissions.hosts`, `permissions.hostData`
(`awsProfiles.read`, `awsProfiles.edit`), and exact `permissions.api` entries for
the host routes, the source routes, the pod sign-in routes and a host's code
sign-in. Its `agentTools` block gains `host` on eight tools and the new
`pod_host_ls`, `pod_host_add`, `pod_host_rm`, `pod_sign_in`, `pod_source_up`,
`pod_source_status` and `pod_sources`. 1.2.0 kept `minKiroCrewVersion` at the earlier minimum;
1.2.1 sets it to `0.19.0`, the first Kiro Crew release with levels 107 to 115 and the
agent-tool rule above. The hosts parts still degrade where a seam is missing.

A keyword a seam gained is passed by its level, never by probing alone:
`_host.OPTIONAL_SEAM_LEVELS["hosts.pod.fetch_bases"]` (109) for `fetch_bases` on
`ctx.hosts.pod(..., "up", ...)`, which an older host's `pod` raises on. The signature
probe (`remote_pods.up_takes_fetch_bases`) only guards a gateway that reports the level
but lacks the keyword; both must hold. Below the level the page offers no "Fetch and
send smaller next time" and the agent's `pod_up` never asks for it.

## UI

The page is `ui/src/`, ported from `website/src/apps/dev-fleet/` with the same
markup, class strings and behaviour. `npm run build` in `ui/` writes the committed
`ui/dist/index.mjs`; CI rebuilds it and fails on a difference. Every SDK name the
bundle imports exists on a host before App Kit level 1
(`tests/test_manifest_contract.py` reads the built file).

| Built-in | Here |
|---|---|
| `fetch('/apps/dev-fleet/api/...')` + `api/client.toApiError` | `ui/src/devFleetApi.ts` over `useAppApi()`, the host's client scoped to `permissions.api`, bound by the root component. A refusal is a `DevFleetApiError` carrying the status, the raw body and the backend's own sentence; an HTML 502/503 reads "temporarily unavailable" and an HTML 401/403 names the access proxy, as the dashboard's client words them (the scoped client's error carries no content type, so the body alone decides) |
| `api.listApps()` for the backend-down banner, `postGateway` to `/api/apps/dev-fleet/*` | Through the same scoped client, under the declared paths (gap 3) |
| `fetch('/apps/dev-fleet/api/health')` in the restart handshake | `rawHealth` through the scoped client; its 404 is the same "backend gone" reload |
| `dispatch(addNotification(...))` into the dashboard's notification store | The host's `useNotify()`; the page keeps its own toasts and in-page error notice |
| `dispatch(setPendingInput(prompt))` + `navigate('/chat?autoSend=1&newSession=1')` for QA + video | `useChatLauncher().openChat({ message, autoSend: true })` |
| `components/ui` (`Card`, `CardTitle`, `Btn`, `EmptyState`, `ContentSkeleton`, `PageHeader`, `SearchInput`, `Badge`, `StatCard`), `InfoTip`, `Modal`, `Clickable`, `ErrorNotice` | The same components from `@kirocrew/app-sdk/ui` (`ui/src/host/ui.tsx`) |
| `components/ui` `Checkbox` | Copied (`ui/src/host/ui.tsx`) |
| `components/ui/dropdown-menu` (Radix) for the toolbar's More actions menu | The page's own `MenuBtn` (`DevFleetPageMenus.tsx`) with a labelled trigger: it opens on click, and its items are the host's `Clickable` buttons |
| `react-i18next` `<Trans components>` | Not needed any more: the hosts layout (1.2.0) dropped the how-to line above the table, the one string that embedded elements, and `ui/src/i18nNodes.tsx` with it |
| `components/SimpleSelect` (Radix) | A themed native `<select>` with the same props (`ui/src/host/ui.tsx`); its open list is drawn by the browser |
| `components/overlayRoot` (`OverlayPortal`, `useCloseWhenCrewHidden`) | `ui/src/host/overlay.tsx`: portals into `document.body`; the crew-overlay close signal has no bundle-side source, so it never fires |
| `hooks/useImeGuard` `useDocumentImeLatch`, `hooks/useMenuKeyboard` `handleMenuKeydown`, `hooks/useDialogFocusTrap` | Copied into `ui/src/host/keyboard.ts`, without the crew-overlay signal |
| `utils/backendStatus` | Copied into `ui/src/host/backendStatus.ts` |
| `i18n/format` `fmtNumber`, `fmtRelative`, `compareText` | The SDK's own |
| `i18n/format` `fmtUnit`, `fmtBytes`, `fmtPercent` | Rebuilt on the SDK's `fmtNumber` with the same rules (`ui/src/host/format.ts`) |
| `i18n/t.i18nT` with keys in the dashboard's catalogs | `i18nT` in `ui/src/i18n.ts` over the app's own catalogs, `ui/i18n/<locale>.json` for all 13 dashboard locales: the `pages.devFleetPage.*` and `apps.devFleet.*` subtrees copied from Kiro Crew (English from `en.json` plus `en.manual.json`), plus the two `apps.backend.restart_exhausted_*` strings and the two `api.client.*` refusal strings. `{{productName}}` renders "Kiro Crew"; an edition's renamed product is not visible to a bundle |

## Tests

| Built-in test | Here | Change |
|---|---|---|
| `test/test_dev_fleet_*.py`, `test/test_devfleet_*.py`, `test/test_sandbox_dev_fleet_live_target.py`, `test/dev_fleet_app_helpers.py`, `test/dev_fleet_server_coverage_helpers.py` | same names under `tests/` | Import path (`backend`). Paths to `app.json` and to the app root follow the new layout. `test_dev_fleet_gateway_routes.py` and `test_dev_fleet_pod_agent_api.py` assert the routes through `backend.hooks.routes` instead of the `BUILTIN_NAMES` loop. The private runtime-gate copy loads inside the `backend` package; the removal-lease subprocess gets this repository on its `PYTHONPATH`. |
| Kiro Crew's conftest floor | `tests/conftest.py`, `tests/host_service_floor.py`, `tests/git_maintenance_helpers.py`, `tests/redact_scan_helpers.py` | The parts these tests rely on: a throwaway `HOME` and data home, git maintenance off and a fixed identity, the host-service guard (no real `systemctl`/`launchctl`/`schtasks` mutation, no systemd user session for the test tree), `$XDG_CONFIG_HOME` and the launchd paths pinned, and the per-test resets these tests touch (re-exec environment, live config watcher, sandbox launch mark, background loops off, developer overrides), a temp root per pytest process, and the Dev Fleet rows of Kiro Crew's `windows-collect-ignore.txt` (`tests/windows-collect-ignore.txt`). Tests that read the serving package's or the checkout's location ask `kiro_crew.__file__` instead of their own path. |
| `mcp_tools/apps.py`'s pod tool cases in `test/test_dev_fleet_pod_agent_api.py` | the same file | The tools are this app's now (`backend/agent_tools.py`), so their reply, refusal, wait and bound cases test that module and the `agentTools` declaration; a call goes through the host's real `/api/app-tools/call` handler and route registry to the hook route. |
| (none) | `tests/test_manifest_contract.py`, `tests/test_spawned_backend.py`, `tests/test_dev_fleet_shell_quoting.py` | The manifest's parity with the built-in, the skills, the bundle's imports, an adoptable tree, the declared host routes of gap 3; the backend started the way the gateway starts it; the release-worktree action loading without `kiro_crew.shell_quoting`. |
| `website/src/apps/dev-fleet/*.test.ts(x)` | `ui/tests/` | Import paths. The SDK stand-ins (`ui/tests/stubs/`) route the scoped client through `fetch`, so the tests keep stubbing `fetch`; they do not apply the host's path fence (gap 3's declaration is pinned on the Python side). Run under happy-dom, as in Kiro Crew. The QA + video case asserts the chat launcher call. The language cases switch the stand-in's locale. The boundary test now pins that `src/` imports only its own modules and the host's. The registry-row case stays with Kiro Crew. |

## Fixes since the port

This tree was cut from Kiro Crew `main` at
`6d07df11cfb64f4c3fda0466165c7a0ba3efe748`. Every change the built-in got after
that commit, up to `46f62deab7468ec5d0ba153556a4f545b1966ec1`, is carried here, the
backend, skills and tests through the same port changes as above, so each backend
module differs from the wheel copy's only in its imports. They ship as `1.0.1`; a
first adoption pin's version equals the wheel copy's, so the Kiro Crew change that
pins this release sets the wheel copy to `1.0.1` with it.

| Kiro Crew change | What it changes for a user | Here |
|---|---|---|
| kirodotdev/KiroCrew#33272 | `pod_down` reports only once the pod has fully stopped; the tool waits up to 120 seconds for it | `worktree_ops.py`, `worktree_ops_pods.py`, the `pod_down` `timeoutSeconds` in `app.json` |
| kirodotdev/KiroCrew#33254 | `pod_up` on a worktree inside a session's private scratch names that cause instead of "not found"; the `pod_up` description and the `pod-e2e` skill say where to create a worktree | `scratch_worktrees.py`, `repository.py`, `app.json`, `skills/pod-e2e/SKILL.md` |
| kirodotdev/KiroCrew#33327 | The how-to paragraph above the table is one translated sentence per language, so Japanese, Korean, Hindi and Bengali read in their own word order | `ui/src/DevFleetPageNotices.tsx`, `ui/i18n/*.json` (the line, and its `i18nNodes` stand-in for `<Trans components>`, were dropped with the hosts layout in 1.2.0) |
| kirodotdev/KiroCrew#33391 | **More actions → Create worktree from latest stable** checks out the newest stable release as `release-channel-stable`; **Refresh** moves into the same menu | `release_worktree.py`, `gateway_routes.py`, `runtime.py`, the page, `ui/i18n/*.json` |
| kirodotdev/KiroCrew#33556, #33779 | The demo-recording skill finds its tools on Windows from absolute `PATH` entries, with `PATHEXT` applied | `skills/feature-demo-recording/references/` |
| kirodotdev/KiroCrew#22686 | Provision checks that a worktree's build matches its inputs, not only that a build exists | `fleet_state.py`, `runtime.py` |
| kirodotdev/KiroCrew#34762 | The backend reads the app's secret and approved grants from where the gateway keeps them, outside the app folder | `http_api.py` |
| kirodotdev/KiroCrew#35199 | `pod_up` takes an optional `env` to point one pod at a test double (its first key, a fake agent binary, was retired by kirodotdev/KiroCrew#56048, below) | `agent_pod_api.py`, `agent_tools.py`, `worktree_ops_pods.py`, `app.json`, `skills/pod-e2e/SKILL.md` |
| kirodotdev/KiroCrew#31124 | A clean worktree whose pull request was closed can be pruned | `fleet_state.py`, `worktree_ops.py` |
| kirodotdev/KiroCrew#32503 | A malformed request body is refused with a `code` as well as a sentence | `http_api.py` |
| kirodotdev/KiroCrew#42472 | On Windows the disk walk counts a hardlinked file once, not once per name | `fleet_state.py` |
| kirodotdev/KiroCrew#37004 | The gateway's liveness poll hits an HMAC-exempt `/health` that spawns no `systemctl` probe | `http_api.py`, `live.py`, `server.py` (the start identity is now the `service` object's, see the `service` object row) |
| kirodotdev/KiroCrew#38362 | Make live finds the gateway unit the installer writes (`kirocrew.service` or `kirocrew-gateway.service`) and the checkout it runs | None left here: its cutover half is gone with the app's own engine (gap 3), and its unit lookup is Kiro Crew's own, read through the `service` object (level 78) |
| kirodotdev/KiroCrew#38909 | The demo skill's narration refuses on a host without directory descriptors before its first speech call | `skills/feature-demo-recording/references/` |
| kirodotdev/KiroCrew#44217 | The `git worktree` commands a refusal shows are shell-quoted, so a path with spaces can be pasted as is | `release_worktree.py`, `shell_quoting.py` (the app's copy, see "What changed, and why") |
| kirodotdev/KiroCrew#50267 | On Windows those commands also double-quote a path holding `&`, `;`, `'` or a typographic single quote, so cmd or PowerShell reads it as one argument | `shell_quoting.py` (the app's copy) |
| kirodotdev/KiroCrew#53428 | `pod_up`'s `env` also takes `KIROCREW_FAKE_ACP_SCRIPT` and `KIROCREW_DEV_FAKE_USAGE_FILE`, each an absolute path to a file | `_vendored.py` (the app's copy of the check). The `pod_up` description in `app.json` keeps the built-in's words, since an adopted host serves a tool only while it equals the built-in's copy (until kirodotdev/KiroCrew#56048, below) |
| kirodotdev/KiroCrew#56048 | Chats run only Kiro Crew's own KAS engine. `pod_up`'s `env` takes `KIROCREW_BUNDLED_KAS_DIR`, a fake engine root written by `python -m kiro_crew.testing.fake_kas_engine DIR`, beside the two fake files, and refuses the old agent-binary key with that migration | `_vendored.py`, `app.json`, `skills/pod-e2e/SKILL.md`; `capture/` runs stub scenes on the harness's fake engine root and live scenes on the gateway's own engine, signed in with an exported `KIRO_API_KEY`. The `pod_up` description changed, so a host that adopted this app under its pin lists `pod_up` only once Kiro Crew's pin row refreezes `deletedCopy.agentTools` from this release |
| kirodotdev/KiroCrew#36280 | **Restore installed build** puts the dashboard back on the build the installer put on the machine after Make live, through Kiro Crew's `POST /api/gateway/live-target/restore` (App Kit level 117; a gateway before it offers no such control). On a host nothing can restart, one reminder names the restart command until the gateway restarts, and its × dismisses it | `fleet_state.py`, `http_api.py`, `live.py`, `pointer_broker.py`, `_host.py`, `app.json`, the page, `ui/i18n/*.json`. The engine is Kiro Crew's (`gateway_cutover.restore_installed`); `tests/kirocrew-commit.txt` names a commit of its `main` that has it, and `_facade_mirror.py` takes that commit's code |

Test-only changes carried with them: kirodotdev/KiroCrew#31863 (synthetic credentials,
read here from `kiro_crew.testing.synthetic_credentials`), kirodotdev/KiroCrew#33542 and
kirodotdev/KiroCrew#37263 (the host notice's action row, mirrored in
`ui/tests/stubs/app-sdk-ui.tsx`), and the realistic credential fixtures of
kirodotdev/KiroCrew#37408 in two redaction tests. The suite runs against the Kiro Crew
commit in `tests/kirocrew-commit.txt`. Kiro Crew's `test_dev_fleet_permission_parity.py`
stays with Kiro Crew: it checks the wheel copy, and `tests/test_manifest_contract.py`
checks this copy's list against it.

## What Kiro Crew keeps doing

The built-in kept running for every user until gap 1 was closed: adoption refused
this app before it fetched anything. After that, the release that adds the pin
still ships the built-in, and a record that cannot move keeps running the
built-in copy, unchanged.

## Release handoff: one commit for both pins

The adoption pin and the catalog row must name the same commit, and that commit
must be the ported tree.

1. Call this repository's `main` head, a full 40-hex SHA, `C`.
2. In the Kiro Crew release PR that adds adoption, run
   `python3 scripts/adoption_pin.py compute <this URL> C` and add the row it
   prints (commit, `treeSha256`, `archiveSha256`, `legacyNav`
   `{"route": "/dev-fleet", "icon": "Server"}`) to
   `src/kiro_crew/apps/adoption-pins.json`; then `python3 scripts/adoption_pin.py verify`.
3. The KiroCrewApps row for `dev-fleet` switches to `"type": "git"`, this URL,
   `"ref": "C"`.
4. Check that both files name the same `C`, and that GitHub serves it.
5. The catalog PR stays a draft, labelled hold-for-release, until the Kiro Crew
   release that ships adoption is published.

For a release after the pin (1.2.0 and later), the pin row does not change: it stays
at `f418e7b` with its frozen 1.1.9 tool block, which `adoption_pin.py verify` keeps.
Before moving the KiroCrewApps row to a new commit `C`, run
`python3 scripts/adoption_pin.py ceiling <checkout of C>` in a Kiro Crew checkout:
its last line says how many tools an adopted host lists at once and how many wait
for the owner's approval. Set `minKiroCrewVersion` in `C` to the first Kiro Crew
release whose rule holds the changed and new tools for approval, so an older Kiro
Crew refuses the update and keeps listing the 1.1.9 tools.
