# Roadmap

What the next releases are for. A plan, not a promise: real use decides the details, and each release takes one
theme. Every provider but Git stays off by default.

## After v0.22.0 — OpenTUI 0.9 and Solid 2

A step of its own before v0.23.0's features: the whole terminal front end runs on them (`@opentui/core` and
`@opentui/solid` 0.6.1 → 0.9, `solid-js` 1.9 → 2.0).

- Read both changelogs first: what OpenTUI's three minor versions break, whether `@opentui/solid` 0.9 needs Solid 2,
  and how Solid 2 changes what `AGENTS.md`'s Solid rules rely on (eager memos, deferred effects, `batch`).
- Upgrade on a branch of its own: `bun run demo:golden` shows every screen that changed, `bun run bench --compare`
  the speed and memory, the flake hunt the tests on Windows ARM64.
- Recheck the workarounds the newer OpenTUI may make unneeded: the `WrongContext` closing and the frame timing.
- `@types/bun` moves with Bun itself (`BUN_VERSION` in the workflows), not on its own.

## Later — a calmer Dashboard, continued

What v0.22.0 left open, after the upgrade above:

- **Fewer colours:** passed, opened and merged events muted; only what needs attention (failed, warning, running) in
  colour.
- **Fewer rows:** repeats fold into one (`✓ 10 runs`), opened with Enter; failures always show.
- **One set of marks** for the Dashboard and the provider tabs, with one legend.
- **Narrow terminals:** two rows per event below about 50 columns for the event (commit and branch under it), and a
  narrower Branch column at 90 columns, so a scan's severity counts aren't cut.
- **Refactoring** with more golden plays first, so `bun run demo:golden` shows that nothing changed.

## v0.23.0 — GitHub pull requests, completed (read-only)

- Review state per pull request (approved, changes requested, pending) in its tab and as a mark on its chip.
- Review comments beside the lines they are about, in the diff dialog.
- Required checks and whether it can merge, as GitHub reports them.

## v0.24.0 — Sonar provider

- A commit's quality gate and new issues, as Snyk shows its scan: SonarQube and SonarCloud.
- Analyses exist for branches and pull requests, not for every commit: a commit without one says so.
