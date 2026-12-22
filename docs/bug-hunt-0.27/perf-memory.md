# Codepulse v0.27.0 — memory review

The default switch loop did not show sustained growth. The largest retained objects were in provider paths that the default bench never opens. I would fix the stale graph references and the Dashboard's branch maps first. Both have local fixes and neither needs a change to what users see.

## Reference leads

- **Switching:** I extended `scripts/bench/worker.tsx:337–361` to 36 rounds with the same route, waits and collection points, adding live counts. After 24 / 72 / 144 switches the heap was **23.16 / 24.44 / 22.97 MiB**, RSS **100.8 / 87.5 / 83.9 MiB**, objects **197,093 / 197,405 / 191,952**. Between switches 24 and 120, `Object` and `Array` counts stayed flat, protected objects stayed at 506 and `FunctionCodeBlock` grew by 352. A second warm run ended at 22.84 MiB and 191,658 objects. The bench's early difference of means varied (0.3 and 0.6 MiB here, 2.9 reference, 1.1 baseline). Extra collections themselves move this number. The reference RSS at 24 is reproducible, but it falls later. The evidence fits runtime warm-up and collector variation. No evidence of a per-switch leak in the three Git-only apps.
- **Dashboard:** I reproduced **29.5 MiB open** and about **9.7 MiB added** versus the reference's 29.5 / 9.4 and baseline's 27.3 / 6.7. The view itself accounts for about 1.1 MiB versus v0.26.2, with a measurable increase in live objects (finding 10). The baseline is commit `106edf00`, not a v0.26.2 run. The entire 2.7 MiB difference cannot be assigned to the new view. The git-only bench creates named commits without `subject` (`src/core/dashboard/events.ts:106–116`), so it returns at `src/core/dashboard/load.ts:186` and never constructs branch maps. The reference 30.4 ms read and 77.4 ms open cannot be attributed to those maps. Swapping just the view still gave roughly 80 ms opens. I found no memory-based explanation for the full timing change; the opening timer itself changed from click to release (`scripts/bench/worker.tsx:318–324`).
- **Pages and repeated close:** `app` reached 5,200 rows after 25 pages, 33.44 MiB heap and 105.5 MiB RSS after settling. The heap grew with the loaded history. In `log`, 80 reopen/close cycles settled at 73,576 objects versus 72,888 after the first close. The multi-job case below behaves differently.

## Findings, largest practical savings first

### 1. Snyk can keep an entire replaced graph alive — bug

**Win:** about **32.6 MiB** and **626,000 live objects** on 19,995 rows. One obsolete graph can survive a reload, branch change or repository switch until another parent lookup. This is separate from the ten deliberately saved sessions.

**Evidence:** `src/tui/providers/snyk/detail-entry.tsx:31–36,96–100` looks up the parent to compare scans. `src/tui/providers/snyk/use-snyk.ts:202–214,242` holds both `parents.rows` and its map in the long-lived hook. Invalidating the service replaces its session (`src/core/snyk/service.ts:282–291`), leaving that reference intact. A row reaches the graph's drawings and commits (`src/core/git/graph-build.ts:950–957,1001–1028`). Open Vulnerabilities on a deep history, leave the tab and replace the history. `model graph` uses the real hook and graph builder, drops the graph signal and invalidates: **39.69 MiB / 641,017 objects** remain. Another lookup releases it: **7.06 MiB / 14,904**. `model graph control`, skipping the original lookup, falls directly to **7.05 MiB / 14,907**.

**Fix:** small, about 6–10 lines. Use a `WeakMap` keyed by the rows array, or clear both fields on row replacement without eagerly building a map. Keep the reactive read of `state.graphRows()` and the Git first-parent ordering. Check NEW/FIXED after paging, changing branches and returning to saved sessions.

### 2. Dashboard stores a complete ancestry map per branch to answer a few queries — improvement

**Win:** approximately **25 MiB of temporary heap per read** in a busy 40-branch app, plus almost half a million map insertions. This recurs when cached provider events are reloaded, even with a warm Git walk.

**Evidence:** `src/core/github/events.ts:33–43` supplies a branch and workflow subject. `src/core/dashboard/load.ts:129–145,184–201,211–219` walks each named branch to the end, retaining every intermediate depth through the mapping pass. `model branches` uses the actual bench walk (14,047 distinct commits), asking for one run at each of the 40 local feature tips. All 40 answers are zero. The function inserted **482,887** entries. Heap before / with maps / after releasing only the depth reader: **4.59 / 29.26 / 4.25 MiB**. This is a peak, independent of the last-ten-apps cache. The code already existed in v0.26.2.

