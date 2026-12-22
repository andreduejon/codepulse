# Provider behavior

Provider integrations are configured per repository from `:providers` and are
disabled by default. Each provider's token comes from an environment variable or
from a command (see [Tokens](#tokens)), and is never written to Codepulse
configuration or its cache.

## Tokens

**Token from** in each provider's section of Menu → Providers chooses where its
token comes from:

- **variable** (the default): **Token variable** names an environment variable
  (`GITHUB_TOKEN`), read each time a provider asks. Its ✓ says the variable is
  set, not that the server accepts the token.
- **command**: **Command** is a program and its arguments whose output is the
  token, for a company that allows no personal tokens, or a token kept in a
  password manager. For example `gh auth token`, `gh auth token --user work`
  with several GitHub accounts, `gh auth token --hostname github.example.com`
  for GitHub Enterprise, `oc whoami --show-token`, or a vault's or password
  manager's command line.

A command runs without a shell: quotes keep spaces in one argument, and pipes,
variables and `~` mean nothing. It runs from the home folder, at most 10 seconds,
when a provider first needs its token, and at once when entered in the Menu (its
row has no mark until it has run). Its first line of output is the token, kept in
memory only, and shared by every provider and repository with the same command. It
runs again after a server refuses the token (401). One that gave no token gives
none again until Reload (Reload commit, `:reload`, `f`, or Rescan commit for
Snyk) or a server's list opens in the setup, so a password manager asks once, not at every refresh: sign in to the tool,
then Reload. The provider's banner says why there is no token, without what looks
like a secret in the command's error output: `GitHub unavailable. No token from
gh: not logged in. Sign in, then Reload.` **Requirements** at the end of Menu →
Providers lists each command's program, and whether it is installed.

A command can't ask anything: its input is closed, and one that waits for a
password or a fingerprint runs out of time. On Windows, a `.cmd` or `.bat`
program takes only plain arguments (letters, digits, `.`, `_` and `-`). Snyk
gets its token as `SNYK_TOKEN`, so the build tools it starts to read a
project's dependencies (Maven, Gradle) can read it too.

## Refresh and fetch

Provider **Auto refresh** controls provider requests while that provider view or
the Dashboard is shown, a quarter as often while another window has the
terminal's focus (and at once when it comes back, if older than its interval). On the Dashboard a provider fetches without a loading
status, and a failed fetch shows in the message box. When a repository loads,
GitHub and Jenkins fetch the newest commits' runs, OpenShift lists its builds,
Sonar lists its projects' branches and Snyk scans its Auto scan branches, once each. Git **Auto refresh** and **Auto fetch** apply only to repository data.

**Fetch size** is the graph commit window considered by a provider. It is not a
cache-retention setting and does not limit resources returned by provider APIs,
with two exceptions: Jenkins also inspects only that many recent builds per job
(see the [Jenkins guide](jenkins.md)), and Sonar, which answers per branch, reads
that many analyses of each branch it reads (see the [Sonar guide](sonar.md)).
Scrolling outside the fetched window does not start a remote request, but
available disk-cached data may still appear.

Reload requests the selected commit or current provider inventory again.
Provider-specific guides describe any additional live updates or automatic work.

## Shared behavior

GitHub Actions, Jenkins, OpenShift and Sonar follow the same rules in the graph
and details (Sonar has no logs). Snyk shares the busy text, dimming, and
action-row rules, and differs where noted:

- **Busy text** says what kind of work runs: `fetching` is network (Git remote,
  GitHub Actions, Jenkins, OpenShift, Sonar), `reading` is local Git, `scanning` is Snyk.
  The footer names it (`GitHub fetching`, `Snyk scanning`), including auto
  refresh, and cuts the label with `…` before the key hints when space runs out.
- **Graph columns** use the same chips: fail, running, neutral (grey: cancelled,
  skipped, or unknown), pass (Snyk: four severity chips). Columns widen to fit the
  counts while the subject keeps room (Sonar: the gate's mark and a chip per
  software quality in its rating's color), dim with search, path, and ancestry like the
  Git columns. On the selected row they keep their weight and colors, as the
  branch badges do: the row's highlight marks it.
- **The node's tooltip** in the graph has a line per provider for the commit, as
  its columns show it. One that has nothing for the commit says why when it isn't
  "nothing there": `fetching…`, `failed` or `unavailable` (Snyk says `scanning…` or
  `not scanned` itself). Where the tooltip doesn't fit whole, it doesn't open: the
  node still lightens and a click still does ancestry mode.
- **Copies as JSON** (a CI run or build, Sonar's issues and analysis, Snyk's scan
  and dependencies) start with the prompt Menu → Prompts sets for each, as the
  JSON's first field, `"prompt"`.
- **Detail tabs** start with **Load commit** / **Reload commit** (Snyk: **Scan** /
  **Rescan commit**). While a provider is unavailable the row is muted and the
  cursor skips it; compact details show the reason above the tabs.
- **Expired credentials** (401) stop automatic requests (polls, watches, view
  switches); the banner ends in *Reload to retry*, and **Reload commit**, `:reload`,
  or `f` retries. Snyk runs the CLI per scan and retries with **Rescan commit**.
- **Logs** (CI jobs and OpenShift resources) share one viewer: `/` searches
  (`n` / `N` move between hits), `c` cycles the view, `w` wraps, `r` refreshes what is shown,
  `g` / `G`, space, and shift arrows scroll. A failed log shows its reason; an empty
  one says *No log output.*
- **`o`** opens the selected detail row in the browser: a CI run or job, a Jenkins build, an OpenShift
  namespace or resource (with the **Console** setting), a Snyk finding, or a Sonar analysis, issue or
  group of issues. The footer shows `o open` only
  on rows that have a page.

## Cache

All providers share one SQLite database at `~/.cache/codepulse/cache.sqlite`
on macOS/Linux or `%LOCALAPPDATA%\codepulse\Cache\cache.sqlite` on Windows.
Snapshots are isolated by provider, canonical repository path hash, and commit SHA.
Each snapshot has a generated integer ID. Cached logs are `log` artifacts in the
same database, linked to their parent snapshot. Updating a snapshot preserves
its ID and logs. Successful cached log reads and writes update the parent's
last-access time.
Configuration remains JSON at `%APPDATA%\codepulse\config.json` on Windows.
Missing environment variables fall back to the user's `AppData\Local` and
`AppData\Roaming` folders.

**Cache count** is the number of commit snapshots retained on disk, not the
number of runs, builds, jobs, resources, findings or analyses. Supported values
are 50, 100, 200, 500 and 1000. The default is 200. A settings file that still
says 10 or 20 (the older choices) reads as 200. Fetch size remains 10, 20, or 50.
Every cached commit shows when a provider loads, also below the fetch size, without
asking the server about it. Snyk has no fetch size and shows the cached scans of all
loaded commits. Showing a cached commit does not count as an access for eviction.

Least-recently-accessed snapshots leave when the limit is exceeded, along with
associated artifacts through a foreign-key cascade. Foreign keys are enabled on
every app database connection. Log writes and eviction are transactional. Log
caching is best effort and requires an existing parent snapshot. If that snapshot
is absent or has been evicted, the live log still appears but is not persisted,
and no replacement snapshot is created.

Repositories with no cache access or timer reset for 90 days are cleaned up at
startup, across all providers. The global `:cache` screen shows total cached data
sizes and cleanup dates per app, resets inactivity timers, and evicts only a
selected repository across providers after confirmation.
Inspection does not update access times. See the [cache guide](../cache.md).

Schema version 2 uses the same database path. Known development version 1 databases are reset
transactionally without importing their contents. Unknown or corrupt databases
are left untouched. Legacy JSON snapshots and log files are not migrated or
deleted. Moving a repository changes its cache identity. Space freed by
eviction goes back to the system after startup (see [the cache](../cache.md)). Database failures
are recorded in Debug and do not discard usable live provider data.

Cached data can remain visible after its remote object is deleted. Each provider
guide describes what is persisted and when live data replaces cached data.

## Errors and diagnostics

Messages go to one of two places:

- **Banner** over the graph, for problems that stop a provider from working:
  missing setup or token, authentication, timeouts, failed requests, Git errors.
  It shows a bold headline and its source (`Git` or the provider), with any
  detail in muted lines below. A Snyk scan that fails while another view is open
  shows here too, after that view's own problems, until that commit scans without
  an error. On the Dashboard every provider's failed fetch or scan shows here.
- **Tab notice**, pinned under the detail tabs, for results that work but are
  incomplete: provider warnings (OpenShift watch denied or partial inventory,
  Jenkins branch-job limit) and per-commit gaps (Snyk partial scans, Snyk projects
  without a dependency graph). It uses the same layout on a raised background.

Click a message's `✕` or run `:clear` to dismiss it; `:clear` closes both. A
closed Snyk notice returns with the next scan of that commit; a provider warning
returns when the provider reports it again. Technical request details are
kept in the Debug dialog (`:debug`) with credentials redacted. When one part of
a provider request fails, Codepulse keeps usable partial data where possible.
