# Roadmap

What the next releases are for. A plan, not a promise: real use decides the details, and each release takes one
theme. Every provider but Git stays off by default.

## Later — a calmer Dashboard, continued

What v0.22.0 left open, after the upgrade above:

- **Narrow terminals:** two rows per event below about 50 columns for the event (commit and branch under it), and a
  narrower Branch column at 90 columns, so a scan's severity counts aren't cut.
- **Refactoring** with more golden plays first, so `bun run demo:golden` shows that nothing changed.

## v0.25.0 — Open problems on the Dashboard

- A failure that a later run of the same thing (workflow, job, pipeline, scan) on the same branch fixed drops out of
  "problems only", or shows muted with what fixed it ("fixed by #813"). Each provider says what makes two runs the
  same thing.

## v0.26.0 — GitHub pull requests, completed (read-only)

- Review state per pull request (approved, changes requested, pending) in its tab and as a mark on its chip.
- Review comments beside the lines they are about, in the diff dialog.
- Required checks and whether it can merge, as GitHub reports them.

## Later

- **Solid 2,** when `@opentui/solid` supports it (0.9.12 still needs Solid 1). First read how Solid 2 changes what
  `AGENTS.md`'s Solid rules rely on (eager memos, deferred effects, `batch`). Then recheck the workarounds the newer
  OpenTUI may make unneeded: the `WrongContext` closing and the frame timing.
- **Sonar:** SonarQube Cloud (its organizations), and pull request analyses (SonarQube Server names no commit for them:
  matched by the pull request's number).
- **Signing in from Git's own credentials:** a provider's token from Git's credential helper, beside a variable or a
  command.
- **Old Snyk scans rescanned:** a stale scan of a configured branch's tip scanned again, within the quota.
- **Performance, the plan's rest:** pull request bytes as one GraphQL query, OpenShift namespaces side by side, a
  Jenkins listing kept per job, history read past the first page in the background.