**Fix:** small to medium, about 25–40 lines. Group requested hashes by branch, walk once per branch until all are found, store depths only for requested pairs. Bound a missing-hash walk by `firstParent.size` or use a temporary visited set. Preserve the main-tip override, missing depths, repeated events and ordering used by “fixed by”. A tip-only shortcut is useful but leaves older runs expensive.

### 3. Every visited job's raw log stays until the dialog closes — improvement

**Win:** **21.3 MiB** accumulated across 19 additional jobs of 20,000 lines each. Keeping three such jobs would save roughly **18 MiB** for users stepping through a large matrix run. A single log opened repeatedly does not show this.

**Evidence:** `src/tui/providers/shared/job-log-dialog.tsx:137–176,179–201,302–305` caches raw strings by id, retaining previous downloads even after navigation. `log jobs 2` uses distinct strings and checks each job appears after →. Heap at jobs 1 / 5 / 10 / 20: **15.75 / 19.76 / 26.19 / 37.02 MiB**. Settled still open: **37.03**, closed: **12.43**. The extra memory tracks string bytes closely. Finished GitHub runs already consult SQLite at `src/core/github/service.ts:513–534`.

**Fix:** small to medium. Bound completed log bodies by bytes or a few neighbours, always retaining the current entry. Prune on completion as well as navigation so late arrivals cannot refill the cache. Keep loading and terminal error states to prevent refetch loops, preserve `r` failure behaviour and Jenkins' shared finished console (`src/tui/providers/jenkins/log-target.ts:29–40`). Revisiting an uncached running job can cause another request.

### 4. OpenShift's hash lookup can pin a previous history — bug

**Win:** up to **19.4 MiB** for one replaced 19,995-commit history, when the user switches from OpenShift to Git and a later reload replaces all commits. Incremental pages that reuse commit objects save less. This and finding 1 can retain overlapping data.

**Evidence:** `src/tui/components/graph.tsx:115–124` holds `{ commits, hashes }` and replaces it only when `unseen` is present. `src/tui/providers/openshift/graph-columns.tsx:180` supplies that callback. Git returns no columns (`src/tui/providers/graph-columns-context.ts:13–17`), so the memo stops reading `state.commits()` and the old reference survives a fresh load (`src/core/git/data-service.ts:215–227`). `model hashes` sizes that exact pair with real commits: **20.87 MiB / 358,641 objects** held versus **1.46 MiB / 13,360** released. The lifetime follows from code; this sizing probe did not mount OpenShift.

**Fix:** tiny. Set `loaded = undefined` when `unseen` is absent, or use a weak cache keyed by the array. Re-entering OpenShift may rebuild one set. Preserve lower-case matching and avoid rebuilding on badge-only changes.

### 5. Snyk promotes every viewed scan to a permanent full result for the session — bug

**Win:** **14.1 MiB for 24 scans** in the probe, growing by about **0.59 MiB per distinct SHA**. Keeping four full scans would recover roughly 12 MiB for this input. Larger dependency graphs cost proportionally more. Cursor movement is enough: Dashboard selection calls `readCachedScan` (`src/tui/app/dashboard-controller.tsx:130–134`, `src/tui/providers/snyk/module.ts:67`), and Vulnerabilities reads the comparison scan as well.

**Evidence:** `src/core/snyk/service.ts:140–148,234–241,553–564,647–672` puts each full result in `session.results`, deleting its summary. Disk retention never bounds that map. `model snyk` feeds the hook independent decoded scans of 380,828 JSON bytes, 2,000 packages and nodes each. At 0 / 6 / 12 / 18 / 24 scans: **1.83 / 5.41 / 8.93 / 12.47 / 16.01 MiB**. All 24 graphs remained retrievable. Invalidation returned to **1.92 MiB**.

**Fix:** medium. Start with cache-backed results, demoting cold ones via `summarizeSnykScan` (`src/core/snyk/types.ts:86–97`). Pin current and comparison scans, configured tips being checked, the working tree and results without a confirmed disk copy. Retain freshness and complete-versus-partial rules. A naive cap risks repeated reads, lost uncached results or unexpected rescans.

