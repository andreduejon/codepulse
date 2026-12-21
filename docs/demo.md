# Demo

`bun run demo` starts codepulse on throwaway repositories with made-up GitHub Actions, Jenkins, OpenShift, Snyk and Sonar
data. It needs a source checkout, Bun and Git, and no accounts. Nothing reaches the network, and your own config,
cache and Git settings stay untouched: everything the demo writes goes into a fresh folder in the system temp
directory, which is removed when it ends. The one exception is on Windows, where the fake tools are compiled once
and kept in `node_modules/.cache/codepulse-demo`.

It is for development: to look at a screen without a real server, and to check a UI change headless.

```sh
bun run demo                                   # interactive, in your terminal
bun run demo --play 'j j enter tab shot'       # headless: play keys, print the screen as text
bun run demo --help                            # options and steps
```

## Options

| Option | Mode | What it does |
|--------|------|--------------|
| `--play "STEPS"` | headless | Plays the steps, prints the screens, exits. Without it the demo is interactive. |
| `--size WxH` | headless | Screen size, default `160x45`, up to `1000x1000`. The interactive demo uses your terminal's size. |
| `--github MODE` | both | `default`, `empty`, `off`, or `error:401`, `error:rate-limit`, `error:offline`, `error:timeout`, `error:no-token` |
| `--jenkins MODE` | both | `default`, `empty`, `off`, or `error:401`, `error:offline`, `error:timeout`, `error:no-token` |
| `--openshift MODE` | both | `default`, `empty`, `off`, or `error:401`, `error:offline`, `error:timeout`, `error:partial`, `error:watch-denied`, `error:events`, `error:no-token` |
| `--snyk MODE` | both | `default`, `empty`, `off`, or `error:no-token`, `error:partial`, `error:no-cli` |
| `--sonar MODE` | both | `default`, `empty`, `off`, or `error:401`, `error:offline`, `error:timeout`, `error:no-token` |
| `--setup` | both | Starts on a repository the config does not know yet: the guided setup. |
| `--dirty` | both | shop has uncommitted changes: axios pinned back to a version with an advisory in `package.json`, an edited and a new file. For the uncommitted node and Snyk's **Scan working tree**. |
| `--live [SECONDS]` | interactive | The world moves on every SECONDS (default 60, up to 86400). See [Phases](#phases). |
| `--latency MS` | both | Fake server delay in milliseconds, default 150, up to 60000. Raise it to look at loading states. |
| `--theme NAME` | both | Starts with that theme. |
| `--colors` | headless | Shots name each color by its theme key: `«severityHigh:3 high»` for text, `«/backgroundElement:…»` for a background, `«fg/bg:…»` for both. The screen's own background and the theme's `foreground` and `background` stay plain. One color can be several keys (`«error\|severityCritical\|diffRemoved:…»`); a color no key has is its hex. |
| `--keep` | both | Keeps the demo folder (repositories, config, cache, `requests.log`) and prints where it is. |

Provider modes:

- `default`: the normal world.
- `empty`: connected, but nothing to show (no runs, no builds, no resources, no findings).
- `off`: turned off in the config.
- `error:KIND`: every request fails that way. `timeout` takes as long as the app waits: 20 seconds a request, and it
  tries once more, so about 40 seconds a fetch. Waits allow two minutes with it.
  `partial` fails one part (shop-prod's lists, or Snyk's `admin` project); `watch-denied` lets OpenShift list but
  not watch; `events` fails a resource's own events while the namespace's list answers (its dialog shows the saved
  warnings).

Seconds are whole numbers (`--live 30`); `--latency` and the `sleep:` step take milliseconds.

## Headless (`--play`)

The app runs in OpenTUI's test renderer, the one the tests use, and boots the way `codepulse` does. Each step runs
when the screen has settled after the one before. `shot` prints the screen under a header:

```
=== shot 2: jenkins (160x45) ===
```

When a step fails, the play prints `=== failed at step N (STEP): why (WxH) ===` and the screen at that moment, and
exits with `1`. A wrong option or step exits with `2` before anything starts.

Steps are separated by spaces or new lines. Quote text with spaces: `wait:"full log"`.

| Step | What it does |
|------|--------------|
| `j` `/` `G` `tab` `enter` `esc` `space` `backspace` | A key. Names: `up` `down` `left` `right` `home` `end` `pageup` `pagedown` `delete` `f1`…`f12`. |
| `shift+tab` `ctrl+d` `alt+x` | A key with modifiers. |
| `down*3` | A key three times (up to 1000). |
| `type:TEXT` | Types text, for search, filters and settings fields. |
| `wait:TEXT` / `gone:TEXT` | Waits until the text shows, or is gone. Fails after 30 seconds (two minutes with an `error:timeout` provider). |
| `expect:TEXT` / `absent:TEXT` | Fails unless the text is on screen, or unless it is not, now. After a `wait:` for one text, `wait:` for the next too: a detail can show a frame after its row (on a slow runner). |
| `shot` / `shot:NAME` | Prints the screen. Without any shot, the play prints the last screen. |
| `size:WxH` | Resizes, for minimum widths and compact layouts. |
| `advance` | Moves the world to its next phase. |
| `later:8d` / `later:3h` / `later:30m` | Moves the clock on at once, without waiting: what an age says days later (a stale Snyk scan). What the app draws next reads the new time. |
| `click:TEXT` / `click:TEXT#2` / `click:X,Y` | Clicks the middle of the first (or second, up to the 1000th) place the text shows, or a cell (from `0,0`). A `#` inside quotes is part of the text: `click:"CI #812"`. |
| `dblclick:TEXT` | Double-clicks it: two clicks at once, as `click:` points at it. Two `click:` steps are never one, as each step waits for the screen to settle. |
| `drag:TEXT` / `drag:X,Y>X,Y` | Drags over the text, from its first column to its last, or from one cell to the other: what is dragged over is copied as the mouse is let go. |
| `hover:TEXT` | Moves the mouse over the text. |
| `scroll:down*5@TEXT` | Scrolls the wheel over the text, or over the middle of the screen without `@`. |
| `sleep:MS` | Waits a fixed time, for things on a timer (up to 600000), and moves the clock on by that time. |

The same play prints the same screens every run: the commits and the app's clock start at a fixed moment
(2 March 2026, 09:30 UTC), and the clock stands still however long the run takes, so a slow machine shows the
same ages. Only `sleep:` (by exactly its time) and `later:` move it. Dates are shown in UTC, and long text in the selected row
stays still instead of scrolling sideways. So comparing before and after a change shows only what the change did:

```sh
bun run demo --play "$(cat play.txt)" > before.txt
# change the code
bun run demo --play "$(cat play.txt)" > after.txt
diff before.txt after.txt
```

### Golden plays

`bun run demo:golden` plays a fixed set of plays (`scripts/demo/golden.ts`) covering the graph, the details, the
provider tabs, logs, the Dashboard, dialogs, highlights, errors, switching repositories and colors, and compares
their screens with the ones kept in `scripts/demo/golden/`. A changed screen shows line by line, `-` as kept and `+`
as printed now, and the run exits with 1. A refactoring should leave every screen as it was. After a change to the
UI, `bun run demo:golden --update` writes the new screens, and their diff in the commit shows what changed.
`bun run demo:golden dashboard` plays only those whose name contains `dashboard`.

## The world

Three repositories in the group `demo`: **shop**, which the demo opens, **shop-web** (`shift →`), with GitHub and
Snyk only, and **customer-notification-service**, Git only, whose long name the project row has to fit. shop's
`origin` is `git@github.com:demo/shop.git`, served from a local copy, so `f` fetches offline.

For `ctrl+f`: in shop, `release/1.x` is behind its remote and moves. In shop-web, `main` is behind `origin/main` (a
pull request merged on GitHub) while `README.md` has changes, and `dev` has a commit on each side, so both stay and the
message says why.

The newest commits carry the provider data:

| Commit | Shows |
|--------|-------|
| `export request metrics` (dev) | GitHub run running, Deploy preview queued. Jenkins build running. shop-dev rolling out, one pod still pulling. |
| `add a health endpoint` | GitHub run cancelled. Jenkins build aborted. |
| `docs: rewrite the README …` (main, tag, stash) | GitHub green, deploy run with a long name. Jenkins parallel stages. Live in shop-prod, events forbidden there. |
| `retry policy types` (feature branch) | GitHub lint failure with a long annotation. Jenkins unstable. Snyk scan fails. |
| `retry failed payments …` | GitHub re-run (attempt 2) with annotations, a skipped job. Jenkins failed tests. Crash loop, OOM and eviction in shop-test. Snyk: a new package, an override that can go. |
| `round discounts to cents` | GitHub nightly run timed out. Jenkins build without a test report. |

GitHub names each run's branch and OpenShift each build's Git ref, so the Dashboard's Branch column comes from them.
Snyk scans the branch tips by itself once a repository loads; other commits wait for **Scan commit**. Its findings and dependency tree come
from each commit's `package.json` files (the root project and `admin/`). Jenkins lists more branch jobs than it
reads, so its view notes the limit.

`o` and copy do not reach your browser or clipboard: the demo has its own `open`, `pbcopy` and the others, which
write what they got to `outside.log` in the demo folder (`--keep` keeps it).

### The graph

shop has 86 commits over twelve days, built to show every shape the graph has to draw
(`scripts/demo/repositories.ts`):

- Eleven Renovate pull requests (`renovate/*`, local only) out of one commit, crossed by two long-lived lanes: 14
  lanes at the widest, more than the 12 the graph shows, so it scrolls sideways (`◀` and `▶` mark the hidden side).
- Merges of every kind: pull request merges, `main` merged into feature branches, stacked branches
  (`feature/checkout-ui` merged into `feature/checkout-api`, then into `main`), a criss-cross (`feature/inventory`
  and `feature/pricing` merge each other), and an octopus merge of four `deps/*` branches.
- Three roots: `main`, the `gh-pages` branch, and legacy deploy scripts merged in as an unrelated history.
- A release branch with tags (`v1.4.0` … `v1.4.2`), a hotfix merged into it and into `main`, and a backport.
- A change and its revert, six branches out of one commit merged back in a different order, and open branches:
  local-only (`feature/dark-mode`, `experiment/graph-layout`), remote-only (`origin/feature/metrics-dashboard`),
  and behind its remote (`release/1.x`).

`scripts/demo/graph.test.ts` draws it with the app's renderer and checks that every line meets another line or a
commit.

### Files and logs

The commits edit a small TypeScript shop (`scripts/demo/codebase.ts`), so diffs have hunks with context in the
middle of files, and commit messages have bodies. Among them, one of each kind of diff:

| Commit | File | Shows |
|--------|------|-------|
| `docs: rewrite the README …` | `README.md` | A rewrite: several hunks |
| `feat(search): index product names` | `data/products.csv` | 6,001 lines, past the 5,000 the diff shows |
| `feat(theme): dark mode` | `assets/logo.png` | A binary file changed |
| `feat(metrics): sales dashboard` | `public/vendor/chart.min.js` | One line of 20,000 characters |
| `chore: make the deploy scripts portable` | `deploy/deploy.sh`, `deploy/install.bat` | Made executable; a file deleted |
| `chore: import the legacy deploy scripts` | `deploy/install.bat` | Windows line endings |
| `chore(lint): move to ESLint 9` | `.eslintrc.json`, `eslint.config.js` | A rename (a delete and an add) |

The logs are as long and noisy as real ones (`scripts/demo/logs.ts`): GitHub job logs from runner setup to cleanup
(about 460 lines for a test job: checkout, install, every test, failures with their source and stack, coverage),
with GitHub's timestamps and byte order mark; Jenkins consoles with Git, Gradle and every JUnit test (the Unit tests
stage is about 1,270 lines); Spring Boot pod logs, one crashing with a long `Caused by` chain; and OpenShift build
logs. Everything comes from seeded randomness, so it is the same every run.

