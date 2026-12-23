# Usage

```sh
codepulse [path]
```

With no path, Codepulse opens the current directory. Use `-h` / `--help` for
CLI help and `-v` / `--version` to show the version. Press `?` in the app for
the full shortcut and provider setup reference.

### Scans without opening codepulse

```sh
codepulse scan [path]… --snyk [--fetch]
codepulse scan --all --snyk [--fetch]
```

`--snyk` is required: a scan names its provider, so a scheduled line keeps its meaning when other providers can be
scanned. Scans the Snyk branch tips that have no scan yet into the cache codepulse reads, so they show at once when it
opens: for cron, `launchd` or Task Scheduler. It scans the branches under **Branches** in **Menu → Providers → Snyk**
(a local branch, else a remote one such as `origin/main`), and with **Latest tag** on there, the newest tag on each of
them, often what runs in production. `--fetch` fetches every remote first. A local branch that is only behind its remote
branch is scanned as the remote has it, under that name (`origin/main`), and one with commits on both sides as both. A
tip whose scan is stale is scanned again when **Rescan stale** is on, as codepulse does when it opens. It prints one line
per commit, a tag beside the branch it is the tip of:

```text
origin/main  4f2a1c9  clean
develop      9b1e0d2  3 high, 1 medium
release      1c0ffee  scan failed: Snyk CLI not found on PATH. Install Snyk CLI to scan
v1.4.2       c41d7aa  1 high
```

Several repositories take one command: name each (`codepulse scan ~/work/shop ~/work/api --snyk`), or give `--all` for
every repository opened in codepulse (those its project list shows) that has Snyk on and branches to scan. The others
are left out. They are scanned one after the other, each under its path, and one that fails stops none of the others. A
token command they share runs once:

```text
/Users/me/work/shop
main     4f2a1c9  clean
develop  9b1e0d2  3 high, 1 medium

/Users/me/work/api
main  c41d7aa  clean
```

It exits with 0 when every tip is clean, 1 when one has findings, and 2 when a scan failed, a branch wasn't found, a
scan was partial, the fetch failed, a tag could not be read, Snyk is turned off for the repository, or no branch is set (with several
repositories, the worst of them). It reads the settings and writes none, and runs while codepulse is open on the same
repository: both share the cache.

