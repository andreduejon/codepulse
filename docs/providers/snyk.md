# Snyk

Codepulse runs Snyk Open Source against exact commits and displays normalized
vulnerability snapshots in the graph. Raw Snyk output is not stored in the
Codepulse cache.

See [common provider behavior](README.md) for shared cache and diagnostic
conventions.

## Requirements

- Snyk CLI available on `PATH`
- Auth token in `SNYK_TOKEN`, another configured environment variable, or from a command (**Token from**, see
  [Tokens](README.md#tokens)): it is asked for only when a scan runs
- Supported dependency manifests in the repository
- For the repository's projects, as Snyk resolves them: Java with Maven (`mvn`, or a committed `mvnw` beside each
  `pom.xml` or in a folder above it, `mvnw.cmd` on Windows) for `pom.xml`, Java with Gradle (`gradle`, or a committed
  `gradlew`, `gradlew.bat` on Windows) for `build.gradle`, Bun for `bun.lock`, Go for `go.mod`. npm, pnpm and Yarn
  lockfiles need nothing: Snyk reads them. pnpm or npm on `PATH` gives the override hints.

**Menu → Providers → Requirements** lists the CLI and each of these this repository needs, found as scans find the
projects (a `package.json` beside its lockfile, nothing under `node_modules`), with its version, `not on PATH` or `doesn't
run`. pnpm and npm each have a row, and one found is enough, so the other missing isn't listed. Under the mouse a row
says what needs it, or, when it is missing, what happens without it and how to fix it; `enter` on its row checks it
again.

Enable Snyk in **Menu → Providers**. Configure concrete local branch names for automatic branch-tip scans. Patterns and remote branch names are not supported.

## Scanning

- Select a commit, press **Enter** to open details, select **Scan commit**, then press **Enter**.
- Run **Rescan commit** to replace an existing result with a fresh scan.
- Configured local branch tips scan automatically, on every view from when
  the repository loads, when their exact commit has no cached result. Each new
  tip scans once. A tip whose scan is stale is scanned again when codepulse
  opens or reloads ([Stale scans](#stale-scans)). A tip's automatic scan that
  waits in the queue doesn't run once its branch is taken out of the setting,
  moves or is deleted, nor a stale rescan once **Rescan stale** is turned off
  or **Stale after** no longer finds the scan stale. Switching back to a
  repository, `:reload`, or the guided setup's **Save**, its branches show at once, but nothing scans until
  Git has read them again: a tip may have moved meanwhile, and an automatic scan still queued is asked again only if Git's read still wants it. A cache that can't be read (said
  in Debug) starts no automatic scan: it isn't taken for a missing one.
  Manual **Scan commit** / **Rescan commit** still run from details.
- **Latest tag** (Menu → Providers → Snyk, off by default, `scanLatestTag` in
  the settings file) scans the newest tag on each configured branch as the
  branch's tip is scanned, stale scans included: often it is what runs in
  production. The newest is the last by date (an annotated tag's own, else its
  commit's) of the tags the branch contains, then by version. It is looked for
  on the remote branch where the local one is behind. A tag two branches share,
  or one on a commit that has a scan, costs no further test. A branch the
  releases aren't merged back into gives its own newest tag, which can be an old
  release.
- `codepulse scan` scans the branches' tips and latest tags without opening codepulse, from cron,
  `launchd` or Task Scheduler, into the same cache, for one repository or with `--all` for every one ([usage guide](../usage.md#scans-without-opening-codepulse)).
  A branch that is only behind its remote branch is scanned there as the remote has it.
- Scans include development dependencies (`--dev`) and run sequentially in
  detached temporary Git worktrees. Current checkout remains unchanged.

### The working tree, before a commit

In the Snyk view the uncommitted node shows Snyk's tabs instead of its files (the Git view lists them). Its
**Scan working tree** scans the files as they are now: changed, staged and new ones, not the ignored. It runs only when
you ask: each `snyk test` run can count towards your Snyk test allowance.

- Codepulse copies your index, adds every file to the copy and makes a commit of that, which it scans in a temporary
  worktree like any commit. Your index, files, branch and stash stay as they are; the commit has no branch or tag, so
  Git's garbage collection removes it later. Untracked files that `.gitignore` doesn't exclude go into that commit too, so a large
  untracked file (a dump, a build output) is stored in `.git/objects` until Git prunes it (two weeks by default), and
  makes the snapshot slower: ignore such files.
- **NEW** and **FIXED** compare with HEAD's scan, or with the nearest earlier commit that has one: what your change
  adds shows as `new` before you commit it.
- The result is kept in memory only, never cached: there is no commit to keep it under. It is of HEAD and the contents
  of the dependency files you changed (manifests and lockfiles of any ecosystem Snyk scans: `package.json`, `pom.xml`,
  `go.mod`, …, and the files that hold their versions: `gradle.properties`, `libs.versions.toml`,
  `Directory.Packages.props`, `pnpm-workspace.yaml`). Each time Codepulse reads the working tree again, it compares them: once a dependency file's contents
  change (also one version for another), a new one appears, or HEAD moves (a commit, another branch), the result goes.
  Editing other files keeps it. A scan whose dependencies changed while it ran shows nothing. Switching repository
  clears it too. **Rescan working tree** scans again.
- Scans keep running when you switch to another view; only switching repository or
  opening `:cache` stops them. The footer shows **Snyk scanning** while they run, in
  every view. A scan that fails outside the Snyk view shows its error in the
  banner; close it with `✕` or `:clear`, or open the Snyk view.
- For Bun, Codepulse needs a local Bun executable. It runs
  `bun install --yarn --frozen-lockfile --ignore-scripts` in the temporary
  project directory, then scans the generated Yarn lockfile. It verifies that
  the committed `bun.lock` was not changed. Missing Bun or failed conversion
  must not be reported as a clean scan based on an npm fallback.
- For Maven, Snyk runs Maven to resolve dependencies, so Codepulse needs Java
  plus `mvn` on PATH or a committed Maven Wrapper (`mvnw`, `mvnw.cmd` on Windows)
  beside the `pom.xml` or in a parent directory. Without either, Maven projects
  are listed as skipped. The first wrapper run downloads Maven and needs network
  access; private repositories need a working `~/.m2/settings.xml`.

Each result is a snapshot of that commit against Snyk vulnerability data at displayed scan time. Cached results do not expire automatically.

## Scan outcomes

- **Complete scan** — all supported discovered projects produced a result.
- **Partial scan** — some projects produced results while others failed. The
  result can under-report vulnerabilities.
- **No supported project** — Snyk found no supported dependency project. The
  banner reads **No supported dependency project** · Snyk with the supported
  managers below. Nothing is cached, and this is not a clean result.
- **Failed scan** — authentication, dependency resolution, repository setup, or
  Snyk execution failed. When Snyk could not resolve any project, the banner names
  each manifest with Snyk's reason (**Could not resolve any project**).

Python projects (`requirements.txt`, `Pipfile`, `pyproject.toml`) need their
packages installed for Snyk to resolve them. Scans run on a clean checkout, so they
usually fail with Snyk's *Something went wrong getting dependencies*.

A partial scan shows a notice under **Vulnerabilities** naming the projects that
failed (**Partial scan · N projects failed**). It does not replace an existing
complete snapshot, unless you rescan the commit yourself (**Rescan commit**): then
it is stored, so its failed projects stay visible. When an automatic scan comes back
partial and a complete snapshot exists, that commit's **Vulnerabilities** tab shows
**Partial rescan** with *Kept the last complete scan for this commit.* until a scan
of it succeeds. Fix the project or environment problem, then scan again. Technical
details appear in Debug.

## Display

Graph shows four severity counts for exact scanned commits:

```text
C0 H2 M0 L4
```

Zero counts remain visible in muted color. Unscanned commits show placeholders.
A click on a commit's counts opens its **Vulnerabilities** tab.
A partial scan adds a `?` in the warning colour after its scan time (zero findings
there is not a clean result), and a commit being scanned says `scanning…`. The **Vulnerabilities** tab lists findings by severity, dependency, installed version, and fixed version when available. Stashes appear only in the Git view.

For multi-project repositories, Codepulse keeps successful project results when
another project fails and labels the result with the failed project count. Snyk
leaves projects it cannot resolve (for example a vendored `package.json` without
a lockfile or `node_modules`) out of its JSON findings and only prints them on
stderr; Codepulse reads them from the graph run, so these scans are partial too
and name the failed manifests. Snyk's reason under each manifest is kept, on one
line without worktree paths or debug hints (long build output is shortened), and
shows in the notices under **Vulnerabilities** and **Dependencies**. *Missing
node_modules folder* says the project needs a lockfile: scans run on a clean
checkout, so `npm install` would not help. Without a reason, Dependencies falls
back to *Snyk returned no dependency graph*.

### Stale scans

A scan says what was known when it ran. Snyk publishes new vulnerabilities every
day, so a scan older than **Stale after** (Menu → Providers → Snyk: `1d`, `3d`,
`5d`, `7d`, `10d` or `14d`, `7d` by default, `staleAfterDays` in days in the
settings file) shows its scan time in the warning colour, in the Snyk view and on the
Dashboard. Its counts keep their colours: what it found is still there, and
there may be more now. Under the mouse, its date is in the warning colour too,
and it says that new vulnerabilities may have been published since. **Rescan commit** in its details
scans it again.

**Rescan stale** (Menu → Providers → Snyk, on by default, `rescanStale` in the
settings file) scans a configured branch's tip again once its scan is stale:
when codepulse opens, and when it reloads (`:reload`, or `r` on the Dashboard).
Each stale scan is rescanned at most once a session, so a reload while the new
scan is fresh, or after a rescan that failed, scans nothing. Only a rescan that
got no token (its command not signed in) is tried again: sign in, then `:reload`.
A stale rescan reads its cached scan again as it starts: a fresh one another
window saved meanwhile shows instead, and a cache that can't be read then
scans nothing until the next reload.
A scan runs `snyk test --all-projects` for its findings, and may run it again
for the dependency graph. Each `snyk test` run can count towards your Snyk test allowance.
Auto refresh never rescans,
not even when a branch moves to a commit with a stale scan: that waits for the
next reload. Older commits and other branches only show as stale. The old scan
shows until the new one is in, and a complete one stays when the new one comes
back partial.

On the Dashboard, a stale scan of a branch's tip stays however far back its
window reaches: what that branch has may not be safe today. A stale scan of
an older commit leaves it with the window, as every event does.

Snyk Open Source only scans supported manifests and lockfiles. Unsupported ecosystems or lockfiles produce no usable project result. Add a lockfile Snyk supports, then scan again.

### Changes against an earlier scan

When an earlier commit has a scan, Vulnerabilities ends with two folded trees after
a blank line: **NEW** lists the findings this commit added (they also stay under
their severity, with a muted **new** before the score), and **FIXED** the earlier
scan's findings this commit no longer has. Both headings are muted, so the
severities keep the attention, and name the scan they compare with:

```text
▸ NEW  against parent 4c5d6e7           1
▸ FIXED  against parent 4c5d6e7         1
```

When nothing changed, both show `0`. The compared scan is the first parent's. Without one, the nearest scanned commit further
down the first-parent line stands in: `against 1a2b3c4, 3 commits back`. The further
back it is, the more of the commits in between the changes include, and scans from
different days can also differ because Snyk's database changed. Nothing is scanned
for the comparison: with no scanned commit below, NEW and FIXED do not show. Merge
commits follow their first parent.

A vulnerability stays the same finding across a version bump of its package, so a
bump that keeps it vulnerable is neither new nor fixed. Type `new` or `fixed` in the
filter to see only that tree.

### Dependency graph capture

Scans also capture dependency graphs for committed `package-lock.json`,
`npm-shrinkwrap.json`, `bun.lock`, `pnpm-lock.yaml`, and `yarn.lock` (Yarn 1–4)
projects, and for committed Maven `pom.xml` files. Codepulse runs a separate
`snyk test --print-graph --all-projects --dev` after findings collection, in the
same worktree. Other package managers (for example Gradle) retain vulnerability
scanning but are not part of dependency graph support yet. Local npm/pnpm/Yarn
executables are not invoked for these lockfile scans.

Every tracked `pom.xml` is its own project, matching Snyk: aggregator parents and
modules alike, each listed under its own path. A module that depends on a sibling
module shows that sibling as a leaf; its dependencies are under the sibling's own
project. Snyk's Maven graphs carry no scope labels, so Codepulse reads the Maven
scope from each node: `test` is dev, and `compile`, `provided`, `runtime`, and
`system` are prod (`provided` libraries still run, supplied by the server). A
`pom.xml` without a returned graph is listed as failed; check that Java and Maven
can resolve its dependencies (`mvn dependency:tree`), then scan again.
Maven build plugins (`<build><plugins>`) and their dependencies are not part of
Snyk's graph or findings, so a clean result does not cover the build toolchain.

One project is taken per `package.json` directory. A `packageManager` field picks
its lockfile; otherwise an npm lockfile wins, as Snyk scans it first, then pnpm,
Bun, and Yarn. When Snyk returns a graph for a different lockfile than the one
picked, the project is listed as failed with a reason; set `packageManager` to fix
it.

Graphs need a second Snyk run. For Maven this resolves dependencies again: about
10 s for a 5-module project, after the findings run has filled `~/.m2`.

Graphs, scopes, and per-project failures are cached with findings. A graph
failure does not discard usable vulnerability results. Returned graphs from an
incomplete graph command are marked incomplete, not a successful empty tree.

### Dependencies browser

**Dependencies** is always available beside **Vulnerabilities** and **Info** in
the Snyk view, including before the first scan. Use **Scan commit** in either tab.
When a project has no graph, its header stays in the tree and a notice pinned at
the bottom of Dependencies explains why: **N projects failed, M skipped**, then each
manifest path with its reason (for example, Bun missing). The notice belongs to the
selected commit; close it with `✕` until the next scan of that commit. A scan with
findings but no dependency graph says so inside the tab. Findings are retained either
way; a scan that cannot run at all (no supported project, Snyk missing,
authentication, unusable output) shows a red error in the banner above the command
bar.

- Scanned files/projects are bold root headers (like severity headers), with
  direct dependencies visible and a right-aligned package count: `N`, or
  `matches/total` while filtering; the filter row shows the overall count the same
  way. Headers show only the manifest path. Headers with nothing to open (no matches, failed/skipped) stay listed, muted
  with `·`, and are not cursor stops. Module groups appear only when a lockfile
  produces multiple graphs. Use **Up/Down** to select a row, **Enter** or a left
  click to expand/collapse; closing a node closes everything below it. On a leaf,
  **Enter** copies its full `name@version`. **Left/Right** switches tabs.
- Maven coordinates show as `artifact@version`; the cursor row shows the full
  `group:artifact@version` (banner-scrolling when clipped), which Enter copies.
- Only development dependencies show a muted **dev** flag, aligned right.
  Production and unknown scopes are unmarked; an absent flag does not prove
  production scope. Repeated packages show a muted **repeated** word (Snyk lists
  their dependencies once; they still expand to the same children); a package that
  depends back on an ancestor shows **circular** and stops there.
- A **Scope** row above the filter cycles `[all]` → `[prod]` → `[dev]` (Enter or
  click). It filters direct dependencies (where devDependencies are declared) and
  keeps their whole subtrees; `prod` is everything not flagged dev. Counts and
  filter matches follow the scope.
- For npm, Yarn, pnpm, and Bun projects, direct dependencies take their scope from
  the `package.json` next to the scanned manifest (`dependencies`,
  `optionalDependencies`, `peerDependencies` → prod; only `devDependencies` → dev),
  because Snyk flags runtime packages as dev when dev tools also use them. Without
  a readable `package.json`, Snyk's flags stay. Every row below a direct dependency
  inherits its scope. Snapshots scanned before this change need a rescan.
- A **Group by** row above Scope cycles `[tree]` → `[package]`. The package view
  lists unique `name@version` packages A–Z (versions of one package sit together),
  with muted **direct** (declared directly) and **dev** (reached only through dev
  dependencies) markers; each opens to the direct dependencies that pull it in.
- **Copy dependencies as JSON** (below Rescan, when a supported project was found) copies commit, scan time, Scope,
  filter, and per project a flat package list (`name`, `version`, `direct`, `dev`,
  `pin` (`override` or `managed`) and `removable` when set, `via`, plus `severity` and `vulnerabilities`: the package's own worst severity and
  CVE or Snyk IDs, `null`/`[]` when it has none), respecting the active Scope and
  filter. Graphs stay out (they are large); finding details live in **Copy scan as JSON**.
- Vulnerable packages show a `▲` in their highest severity's colour, on
  every occurrence in both Group by views; only the package itself is marked, and
  nothing opens for findings. Press **v** on a marked row to open Vulnerabilities
  filtered to its `name@version` (the footer shows the hint): that package's own
  findings in every manifest, not those of packages it pulls in. Scores, exploits and
  fixes live in Vulnerabilities. A legend (`▲ critical  ▲ high  ▲ medium  ▲ low`) is pinned below the
  tab when the scan has findings. Leaves sit one space after their connector.
- Packages whose version the project forces carry a muted **override** keyword,
  in both Group by views. For pnpm it comes from the `overrides:` section of
  `pnpm-lock.yaml` (what pnpm applied from `pnpm-workspace.yaml` or `package.json`).
  npm reads `overrides`, Yarn `resolutions` and Bun both, from the `package.json`
  beside the lockfile; workspace packages' own fields are ignored, as the package
  managers do. npm's `$name` references take the project's own range for `name`.
  A package is marked when its name matches and, for a version range, its version is
  in range. A parent selector (`express>path-to-regexp`, a nested npm object, or
  Yarn's `express/path-to-regexp`) marks every matching version of the target. A
  selector's own range (pnpm's `lodash@<4.17.21`) is not checked, so a package that
  already resolved to the forced version is marked too. Type `override` in the filter
  to list them with their paths.
  Snapshots scanned before this change need a rescan.
- **removable** follows **override** when the override could go: every package that
  asks for the target (or the project's own `package.json`, for a direct dependency)
  would, without it, already resolve to a version the override allows, taking the
  highest published version in that parent's range. Packages that only list the
  target as a peer dependency accept what the others resolve, so they count only
  when every parent is a peer. An exact override version
  (`0.1.12`) counts as allowing only that version, so it stays removable only until a
  newer version in a parent's range is published. Parents' ranges come from the
  registry through `pnpm view` (or `npm view`, whichever is on PATH, for every
  package manager), run from the repository root, so its `.npmrc` registries and
  credentials apply; answers are cached per repository (a version's dependencies for
  good, version lists for a day). Aliases (`npm:`), `workspace:` and other non-range
  versions, or an unreachable registry keep the override without **removable**. Type
  `removable` in the filter to list them. On Windows a `.cmd` shim (Node's npm, pnpm
  from corepack or a global npm install) is started through its Node, never through
  `cmd.exe`.
- Maven packages pulled in through another dependency carry a muted **managed**
  keyword when the POM's effective `<dependencyManagement>` pins them: its own
  entries, then those of its parents found in the repository (at `relativePath`,
  default `../pom.xml`, or by coordinates), then in-repo BOMs it imports with
  `<scope>import</scope>`. `${property}` versions resolve with the POM's own and
  inherited properties and `project.version`; a known version must match the one
  Snyk resolved, while one set outside the repository (a Spring Boot parent, say)
  marks by name. Only packages that some other dependency pulls in are marked; a
  package that is only declared directly is not, even when `<dependencyManagement>`
  supplies its version. A package declared directly and also pulled in by another
  dependency is marked, since the marker belongs to the package, not to one path.
  Parents and BOMs outside the repository are not
  read, so their pins are not marked: **managed** shows the pins your repository
  declares, not everything a platform BOM (Spring Boot, Quarkus) manages, which is
  often most of the tree. Type `managed` in the filter to list them.
- A **managed** pin is also **removable** when every dependency that brings the
  package already asks for the pinned version or later, so Maven would pick at
  least that version without the pin. Their POMs are read from the local Maven
  repository (`~/.m2/repository`, or where `settings.xml`, `.mvn/maven.config` or
  `MAVEN_OPTS` put it), where Maven saved them while Snyk resolved the tree.
  Nothing is downloaded. The pin stays without **removable** when a POM is not
  there, for a version range or an unknown property, for a package also declared
  directly, when a dependency asks for a variant of it (a test jar, a classifier),
  and for any version that is not plain numbers (`1.0-rc`, `1.0-1`), since Maven
  orders those in ways this check doesn't. Scans made before v0.18 show it after
  **Rescan commit**.
- Type `pinned` in the filter to list **override** and **managed** packages
  together; the rows keep their own keyword.
- Filter hits are highlighted in the package name in the Snyk colour (both tabs
  highlight matches in row text). Sibling rows reserve the `▲` column when any
  sibling has one, so `dev`/`repeated` line up per level. Filter counts (`N/M`)
  are muted.
- Nesting shows each dependency's path. Failed/skipped-project reasons remain
  visible even when their groups collapse.
- **Rescan commit** refreshes findings and graphs together. Existing tree data
  remains inspectable while scanning.

Below the scan action, each tab shows its Copy, Group by (and Scope) and filter
rows only when it has something to browse: Dependencies when a supported project
was found, Vulnerabilities when the scan has findings. Otherwise only the scan
action remains. Both filters use a placeholder-only input: **Enter dependency filter…** or **Enter vulnerability filter…**.
Unscanned commits do not show a filter. Click the input or select its row with
**Up/Down** to type immediately. **Enter/Esc** stops editing without clearing the
filter; **Esc** again clears it. Leaving and reselecting the row automatically
starts editing again. While editing, Left/Right moves the text caret
instead of switching tabs; app shortcuts are treated as filter text.
The native field stays in place when focus changes, using the repository path
input's subtle hover/focus background, muted placeholder, and accent caret.

Both filters are case-insensitive and use one rule: an exact `name@version` query
(an `@` after the first character) matches only that package itself, so a partial
version such as `lodash@4.17` matches nothing; anything else is a substring.
Vulnerabilities match substrings in package/version, title, CVE, Snyk ID, fix tag
(`upgrade`, `override`, `no fix`), exploit maturity (e.g. `mature`), manifest path,
and the direct dependency it comes through; Dependencies match package names and
the `override`, `managed`, `removable` and `pinned` keywords, and
matching paths expand through collapsed/repeated nodes. Filtering affects detail trees, not the Git
commit graph. No-match results retain failed/skipped-project coverage warnings.
**Copy scan as JSON** (below the scan action, when the scan has findings) copies the
parsed scan both views are built from: commit, scan time, `counts` (whole scan),
`filteredCounts` (what the filter shows), project status (graphs left out), the
active filter, and the findings it shows — handy as input for agent tools.

A **Group by** row above the filter cycles `[severity]` → `[dependency]` (Enter or
click). Both views follow the same rules: level-1 headers show their entry count
(`current/original` while filtering); headers filtered to zero stay listed, muted
with `·`, and cannot open; level 1 starts open (both levels in the dependency view), CVE details closed; CVE rows look
the same, with plain labels and the score in its severity color; CVEs sort by
severity, score, fix kind, then ID.

The dependency view groups entries under the direct dependency they come through
(the package itself when direct); group order is fixed by the unfiltered scan:
direct fix first, then override-only, then unfixable. Group names are bold, like severity headers. Inside, one row per package to
change — a muted `self` first for the dependency itself (vulnerable directly, or a
Snyk upgrade path), then overrides — with its entry count. CVEs nest under their
package; fix versions are in each CVE's details. Groups and
packages start open (two levels); CVE details closed. Group sizes sum to the total.

Closing any node closes everything below it: reopening shows its children closed.

Vulnerabilities use compact sections after one blank line: a bold `▾ HIGH` header
per severity with its count right-aligned (`12`, or `3/12` while filtering), and
one entry per Snyk advisory, manifest and package underneath. Each entry row
shows the CVE (several, comma-separated, when one advisory covers more than one; the
Snyk ID without a CVE) and, right-aligned, a red `!` for a mature
exploit, the CVSS base score in its severity color, and a fix dot colored like CI status:
green when bumping a dependency you declare fixes it, yellow when only the
transitive package has a fix (override), muted when no fix exists. Graph C/H/M/L
chips count the same unit as the tab: one per Snyk advisory, manifest and package, so
they can be lower than a per-CVE count. A legend
(`● upgrade ● override ● no fix ! mature exploit`) stays pinned below the scrolling
list, one blank row above it, while the Vulnerabilities tab shows findings. The score is CVSS base
severity (shown in the severity color); exploit maturity is separate and not part
of it. Expanding shows title, package, `via` direct dependency,
manifest, path count, exploit maturity, and the fix line (`Upgrade x 1.0 → 1.2`,
`Fixed in 11.0.25` — the lowest fixed version above the installed one). Maven
coordinates show as `artifact@version`; the full `group:artifact@version` appears
when the cursor is on the row and is what Enter copies. Every detail line (title,
package, via, manifest, paths, exploit, fix) is a cursor stop: long text
banner-scrolls and Enter copies.
License-policy issues are not shown. Severities with no (matching) findings are muted with a `·` marker,
aligned and not expandable; while filtering they still show `0/M`. The total
count sits at the right end of the filter row. Expansion choices survive filtering and return when it clears. Active-filter counts read `current/original`
for the total and each severity (for example, `3/12`), with
zero counts muted.
Filtering opens every matching path when the result fits in 200 rows; larger
results open one level, and each closed row shows how many matching packages lie
below it (`N+` when counting stopped early). Opening a row that would exceed
1,000 visible rows closes the other open branches, keeping the path to that row.
The 1,000-row limit and its notice remain for a single row with more children;
the filter still searches the full graph, so narrow it to reach remaining nodes.
Unusually cyclic graphs also have a bounded matching-path search. If that limit
is reached, the view explicitly marks matching paths incomplete; package match
counts still come from the full graph.

Scan timestamps appear in both JSON copies, not in the tree.

Each tab keeps its Group by, Scope, filter, open rows, and cursor while you switch
between tabs, for example after **v** and back. Selecting another commit or
rescanning starts both tabs fresh.

### CLI compatibility

The verified baseline is **Snyk CLI 1.1303.2**, with dependency graph schema
**1.3.0**. This is a tested version, not a claim that every earlier or later CLI
release is compatible. Codepulse does not impose an arbitrary maximum CLI
version: it validates graph schema, block framing, and references, and records
unsupported output as a graph failure while retaining valid findings.

`--print-graph` is undocumented, so its framing can change independently of the
graph schema. The upstream schema has been 1.3.0 since November 2022; that history
does not guarantee future CLI compatibility.
See the [schema 1.3.0 change](https://github.com/snyk/dep-graph/commit/b65c2f60613fdb8d6ceab011152df8d132a47d1e)
and [upstream schema reader](https://github.com/snyk/dep-graph/blob/master/src/core/create-from-json.ts).

## Cache

Normalized findings and dependency graphs are stored in the shared SQLite database under provider `snyk`,
isolated from other providers' snapshots and log artifacts:

```text
~/.cache/codepulse/cache.sqlite
```

Cache count can be `50`, `100`, `200`, `500`, or `1000`. Default is `200`. It limits commit scan
snapshots per repository. Least-recently-accessed snapshots are removed when the
limit is exceeded. Repository-wide 90-day inactivity cleanup also applies.
Snyk stores normalized
snapshots only, not log artifacts. Tokens and raw Snyk output are not stored.
Old snapshots without development-dependency and graph-coverage metadata are
discarded and rescanned; there is no cache migration.

The **removable** check also keeps registry answers (published version lists and
each version's dependency ranges) in its own table of the same database, per
repository and capped at 20,000 entries. They are not snapshots: the Cache screen
neither counts nor evicts them. Deleting `cache.sqlite` while Codepulse is closed
clears them with everything else.

## Security

Scans use detached temporary worktrees, so the active checkout remains
unchanged. This is not a security sandbox. Snyk may invoke package managers or
build tooling that execute repository-controlled code with current user
permissions and environment access. Enable automatic scans only for repositories
whose dependency files, build configuration, and scripts you trust.

On Windows, process-tree cleanup uses `taskkill` and cannot guarantee stopping
descendants after their process leader has already exited. Native validation of
this edge case remains release work.
