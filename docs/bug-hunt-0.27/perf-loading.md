# codepulse v0.27.0 Performance Review — Loading

Reviewed commit: `bcc20c6f` (`feature/v0.27.1`, same code as `v0.27.0`).
Supporting profiling scripts saved beside this report:
- `profile-loading.tsx` — Git command trace, settings-read counts, Dashboard cold/warm/cached breakdown, startup & switching trace, cache hydration & log parse timings.
- `profile-regressions.tsx` — `runGit` vs `106edf00` microbenchmark, startup & Dashboard open timelines, 12-round (48-switch) heap/object stability check, large (OpenShift-sized) cache hydration benchmark.

## Verification of reference bench leads (`bench-reference.txt` vs `baseline.json` at `106edf00`)

| Lead | Reference vs Baseline | Verdict & Cause |
|------|-----------------------|-----------------|
| `Dashboard open until its events show` | 77.4 ms vs 53.3 ms (1.45×) | **Real (partly structural, partly bench timing shift).** First, `worker.tsx` changed from `mockMouse.click` (which fired on `mousedown` in `106edf00`) to `pressDown` → `release` (`onClick` fires on `mouseup`), and `DashboardView` gained 5 `FitText` headers, 3 `onClick()` handler sets per row, and `seen` row logic. Second, our timeline shows **43.8–45 ms (~62%)** of the 72.5 ms open is spent in **4 sequential Git processes** (`rev-parse --git-dir --git-common-dir` 10 ms → `rev-parse origin/HEAD` 14 ms → `rev-parse HEAD` 8 ms → `git log` 13 ms), with the remaining **~26 ms** in mounting `DashboardView` / `DashboardDetail` (Findings 1 & 10). |
| `Dashboard read, 7 days` | 30.4 ms vs 22.4 ms (1.36×) | **Real bottleneck, though `runGit` itself did not regress.** Microbenchmarking `106edf00`-style `Bun.spawn` (`detached: false`, default env, `Response.text`) vs HEAD `runGit` (`detached: true`, `gitEnvironment`, `readCapped`) gave 7.20 ms vs 6.92 ms (no per-call regression). The 30 ms is 3 sequential Git commands (`origin/HEAD` 8–9 ms → `HEAD` 8 ms → `git log` 13–15 ms), of which >50% is unnecessary serial work (Finding 1). |
| `Dashboard open: JavaScript heap added` | 9.4 MB vs 6.7 MB (1.40×) | **Real increase in mounted row overhead + GC noise.** Our profile measured **+7.27 MB (+135,095 live objects)** on opening Dashboard. Every mounted row (~90 rows in the scroll window) creates its own `width` signal, `onSizeChange` listener, `<For>` over `shown()`, and 3 `onClick()` closures (Finding 10). |
| `app switching: switches 13 to 24 heap added` & RSS | 2.9 MB vs 1.1 MB (2.64×); 98.6 vs 88.6 MB | **Not a memory leak (GC sawtooth variance).** Over 12 rounds (48 switches), `objectCount` was flat (`315,359 → 315,154`, −205 objects), pure JS heap (`heapSize - extraMemorySize`) was flat (`20.76 → 20.85 MB`), and RSS was flat (`108.2 → 109.9 MB`). `extraMemorySize` sawtoothed between 16.8 MB and 27.9 MB depending on GC timing. However, every switch **does** wastefully fire 8 Git processes and 9 synchronous `config.json` reads (Finding 7). |

---

## Findings

### 1. Dashboard open and read serialize up to 6 Git stages (45 ms empty, 106–130 ms with cached provider events)

- **The win:** Cuts `Dashboard read, 7 days` (empty cache) from **~30 ms to ~21 ms cold (~30% faster)** and **~14 ms warm (>50% faster)**; cuts `Dashboard open` from **~72–77 ms to ~46–52 ms (~33% faster)**; and cuts realistic Dashboard loads with any cached provider event (GitHub/Jenkins/OpenShift/Sonar/Snyk) from **~106–130 ms to ~64 ms (~45–50% faster)**. Hit every time a user opens, reloads, or refreshes the Dashboard.
- **Where:**
  - `src/adapters/dashboard/load.ts:42-73, 80-98` (`cachedDashboardGit`, `loadAppEvents`)
  - `src/core/dashboard/load.ts:162-204` (`readAppEvents`)
  - `src/adapters/git/repo-dashboard.ts:14-23, 87-89` (`getMainBranch`, `resolveCommit`)