### Phases

`--live` and the `advance` step move the world on, twice:

1. The running work finishes: the GitHub run on `export request metrics` passes and its deploy starts, the Jenkins
   build fails two tests, and the shop-dev rollout fails to pull its image.
2. A new commit lands on `origin/dev`, with a queued GitHub run and a running Jenkins build.

Only the servers change; the app finds out the way it would for real. OpenShift shows the failed rollout at once,
through its watch. GitHub and Jenkins show their results on their next refresh (`r`, `f`, or auto refresh). Git
shows the new commit on the next fetch (`f`; with `--live`, auto fetch runs every 30 seconds).

## How it works

Everything lives in `scripts/demo/`:

| File | Role |
|------|------|
| `run.ts` | The launcher: reads the options, builds the folder, starts the app, removes the folder. |
| `world.ts` | The folder: the repositories and their remotes, the config, the fake tools, and the app's environment (home, config, cache and temp all inside the folder, on every OS). |
| `repositories.ts`, `history.ts` | The repositories' histories, and the importer that builds them in one `git fast-import`. |
| `codebase.ts`, `logs.ts`, `random.ts` | The shop's files, the CI and cluster logs, and the seeded randomness they use. |
| `scenario.ts` | The made-up GitHub, Jenkins and OpenShift data, per phase. |
| `packages.ts` | The npm world: each commit's `package.json`, the dependency graphs, the findings, the registry. |
| `fake-fetch.ts` | Preloaded into the app: answers GitHub, Jenkins, OpenShift and Sonar requests as the real servers do (github.com has no `WorkflowRun.jobs`, Jenkins lists each branch job's last build) and logs them to `requests.log`. |
| `network-budget.ts` | Runs each provider's service against the fakes and counts its requests per stage: `network-budget.test.ts` holds them to a budget. |
| `fake-cli.ts` | The `snyk`, `npm` and `pnpm` on the app's PATH, and the browser and clipboard commands (compiled into one executable on Windows, cached in `node_modules/.cache/codepulse-demo`). |
| `fake-ssh.ts` | Lets `git fetch` reach the local remotes. |
| `play.ts`, `player.tsx`, `steps.ts`, `clock.ts` | The headless mode: steps, the test renderer, the fixed clock. |
| `golden.ts`, `golden/` | The golden plays and the screens they keep. |

To show a new state, add it to `scenario.ts` (or `packages.ts`) on a commit that has room for it, and list it in
the table above.
