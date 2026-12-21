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
