# Roadmap

What the next releases are for. A plan, not a promise: real use decides the details, and each release takes one
theme. Every provider but Git stays off by default.

## Later — a calmer Dashboard, continued

What v0.22.0 left open, after the upgrade above:

- **Narrow terminals:** two rows per event below about 50 columns for the event (commit and branch under it), and a
  narrower Branch column at 90 columns, so a scan's severity counts aren't cut.
- **Refactoring** with more golden plays first, so `bun run demo:golden` shows that nothing changed.

## v0.24.0 — GitHub pull requests, completed (read-only)

- Review state per pull request (approved, changes requested, pending) in its tab and as a mark on its chip.
- Review comments beside the lines they are about, in the diff dialog.
- Required checks and whether it can merge, as GitHub reports them.

## Later

- **Solid 2,** when `@opentui/solid` supports it (0.9.12 still needs Solid 1). First read how Solid 2 changes what
  `AGENTS.md`'s Solid rules rely on (eager memos, deferred effects, `batch`). Then recheck the workarounds the newer
  OpenTUI may make unneeded: the `WrongContext` closing and the frame timing.
- **Sonar:** SonarQube Cloud (its organizations), and pull request analyses (SonarQube Server names no commit for them:
  matched by the pull request's number).
- **Old Snyk scans:** a scan older than a setting (1, 3, 5, 7, 10 or 14 days, 7 by default) shows its age in yellow,
  and a clean one loses its green ✓ on the Dashboard: new vulnerabilities may have been published since. Found counts
  keep their colours. Rescans, later still, only for the configured branches' tips.
- **Signing in without a personal token:** where a company allows no personal tokens, a provider takes its token from
  a command (`gh auth token`, `oc whoami --show-token`) or from Git's own credentials, asked at start and again after a
  401, never stored.
- **Performance, the plan's rest:** pull request bytes as one GraphQL query, OpenShift namespaces side by side, a
  Jenkins listing kept per job, history read past the first page in the background.
