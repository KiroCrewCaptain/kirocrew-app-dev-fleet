# Dev Fleet

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/hero-dark.png">
  <img src="docs/media/hero-light.png" alt="The Dev Fleet page managing a fictional checkout: the primary checkout it found, a notice that this dashboard runs from a different install, totals for running pods, worktrees and worktrees that need provisioning, and the worktree table with the main row (Pull+Build, Make live) and four feature worktrees, calendar-sync, dark-charts, login-timeout and release-notes, each not built yet with a Provision button">
</picture>

**A control panel for people who work on Kiro Crew itself: every feature worktree of your checkout in one list, and any of them brought up as a preview, on this computer or on a machine in your own AWS account.**

Dev Fleet is an app for [Kiro Crew](https://github.com/kirodotdev/KiroCrew),
the open-source personal AI agent. You only need it if you change Kiro Crew's own
code.

## What it is

Dev Fleet adds a **Dev Fleet** page to Kiro Crew. It lists every git worktree of
your Kiro Crew source checkout with its branch, how far it is behind, when it last
changed and its pull-request state, and it can bring any of them up as a **pod**:
a complete preview copy of Kiro Crew on its own port with its own data folder, so
you can click through an unfinished change without touching the Kiro Crew you use
every day. A **Hosts** list on the left holds this computer and any machine Dev
Fleet started for you in your AWS account, and a pod can run on either. It also
pulls and rebuilds your main checkout, rebases a branch, shows pod logs and removes
worktrees whose work has shipped. Turning it on also lets agents start and stop
pods, which means code from a worktree an agent can write runs outside the agent's
sandbox, as you.

**Get started:** open **Apps → Discover**, find **Dev Fleet** and choose
**Install**, then turn it on in **Apps → Library**. [Install](#install) has the
details.

## The problem it solves

When you work on several Kiro Crew changes at once, each lives in its own git
worktree, and keeping track of them means a terminal per branch: which ones are
behind, which have a pull request, which are already merged and can go, and how to
try one out without stopping the Kiro Crew you are using. When this computer is
busy or too small, trying a branch also means setting up another machine by hand.

Dev Fleet puts that list in the dashboard, and turns "try this branch" into one
button that starts a separate, throwaway copy of Kiro Crew for it, here or on a
machine it starts and later removes.

## Top 3 use cases

### 1. See where every branch stands

You come back after a few days and want to know what is in flight. **Pods on this
computer** lists the branches running as a pod, and **Branches** lists every other
worktree: whether it has been built, its pull request, how many commits it is behind
main, and when it last changed. A dot after a name means it has uncommitted changes.
Choose the arrow at the start of a row to see its branch, its disk use and a
**Remove** button.

![The calendar-sync row expanded under the table, showing its branch feat/calendar-sync, its disk use and a Remove button](docs/media/use-case-detail-light.png)

### 2. Try a branch in a pod, here or on another machine

A feature is ready to try. Choose **New pod from a source** at the **Branches**
heading, pick the branch or its pull request (or `main`, the nightly, an insider,
stable or LTS version), and Dev Fleet fetches it, makes the worktree, builds it and
starts the pod in one step. For a worktree you already have, choose **Provision**
once to build it, then **Start pod** and **Open**. To keep this computer free, choose **Add host** in the
**Hosts** list first: Dev Fleet starts a machine in your AWS account, and once it
reads **Online**, choose it and use **Start pod** there. The pod runs the branch's
last commit. The **⋯** menu on each row has the rest: **Rebase onto base branch**,
**Make live** (switch your everyday Kiro Crew to this checkout) and **QA + video**,
which asks the agent to test the pod.

![The actions menu of the dark-charts worktree open over the table, offering Rebase onto base branch, Make live and QA + video](docs/media/use-case-menu-light.png)

### 3. Clean up what has shipped

Worktrees pile up. **Prune merged** checks each one and shows a review before
anything is deleted: a worktree is offered for removal only when its pull request
is merged and nothing in it is uncommitted. Everything else is kept with the
reason, and you can tick a kept row to force it. A machine you added goes the same
way: choose **×** beside it in **Hosts**, or let Kiro Crew remove it when its
lifetime ends.

![The Prune worktrees review keeping all four feature worktrees and saying why: three for an open pull request or unmerged commits, dark-charts for its untracked scratch.txt, each with a checkbox to force removal, and Cancel and Remove selected buttons](docs/media/use-case-prune-light.png)

## Watch it

![A walkthrough of Dev Fleet on a fictional checkout: the worktree table, the calendar-sync row expanded to show its branch, the dark-charts actions menu, and the Prune worktrees review, which keeps every worktree, cancelled without removing anything](docs/media/walkthrough.gif)

[Watch the walkthrough as a video (MP4)](docs/media/walkthrough.mp4).

<sub>Recorded from a real, isolated Kiro Crew dashboard (Kiro Crew `6d07df11cf`)
serving this repository's own copy of the app, on a made-up checkout with four
invented branches and no GitHub remote, so no pull request appears and Prune keeps
every worktree. No pod was provisioned and no AI model was used. The recording
starts after a 50-second settle described in [PORTING.md](PORTING.md) (gap 10). It
shows an earlier version of the page, before the Hosts list and Pod sign-in.</sub>

## Install

Dev Fleet no longer comes inside Kiro Crew. Install it from the App Store:

1. In Kiro Crew, open **Apps → Discover** in the left sidebar.
2. Find **Dev Fleet** and choose **Install**. The install card lists what the app
   asks for (see [What you approve](#what-you-approve)).
3. Open **Apps → Library**, and on the **Dev Fleet** tile open the **⋯** menu and
   choose **Enable**.
4. Open **Apps → Library → Dev Fleet → Details**. If the page shows **Approve new
   permissions** or a list of agent tools waiting, approve them there.
5. **Dev Fleet** now appears under **Apps** in the sidebar.

If your Kiro Crew still had the copy of Dev Fleet that used to come with it, Kiro
Crew moves you onto the App Store version by itself and keeps your settings.

What you need: Kiro Crew 0.19.0 or later on a Mac, Linux or Windows computer, a
Kiro Crew source checkout made with git, and **git**. Pull-request state needs the GitHub CLI
(**gh**) signed in. Pods need systemd user services on Linux, launchd on macOS or
Task Scheduler on Windows; a Linux computer without systemd (a container, for
example) runs pods as plain processes instead. On macOS a pod has no enforced
memory or CPU ceiling. Make Live stages its pointer on every platform, and restarts
on its own only under a systemd --user unit or a macOS LaunchAgent. The **Hosts** list, **Pod
sign-in** and agent tools that take a host need a Kiro Crew new enough to offer
them; on an older one the page says what is missing and the rest works as before.
Adding a host needs an AWS profile with permission to start machines, the AWS CLI
version 2 and the AWS Session Manager plugin on this computer.

### What you approve

Each item below is asked once, on the install card or on the app's page in
**Apps**, and you can take it back there.

- **Running its work on this machine.** Starting, stopping and reading pods, and
  the git and build commands the page runs, happen on this computer as you.
  Turning the app on allows this. If an agent asks for a pod before you have, Kiro
  Crew shows a card in that chat, "dev-fleet: allow it to run its work on this
  machine", and only you can answer it.
- **This app also reaches your pods.** It reads a running pod's API, and opens a pod
  for you with a sign-in link, only for a pod running the checkout it names. It
  never sees the pod's sign-in.
- **This app also launches machines in your AWS account.** It starts hosts with an
  AWS profile you registered and removes only the hosts it started, within your
  **App hosts** limits (see [Settings & data](#settings--data)).
- **Your AWS profiles.** It sees the names and regions of your registered AWS
  profiles (Kiro Crew also shows it the account IDs, which Dev Fleet does not pass
  on) and the names in your AWS config files, and it can register one more when you
  ask it to. It never reads a key.
- **Parts of Kiro Crew outside the app.** The paths it calls: its own routes, the
  live-checkout switch behind **Make live**, **Restart gateway**, Kiro Crew's pod
  sign-in, and `/api/cloud/launch/*/signin`, which lets the page show you, on your
  own session, the sign-in code of a host Dev Fleet launched and ask for a new one
  (an app's own token is refused there, so the code never reaches the app's backend
  or an agent), and `/api/cloud/launch/*/forget`, which lets you forget, on the
  page and your own session, a host whose removal keeps failing (the `*` is the
  host's id alone; an app's own token and every agent are refused there).
  Two more of its own routes, `=/api/apps/dev-fleet/checkout` and
  `=/api/apps/dev-fleet/fetch-bases`, let you choose the checkout on the page and agree
  that a first send from a partial clone fetches the old file versions it lacks; both
  are yours alone (an app's token and every agent are refused). One of them, `=/api/apps/dev-fleet/pod-relay`, which lets the page
  read your pods, waits after every install until you choose **Approve new
  permissions** on the app's page; until then the page says it cannot read which
  pods run.
- **Tools for your agents.** Sixteen tools (`pod_up`, `pod_ls`, `pod_host_add`,
  `pod_source_up`, `pod_fleet` and others), so a chat can do what the page does. Each one waits until
  you approve it on the app's page, and an update that changes a tool asks again. The actions that are
  yours (attach or forget a host, a pod key, lending your sign-in, the checkout, a restart) ask you
  in the chat first, on a Kiro Crew that can; on one that cannot, the tool names where you do it on
  the page. No tool takes or shows a key or a token.

## First run

Open **Dev Fleet** from the sidebar. It looks for your Kiro Crew checkout and
lists its worktrees. If it found the checkout by itself, a line above the list
names the folder it uses, and Dev Fleet only reads that checkout until you choose
it: it fetches nothing, so a "behind" count is from the last fetch and says **not
fetched**, and **Pull+Build**, **Rebase**, **Remove**, **Prune** and a new worktree
from a source say to choose the checkout first. Choose **Change** beside the path
and **Save** to make it yours. If it finds none, the page says **No Kiro Crew checkout
found** and tells you how to name one (see [Settings & data](#settings--data)).
**Hosts** on the left starts with **This computer**; **Pod sign-in** under it says
how new pods sign in to Kiro.

## How to use it

1. **Refresh.** The page refreshes itself every 12 seconds; **More actions →
   Refresh** reads everything again now. Type in **Filter worktrees** to narrow the
   list, and use the **Sort** box to order it by status, recent changes, name or how
   far behind.
2. **Update main.** On the main checkout's strip, choose **Pull+Build**: it pulls
   the latest main and rebuilds. Restart Kiro Crew afterwards to use the new build.
3. **Try a branch here.** On a branch, choose **Provision** (once; it installs what
   the branch needs, which can take a few minutes), then **Start pod**. The branch
   moves to **Pods on this computer**; choose **Open** to use it: it is a separate
   Kiro Crew with its own data. **Stop pod** ends it and deletes the pod's data
   folder. If a pod's process ends on its own on a computer without systemd, the row
   reads **Process died**, and **Start pod** starts it again.
4. **Start any source in one step.** Choose **New pod from a source** at the
   **Branches** heading. The list has `main` (its newest commit), the nightly (the
   main commit the newest nightly build was made from, read from the public nightly
   feed), the newest insider, stable and LTS versions and those of the current and
   previous release line, channels you configured (see
   [Settings & data](#settings--data)), the open pull requests with their authors
   (when **gh** is signed in) and every branch. Type to search, or type anything
   else: a branch name, a pull request number (`#1234`) or a commit, or an older
   version (`stable:0.9.0`). Choose where to stop (**Worktree only**, **Build, do not
   start** or **Build and start**) and the button. The steps show as they run; the
   pod starts on the host chosen in **Hosts**, which builds it itself when it is not
   this computer. A source that has a worktree already reads **Update and rebuild**:
   Dev Fleet moves it forward only, and leaves it as it is, with the reason, when it
   has local changes or commits of its own. A pull request from another repository
   (a fork) is marked, and starts only after you confirm the head commit the confirm
   names, because its code then runs on this computer as you. This confirm needs Kiro
   Crew 0.19.0 or later; before that nobody can start a pull request from a fork, the
   owner included. If its author pushes
   after you looked, the start is refused and names the new head. When a source moves on the remote, a line above the
   lists names the worktree and offers **Pull and rebuild**. A Windows pod cannot
   restart, so updating a source whose pod runs there stops before the pod: choose
   **Delete its data and restart** to stop it, which deletes its data, and start it
   again. A pod from source
   differs from the shipped build in three ways: a `main` or nightly pod reports the
   bare next version, it reports a source build, and it uses this computer's engine,
   not the one bundled in the release.
5. **Choose how pods sign in.** Choose **Pod sign-in** in the **Hosts** list and one
   of two choices. **This computer's Kiro Crew sign-in** gives each new pod the
   sign-in this computer holds (the one `kirocrew kas login` stores); choosing it here
   is what turns it on, and only you can. **Kiro API key** signs pods in with a key you
   type once; the key goes to Kiro Crew and is never shown again, and **Remove key**
   deletes it. Each choice says whether it will really sign a pod in and, when not,
   the one thing to do: sign this computer in (**Settings → Kiro account**, or
   `kirocrew kas login`) and **Check again**, type a key, or approve Dev Fleet's grant
   on the Apps page; a build that locks it says so. A setting saved by an older page
   reads **Not set up**: it signs a pod in only while Kiro Crew's pod sign-in Feature
   Preview is on. A pod that started signed out says why on its row. On a Kiro Crew
   that does not report all this, the choices are **This computer's sign-in** (as
   before) and **Kiro API key**.
6. **Add a host.** Choose **Add host**. Pick the kind of machine, an AWS profile (or
   **Register another profile…** to add one the AWS CLI on this computer knows), a
   size and how many hours it may run. Then how it signs in to Kiro: **Sign it in with
   this computer's Kiro API key** (offered, and chosen first, when a Kiro API key is
   saved in **Settings → Kiro account**), **Sign it in with a code**, or **Leave it
   signed out**. Under the key, a line says whether pods on the new host are signed in
   too (they are when pods here use a saved Kiro API key: it goes along). Choose **Add
   host**: the machine takes about 10 minutes and the list shows each step. With a
   code, the host then reads **Waiting for your sign-in**, and its row shows the code,
   the link to enter it and the seconds left: Kiro Crew keeps one code for 150 seconds.
   When nobody approves it in time the host reads **Up, not signed in** with **Show a
   new code** (the Remote Crew card in Kiro Crew's **Settings → Instances** works too).
   A host that got the pod key says so on its row. It costs money in your AWS account
   while it runs.
7. **Use a host.** When it reads **Online**, choose it in **Hosts**. **Start pod** on
   a branch sends the branch's last commit there and builds it (uncommitted changes
   are not sent, and Dev Fleet says so). **Open** opens a link to that pod for 2
   hours; **Close link** closes it and the pod keeps running. A host takes at most a
   few pods at once; the list shows how many.
8. **Remove a host.** Choose **×** beside it and **Delete machine**. It reads
   **Removing** with the seconds since you asked until AWS confirms (Kiro Crew checks
   after about 30, 60 and 120 seconds), then leaves the list. A launch that failed stays
   listed with its reason for a day, takes no pod, and can be removed the same way.
9. **Rebase.** **⋯ → Rebase onto base branch** moves the branch onto the latest
   main. If git finds a conflict, the rebase is undone and the row says so.
10. **Make live.** **⋯ → Make live** switches your everyday Kiro Crew to run from
   that checkout after a restart, and a banner offers **Switch back**. As long as it
   runs from a checkout, **Restore installed build** above the list goes back to the
   Kiro Crew installed on this machine. It needs Kiro Crew 0.19.0 or later.
11. **Clean up.** Choose **Prune merged**, read the review, tick what to remove and
    choose **Remove selected**, or **Cancel** to remove nothing.
12. **Check a release.** **More actions → Create worktree from latest stable** opens
    **New pod from a source** on `stable`, stopped after the worktree (named after
    the version, for example `stable-0-16-1`), so you can start a pod on it and
    compare.

Only the person who owns this machine can open a signed-in pod, add or remove a
host, register an AWS profile or save the pod key. Agents read a pod's API through
Kiro Crew's pod access for this app; they never get a pod's sign-in token or the
key, and a change to a pod's config is yours to make in your terminal.

## Settings & data

- **Which checkout.** Choose **Change** beside the checkout path at the top of the
  page: pick one the app found, or type a path. Only you can change it: an agent's
  `pod_fleet` asks you in the chat first. In order, Dev Fleet uses: `KIROCREW_DEVFLEET_REPO` if Kiro Crew was started
  with it (an override for that start), the checkout you chose on the page,
  `dev_fleet.repo_path` in Kiro Crew's `config.json` (in your Kiro Crew data folder,
  `~/.kiro/crew` by default; `kirocrew config set` does not take this key), then the
  active project folder, the folder Kiro Crew runs from, and a folder named
  `kirocrew` or `kiro-crew` in the usual places under your home folder.
  The app has one answer: its part inside Kiro Crew resolves the checkout and its
  backend uses that same path, so the page, the pods and Pull+Build act on one
  checkout. When two of them name different checkouts the action does nothing and
  says which two. Pull+Build does not run on the folder Kiro Crew itself runs from
  unless you chose it in `config.json` or the variable.
- **Channels of your own.** Besides the built-in channels, `dev_fleet.channels` in
  `config.json` lists up to 20 more, each read from a git remote ALREADY configured
  in your checkout (by its name, never a URL):

  ```json
  {"dev_fleet": {"channels": [
    {"id": "partner-beta", "label": "Partner beta", "remote": "partner",
     "kind": "tag", "ref_pattern": "beta-v*", "order": "version"}
  ]}}
  ```

  `kind` is `tag` or `branch`; `ref_pattern` is a tag or branch name with at most one
  `*`, which stands for the version; `order` is `version` (newest version first) or
  `newest_commit`. For a channel whose code lives in another repository that vendors
  this one with `git subtree`, add `"pin_trailer": "git-subtree-split"` and
  `"pin_remote": "origin"`: the channel then resolves to the commit of THIS project
  its newest commit names in that trailer, and the row says "this project at
  <commit>", because the pod runs this project's code only. An entry that is not
  valid is skipped, and the picker says why. A channel on a remote other than the
  checkout's own starts only from the page, never from an agent's tool.
- **Limits on hosts.** Kiro Crew's **App hosts** settings (`app_hosts` in
  `config.json`) decide how many hosts this app may run at once (2 by default), how
  many hours each may stand (4 by default; Kiro Crew removes it then) and which sizes
  it may use. A host takes at most 3 pods. Add host shows these limits.
- **What costs money.** Each host is a real machine billed to the AWS account of
  the profile you chose, from the moment it starts until it is removed. Pods on this
  computer cost nothing beyond this computer.
- **What it stores.** Its own log under the app's data folder in Kiro Crew
  (`apps/dev-fleet/data/`). Pods keep their data and settings under your home
  folder (`~/.kirocrew-pods`) and Kiro Crew's data folder (`pods/`). **Make live**
  writes one small pointer file in Kiro Crew's data folder, and nothing else about
  your service. The pod key is kept by Kiro Crew in its own `.env`, never by Dev
  Fleet.
- **What leaves the computer.** git talks to your checkout's remote when it
  pulls, rebases, checks what is merged or fetches a source, and **gh** asks GitHub
  for pull-request state (and, when the nightly feed cannot be read, for the nightly
  workflow's newest run). The source list reads the public nightly feed
  (`https://updates.crew.kiro.dev/feed/nightly/latest-cli.json`). A host gets the
  branch's last commit, and, when you chose it, this computer's Kiro API key, sealed
  for that machine. Nothing else is sent anywhere by the app.
- **No limits on a computer without systemd.** There, pods run as plain processes:
  their memory, CPU and task limits are not enforced and a pod that crashes stays
  down until **Start pod** starts it again. The page says so above the pods.
- **Beside other apps.** Pods, worktrees and the live target belong to the computer,
  so another app, a chat or a terminal may change them at any time. Each action reads
  them first: a pod someone else started is left running (**Already running**), one
  already stopped or a worktree already removed says so, and a provision already
  running for that worktree reads **Building elsewhere**. A worktree that a pod under
  another name runs from is not removed, nor pruned, until that pod stops. Everything
  Dev Fleet itself writes is named by the name the app is installed under.
- **Off and removed.** Turning the app off removes its page; it deletes no
  worktree and no host. Removing a worktree from the page deletes that folder for
  good. Removing a host deletes that machine.

## Troubleshooting

- **"No Kiro Crew checkout found".** Add `dev_fleet.repo_path` to `config.json`
  as the page shows; it is picked up on the next refresh.
- **"Discovery Error" naming a folder.** That folder is not a Kiro Crew checkout,
  or a config file could not be read. Fix the path or the file it names.
- **"Dev Fleet could not read which pods run on this computer".** Usually the
  pod-reading permission still waits: open the app's page in **Apps** and choose
  **Approve new permissions**. The line names the reason.
- **A note says this dashboard is served by a different install.** **Pull+Build**
  updates the checkout, not the Kiro Crew you are looking at. Start Kiro Crew from
  that checkout, or **Make live** onto it.
- **"Live state unavailable" right after turning the app on.** It clears on its
  own within about a minute.
- **"Adding hosts needs a newer Kiro Crew."** This Kiro Crew has no hosts for apps
  yet. Pods on this computer still work.
- **A host reads Failed.** Its reason is under its name, for example an AWS
  account setting that refuses the launch. Fix what it names, remove the host and
  add a new one.
- **A worktree is not in the list.** Dev Fleet lists only worktrees whose folder
  it can open. One whose folder was deleted, or one an agent session made in its
  own private scratch folder, is left out, even when it is locked. To see the work
  here, put it in a worktree inside your checkout's `.worktrees` folder.
- **No pull-request column filled in.** Install the GitHub CLI and sign in.
- **The nightly cannot be chosen.** Its row says why: the public feed could not be
  read and **gh** is not signed in, or no single commit on `main` has the nightly's
  commit time. Choose `main` for the newest code.
- **"Update and rebuild" stops at the worktree.** The worktree has local changes or
  commits of its own, so Dev Fleet left it as it is. Commit or remove them, or make
  a new worktree by hand.
- **An agent says it has no Dev Fleet tool.** Approve the tools on the app's page
  in **Apps**, then start a new chat.
- **Prune keeps everything.** It removes only worktrees it can prove shipped: with
  no merged pull request, or with uncommitted files, a worktree is kept and the
  review says why.

## Development

The app has three parts: `backend/`, an aiohttp server Kiro Crew starts in its
sandbox (`backend/launch.py`) and reaches through its signed proxy; the routes Kiro
Crew runs inside its own process (`backend/gateway_hooks.py`: the pod buttons and the
agent tools, the pod relay, the live-checkout switch, the hosts rail over Kiro
Crew's `ctx.hosts`, and pods on a host with no systemd over `ctx.pods.cli`); and
`ui/`, the page, built into the committed bundle `ui/dist/index.mjs`. The two
bundled skills are in `skills/`. [PORTING.md](PORTING.md) explains how it was moved
out of Kiro Crew, which Kiro Crew seams each part reads, and what is still missing.

The agent tools are declared in `app.json` (`agentTools`, namespace `pod`). Keep
that block byte-stable between releases: Kiro Crew lists a tool equal to the
frozen copy of the version that used to ship with it at once on an adopted
install, and holds every changed or new tool until the owner approves it again.
`python3 scripts/adoption_pin.py ceiling <this checkout>`, run in a Kiro Crew
checkout, says how many list at once and how many wait.

### Tests

```bash
python -m pip install -r tests/requirements.txt
# A Kiro Crew source checkout at the pinned commit, installed editable:
git clone https://github.com/kirodotdev/KiroCrew ../KiroCrew
git -C ../KiroCrew checkout "$(cat tests/kirocrew-commit.txt)"
python -m pip install -e ../KiroCrew
python -m pytest -n 4 --dist loadgroup
python -m flake8 backend tests skills capture

cd ui
npm ci
npm run typecheck
npm test
npm run build   # rewrites ui/dist/index.mjs; CI fails if it differs from the commit
```

The Python suite is Kiro Crew's own Dev Fleet suite, and like there it runs
against a Kiro Crew source checkout (several tests discover the checkout the
running code comes from). It never starts, stops or
reconfigures a real service and runs without your systemd user session
(`tests/host_service_floor.py`). The host, remote-pod and pod-sign-in seams are
faked with the contracts Kiro Crew states, so those tests also pass against a
Kiro Crew that has the real seams.

The suite must pass with `-n 4` on a busy machine, with other suites running beside
it. Four kinds of test break there and pass alone; each has one rule:

- **Time.** Wait on state with a time bound (`kiro_crew.testing.wait.async_wait_until`,
  `FALLBACK_TIMEOUT_SECS` for a child process), never a fixed sleep and never a count of
  event-loop turns (`for _ in range(500): await asyncio.sleep(0)`): a step that runs in a
  thread or a child process takes as long as the machine is busy.
- **Shared files and names.** Every path a test writes is under its own `tmp_path`: its
  repository, its data home, its locks and stamps. `tests/conftest.py` gives each test a
  fresh `KIROCREW_HOME`, refuses checkout locks outside temp repositories, and gives each
  worker its own temp root. A two-process test builds its own repository per test and
  waits for the child to say it is ready (a line on its stdout), not for a time.
- **Process-wide state.** A cache, a module global or a background writer that outlives
  a test is reset in one autouse fixture in `tests/conftest.py`, never per test. Every
  module global in `backend/` that a `global` statement rebinds is put back after each
  test, and so is every module-level dict, list or set a function changes in place
  (put back in place, so importers keep the same object); both lists are read from the
  source, so a new one is covered with no edit. A writer
  thread that can write after its test ended (Kiro Crew's Security Event Log) gets one
  folder for the whole run that no test owns: `tmp_path` is deleted when its test passes
  and its name is reused by the next test of the same prefix.
- **A real race in the app.** Fix the code, and add a test that fails without the fix.

To check: run the suite `-n 4` ten times while a CPU-heavy job runs beside it (for
example one `yes > /dev/null` per core), and once with `-n 8`.

### Re-capture the README media

The pictures and the recording come from a real, isolated Kiro Crew gateway driven
by [`capture/`](capture/README.md), on a fictional checkout that
`capture/make_fixture.py` builds under the system temp directory:

```bash
python capture/make_fixture.py
HOME=$(mktemp -d) KIROCREW_PROJECT_DIR=/tmp/kca-dev-fleet-fixture/kiro-crew \
  python capture/capture.py --kirocrew /path/to/KiroCrew
python capture/check_readme.py
```

`docs/media/media.json` records the Kiro Crew commit the media came from. Then
look at every image and at a few frames of the video before committing (see
[CHECKLIST.md](CHECKLIST.md)).

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
