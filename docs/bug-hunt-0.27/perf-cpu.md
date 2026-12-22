# codepulse v0.27.0 performance round: CPU focus

Measured at `HEAD` on macOS arm64, Bun 1.4.4, 200x50, on generated repositories and the demo. The machine was shared
with the other reviewers, so timings vary by about ±15% between runs. Nothing in the repository was changed.

## The bench leads

Each version's own `scripts/bench/run.ts dashboard functions`, three rounds each, from `git archive` copies:

| Lead | `106edf00` (baseline's commit) | `v0.26.2` | `HEAD` | Verdict |
|------|------|------|------|------|
| Dashboard open until events show | 66.1–67.2 ms | 65.3–65.8 ms | 66.6–67.4 ms | **Not real.** The baseline's 53.3 ms isn't reached on its own commit today: the baseline is stale, not the code slower. |
| Dashboard read, 7 days | 29.1–29.7 ms | 28.5–30.8 ms | 28.8–30.2 ms | **Not real**, same reason. |
| Dashboard open, heap added | 6.8 MB | 6.7 MB | 8.2–8.3 MB | **Real**, about +1.5 MB since v0.26.2 (process 97–98 → 101–102 MB). Cause below. |
| Switching: heap 2.9 MB, process 98.6 MB | | | | Not rechecked (memory focus). |

The heap lead's cause (`dash-heap.tsx`, objects added by opening the Dashboard on 1,000 events): v0.26.2 +110,230
objects, HEAD +134,703; of the difference Function +5,248, JSLexicalEnvironment +2,928, Array +5,451. That is
`onClick` (`src/tui/utils/click.ts:23-45`), new since v0.26.2: it makes three closures, their scope and an object for
each element it is spread on, and `src/tui/components/dashboard-view.tsx` spreads it on each row and its two badges,
for all 1,000 rows. Before, each was one `onMouseDown`. One handler on the list would take it back; that is the
memory reviewer's to weigh.

Recommendation: save a new baseline on the release machine before comparing, or the two time leads will show again.

## Idle: fine, no finding

The interactive demo in a pty, 120 s after 75 s to settle (`idle.py`, `idle-results.txt`): graph 0.07% of a core
(2 B/s of terminal output), GitHub 0.07%, Jenkins 0.06%, Snyk 0.07%, Sonar 0.07%, OpenShift 0.15% (its spinner
during a fetch), Dashboard 0.20% (26 B/s: one row drawn again after OpenShift's fetch). The first 30 s after start
1.97%: the selected subject scrolls at 5 Hz for two passes, then rests.

## Findings

### 1. A key in a big commit's file list scans every row for every row

- **Win:** measured. `j` in the file list of a commit with 5,000 files: 99.5 → 39.0 ms a key; 2,000 files: 26.6 →
  15.3 ms; 500 files: 6.1 → 4.9 ms. `findItemIndex` is 37% of all samples of the 5,000-file run. Met on a commit
  with about 1,000 files or more (a formatter run, a vendored folder, generated code, a big merge), each key while
  the cursor is in its files.
- **Where:** `src/tui/components/file-list-view.tsx:105-111` (`findItemIndex`, a scan), called per row at `:200`
  and from the mouse at `:153`. `interactiveItems` (`:68-82`) holds exactly one item per tree row, in order, so the
  answer is always the row's own index.
- **See it:** `make-files-repo.sh 5000`, then `bun filetree.tsx 5000`; `top.py prof/filetree-5000.cpuprofile`.
  `file-list-index.patch` is the change I timed.
- **Fix:** one line: `const itemIdx = () => i();` at `:200` (and `treeIdx` at `:153`), `findItemIndex` deleted.
  Risk low: the type check in the scan can't fail, since the item's type is built from the same `row.isDir`.
- **Kind:** bug (quadratic).

### 2. A big commit's file list draws every row: the details hold the app for about 0.2 ms a file

- **Win:** measured. `j` onto a commit until its files show: 318 ms at 500 files, 604 ms at 2,000, 1,240 ms at
  5,000 (1,068–1,560 across runs), about 0.2 ms a file in one go, during which no key is handled. Leaving it:
  22 / 56 / 139 ms. Every frame afterwards: 1.3 / 4.7 / 18.5 ms (at rest none is drawn, but a spinner or a scroll
  draws them). After fix 1 a key still costs 39 ms at 5,000 files: every row's `isCursored` runs again per key.
  Met on the same commits as finding 1, just by resting the cursor on them in the graph.
- **Where:** `src/tui/components/file-list-view.tsx:196-225` (`<For each={fileTreeRows()}>` with no window),
  `:98-99` and `src/tui/utils/detail-cursor.ts:14-23` (each row reads `detailCursorIndex`).
- **See it:** the same script; its first line per size.
- **Fix:** two steps. Small, low risk: a `createSelector` on `detailCursorIndex` for `isCursored`/`itemHighlightBg`,
  so a key runs two rows, not all. Medium, medium risk: draw only the rows in view, as the graph does
  (`src/tui/hooks/use-scroll-window.ts`); it touches scroll-into-view, the mouse and the golden screens. A cheaper
  variant is folders closed by default above some number of files.
- **Kind:** improvement.

### 3. The settings file is written again at every start and every repository switch

- **Win:** measured. One write under the file lock each time: 0.55–0.7 ms alone, 1.25 ms in the app;
  `backfillRepoConfig` is 7.4% of the samples of the switching profile (`withFileLock` 85, `writeJsonAtomic` 25 of
  1,219). The file gets a new inode each time, so a second window or a sync tool sees a change that isn't one. Met
  by everyone, always. Same in `v0.26.2` and `106edf00`.
- **Where:** `src/adapters/settings/config-write.ts:39-49`, `src/core/settings/provider-section.ts:100-111`
  (`missingSettings`), `src/core/settings/config.ts:389-401`. The backfill writes `"serverUrl": ""` (OpenShift,
  `src/core/openshift/definition.ts:67-76`) and `"url": ""` (Sonar). Read back, `reader.text` returns `undefined`
  for an empty string (`provider-section.ts:66`, through `readHttpsUrl`, `src/core/provider-settings.ts:42`), so
  both are "missing" again.
- **See it:** `bun backfill-check.ts`: `missingDefaults` returns
  `{"providers":{"openshift":{"serverUrl":""},"sonar":{"url":""}}}` on a file that was just backfilled, and the
  inode changes on every call.
- **Fix:** small. In `backfillRepoConfig`, skip the write when merging what is missing leaves the file's own
  entry as it is (compare against the raw file, not the parsed settings), in the check before the lock and the one
  under it. Risk low; a test that the second backfill leaves the file's inode alone covers it. Smaller still but
  visible: don't backfill a default of `""`, then a new repository's entry no longer lists the two keys.
- **Kind:** bug.

### 4. A repository switch reads and parses the settings file nine times

- **Win:** measured with a settings file of 34 repositories (43 KB): 9 reads and parses a switch (`knownRepos` 3,
  `info` 1, `load` 2, backfill 1, `display` 1, `copyPrompts` 1), 2.6–2.7 ms of a switch of about 26 ms (10%), 8.9 ms
  on the first; 5 at startup. Grows with the number of repositories. In the switching profile file I/O altogether
  (this and finding 3) is 10.7% of the samples. Met on every switch, noticeably with a few dozen repositories.
- **Where:** `src/adapters/settings/config.ts` (`readRawConfig` on every port call); `src/tui/app/repo-session.ts:94,
  96,137,141`; `src/tui/app/repo-settings.ts:54,121-127`; `src/tui/app/layout.tsx:141,172,266`
  (`props.session.knownRepos()` parses on each read; the command bar's badges read it twice a switch).
- **See it:** `settings-count.tsx` with `HOME=bench/home-big` (made by `big-config.ts`).
- **Fix:** small to medium. `knownRepos` as a memo that a switch or a save invalidates, and `reload` reading the
  file once and handing the parsed entry on. Or, in one place, the adapter keeps the parsed file by its mtime and
  size. Risk: a change by another window must still be seen, so no cache without one of those two keys.
- **Kind:** improvement.

### 5. On the Dashboard each j/k builds the side panel's tab inside the key press

- **Win:** measured on the demo's data only: a Dashboard key costs about 1.8 ms against 0.9 ms on the graph;
  `move` is 221 of 1,272 samples for 120 keys, all of it the provider tab built for the event passed
  (`openshift/events-tab.tsx`, `sonar/quality-gate-tab.tsx`, the legend, the key hints). Estimated to grow with the
  tab's content (a long run tree, many vulnerabilities). The bench doesn't show it: its Dashboard has no providers.
  Met with a held key on a Dashboard with provider events.
- **Where:** `src/tui/dashboard/use-dashboard.ts:280-285` (`move`), `src/tui/components/dashboard-detail.tsx:132-135,
  238-253` (the tab stays only while its id does; its content follows the event at once),
  `src/tui/app/dashboard-controller.tsx:237-248,324-342`.
- **See it:** `bun demo-prof.ts tour '<steps>' --size 200x50`, then
  `top.py prof/tour.cpuprofile 30 --within "move  src/tui/dashboard/use-dashboard.ts"`.
- **Fix:** small to medium. The side panel follows the cursor as the graph's details do
  (`DETAIL_DEBOUNCE_MS`, `src/core/git/commit-detail.ts:16`): a key after a rest at once, a held key only where
  it stops. Risk: tests and golden plays that read the tab right after a key.
- **Kind:** improvement.

### 6. The Dashboard's cursor is looked up by building every row's key

- **Win:** measured, small: 4.8% of a Dashboard key at 1,000 events, and it grows with the events (one string
  built per row per key). Listed only because it grows.
- **Where:** `src/tui/dashboard/use-dashboard.ts:270-274` (`rows().findIndex(row => dashboardRowKey(row) === key)`),
  `:283` (`selectable().indexOf(cursor())`).
- **See it:** `prof.sh dashKeys`, `top.py prof/dashKeys.cpuprofile`.
- **Fix:** a memo of key → index (a `Map`) beside `rows`; about 5 lines, low risk.
- **Kind:** improvement.

## Measured and fine

- A graph key 0.83–0.95 ms, a Dashboard key 1.07 ms at 1,000 events, a mouse move 0.13 ms: mostly OpenTUI's native
  frame step.
- A page of 200 commits stays 87–100 ms up to 5,200 rows. A resize at 1,200 rows 4.6 ms (59% native).
- With 5,200 rows: a search round of 30 keys 9.4 ms, ancestry on 0.2 ms, a key in it 0.16 ms.
- 2,000 branches: start 225 ms, a graph key 0.98 ms, Menu → Branches 81 ms, a key in it 0.7 ms.

## Suspicions

- The log viewer: `texts()` is an unmemoized `props.lines().map`, the wrapped rows are worked out over all lines on
  each width change, and a frame callback runs every frame (`src/tui/components/dialogs/log-viewer.tsx`); not timed.
- `getMainBranch` runs two `git rev-parse` on every Dashboard read where there is no `origin/HEAD`, uncached by
  design; each Git start holds the main thread 0.3–0.4 ms (6.8% of the switching samples).
- `DashboardInfoTab`'s `row()` scans `state.graphRows()` unmemoized (`src/tui/app/dashboard-controller.tsx:286`).
- The command bar builds a `Set` from the highlight set and scans `graphRows` for a branch's color on each read
  (`src/tui/components/command-bar.tsx:105-120`).
- `keepUnchangedRows` stringifies each new Dashboard row to compare it.

## Not reached

The log and diff viewers under load, the providers' fetch CPU, a real `r` refresh timed end to end, the switching
heap lead, a working tree with thousands of changed files (my try put 3,000 untracked files in one folder, which
Git reports as one row), Windows and Linux (where, without a watch, `git status` runs every 30 s by design).

## Scripts (all in this folder)

| File | What |
|------|------|
| `setup-bench.ts`, `bench/env.sh` | the bench's repositories and a home of their own, kept |
| `prof.tsx`, `prof.sh <scenario>` | a scenario under `bun --cpu-prof` (`dashOpen`, `dashKeys`, `graphKeys`, `mouse`, `pages`, `refresh`, `switching`, `resize`, `search`) |
| `top.py <profile> [n] [--within …]` | a profile by sample count (Bun's own table adds wait time to what ran next) |
| `demo-prof.ts` | a demo play under the profiler |
| `idle.py`, `idle-results.txt` | idle CPU and terminal output in a pty |
| `make-files-repo.sh`, `filetree.tsx`, `file-list-index.patch` | findings 1 and 2 |
| `backfill-check.ts`, `warn-check.ts` | finding 3 |
| `big-config.ts`, `settings-count.tsx` | finding 4 |
| `make-branches-repo.sh`, `branches.tsx`, `dirty.tsx` | many branches, a dirty working tree |
| `dash-heap.tsx` | the heap lead by object type |
| `src-106edf00`, `src-v0.26.2`, `src-HEAD` | the three source trees compared |
| `prof/*.cpuprofile` | the profiles |
