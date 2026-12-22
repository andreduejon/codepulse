# Bug hunt

After each minor release (`vX.Y.0`), three reviewers hunt bugs in it, and one to three patch releases (`vX.Y.1`,
`vX.Y.2`, …) fix what they find. A patch release adds nothing: no features, no refactoring, every fix with a test.
Features wait on the next minor release's feature branch until the last patch release is out.

A minor release changes a lot, and reviews find most bugs in what has just changed. The tests and the demo's kept
screens pass by then, so the hunt looks for what they don't cover: states between two loads, a key pressed while
something loads, a provider failing half way, small terminals, Windows paths and line endings, odd repository names,
empty and huge lists, a setting changed while the app runs, closing while work is in flight.

## Rounds

The app is split into three areas. Each reviewer (a different model: GPT, Fable and Gemini so far) hunts every area,
one round at a time, so nine rounds in all, three running at once:

| Area | What | Rounds |
|------|------|--------|
| A | The Git side and the shell around it: graph, commit details, the diff and blame dialog, the log viewer, branches, stashes, the working tree, the Menu, the guided setup, settings, themes, keys, the command bar, the project selector, startup and shutdown, the cache screen | GPT 1, Gemini 2, Fable 3 |
| B | CI and the Dashboard: GitHub Actions, Jenkins, pull requests, the run tree, Copy run as JSON, the Logs dialog, the Dashboard's events, grouping and "fixed by", auto refresh, each provider's requests, paging, retries and errors | Fable 1, GPT 2, Gemini 3 |
| C | Snyk, Sonar, OpenShift, the SQLite cache and its contention, processes the app starts and stops, Windows and macOS specifics | Gemini 1, Fable 2, GPT 3 |

When a reviewer finishes a round, it starts its next area. A round's task names its area by letter. Rotating means a bug
one model misses in an area gets two more looks, and a bug two reviewers find on their own is more likely real.

## The brief

Each round gets the same brief, with its area. It says:

- **The job:** bugs a user can meet, each shown to be real. No ratings, architecture, style or refactoring ideas.
- **Read first:** `AGENTS.md`, then `CHANGELOG.md` for what each part is meant to do.
- **Try** each part at 80x24 and 80x20 as well as a large size.
- **At most 15 findings,** most severe first, each with:
  - a title;
  - a severity from 1 to 10 (10 data loss, a crash or a wrong result a user would act on; 7–9 a real bug met in normal
    use; 4–6 an edge case a user notices; 1–3 polish);
  - where it is (file:line);
  - how to see it (a demo play, a test, or the path through the code with its values);
  - what happens and what should;
  - the fix and its size;
  - how sure: confirmed in the demo, by a test or in code. What couldn't be confirmed is left out.
- **Then** at most five suspicions, one line each, and the part of the area not reached.
- **Leave out** what the feature branch has fixed, what the CHANGELOG calls intended, and what was decided against.
  The brief lists those decisions.
- **Rules:**
  - read-only: no edit, commit, push, stash or checkout, temporary files in the reviewer's own folder;
  - no real servers, the demo only;
  - no `~/.cache/codepulse` or `~/.config/codepulse`;
  - no build and no bench;
  - single test files only, as reviewers share the machine;
  - no command that prints or reads a credential;
  - the project's UI text rules count as bugs (no abbreviations but durations, no semicolons, British spelling, one
    `…`, key hints within their panel, no jumping layout, every legend mark).

The reviewers' reports stay outside the repository (a scratch folder), with any test a reviewer wrote as evidence. The
merged list goes into the repository (`docs/bug-hunt-X.Y/`) as soon as it is written: a scratch folder can be emptied
before the last patch release.

## Merge and split

The nine reports merge into one list, one line per bug, each with an ID by area (`G` the Git side, `U` shared UI, `C`
CI and the Dashboard, `S` Snyk, Sonar and OpenShift), a severity and who reported it. Bugs found by two or more
reviewers come first.

- **`vX.Y.1`:** what two or more reviewers found, and anything of severity 5 or more.
- **`vX.Y.2`:** the rest, and what `vX.Y.1` moved on (a fix that turned out bigger than a patch).
- **`vX.Y.3`,** if at all: what real use finds after that.

## Fixing

- Each fix starts with a test that fails on `vX.Y.0`. A worktree at the tag
  (`git worktree add <folder> vX.Y.0`) runs the new test files: copy them in, run them, see them fail, then put the
  worktree back (`git -C <folder> checkout .`). A finding that no test or demo play can show is not fixed.
- Fixes go in groups by area, one commit per group, each after the full checks: `bun run check`,
  `bun run check:types`, `bun run test` and `bun run demo:golden`.
- The patch release follows [RELEASING.md](RELEASING.md) like any other, the flake hunt included. A test that a fix
  added and the flake hunt lists is fixed there: a new test's flake is often a real race it found.
- The CHANGELOG lists the fixes under `### Fixed` as its other sections do: one list, the most severe first, one fix
  per line. Each line says what happens now in the user's words, then what happened before (`Before, …`). It says
  what moved on to the next patch release.
