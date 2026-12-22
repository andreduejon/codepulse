# Sonar provider

Sonar shows SonarQube Server's analyses matched to graph commits: each one's
quality gate, its four ratings and coverage, what changed since the branch's
analysis before, and a branch's open issues.

See [common provider behavior](README.md) for shared refresh, cache, and
diagnostic conventions.

## Configuration

Configure the provider per repository from `:providers`:

- Enable the provider.
- **Server**: the SonarQube Server's HTTPS address, without credentials
  (`https://sonar.example.com`).
- **Token variable**: the environment variable holding a Sonar user token. Default:
  `SONAR_TOKEN`. It is sent as a Bearer token. Or set **Token from** to
  `command` and enter one that prints the token. See [Tokens](README.md#tokens).
- **New project**: a project's exact key, as Sonar shows it on the project's
  page (`2598_shop:web`). A repository can have several (a frontend and a
  backend analysed apart). A project in the list is removed with its row's
  forget key, like a Jenkins job. The tabs and the Dashboard show the project's
  name as Sonar has it. Its list offers the keys written in the repository
  (`sonar-project.properties`, `pom.xml`, `build.gradle`, `build.gradle.kts`,
  the `Jenkinsfile`; one commented out or set from a variable is left out),
  then the first 100 projects on the server whose name or key holds the
  repository's name.
- Cache count (`50`, `100`, `200`, `500`, `1000`, default `200`): how many
  commits keep their analyses on disk.
- Fetch size (`10`, `20`, `50`): how many analyses are read per branch.
- Auto refresh (`off`, `2m`, `5m`, `10m`): look for new analyses and queued
  scans while the Sonar view or the Dashboard is shown. Default `2m`.

Credentials remain in environment variables and are not written to config.
Codepulse reads the newer quality model of SonarQube Server 10.8 and later
(Security, Reliability, Maintainability and Security hotspots reviewed, each
rated A to E). SonarQube Cloud and pull request analyses are not supported yet.
A token Sonar refuses (401), or a login page answering instead of Sonar (a
single sign-on proxy: a redirect to another host, or a web page whatever its
status), stops the automatic requests until Reload. A redirect on the server
itself (a moved path) is followed. A project the token may not see (403), or a
key Sonar doesn't know (404, a typo: `Sonar has no project 2598_shop:wbe`), is
that project's error: the banner names it, the others are still read, and auto
refresh keeps its pace while one of them answers. When Sonar knows none of the
projects, the banner points at the server's address too. A branch deleted
between Sonar listing it and codepulse reading it is no error.

## Matching and refresh

Sonar answers per branch, not per commit. Each fetch lists every configured
project's branches and reads the analyses of the main branch and of each branch
the graph shows, but only of a branch with an analysis newer than when it was
last read, a few branches at once. A branch read whole is kept even when
another fails, which is read again next time. Each analysis names its commit
(`revision`), and that is the commit it shows on. An analysis that names none,
or only part of one (a short hash), shows on no commit. A Jenkins multibranch job passes a branch named `feature/x` as
`feature%2Fx`: codepulse reads it as `feature/x`, unless the graph has a branch
named `feature%2Fx` itself. The gate's outcome comes with the measures, and its
conditions are read for each branch's newest analysis and for a failed one.

A commit analysed again (a scan run twice, a gate changed) counts as its newest
analysis of each project and branch says: a failure fixed since shows passed.

Sonar processes scans in a background queue, which can be hours behind. A scan
still waiting there has a branch and the time it came, but no commit yet:
codepulse shows it on the branch's newest commit from before it came (the remote
branch's, when there is one), also when that commit was analysed before. While
it waits its turn it is **queued** (grey: hours, often a day), and once Sonar
has started on it **running** (blue, as a running build: a couple of
minutes), in the Last analysis column, the Quality tab and the Dashboard. Once
Sonar has processed it, the analysis takes its place. Sonar tells no position in
its queue to a token without administration rights.

After a day, Sonar keeps only the last analysis of each day. The cache keeps
what codepulse has read, for as many commits as Cache count, so a commit
analysed earlier that day keeps its analysis here. What changed since the
analysis before compares with the one just before, also one only the cache
still has. Only the configured projects' analyses on the configured server
show from the cache: a project forgotten goes with its badges. An analysis an
earlier codepulse kept without its build string stays, with its kept issues,
and gets the build once its branch is listed again. One kept before a measure
was added is read again from Sonar, while Sonar still has it: what Sonar no
longer has goes, its kept issues too.

## The Sonar view

- **Quality**: badges for the gate (`✓` passed, `✗` failed), then for each
  software quality its letter and how many issues it has open, and the
  security hotspots still to review: `S0 R16 M80 H3`. Each is in its rating's
  color: A in the theme's success color, C, D and E in its medium, high and
  critical severities' (green to red in most themes), and B mixed from A's and
  C's, so it reads apart from both in every theme. Under the mouse a badge names what it is, and below
  it says its rating, its count and how that moved since the branch's analysis
  before (`rated C · 11 open issues · 2 more than before`). The gate's says how
  it ended, of how many conditions. A click opens the Quality tab,
  where the coverage is.
- **Last analysis**: when the commit was last analysed, `queued` while its scan
  waits in Sonar's queue, or `running` (in the running color) while Sonar
  processes it. Under the mouse, the full date, and each scan in the queue (two
  pushes before Sonar caught up are two), with since when it waits or is
  analysed, and, when several, each named by its branch (its project in front
  with several projects, then also for one scan alone).

A commit analysed by several projects shows the failed one first, else the
newest.

## Quality tab

A tree, as a CI tab's builds: **Reload commit**, **Copy analysis as JSON**, a
summary row (`total analyses 2`: every analysis of the commit, the earlier ones
too, not a scan still to come), then on its branch below it each scan in
Sonar's queue (`queued 3h ago ●` grey while it waits, `running 1m ago ●` blue
once Sonar has started on it) and each project's and branch's newest analysis
of the commit, with when it was analysed and how its gate ended as its mark on
the right (`1h ago ✗`). A row is named by its branch, as a CI run (`main`), with
its project in front when Menu → Providers has several projects, or the commit
has analyses of several (`web · main`).