A scheduler runs it without a terminal and without your shell's variables. Snyk's token comes from its settings:
from a variable, set it where the job runs (in the crontab line, the `launchd` job's `EnvironmentVariables`, or the
task's environment); from a command (**Token from**), the command must print the token without asking. One that asks
(a password manager's prompt) gets no input and fails at once, and the scans that need a token say why. `PATH` must
find `snyk`, `git` and the build tools a scan runs (Maven, npm, Bun):

```sh
# Every night at 2: every repository's branches set for Snyk, fetched first.
0 2 * * * PATH=/opt/homebrew/bin:/usr/bin:/bin /usr/local/bin/codepulse scan --all --snyk --fetch >> ~/snyk-scan.log 2>&1
```

### Keys at a glance

| Key | Action |
|-----|--------|
| `↑` / `↓` or `j` / `k` | Move through commits, events or items |
| `enter` | Open the selected commit's or event's details |
| `tab` / `shift tab` | Next / previous view (Git, Dashboard, each provider) |
| `f` | Fetch Git and refresh the open provider |
| `/` | Search (filter on the Dashboard) |
| `a` / `p` | Ancestry / path mode |
| `o` | Open the selected run or build in the browser |
| `m` / `:` | Menu / command mode |
| `?` | Help |
| `esc` / `q` | Back / quit |

Every key is in the tables under [Keyboard shortcuts](#keyboard-shortcuts): [General](#general), [Graph](#graph),
[Commit details](#commit-details), [Logs](#logs-ci-jobs-and-openshift-resources) and [Dashboard](#dashboard).

## First run

A repository Codepulse has no settings for opens in the guided setup: a step for
the repository (its group and app name), the theme, the Dashboard, each provider
and the preferences, then a Summary of what changes. **Copy from** on its first
step takes another repository's settings (its theme, preferences and each
provider's sign-in and server, never its jobs, namespaces or projects). Every
step can be skipped. Nothing is written before Enter on the Summary saves.
Requirements checks only locate tools. Opening a server-backed list may run its
token command before Save (below). Esc keeps the
defaults instead, so the setup doesn't open again. Menu → Repository → Guided
setup, or `:setup`, opens it again later.

A text field's ▾ list (↓ opens it) offers what the other repositories use,
those of this repository's group first. Jenkins' **New job** and Sonar's **New
project** also offer what the server has. OpenShift's **New namespace** offers
only the namespaces the token can see on the server. A server is asked as the
list first opens (↓): its token command runs only then. Its answer is kept
until Reload, the field left and opened again too (left while it is still
asked, it is asked again), and a muted line atop the list, never scrolled away,
says `Loading from Jenkins…` meanwhile, why it couldn't answer, or that it has
none. The other repositories' values outside this repository's group, or that
the server didn't name, are under `Used by other repositories`. The value the field holds is chosen as the list opens,
else its first; until ↑/↓ choose another, the first stays chosen as the
server's values arrive above it, and typing chooses the value typed whole (a
job's whole address or path), else the first match. A whole address typed that
the list doesn't have is kept as typed: Enter and Tab take it. The chosen value
always shows: the wheel scrolling it away chooses the nearest one shown, or none
when it shows none that can be chosen. The wheel over the rows around the field
closes the list; over the Menu's or the guided setup's rows it moves nothing while a field is edited. Enter puts the chosen value in
the field to edit; Tab saves it. The
Menu's provider fields have the same list, its footer saying `↓ open list`, and
a muted line under it saying where the chosen value comes from. It shows 7
values at a time, its headers (bold, in the theme's accent) besides, as the
screen has room: on a small screen the Menu's list covers its title and tabs
first.
A value already added (a job listed) is muted with `✓` at its right and can't
be picked; typed whole (its address or its path), none is chosen, so Enter and
Tab take no other one, and the Menu's footer says `Already listed`. The list holds
the first 100 of what matches, the value typed whole among them, a last line
saying how many there are (`100 of 640 · type to narrow`): typing narrows all of
them.

A provider's token comes from an environment variable or, where personal tokens
aren't allowed, from a command that prints it (`gh auth token`, `oc whoami
--show-token`, a password manager's command line). See
[common provider behavior](providers/README.md).

## Keyboard shortcuts

### General

| Key | Action |
|-----|--------|
| `esc` | Back / clear current mode |
| `tab` | Next view |
| `shift tab` | Previous view |
| `:` | Open command mode |
| `/` | Open search mode |
| `m` | Open menu dialog |
| `f` | Fetch Git and the open provider |
| `ctrl+f` | Fetch and fast-forward |
| `?` | Open help dialog |
| `b` | Toggle command bar (small terminals) |
| `q` | Quit |

In the GitHub Actions, Jenkins, OpenShift and Sonar views, `f` fetches Git and
then refreshes that provider. On the Dashboard it refreshes every provider. In the
Snyk view only Git is fetched: Snyk has no server data to refetch, and scans run
when started or when an auto-scan branch moves.

### Graph

| Key | Action |
|-----|--------|
| `↑` / `↓` or `j` / `k` | Navigate commits |
| `shift ↑` / `shift ↓` | Jump 10 commits |
| `g` / `G` | First / last commit |
| `→` / `l` | Focus detail panel (wide layout) |
| `enter` | Focus details / open compact dialog |
| `a` | Enter ancestry mode (or click a commit's node) |
| `p` | Enter path mode |
| `shift ←` / `shift →` | Switch repository within the current group |

Below 90 columns or 30 rows the layout is basic: the command bar shows only its views until `b` or a click on ▴ at the
end of their row opens it whole (the modes, the projects, the branch and the count), and `b` or ▾ closes it again. No
screen shows the logo, and there is no footer, neither key hints (`?` lists them) nor what is busy. Below 90 columns the
graph also leaves out the columns after its Description: Author and Date, or a provider's two. Below 80 columns or 20
rows the terminal is too small, and a screen says so until it is larger.

In the compact layout (narrower than 180 columns) details open as a dialog: use
`enter` to open it and `esc` to close it; `→` / `l` do not open it and `←` / `h`
on the first tab does not close it. With the mouse, a click selects a row and a double click does what `enter`
does, on the graph's rows and on the Dashboard's events. A single click on a badge in the graph opens the details
on what the badge names, beside the graph or in the dialog, like the command bar's badges: a branch's, a tag's or HEAD's (or their `+N`) on the Info tab, the stashes' badge (or its `+N`) on the
Stashes tab, a pull request's chip on that pull request, an OpenShift namespace on it in the Resources tab. On a
provider's column a click opens the tab that column counts: OpenShift's Resources and Events, Snyk's severities on
Vulnerabilities, GitHub's runs and Jenkins's builds on their tab; under the mouse those counts turn 20% lighter, as a
badge does. An empty cell (`·······`) or a column of dates only selects the row. A badge that opens something shows it
under the mouse, as a clickable one does: its colour 20% lighter (darker when it is near the text colour, or in a
light theme), a muted one's text brighter.

A commit's node in the graph (its `█`, or the `◀` / `▶` that stands for it while the graph scrolls sideways) turns 20%
lighter under the mouse, as a badge a click opens, and explains itself: a line for every provider turned on, in the
views' order and in every view, with the badges its own columns show for that commit (`✗1`, `C0 H3 M1 L0`, `✓ S0 R16
M80 H3`) and its time, or that it has nothing (`no runs`, `not scanned`). A provider still loading says `fetching…`,
one whose request failed `failed`, and one that can't run (Snyk without its token or its command-line tool)
`unavailable`. Where the table doesn't fit (a small terminal) there is no tooltip. A click on a node does what `a`
does, through that commit: ancestry mode on, off again with a click on the same node, and on another commit's node it
moves there. In search or path mode a click only selects the commit, the mode kept. A double click opens the commit's
details, as on its row. The working tree's row has no node to click.

A commit that starts several branches is one block: the lines above it, where its branches join its lane, draw `├─`.
**Menu → Repository → Preferences → Tall blocks** (off by default, saved per repository as `tallCommitBlocks`) draws
the block on those lines too, a tall bar. The whole bar is the node: it lightens under the mouse, explains itself, and
a click on any part of it does what a click on the node does.

The graph shows at most 6 lanes in a terminal narrower than 135 columns, 9 up to 179 and 12 from 180; a graph with
more scrolls sideways to the selected commit's lane. A row's badges leave its subject at least half of the
Description column, folding the rest into `+N`: one for the branches and tags, one for the stashes' badge (`stash (2)`,
shown only in the Git view, where the Stashes tab is) and one for a provider's chips. On a narrow screen the most
important badge still shows, cut to 8 columns: the checked-out branch, else the provider's first chip, else the first
ref.

Search (`/`) and path filtering (`p`) apply on Enter. Esc cancels without
changing the current filter. Badge clicks offer the same filtering controls.
Normal clears highlighting without changing branch perspective.

### Commit details

| Key | Action |
|-----|--------|
| `↑` / `↓` or `j` / `k` | Navigate items (an item taller than the panel, like a long commit body, scrolls first) |
| `shift ↑` / `shift ↓` | Jump 10 items |
| `←` / `h` | Previous tab / exit details on the first tab (wide layout) |
| `→` / `l` | Next tab |
| `o` | Open the selected row in the browser: a CI run, job or build, an OpenShift namespace or resource, a Snyk finding, a Sonar analysis or issue |
| `v` | Snyk Dependencies: show a vulnerable package's findings |
| `g` / `G` | Top / bottom |
| `enter` | Activate selected item |

### Logs (CI jobs and OpenShift resources)

| Key | Action |
|-----|--------|
| `/` | Search; Enter keeps the query, Esc clears it |
| `n` / `N` | Next / previous search hit |
| `c` | Cycle view mode (CI: all, issues, errors, raw; OpenShift: log, JSON, events) |
| `w` | Toggle line wrap |
| `r` | Refresh what is shown: the log (restarting a follow; a finished CI job's log reloads from cache) or the JSON object |
| `o` | Open the CI run in the browser |
| `←` / `→` or `h` / `l` | Previous / next CI job |
| `↑` / `↓` or `j` / `k`, `shift ↑` / `shift ↓`, space, `g` / `G` | Scroll |
| `esc` | Clear search / close |

### Dashboard

The Dashboard is the first tab: everything that happened to the open app, by day, newest first: commits on the main
branch, GitHub runs and pull requests (opened, merged, closed), Jenkins builds, OpenShift builds and warnings, Snyk
scans, and Sonar analyses (how each gate ended, and scans queued or running in Sonar). A row reads by importance: the provider, the branch, what happened, then its commit and time. On the selected row
the provider is its tab's badge and the branch its badge in the graph (its lane's color); on the others both are muted
words, in the same place. Only what needs someone keeps its color on every row: a failure, a warning, something still running (`✗` `!` `●`
`▲`). The rest (a passed run, a pull request opened or merged, a cancelled build, a commit, a scan still waiting in Sonar's queue) is muted, its mark too, until
it is selected. A build that is still running shows as running and turns into how it ended. The branch is the one the provider names (a GitHub run's, a Jenkins multibranch job's, an OpenShift
build's Git ref), else the branch the commit was made on.

| Key | Action |
|-----|--------|
| `↑` / `↓` or `j` / `k` | Navigate events |
| `shift ↑` / `shift ↓`, `page up` / `page down` | Jump 10 events |
| `g` / `G`, `home` / `end` | First / last event |
| `enter` | Show the event's commit in its provider's view with its details on the event's own tab and row (wide layout) / open its details (compact layout) |
| `→` / `l` | Give the event's provider tab the keyboard (wide layout); `←` on its first tab gives it back |
| `o` | Open the run's or build's page in the browser |
| `p` | Next mode: `most recent`, `problems first`, `problems only` |
| `r` | Read the events again, refresh every enabled provider, and recheck stale Snyk branch tips |
| `/` | Filter the events: Enter applies, `esc` cancels, and `esc` again clears the filter |

- While the Dashboard is shown, each provider fetches and auto refreshes as on its own tab. `f` and `:reload` fetch
  every provider. A failed fetch or scan shows in the message box: several share one box, with a line each. A provider
  that is turned off has no events there, also none it cached before.
- The Dashboard's modes are where the graph's are, and decide what it lists: `most recent` (by time, the default),
  `problems first` (each day's failures, warnings, builds still running, not one still waiting in Sonar's queue, and Snyk scans that found something or could
  not scan everything first, then the rest) and `problems only` (nothing else). A click on one, or `p` for the next, switches; the mode is saved per repository.
- A failure that a later run of the same thing on the same branch passed is no problem any more: it reads muted, with
  what passed after it (`CI #812 failed · fixed by #813`), and leaves `problems only`. The same thing is the same
  GitHub workflow, Jenkins job, OpenShift BuildConfig in its namespace, Sonar project, or Snyk's scans of the branch.
  A cancelled, queued, running or partial run fixes nothing, and neither does a Snyk scan past Stale after: that one
  reads `out of date`.
- What came in since you last left the Dashboard (another view, another repository, or quitting while it showed) is
  above a line in the theme's main colour, `── ↑ new since you last looked · 16:40 ──`, with the day when it wasn't
  today (`Fri 16:40` within a week, else the date as the day rows write it). New is newer than the newest event it
  showed when you left, so a build that ended just before you left but was read after it still counts, and so does one
  your filter, mode or a hidden provider kept out. One dated more than five minutes ahead of the clock (a machine with
  a wrong clock) stays where its time sorts it but isn't new until its time comes. Left before its events were read, it keeps the time it had. The count says
  how many: `61 events · 3 new, 1 failed`, the failed in the error colour; it drops that part only where it would
  hide or cut the open project's name in the command bar. Short of room, the line's dashes give way, never its time.
  The line stays where it is while the Dashboard shows (`:reload` too) and moves on once you leave it. The time is
  kept per repository in the cache folder, so it outlasts a restart; the first time there is no line. Two windows on
  the same repository share it: the newer of their newest events is kept. `problems
  first` isn't in time order, so it has no line, only the count.
- Each provider has a badge in its color beside the event count. A click on it, or `:hide <provider>` and
  `:show <provider>` (`git`, `github`, `jenkins`, `openshift`, `snyk`, `sonar`), hides or shows that provider's events:
  they leave the list, and the count reads `26 / 30 events`, as it does in `problems only`. `:show` shows them all.
  The names are `git`, `github`, `jenkins`, `openshift`, `snyk` and `sonar`.
- `/` (or a click on the `filter` badge before the event count) filters the events: only those with every word of it in
  their provider, branch, what happened or commit show (`github fail`, `payments`, `bf08113`), in any case. The badge
  reads `filter · github fail` and the count `17 / 58 events`. Like the provider badges, it goes with any mode. Esc
  clears it. The graph's search stays as it was.
- An event's provider in its row shows it in that provider's view on a click, as `s` does: under the mouse it turns
  lighter (a muted one brighter) and says `click to show it in GitHub`. Its branch opens the event's Info tab (the
  commit and its branches) on a click, beside the events or in the dialog, as a branch badge in the graph does, and says
  `click to open the Info tab`.
- A scan shows its total and every severity in order (`1 critical · 3 high · 0 medium · 0 low`), each count in its
  severity's color. A partial scan ends in Snyk's `?`.
- From 180 columns a side panel shows the selected event in its provider's own tab for the event's commit, as
  that provider's view shows it: runs with jobs, steps and annotations, builds with stages and tests, resources,
  findings. The event's own run, build or resource is open, its name in the Dashboard's color, and `→` puts the
  cursor on it. **Info** beside it shows the commit as the graph's Info tab does; a commit has Info only. The keys work
  as there: `↑`/`↓`, `enter` (a run, a log), `←`/`→` between the tabs. Below 180
  columns, `enter` opens the same as a dialog, where `s` shows the event in its provider's view.
- **Menu → Providers → Dashboard** turns it off (Enabled), and sets how far back it reads (Time window, 7 days by
  default). Saved per repository.

Theme controls and custom configuration are in the [theme guide](themes.md).

## Commands

| Command | Description |
|---------|-------------|
| `:ancestry` | Highlight ancestry for the selected commit |
| `:branches` | Open menu dialog on Branches tab |
| `:cache` | Open global cache screen |
| `:clear` | Dismiss the current status message (or click its `✕`) and clear Debug |
| `:debug` | Toggle debug dialog |
| `:fetch` | Fetch Git and the open provider |
| `:help` | Open help dialog |
| `:hide <provider>` | Hide a provider's events on the dashboard |
| `:menu` | Open menu dialog |
| `:path` | Switch to path mode |
| `:prompts` | Open menu dialog on Prompts tab |
| `:providers` | Open menu dialog on Providers tab |
| `:pull` | Fetch and fast-forward |
| `:quit` | Quit application |
| `:reload` | Read the settings and Git history again, refresh the open provider (every enabled one on the Dashboard), and recheck stale Snyk branch tips |
| `:repo` | Open menu dialog on Repository tab |
| `:search` | Switch to search mode |
| `:setup` | Open the guided setup |
| `:show <provider>` | Show a provider's events on the dashboard. Without a provider, all of them |
| `:switch` | Open repository switcher |
| `:theme` | Open theme dialog |

## Configuration and cache

| Platform | Configuration | Provider cache root |
|----------|---------------|---------------------|
| macOS / Linux | `~/.config/codepulse/config.json` | `~/.cache/codepulse` |
| Windows | `%APPDATA%\codepulse\config.json` | `%LOCALAPPDATA%\codepulse\Cache` |

**Menu → Providers** ends with *Requirements*: for each provider that is on, the tools this repository needs on this
machine (Snyk: see its [requirements](providers/snyk.md#requirements)), each with its version and ✓, or ✗ with `not on
PATH` (or `doesn't run`: on PATH, but its version command fails). A provider that is off lists none, and with none
listing any there is no section. Under the mouse a row says who needs the tool and for which files, or, when it is
missing, what happens without it and how to fix it (and for one that doesn't run, that it is on PATH). They are checked
once, when the Providers tab is first shown, each in a new folder under codepulse's cache, removed afterwards: never in
the repository, whose own settings would apply (Maven's `.mvn/jvm.config`, a Go toolchain a `go.mod` names). `enter` (or
a click) on a row checks that tool again, after you installed it or committed a wrapper. Git isn't listed: codepulse checks it at
startup and doesn't start without Git 2.17 or newer.

The guided setup shows the same tools in each provider's step, under *Requirements*, and lists those missing under
*Still needed* on its Summary. There they are only located (on PATH, a wrapper committed, `JAVA_HOME`'s Java), never
run: a tool on PATH whose version command fails shows ✓ there and `doesn't run` here.

**Menu → Prompts** (`:prompts`) sets the prompt each copy as JSON carries for the AI assistant you paste it into:
GitHub's *Copy run as JSON*, Jenkins' *Copy build as JSON*, Sonar's *Copy issues as JSON* and *Copy analysis as JSON*,
and Snyk's *Copy scan as JSON* and *Copy dependencies as JSON*. The prompt goes into the copy as the JSON's first
field, `"prompt"`, so the copy stays one JSON document. Each copy comes with a prompt of its own, on from the start,
written for a coding agent that can read the repository: it sends the agent to the code at the copied commit, asks for
a brief answer and for no files to be changed until asked. For a chat that can't read the repository, change them.
*Enabled* turns the prompts off or on again (off, a copy is the JSON alone). *Scope* is `global`, one set of prompts
for every repository, or `repository`, this repository's own: the first time it is chosen they start as a copy of the
global ones, and later changes to the global ones leave them alone. *Copy* chooses which copy the rows below change
(`GitHub · run`, `Snyk · dependencies`) from a list, `↑`/`↓` or `j`/`k` moving in it, `changed` beside each prompt
that isn't the one it came with. The Menu opens again on the copy chosen last while codepulse runs. *Reset to default*
brings that one back, greyed out while the prompt is it. *Edit prompt* under it shows the prompt whole, up to 1000
characters, counted under it (in the warning colour once full). `enter` or a click edits it where it shows. `enter`
saves, `ctrl+j` starts a new line in every terminal (`shift enter`, `ctrl enter` and `alt enter` too where the
terminal tells them from `enter`, and Windows Terminal keeps `alt enter` for its full screen), `esc` cancels, `ctrl+z`
undoes and `ctrl+y` redoes, and an empty prompt leaves that copy without one. A prompt made longer than 1000
characters in the settings file stays, its count in the error colour, and takes nothing more until it is shorter. The
global prompts are kept under `copyPrompts` at the top of the configuration file, a repository's own under
`copyPrompts` in its settings (with `"copyPromptScope": "repository"`), each keeping only what you changed.

Other settings are saved per repository. Menu → Repository → Configuration shows the
full config path. Click it or press Enter to copy. Windows AppData locations
fall back to the corresponding folders under your home if environment variables
are absent. Earlier experimental Windows `.config`/`.cache` files are not migrated.
A value Codepulse can't use is ignored, and Debug (`:debug`) names it and why, as
it does for a custom theme it skips.

Local auto-refresh reloads repository state from disk, but only when something
changed: a ref, HEAD, the index, the stash or a file of the working tree. On
macOS and Windows the working tree is watched, and an idle repository starts no
Git process. On Linux (WSL too) it isn't watched, as that takes one file watch
per folder: every refresh reads it, as before. Every 5 minutes it reads
everything anyway. Remote fetching stays manual by default
(`f` / `:fetch`). Enable auto-fetch separately in repository configuration.

While another window has the terminal's focus, providers auto refresh a quarter
as often, and back in focus a provider whose data is older than its auto
refresh interval fetches at once (not while it backs off after failures). A key
press counts as focus, and a terminal that doesn't report its focus (tmux
without `focus-events on`) counts as focused. A long subject on the selected row scrolls
out and back twice, then rests.

A Git command that hangs says `still running` in Debug after 10 seconds and stops
at a time limit, as a failure: 5 minutes for a fetch and for reading the history
(`log`, `rev-list`, `blame`), 1 minute for the rest. What it started (an `ssh`, a credential
helper) stops with it. Quitting (`q`, Ctrl+C, the terminal closing) or opening another repository stops a fetch in
progress, and what it started; a fast-forward already moving a branch finishes first, which is quick.
Git never asks for a password, a passphrase or a new host's key over the app:
such a fetch fails. Load the key into `ssh-agent` or use a credential helper,
then fetch again. On Windows an ssh passphrase prompt can still appear.

By default a fetch moves only the remote branches (`origin/main`), not your local
ones (Auto fast-forward, below, changes that).
`ctrl+f` / `:pull` fetches and then fast-forwards each local branch that is only
behind its remote branch, like `git pull --ff-only`, and says what moved. The
checked-out branch moves with its files only while no tracked file has changes.
A branch with commits of its own, one checked out in another worktree, or one a
paused rebase will move (with `--update-refs`, the branches in its stack too) stays where it is, and the message
says why; so does every branch but the checked-out one when codepulse can't read a paused rebase's state. **Menu → Repository → Preferences →
Auto fast-forward** (off by default, saved per repository as
`autoFastForward`) makes `f` and Auto fetch fast-forward too. They only
report a branch that stayed behind. Provider request, cache, and diagnostic behavior is described in
the [provider guide](providers/README.md).

A badge that is cut (a long branch name) or that stands for hidden ones (the arrows `◂` and `▸` beside the projects, `+N` in a graph
row) shows the rest in a tooltip once the mouse rests on it, and so do a commit's cut subject in the graph, a cut
search or path term in the command bar, a Dashboard event's cut text or branch, and a cut name in the details (a run,
job or step, a resource, an event, a pull request's title, a file, a finding or a package). A commit's author shows
their name and email. A mark in the details (a run's, job's or step's `✓ ✗ ● ○ –`, a resource's and OpenShift's `!`,
a pull request's) says what it means, in the words of the tab's legend, and so does an event's mark on the Dashboard
(`failed`, `aborted`, `highest severity: critical`). A date (`5m ago`, `11. Sep 13:26`) shows its date and time with the year (`11. Sep 2026 13:26`), as the details write it, and a
provider's count in the graph says what it counts (`2 failed`, `3 high`, Sonar's `Reliability` with `rated C · 11 open
issues` below it), each its own
under the mouse, and a `…` of counts the column had no room for lists them. A pull request's chip in the graph
shows its target and branch (`main ◀ feature/x`), then its state and title (`merged · Retry failed payments`); a `+N`
of them lists each that way. Where a click opens something (a badge, a `+N`, a provider's counts), the tooltip's last
line, muted and after an empty line, names it: `click to open the Info tab`, `click to open it in the Pull requests tab`, the
tab's (or provider's) name in the accent and underlined, as the screen it goes to; a badge shown whole says only that.
The bar's badges say what a click does too: another view (`click to open the GitHub view`), another project of the
group (`click to switch to shop-web`), a mode (`click to search the commits`, `click to list only the problems`), the
Dashboard's providers (`click to hide Snyk's events`) and the hidden projects' arrows (`click to show the next
project`). A tooltip holds what the screen has room for above or below what it explains; the rest it counts
(`and 12 more`). A key, or a click that opens something, closes it; the next thing the mouse moves onto opens one
again.
**Menu → Repository → Preferences → Tooltips** turns them off (on by default, saved per repository as `tooltips`),
and **Tooltip delay** sets how long the mouse rests first: 250ms, 500ms (the default), 750ms or 1000ms, saved as
`tooltipDelayMs`. Both apply at once.

- Text dragged over with the mouse is copied as the mouse is let go, wherever it shows: a commit's subject, the
  details, a provider's rows, a log. While dragged, the text keeps its colours on a background tinted toward the colour
  of `✓ copied`. Let go, the mark turns a little greyer and lighter for half a second (tinted toward the error colour
  when the clipboard couldn't be reached), then clears. A long text that scrolls (the selected row's) holds still while
  it is dragged over: what is copied is what was marked, the part on screen.
- A click on a row, a badge or the graph acts as the mouse is let go, so a drag that starts on a row (a build's step, a
  file) copies its text and opens nothing; a click that slips one cell is still a click. A click or a double click
  copies nothing and leaves no highlight.
- The terminal's own selection still works with Shift held while dragging (Option in iTerm2).

A copy (Enter on a copyable value, or a drag) uses the platform's tool: `pbcopy` on macOS, `clip.exe` on Windows, `wl-copy` or
`xclip` on Linux. Over SSH it goes through the terminal instead (OSC 52), so it lands in the clipboard of the machine
in front of you, not the remote one's; the same happens locally when the tool is missing. The terminal has to allow
it: most do, iTerm2 asks under Settings → General → Selection, and tmux needs `set -g set-clipboard on`. The app
can't tell whether the terminal let it through, so it says `copied` either way: when nothing arrives over SSH, that
setting is the place to look.

Use `:cache` to inspect storage across repositories. See the [cache guide](cache.md)
for inactivity cleanup, timer resets, and confirmed repository eviction.