### 6. A followed OpenShift log without line feeds grows without limit — bug

**Win:** growth stops at a chosen size even for prolonged progress output or very long records. This is an edge case for followed pods and running builds. **8 MiB after 128 × 64 KiB** of carriage-return progress text, still counted as one line.

**Evidence:** `src/adapters/openshift/api.ts:262–286` delivers chunks until disconnect. `src/core/openshift/service.ts:540–548` accumulates them. `src/core/openshift/watch.ts:35–43` limits only the count split on `\n` to 1,000. The dialog also strips and splits the entire result each time (`src/tui/providers/openshift/resource-dialog.tsx:241–242`). `model follow` measured **3.38 / 5.39 / 7.39 / 9.39 MiB** at 32 / 64 / 96 / 128 chunks. Cumulative input to the accumulator's splits is 516 MiB for that 8 MiB stream.

**Fix:** small. Add a size ceiling in addition to the line limit, trim from the front, mark a truncated first line and ensure the tail does not keep the oversized backing string. Check Unicode boundaries, split control sequences and normal short output. This changes the oldest text available to search or copy, so make the truncation visible.

### 7. Sonar retains all historical issue lists after saving them — bug

**Win:** about **6 MiB per 50 full issue pages**, growing with distinct analyses, even without opening Issues. This matters for a busy project left polling or a user browsing older analyses.

**Evidence:** `src/core/sonar/service.ts:457–462,489–506,591–593,739–746` reads each new branch head's issues, including from disk, and keeps them. `src/core/sonar/store.ts:54,161–164,178–186` only clears them at reset. `model sonar` calls the actual store with schema-validated 500-issue pages (limit `src/adapters/sonar/api.ts:41`): **1.34 → 7.33 MiB**, **13,010 → 138,209 objects** over 50 keys, then **1.36 MiB** after clear.

**Fix:** small to medium. Bound disk-backed lists, keeping the selected and recently used analyses. Use the existing artifact read on a miss. Preserve lists that failed to persist: Sonar cannot supply old issues once a branch advances. Check concurrent force reloads, stale replies and offline views.

### 8. Long histories contain tens of thousands of redundant single-element arrays — improvement

**Win:** **3.51 MiB** on the 19,995-row graph, multiplied across saved deep histories. Little benefit on the first 200 rows.

**Evidence:** `src/core/git/graph-build.ts:755–777,1133–1138` creates six relation arrays for every row. `model relations` reuses `commit.parents` for single parents and shares one-element branch and colour arrays by value after graph construction. **81,351 arrays** replaced, 3,074 distinct shared values. Heap **35.85 → 32.34 MiB**, objects **640,037 → 477,374**. A digest of the five affected fields for every row stayed identical.

**Fix:** small to medium. Reuse the single-parent hash array and canonicalise single-element lists within the graph. Parent colours must be final before sharing (`fixParentColors`, `src/core/git/graph-build.ts:198–209`). Leave multi-parent sorting untouched. Treat shared lists as immutable and check build time on small and wide graphs before adopting.

### 9. Provider hydration decodes the fetch window twice — improvement

**Win:** **3.23 MiB of overlapping live results** in a warm 50-commit Jenkins window with failed test reports, plus 50 redundant decodes. Savings depend on cached hits and payload; default depth is 20, maximum 50. This is transient on initial hydration or reload.

**Evidence:** `src/core/polling-service.ts:73–85` requests every target and `peekAll` together. `src/core/jenkins/service.ts:281–294,355–360` discards duplicate results afterwards. GitHub does the same for pending hashes (`src/core/github/service.ts:237–252,309`), Sonar adopts both lists (`src/core/sonar/service.ts:624–638`), and OpenShift separately re-reads in-window hits (`src/core/openshift/service.ts:266–275`). `model cache` writes 50 valid snapshots to private SQLite, each with ten failed tests and 100-frame traces, 3,430,730 JSON bytes total. The probe checks both sets are distinct and equal: **8.34 MiB** with both, **5.11** retaining just one. `peekAll` also holds all decoded JSON strings before parsing (`src/adapters/cache/sha-sqlite-cache.ts:205–216`).

