# Roadmap

What the next releases are for. A plan, not a promise: real use decides the details, and each release takes one
theme. Every provider but Git stays off by default.

## Later — a calmer Dashboard, continued

What v0.22.0 left open, after the upgrade above:

- **Narrow terminals:** two rows per event below about 50 columns for the event (commit and branch under it), and a
  narrower Branch column at 90 columns, so a scan's severity counts aren't cut.
- **Refactoring** with more golden plays first, so `bun run demo:golden` shows that nothing changed.

## v0.24.0 — First run and signing in

A new user, or a new repository, gets a guide, and a company that allows no personal tokens can still use the
providers. In this order:

1. **The Dashboard's keys:** `/` filters the Dashboard's events (it does nothing now, so typed letters run keys: `p`
   changes the saved mode, `m` opens the Menu), and shift+tab moves back, not forward.
2. **Old Snyk scans:** a scan older than a setting (1, 3, 5, 7, 10 or 14 days, 7 by default) shows its age in yellow,
   and a clean one loses its green ✓ on the Dashboard: new vulnerabilities may have been published since. Found counts
   keep their colours. Under the mouse, a stale scan says its age. Rescans come later, and only for the configured
   branches' tips.
3. **Signing in without a personal token:** where a company allows no personal tokens, a provider takes its token from
   a command (`gh auth token`, `oc whoami --show-token`) or from Git's own credentials, asked at start and again after a
   401, never stored.
4. **Onboarding:** a repository opened for the first time shows a short introduction, then each provider with what it
   shows, what it needs (a token, a command, a URL) and a switch to turn it on there. Values already set for another
   repository (a server's URL, a token's variable or command, jobs) can be taken over from it, so a new repository of
   a known group or server isn't set up again. It can be opened again from the Menu.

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
- **Performance, the plan's rest:** pull request bytes as one GraphQL query, OpenShift namespaces side by side, a
  Jenkins listing kept per job, history read past the first page in the background.
