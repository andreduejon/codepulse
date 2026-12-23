# Roadmap

What the next releases are for. A plan, not a promise: real use decides the details, and each release takes one
theme. Every provider but Git stays off by default.

## Next — 0.29.0: the core without a screen

No visible change but the new command: `demo:golden` stays the same.

- **Ready for a web front end:** what the terminal front end decides without drawing (rows and their keys, where the
  cursor lands, filters, the Dashboard's grouping, the Menu's items, legends and badges) moves out of `src/tui` into
  `src/core`, tested without a screen, so a second front end shares it. About 125 modules in `src/tui` import neither
  Solid nor OpenTUI and move with their tests.
- **The app's state in core:** the state and actions that live in a Solid context today become plain state in core
  that a front end subscribes to. The terminal reads it through a hook, as `use-data-loader.ts` adapts the data
  service. Its size is measured first: it decides how 0.29.0 is split.
- **`codepulse scan` for every provider, read only:** `--github`, `--jenkins`, `--openshift` and `--sonar` beside
  `--snyk` (a scan always names its providers, so a cron line keeps its meaning): a line per branch tip with what each
  says of it (the CI runs, the OpenShift rollout, the Sonar quality gate), and an exit code to alert on. They read what
  the servers already have, as the app does: unlike `--snyk`, they run no scanner and upload nothing.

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
- **Solid 2,** when `@opentui/solid` supports it (0.9.19 still needs Solid 1). First read how Solid 2 changes what
  `AGENTS.md`'s Solid rules rely on (eager memos, deferred effects, `batch`). Then recheck the workarounds the newer
  OpenTUI may make unneeded: the `WrongContext` closing and the frame timing.
- **Sonar:** SonarQube Cloud (its organizations), and pull request analyses (SonarQube Server names no commit for them:
  matched by the pull request's number).
- **A Sonar scan that uploads, if wanted:** running a project's scanner on a branch tip, as `codepulse scan` runs Snyk.
  Unlike Snyk's, it uploads its analysis to the shared server (the branch's gate and new code change for everyone, and
  it competes with CI's), needs a token that may execute analysis and the project's own build command. codepulse's
  first write to a server: a decision of its own, off by default.
- **Requests at once, checked on real servers:** since 0.28.0 Sonar reads four projects side by side, each asking for
  its name, branches and queue at once: up to 12 requests where there were 4. If a real server or a proxy times out
  under it, read 2 projects at a time (one number, at most 6 at once). Jenkins' full read could already ask for up to
  36 at once (6 jobs, 6 builds each), OpenShift's live list and build list 9 at startup. Sonar's first load also still
  waits for each branch's issues (about 80 ms of a project's 250): moving that after the spinner changes what the
  screen shows, so it waits for a decision.
- **`codepulse scan` without paying twice:** a lock per repository, so two overlapping runs (or a run and the app on
  the same new tip) don't both run Snyk.
- **Signing in from Git's own credentials:** a provider's token from Git's credential helper, beside a variable or a
  command.
- **GitHub's pull requests in one GraphQL query:** the two lists read today are about 20 KB a pull request (3.9 MB for
  200, 0.1 MB as one query), but they are already read side by side, so it saves bandwidth, not time. It also changes
  how a missing permission shows (GraphQL answers 200).
- **Bun 1.5, after its first patch releases:** 1.5.0 passed every check, but each codepulse took about 25 MB more
  memory (a fixed cost, the JavaScript heap the same) and it changed Windows' event loop, so 0.28.0 stayed on 1.4.5.
  Try it together with its ahead-of-time compiler (`bun compile`), which Bun says uses up to 40% less memory: measure
  both with `bun run bench --compare`, and the release binary's size and start.