- **How to see it:** Run `profile-loading.tsx` (section 1 & 2) or `bun run bench dashboard`. On `big` (20,000 commits, 94 branch tips, no `origin/HEAD`), `Dashboard open` executes 4 Git processes strictly in series:
  1. `cachedDashboardGit` awaits cold `repoFingerprint` → `git rev-parse --git-dir --git-common-dir` (**10–17 ms**).
  2. `getMainBranch` runs `git rev-parse --abbrev-ref origin/HEAD` (**9–14 ms**, exit 128), then serially `git rev-parse --abbrev-ref HEAD` (**8–9 ms**). Because `cachedDashboardGit:55` checks `if (result.ref !== "HEAD")`, it **never caches** `{ ref: "HEAD", name: "main" }`, repeating both calls on every Dashboard reload.
  3. `getMainBranchCommits` (`git log HEAD --first-parent --since=… -n 1000 --`, **13–15 ms**) waits for step 2.
  4. With 50 cached GitHub runs (triggering `ordered` / `unnamed` / `scans` at `core/dashboard/load.ts:182-186`), `readAppEvents` waits until steps 1–3 finish before starting `getBranchWalk` (`git log --first-parent --branches --remotes -n 20000` + `for-each-ref` + `remote`, **62–67 ms**).
  5. After `getBranchWalk` finishes, `core/dashboard/load.ts:193-196` sets `mainRefname = null` when `branch.ref === "HEAD"` and spawns `git rev-parse --verify HEAD^{commit}` (**10–11 ms**), even though `walk.tips` already has `refs/heads/${branch.name}` (and `main[0].commits[0].hash` is already known).
  6. Separate cache-miss bug: `loadAppEvents` has default parameter `git: GitPort = gitCli()` (`adapters/dashboard/load.ts:84`). Any caller omitting `git` (including `bench functions`) allocates a new `GitPort` per call, so `gitCacheByPort` (`WeakMap<GitPort, …>`) misses on every call (run 2 of `loadAppEvents` with GitHub cache re-ran all 7 Git commands in 107.9 ms). The terminal app passes one shared `git` via `terminalDashboard`.
- **The fix and its size:** Medium (~40–60 LOC across 3 files):
  - In `getMainBranch`, resolve `HEAD` and `origin/HEAD` in one `git rev-parse --abbrev-ref HEAD origin/HEAD` (measured **7.35 ms** vs **14.91 ms** for 2 serial spawns; stdout yields `main\norigin/HEAD\n` when `origin/HEAD` is absent) or run both in `Promise.all`; distinguish a successful `HEAD` lookup from a failed/aborted read so `cachedDashboardGit` caches `{ ref: "HEAD", name }` under the fingerprint.
  - In `readAppEvents`, evaluate provider `sources` (~0.7 ms SQLite) without waiting for `getMainBranchCommits`; as soon as `sources` indicate a walk is needed, launch `getBranchWalk` immediately in parallel with `getMainBranch` + `getMainBranchCommits`.
  - When `branch.ref === "HEAD"` and `branch.name` is set, look up `refs/heads/${branch.name}` in `walk.tips` before falling back to `resolveCommit`.
  - Memoize the default `gitCli()` instance in `adapters/dashboard/load.ts` (or key `gitCacheByPort` stably) and avoid blocking `getMainBranchCommits` on cold `repoFingerprint` (also see Finding 2).
  - **What could break:** Detached `HEAD` (where `branch.name` is undefined — must still fall back to `commits[0]?.hash` or `resolveCommit`); repos where `origin/HEAD` is a valid symbolic ref vs missing (`rev-parse --abbrev-ref HEAD origin/HEAD` returns exit 0 with 2 lines when both exist, exit 128 with line 1 = branch when `origin/HEAD` is missing — verify with a unit test covering detached HEAD, unborn HEAD, and valid `origin/HEAD`).
- **Type:** Improvement (plus a minor cache-miss **bug** on `git: GitPort = gitCli()` default).

---

### 2. Sonar fetches projects sequentially, serializes `projectName` ahead of `branches`/`queue`, and blocks initial load on per-branch `readNewestIssues` (re-fetching `branches` per branch)

