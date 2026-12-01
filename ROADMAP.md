# Roadmap

What the next releases are for. A plan, not a promise: real use decides the details, and each release takes one
theme. Every provider but Git stays off by default.

## v0.22.0 — Stabilization, refactoring, a calmer Dashboard

- **Fewer colours:** only what needs attention (failed, warning, running) in colour; passed, opened and merged muted.
  A provider's colour on its badge, not on every row.
- **Fewer rows:** repeats fold into one (`✓ 10 runs`), opened with Enter; failures always show.
- **Modes** where the graph's are: `most recent`, `problems first`, `problems only` (`p` for the next), saved per
  repository. No graph column and no knots: a row reads provider, branch, event, commit, time.
- **One set of marks** for the Dashboard and the provider tabs, with one legend.
- **Snyk before a commit:** the uncommitted node scans the working tree when asked (Scan working tree), never cached,
  with what the change adds marked new against HEAD.
- **Refactoring** with more golden plays first, so `bun run demo:golden` shows that nothing changed.
- **Tests that pass on every runner, before the tag** (every release since v0.18 failed a test on Windows ARM64, only
  at the tag):
  - CI runs on `windows-11-arm` and `ubuntu-24.04-arm` too, so every pull request meets the slowest runner.
  - The Release run checks that CI passed for the tagged commit on every platform, then builds, signs and smoke-tests;
    it no longer runs the whole suite again, so one flake can't hold back a commit already checked.
  - Test helpers without timing assumptions: `settle(setup)` draws until the screen stops changing, `waitFor(condition)`
    waits up to a deadline. UI tests move onto them, from fixed sleeps (197) and a screen read after one frame; a check
    refuses new fixed sleeps, and `AGENTS.md` says why.
  - Every UI test ends with `await setup.dispose()`, then OpenTUI's native `WrongContext` error (Snyk detail tab test,
    v0.21.0 release) is checked again.
  - A flake hunt run by hand: the suite five times on `windows-11-arm`, listing every test that failed once. Empty
    before a release.

## After v0.22.0 — OpenTUI 0.9 and Solid 2

A step of its own before v0.23.0's features: the whole terminal front end runs on them (`@opentui/core` and
`@opentui/solid` 0.6.1 → 0.9, `solid-js` 1.9 → 2.0).

- Read both changelogs first: what OpenTUI's three minor versions break, whether `@opentui/solid` 0.9 needs Solid 2,
  and how Solid 2 changes what `AGENTS.md`'s Solid rules rely on (eager memos, deferred effects, `batch`).
- Upgrade on a branch of its own: `bun run demo:golden` shows every screen that changed, `bun run bench --compare`
  the speed and memory, the flake hunt the tests on Windows ARM64.
- Recheck the workarounds the newer OpenTUI may make unneeded: the `WrongContext` closing and the frame timing.
- `@types/bun` moves with Bun itself (`BUN_VERSION` in the workflows), not on its own.

## v0.23.0 — GitHub pull requests, completed (read-only)

- Review state per pull request (approved, changes requested, pending) in its tab and as a mark on its chip.
- Review comments beside the lines they are about, in the diff dialog.
- Required checks and whether it can merge, as GitHub reports them.

## v0.24.0 — Sonar provider

- A commit's quality gate and new issues, as Snyk shows its scan: SonarQube and SonarCloud.
- Analyses exist for branches and pull requests, not for every commit: a commit without one says so.
