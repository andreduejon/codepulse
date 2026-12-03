# Roadmap

What the next releases are for. A plan, not a promise: real use decides the details, and each release takes one
theme. Every provider but Git stays off by default.

## v0.23.0 — OpenTUI 0.9; Solid 2 when OpenTUI supports it

The whole terminal front end runs on them.

- Done: `@opentui/core` and `@opentui/solid` 0.6.1 → 0.9.12, `solid-js` 1.9.12 → 1.9.20 (OpenTUI's Solid bindings need
  1.9.16 or later). What broke: a text's padding now paints (the graph had a `paddingLeft` that did nothing), and a
  scrollbox's viewport is no longer an element of its own, so a handler stopping the wheel sits on the content's box.
- Solid 2 waits: `@opentui/solid` 0.9.12 still needs Solid 1. When it moves, read how Solid 2 changes what
  `AGENTS.md`'s Solid rules rely on (eager memos, deferred effects, `batch`).
- Before the release: the flake hunt on the branch, then recheck the workarounds the newer OpenTUI may make unneeded
  (the `WrongContext` closing, the frame timing).
- Done: Bun 1.4.3 → 1.4.5 with `@types/bun` (`BUN_VERSION` in the workflows).

## Later — a calmer Dashboard, continued

What v0.22.0 left open, after the upgrade above:

- **Narrow terminals:** two rows per event below about 50 columns for the event (commit and branch under it), and a
  narrower Branch column at 90 columns, so a scan's severity counts aren't cut.
- **Refactoring** with more golden plays first, so `bun run demo:golden` shows that nothing changed.

## v0.23.0 — Sonar provider

- Done: SonarQube Server's analyses on their commits (the quality gate, the four ratings, coverage, what changed since
  the branch's analysis before), a branch's open issues, and scans still waiting in Sonar's queue.
- Later: SonarQube Cloud (its organizations), and pull request analyses (SonarQube Server names no commit for them:
  matched by the pull request's number).

## v0.24.0 — GitHub pull requests, completed (read-only)

- Review state per pull request (approved, changes requested, pending) in its tab and as a mark on its chip.
- Review comments beside the lines they are about, in the diff dialog.
- Required checks and whether it can merge, as GitHub reports them.
