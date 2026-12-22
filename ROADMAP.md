# Roadmap

What the next releases are for. A plan, not a promise: real use decides the details, and each release takes one
theme. Every provider but Git stays off by default.

## Next — GitHub pull requests, completed (read-only)

- Review state per pull request (approved, changes requested, pending) in its tab and as a mark on its chip.
- Review comments beside the lines they are about, in the diff dialog.
- Required checks and whether it can merge, as GitHub reports them.

## Later

- **The Dashboard in a narrow terminal:** two rows per event below about 50 columns for the event (commit and branch
  under it).
- **Solid 2,** when `@opentui/solid` supports it (0.9.12 still needs Solid 1). First read how Solid 2 changes what
  `AGENTS.md`'s Solid rules rely on (eager memos, deferred effects, `batch`). Then recheck the workarounds the newer
  OpenTUI may make unneeded: the `WrongContext` closing and the frame timing.
- **Sonar:** SonarQube Cloud (its organizations), and pull request analyses (SonarQube Server names no commit for them:
  matched by the pull request's number).
- **Signing in from Git's own credentials:** a provider's token from Git's credential helper, beside a variable or a
  command.
- **Performance, the plan's rest:** pull request bytes as one GraphQL query, OpenShift namespaces side by side, a
  Jenkins listing kept per job, history read past the first page in the background.
- **Scans without opening codepulse:** `codepulse scan [repo] [--branch …]` for cron, `launchd` or Task Scheduler.
  It scans each branch tip that has no cached scan into the same cache, so codepulse shows it at once when it opens,
  prints one line per branch and exits 0 when clean, 1 with findings and 2 when a scan fails. The default branches are
  the ones set for automatic Snyk scans, `--fetch` fetches first. A token comes from a command that asks for nothing,
  as cron's environment has no shell variables. Later, if wanted: warming the other providers' caches the same way.
- **Ready for a web front end:** what the terminal front end decides without drawing (rows and their keys, where the
  cursor lands, filters, the Dashboard's grouping, the Menu's items) moves out of `src/tui` into `src/core`, tested
  without a screen, so a second front end shares it. No visible change: `demo:golden` stays the same.
- **A web front end, read-only first:** `codepulse serve [repo]` starts a local server (bound to `127.0.0.1`, a token
  in the address it prints) that serves the Dashboard to a browser and pushes its changes over a WebSocket. Core and
  the adapters are shared with the terminal, the server is an adapter of its own. The graph and the providers' tabs
  come after the Dashboard.
- **The UI text rules as a check:** a test that reads the text in `src/tui` (and the help and setting explanations)
  and refuses what the rules forbid: `...` instead of `…`, a semicolon, American spellings (`color`, `canceled`,
  `-ize`), abbreviations but durations. Today only a reviewer catches them. Identifiers and colour names in code are
  left alone: only the strings a user reads count.
- **Stricter checks, no experimental rules:** Biome's `noConsole` in `src/tui` and `src/core` (a `console.log` writes
  over the screen, the command line keeps its own), TypeScript's `noImplicitReturns`, `noImplicitOverride`,
  `noFallthroughCasesInSwitch`, `noUnusedLocals` and `noUnusedParameters`. About five places to fix. Biome's nursery
  rules (`noFloatingPromises`, `useExhaustiveSwitchCases`) wait until they are stable.
- **A bare key is a bare key:** the key dispatcher matches a key without modifiers only when no Ctrl, Alt or Option
  is held, so no handler can mistake Ctrl+F for `f` again (0.27.1 fixed it in three places, the Dashboard has it
  still). One change there with a test, instead of a check in every handler.