- **Build**, when the pipeline that scanned it named one: the scanner's
  `sonar.buildString` as the pipeline sent it, whatever its CI (a Jenkins job
  can send `-Dsonar.buildString=${BUILD_TAG}`). Enter copies it. No row when the
  pipeline sends none.
- **Conditions**: each measure the gate asks about on new code, what the
  analysis measured and the gate's threshold (`72.5% / 80%`), and its `✓` or
  `✗` on the right.
- **Measures**, numbers only: each software quality's open issues (the hotspots
  still to review for Security hotspots) and its rating's letter on the right in
  its color, then the coverage and the duplication. How a
  count moved since the branch's analysis before is in the graph's badges, under
  the mouse, and Copy analysis as JSON has the values before.
- **Earlier analyses of this commit**, closed: the commit analysed again (a
  scan run twice, a gate changed), each with its mark, and its build muted
  after its date when its pipeline named one.

Copy analysis as JSON copies the commit's analyses, their builds, their
conditions, their measures and the ones before, and each scan still to come,
queued or running and since when, for a reader or an AI assistant. `o` on an
analysis opens it on the server. Opened from a Dashboard event, the tab starts
on its analysis or queued scan (an earlier analysis's folded node opens), once:
the cursor is then the user's.

Reload commit reads every branch again, through the same queue as every fetch:
one at a time, its row busy (`fetching analyses…`) until done, also while it
waits for a fetch already running. While Sonar can't be asked (no token, no
server), the row is muted and the cursor passes it, as the other providers'.

## Issues tab

Shaped as Snyk's Vulnerabilities: **Reload commit**, **Copy issues as JSON**,
**Group by** (severity, quality, file) and a filter, then the open issues of
each analysis (a node of its own for each when the commit has several, named
as in the Quality tab).

- **By severity**, worst first: each severity in its color with its count. **By
  quality**: Security, Reliability, Maintainability, each issue with its
  severity's triangle on the right. **By file**: the files with the most issues
  first, each closed until opened, by name (with its folder only when two files
  share one), each issue with its triangle. A group without issues is muted and
  the cursor passes it, as Snyk's empty severities.
- An issue opens to one fact a line: its whole message, where it is (its file
  and line, or its line under a file's group), its folder, its rule, its
  quality (unless its group is one) and when it was created. Enter copies the
  line's fact, the place as its whole path and line.
- The filter keeps the issues whose message, file, rule, severity or quality
  holds what is typed (`security`, `Signature.java`, `java:S4790`), and counts
  them (`2/4`). When Sonar has more than were read, it says so (`500 of 1234`).
- Copy issues as JSON copies the issues the filter keeps, each with its
  severity, quality, rule, message, file, line, creation date and link.

Sonar keeps issues only for a branch's newest analysis. So each fetch reads
the open issues of each branch's newest analysis it finds, and the cache keeps
them with the analysis, apart from the analyses themselves: once a newer one
comes, the older analysis still shows the issues it had. Which analysis is a
branch's newest is as Sonar lists the branches, at each fetch and after every
read of issues: issues read while Sonar finished a newer analysis of the
branch are dropped, the tab's read too, as they may be the newer one's. One
read of an analysis's issues runs at a time, and an earlier one's answer never
replaces a later one's. An analysis codepulse never saw as its branch's newest
(processed and replaced while codepulse wasn't running, or of a branch Sonar no
longer has) has none, and says so. One whose issues aren't known yet, with
nothing reading them (Sonar not asked yet, or not answering), says `Its issues
aren't read yet. Reload commit reads them.` Reload commit reads the newest
analysis's issues again, triaged in Sonar meanwhile, its row busy until then.
If that read fails, the issues kept stay.

Up to 500 are read per analysis, the worst first: Sonar answers by date, so a
branch with more is read a severity at a time, from blocker down, an issue of
several severities once, at its worst. A severity cut short says how many Sonar
has (`120 of 734`). `o` opens an issue on the server, a project its open issues,
and a group those of its severity, quality or file.