**Fix:** medium. Let a bulk read exclude targets before decoding, keeping the existing targeted `read` calls. Alternatively read each entry once and touch only the requested hashes. Preserve busy retries, invalid-row handling, legacy precedence, access times and no-touch behaviour for older commits (`src/adapters/cache/sha-sqlite-cache.ts:305–332`). Do not merely filter the returned objects.

### 10. The Dashboard mounts more interactive rows than it needs — improvement with a measured v0.27 view cost

**Win:** **2.3 MiB** less heap open and **about 44,000 fewer live objects** at 200×50 for the same 1,000 events. Applies each time a long Dashboard is shown.

**Evidence:** `src/tui/components/dashboard-view.tsx:132–136,206–240,323,363` mounts 90 rows at the top (50 + 40 extra, `src/tui/hooks/use-scroll-window.ts:11–22,79–85`). Three new JSX handler spreads per event compile to Solid `spread` / `mergeProps` with reactive colour getters. In a private copy of the worker I changed only this view. Typical warm figures, one collection at open and live count after settling:

| View variant | Open heap MiB | Settled objects |
|---|---:|---:|
| v0.27 control | 29.5 | 310,303 |
| Only the v0.26.2 DashboardView in today's app | 28.4 | 286,895 |
| Same v0.27 click helpers, explicitly bound handlers | 28.7 | 292,396 |
| 16 extra rows instead of 40 | 27.8 | 278,974 |
| Both changes | 27.2 | 265,980 |

**Fix:** small. Set `overscan: 16` only for the Dashboard. Bind each `onClick` result once per row or badge and pass its down, drag and up handlers individually. Keep release and drag-to-copy semantics. Less overscan moves the window more frequently; check wheel bursts, Page Down, held keys and drag selection. The probe verified the event count and ran 50 `j` keys; it did not verify those gestures. No timing win claimed.

### 11. Disabled providers still trigger Dashboard reads and keep a branch walk — improvement

**Win:** one needless **14,047-commit walk** and 40 provider events in a Git-only view with old GitHub cache data. About **3 MiB** of retained data in this example plus the temporary work in finding 2. Savings overlap with that finding. Applies after a provider is disabled while its cache remains.

**Evidence:** `src/core/provider-set.ts:154–165` calls every stored source. GitHub reads all snapshots (`src/core/github/definition.ts:45–46`). `src/adapters/dashboard/load.ts:42–64,96–97` caches the walk; `src/tui/dashboard/use-dashboard.ts:164,210–216` stores events before filtering by enabled views. `model disabled` uses real private SQLite, `enabled:false`, the real Git adapter and 40 cached GitHub runs at branch tips. Git alone: 1,000 events, no walk. Git plus disabled GitHub: 1,040 read, 1,000 shown, one walk, identical visible events. Heap **2.33 → 5.46 MiB** while also holding the comparison result. A second read reused the walk. This case needs populated caches, unlike the reference.

**Fix:** small to medium. Pass the enabled source set into event loading and skip disabled readers before accessing SQLite. Trigger a fresh read on re-enable; keep badge toggles and text filters local, keep Git, and preserve callers with no source restrictions.

## Reproduction and limits

`probe.sh`, `probe.ts` and `models.ts` are beside this report. Run `sh ./probe.sh` from this directory followed by the arguments cited above, for example `sh ./probe.sh model graph` and `sh ./probe.sh model graph control`. The launcher uses an empty environment with explicit paths, private HOME, temp, Solid cache and generated repos. It links installed dependencies into this directory. Run one scenario at a time. For UI runs use `switching control 2`, `app control 2`, `log control 2`, `log jobs 2` or `dashboard <variant> 3` with `control`, `oldview`, `handlers`, `window`, `both`. Discard the first process after any transform change: Babel adds its own objects. Model probes use fresh processes and synthetic payloads. MiB means bytes divided by 2²⁰ as in the bench. Heap deltas include allocator space; counts, reference lifetimes, payload sizes and release controls distinguish the effects. Savings are scenario-specific and should not be summed.

**Still uncertain:** `model refresh` with a 5,000-commit moving window and Snyk probes held around 1 MiB more than copying hash strings, but stayed flat over 20 refreshes. I did not establish a growing backing-string leak.

**Not covered:** native allocation tracing inside OpenTUI/SQLite, real provider traffic, Windows, or a full historical-version timing comparison. The only historical component executed was the v0.26.2 Dashboard view. No repository edits, builds, saved baselines or test suite runs.
