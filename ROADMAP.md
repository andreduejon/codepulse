# Roadmap

What the next releases are for. A plan, not a promise: real use decides the details, and each release takes one
theme. Every provider but Git stays off by default.

## Next — 0.28.0: cleanup and speed

Nothing new to learn: the checks catch more, and the app is faster.

- **Biome 2.6.11:** it only reformats five type unions.
- **Stricter checks, no experimental rules:** Biome's `noConsole` in `src/tui` and `src/core` (a `console.log` writes
  over the screen, the command line keeps its own), TypeScript's `noImplicitReturns`, `noImplicitOverride`,
  `noFallthroughCasesInSwitch`, `noUnusedLocals` and `noUnusedParameters`. About five places to fix. Biome's nursery
  rules (`noFloatingPromises`, `useExhaustiveSwitchCases`) wait until they are stable.
- **A bare key is a bare key:** the key dispatcher matches a key without modifiers only when no Ctrl, Alt or Option
  is held, so no handler can mistake Ctrl+F for `f` again (0.27.1 fixed it in three places, the Dashboard has it
  still). One change there with a test, instead of a check in every handler.
- **The UI text rules as a check:** a test that reads the text in `src/tui` (and the help and setting explanations)
  and refuses what the rules forbid: `...` instead of `…`, a semicolon, American spellings (`color`, `canceled`,
  `-ize`), abbreviations but durations. Today only a reviewer catches them. Identifiers and colour names in code are
  left alone: only the strings a user reads count.
- **Performance from the v0.27 review** ([docs/bug-hunt-0.27](docs/bug-hunt-0.27/README.md)), measured before and
  after with `bun run bench --compare` against a baseline taken first. A change that doesn't measure faster or
  smaller is dropped. Before the core moves in 0.29.0, so the code is moved once:
  - the Dashboard: its Git reads side by side (up to half its opening time), rows without a size listener and width
    each, only the rows it needs (7 to 9 MB), an ancestry question answered without a map per branch (25 MB for a
    moment), a key that builds neither the side panel's tab nor every row's key, no reads for a provider turned off;
  - startup: `git log` before the screen is set up, three `git rev-parse` fewer (about a fifth faster);
  - the settings file written only when something changed, read once per switch, not nine times; switching back to a
    cached app without eight Git commands;
  - a provider's cached commits read and unpacked once, not twice (about twice as fast);
  - requests side by side where one waits for another for nothing: Sonar's projects and the first load's issues,
    OpenShift's warnings and a cold start's extra build request, a pull request's two fetches, Jenkins' stages and
    test report;
  - a CI log's lines parsed through a fast path (a third off a 20,000-line log), the logs of jobs visited let go
    before the dialog closes;
  - a commit's Files list drawing only the rows in view, a long history without its one-element arrays.
- **The Dashboard in a narrow terminal:** two rows per event below about 50 columns for the event (commit and branch
  under it). At 80 columns, hiding a provider moves the filter badge and cuts the repository's name to `…`: shorter
  mode labels, or the filter somewhere else. A partial Snyk scan's `?` on an event is explained under the mouse, as
  it is in the graph.

## 0.29.0 — the core without a screen, and scans from the command line

No visible change but the new command: `demo:golden` stays the same.

- **Ready for a web front end:** what the terminal front end decides without drawing (rows and their keys, where the
  cursor lands, filters, the Dashboard's grouping, the Menu's items, legends and badges) moves out of `src/tui` into
  `src/core`, tested without a screen, so a second front end shares it. About 125 modules in `src/tui` import neither
  Solid nor OpenTUI and move with their tests.
- **The app's state in core:** the state and actions that live in a Solid context today become plain state in core
  that a front end subscribes to. The terminal reads it through a hook, as `use-data-loader.ts` adapts the data
  service. Its size is measured first: it decides how 0.29.0 is split.
- **Scans without opening codepulse:** `codepulse scan [repo] [--branch …]` for cron, `launchd` or Task Scheduler,
  the first part of codepulse that runs without a screen, built on the same core and adapters. It scans each branch
  tip that has no cached scan into the same cache, so codepulse shows it at once when it opens, prints one line per
  branch and exits 0 when clean, 1 with findings and 2 when a scan fails. The default branches are the ones set for
  automatic Snyk scans, `--fetch` fetches first. A token comes from a command that asks for nothing, as cron's
  environment has no shell variables. Later, if wanted: warming the other providers' caches the same way.

## 0.30.0 — the Dashboard in a browser, read-only

- **`codepulse serve [repo]`** starts a local server (bound to `127.0.0.1`, a token in the address it prints) that
  serves the Dashboard to a browser and pushes its changes over a WebSocket.
- **Two new layers:** the server runs core and pushes its state out as the terminal draws it, so it is a front end
  (`src/server`), not an adapter. The browser's code is another (`src/web`). Both import core only, and the layer
  table and `src/layers.test.ts` gain a row each.
- **Solid in the browser:** already a dependency, the same Solid rules apply, Bun bundles it. No new dependency.

## Later

- **The rest of the web front end:** the graph and the providers' tabs, after the Dashboard.
- **GitHub pull requests, completed (read-only):** review state per pull request (approved, changes requested,
  pending) in its tab and as a mark on its chip, review comments beside the lines they are about in the diff dialog,
  required checks and whether it can merge, as GitHub reports them.
- **Solid 2,** when `@opentui/solid` supports it (0.9.12 still needs Solid 1). First read how Solid 2 changes what
  `AGENTS.md`'s Solid rules rely on (eager memos, deferred effects, `batch`). Then recheck the workarounds the newer
  OpenTUI may make unneeded: the `WrongContext` closing and the frame timing.
- **Sonar:** SonarQube Cloud (its organizations), and pull request analyses (SonarQube Server names no commit for them:
  matched by the pull request's number).
- **Sonar's requests at once, checked on a real server:** since 0.28.0 four projects are read side by side, each
  asking for its name, branches and queue at once: up to 12 requests where there were 4. If a real server or a proxy
  times out under it, read 2 projects at a time (one number, at most 6 at once). The first load also still waits for
  each branch's issues (about 80 ms of a project's 250): moving that after the spinner changes what the screen shows,
  so it waits for a decision.
- **Signing in from Git's own credentials:** a provider's token from Git's credential helper, beside a variable or a
  command.
- **Performance, the plan's rest:** pull request bytes as one GraphQL query, OpenShift namespaces side by side, a
  Jenkins listing kept per job, history read past the first page in the background.
- **Bun 1.5, after its first patch releases:** 1.5.0 passed every check, but each codepulse took about 25 MB more
  memory (a fixed cost, the JavaScript heap the same) and it changed Windows' event loop, so 0.28.0 stayed on 1.4.5.
  Try it together with its ahead-of-time compiler (`bun compile`), which Bun says uses up to 40% less memory: measure
  both with `bun run bench --compare`, and the release binary's size and start.
