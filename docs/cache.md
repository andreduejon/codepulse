# Provider cache

Codepulse caches provider snapshots and associated logs in one SQLite database.
Configuration and themes remain JSON. Git repository files are not changed by
cache management.

| Platform | Database |
|----------|----------|
| macOS / Linux | `~/.cache/codepulse/cache.sqlite` |
| Windows | `%LOCALAPPDATA%\codepulse\Cache\cache.sqlite` |

SQLite working files may appear beside the database. **Recent changes**
(`cache.sqlite-wal`) holds committed changes not yet copied into the main database.
**Shared access** (`cache.sqlite-shm`) coordinates readers and writers.
These files consume additional disk space but are not separate rows in the UI.
SQLite manages them. Do not delete them while Codepulse is running. The recent
changes file is cut back to 4 MB once its changes are in the database.

Beside the database, the `dashboard-seen` folder keeps when each repository's
Dashboard was last left, for its "since you last looked" line: one small JSON
file per repository (`<sha256 of its real path>.json`), readable by you only,
replaced whole under a lock file beside it, keeping the newest event and the
latest leave time of what is there and what is written, so a window left with
older events never moves another's line back. A time dated more than five
minutes ahead of the clock (a commit from a machine with a wrong clock) is saved
as the time of leaving, so it can't hide every later event, and such an event
isn't new on each visit until its time comes: it is new only once it is no more
than five minutes ahead.
Deleting the folder only removes the lines until the Dashboards are left again.
Cache eviction leaves it alone.

Each snapshot and log is stored compressed (zstd) with a checksum: a Snyk scan
takes about a seventh (npm) to a twenty-fifth (Maven) of its size, and one
damaged on disk reads as missing, so it is fetched or scanned again. The small
facts the Dashboard shows of a Snyk scan (its counts, whether it is partial) are
kept beside it, so the Dashboard doesn't read the scans. About 2 seconds after
startup, once over a quarter of the file is free space (and over 1 MB), the
file gives it back, 1 MB at a time.

## Global Cache screen

Open `:cache` from the repository view, or choose **Menu → Repository → Actions → Inspect cache**.
The global screen uses the repository
switcher's centered logo and card layout. `General` shows one `Cache data` row
with the database path. Select it and press Enter, or click its path, to copy
the full path even when its display is clipped. The path also supports text selection.

App rows are clustered by configured repository group, like the switcher.
Groups sort by name with ungrouped repositories last. Apps inside each group
sort by oldest last access first. Each row uses its configured app name when
available.

Rows show app names on the left, with muted cache size and cleanup eligibility
right-aligned. Size is stored snapshot payloads and artifacts (including logs)
across all providers, as stored (compressed), in KB (1024 bytes), not physical
SQLite file usage.
Dates use the graph's compact format. Future deadlines use absolute dates,
not relative ages. Counts, last-access ages, provider breakdowns, and details
panes are omitted.

Inspection and selection do not update cache access times. Provider requests,
background cache reads/writes, and scans pause while this screen is open.
Closing it returns to the previous repository view and resumes normal work.

| Key | Action |
|-----|--------|
| `↑` / `↓`, `j` / `k` | Select an app |
| `r` | Reset selected repository's inactivity timer, across all providers, with confirmation |
| `a` | Reset all repository timers, with confirmation |
| `e` | Evict selected repository across all providers, with confirmation |
| `Enter` | Copy selected file path or confirm pending action |
| `Esc` | Cancel confirmation, otherwise return to repository view |
| `q` | Quit application |

Footer hints also support mouse clicks. Arrow navigation stays available without
footer hints. File rows cannot be reset or evicted. Eviction identifies the
selected repository and removes only its snapshots and artifacts, across all
providers. Other repositories are untouched. There is no evict-all action.
Timer resets delete nothing and do not change real access dates or
least-recently-used ordering. Successful resets update row dates without a
success banner. Errors remain visible.

Manual, count-limit, and inactivity eviction remove snapshots and their artifacts
transactionally. Subsequent refreshes, or another running Codepulse instance,
may refill the cache. Eviction is not secure erasure from disk. Configuration,
themes, and Git files remain untouched.

## Retention

Cache counts are `50`, `100`, `200`, `500`, or `1000` snapshots per provider
and repository. Default is `200`. A section that saved `10` or `20` (earlier
versions offered them, and wrote `20` as the default) reads as the default. Runs, jobs, findings, and logs do not count as
separate snapshots. Raising retention does not increase fetch depth or API requests. Reading a snapshot counts as an
access at most once an hour, so reads soon after another write nothing.

About 2 seconds after startup (after the first screen, and never while the cache screen is open), Codepulse removes repositories whose latest cache access or manual
timer reset, across all providers, is at least 90 days old. Snapshot deletion
cascades to associated artifacts. One recently accessed provider keeps that
repository's other provider caches eligible for retention.

`Cleanup eligible` is latest repository activity plus 90 days. It is not a
promise of deletion at that instant. Cleanup runs about 2 seconds after startup. A screen left open
past the deadline may show `Due now`. Count-limit or manual eviction can remove
snapshots sooner.

Timer resets set eligibility to 90 days from now, without modifying actual
last-access dates. `r` applies to the whole selected repository, not only the
selected provider. `a` applies to all cached repositories.

Repository identity uses the existing hash of its canonical folder path.
Symlink aliases share a cache. Moving or renaming a repository starts a cold
cache under a new identity. The abandoned identity is subject to inactivity
cleanup.

Snyk's override check also stores npm registry answers in a separate table of
the same database (see [Snyk cache](providers/snyk.md#cache)). They are bounded to
20,000 entries, are not shown in sizes, and are not removed by eviction or
inactivity cleanup.

## Upgrading to v0.23.0

The cache moves to a compact layout: snapshots and logs compressed, and the
Dashboard's Snyk counts kept beside each scan. Nothing is fetched or scanned
again. About 2 seconds after the first start, Codepulse moves what earlier
versions stored, up to 1 MB at a time (a 56 MB cache took 0.3 s, a few
milliseconds at a time), then shrinks the file once (56 MB came to 5.9 MB).
Until then it reads them where they are.

The file stays schema version 2, so an earlier Codepulse still opens it. It
doesn't see what this version stored, only what it stores itself, and fetches
or scans the rest again. This version reads what an earlier one stored there,
also for a commit it holds itself (what the earlier one stored is the newer),
and moves it over on its next start. Entries a later version stores in a form
this one doesn't know are left as they are.

## Upgrading to v0.15.0

Snyk snapshots from v0.14.0 remain valid. Rescan a commit to get the
`override`, `managed` and `removable` markers and the reasons Snyk printed for
failed projects; older snapshots show no markers and only generic failure reasons.

## Upgrading to v0.14.0

Snyk snapshots cached by earlier versions lack development-dependency and
dependency-graph coverage, so they are discarded and scanned again on demand; there
is no migration. Other providers' cache entries are unchanged.

## Upgrading to v0.13.0

The upgrade starts with a cold provider cache. Old JSON snapshots and text-log
files are not migrated or deleted, and are not included in the SQLite screen or
automatic cleanup. Provider data is fetched or scanned again through normal
provider actions; legacy cached data is not available offline in the new cache.
Repository files, provider configuration, and custom themes are unchanged.

Known development schema v1 databases are rebuilt cold as schema v2. Unknown or
corrupt databases are preserved, with diagnostics available in `:debug`.