- **The win:** For a repo with `P` Sonar projects (e.g., 2–3 in a monorepo), parallelizing projects cuts initial and refresh wall time by **~50–65% (up to P× faster)**; parallelizing `projectName` with `branches`/`queue` saves **1 full HTTP RTT** on every cold project load; and not blocking `fetchProjects` on `readNewestIssues` plus deduplicating its post-issues `branches` call removes **`B - 1` redundant HTTP requests** and **1+ RTT per branch** from the loading spinner. Hit on every Sonar view open, repo switch, and `:reload`.
- **Where:**
  - `src/core/sonar/service.ts:323-337` (`readProject`: `await ports.api.projectName` before `Promise.all([branches, queue])`)
  - `src/core/sonar/service.ts:438-450` (`fetchProjects`: sequential `for (const project of config.projects) { await readProject(...) }`)
  - `src/core/sonar/service.ts:458-466, 480-509, 572-575` (`readNewestIssues` awaited inside `fetchProjects`, and `readIssues` calling `ports.api.branches` sequentially after `ports.api.issues` for every single branch)
- **How to see it:** Direct path through `src/core/sonar/service.ts`:
  - `readProject` awaits `projectName` (`components/show`) on line 325 even though neither `branches` nor `queue` (lines 330–337) depends on `name`.
  - `fetchProjects` constructs a shared `gateLimit = limiter(PARALLEL_GATES)` on line 436, yet loops `for (const project of config.projects)` awaiting `readProject` one project at a time (lines 438–450).
  - After `store.take` + `rebuild()` + `persist()`, line 461 does `await readNewestIssues(...)` before returning — keeping `app.setStatus(providerLoading())` and `fetchInFlight = true` until every branch's open issues (up to multiple pages of `issues/search`) AND a fresh `project_branches/list` call per branch (`readIssues:574`) complete. With 5 active branches in 1 project, `project_branches/list` is fetched **6 times** in one initial load (1 in `readProject`, 5 more in `readNewestIssues`).
- **The fix and its size:** Medium (~40–50 LOC in `src/core/sonar/service.ts`):
  - Put `projectName`, `branches`, and `queue` into one `Promise.all` inside `readProject`.
  - Run `config.projects` concurrently with `Promise.all` (bounded by `gateLimit` / `PARALLEL_GATES`), stopping remaining work via a shared child `AbortController` on auth failure.
  - Either run `readNewestIssues` in the background after `fetchProjects` settles (guarded by epoch/signal), or at minimum fetch `branches` once per project after all branches' `issues` finish rather than once per branch inside `readIssues`.
  - **What could break:** Auth-error propagation if `readNewestIssues` runs after `fetchProjects` returns (keep `auth.record("auth")` + `app.setStatus(providerError(...))` in its handler); error priority across multiple projects (preserve deterministic project-list order when selecting the first failure banner).
- **Type:** Improvement.

---

### 3. OpenShift `fetchSeeds` sends a guaranteed-redundant label-filtered `Build` request on cold start (and every 10 min), and `runBuildInventory` serializes `fetchWarnings` after `fetchOpenShiftInventory`

