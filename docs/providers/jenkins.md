# Jenkins provider

Jenkins shows builds matched to graph commits, pipeline stages, and console
logs.

See [common provider behavior](README.md) for shared refresh, cache, and
diagnostic conventions.

## Configuration

Configure the provider per repository from `:providers`:

- Enable the provider.
- Set Jenkins username for Basic authentication.
- Set the environment variable containing an API token. Default:
  `JENKINS_TOKEN`. Or set **Token from** to `command` and enter one that prints
  the token, such as a password manager's. See [Tokens](README.md#tokens).
- Add HTTPS job or multibranch pipeline URLs without embedded credentials.
  **New job**'s list reads every job from Jenkins in one request (folders
  four deep), on the server of this repository's jobs or, without one yet, of
  another repository's signing in with the same username and token (the token
  is sent nowhere else; with none, the list says to add a job's address
  first): first those whose last build read this repository's remote (`Built
  from e-ant-backend`, however the address is written), then those whose path
  holds the repository's name, then its group, as whole words (`Named after
  e-ant`; `/`, `-`, `_` and spaces alike, so a group `e/ant` matches `e-ant`,
  but `api` doesn't match `rapid`). A job last built from another repository
  is never named after this one's name (`demo/shop-web` isn't `shop`'s), only
  its group, and not after a group named as the repository either. A job that clones the repository in a shell
  step (`sh "git clone …"`) records no remote, so only its name can match it.
  The other jobs show under `Other jobs` once something is typed, or at once
  when none matches. The list shows each job by
  its path (`e-ant/backend`), and a pick puts its address in the field. Typing
  narrows by either, and a whole address or path typed chooses that job, not
  the first one holding it; one listed already, none. Any address can be typed. Reading every job's last build
  is the request's cost: on a server too large to answer within 20 seconds, the
  list asks again for the jobs' names alone, and ranks them by name and group
  only. The answer is kept until Reload, for every repository signing in alike,
  the field left and opened again too; leaving the field stops a request still
  running, and that one is asked again.
- Cache count (`50`, `100`, `200`, `500`, `1000`, default `200`): maximum commit snapshots kept on disk.
- Fetch size (`10`, `20`, `50`): how many graph commits are queried, and how
  many recent builds to inspect per job.
- Auto refresh (`off`, `2m`, `5m`, `10m`): re-query running builds and look
  for new ones while the Jenkins view or the Dashboard is shown. Default `2m`.
  Git Auto refresh stays git-only.

Credentials are not written to config.
Jenkins sends the username and token using Basic authentication. Missing
credentials, login redirects, and HTML login responses are reported as setup or
authentication errors instead of build failures, for the console log too: a login
page is never shown as a build's log.

Stages come from the [Pipeline REST API](https://plugins.jenkins.io/pipeline-rest-api/)
plugin (`wfapi/describe`), which Pipeline installs usually come with. Without it, or
for a freestyle build, a build has no stages: it still has its **Console** row and
its test report. A failed stage request (other than missing) says so under the build.

## Multibranch pipelines

Job URLs are detected through the Jenkins API. Multibranch pipeline URLs load
enabled, buildable Workflow jobs automatically. Discovery includes 25 valid,
unique branch jobs: first the branches in the graph (local branches, and remote
ones without the remote's name), then the most recently built, then Jenkins API
order. This is one global limit across all configured multibranch parents, not 25
jobs per parent.

If more jobs are available, existing runs and badges from included jobs remain
visible, and a notice at the bottom of the Jenkins details gives the counts
(`Branch jobs · 25 of 61 read`) and says what they mean (`Branches in the graph
come first. Builds on the other 36 do not show.`). Remaining branch jobs are not
queried. The Debug dialog records the affected
parent URL and limit. Truncated discovery is not stored as an authoritative
cache refresh.

## Matching and refresh

Builds are matched through immutable SCM revision SHAs. Completed runs, jobs,
and stages are stored in `~/.cache/codepulse/cache.sqlite` under provider `jenkins`.
Console logs are fetched on first open. Completed-build logs are cached as
`log` artifacts in the same database when their commit snapshot exists.
Without that parent snapshot, the fetched log still appears but is not persisted
and does not recreate the snapshot. Cache count caps commit snapshots.
Deleting or evicting a snapshot cascades to its logs. Snapshot updates preserve
existing logs.
A build deleted in Jenkins stays in the local cache.
Auto refresh re-queries the builds still running and asks each job for its
last build, listing only the jobs with a new one or one still running, so new
builds appear. Reload and Fetch (`:reload`, `f`) list every job again. Scrolling outside fetch size reads disk cache only — it does not
query Jenkins. Details include **Reload commit** (Enter hint: `reload`) to query
the selected SHA; a failed reload shows its error in the banner.

Aborted builds show as cancelled (`○`, a grey chip in the graph) like aborted
stages, and not-built builds as skipped. Under the mouse a commit's counts in the
graph say what they count (`1 aborted or skipped`), and a click on them opens its
**Builds** tab. Entering a commit's **Builds** tab opens its first failed build. In the console log, `r` reloads it (a finished build's cached log does not change).

A build lists its stages straight under it, each with its mark and nothing else,
like the OpenShift tree. A legend below the tree explains the marks:
`✓ passed  ● running  ✗ failed  – skipped  ○ aborted`. Times and test counts are
in the log viewer.

Enter on a stage opens only its part of the console log (from
`[Pipeline] { (Stage)` to the end of that block). The title names the stage and
its time (`Jenkins · main #41 · Unit tests · 3m 30s`). `←` / `→` move to the
previous and next stage, and `←` from the first stage shows the **full log**: a
summary first (each stage with its mark and time, then the test counts), then the
whole console. The marks sit in the line number column, so the stage names start
where the log text does. The footer says where the arrows go (`← previous stage`,
`← full log`, `→ first stage`) and leaves out the one that goes nowhere. A build
without stages has one **Console** row that opens the full log. A stage the log
does not mark shows the whole log too. Stage logs are cut from the same console
log, so they need no extra requests and work for cached builds.

In the log, `[Pipeline] { (Unit tests)` shows as the heading `▸ Unit tests`, and
the rest of the Pipeline markup (`[Pipeline] }`, `[Pipeline] // stage`) is muted,
also a parallel branch's opening (`[Pipeline] { (Branch: Unit tests)`), so only
its stage is a heading.

Fetch size controls both the graph commit window and recent builds inspected per
job. It is independent from cache retention.

## Tests

A finished build with a JUnit test report shows a **Tests** row after its
stages, with each failed test under it (`PaymentServiceTest › refundsTwice`, up
to 50). Its counts (`3 failed · 1,204 passed · 12 skipped`) are in the whole
build's summary. The report is read once the build has finished, together with
its stages, and cached with the build. Enter on a failed test opens its error and
stack trace in the log viewer (search, wrap), titled with the test, and `←` / `→`
move between the failed tests; `o` opens the build's test report. A build without a report has no Tests row.