- **The win:** Eliminates 1 wasted Kubernetes API `Build` list request and **1 full sequential HTTP RTT per namespace** on every cold start and every 10 minutes (**~40–50% faster** cold OpenShift build inventory), plus another **~20–35%** by overlapping `fetchWarnings` with `fetchOpenShiftInventory`. Hit on every repo load / switch / refresh with OpenShift enabled. (Distinct from `ROADMAP.md`'s "OpenShift namespaces side by side".)
- **Where:**
  - `src/adapters/openshift/api.ts:419-446` (`fetchSeeds`)
  - `src/core/openshift/service.ts:311-330` (`runBuildInventory`)
- **How to see it:** Direct path in `src/adapters/openshift/api.ts:420-433`:
  ```ts
  await runRequests(ctx, [kindRequest(ctx, "Build", commitQuery), ...(buildsOnly ? [] : [kindRequest(ctx, "ImageStreamTag")])], acc);
  ...
  const last = labelledBuildNamespaces.get(buildNamespaceKey(ctx));
  const listInFull = known.size === 0 || last === undefined || !isRecent(last, Date.now());
  if (!listInFull || acc.failures.some(f => f.namespace === ctx.ns && f.kind === "Build")) return;
  await fetchWithPartial(ctx, acc, "Build", buildPath(ctx.encoded, "Build"), null, ...);
  ```
  When `last === undefined || !isRecent(last, Date.now())` (every cold start and every 10 minutes), `listInFull` is unconditionally `true` regardless of what the first `Build` query returns. `fetchSeeds` therefore always executes a label-filtered `Build` request, waits for it, then executes a full unfiltered `Build` request for the same namespace and discards duplicates.
  Then in `src/core/openshift/service.ts:311-329`, `await ports.api.fetchOpenShiftInventory(...)` completes across all namespaces before `await fetchWarnings(requestConfig, token, args.signal)` is even started, even though `fetchWarnings` depends only on `(requestConfig, token, signal)`.
- **The fix and its size:** Small (~25 LOC across 2 files):
  - In `fetchSeeds`, check `const mustListFull = !commitQuery || last === undefined || !isRecent(last, Date.now())` up front; when `mustListFull`, request the full `Build` list directly alongside `ImageStreamTag` in one parallel batch (updating `labelledBuildNamespaces` from those items) and only do the fallback full list when a label-only query returned 0 builds.
  - In `runBuildInventory`, launch `fetchWarnings` in parallel with `fetchOpenShiftInventory` via `Promise.all` (discarding warnings if inventory fails with `auth` or `successfulRequests === 0`).
  - **What could break:** If a cluster returns 401 on `fetchOpenShiftInventory`, starting `fetchWarnings` concurrently means 1 extra 401 request before `freezeAuth()` runs (harmless and bounded); check `fetchSeeds` unit tests that assert the exact sequence of mocked URLs.
- **Type:** Improvement.

---

### 4. Opening an unfetched GitHub PR's files runs sequential `git fetch` handshakes (and serial `check-ref-format` calls) for head and base refs

- **The win:** Cuts the network load time of opening an unfetched GitHub pull request's Files tab roughly in half (**1 SSH/HTTPS handshake + fetch instead of 2 sequential ones**, saving ~300–1,500 ms per unfetched PR depending on remote RTT). Hit whenever a user inspects a PR whose commits haven't been fetched locally yet.
- **Where:**
  - `src/adapters/git/repo.ts:359-381` (`fetchRemoteRefs`)
  - `src/tui/providers/github-actions/detail-entry.tsx:83-110` (`readFiles`, `loadFiles`)
- **How to see it:** In `detail-entry.tsx:104-105`, `loadFiles` passes `refs = ["refs/pull/${pr.number}/head", "refs/heads/${pr.baseRef}"]` to `git.fetchRemoteRefs(repo, refs, signal)`. In `src/adapters/git/repo.ts:364-379`:
  1. Runs `git remote` (1 process).
  2. Loops `for (const ref of refs)`: for each ref, spawns `git check-ref-format <ref>` sequentially, then spawns `git fetch --no-tags <remote> <spec>` sequentially — two full serial SSH/HTTPS connections to GitHub.
  3. Before that, `readFiles` tries `git merge-base` up to 3 times sequentially (`pr.baseSha`, `target`, `pr.baseRef`).
- **The fix and its size:** Small (~20 LOC in `src/adapters/git/repo.ts`):
  - Validate refs with `Promise.all` (or `git check-ref-format` in parallel / single local check) and attempt one combined `git fetch --no-tags <remote> ...specs` first; only if that exits non-zero (e.g., one ref was deleted on the remote) fall back to fetching each spec individually.
  - **What could break:** A remote where one ref in the pair is missing (`refs/heads/deleted-base`) fails the combined fetch and falls back to individual fetches — adding one retry only on the error path, while the common path (both refs exist) runs in 1 connection.
- **Type:** Improvement.

---

### 5. Jenkins `fetchJenkinsRunJobs` fetches `wfapi/describe` and `testReport/api/json` sequentially

- **The win:** Cuts the latency of expanding any uncached completed Jenkins build by **~40–50%** (1 network RTT instead of 2 sequential RTTs). Hit every time a user expands a finished Jenkins build whose stages aren't cached yet.
- **Where:** `src/adapters/jenkins/api.ts:658-695` (`fetchJenkinsRunJobs`)
- **How to see it:** Line 667 awaits `fetchJson(.../wfapi/describe)`, builds `stages` and `job`, and only at line 693 calls `run.status === "completed" ? await fetchJenkinsTestReport(run, username, token, signal) : undefined`. `fetchJenkinsTestReport` uses only `(run, username, token, signal)` and does not read anything from `wfapi`.
- **The fix and its size:** Trivial (~5 LOC in `src/adapters/jenkins/api.ts`): launch `fetchJson(.../wfapi/describe)` and (when `run.status === "completed"`) `fetchJenkinsTestReport(...)` together in `Promise.all`.
  - **What could break:** If `wfapi/describe` returns 401/500, `testReport` is also sent in parallel (aborted or ignored on catch); negligible downside vs halving latency on every successful expand.
- **Type:** Improvement.

---

### 6. App startup waits ~38 ms (`startupProps` + Solid mount) before spawning `git log`, and runs 3 redundant `git rev-parse` calls for `.git` paths

- **The win:** Overlapping initial Git reads with `render()` / `AppContent` mount cuts `app startup until the graph shows` from **~122 ms to ~98 ms (~20% faster)** on `big` (20,000 commits), and combining `getRepoRoot` + `gitFolders` + `getLastFetchTime` eliminates **2 redundant `git rev-parse` spawns** (**10–17 ms** off cold Dashboard open + **12 ms** off startup and every app switch). Hit on every app launch.
- **Where:**
  - `src/main.tsx:48-96, 139-145` (`startupProps` → `render`)
  - `src/tui/hooks/use-data-loader.ts:77-97` (`createEffect` starting `loadData` and `getLastFetchTime`)
  - `src/adapters/git/repo.ts:249-255, 578-596` (`getRepoRoot`, `getLastFetchTime`)
  - `src/adapters/git/repo-watch.ts:18-31` (`gitFolders`)
- **How to see it:** Run `profile-regressions.tsx` (section 2) and `profile-loading.tsx` (section 1):
  - `startupProps` takes **14.1 ms** (`git rev-parse --show-toplevel` + `git --version`), then `App` mount (`testRender`) takes **23.4–26.1 ms** before `getCommits` (`git log`, **71 ms**) even starts (`+23.4 ms` → `+93.5 ms` → graph visible `+121.2 ms`).
  - Three separate `git rev-parse` calls query the same repo's `.git` directories:
    1. `git rev-parse --show-toplevel` (`repo.ts:250`, 9–13 ms) in `startupProps`
    2. `git rev-parse --git-dir` (`repo.ts:580`, 12 ms) in `getLastFetchTime` on startup AND on every app switch
    3. `git rev-parse --git-dir --git-common-dir` (`repo-watch.ts:21`, 10–17 ms) in `gitFolders` on cold Dashboard open / first auto-refresh
- **The fix and its size:** Medium (~35–50 LOC):
  - In `repo.ts` + `repo-watch.ts`, run `git rev-parse --show-toplevel --git-dir --git-common-dir` in `getRepoRoot` (verified working in one 8 ms call) and seed `gitFolders`'s cache; have `getLastFetchTime` read `gitDir` from `gitFolders(repoPath)` instead of spawning `git rev-parse --git-dir` on every startup and switch.
  - When `startupProps` resolves `startupMode.kind === "graph"`, kick off the initial `Promise.all` of the 6 Git reads immediately (passing an optional prestarted promise in `AppProps` that `useDataLoader` consumes once for the initial repo/options) so the 71 ms `git log` runs while `render()` mounts OpenTUI and Solid (~24 ms overlap).
  - **What could break:** Tests passing mock `GitPort` into `App` without `startupProps` (keep the prestarted load optional so `useDataLoader` falls back cleanly); `getRepoRoot` on a path outside a Git repo (still exits 128 and returns `null`, unchanged).
- **Type:** Improvement.

---

### 7. Switching back to a cached app fires 8 Git subprocesses (~180 ms CPU) despite unchanged `.git` state, and reads + parses `config.json` 9 times per switch

- **The win:** Eliminates **7–8 background Git subprocesses (~150–180 ms CPU)** per switch back to an unchanged app (keeping the commit detail panel instant instead of blanking for ~20 ms), and eliminates **8 of 9 synchronous `readFileSync` + `JSON.parse` calls** per switch (~0.53 ms on a 39 KB / 30-repo `config.json` on macOS SSD, **~8% of the 6.7 ms switch time**, and larger on Windows/network drives) plus 6 of 7 on startup. Hit on every `shift+←`/`shift+→` group switch.
- **Where:**
  - `src/tui/hooks/use-data-loader.ts:77-97` (unconditional `loadData` + `getLastFetchTime` on every switch)
  - `src/tui/app/app-repo-session.ts:6-47` & `src/tui/app/repo-session.ts:77-130` (drops `commitDetail`, doesn't keep `.git` fingerprint)
  - `src/tui/app/repo-session.ts:94, 96, 137, 141`, `src/tui/app/repo-settings.ts:121-127`, `src/tui/app/layout.tsx:266`, `src/tui/components/command-bar.tsx:123` (`config.json` read 9× per switch)
- **How to see it:** Run `profile-loading.tsx` (section 2) over 24 switches between 3 apps:
  - Switching back to already-cached `switch-1` (step 4) spawns **8 Git commands**: `rev-parse --git-dir` (13 ms), `for-each-ref` (14 ms), `remote get-url` (19 ms), `log -1 --format=%B` (18 ms), `diff-tree` (18 ms), `branch -a` (23 ms), `git log` (30 ms), `git status` (29 ms) — 28–30 Git commands per 4-switch round.
  - Settings port call counts over 24 switches: `load: 48` (2/switch), `knownRepos: 72` (3/switch — `switchInGroup` + `CommandBar` getter firing twice per switch via `currentRepo` and `display`), `info: 24`, `backfill: 24`, `display: 24`, `copyPrompts: 24` = **216 synchronous `config.json` reads/parses (9 per switch)**.
- **The fix and its size:** Medium (~40–60 LOC):
  - Save the repo's last `repoFingerprint` and `commitDetail` (for the selected commit) in `RepoSessionSnapshot`; when `useDataLoader` sees a restored repo whose `repoFingerprint` (**0.4 ms**) matches the snapshot's, clear `restored` on `branches` (safe for Snyk since `.git` refs did not move) and run only `refreshWorkTree()` instead of all 6 `loadData` Git commands.
  - In `src/adapters/settings/config.ts`, cache the parsed JSON document in `readRawConfig` keyed by `(globalPath, mtimeMs, ctimeMs, size, ino)` via `statSync` (or load once per switch in `useRepoSettings` / `repo-session.ts` and memoize `knownRepos` until config changes).
  - **What could break:** External edits to `config.json` within the same filesystem timestamp tick (including `ino` and `size` covers atomic rename writes, which `writeJsonAtomic` uses); tests mocking `readFileSync` on `config.json` without changing file stats (stat-caching must be invalidated on write or kept inside `useRepoSettings` per-switch rather than hiding file changes in unit tests).
- **Type:** Improvement.

---

### 8. Provider cache hydration reads, zstd-decompresses, and JSON-parses every in-window cached commit twice (200 extra SQLite queries per provider on open/switch)

- **The win:** Cuts cache hydration time on every provider first load and app switch by **~45–58%**: measured **1.53 ms → 0.63 ms (2.41× faster)** on 200 GitHub-sized entries and **12.73 ms → 6.90 ms (1.84× faster, −5.8 ms)** on 200 OpenShift-sized (~40 KB) entries; scales linearly with `cacheLimit` (up to 1,000 commits) and runs across GitHub, Jenkins, OpenShift, and Sonar.
- **Where:**
  - `src/core/polling-service.ts:73-86` (`readCachedEntries` — called by `core/github/service.ts:238`, `core/jenkins/service.ts:281`, `core/sonar/service.ts:624`)
  - `src/core/openshift/service.ts:263-279` (`hydrateCachedCandidates`)
  - `src/adapters/cache/sha-sqlite-cache.ts:163-176, 205-221, 305-334` (`locate`, `peekAll`, `read`)
- **How to see it:** Run `profile-loading.tsx` (section 3) and `profile-regressions.tsx` (section 5):
  - When `everyCached` is `true` (every initial fetch / switch), `readCachedEntries` calls BOTH `cache.peekAll(repoPath)` (which reads, zstd-decompresses, and `JSON.parse`s every cached entry for the repo) AND `Promise.all(shas.map(sha => cache.read(repoPath, sha)))` — executing **2 × `shas.length` (e.g., 200) extra SQLite queries** (`snapshots` + `entries JOIN entry_bodies`) and decompressing/parsing those 100 entries a second time.
  - OpenShift (`core/openshift/service.ts:266-277`) calls `peekAll`, then loops sequentially calling `await cache.read(repoPath, sha)` for every in-window commit, decoding full Kubernetes Build objects twice.
  - The only reason `read()` is called on entries already returned by `peekAll()` is `touch()` (updating `accessed_at` at most once per hour).
- **The fix and its size:** Small (~30 LOC across `sha-sqlite-cache.ts`, `polling-service.ts`, `openshift/service.ts`):
  - Have `peekAll(repoPath, { touchShas })` (or a `touchMany(repoPath, shas)` method) return `accessed_at` in the single `peekAll` query and issue one batched `UPDATE entries SET accessed_at = ? WHERE provider = ? AND repo_hash = ? AND sha IN (…) AND accessed_at < ?` only for in-window SHAs whose `accessed_at` is older than `TOUCH_EVERY_MS`. Remove the duplicate `shas.map(sha => cache.read(...))` loop when `everyCached` is true.
  - **What could break:** Corrupt rows are currently deleted lazily by `read()` (`drop(db, found)`) while `peekAll()` only skips them; either keep `drop` on damaged rows in `peekAll` (when `canWrite`) or leave damaged rows to be overwritten on the next fetch.
- **Type:** Improvement.

---

### 9. Opening a 20,000-line CI log spends ~30% of open time (5.3–6.6 ms of 17.4 ms) running 10+ regexes per line in `parseLogLines`

- **The win:** Cuts `parseLogLines(20,000 lines)` from **6.58 ms to 1.42 ms (4.62× faster, saving ~5.2 ms — ~30% of `log of 20,000 lines: open until it shows`, 17.4 ms)**, and memoizing `texts` in `LogViewer` avoids re-allocating a 20,000-string array on mount/search. Hit every time a user opens a large GitHub Actions or Jenkins job log (scales linearly with log size — a 100k-line log saves ~26 ms).
- **Where:**
  - `src/tui/providers/shared/job-log-dialog.tsx:101-111` (`parseLogLines`)
  - `src/core/ci/log-excerpt.ts:24-26, 43-59` (`stripTimestamp`, `classifyLogLine`)
  - `src/tui/components/dialogs/log-viewer.tsx:116` (`const texts = () => props.lines().map(line => line.text)`)
- **How to see it:** Run `bun run bench log` (17.4 ms open) and `profile-loading.tsx` (section 4: `parseLogLines` = 5.30–6.58 ms). Every normal log line currently executes:
  - `stripTerminalControls(line)` regex replacement even with no control bytes;
  - both `TIMESTAMP` and `BRACKETED_TIMESTAMP` `.replace()` calls;
  - 8 separate regex checks in `classifyLogLine` (`PIPELINE_BLOCK`, `/^\[Pipeline\]/i`, `TEST_PASS`, `TEST_FAILURE`, `/\bwarning\b[: ]/i`, `/^error:/i`, `/^\s+at\s/`, `FAILURE_WORD`, `THROWABLE`) before returning `"normal"`.
  - In `log-viewer.tsx:116`, `texts` is a plain function rather than a `createMemo`, allocating a new 20,000-element array each time `useLogSearch` or `useSidewaysReveal` reads it.
- **The fix and its size:** Small (~20 LOC across 2 files):
  - Guard `stripTerminalControls` with a fast control-char check; combine `TIMESTAMP`/`BRACKETED_TIMESTAMP` and check leading char (`0`–`9` or `[`) first; short-circuit normal lines in `classifyLogLine` with one cheap pre-filter regex (`/error|exception|fail|warn|passed|^\s*(?:at\s|[✕×✓]|\(fail\)|\(pass\))|^##\[|^\[pipeline\]/i`) before running the 8 specific regexes (measured **6.58 ms → 1.42 ms** with identical output).
  - Wrap `texts` in `log-viewer.tsx:116` with `createMemo`.
  - **What could break:** Any new log pattern added later to `classifyLogLine` must also be included in the pre-filter regex (prevented by keeping the pre-filter right above `classifyLogLine` with a comment and covering all patterns in `src/core/ci/log-excerpt.test.ts`).
- **Type:** Improvement.

---

### 10. Dashboard open mounts ~90 rows each with its own `width` signal, native `onSizeChange` listener, and `<For>` loop (~26 ms post-load mount, +7.3–9.4 MB heap)

- **The win:** Eliminates ~90 per-row signals, ~90 native `onSizeChange` layout callbacks, a redundant second reactive render pass across all mounted rows after layout, and ~90 inner `<For>` reconcilers on plain single-span events — estimated to recover **~8–15 ms (15–20% of Dashboard open)** and **~2–3 MB** of the 7.3–9.4 MB heap added on Dashboard open (closing the regression from `baseline.json`'s 6.7 MB). Hit every time a user opens the Dashboard.
- **Where:**
  - `src/tui/components/dashboard-event-text.tsx:161-217` (`row()`: per-row `createSignal(0)`, `onSizeChange`, `<For each={shown()}>`, `<Show when={pieces()}>`)
  - `src/tui/components/dashboard-view.tsx:165-188, 206-405` (header Event box, row `<For>` mounting `<DashboardEventText>` and 3 `onClick()` closures per row)
- **How to see it:** Run `profile-regressions.tsx` (section 3) and `profile-loading.tsx` (section 1):
  - `loadAppEvents` finishes at `+43.8 ms`, and events appear on screen at `+70.0 ms` (**26.2 ms** of Solid/OpenTUI mount & layout for ~90 visible+overscan rows), adding **+7.27 MB (+135,095 objects)** to the heap (`bench-reference.txt`: +9.4 MB vs 6.7 MB baseline).
  - Every row in `DashboardView` mounts `DashboardEventText`, which creates its own `const [width, setWidth] = createSignal(0)` and registers an `onSizeChange` listener on its Event `<box>`, even though every row in the table shares the exact same Event column width! First layout renders all ~90 rows at `width === 0` (untruncated), then all ~90 `onSizeChange` callbacks fire and re-evaluate `shown()` + `<For each={shown()}>` across all ~90 rows.
- **The fix and its size:** Small–Medium (~35 LOC across `dashboard-view.tsx` and `dashboard-event-text.tsx`):
  - Measure the Event column width **once** via a single `onSizeChange` on the Event header box in `DashboardView` (passing `eventWidth: Accessor<number>` to `DashboardEventText`, falling back to a local signal only if omitted).
  - Fast-path plain single-piece rows (`!counts() && tail().length === 0`, true for all Git commits and most CI runs) to render a single truncated string child directly instead of `<For each={shown()}>` + `<Show when={pieces()}>`.
  - **What could break:** Narrow terminals where the header's padding differs from a row's padding (account for `paddingLeft`/`paddingRight` and the 2-column mark width when present, and keep `DashboardView` visual tests / `demo:golden` green).
- **Type:** Improvement (partially addresses a **regression** in Dashboard open time & heap since `106edf00`).

---

## Suspicions (not yet measured)

- `src/adapters/git/repo.ts:183-240`: `getCommitDetail` spawns 2 Git processes (`git log -1 --format=%B` + `git diff-tree --root --no-commit-id -r --raw --numstat -z`) on every selected commit when one `git diff-tree --root -r --raw --numstat -z --format=%B` (or `git show`) could fetch both body and file stats in one process (~20 ms → ~13 ms).
- `src/core/jenkins/service.ts:384-424`: `runRefresh` awaits `fetchJenkinsRunsForBuilds(runningRuns)` completely before starting `fetchForSHAs(window, "shallow")`, serializing 2 round trips whenever builds are running.
- `src/adapters/snyk/working-tree.ts:108-113`: `dependencyFingerprint` awaits `git rev-parse HEAD^{commit}` before starting `git status --porcelain=v1 -z` instead of `Promise.all` (runs on every refresh while an uncommitted Snyk scan is held).
- `src/adapters/github/api.ts:439-464`: `fetchRunArtifacts` fetches pages 2..5 sequentially even though page 1 already returns `total_count` (relevant only when a run uploads >100 artifacts during Copy run as JSON).
- `src/adapters/cache/cache-management.ts:36-79`: `getProviderCacheSummary` runs 4 correlated `SELECT COUNT/SUM` subqueries on `entry_logs` per `entries` row (and 4 on `artifacts` per `snapshots` row) when opening `:cache`, instead of a single pre-aggregated `GROUP BY entry_id` CTE.

## What I didn't reach

- Live network profiling of provider tabs against real or mock slow HTTP servers (GitHub GraphQL batching behavior under real RTT, Jenkins multibranch discovery with 25+ branch jobs, OpenShift watch reconnection under high event volume).
- Snyk CLI end-to-end scan time (`snyk test --json` followed by `snyk test --print-graph` and `markOverrides` Maven/npm registry lookups in `src/adapters/snyk/scanner.ts` — skipped proposing parallel `snyk test` in one worktree because concurrent Maven/package-manager execution could contend on shared files).
- Diff/Blame dialog load timings on very large files (`src/tui/components/dialogs/diff-blame-dialog.tsx` and `src/adapters/git/repo-diff.ts`).
- Guided setup / Menu server list lookup latency (`src/core/settings/lookup.ts`, `src/adapters/jenkins/job-list.ts`).
