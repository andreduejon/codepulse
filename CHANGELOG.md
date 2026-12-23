# Changelog

All notable changes to this project will be documented in this file.

## [0.28.0] - 2026-12-23

### Added

- `codepulse scan [path]… --snyk [--fetch]` scans the branch tips that have
  no Snyk scan yet into the cache codepulse reads, without opening it: for
  cron, launchd or Task Scheduler. `--snyk` is required, so a scheduled line
  keeps its meaning when other providers can be scanned. It takes the branches
  set for automatic scans, each as the server has it when the local branch is
  only behind, so `--fetch` scans what the server has. A tip already scanned
  costs no Snyk test, and a stale one is scanned again when Rescan stale is on.
  It prints a line per commit
  (`develop  a796f2f  1 high, 1 medium`) and exits 0 when every tip is clean,
  1 with findings and 2 when a scan failed, a branch is missing or there is
  nothing to scan. Several paths, or `--all` for every repository opened in
  codepulse that has Snyk on and branches to scan, take one command: each
  prints under its path, and one that fails stops none of the others. It
  loads nothing of the terminal front end, writes nothing to the settings
  file, and can run while codepulse is open on the same repository. A token
  command gets no input and ends after 10 seconds, so one that would ask for a
  password fails instead of waiting. The usage guide has a crontab example.
- Menu → Providers → Snyk → Latest tag scans the newest tag on each of the
  branches set for automatic scans, in codepulse and with `codepulse scan`:
  often it is what runs in production. A tag on a commit that has a scan costs
  no Snyk test. Off by default.
- Between 80 and about 110 columns, where an event would have under 50
  columns, the Dashboard shows its branch and commit on a second row under
  it. Before, the event's text was cut to about 27 characters at 80 columns.

### Changed

- codepulse is faster:
  - It starts in about 92 ms instead of 123 (20,000 commits): the graph's
    first Git reads start before the screen is set up.
  - The Dashboard opens in about 42 ms instead of 67, with 3 MB less memory:
    its Git reads run side by side, it mounts fewer rows beyond the screen,
    reads nothing for a provider turned off, and remembers a repository
    without `origin/HEAD`. A held j/k builds the side panel where the cursor
    stops.
  - The next page of history is read while you look at this one: reaching
    the end waits about 36 ms instead of 86, and holding j no longer waits
    on Git.
  - Switching back to an app runs 3 Git commands instead of 7 when nothing
    changed, and reads the settings file once instead of nine times.
  - A commit with 5,000 files shows its Files list in 12 ms instead of 584,
    and a key there takes 0.3 ms instead of 51.
  - A 20,000-line CI log opens in about 14 ms instead of 18.
  - GitHub, Jenkins, OpenShift and Sonar ask for what doesn't depend on each
    other side by side: a Jenkins build's stages and test report, an unfetched
    pull request's head and base (one connection), OpenShift's namespaces
    (at most 4 requests at once), Sonar's projects. A Jenkins refresh after a
    new commit asks 3 requests instead of 27.
  - A long history and the CI logs take less memory: the Logs dialog keeps
    the last three logs shown, not every one.
- Going back four or more jobs in the Logs dialog reads that log again, with
  a short `fetching log…`.
- At 80 columns, where hiding providers would push the Dashboard's filter off
  its row, the count drops its total (`53 events` instead of `53 / 58
  events`). The repository's name stays whole and the filter where it was.
- The custom theme messages use British spelling (`unknown colour field`).
- The release builds and CI run on the macOS 26 runners.
- Dependencies: OpenTUI 0.9.19, Solid 1.9.21, TypeScript 7.1.2, Biome
  2.6.12. Seroval is no longer pinned: Solid's own range now takes 1.6.12.
  OpenTUI 0.9.19 draws a wide character such as 🚀 in a cut text, where
  0.9.12 left blank cells.

### Fixed

- A letter held with Ctrl, Alt or Option no longer acts as the letter alone
  anywhere: Alt+M no longer opens the Menu. Ctrl+F still pulls.
- The Menu stays where the wheel scrolled it while rows come in or change in
  the background. Before, Providers jumped back to the selected row, often
  its first, as the Requirements came in, and a click could land on another
  setting.
- A partial Snyk scan's `?` on the Dashboard says what it means under the
  mouse, on the event's text and on its time, as in the graph. Before,
  nothing on the Dashboard explained it.
- At 80 columns, hiding a provider on the Dashboard keeps the filter beside
  the modes and the repository's name whole. Before, the filter moved down
  and the name was cut to `…`.
- On macOS, stopping a Git command or a Snyk scan always stops what it
  started, such as an ssh waiting on a prompt. Before, a process being started
  at that moment could be left running.
- An error in a key handler, or in opening another repository, shows in
  Debug.

## [0.27.3] - 2026-12-22

### Fixed

- Snyk's scans no longer run the repository's Git hooks when they check out a
  commit. Before, a failing post-checkout hook failed every scan, and every
  hook ran with the tokens the scan withholds.
- On Windows, a tool's version check that runs out of time ends even when
  stopping its processes fails. Before, it could wait forever.
- `:reload`, Page size and Show all branches keep the selected commit selected
  and in view. Before, the cursor went to the checked-out branch and the graph
  to its top.
- A branch viewed on its own and deleted outside codepulse gives way to the
  usual graph. Before, its old graph stayed under a `Log failed` that came
  back after ✕.
- Blame keeps authors with wide characters, such as Chinese or Japanese names,
  inside their column, and `blame error` goes when `b` hides the blame.
  Before, those names spilled out of the column and the error stayed.
- A refresh at the end of history knows there is no more. Before, each refresh
  near the bottom ran one more `git log`.
- An empty untracked file shows `No changes`. Before, it showed an empty hunk.
- A skipped or queued GitHub job's log says `No log output.` Before, it said
  `Failed to load log`.
- An OpenShift object read that answers nothing keeps what was shown, or says
  `No object.` Before, it showed `1  null`.
- A time that can't be read shows no duration. Before, it showed `NaNs`.
- A drag over Menu → Prompts' Copy row while its list is open copies the text
  and leaves the list open. Before, the list closed as soon as the mouse was
  pressed.
- The cache screen's repository rows (name, size and clean-up date) can be
  dragged over to copy. Before, nothing on them could be selected.
- Help's footer says `page up/down`. Before, it said `pgup/pgdn`.
- A field's open list is as wide as its `Last built from …` line needs, up to
  its room. Before, the list was as narrow as its values and cut that line
  with room to spare.
- Closing a pull request file's diff opened from the Dashboard's details in a
  narrow terminal keeps the cursor on that file. Before, it jumped to another
  row.
- At 80 columns, opening or closing the bar with ▴ or ▾ shows no tooltip for
  the badge that moves under the resting mouse until the mouse moves. Before,
  a provider badge's tooltip covered the bar straight away.
- A field's list that holds only its server's line, such as a failure, no
  longer offers `↑/↓ navigate`. Before, the footer offered it with nothing to
  move to.
- The `?` after a partial Snyk scan's time in the graph says what it means
  under the mouse. Before, nothing on screen explained it.
- Jenkins Help says Basic authentication. Before, it said Basic auth.
- A file name with a line break stays on one line in the file list and the
  diff's title, the break shown as ␊. Before, it took two lines.
- Help's Dashboard `enter` and `s` rows wrap between words. Before, a line
  broke inside `(wide)` and `(compact details)`.
- The guided setup's Copy from shows the whole name while its list is open.
  Before, the start of a name that fitted was cut, as in
  `er-notification-service`.

## [0.27.2] - 2026-12-22

### Fixed

- Ctrl or Alt held with a Dashboard key does nothing. Before, they acted as
  the bare key: Ctrl+P changed and saved the mode, Ctrl+R refreshed, Ctrl+O
  opened the browser.
- Pressing Enter on a filtered Dashboard keeps the event it opened selected
  through a refresh. Before, the selection could jump to another event when
  the one selected before the filter was hidden.
- A commit dated far in the future no longer moves "since you last looked": a
  failure read after you left still counts as new. Before, it moved the line
  to the time you left, and such a failure didn't count.
- A GitHub run that finished and was deleted before the next refresh no longer
  shows as running. Before, it stayed running forever and its commit kept
  being asked about.
- `r` in a CI log that fails while the view shows no lines (issues or errors
  only) says so above "No log lines in this view.". Before, nothing showed
  that it failed.
- A Jenkins job address with a bare `%` (such as `100%_coverage`) shows its
  builds. Before, its builds failed to load.
- With Tall blocks on, the first click on the upper part of a commit's tall
  block turns ancestry mode on. Before, that click could do nothing and only a
  second one worked.
- A branch junction taller than the graph shows its commit's line when the
  cursor reaches it, so Enter opens a commit you can see. Before, only the
  junction's connector lines showed.
- With `diff.context=0` in Git, the diff's whole file shows every line around
  a change, and staged blame names the right line's author. Before, the whole
  file showed only the deleted line, and staged blame used the line above. The
  diff dialog now always shows three lines of context.
- Cancelling a Snyk scan while it checks out the commit also stops what Git
  started (a checkout hook, an LFS filter). Before, on macOS and Linux, those
  kept running after the scan stopped.
- Menu → Providers: Enter or a click elsewhere leaves an empty `New …` field,
  as Esc does. Before, Enter did nothing and every click on the Menu's rows
  and tabs was ignored until Esc.
- The guided setup's list stays below the banner when it opens above its
  field, so the chosen value's address and `Last built from` still show.
  Before, at 80x24 and 80x20 it covered them.
- Snyk lets go of a replaced graph after a reload, a branch change or a
  repository switch. Before, it could keep the whole old graph in memory
  (about 33 MiB on 20,000 rows).
- Snyk keeps only the last few scans opened from the cache in full, and an
  earlier one keeps its badge and is read from the cache again when shown.
  Before, every scan viewed stayed in memory for the whole session.
- Sonar keeps in memory only the issues of the analyses used last, and reads
  others from the cache when needed. Before, every issue list read stayed in
  memory for the whole session.
- A followed OpenShift log that never ends a line (progress output) is cut
  from the front once it grows large, marked with `…`. Before, it grew without
  limit.
- Leaving OpenShift no longer keeps the previous history in memory after a
  reload. Before, it could hold up to about 20 MB for a long history.
- Moving through the Files list of a commit with thousands of files is quick
  again. Before, each key checked every row against every other row (about 100
  ms a key at 5,000 files).
- After OpenShift replaces a pod or build under the same name, its dialog says
  the resource was replaced instead of showing the new one's log. Before, `r`
  in the log, or opening the log, could show the new pod's log as the old
  one's.
- Leaving GitHub, Jenkins or Sonar while another of its fetches runs cancels
  the fetch the view had queued. Before, it still ran after you left and
  showed loading.
- Reload commit that finishes after you closed the run's details reads no jobs
  again. Before, it started job requests that nothing could stop.
- When GitHub refuses the token for some commits and another request fails for
  another reason, automatic refresh stops and the token message shows. Before,
  the general "GitHub fetch failed." hid it and refresh went on.
- OpenShift finds the builds and deployments of SHA-256 commits. Before, the
  cluster refused the commit selector (too long for a label) and those builds
  were missing.
- A cached Snyk scan stays shown when another codepulse window moves the cache
  to its new layout at the same moment. Before, the scan could disappear from
  the graph and wasn't looked for again.
- OpenShift's Server can be cleared in the Menu and in the guided setup, like
  Sonar's Server and OpenShift's Console. Before, Enter silently refused an
  empty Server.
- A failed `r` in an OpenShift resource dialog keeps the log, object or events
  on screen and says why above them. Before, the error replaced what was
  loaded.
- Starting codepulse leaves a setting it refused (`"pageSize": "450"`) in the
  settings file for you to correct, and only adds what is missing. Before, it
  replaced it with the default, and the warning was gone after the next
  reload.
- `Already listed` goes away once ↓ has chosen a job that isn't listed.
  Before, it stayed red while the list's choice could be added.
- An open Dashboard shows a branch tip's Snyk scan when the scan becomes
  stale. Before, it only showed after you left the Dashboard and came back.
- A remote written as `https://github.com:443/…` uses GitHub's public API.
  Before, its requests went to GitHub Enterprise addresses.
- When Jenkins fails to return a build's stages, the message says "Jenkins
  stages failed." Before, it said "Jenkins fetch failed."
- `:reload` with an empty or unreadable graph clears GitHub's earlier error,
  and a refresh reads the pull requests even then. Before, the old error
  stayed and the refresh skipped the pull requests.
- GitHub no longer asks for pull requests after you left while its token
  command was still running. Before, both lists were still requested.
- An open diff of an uncommitted file is read again when the working tree
  changes, along with its whole file and blame, and keeps its scroll. Before,
  it kept the old diff, and `b` and `v` then showed the file as it is now
  beside it.
- The lines between hunks in the diff dialog follow the dialog's width after
  the terminal is resized. Before, they kept their old width.
- A hunk header too long for the diff dialog ends in `…`. Before, it was cut
  off at the dialog's edge.
- Sonar's New project suggests the project key the scanner reads: `demo\:shop`
  in `sonar-project.properties` is suggested as `demo:shop`, and a key on a
  pipeline line commented out with `#` isn't suggested. Before, both were
  offered as written.
- OpenShift's New namespace list says the request timed out when it did.
  Before, it said `OpenShift fetch failed.`
- Resizing a wrapped log keeps the current search hit in view. Before, the
  counter still said `2/4` while the hit was off screen.
- While a command, search or path is typed, the footer no longer offers `shift
  ←/→ switch repository`. Before, it offered it although those keys move the
  cursor in the input there.
- Switch repository's footer drops `q quit` while the path field is focused.
  Before, it offered it although `q` is typed into the path.
- `No Git repository there.` shows only while the path field is focused.
  Before, it stayed over the list's scroll marker after ↑ back to the list.
- Same-named repositories in Switch repository and the cache screen show the
  folders that tell them apart on Windows too, and `~` replaces only your home
  folder. Before, Windows paths showed whole, and a folder beside home such as
  `/Users/alice-work` showed as `~-work`.
- Menu → Repository's Group and App name stop at 64 characters, as in the
  guided setup. Before, they took more, then ignored Enter without saying why
  and blocked clicks.

## [0.27.1] - 2026-12-22

### Fixed

- Fast-forward moves the checked-out branch even when its merge options say
  `--squash`. Before, it staged the incoming changes, left the branch where it
  was and said it had moved, with Auto fast-forward too.
- Only a bare `f` forgets a repository in Switch repository, or removes a
  saved job in the Menu or a draft job in the guided setup. Before, Ctrl+F or
  Alt+F did it too, and forgetting a repository deleted its settings.
- Two codepulse windows adding or removing entries in the same list setting
  (jobs, namespaces, projects, automatic scan branches) keep each other's
  changes. Before, the second save wrote its whole old list back, losing the
  first window's entry or bringing back a removed one.
- Jenkins shows a red badge when a newer build of a commit failed, also when
  another commit joined the graph at the same time. Before, the commit kept
  its green badge until a Reload or its next build.
- A re-run's newer attempt stays saved when another codepulse window opens a
  run on the same commit. Before, it could write the older attempt over the
  failed re-run.
- A pull request's files are read from the base GitHub names, fetched when
  missing. Before, a stale local `origin/main` could add changes already on
  the target, and that list was kept.
- A failure stays open on the Dashboard unless a later run passes. Before, a
  pass ending in the same second marked a newer failure "fixed by" it and hid
  it from "problems only".
- Snyk no longer lists a finding as FIXED or NEW when its project failed to
  scan and Snyk named it by its lockfile instead of its manifest. Before, a
  failed `package.json` let its `yarn.lock` findings show as fixed.
- A failed pod of another application that only shares a sidecar image with a
  commit's pod stays off that commit. Before, OpenShift could put it on a
  healthy commit, in its graph badge and Resources.
- A field's list of more than 100 values keeps the value the field holds, or
  the one chosen with ↑/↓, so Tab saves that value. Before, the list could
  drop it, for example a saved Group past the 100th or a job chosen before the
  server's jobs arrived, and Tab saved a different one.
- After the Menu shrinks, the selected job stays in view. Before, it could be
  off screen while `f remove` showed, and `f` removed a job you couldn't see.
- Copy run as JSON copies a run's current jobs after you close and reopen it
  while they reload. Before, it copied the old jobs, such as a still-running
  job of a finished run.
- A build made again under an earlier build's name shows its own event on the
  Dashboard. Before, it could take the earlier build's place, and its failure
  was dropped.
- A Snyk scan stays partial when a project fails and Snyk's dependency graph
  output can't be read. Before, the project's failure was lost and the scan
  showed as complete and clean.
- When Sonar has deleted one older analysis since listing it, the branch's
  other analyses still show, the newest failed gate included. Before, that one
  missing analysis dropped every gate of the branch, and the fetch reported
  success.
- "Fixed by" follows commit order when a cancelled, queued or running run on
  the branch has no place in the graph. Before, such a run put the whole group
  in time order, so a fixed failure could stay open.
- Scrolling to older history after a commit, pull or reset in another terminal
  shows each commit once. Before, the next page could repeat a commit or leave
  one out until the next refresh, or until `:reload` with Auto refresh off.
- With Uncommitted selected, its files follow a commit made in another
  terminal while a change is left. Before, the details kept the old file list.
- The Uncommitted details show the newest read of the working tree. Before, a
  slower, older read could finish last and put the old files back.
- With `diff.suppressBlankEmpty` set in Git, a diff keeps its blank unchanged
  lines and their line numbers, so blame names the right author. Before, the
  lines after a blank one were numbered one too low.
- GitHub and Sonar read again when you come back after leaving before their
  first read finished. Before, they read nothing until the next auto refresh,
  or ever with auto refresh off.
- A Jenkins job removed from settings takes its builds along, also when only
  some branch jobs could be read. Before, its builds came back from the cache
  into the graph and the Dashboard.
- Two Jenkins stages with the same name each show their own output, in the log
  and in Copy build as JSON. Before, both showed the first one's output.
- When a run's jobs request is refused, the error stays shown while polling is
  stopped. Before, a run list that finished after the refusal cleared the
  error, and polling stayed stopped with no reason shown.
- Cache reads wait out a moment's lock from another codepulse window. Before,
  scanned commits could show as unscanned, cached logs went missing, and the
  Dashboard's badges failed to load.
- On Windows, a settings change, or the Dashboard's "since you last looked",
  is saved when another program (a virus scanner, the search indexer) holds
  the file for a moment. Before, the change could be lost.
- `r` in a pod's or build's dialog after OpenShift replaced it under the same
  name says so ("OpenShift replaced … Reopen it to see the new one."). Before,
  the dialog showed the new pod's object beside the old pod's events.
- When reading one kind of OpenShift resource fails, the list is read again
  within a few minutes even on a quiet cluster. Before, that kind stayed
  missing, with the partial warning beside `live`, until something changed in
  the cluster.
- A DeploymentConfig's pods show on its commit when only its selector names
  them, including a pending pod with no image yet. Before, they were missing.
- `r` in a running Jenkins build's log updates its stages and times: a stage
  that started since can be reached with the arrows. Before, only the text
  updated, and a running build or stage showed the time it had when the log
  opened as if it had ended. A running stage now shows no duration, as a
  running GitHub job does.
- The colour theme dialog keeps the selected theme in view after `d` `d`
  (details and back) and after the window shrinks. Before, the list jumped
  back to the top and hid it.
- A partial Snyk rescan says it kept the last complete scan whenever that scan
  is the one still shown, even if it was no longer in the cache. When it loses
  to a newer partial scan from another window, it shows that scan without the
  notice. Before, the notice was missing in the first case and wrongly shown
  in the second.

## [0.27.0] - 2026-12-22

### Added

- Jenkins' New job, Sonar's New project and OpenShift's New namespace list what
  the server has, in the guided setup and the Menu, so a value is picked
  instead of copied. Jenkins' jobs show by their path (`e-ant/backend`): first
  those whose last build checked out this repository (`Built from
  e-ant-backend`), then those named after its name, then its group, as whole
  words (`Named after e-ant`, a group `e/ant` matching `e-ant` too). The
  server's other jobs show under `Other jobs` once something is typed, or at
  once when none matches. Without a job of its own, a repository's list asks
  the Jenkins of another repository signing in with the same username and
  token, never another. Sonar's keys written in the repository's files come
  before the server's projects. New namespace offers only the namespaces the
  token can see. The server is asked as the list first opens (↓), so a token
  command runs only then, and its answer is kept until Reload: Jenkins' once
  per server and login, for every repository. Leaving the field stops the
  request, and a Jenkins too slow to list its last builds is asked for its
  jobs' names alone. A job built from another repository (`shop-web`) is never
  named after this one (`shop`). A muted line atop the list says while it
  loads, why it couldn't answer, or that the server has none, and stays atop
  it as the list scrolls.
- A text field's list shows a value already added with ✓ instead of leaving
  it out, 7 values besides its headers (bold, in the accent), and at most 100
  of what matches (typing narrows them all), then how many more typing finds
  (`3 more · type to find one`). It chooses the value the field holds, else
  the first it has, following it as the server's values come until ↑/↓ or a
  click chooses; typing chooses the one it names whole (also past the first
  100), else the first match, but a whole address the list doesn't have is
  kept as typed. Enter puts the chosen value in the field to edit, Tab saves
  it, and one already listed, its address or path typed whole, chooses none
  and says `Already listed`. The chosen value always shows: the wheel
  scrolling it away chooses one in view (none, if only added ones show), on a
  small screen the Menu's list covers its title and tabs rather than
  shrinking, and the Menu's and the guided setup's rows hold still while a
  field is edited. Other repositories' values show
  under `Used by other repositories`. The Menu's provider fields
  offer what the other repositories use, as the guided setup's do, its footer
  says `↓ open list`, and under the list where the chosen value comes from
  (`Last built from github.com/demo/shop.`).
- The Dashboard draws a line under what came in since you last left it
  (another view, another repository, or quitting while it showed), in the
  theme's main colour: `── ↑ new since you last looked · 16:40 ──`, with the
  day when it wasn't today (`Fri 16:40` within a week, else the date). The
  count says how many and how many failed (`61 events · 3 new, 1 failed`, the
  failed in the error colour), where the bar has room without cutting the open
  repository's name. What counts as new is what came after the newest event
  shown when you left, so a run that ended just before you left but was read
  after counts too. The time is kept per repository, in a small file of its
  own in the cache folder (`dashboard-seen/`), so it outlasts a restart and
  `:reload`, and two open windows keep each other's. An event dated more than
  5 minutes ahead (a wrong clock elsewhere) stays where its time puts it but
  isn't new until its time comes, and neither it nor a time saved from such a
  clock moves the line.
- Text dragged over with the mouse is copied as the mouse is let go: a
  commit's subject, its details, a provider's rows, a log. While dragged, the
  text keeps its colours on a background tinted toward the colour of
  `✓ copied`. Let go, the mark turns a little greyer and lighter for a
  moment (tinted toward the error colour when the clipboard couldn't be
  reached), then clears. A long text
  that scrolls holds still while it is dragged over, so what is copied is what
  was marked. A row's text can be dragged over from anywhere: a click on a
  row, a badge, a branch, a tab, a key hint, a button or the graph acts as the
  mouse is let go, and a drag opens and changes nothing. A click that slips one
  cell is still a click. A click or a double click leaves no highlight behind.
  The terminal's own selection still works with Shift held (Option in iTerm2).
  Help lists it.
- Menu → Repository → Preferences → Tall blocks, off by default: a commit
  that starts several branches draws its block on each line where one of them
  joins it, a tall bar, as it did before 0.17.0. The whole bar is the commit's
  node: it lightens under the mouse, shows the node's overview, and a click on
  any part of it turns ancestry mode on.
- Menu → Providers → Snyk → Rescan stale, on by default: a configured
  branch's tip whose scan is older than Stale after is scanned again when
  Snyk opens or on `:reload` (or the Dashboard's `r`), once a session, so its
  badge says what is known today. A scan runs `snyk test --all-projects`, and
  may run it again for the dependency graph: each can count towards your Snyk
  test allowance. It waits for Git to read the branches, so a repository shown
  again or read again by `:reload` or the guided setup's Save rescans the tips
  they point to now. A queued scan runs only if its branch is still configured, the settings
  still ask for it, and no other window has saved a fresh scan meanwhile. Auto
  refresh and the graph's own settings never rescan, and other commits only
  show as stale. A partial rescan keeps the last complete scan,
  and that commit's Vulnerabilities tab says so.

### Fixed

- A fetch that needs a password, a passphrase or a new host's key fails with
  an error. Before, Git or ssh could ask for it over the app (on Windows an
  ssh passphrase still can).
- Fast-forward leaves a branch alone when Git can't list the other worktrees:
  "Could not check other worktrees. Branch left unchanged." Before, it could
  move a branch checked out in another worktree under its files.
- Git's background reads no longer take the index lock. Before, a commit or
  rebase in another terminal could fail on it.
- `:reload` applies Page size, Show all branches, Auto refresh and Auto fetch
  as saved, and a Menu or Dashboard change writes only that setting. Before,
  Reload kept the old values and the next change wrote them over the file.
- Two codepulse windows saving settings at once keep each other's changes,
  the guided setup's Save included. Before, one could write over the other's.
  A settings file that is a link stays a link (one to a missing file isn't
  saved), a failed save says so in Debug (and for the Dashboard's mode, on
  screen), not over the screen. A lock dated ahead (a clock ahead) no longer
  holds every save for 10 s.
- On Windows the open repository is recognised whatever its path's case or
  slashes: the command bar marks it, Switch repository says "(current)" and
  won't forget or reopen it, Copy from and suggestions leave it out, and its
  settings are found: opened as `c:\code\shop` after being saved as
  `C:\Code\Shop`, it no longer opens the guided setup again or gets a second
  entry.
- A prompt being edited keeps its cursor and counter in view after a resize
  on a slow machine. Before, the Menu could look before the new layout.
- A `:reload` or fetch that ends after you switched repository, or switched
  away and back, leaves the providers alone.
- A one-line field being edited stays in view when the terminal shrinks, so
  Tab never saves a value you can't see. The wheel over a field's list keeps a
  choice that is still shown.
- Text dragged over in the startup repository selector is copied too, and a
  drag started while the last copy is still marked shows as a drag at once.
- A Snyk cache that can't be read starts no automatic scan.
- `:reload` refreshes the open provider (every enabled one on the Dashboard)
  even when the graph can't be read. Page size and Show all branches only read
  the graph again.
- A Git command stopped at its time limit stops with everything it started.
  Quitting (`q`, Ctrl+C, the terminal closing) during a fetch stops it and
  its ssh or https helper at once, also with GitHub, Jenkins or Sonar open; a
  helper that ignores the stop gets killed before codepulse exits, and a
  fast-forward under way finishes first. Opening another repository stops the
  previous one's fetch. Before, codepulse kept running until the fetch ended.
- `f` while older history loads fetches: the page stops and loads again after.
  Before, Git fetched nothing while the providers refreshed.
- Fast-forward says "Could not list local branches. No branches were
  fast-forwarded." when Git can't list them. Before, it said every branch was
  up to date.
- Fast-forward checks the worktrees again before moving each branch, and
  leaves a branch alone while a rebase of it is paused, a branch lower in a
  `--update-refs` stack included: "A rebase of it is paused. Branch left
  unchanged." A rebase's state it can't read leaves every branch but the
  checked-out one unchanged. Before, a branch checked out while it ran could
  still move, and `git rebase --continue` then failed.
- The Dashboard shows the Git events of a repository with a file named `HEAD`.
- A token or password in a remote's https address is no longer shown or
  copied in Menu → Repository or the guided setup.
- Snyk's cleanup of a scan that a closed codepulse left removes only its own
  folders, and keeps a worktree Git refuses to remove. Before, it could delete
  that worktree's files.
- A Snyk scan that ends after another stored a newer one leaves the newer.
  Before, the older could replace it.
- Blame and the Dashboard's commit details work in SHA-256 repositories.
- An OpenShift watch that hears nothing for 150 s (a VPN down, a laptop that
  slept) starts again from where it was, alone; one whose server doesn't
  answer within 15 s reads the list again. A followed log that doesn't start
  within 15 s says the request timed out. Before, the views could show old
  data as live, and a log could load forever.
- Logs lose C1 terminal control characters too.
- Help scrolls a page with pgup/pgdn.
- The Dashboard keeps the branches it read for the last 10 repositories.
  Before, memory grew with each repository opened.

## [0.26.2] - 2026-12-15

### Fixed

- A prompt being edited, or any dialog's draft, stays when the terminal is
  too small for a moment. Before, it came back empty, and what was typed
  while the terminal was too small went into the field beneath.
- A run whose jobs were loading when the settings or the repository changed
  loads its jobs when it is opened again. Before, it showed no jobs and no
  error until a Reload.
- A pull request merged or reopened between the two list reads shows once.
  Before, it showed as open and merged at once.
- A scanned commit stays scanned when another codepulse holds the cache for a
  moment. Before, it showed as not scanned until Snyk started over.
- OpenShift waits longer between list reads when its watches end at once (a
  proxy closing long requests). Before, it read the whole list every second.
- A Sonar issue read shared by two tabs goes on when one of them closes.
  Before, the other said its issues weren't read yet.
- "Snyk CLI missing" stays until Snyk itself runs a scan. Before, a scan
  answered from the cache cleared it.
- An npm registry that doesn't answer (a VPN down) stops the override check
  from asking for the rest of that scan. Before, it waited 20 s at each
  package, minutes on a large repository.
- GitHub's rate limit is named when GraphQL reports it or a secondary limit
  refuses a request. Before, it said "fetch failed".
- A token variable that is set but empty says so. Before, it said the
  variable was missing, as if its name were wrong.
- Jenkins' Reload commit runs a token command that gave no token again, as
  the other providers do. Before, only a Reload did.
- A repository whose folder name ends in a space is found. Before,
  codepulse looked for the folder without the space.
- r in Logs that fails keeps the log on screen and says why it wasn't read
  again. Before, the error replaced the log.
- ctrl or alt with a graph key does nothing in the graph. Before, ctrl+a
  turned ancestry on and ctrl+p opened path mode.
- A Jenkins stage waiting for an agent shows as queued. Before, it showed as
  finished with an unknown result.
- A commit's GitHub runs are listed newest started first. Before, a workflow
  that started later (a deploy after CI) went below the older runs.
- A node overview names the namespaces that run a commit below the window.
  Before, it said nothing in the cluster runs it.
- OpenShift says it is idle while it waits to read the list again. Before,
  it said it was fetching for up to 10 s.
- The screen saying the terminal is too small fits a terminal narrower than
  its logo. Before, it was cut off on both sides.
- A prompt opened for editing on a slow machine shows its cursor and its
  counter. Before, the Menu could stay above them until a key was pressed.
- On the selected row, a provider column with nothing to show keeps its
  dots muted. Before, the date column's dots took the row's highlight and
  the status column's didn't, as if one of them had something to show.
- A tooltip over live data (an age, a status coming in) opens after its
  delay. Before, each change started the delay over.
- Help names ctrl+z and ctrl+y, undo and redo in a prompt. Before, nothing
  said so.

## [0.26.1] - 2026-12-14

### Fixed

- Shift+←/→ in the command bar, the search or the path field moves the
  cursor. Before, it switched to another repository and lost what was typed.
- Copy run as JSON on a run that ended while it was open waits for its jobs
  to be read again. Before, the copy said the run had ended and listed its
  jobs as still running.
- Sonar's issues are written once a moment's lock on the cache is let go.
  Before, they were lost for good.
- On Windows, a copy keeps its accents, dashes, arrows and emoji. Before,
  they were pasted as other characters.
- A fast-forward leaves the checked-out branch alone when the checkout
  changed while it ran. Before, it could move the other branch.
- A local branch chosen in the Menu shows its own history. Before, a tag of
  the same name was shown instead.
- A Jenkins build that checks out two repositories (a shared library) shows
  on the commit it built. Before, which commit it showed on depended on which
  commits were asked for, and Reload commit could move it.
- A Snyk scan or dependencies copy of the working tree says it is the working
  tree. Before, it named the commit 0000000.
- A package in both `dependencies` and `optionalDependencies` is checked with
  the optional range, as npm installs it. Before, a needed override could be
  marked as one to remove.
- A Git call ends at its time limit when a helper it started keeps its output
  open, and a helper that ignores the request to stop is still stopped. Before,
  the call could wait for good.
- A node overview closed with a key stays closed until the mouse moves.
  Before, it came back as soon as what it said changed.
- A node overview says "not fetched" for a commit the CI provider hasn't read
  (beyond Fetch size). Before, it said "no runs".
- A wrapped diff shows the whole line after wide characters (CJK, emoji).
  Before, the end of the line was lost.
- Menu → Branches opens with the selected branch in view on a small screen.
  Before, it could be off-screen, and Enter collapsed a section out of sight.
- Before the first commit, with Show all branches off, the changes show as
  the Uncommitted row. Before, the log failed.
- The whole file (`v`) of a staged file with a merge conflict opens with its
  conflict markers. Before, it failed.
- Esc from a typed path in Switch repository stops looking it up. Before, the
  repository opened anyway once found.
- Ancestry mode ends when its commit is no longer listed (another branch
  shown). Before, every row stayed dimmed and `j`/`k` did nothing.
- The Dashboard keeps the event whose details are open, or that Enter
  opened, while newer events arrive. Before, a newer event took its place.
- On the Dashboard, ← and then → back into a run's details start on the
  event's run. Before, they started on Reload commit.
- Changing Snyk's Cache count or the branches it scans keeps the working
  tree's scan and lets a running scan end. Before, both were thrown away.
- A scoped npm package (`@scope/name`) is looked up in its own registry's
  answers. Before, two checkouts whose scopes used different registries
  shared them.
- Snyk's NEW and FIXED tell manifests apart: a vulnerable package that moved
  to another `package.json` is new there and fixed where it was. Before, it
  was neither.

## [0.26.0] - 2026-12-14

### Added

- The graph: the mouse on a commit's node lightens it and shows what every
  provider turned on has for that commit, a line each in every view, with the
  badges and times its own columns show, or that a provider is still
  fetching, failed or can't run. A click on a node turns ancestry mode on
  through that commit, off on the same node, and moves it to another one. In
  search or path mode a click only selects the commit, and a double click
  opens its details.
- Menu → Prompts (`:prompts`): each copy as JSON (a CI run or build, Sonar's
  issues and analysis, Snyk's scan and dependencies) carries a prompt for the
  AI assistant it is pasted into, as the JSON's first field. Each comes with
  its own, on from the start, written for a coding agent that can read the
  repository: it sends the agent to the code at the copied commit, asks for a
  brief answer and for no files to be changed until asked. Enabled turns the
  prompts off. They are one set for every repository, or a repository's own
  (Scope). A prompt is edited where it shows, up to 1000 characters: `ctrl+j`
  starts a new line, `ctrl+z` undoes, and Reset to default brings back the one
  it came with.

## [0.25.2] - 2026-12-13

### Fixed

- A fast-forward moves a branch only to a commit in the remote branch's
  history. Before, a fetch in another window could move the branch back.
- A remote branch chosen in the Menu shows its own history. Before, a local
  branch or a tag of the same name was shown instead.
- Before the first commit, and on an orphan branch, changes show as the
  Uncommitted row. Before, they didn't show at all.
- A run's jobs read before a later page failed still show, and Copy run as
  JSON says the list is incomplete. Before, they were lost.
- A request whose answer stalls after its headers is asked again, and an
  error's answer is read at once. Before, a stalled answer failed once its
  time ran out, and an error's answer kept its timer and ignored a cancel.
- A failed step's excerpt ends at the next step's heading. Before, it ran on
  into the next step when that step failed in the same second.
- A failed run opens by itself on a commit visited before. Before, only the
  first visit opened it.
- A Snyk scan that fails in sight keeps its error until that commit scans
  again. Before, the next queued scan took it away.
- Changing Stale after leaves a failed scan's error and a running scan's
  status. Before, it reset them.
- A refused Snyk token is said as such when Bun is missing too. Before, the
  missing Bun hid it.
- Cached Snyk scans the cache couldn't read at startup are read on the next
  look at the graph. Before, their commits showed no badges.
- A working tree check that ends after a newer scan of the working tree leaves
  that scan. A changed `.npmrc` makes the working tree's scan old. Before,
  the check could erase the newer scan, and an `.npmrc` change went unseen.
- A stash read of the last repository that fails after a switch shows no
  error on the next one.
- g and G while a search matches nothing loaded keep the selection. Before,
  it was lost.
- Reopening a Dashboard pull request puts the cursor on it. Before, it
  landed on Reload commit.
- A dialog over the details as the terminal narrows (the Menu, Help) gives the
  keys back to the details when it closes. Before, the details took the keys
  but showed nothing.
- Text too long for its place ends in `…` in every view, and a file name is
  cut in its middle so it keeps its extension. Before, many views cut it with
  `...` in its middle, and a pull request's long branch was clipped.
- The Logs search moves a hit after wide characters into view. Before, the
  hit could stay off-screen.
- An untracked or changed symbolic link shows where it points, as Git stores
  it. Before, it showed the file it points to.
- The diff dialog's ←/→ go through the files in the list's order, each with
  its status letter. Before, they followed Git's order and lost the letter.
- Jenkins' Tests row says view failure, and nothing when every test passed.
  Before, it said view log, and Enter did nothing or opened a failure.
- At 80 columns a current project too long for its row is cut with `…`, both
  arrows whole, and its tooltip names it. Before, the arrow was clipped.
- The Dashboard's compact details say what Enter does on the tab's row, and
  that ←/→ switch tab.
- Dialog titles count the frame. Before, a title that just didn't fit ran into
  esc close.
- Help's tabs each start at their top. Before, a tab opened where the last one
  was scrolled to.
- The Vulnerabilities legend shows on a commit whose findings are all FIXED.
  Before, it was missing there.
- Snyk's failure reasons leave out Windows worktree paths, and its temporary
  folders are removed on Windows too.
- A Sonar note at the top of the Issues tree lines up with the rows above it.
- "Doesn't look like a Git repository", "page up/page down" and the OpenShift
  kinds are spelled out.

## [0.25.1] - 2026-12-12

### Fixed

- A Snyk scan or a Sonar analysis is saved when another codepulse holds the
  cache for a moment. Before, it was dropped without a word.
- A run that changed while it was closed reads its jobs again when it opens.
  Before, it showed the jobs from before, and Copy run as JSON copied them.
- On the Dashboard, a failure is fixed only by a pass of a later commit. Before,
  an older commit's pass that finished later marked the tip's failure
  `fixed by`.
- The project selector goes back with Esc when only the open repository is
  saved. Before, there was no way out of it.
- Switching repository with the compact Details open leaves the new graph
  working. Before, it took no keys, and Enter acted on the last repository.
- A file with a merge conflict shows its conflict against HEAD. Before, it
  showed "No changes".
- Diffs show whatever the user's Git settings. Before, a Git set to an
  external diff tool (`diff.external`) or to colours always
  (`color.ui=always`) showed "No changes".
- Ahead and behind counts work with Git in any language. Before, a German Git
  gave none, and a deleted file's content failed to load.
- Blame names the author on every line. Before, only a commit's first line
  had one.
- Blame of working-tree changes blames the file on disk, a stash its own
  commit, and staged changes HEAD. Before, all of them blamed HEAD's lines.
- The project selector refuses a typed path that is no Git repository. Before,
  it opened it and saved it as a project.
- Switching to a repository with no settings opens the guided setup, as at
  startup, and writes nothing before Save. Before, it skipped the setup.
- The compact Details dialogs keep the screen's keys from acting behind them.
  Before, `/`, `:`, `b` and Tab acted on the screen under the dialog.
- Opening a dialog over the compact layout no longer prints Node's
  `MaxListenersExceededWarning` over the screen.
- A branch tip whose automatic Snyk scan failed isn't scanned again on every
  branch change. Before, each change cost a test of the quota.
- OpenShift reads a namespace in full every 10 minutes, so a build that names
  its commit only in an annotation is found also when it starts after
  codepulse. Before, only those there at startup were.
- A commit's running run is followed until it ends, also when the commit has
  a failed run too. Before, it stayed running on screen.
- A Snyk scan that the cache screen stopped runs again once the screen closes.
  Before, its spinner turned for ever.
- A file with Windows line endings no longer shows an empty line after each
  line.
- A clipboard tool that runs and fails (xclip without a display) leaves the
  copy to the terminal, and "copied" shows only after a copy worked. Before,
  the tool's error was printed over the screen, and "copied" showed anyway.
- A Jenkins job removed from the settings takes its builds off the Dashboard.
  Before, its failures stayed there.
- A GitHub refresh whose later page failed keeps the runs of the commits it
  read whole. Before, it dropped the whole batch.
- A GitHub refresh that read one pull request list and not the other shows
  each pull request once. Before, one could show open and merged.
- A Jenkins stage that failed in a build that passed (`catchError`) has its log
  in the copied JSON. Before, it had none.
- A GitHub remote with a user name or a host in capitals works. Before, it was
  taken for an Enterprise server and its requests failed.
- Jenkins finds a stage's log in a console written with the Timestamper
  plugin. Before, the stage had no log.
- A token refused on OpenShift's watch is asked for again, as on a refused
  list. Before, the watch kept using it.
- An OpenShift Build deleted and started again under its name shows its own
  log. Before, it showed the old build's.
- An OpenShift list that failed part way no longer shows a recovered
  deployment as failed beside it.
- A detached HEAD is the Branch tab's HEAD badge. Before, it was listed as a
  local branch whose Enter failed.
- A Menu or Theme change the settings file couldn't take holds for the
  session, and the footer says "Not saved". Before, it looked saved.
- A fetch that works takes away the last fetch's error, also when it brought
  nothing new. Before, the error stayed.
- Guided setup: a click on another row while a field is edited takes what was
  typed and selects that row. Before, the click did nothing.
- Guided setup: on a short screen ↑ and ↓ scroll to what is out of view.
  Before, Welcome opened scrolled past its heading at 80×24 and 80×20.
- The Menu and Help list 7 rows at 80×20. Before, they listed 3.
- A long project list keeps its footer on screen at 80×20. Before, the footer
  was pushed off.
- A text file whose lines mention "Binary files … differ" shows as text.
  Before, it was taken for binary.
- A Jenkins build deleted while it ran no longer fails every refresh.
- A Jenkins build with two checkouts of the repository shows under its first
  commit only. Before, it showed under several.
- A refused Jenkins token is what the banner says, also when a running build
  failed otherwise first, and a missing token is said on an automatic refresh
  too. Before, both went unsaid.
- Another repository's Dashboard starts with every provider shown and no
  filter. Before, the last repository's filter carried over.
- Snyk's registry answers are kept per registry. Before, checkouts pointing at
  different registries shared them.
- OpenShift's watch with nothing to watch asks less often each time, up to
  every 10 s, and nothing shows as fetching while it waits. Before, it asked
  every second.
- Jenkins: a stage waiting for input is queued, and the legend lists
  `? unknown`. Before, the stage read as finished.
- A stash based on a commit further back gets its badge once the page with
  that commit loads. Before, it never got one.
- The cache screen's confirmation keeps its keys on screen with a long path,
  and the card stays where it was when a confirmation shows. Before, the keys
  were hidden at 80×20 and the card jumped.
- The diff dialog's footer stays within the dialog at 80 columns: the file
  hints go on a line above the rest.
- A Sonar severity the 500-issue limit cuts keeps Sonar's count, so the tab
  says "of N". Before, the count was lost.
- A version check out of time stops everything it started. Before, its
  process kept running.
- The Logs dialog shows the search hit again after the lines wrap or unwrap.
  Before, the hit went off-screen.

## [0.25.0] - 2026-12-10

### Added

- Open problems on the Dashboard: a failure that a later run of the same thing
  on its branch passed reads muted, with what fixed it (`fixed by #813`), and
  leaves "problems only". The same thing is a GitHub workflow, a Jenkins job,
  an OpenShift BuildConfig, a Sonar project or a Snyk scan of the branch. A
  Snyk scan past **Stale after** reads `out of date`.
- **Copy run as JSON** (GitHub Actions) and **Copy build as JSON** (Jenkins):
  a row after an open run's jobs copies the run, its jobs or stages with their
  steps, annotations and failed tests, and from each failed job's or stage's
  log where it first went wrong (the first error, 10 lines before it and 19
  after, as the Logs dialog finds it) and its last 10 lines, at most 40, ready
  for an issue or a coding agent. GitHub's job log is cut to the failed step,
  from its heading (`Run …`) to its end, and the script in that heading is
  never taken for its error. Jenkins's comes from each failed stage's failed
  step (or unstable one, a test report with failures), with what it ran and
  why it failed, as Jenkins's Stage View shows it, so a stage in a parallel
  branch has its own log too (Jenkins gives a step's last 10 KB). Without the
  Pipeline REST API it is the stage's part of the console. A log with no error
  gives its last 40 lines. Each log says where its lines come from, whether it
  was truncated, what its line numbers count from and whether the step's lines
  were found (`source`, `truncated`, `lineRelativeTo`, `scope`), and its error
  is the first found in what was read (`firstErrorInExcerpt`, with its place
  in the lines). Annotations not read are `null`, not none. A finished run or
  build lists its artifacts, a failed test's evidence first (Playwright's
  screenshots and error context), at most 50, with links behind the
  provider's login: a Jenkins build's archived files, a GitHub run's uploaded
  artifacts (up to 500 read). A failed step is an object in both copies
  (`step.name`). The row says `fetching…` while it reads, and
  `✗ not copied` when the copy failed. One log that can't be read is said so
  in the copy, and a copy that outlives its repository or settings is not
  copied at all.

### Changed

- OpenShift's legends list every mark, as the other tabs' do: the Events tab
  always names failure, warning, normal and only in the cache, and the
  resources tab always names `?` unknown and `!` warning. Moving between
  commits no longer changes them. GitHub's Actions tab names `?` unknown and
  `!` warning (a job's warning annotation), and Sonar's Quality tab `·` no
  quality gate, its ratings simply `A B C D E rating`.
- A commit with a run underway says `running` in the Last run column while
  any of its runs or builds runs, though one queued since is newer.
- The Dashboard's Branch column gives up room below 100 columns (a sixth of
  the width, at least 12), so at 80 columns more of each event reads.
- codepulse runs in terminals down to 80 columns and 20 rows, macOS Terminal's
  80×24 window among them (90 and 30 before). Below 90 columns or 30 rows the
  layout is basic: the command bar shows only its views until `b` or ▴ at the
  end of their row opens it whole (`b` or ▾ closes it again), no screen shows
  the logo, there is no footer, and the guided setup's steps are lower. Below
  90 columns the graph also leaves out Author and Date, or a provider's two
  columns, for the commit's subject.
- The guided setup's lists show their values only, under headers that say
  what they group (`In your group demo`, `Other repositories`), so nothing in
  them is cut. The help above the step says what the chosen value is, whole:
  who uses it, or for Copy from, the repository's group and the providers it
  has on. A value picked in a list (Enter or a click) goes into the field to
  be edited, and Enter takes it then. Copy from, which takes only what its
  list has, still takes it at once.
- A list longer than its place says which way there is more (`↓  more`,
  `↑↓ more`, `↑  more`), as the guided setup's lists did: at the left of the
  footer in the dialogs (Help before its version), of the version's row on
  the project selector and the cache screen, on a line of its own under
  Debug's list, and above the legend in the side panels when their tab
  scrolls.
- One vocabulary across providers: OpenShift's builds and deployments passed,
  running or failed (`shop-api #44 passed in shop-dev`), every provider says a
  server `refused the token`, and one without a server reads
  `No server configured`. Count chips carry their marks (`✗2 ●1`), Sonar's
  legend lists every mark, Help's
  colours are the Menu's, and the Menu says `just now`, `Graph colour` and
  `against parent`.
- A refresh after a file changed reads only the working tree's status, not the
  history again. The Dashboard keeps its Git reads until the repository
  changes, a repository without stashes starts no `git stash` process, and
  startup runs its Git checks side by side.
- Less work in the background: a provider's fetch no longer wakes the Git
  view's rows, Snyk reads nothing while it is off, Jenkins sorts the
  builds it saves in one pass, and an open Dashboard sorts its events again
  every five minutes instead of every minute. The graph draws each run of one
  colour as one piece of text.
- Scrolling with j and k costs about a fifth of what it did: the graph and the
  Dashboard mount their rows a block at a time, and the footer's hints and the
  tab bars stay as they are while the cursor moves.
- Less work and memory: OpenShift builds its commits once per burst of watch
  events (a rollout), not once per event. An app shown again lets go of the
  graph it was left with once its own is back, and the graph keeps 512 rows'
  drawings instead of 1,024 (6 MB less on a wide graph). Snyk's graph reads
  only each cached scan's counts, not the scan (up to 4 MB each), and a
  commit's whole scan when its tab opens.
- Ages move on at their tier's tick: a minute age each minute, an age in
  hours or days every five minutes, a date each day, so an idle screen wakes
  less often.

### Fixed

- A Snyk scan's tools (the Snyk CLI and the build it runs, Bun, and npm or
  pnpm asked for the registry's overrides) no longer get the other providers'
  tokens: every provider's token variable, as the repository's settings name
  it, is left out of their environment, and `SNYK_TOKEN` always (only snyk
  gets Snyk's token). A build from the repository had no business with
  GitHub's or Jenkins' token.
- On the Dashboard, a pass fixes only a failure of the same workflow (by its
  id, not its name: two workflows can share one) whose commit came before its
  own on the branch, so an older commit's run that ends later (a slow run, a
  run again) leaves the tip's failure open.
- The Details dialog shows its rows at 80×20, and its key hints fit beside
  `↓  more`, the least needed left out. It never gets shorter as the terminal
  gets taller. In a short terminal a tab's notice shows its title only, and
  the cursor's row stays in view when the list gets lower. A run opened on its
  failed job or stage scrolls to it, so the footer's `enter view log` is for a
  row you see. Debug fits at 80 columns.
- An open Dashboard lets an out-of-date Snyk scan go once it is older than the
  window, unless its commit is a branch's tip. `out of date` keeps its warning
  colour on a muted row.
- OpenShift builds nothing after its live session stops, and the cache finds
  a repository opened through a link by where the link points now.
- The cache screen cuts a long path in its middle with `…`, not `...`, wide
  characters counted as the terminal draws them.
- A GitHub run read at a later attempt opens its jobs and attempts under the
  run's page, not under the attempt's (`/attempts/2/job/…`).
- A link with no browser to open it (over SSH, a machine without a desktop) is
  copied instead, and the message box says so with the address. It used to do
  nothing.
- An error nothing caught goes to Debug, and its details to `errors.log` in
  the cache folder (its newest 100 KB, tokens hidden), so it is still there
  after codepulse ends. Before, only OpenTUI's console showed it.
- An open Dashboard drops what grows older than its window, and its day labels
  follow the clock past midnight.
- A queued GitHub run reads queued, not running, and is no problem until it
  runs. Sonar's queued scans too.
- A repository switched back to keeps its graph on screen and refreshes
  quietly, instead of going blank while it reads again.
- A local branch named `origin/x` stays local.
- OpenShift lists builds that name the commit only in an annotation beside the
  labelled ones.
- A selected text that scrolls (the graph's subject, a file, a branch, a
  package, a Menu value) ends in … while it rests, as any cut text does.
- j/k on the Dashboard keeps the provider tab beside it and shows the next
  event in it, instead of building the tab again for every event.
- Snyk's section in Help ends with a spacer as the others do, and a provider's
  Enabled explains itself in the Menu.
- The guided setup's refusals name what the field asks for, and an address
  with a trailing slash is found as already listed.
- The cache screen showed while the terminal was too small. The screen saying
  so now covers it, and the cache screen is back as it was once the terminal is
  larger.

### Refactored

- Slimmer: the providers' shared code written once (the OpenShift and Jenkins
  clients among them), table-driven tests and one UI test harness. The app is
  3.7% shorter and the tests 8.7%, and the suite runs in 29 s instead of 38.
  Running from source no longer loads Babel when its transform is cached
  (about 100 MB less memory). The binary is unchanged.
- Its architecture, rated 9.4 by three reviewers: what a tab shows (its rows,
  their keys, where the cursor lands) is a plain module beside every tree tab
  and the Menu's, tested without a screen. What OpenShift, Sonar and GitHub's
  pull requests hold is a store or module of its own. The front end's folders
  keep an order, and no provider imports another's code, both checked by the
  layers test. The guided setup and the graph are in smaller parts, and the
  graph's widths have one owner. Nothing it does changed.

## [0.24.0] - 2026-12-09

### Added

- `/` on the Dashboard filters its events: only those with every word of the
  filter in their provider, branch, what happened or commit show
  (`github fail`, `payments`, `bf08113`), in any case. Enter applies it, and
  Esc clears it. A `filter` badge before the event count opens it too, and
  reads `filter · github fail` while it filters, with the count
  `17 / 58 events`. It goes with any mode, as the provider badges do. Where
  its term would take the current project's room, it reads only `filter`,
  the term in its tooltip. The graph's search stays as it was.

- A stale Snyk scan shows its age in the warning colour, in the Snyk view's
  Last scan and on the Dashboard: new vulnerabilities may have been published
  since, so a clean result weeks ago may not be one today. Its counts keep
  their colours. Under the mouse, its date is in the warning colour too, and
  says to rescan the commit. **Stale after** in Menu → Providers → Snyk sets
  when a scan counts as stale: 1d, 3d, 5d, 7d, 10d or 14d, 7d by default. On
  the Dashboard, a stale scan of a branch's tip stays however far back its
  window reaches, under its own date: what that branch has may not be safe
  today.
- Ages on screen (`5m ago`, a scan going stale) move on as the clock does,
  once a minute, without waiting for something else to change.
- **Token from** in each provider's section of Menu → Providers takes its
  token from a command instead of an environment variable: `gh auth token`
  (`--user` for one of several accounts), `oc whoami --show-token`, or a
  password manager's command line, for a company that allows no personal
  tokens. The command runs without a shell, once, when the token is first
  needed or entered, and again after a server refuses it. One that gave no
  token runs again only on Reload, so a password manager asks once. Its
  token stays in memory only. A banner says why a command gave none and
  what to do, without anything in its error output that looks like a secret
  (a token, a password, a JSON field, a Bearer header), and Requirements
  lists each command's program.
- A value Menu → Providers shows cut, such as a long token command, server
  address, Jenkins job or Sonar project, shows in full in a tooltip under the
  mouse.
- A guided setup opens on a repository codepulse has no settings for, in
  place of the welcome card. Drawn as the project list is, its steps follow
  the Menu: **Welcome** says in a few words what codepulse does, names its
  providers, each with a step, and says that every step can be skipped. Its banner
  greets a repository new to codepulse until **Copy from** opens, offered
  when another repository has settings (its group, or none, theme,
  preferences, Dashboard and each provider's settings, never its app name or
  its jobs, namespaces, projects and branches). It copies once per pick: the same repository again keeps what was
  changed since. After a pick the banner says what it copied from.
  **Repository** shows the remote and the folder (Enter copies
  them, as in the Menu) and sets the group and app name, opening on the
  group, **Theme** shows
  each colour theme as the cursor reaches it, the **Dashboard** and each
  provider have a step with their rows of Menu → Providers, Enabled first
  (saying what the provider brings, and under it while off what it needs:
  a username, a token and a job) and the rest while on, what it needs
  first: the Dashboard's time window, and
  a provider's sign-in (its token from a variable or a command, Jenkins'
  username), its server, cache count, fetch size and refresh, and its jobs,
  namespaces, projects or branches (New job shows ✗ while a provider needs
  one and has none, and stays open after an entry for the next: Esc adds
  what it holds and closes it, Enter on it empty closes it), then what it keeps and fetches (GitHub's Allow host only where it can
  change, on a GitHub Enterprise server), then under Requirements what it
  needs on this machine, as Menu → Providers lists it (the Snyk CLI and what
  the repository's projects need, a token command's program), each ✓ or ✗
  with what it is for or how to get it. They are only looked up (on PATH, a
  wrapper committed), never run, so a broken install shows only in the Menu.
  **Preferences** sets the view
  to start in (from the views
  turned on), the page size, the refresh and fetch intervals and the
  tooltips. The banner above explains the selected row. Enter edits a value,
  with a ▾ list of what other repositories use, each noting them muted after
  it, the note never widening the list (their groups, usernames,
  servers, token commands, and their jobs, namespaces and projects for a new
  one, those already listed left out), as wide as the field unless a value
  needs more (then up to the row's width), what this repository's group uses
  first under a muted header with its name, then Others (no headers with one
  group alone), the remote's name for the app name when it differs from the
  folder's. It opens on the value the field holds, else its first, so Enter
  takes it, and typing narrows it (the ▾ goes while nothing matches). An
  address too long goes without its scheme first. ↑/↓ and the wheel scroll a list longer
  than seven lines, and a list with no room below its field inside the card
  opens above it. Copy from lists the repositories under their groups'
  names, a name two share with as much of each folder as tells them apart.
  Enter picks a
  theme, cycles a value or flips a switch, copies a list's entry (to add it
  again changed), and f forgets one. A
  value the field can't take keeps it open, and the banner says so, and why
  where it knows (a job already in the list). A field left for another row
  or step keeps what was typed, as the Menu's does. In a field, tab takes what
  was typed as Enter does. ←/→ (or tab and shift tab) switch steps, as the Menu's tabs, j
  and k move as ↓ and ↑, and the footer reads as the Menu's, the same on
  every step and never wider than the card (leaving on a second line of its
  own, unless a field's keys fit on one, ↑/↓ only where there is a row to
  move to), with what ↑/↓ and Esc do while a ▾ list is open. A list longer than its
  step says `↓ more`, `↑ more` or `↑↓ more` below it, as it goes on below,
  above or both. The steps' badges are one line, a provider's with a red ✗
  while it still needs something. When they need more room than the card,
  they scroll between an arrow at each end, a badge at a time: the band
  starts on a badge, keeps the steps before and after the current one in
  view, and a badge at its right edge is cut there with `…` (its tooltip
  names it whole), as far as one letter (`S…`), or `…` alone, or empty in
  a single column. Only
  its ✗ past the edge, the name shows whole, its tooltip with the ✗:
  ◂ and ▸ go to the previous and next step, as ←/→, and name the badges hidden on their side under
  the mouse (above the band on the Summary). After a click on the band its tooltips wait for the mouse to move, so
  none opens over the step it opened. The arrow with no step beyond it is muted.
  The ▾ after a field lightens under the mouse. Nothing is written,
  run or fetched before Enter on the **Summary** step. It lists what a
  provider turned on still needs (A username and a job, then the tools it
  lacks: The program gh, Java and Maven), and the banner
  says Enter saves anyway and a provider shows less, or nothing, until it has it, then
  every change as Save writes it, under its step's name in the steps' order
  (a provider's with `stays off` when it does, copied from another
  repository), its arrow in one column with every other's (a step the shared
  columns would cut has its own), the new value
  whole before the one it replaces, and each job, namespace or project
  added or removed (`Job added`). With nothing changed it says None, and on
  a first run that Enter saves the defaults. A settings file that can't be written keeps the setup open, and
  a terminal too small for a moment keeps what it holds. Esc goes back to
  the app, in its own theme, without the changes. On a first run it keeps
  the defaults, as Enter with nothing changed does, so the setup doesn't
  open again. q quits, as from the project list, and a first run opens again
  next time. With changes made, Esc or q, pressed or clicked in the footer,
  asks to be pressed again (Close without saving?, on a first run Keep the
  defaults?). Menu → Repository → Guided setup and `:setup` open it again.
- Menu → Repository's settings, the Dashboard's switch and time window, and
  each provider's rows (its sign-in, server, lists, cache count, fetch size,
  refresh, Snyk's Stale after, GitHub's Host) explain themselves in a tooltip
  under the mouse, in the same words as the guided setup. A cut value shows whole,
  its explanation muted below it. An empty OpenShift Console shows no ✓, and
  the address fields ask for an address (Enter server address…).
- The demo's `later:8d` step moves its clock on at once, to show what an age
  says days later.

### Changed

- Every predefined theme tells its statuses, severities, a diff's added and
  removed lines, its providers' badges and its graph's lanes apart with
  colour blindness too (red-weak, green-weak and blue-weak), with no setting
  to turn on. A test checks each theme as colour blindness sees it, and 93
  colours moved a little for it, most only in lightness (a passed green
  lighter, a warning yellow brighter), a few to another of the theme's own
  colours (Tokyo Night's passed is its teal). A colour with several jobs (the
  failed status and a critical severity) moved in each.
- Muted text (explanations, footers, placeholders, dates) is readable in
  every theme: at least 4.5:1 on the page and the panel, as any text. Eight
  themes' grey is a little lighter for it (Tokyo Night, Dracula, One Dark Pro,
  Ayu Mirage and Rosé Pine most, Codepulse Original, Olive Garden and
  Catppuccin Mocha by a shade). Nothing else in them changes.
- A provider column's counts too many for its room (a narrow terminal) keep
  their padding: those that matter least (a 0, a pass, a green A rating, the
  least severe) go into a muted `+N` at the end, as the branch badges', its
  tooltip showing them. They lost their padding, then ended in `…`.
- The projects below the graph, when they don't all fit, have an arrow at
  each end, `◂` and `▸` in place of a count (`◂2`, `3▸`): both there while
  any is hidden, the one with none beyond it muted, each lighter under the
  mouse. Its tooltip names the hidden projects, and after a click names those
  still hidden.
- The Menu's and the setup's explanations are shorter and plainer, each
  saying what a setting does (Cache count "Caches the builds of this many
  commits", a provider's Enabled "Shows Sonar analyses next to each commit,
  in the Sonar view and commit details"). Snyk's requirements say what each
  tool reads, what a scan skips without it and how to install the Snyk CLI.
  A refused value's title says what is wrong (`Not a valid job`, `Already
  listed`). A job, namespace, project or branch in the Menu says `f remove`,
  where it said `f forget`.

### Fixed

- The tooltip of the hidden projects' arrow (formerly a count) shows them side by
  side in the row's order, as wide as the screen holds. Long names were one
  per line.
- `/` on the Dashboard did nothing, so the letters typed next ran keys: `p`
  changed the saved mode, `m` opened the Menu.
- shift+tab moves to the previous view. It moved to the next, as tab does.
- With a dialog open (the Menu, Help, a commit's details in a narrow
  terminal), the footer shows no keys: the dialog has them all, and its own
  footer says which. It showed the screen's keys, and the details' two
  footers named Esc twice (`esc back`, `esc close`).
- The footer says `switch repository` for shift ←/→, as Help and the Menu
  do. It said `switch project`.
- The Menu cuts a long path with `…` in the middle, as the rest of the app
  does. It wrote `...`.
- The Dashboard's Provider and Branch columns fit every event read, so a
  filter, a hidden provider or `problems only` no longer moves them.
- Help's Enabled rows say what a provider shows, as the Menu and the setup
  do, `:setup` is in its place in the commands, and `→ or l` says it focuses
  the details only in the wide layout.
- In Codepulse Original and Ayu Mirage, a warning on the selected row (a
  stale scan's age, a partial scan's `?`) showed in the selected row's own
  colour, so it couldn't be seen there. Their accent (the Git badge too) is
  a lighter yellow, their warning a deeper amber, and the themes' test
  checks the pair.
- The settings file and a folder made for it are readable by you only, as
  the cache is: it names servers, usernames and token commands.
- The Dashboard's filter badge reads only `filter` where its term would hide
  a project below the graph. It showed its term and hid the project.
- The guided setup's tooltips on its steps' band stay on the card. The ▸
  arrow's went past its right edge.

## [0.23.0] - 2026-12-06

### Added

- A Sonar provider for SonarQube Server. Each analysis shows on its commit:
  in the Sonar view, the gate's mark and, for each software quality, its open
  issues as badges in its rating's color (`✓ S0 R16 M80 H3`), each saying under
  the mouse its rating and how it moved since the branch's analysis before, and
  when it was last analysed. A scan in Sonar's queue shows on the branch's
  newest commit, as queued (grey) while it waits and running (blue) once
  Sonar has started on it. The **Quality** tab has each project's
  and branch's analysis of the commit, named by its branch as a CI run (its
  project in front with several projects), the build its pipeline named
  (`sonar.buildString`), its gate's conditions (`72.5% / 80% ✗`)
  and its measures (open issues and ratings, coverage, duplication), with
  **Copy analysis as JSON**. The **Issues** tab, shaped as Snyk's
  Vulnerabilities, has the open issues grouped by severity, quality or file,
  a filter and **Copy issues as JSON**. Sonar keeps issues only for a branch's
  newest analysis: codepulse keeps them, so an analysis keeps its issues after
  a newer one comes. Projects are added by their exact key in Menu → Providers.
  See [the Sonar guide](docs/providers/sonar.md).

- codepulse needs Git 2.17 or newer and says so at startup, with the version
  it found and the fix, instead of starting and failing to list the branches
  (RHEL 7 ships Git 1.8) or to remove a scan's worktree (Git 2.17).
- Menu → Providers ends with what the providers need on this machine: for
  Snyk (when it is on) its CLI and the tools this repository's projects
  need (Java with Maven or Gradle, Bun, Go, pnpm and npm for the override
  hints, each on its own row), each ✓ with its version or ✗ not on PATH (or
  doesn't run). Under the mouse a row says who needs it for which files, or
  what happens without it and the fix. Enter checks it again. The tools are
  checked once the Providers tab is shown, each in a folder of its own under
  codepulse's cache, so no project's settings (Maven's `.mvn/jvm.config`, a
  Go toolchain a `go.mod` names) apply. A broken pnpm leaves the override
  hints to npm. A `JAVA_HOME` without a Java doesn't run, as Maven and Gradle
  refuse it, even with a Java on PATH.
- On Windows the override hints work with Node's `npm.cmd` and with pnpm from
  corepack or a global npm install: the shim is started through its Node.

### Changed

- An idle codepulse does nothing. Git's auto refresh reads only when the
  repository changed: its refs, HEAD, the index, the stash or a file of the
  working tree (watched on macOS and Windows). An idle repository starts no
  Git process there, and every 5 minutes it reads everything anyway. Providers
  poll a quarter as often while another window has the terminal's focus, and
  fetch what is older than their interval when it comes back. A long subject on the
  selected row scrolls out and back twice, then rests.
- Faster: the binary starts in about 20 ms instead of 80 (compiled to
  bytecode, without the run-time JSX transform). One key press shows the
  commit's details at once instead of after 150 ms. A graph with many branches
  builds much faster (100,000 commits and 1,000 branches: 3 s to 0.2 s). The
  cache's cleanup of repositories unused for long runs after the first frame.
- Fewer requests: GitHub no longer asks for the runs' jobs, which github.com
  rejects (a second query every session), and a Jenkins branch job that was
  never built isn't listed again on every refresh (27 requests to 3). A
  refresh asks GitHub only for the pull requests updated since it last read
  them, ten a page (a busy repository's 5 requests and 460 KB every 2 minutes
  were one request of a few KB). It reads them all on the first fetch, on a
  Reload and every 15 minutes, which also drops one deleted or out of the
  token's sight.
- A smaller cache: snapshots and logs are stored compressed, and the Dashboard
  reads each Snyk scan's counts, not the scan (a cache of 56 MB came to 5.9 MB,
  Snyk on the Dashboard 10 ms to under 1). What earlier versions stored moves
  over after the first start, a few entries at a time, then the file shrinks
  once. An earlier codepulse still opens the file (see
  [Upgrading to v0.23.0](docs/cache.md#upgrading-to-v0230)).
- Less memory for long histories: rows showing the same lanes share them, and
  a row's lines are drawn again from saved lanes when it comes into view
  (100,000 commits over 200 branches took 2.3 GB, now under 120 MB). The graph
  draws as before.
- The selected row's provider chips and dates keep their weight, as its
  branch badges do: the row's highlight marks it. Bold made some terminals
  brighten the chips' colors.
- Every provider's Cache count is now 50, 100, 200, 500 or 1000 commits, and
  200 by default (was 10 to 500, and 20). A count of 10 or 20 a configuration
  saved (earlier versions wrote 20 as the default) reads as 200.
- A provider's count in the graph (GitHub's and Jenkins' runs, OpenShift's
  resources and events, Snyk's severities, Sonar's gate and ratings) says what
  it counts on its own under the mouse, not with the rest of the row's, and
  only that count shows a click opens it, lighter. A `…` of counts the column
  had no room for lists those.
- Tooltips open after 500ms by default, not 250ms, so moving the mouse across
  the screen opens fewer of them. Menu → Repository → Preferences → Tooltip
  delay still offers 250ms.
- The Dashboard's provider and branch names stand under their headers, and
  each day's divider starts where the header's rule does, one column left.
- One ellipsis everywhere: busy text and placeholders end in `…` like cut
  text, not `...` (`fetching runs…`, `Enter namespace…`).
- A calmer Dashboard: only what needs someone keeps its color on every row (a
  failure, a warning, something still running). A passed run, an opened or
  merged pull request, a cancelled build and a commit are muted, their marks
  too, until selected.
- A Dashboard event's provider and branch are badges you can click: the
  provider shows the event in its provider's view, as `s` does; the branch opens
  the event's Info tab. Both turn lighter under the mouse and say what a click
  does.
- A tooltip's `click to open the Info tab` names the screen it goes to in the
  accent, underlined, so it reads as part of the interface.
- The bar's clickable badges say what a click does under the mouse: views,
  projects, modes, the Dashboard's providers and the hidden projects' counts.
- The theme OpenCode Original is now Codepulse Original, and the default for a
  new setup. Its old ID still names it; a setup that saved a theme keeps it.
- Every predefined theme is readable and tells apart what it must, checked by
  a test (WCAG 2 contrast, CIEDE2000 colour difference): providers that shared a
  colour (Git and Snyk in six themes) have their own, unreadable badges and
  selected rows read, dimmed badges show, neighbouring graph lanes differ. Each
  keeps its palette: a colour only got lighter or darker, or another of the
  theme's own. A Sonar colour pair is ready for the Sonar provider.

- OpenTUI 0.9.12 (from 0.6.1) and Solid 1.9.20: about 10 to 18% less process
  memory. Centred labels (side panel tabs, the menu's and help's tabs) can sit
  one column to the other side, as OpenTUI's layout now rounds the other way.
  Solid 2 waits for OpenTUI's Solid bindings, which still need Solid 1.
- Bun 1.4.5 (from 1.4.3) builds and tests the release; its SQLite is 3.54.1.

- The flake hunt runs on the release's feature branch before its pull
  requests, so a flaky test is fixed there instead of in extra pull requests
  into `develop` and `main`.

### Fixed

- A move made while the graph was read again in the background stays: the
  cursor went back to the commit selected when the read began.

- With several codepulse windows open, provider results saved at the same
  moment no longer get lost. A cached result read again soon no longer writes
  to the cache.
- Snyk: the working tree's scan counts on the uncommitted row take their
  severities' colors, as a commit's do, instead of the row's muted one.
- A job's or build's log keeps its lines and the place in them on `r`, until
  the newer log replaces them: it no longer jumps to the top.

## [0.22.0] - 2026-12-01

### Added

- Snyk scans the working tree before you commit: in the Snyk view the
  uncommitted node has **Scan working tree**. It scans the files as they are now,
  new ones too, in a snapshot that leaves your index, files and branch alone, and
  marks what your change adds as `new` against HEAD. Only when asked; never
  cached, and dropped once a dependency file's contents or HEAD change.

### Fixed

- Jenkins: a finished build of a branch whose branch was merged and deleted no
  longer disappears. Jenkins stops listing the deleted branch's job, and every
  fetch removed its builds, so they showed from the cache and vanished when the
  fetch ended. Only a build still running there, and the builds of a job taken
  out of the settings, go.

### Changed

- The Dashboard reads by importance: the provider, the branch, what happened,
  then its commit and time. No graph column and no knots: on the selected row the
  provider is its tab's badge and the branch its badge in the graph, muted words
  on the others, and only a day starts a new group. Menu → Providers → Dashboard → Knot size is
  gone; a saved one is ignored, and the next save takes it out.
- The Dashboard has modes where the graph's are: `most recent`, `problems first`
  (each day's failures, warnings, running builds and Snyk scans that found
  something or were incomplete first) and `problems only`.
  A click on one, or `p` for the next; saved per repository. The provider
  badges moved beside the event count.
- A tooltip's muted `click to open …` line sits after an empty line, apart from
  what the tooltip says; a tooltip with only that line has none.

### Refactored

- Biome 2.6: its config migrated, and two `x >= 0 ? x : 0` became
  `Math.max(x, 0)` as its new rule asks.
- CI runs the tests on all six runners the release builds on, Windows and Linux
  ARM64 included; the Release waits for that CI to pass on the tagged commit
  instead of testing again.
- Tests wait for what they expect instead of sleeping a fixed time
  (`src/testing/wait.ts`), and a check refuses new fixed sleeps.
- Every UI test waits until its screen is closed before the next one opens
  (`await setup.dispose()`); a test that leaves one open fails.
- CI runs lint and types once and the tests on the six runners side by side; the
  installer checks only when a change touches the installers (and at every
  release), and a newer push to a branch cancels the older run.
- A flake hunt run by hand before a release: the suite five times on Windows
  ARM64, listing every test that failed at least once.

## [0.21.0] - 2026-11-30

### Added

- Tooltips. Under the mouse, a badge cut short or a `+N` shows the names it
  stands for; a provider's counts say what they count (`2 failed`, `3 high`); a
  date shows its date and time with the year; a cut text shows whole (a commit's
  subject, a filter term, a Dashboard event, a name in the details); a commit's
  author shows their email; a status mark in the details or on the Dashboard
  says what it means, in its legend's words; a Dashboard event's knot names its
  provider. A tooltip taller than the screen has room for counts the rest (`and
  12 more`). A key, a click that opens something, a dialog or a resize closes
  it. **Menu → Repository → Preferences → Tooltips** turns them off, and
  **Tooltip delay** sets how long the mouse rests first (250 ms by default).
- A pull request's chip in the graph shows its target and branch in their
  lanes' colours (`main ◀ feature/x`), then its state and title (`open · …`);
  an open one previews its merge in the graph.
- A single click on a graph badge opens what it names: a branch's, a tag's or
  HEAD's the Info tab, a pull request's its row in Pull requests, a namespace's
  its Resources, the stashes' the Stashes tab. A click on a provider's counts
  opens the tab they count (GitHub runs, Jenkins builds, OpenShift Resources and
  Events, Snyk Vulnerabilities). What a click opens turns lighter under the
  mouse, and its tooltip ends with it, muted (`click to open the Info tab`).
- A double click on a graph row or a Dashboard event does what Enter does, and
  selects no word in it.
- A graph row shows at most three ref badges and three provider names, each
  group with its own `+N`; the stashes have a badge of their own, in the Git
  view only. A narrow row keeps its most important badge rather than only
  counts.
- The OpenShift Events tab shows Normal events in green, as the graph's count
  does, with a legend for its colours.
- A Git command that hangs says `still running` in Debug after 10 seconds and
  stops at a time limit: 5 minutes for a fetch and for reading history (`log`,
  `rev-list`, `blame`), 1 minute for the rest. What it started (an `ssh`, a
  credential helper) stops with it.

### Changed

- A full date reads `02. Mar 2026 09:25` everywhere: in the Info tab, the
  Dashboard's details and tooltips, on a 24-hour clock.
- The graph's lanes take room by the layout's size (6, 9 or 12 lanes), and a
  commit's subject keeps at least half of its column.
- The command bar fits the group's projects beside the branch and the count,
  whole, and counts the others; a long branch name shortens first. In a narrow
  bar the count sits beside the modes.
- A Dashboard event's text is cut at its end with `…`, as the graph's subject
  is, not in its middle.
- Over SSH a copy goes through the terminal (OSC 52), so it lands in the
  clipboard of the machine in front of you.
- The graph's header lights up under the mouse, and a click on it focuses the
  graph, as the details' tabs do.

### Fixed

- A GitHub run or Jenkins build still running reads its jobs and stages again on
  every refresh, instead of showing the ones it had when first opened.
- A long hunk in the diff dialog fills the dialog to its bottom without a scroll
  first.
- In ancestry mode, a merge's fan-out lines keep their junctions, the path
  coming in from another lane turns down a merge's column in a curve, and no
  line runs over commits outside the path.
- A stopped Git command that had started a helper (an `ssh` under a fetch)
  returns at once instead of when the helper ends.

## [0.20.0] - 2026-11-21

### Added

- GitHub pull requests. In the GitHub view a `PR #123` chip marks the commit an
  open pull request's branch points at (muted for a draft, and for one merged or
  closed recently); a chip is never shortened, a tight row folds it into `+N`.
  Such a commit has a **Pull requests** tab: each pull request with its age and
  mark (`◀` open, `✓` merged, `○` closed) and a legend. Enter opens an open one
  on its branch, target, author and the files it changed since its branch left
  the target, read by Git as GitHub's Files changed shows them; Enter on a file
  opens its diff, `←`/`→` move between the files. `o` opens it on GitHub. A pull
  request whose commits this clone hasn't (pushed since the last fetch, a target
  never fetched, a fork) fetches them when opened, its own alone.
- While the Pull requests tab is open, the graph previews the merge of the pull
  request under the mouse or the cursor: a muted line from its branch's commit
  to its target's, with `◀` at the target, drawn in a free column so the lanes
  don't move.
- The Dashboard shows pull requests opened, merged and closed, each at its time;
  their details open on the Pull requests tab at their row, and a file's diff
  opens from there too. Pull requests are read with each fetch (the open ones
  and those closed within the Dashboard's longest window) and are not saved. The
  token needs Pull requests: read.
- OpenShift keeps the Kubernetes warnings about a commit's resources with the
  commit, so they outlast the cluster's own copy (3 hours by default). The new
  **Events** tab shows them as a tree by namespace and reason: first in red what
  a failing resource's status says is wrong, then the warnings in the warning
  colour, then the Normal events the cluster lists now. One only the cache has
  says `(cached)`, and a reason whose events are all cached is muted.
- The graph's OpenShift columns are now **Resources** and **Events**: what the
  cluster runs of a commit and its events, each count in its colour, with what
  only the cache has muted at the end. In Resources a resource OpenShift still
  warns about shows `!`.
- OpenShift's saved warnings are Dashboard events at the time they were first
  seen, with a yellow `!`; their details open on the Events tab at their row.

### Changed

- "Show in" from the Dashboard opens the graph's details on the event's own tab
  (a pull request's Pull requests, a warning's Events, else its provider's
  first) with the cursor on the event's row.
- Help writes the Dashboard's filter commands as `:hide <provider>` and `:show
  <provider>`.
- Labels use sentence case throughout: Last run, Last scan, Commit date, Checked
  out, Color theme, Repository selector.
- Debug names which list failed when a GitHub pull request list can't be read,
  and says a 404 means the token can't see the repository.

### Fixed

- A finished pod's `Ready False` (`PodCompleted`) is no longer shown as a
  failure.
- OpenShift no longer loses a commit's saved builds or warnings when the cache
  limit drops it while a save is on its way.
- A failed OpenShift Build without a reason now shows why it failed in Events.
- A namespace whose event list fails is named under the Events tab, as one the
  token may not list is.
- Typing in a filter in the Dashboard's details no longer runs app keys: `m`,
  `q`, `f` and `s` type instead of opening the Menu, quitting, fetching or
  showing the event.
- One OpenShift watch that drops no longer leaves its kind stale while the
  others stay open: all watches start again from a fresh list. One refused watch
  is reported at once, and the others keep watching.
- Wrapping a long log (`w`) no longer mounts every line: a 20,000-line log stays
  near 110 MB instead of over 1 GB. Wrapped lines break at the width, not
  between words.
- A configured branch (`branch` setting or argument) now scopes every page of
  history and every refresh, not only the first load: the graph opens on that
  branch's view.
- File names with a tab, a newline or a quote are listed exactly and their diffs
  open.
- A stash made with `git stash -u` lists its untracked files, and they open.
- A Git read that fails (a missing commit, a broken diff) shows an error instead
  of "No changes" or an empty file list.
- A branch or tag name with a comma stays one ref.
- An OpenShift Pod labelled or annotated with its commit is placed on that
  commit, listed or watched.
- Clearing Group or App name in the Menu removes it from the saved settings, so
  it stays cleared after a restart.
- A Jenkins build without the Pipeline REST API (or a freestyle build) keeps its
  Console row and test report. A Jenkins login page is reported as an
  authentication failure, never shown as a console log.
- A GitHub 401 while reading a run's jobs stops automatic requests until Reload
  and says the token expired, as one on the runs does.
- Snyk ranks a prerelease below its release, so the smallest fixing version is
  suggested.
- The Dashboard keeps newest-first order through the hour that repeats when
  daylight saving ends.
- A file whose name Git would read as a pattern (`:(top)x`, `*`) opens its diff.
- A failed `git status` shows the history with an error instead of a clean
  working tree; a failed file, blame or stash read is an error too.
- Switching to a repository applies its configured branch, as at startup.
- An OpenShift watch that fails stops the others before the list is read again,
  and a terminating Pod is on no commit, also one labelled with its own.
- A Jenkins authentication failure on a build's stages stops automatic requests
  until Reload, as one on the builds does.
- Wrapped log lines with wide characters (CJK), tabs or joined emoji take their
  real height, so `G` and search land on the right line. While wrapped, the line
  numbers are as wide as the last line's from the start.
- A quiet refresh says when `git status` fails and clears that once it reads
  again. A stash whose files can't be read says so instead of opening empty.
- Snyk reads a project's package manager for all its vulnerabilities, and a
  dependency group's highest needed version follows the same version order.
- "Show in" from the Dashboard lands on the event's row every time, also for an
  event shown before, and on the run itself rather than its first job.

## [0.19.0] - 2026-11-18

### Changed

- The Dashboard and the graph keep details of their own: coming back to one, its
  tab, cursor and focus are where you left them, whatever you did in the other.
- Moving through the Dashboard redraws only the row the cursor leaves and the
  row it reaches: with 1,000 events a key takes 4 ms instead of 38 ms.
- GitHub, Jenkins and OpenShift save a fetch's runs and builds to the cache in
  one go instead of commit by commit, which on Windows took seconds for a large
  fetch. A refresh that brings nothing new writes nothing, so the Dashboard no
  longer reads every cache again after it.
- The last 10 apps you left keep their graph and Dashboard events, so coming
  back shows them at once. Older ones are read again, so a long session through
  a large group no longer keeps every app in memory.
- The graph draws only the commits near the screen, however much history is
  loaded. After five pages of older commits codepulse takes about 170 MB instead
  of 590 MB, a page loads in a third of the time, and a key takes as long with
  1,200 commits as with 200.
- A CI log opens at once, however long it is: one of 20,000 lines takes 20 ms
  instead of 650 ms, and codepulse takes about 110 MB with it open instead of
  930 MB. With wrap on, a long log still takes as long as before.
- The Dashboard draws only the events near the screen: with 1,000 events it
  opens in 50 ms instead of 170 ms and takes 5 MB instead of 66 MB, and a
  reload redraws only the events that changed.
- The Dashboard's side panel reads an event's commit once the cursor stops on
  it, and only for Info: moving through the events starts no Git.
- A refresh with nothing new starts 7 Git processes instead of 9.
- A finished Jenkins build's console log is kept in the cache instead of in
  memory, and its stages share one read of it while its log is open.
- A custom theme without a `base` may leave out the providers' colors: each
  provider's badge then takes the theme's accent, with its background for the
  text.

### Fixed

- In the compact layout, the graph's details no longer stay over the Dashboard.
  Back in the graph they open again as you left them, with the keyboard in them;
  before, they showed while the keys moved the graph behind them.
- OpenShift waits longer between automatic requests after failures, as GitHub
  and Jenkins do. On the Dashboard, a cluster that fails is no longer asked
  again on every visit.
- A request to GitHub, Jenkins or OpenShift whose server sends its headers and
  then stalls times out, and a repository switch stops it. Before, it could wait
  forever once the headers had come. A long log that keeps coming is still read
  whole.
- Closing a GitHub or Jenkins log stops its download. Before, a long log kept
  loading after it was closed.
- Auto refresh shows a changed remote, a tag's new message and a stash replaced
  by another, also when no commit or branch moved. A selected Uncommitted
  changes row shows the files as they are now on each refresh.
- Turning off Allow host for a GitHub Enterprise host is saved. Before, the host
  stayed in the settings file and was trusted again after a reload.

## [0.18.0] - 2026-11-17

### Added

- **Dashboard**, a new first view in the tab row (Tab from the last provider, or
  a click). The open app gets a straight line, a "rope", and everything that
  happened is a knot on it in its provider's color: commits on the main branch,
  GitHub Actions runs, Jenkins builds, OpenShift builds and Snyk scans, newest
  first, in the columns Commit, Branch, Time and Event. The branch is the one
  the provider names (a GitHub run's, a Jenkins multibranch job's, an OpenShift
  build's Git ref), else the one the commit was made on: the main branch for its
  own first-parent line, else the branch whose tip reaches it in the fewest
  first-parent steps, so a commit merged from develop stays develop's. Local
  branches count for commits not pushed yet. A knot is the events within an
  hour; a line from the Commit column to the end starts each day, with the
  weekday and date where the times are. The project row keeps the group's
  badges, so another app's dashboard is a click away, and the event count is
  where the graph's commit count is. Where the graph's modes are, each provider
  is a badge in its knot color: a click, or `:hide NAME` and `:show NAME`
  (`:show` alone shows all), hides its events (the badge goes grey and the count
  reads `26 / 30 events`), another shows them again. From 180 columns a side
  panel shows the selected event in its provider's own tab for the event's
  commit, with the event's run, build or resource open and its name in the
  Dashboard's color, the one that provider's view shows (GitHub's runs with
  their jobs, steps and annotations, Jenkins' builds with stages and tests,
  OpenShift's resources, Snyk's Vulnerabilities and Dependencies), with its
  legend, and **Info**, the commit as the graph's Info tab shows it (branches,
  tags, author, date, subject, body, children and parents). `→` gives the tab
  the keyboard: `↑`/`↓`, Enter (open a run, a log) and `←`/`→` between Snyk's
  two tabs work as in the provider's view, and `←` on the first tab gives it
  back. A commit has Info only. Below 180 columns, Enter opens the same as a
  dialog. Each event's mark and legend are the ones its provider's detail tab
  shows: a scan with findings gets Snyk's `▲` in its worst finding's severity
  color, then its total and every severity in order
  (`scan · 4 vulnerabilities · 1 critical · 3 high · 0 medium · 0 low`), each
  count in its severity's color and muted at zero. A scan without findings lists
  every severity at zero, like Snyk's `C0 H0 M0 L0`, and a partial scan ends in
  Snyk's `?` in the warning color. Enter, or **Show in GitHub** (the event's
  provider) at the top of the details, shows the event's commit in that
  provider's view with its details focused (`s` in the compact dialog, where
  Enter acts on the tab's rows). A click on a row only selects it, and `o` opens
  a run's or build's page. While the dashboard is shown, each provider fetches
  and auto refreshes as if its tab were open, without a loading status, and Snyk
  scans the tips of its Auto scan branches, so the events are fresh without
  visiting each tab. A failed fetch or scan shows in the message box, worded as
  on the provider's tab; several share one box
  (`Errors from GitHub and Jenkins`) with a line each. Closing it with `✕` or
  `:clear` keeps it closed until an error changes. A build or run that is still
  running shows as running (`● CI #814 running`), from what the providers hold,
  and turns into how it ended in the same row. The selected row is bold and in
  the Dashboard's color, as a provider view's is in its own. The dashboard reads
  Git and the provider caches, and reads them again whenever a provider finishes
  a fetch or the graph is read again. A provider turned off has no events there,
  also none it cached before, and asks nothing. `r`, `f` and `:reload` fetch
  every provider that is turned on again, as they do for one provider on its
  tab, so a build that just finished shows at once. **Menu → Providers →
  Dashboard** turns it off (Enabled, on by default: without it there is no
  Dashboard tab and a repository set to start in it starts in Git) and sets how
  far back it reads (Time window, 1 to 30 days, 7 by default) and how long a
  knot is (Knot size, 15 minutes to 4 hours, 1 hour by default). The Dashboard
  tab has its own color in every theme; custom themes set it with `dashboardFg`
  and `dashboardBg`, which a standalone theme (one without `base`) must have:
  one without them is skipped, and Debug names the missing colors. The graph's
  search (`/`), path filter and ancestry don't work on the dashboard, an open
  search bar closes when it shows, and Esc there leaves the graph's highlights
  and branch view alone.
- **Menu → Repository → Preferences → Start in** chooses the view a repository
  opens in: Git (the default), the Dashboard or a provider that is turned on.
  Saved per repository as `startView`. Another repository of the group opens in
  its own start view the first time it's shown, and where you left it after
  that. A provider turned off since starts in Git.
- **`ctrl+f`** and **`:pull`** fetch, then fast-forward each local branch that
  is only behind its remote branch, like `git pull --ff-only`, and say what
  moved. So a pull request merged on GitHub reaches your local `main`. The
  checked-out branch moves with its files only while no tracked file has
  changes. A branch with commits of its own, or one checked out in another
  worktree, stays where it is, and the message says why. **Menu → Repository →
  Preferences → Auto fast-forward** (off by default, saved per repository as
  `autoFastForward`) makes `f` and Auto fetch fast-forward too. They only report
  a branch that stayed behind. **Menu → Repository → Actions → Fast-forward**
  does what `ctrl+f` does.
- Snyk Dependencies: a Maven `managed` pin is also marked `removable` when every
  dependency that brings the package already asks for the pinned version or
  later, so Maven would pick at least that version without the pin. Their POMs
  are read from the local Maven repository (`~/.m2/repository`, or where
  `settings.xml`, `.mvn/maven.config` or `MAVEN_OPTS` put it), where Maven saved
  them while Snyk resolved the tree. Nothing is downloaded: a POM that is not
  there, a version range or an unknown property keeps the pin. A direct
  dependency keeps its pin too. Scans made before this version show it after
  **Rescan commit**. Only plain version numbers (`1.86`, `2.13.4`) are compared:
  a version with a qualifier or a `-` (`1.0-rc`, `1.0-1`) keeps its pin, since
  Maven orders those in ways this check doesn't, and so does a number part
  longer than 15 digits. A dependency that asks for a variant of the package (a
  test jar, a classifier) keeps the pin as well.
- `bun run demo`: a third app with a long name
  (`customer-notification-service`), shop-web with a `main` behind its remote
  while a file has changes and a `dev` with commits on both sides (for
  `ctrl+f`'s warnings), GitHub runs and OpenShift builds that name their branch,
  and the last fetch dated by the demo's clock. `--colors` names each color in
  the shots by its theme key (`«severityHigh:3 high»`), so a play can check
  colors too.

### Changed

- The footer's spinner and its label (`GitHub fetching`, `Snyk scanning`) show
  once work has run for half a second, so quick background refreshes no longer
  make the footer blink. The Dashboard says `Dashboard reading` only while it
  reads an app for the first time; reading it again keeps its events and stays
  quiet.
- Snyk's severity legend, below the Snyk tab and in the Dashboard's details,
  names each level beside its triangle (`▲ critical ▲ high ▲ medium ▲ low`)
  instead of four triangles and `severity`.
- OpenShift lists its builds once when a repository loads, like GitHub and
  Jenkins already fetch their runs, and Snyk scans the tips of its Auto scan
  branches on every view, once per new tip. So the graph and the Dashboard show
  them before their tabs are opened. Auto refresh still runs only on a
  provider's tab and the Dashboard.
- The GitHub Actions provider is called **GitHub** in the app: its tab, the
  dashboard's provider badge, the footer's `tab` hint, **Menu → Providers**, the
  help, a job log's title and the theme dialog. Its detail tab is still
  **Actions**. The config (`providers.github`) and the theme colors
  (`githubActionsFg`, `githubActionsBg`) keep their names.
- The Jenkins and OpenShift detail tabs are called **Builds** and **Resources**:
  each detail tab names what it lists, like Actions, Vulnerabilities and
  Dependencies.

### Fixed

- Jenkins: a build that started after codepulse had read its job now shows
  without a restart. A build still checking out (no commit yet) or one for a
  commit the graph got later no longer makes Jenkins skip its job from then on,
  a branch pushed since is found (each fetch lists the multibranch project's
  branch jobs again), and Auto refresh looks for new builds too, not only at the
  ones already running. It asks each job for its last build and lists only the
  jobs with a new one.
- Menu → Providers → OpenShift: an empty **Server** or **Console** reads
  `Enter server URL...` / `Enter console URL...`, like the other fields, instead
  of nothing or `optional, for o`.
- A config value Codepulse ignores
  (`"dashboard.enabled" must be a boolean, ignoring`) now shows in Debug, once
  per run. Before, the warning was dropped and the value silently ignored.
- Switching to another app of the group no longer lets Snyk scan the previous
  app's branch tips in the new one (`Unable to resolve commit SHA`): the switch
  changes the repository and its branches in one update.
- **Menu → Repository → Actions → Fetch remote** says `just now` instead of a
  negative age when the last fetch time is ahead of the clock.
- Another repository, opened with a group badge or **Switch repository**, uses
  its own Auto fetch, Auto refresh, Page size and Show all branches. Before, it
  kept the first repository's, so it might never fetch, and the menu showed and
  saved the first repository's values.
- The details keep what you opened when you switch tabs or when the terminal
  width crosses into or out of the side panel: open runs and attempts (GitHub,
  Jenkins), closed namespaces (OpenShift), the Snyk view, collapsed folders and
  the Info sections. Before, a resize or a tab switch closed them and the cursor
  landed on another row. The footer also keeps offering `o open` after such a
  resize.
- Clicking `enter` in the footer of the compact details works the first time
  they open after startup. It stayed unclickable until the details had been
  opened once before.
- `codepulse xyz` without a folder `xyz` opens the project selector with "Hmm,
  that directory doesn't exist" instead of stopping with a fatal error about
  Git. Without Git installed, the startup now says so the same way.
- Jenkins with more than 25 branch jobs in a multibranch project caches the
  finished builds it read, like GitHub and OpenShift. Before, it cached nothing,
  so its builds never showed on the dashboard or below the fetch depth.

## [0.17.0] - 2026-11-11

### Added

- `o` opens the selected row in the browser from the detail panel: a GitHub run
  or job, a Jenkins build, an OpenShift namespace or resource, or a Snyk finding
  (its security.snyk.io page). The footer offers `o` only on rows that have a
  page.
- OpenShift **Console** setting (optional): the web console URL that `o` uses
  for namespaces and resources, in the detail panel and the resource dialog. It
  cannot be worked out from the API server URL.
- OpenShift resource dialog: an events view. `c` cycles log, JSON and events for
  Pods, Builds, Deployments and DeploymentConfigs. It starts with what the
  status says is wrong (a container waiting on `CrashLoopBackOff`, its last
  run's exit code and restarts, failing conditions with their messages), which
  stays after OpenShift deletes the events and where they are forbidden. Then
  the events, newest first (`LAST SEEN TYPE REASON COUNT MESSAGE`), warnings in
  the warning colour, searchable, and `r` refetches them. The dialog title
  counts the warnings. It needs `list` on `events`; without it the view says so.
- OpenShift view: each namespace that runs a commit shows as a badge next to its
  refs, also below the fetch size. The badge only names the namespace; the Live
  counts and the details show whether it is ready, rolling out or failing, and a
  legend below the tree explains the row marks. A namespace running a commit the
  graph does not show is named at the end of the graph.

- GitHub Actions: a failed job lists its annotations after its steps (failures
  and warnings, with file and line). Enter opens the job log with the message
  searched; they are read once per failed job and cached.

- GitHub Actions re-runs: the run row names its attempt (`attempt 2`), and
  earlier attempts are folded rows at the end of the run that expand to their
  jobs and logs.

- Jenkins stages are selectable: Enter opens only that stage's part of the
  console log, titled with the stage and its time, and `←` / `→` move between
  stages. `←` from the first stage shows the full log: a summary (each stage
  with its mark and time, the test counts), then the whole console. It is cut
  from the cached console log, so no extra requests. A stage in a parallel
  branch opens the full log with a line that says so: the branches write to the
  console at the same time.
- Jenkins: a finished build with a JUnit report shows a **Tests** row with its
  failed tests. Enter opens a failure's error and stack trace in the log viewer,
  titled with the test, `←` / `→` move between failed tests.
- Jenkins: a legend below the tree explains the marks
  (`✓ passed ● running ✗ failed – skipped ○ aborted`).
- GitHub Actions: the job log's title gives the job's time, and the log starts
  with its steps (marks and times). A legend below the tree explains the marks
  (`✓ passed ● running ✗ failed – skipped ○ cancelled`).

- Snyk Vulnerabilities compare with an earlier scan: folded NEW and FIXED trees
  at the end, their muted headings naming the scan (`vs parent 4c5d6e7`, or
  `vs 1a2b3c4, 3 commits back` when the parent has no scan and the nearest
  scanned commit stands in). Added findings also keep a muted `new` under their
  severity. `new` and `fixed` work as filter words. A project that either scan
  could not resolve is left out of both trees, and a partial scan that does not
  name its failed projects is not compared at all.

- `bun run demo` (from a source checkout): codepulse on two made-up repositories
  with GitHub Actions, Jenkins, OpenShift and Snyk data, offline and without
  touching your config or cache, on macOS, Linux and Windows. The main one has
  86 commits with every shape the graph draws (octopus and criss-cross merges,
  stacked branches, three roots, more lanes than fit, so it scrolls sideways),
  commits that edit a small TypeScript shop, and CI and cluster logs as long as
  real ones. Every provider can start normal, empty, off or failing
  (`--github error:rate-limit`), `--live` moves the world on (runs finish, a
  rollout fails, a new commit arrives), and `--play "STEPS"` runs it headless
  and prints the screens as text, the same every run. See
  [docs/demo.md](docs/demo.md).

### Changed

- Graph: while it scrolls sideways (more than 12 lanes), both edges are marked.
  A triangle in the commit's color means the row's commit is off-screen on that
  side (`◀` was drawn on the right for both sides, always gray); a line that
  runs past an edge fades into a dashed end (`╌─`, `─╌`), or into the triangle
  when it leads to that commit. Cut lines no longer seem to start from nothing.
- Graph: a commit that starts several branches is one block. The rows above it
  show the branches joining its line (`├─┼─╯`); they drew the block on every
  row, a tall bar.
- Graph: a branch no longer starts directly below a root commit (the first
  commit of an orphan branch like `gh-pages`, or of an unrelated history), where
  the two read as one branch. It takes the next column.
- Jenkins rows are as quiet as the OpenShift tree: a build lists its stages
  straight under it (no **Pipeline** row) with their marks only. Times and test
  counts moved to the log viewer, so the build's age no longer shifts when its
  stages load. A build without stages has one **Console** row.
- GitHub Actions rows are as quiet as the Jenkins and OpenShift trees: names,
  marks and the run's age, without step counts, times or the annotation count. A
  job that passed is one row; a failed or running job lists its steps.
- Jenkins logs show `[Pipeline] { (Unit tests)` as the heading `▸ Unit tests`
  and mute the rest of the Pipeline markup, a parallel branch's opening too.
- Log and diff footers say where the arrows go, without abbreviations:
  `← previous stage · → next stage`, `← full log`, `→ first stage`,
  `previous test`, `previous job`, `previous file`. The arrow that goes nowhere
  is left out of a log footer. Search reads `n/N next/previous`.
- Jenkins multibranch: over the 25 branch-job limit, the branches in the graph
  are read first, then the most recently built. The notice gives the counts and
  what they mean (`Branch jobs · 25 of 61 read`, then
  `Builds on the other 36 do not show.`).
- Graph ref badges take only their own width, so short names (`main`, `dev`) are
  no longer folded into `+N` for the room a long name would need.
- A selected Snyk severity, NEW or FIXED heading keeps its colour on the arrow
  too. The row shade marks the cursor.

### Fixed

- CI logs: the first line of a GitHub job log no longer shows its timestamp
  (GitHub's logs start with a byte order mark), and `issues only` and
  `errors only` no longer list passing tests whose names say failed
  (`(pass) checkout > keeps a failed payment`, `✓ …`, `… PASSED`), nor drop
  failed ones whose names say warning.
- GitHub Actions: a re-run no longer shows the jobs of its earlier attempt. Jobs
  were kept by run, and a re-run keeps its run's id.
- GitHub Actions: a fetch that fails in the background (a rate limit, offline)
  shows its error like Jenkins does. The runs looked as if they were still
  loading until a Reload.
- A terminal made smaller keeps the selected commit on screen, and a diff or log
  open from the details stays open when the terminal becomes too narrow for the
  side panel (the details came over it).
- In a narrow terminal (details as a dialog), `Esc` in a CI log or an OpenShift
  resource goes back to the details, like it does from a diff. It closed the
  details too and left the keys going to them, so Enter reopened the log. The
  details also come back as they were (open runs, attempts, cursor), not rebuilt
  with the first failure open.
- OpenShift: when the cluster lists but does not allow watching, the **Watch
  denied** notice no longer disappears as soon as the next build list arrives.
  The data can go stale while the watches are stopped, so the notice stays until
  a Reload.
- Log views `issues only` and `errors only` keep test failures: a line ending in
  `FAILED`, an error or exception with its message
  (`AssertionFailedError: expected …`), Bun's `(fail)`, Jest's `✕`, Vitest's `×`
  and `FAIL src/…`. `0 failed` is not an error.
- A GitHub run no longer shows its first job's time as the run's time (`CI #812`
  read `2m 17s` while `test` took `5m 17s`), and a skipped step no longer shows
  `0s`. Times are in the job log now, each job's and step's own.
- OpenShift `(cached)` marks only a Build the cluster no longer lists. A Build
  it still lists is fresh, also once it is saved.
- A Deployment scaled to 0 no longer marks its commit as running in a namespace.
  Details list it with `0 replicas`.
- OpenShift Live counts show for every running commit at once. When the live
  list came before the Build list, a commit only got them once selected.
- A long OpenShift resource name no longer pushes its status mark out of a
  narrow detail panel.
- Log search with wrap off: a hit past the right edge moves the lines sideways
  (they start with `…`) so it shows.
- A followed OpenShift log that drops its oldest lines keeps the selected search
  hit (`2/2` stays `2/2`).
- A narrow footer leaves out whole key hints, least needed first, instead of
  cutting the last one mid-word. Log and resource dialogs too: at 90 columns
  `o open` was cut off behind a dangling `·`.
- Graph subjects that do not fit end in `…` (opentui cut them in the middle with
  `...`), counted in terminal columns so wide characters (CJK, emoji) no longer
  shift columns; ref badges too. Run tree, OpenShift group and stash rows end in
  `…` the same way.
- A selected Snyk package row (Vulnerabilities grouped by dependency) shows its
  full coordinate and scrolls.
- The footer's `tab` hint says `Actions` for the GitHub view, like its detail
  tab.

## [0.16.0] - 2026-11-09

### Added

- Search CI job logs and OpenShift resource logs and JSON with `/`; `n` / `N`
  move between hits, Esc clears the search before a second Esc closes the
  dialog. While typing, the search bar is highlighted from `/` to its hit count,
  and the current hit's line number is shown in the hit color across the number
  column.
- `r` reloads a CI job log (newer output of a running job, or a retry after a
  failure; a finished job's log comes from the cache). In the OpenShift dialog
  `r` refreshes what is shown: the log, or the object in JSON view.
- Failure first: entering a commit's Actions or Jenkins tab opens its first
  failed run and puts the cursor on its first failed job.
- The footer names every provider's work, including auto refresh:
  `GitHub Actions fetching`, `Jenkins fetching`, `OpenShift fetching`,
  `Snyk scanning`.
- Graph chips show cancelled, skipped, and unknown CI runs as a grey chip; a
  partial Snyk scan adds a warning `?` after its scan time, and a commit being
  scanned says `scanning...`.
- Compact details show why a provider cannot work, since the banner is behind
  the dialog.
- A notice at the end of the graph when an older page of history fails to load.
- Snyk's menu shows **Last scan**.

### Changed

- One busy vocabulary: `fetching` (network), `reading` (local Git), `scanning`
  (Snyk). Standalone busy text ends in `...`; truncation uses `…`.
- Providers share their detail rows: OpenShift says **Load commit** / **Reload
  commit** like the CI tabs; an unavailable provider's action row (Reload or
  Scan) is muted and skipped by the cursor, also after its banner is closed.
- After an expired token (401), automatic requests stop for every provider until
  **Reload commit**, `:reload`, or `f` retries; auth banners end in *Reload to
  retry*.
- CI and OpenShift log dialogs share loading, empty, and error states (with the
  real reason), scrolling keys, and footer words
  (`search · view · wrap · refresh`). The line number column is as wide as the
  largest number on screen, so it starts at the text inset instead of leaving
  room for the last line of a long log.
- Provider graph columns widen to fit their counts without squeezing out the
  subject, dim with search, path, and ancestry, and bold the selected row. In
  tight rows ref badges shorten and collapse into `+N` (the checked-out branch
  keeps its badge), and counts go compact before the ones that do not fit give
  way to `…`.
- Every provider's **Token** row asks for a variable name, rejects invalid
  names, and falls back to its default. Duplicate namespaces and job URLs are
  rejected while typing. Jenkins job rows read **Job #1**.
- Help merges the CI and OpenShift log sections, lists the missing keys, and
  uses the menu's names; `shift ↑/↓` jumps 10 rows everywhere and the theme list
  takes `j/k`. `f` and `:fetch` read "Fetch Git and the open provider", which is
  what they do.
- Theme Details mark a changed color with `old → new` and normal text instead of
  an asterisk, and only colors that differ from the base (one changed graph
  color no longer marks them all). In a very small terminal they are cut off
  instead of drawing over the footer.
- Dialogs leave one empty row around the footer hints, like the title (was two).
- Long selected names scroll in Files, CI, and OpenShift rows; a commit body
  taller than the panel scrolls with `↑/↓` before the cursor moves past it.
- The cache card uses the 1+4 inset, keeps the repository switcher's height (16
  rows, the rest scrolls), and tells same-named repositories apart. Every reset
  and eviction asks first in a message box above it (errors show there too), a
  reset keeps the list where it was scrolled, and `a` resets all timers (was
  `shift+r`).

### Fixed

- GitHub Actions, Jenkins, and OpenShift showed cached commits only within the
  fetch size, so with a larger cache limit older cached commits stayed empty
  (OpenShift showed builds the cluster had removed nowhere). They now show every
  cached commit from disk, without extra requests. Showing a cached commit or
  Snyk scan no longer counts as a use, so eviction still removes the least
  recently used first.
- Typing `q` in a menu field quit Codepulse; `f` on Fetch remote did nothing.
- Closing compact details with the mouse left keyboard focus on the hidden
  panel.
- Jenkins Reload and Fetch missed new builds on finished commits, per-commit
  reloads hid their errors, and aborted builds showed as unknown.
- OpenShift: a failed live list emptied the workloads, live updates re-expanded
  namespaces and moved the cursor, a recovered list kept its old warning, and
  empty namespaces left invisible cursor stops.
- Reload and auto refresh left expanded jobs and steps of running runs stale,
  and a job or step still running when its run finished stayed running from the
  cache.
- Wrapped CI logs could not scroll to the bottom; CI log failures showed as
  empty logs.
- View-entry provider refreshes were cancelled by their own results, which hid a
  failed GitHub refresh. A request made while a fetch ran lost what it asked for
  (its commits, status, retry) and counted as done before it had run, and
  leaving a view during its first fetch left it loading.
- The uncommitted node in provider views showed file counts but no files; Info
  lost the commit body in provider views.
- A failed history page retried in a loop, and a page still loading during a
  branch switch merged the old branch's commits into the new graph.
- Future dates showed as "just now"; the Branches menu said "all branches" when
  it was not; the commit count included the working-tree node.
- A custom theme `accent` had no effect in the Git view.

## [0.15.0] - 2026-11-07

### Added

- Mark Snyk dependencies that an override forces with a muted `override` keyword
  in Dependencies: pnpm's from `pnpm-lock.yaml`, npm `overrides`, Yarn
  `resolutions`, and both for Bun, from `package.json`. The dependency filter
  also matches the keyword, so `override` lists them with their paths.
- Flag overrides that could go with a muted `removable` keyword: every parent's
  own range (from `pnpm view` or `npm view`, cached per repository) would
  already resolve to a version the override allows.
- Mark Maven dependencies that `<dependencyManagement>` pins with a muted
  `managed` keyword, following in-repo parent POMs, imported in-repo BOMs and
  `${property}` versions. Only packages pulled in through another dependency are
  marked.
- The dependency filter word `pinned` lists `override` and `managed` packages
  together.
- The footer shows **Snyk scanning** (instead of `loading`) while Snyk scans
  run, in every view; scans keep running in other views, and one that fails
  there shows its error in the banner.

### Changed

- Status banners show a bold headline, their source, and muted detail lines
  (`Partial scan · Snyk`, then `Kept last complete snapshot.`).
- Cache screen confirmations, errors and results use the same layout inside
  their card: a bold headline in the message colour with muted detail below.
- Results that work but are incomplete show as a notice pinned under the detail
  tabs instead of the banner over the graph, which now only reports problems
  that stop a provider. Snyk projects without a dependency graph list each path
  with its reason under **Dependencies**; partial scans name their failed
  projects under **Vulnerabilities**. Close a notice with its `✕` or `:clear`.
- Failed Snyk projects show the reason Snyk printed (for example an out-of-sync
  lockfile or an unresolvable parent POM) instead of a generic "no dependency
  graph". A missing `node_modules` folder explains that the project needs a
  lockfile, since scans run on a clean checkout.
- Snyk snapshots from v0.14.0 stay valid; rescan a commit to get the new markers
  and Snyk's failure reasons.
- When Snyk could not resolve any project, the banner names each manifest with
  Snyk's reason instead of a generic "Snyk scan failed."
- The footer names Git's work instead of `loading`: **Git fetching** (`f`, from
  the remote) and **Git reading log** (local: start, reload, repository switch,
  branch views, more history while scrolling). Reading a commit's details only
  shows the spinner.

### Fixed

- Override transitive Seroval to 1.6.11 for CVE-2026-116582 and CVE-2026-116583,
  found by scanning Codepulse with its own Snyk provider.
- Snyk legends wrap whole entries in narrow panels instead of clipping the first
  marker.

## [0.14.0] - 2026-10-25

### Added

- Capture normalized Snyk dependency graphs for Bun, npm, pnpm, Yarn (1–4), and
  Maven projects alongside findings, with per-project failures and safe
  Bun-to-Yarn conversion in temporary worktrees. Every tracked `pom.xml` is its
  own project; Maven `test` dependencies are dev,
  `compile`/`provided`/`runtime`/`system` are prod. Maven projects need Java
  plus `mvn` on PATH or a committed Maven Wrapper (`mvnw`).
- Add the Snyk **Dependencies** browser for scanned supported projects, with
  bold project headers showing package counts, expandable dependency groups,
  short Maven names (full name on the selected row), copyable leaves, muted dev
  labels, muted `repeated`/`circular` markers, a **Scope**
  `[all]`/`[prod]`/`[dev]` switch, and persistent failed/skipped-project
  reasons.
- Add live filters to both Snyk detail trees (`name@version` matches that
  package exactly, anything else is a substring), including collapsed/repeated
  dependency paths; large dependency results open one level with per-row match
  counts, and opening past 1,000 rows closes other branches. Add **Group by**
  `[tree]`/`[package]` and **Copy dependencies as JSON** (with each package's
  own worst severity and CVE IDs) to Dependencies. Both Snyk tabs keep their
  view while switching tabs for the same scan.
- Mark vulnerable packages in Dependencies with a `▲` in their worst severity
  colour (pinned legend); **v** opens Vulnerabilities filtered to that package.
- Highlight filter hits in both Snyk tabs in the Snyk colour; mute filter
  counts.
- Show a CVSS score, mature-exploit marker, and fix dot (upgrade, override, no
  fix) on every vulnerability, with a pinned legend; expand to title, package,
  `via` dependency, manifest, exploit maturity, and fix line, each copyable.
- Add **Group by** `[severity]` / `[dependency]` to Vulnerabilities: the
  dependency view groups findings under the direct dependency and package to
  change.
- Add **Copy scan as JSON** for handing parsed findings to agent tools; it
  respects the active filter.
- Status banners have a clickable `✕` to dismiss them.

### Changed

- Rename the Snyk detail tab to **Vulnerabilities**, size detail tabs by label
  length, and show Stashes only in Git view.
- Take direct-dependency scopes from `package.json` for npm, Yarn, pnpm, and Bun
  graphs (Snyk marks shared runtime packages as dev), and let rows inherit their
  direct dependency's scope. Rescan to correct older snapshots.
- Include development dependencies in Snyk scans and discard older snapshots
  without dependency coverage metadata. Retain findings when graph capture
  fails; missing or incomplete dependency graphs show as a yellow warning banner
  (one summary for all affected projects), and scan failures stay red.
- List one vulnerability per CVE, manifest, and package (graph chips count the
  same unit), and pick the lowest fixed version above the installed one.
- Hide Snyk license-policy issues. Previously scanned commits need a rescan
  after updating.
- Count projects Snyk could not resolve as failed, even when its JSON findings
  omit them (Snyk only reports them on stderr): such scans are now partial and
  name the failed manifests.
- **Rescan commit** stores a partial result over a complete snapshot, so its
  failed projects stay visible instead of a "Kept last complete snapshot" error.
- **Show all branches** lists local and remote branches, tags, and HEAD instead
  of every ref, so commits behind tool-private refs (T3 checkpoints,
  `git maintenance` prefetches) no longer appear in the graph.

### Fixed

- Ignore Snyk upgrade paths that keep every installed version (seen with pnpm),
  which showed as "Upgrade X 1.0 → 1.0"; these findings now show their override
  or no fix. Existing snapshots are corrected without a rescan.
- Apply each repository's saved theme when switching repositories; the previous
  repository's theme stayed and was saved into the new one on the next settings
  change. An unknown theme falls back to the default, as at startup.

## [0.13.0] - 2026-10-14

### Added

- **Custom themes** — load `themes.json` beside global configuration, inherit
  from a predefined theme or define a standalone palette, and inspect effective
  colors and explicit overrides. Invalid entries are skipped independently.
- **Theme inspector** — preview themes, save without closing, and browse
  scrollable HEX colors with pinned theme metadata and override markers.
- **Global cache management** — use `:cache` to inspect grouped repository cache
  sizes, copy the database path, reset inactivity timers, and evict repository
  data. Provider activity pauses while the screen is open.

### Changed

- Store provider snapshots and logs in one shared SQLite database with bounded
  retention and inactivity cleanup. Configuration and themes remain JSON.
- Write configuration atomically and preserve unreadable existing files rather
  than replacing them. Share terminal provider snapshot persistence.

### Fixed

- Preserve non-ASCII and exact untracked paths, list root-commit files and
  staged renames, and compare merge-commit file diffs against the first parent.
- Load HEAD beyond the first history page and cancel Git work on loader cleanup.
- Bound file-content, diff, and blame reads at 8 MiB.
- Strip terminal escape sequences from CI and pod logs.
- Keep credentialed Jenkins build and cached-run requests on the configured
  origin, and surface GitHub job/check-suite page-limit truncation.
- Clean up Snyk scan worktrees orphaned by killed processes.

## [0.12.1] - 2026-10-13

### Fixed

- Replace fragile Windows installer startup architecture detection with a native
  processor query compatible with Windows PowerShell 5.1 and PowerShell 7.
- Register the installation folder in user PATH and the current PowerShell
  session, preserving existing entries and the registry value type. Repeated
  installation does not add duplicate entries. System PATH remains unchanged.
- Expand Windows installer regressions to cover both available PowerShell
  runtimes, architecture detection failures, and canonical command-discovery
  paths.

## [0.12.0] - 2026-10-12

### Added

- **Native Windows distribution** — standalone x64/ARM64 executables, ZIP
  archives, and a checksum-verifying PowerShell installer. Windows binaries
  are unsigned; SmartScreen reputation warnings remain possible.
- **Platform validation** — Linux/macOS/Windows CI and six native release
  targets, with shared executable PTY smoke and offline installer regressions.
  Manual build runs provide test archives without publishing a release.

### Changed

- Upgrade Bun to 1.4.3, OpenTUI Core/Solid to 0.6.1, Biome to 2.5.15, and
  Bun types to 1.4.3. Migrate graph layout and asynchronous renderer teardown.
- Store Windows configuration in roaming AppData and provider caches in local
  AppData; preserve existing macOS/Linux storage locations.
- Make the full configuration path copyable through Menu mouse/keyboard actions.
- Include build/validation scripts in formatting, lint, and type checks.

### Fixed

- Apply minimum-terminal-size handling to startup repository/error screens and
  restore their normal content after resizing.
- Await terminal restoration before repository re-exec and preserve child exit
  status; handle absolute linked-worktree Git paths on Windows.
- Resolve standard Windows Snyk npm shims without shell interpolation, normalize
  PATH casing, and terminate scan process trees before worktree cleanup.
- Open browser URLs on Windows without interpreting URL text as shell commands.
- Stage Unix installer updates before replacing existing binaries so failed
  extraction, copying, or signing preserves the previous installation.
- Override transitive Seroval to 1.6.9 to address known critical/high advisories
  while retaining OpenTUI's required Solid version.

## [0.11.0] - 2026-10-10

### Added

- **Mouse navigation** — select whole graph commit blocks, scroll history
  without changing selection, and load the next page near the viewport bottom.
- **Clickable detail views** — tabs, copyable metadata, parent/child jumps,
  files, directories, stashes, and GitHub Actions, Jenkins, OpenShift, and Snyk
  detail actions work in both the sidebar and compact dialog.
- **Dialog and footer controls** — mouse support for menus, repository
  switching, theme preview/confirmation, help tabs, diff/blame, job logs,
  resource views, welcome/error actions, and confirm/cancel/back controls.
- **Olive Garden theme** — a metallic olive accent and muted, alternating graph
  and provider colors, selectable as `olive-garden`.

### Changed

- Arrange the command bar into two rows on wide graph panels and three rows on
  narrow panels. Show all enabled providers with quiet selected/hover styling.
- Click project badges to switch repositories; click hidden-project counts to
  browse the three-project window without switching. Keyboard Shift+Left/Right
  continues to switch repositories directly.
- Search and path editing now use a temporary inline input. Enter applies the
  draft; Escape cancels without clearing the applied filter. Mode badges show
  focus and abbreviated applied terms; typing no longer filters live.
- Change keyboard focus only on clicks or keyboard navigation, not hover or
  wheel scrolling. Dialogs block background mouse input. Action hints use
  text-only hover and do not select characters when clicked.
- Keep Git's theme color independent of the active provider accent. Existing
  themes retain their original Git colors.
- Move the Help version label to the footer and label parent/child activation
  as `jump` rather than `navigate`.
- Remove unused command-bar/debug helpers and redundant tests; add native
  renderer regressions for mouse, focus, resize, and input behavior.

### Fixed

- Consume expected repository-switch aborts without error logging and share one
  graph resize listener instead of subscribing once per row.
- Preserve the Info tab during mouse parent/child navigation; reanchor active
  ancestry only when clicking a commit outside the current chain.
- Prevent generic detail navigation from overwriting Jenkins, OpenShift, and
  Snyk navigation refs and contextual action hints.
- Preserve provider input drafts and restore the intended selection when saving
  entries rebuilds menu rows.
- Keep keyboard log scrolling aligned with wheel scrolling and make wrapping
  update existing log rows immediately.
- Return from job logs to the Details dialog in compact mode.

## [0.10.0] - 2026-09-01

### Added

- **GitHub Actions and Jenkins disk caches** — persist completed runs, jobs,
  stages, and logs per repository and commit, with configurable limits of 10,
  20, or 50 SHA snapshots.
- **Provider fetch size** — configure the graph commit window queried by GitHub
  Actions and Jenkins independently from cache retention.
- **OpenShift list pagination** — follow Kubernetes continuation tokens across
  inventory pages while preserving selectors and the final resource version
  used to start watches.

### Changed

- Load GitHub Actions jobs and Jenkins stages on run expansion instead of graph
  scrolling. GitHub GraphQL responses pre-populate jobs when supported and fall
  back to REST for older GitHub Enterprise schemas.
- Hydrate and persist provider caches in parallel. Scrolling outside the fetch
  window reads disk cache without starting remote requests.
- Reduce Jenkins traffic by reusing discovered job URLs, polling known running
  builds directly, and skipping jobs whose `lastBuild` number is unchanged.
- Stop repeated requests after GitHub Actions or Jenkins credentials expire and
  apply bounded backoff after provider errors.
- Isolate provider state by repository. Switching repositories aborts active
  provider work and clears badges, status, details, and refresh timestamps
  before loading the next repository.

### Fixed

- Failed GitHub Actions job and Jenkins stage requests no longer remain stuck
  loading. Details show a muted `Unavailable` row; technical errors remain in
  the Debug dialog, cancellation stays silent, and Reload retries failed runs.
- Provider views no longer treat Snyk, Jenkins, or OpenShift as working-tree
  file tabs on the synthetic uncommitted-changes node. The view now explains
  that provider data is unavailable until changes are committed.
- OpenShift keeps successfully fetched pages when a later page fails and reports
  partial inventory for repeated continuation tokens or safety limits of 100
  pages and 50,000 items per list.
- Jenkins reports when multibranch discovery exceeds 25 enabled, valid, unique
  branch jobs. Partial badges and runs remain visible, while truncated discovery
  is not recorded as an authoritative cache refresh.
- Improve GitHub terminal-run detection and Jenkins `lastBuild` typing.

## [0.9.0] - 2026-08-31

### Added

- **OpenShift build cache** — keep terminal Builds and their logs per commit
  (`10` / `20` / `50` SHAs) under `~/.cache/codepulse/openshift/`.
- **OpenShift fetch size** — match the nearest graph commits (`10` / `20` /
  `50`, same scale as Jenkins).
- **OpenShift Auto refresh** — poll Builds and ImageStreamTags while the
  OpenShift view is focused (`off` / `2m` / `5m` / `10m`, default `2m`).
- **OpenShift live watch** — list then watch Deployments, DeploymentConfigs, and
  Pods in configured namespaces. `live` only while a watch is connected. 403
  watch shows
  `OpenShift watch denied. Resource data might be stale. Reload to refresh.`
- **OpenShift logs** — follow running Build and Pod logs (`?follow=true`, last
  1000 lines). Title shows `log ended` when the stream closes. Terminal Build
  logs persist; `c` cycles log / JSON.
- Expired OpenShift tokens (401) stop further lists. Banner: `OpenShift token
  expired. Live data unavailable.` Last Live/Cache data stays visible; Reload
  is disabled. Cached Build JSON and logs still open.
- **OpenShift labels** — read `dev/commit-sha` from labels first, then
  annotations. Query Builds and Deployments with `labelSelector`; list Pods
  via the Deployment selector. Fall back to a full list and digest matching
  when nothing is labeled.
- **OpenShift Live / Cache columns** — graph splits resources: Cache =
  terminal Builds; Live = workloads, ImageStreamTags, and running Builds.
  Details append `(cached)` to terminal Build names. Running chips use the
  info color.
- OpenShift reads ImageStreamTag commit SHAs from `tag.annotations`
  (`oc annotate istag`). Terminal Build JSON is cached with the snapshot;
  other kinds still load JSON on demand.

### Changed

- Git Auto refresh / Auto fetch no longer refresh OpenShift.
- Snyk branch-tip auto-scan runs only while the Snyk view is focused.
- `c` cycles view mode in Diff, CI log, and OpenShift resource dialogs.

### Fixed

- Clear OpenShift Deploy/Pod chips when a SHA leaves live inventory.
- Drop overwritten ImageStreamTags from older commits; terminal Builds stay.
- Expired OpenShift tokens hid cached Builds and details.
- Live inventory no longer overwrites cached Builds when OpenShift prunes
  history; merge by Build id, evict only at the SHA cache limit.

## [0.8.0] - 2026-08-24

### Added

- **Snyk provider** — run Snyk Open Source scans for exact commits in detached
  Git worktrees and display cached vulnerability snapshots in the graph.
- **Snyk graph and details** — show severity counts, scan time, CVEs, dependency
  type, installed versions, and available remediation for each finding.
- **Automatic branch-tip scans** — scan configured local branch tips when no
  cached result exists for their exact commit.
- **Snyk scan cache** — retain normalized commit results with configurable
  limits of 10, 20, or 50 entries per repository.

### Fixed

- Preserve successful project findings from partial multi-project scans and
  visibly report failed project counts without presenting partial zero results
  as clean scans.
- Keep the graph and detail cursor in view during fast keyboard repeat.
- Show short Git, GitHub, Jenkins, and OpenShift banners; keep request dumps in
  the debug log.
- Count unique Snyk IDs in the graph and details; keep duplicate dependency
  paths in finding metadata.
- Map git fetch connection timeouts to a short banner.

## [0.7.0] - 2026-08-21

### Changed

- Distribute Codepulse as standalone macOS and Linux executables through GitHub
  Releases. Bun, Node.js, and npm are no longer required at runtime.
- Replace npm publishing with native arm64/x64 release builds for macOS and
  glibc Linux.
- Add a checksum-verifying installer that installs the `codepulse` command to a
  configurable directory on `PATH`.

### Fixed

- Embed OpenTUI native libraries, parser worker, tree-sitter WASM, and query
  assets in each executable and smoke-test them on their target platform.
- Re-execute the standalone binary correctly when switching repositories.

## [0.6.4] - 2026-08-21

### Fixed

- Run `@opentui/solid/preload` from `dist/cli.js` before loading the bundle.
  Bun.build had moved that import to the end of `dist/index.js`, so a global
  install (no repo `bunfig.toml`) called `render()` without the plugin.

## [0.6.3] - 2026-08-21

### Fixed

- Remove a duplicate `#!/usr/bin/env bun` in the published `dist/index.js` (Bun
  already preserves the source shebang; the extra banner was a syntax error).

## [0.6.2] - 2026-08-21

### Fixed

- Publish a Bun-built `dist/` instead of raw TSX. OpenTUI 0.5.6 skips Solid
  JSX transform for files under `node_modules`, so a global install still
  resolved `react/jsx-dev-runtime` even with `tsconfig.json` in the tarball.

## [0.6.1] - 2026-08-21

### Fixed

- Include `tsconfig.json` and `bunfig.toml` in the npm package so a global
  `bun` install uses Solid/OpenTUI JSX instead of looking for React.

## [0.6.0] - 2026-08-21

### Added

- **OpenShift provider** — match annotated Builds and ImageStreamTags, immutable
  image digests, Pods, and owner-resolved workloads to commits; inspect cached
  resource API objects as formatted JSON.
- **OpenShift graph columns** — show resource totals and conservative aggregate
  status for each matching commit.
- **Jenkins multibranch discovery** — configured job URLs are auto-detected;
  multibranch pipelines load up to 25 enabled branch jobs.

### Changed

- Provider detail tabs and status handling now support source, CI, and runtime
  providers consistently.
- Remote providers are disabled by default for new repository configurations.
- Updated OpenTUI, SolidJS, Biome, Bun types, and TypeScript dependencies.

### Fixed

- Partial OpenShift API failures preserve successful data and report failed
  requests through provider status and debug events.
- OpenShift workload matching uses immutable image digests to avoid stale tag
  associations and UID owner chains to resolve Deployments and
  DeploymentConfigs.
- OpenShift health mapping distinguishes progressing, failed, completed, and
  unknown resource states; terminating Pods are excluded.
- OpenShift configuration changes cancel stale requests and reload current
  cluster data.
- Jenkins commit matching supports SCM revision actions and refreshes cached
  commit data correctly.
- Aborted provider requests no longer appear as request failures.
- Jenkins job URLs must be HTTPS without embedded credentials.
- GitHub Actions fetches extra check-suite and job pages instead of truncating.
- Background CI fetches queue new graph commits instead of dropping them when a
  request is already in flight.
- Cancelled Jenkins job/build batches stop starting further HTTP calls.

## [0.5.0] - 2026-05-08

### Added

- **Grouped project switching** — repos can define `group` and `appName`
  metadata and switch related projects with `shift + ←/→`.
- **Warm repo session cache** — in-process project switches preserve graph data,
  cursor, scroll position, branch state, provider view, and graph badges when
  returning to a repo.
- **Grouped project selector** — `:switch` shows repos by group, includes the
  current repo in context, supports scrolling, and disambiguates duplicate repo
  names with right-aligned path details.
- **Debug dialog** — `:debug` shows recent git commands, provider HTTP requests,
  statuses, durations, and redacted errors.
- **Repo label editing** — Repository menu exposes editable `Group` and
  `App name` fields with config-load hardening for oversized values.

### Changed

- Command row now shows provider, mode, compact project badges, and
  right-aligned branch badges instead of noisy repo path/version text.
- Help dialog title now includes the app version.
- `shift + ←/→` no longer cycles modes; mode entry is explicit via `:`, `/`,
  `a`, and `p`.
- Project switching no longer wraps at group ends, matching visible carousel
  affordances.
- Providers menu shows `Last refresh` as a muted info row rather than
  overloading section headers.
- OpenCode Original theme colors were refreshed for stronger badge/readability
  contrast.

### Fixed

- Jenkins job URL copy no longer includes a leading bullet marker.
- Jenkins builds attach to the built head SHA instead of every commit in the
  `changeSet`, avoiding misleading badges on included-but-not-built commits.
- Project switcher navigation no longer jumps between visual groups because rows
  now use one linear row model.
- Group strip/project badge refreshes immediately after label edits.

### Refactored

- Replaced re-exec based project switches with in-process active-repo state.
- Converted data/detail/path loaders to active repo accessors with stale-result
  guards.
- Removed unused group strip component after integrating project badges into the
  command row.

## [0.4.0] - 2026-05-06

### Added

- **Jenkins provider** — configure Jenkins jobs from the Providers menu and
  switch to Jenkins from the graph view with `tab`.
- **Jenkins graph badges** — recent Jenkins builds are matched to visible
  commits by exact Git SHA from `changeSets`, with guarded fallback handling for
  multi-SCM builds.
- **Jenkins detail tab** — selected commits show matching Jenkins workflow runs
  in the shared provider detail tree.
- **Lazy Jenkins stage loading** — expanding a Jenkins run loads real pipeline
  stages from `wfapi/describe` only when needed.
- **Jenkins build logs** — pressing Enter on the build row opens the shared job
  log dialog using Jenkins `consoleText` output.
- **Provider run opener** — `o` in the log dialog opens the GitHub Actions run
  or Jenkins build URL in the system browser.
- **Raw log view** — the log dialog now cycles `all → issues → errors → raw`,
  allowing unclassified output when tests intentionally print error text.
- **Per-provider freshness display** — Providers menu headers show the last
  successful refresh time for GitHub and Jenkins separately.
- **Jenkins configuration** — Providers menu supports username, token env var,
  fetch size per job (`10` / `20` / `50`), and editable job URLs.
- **Jenkins tests** — API tests cover URL normalization, label derivation, SHA
  extraction, graph badge aggregation, auth headers, and SSO redirect detection.

### Changed

- GitHub Actions and Jenkins detail tabs now share a single provider run tree
  component for consistent navigation, status icons, durations, and
  placeholders.
- GitHub Actions and Jenkins logs now share one log dialog with provider-neutral
  run/job navigation and parsing.
- Log readability improved: normal log lines use foreground text, Jenkins
  timestamps are stripped, and Jenkins pipeline stage markers are highlighted.
- Provider labels are harmonized as `Git`, `GitHub`, and `Jenkins` in visible UI
  while internal provider IDs remain lowercase.
- Jenkins run rows hide duplicate run duration; the build row shows exact
  `wfapi` duration and stage rows show stage durations.
- Provider refreshes now refresh the active provider as well as repository data.
- Completed Jenkins jobs and logs are cached for the session; running Jenkins
  runs remain refreshable.
- GitHub and Jenkins HTTP fetches now share timeout/retry helpers.
- OpenTUI dependencies updated from `0.2.2` to `0.2.3`.

### Fixed

- Jenkins authentication failures now detect SSO redirects and HTML login pages
  instead of silently showing empty results.
- Jenkins tab availability now stays visible in Jenkins provider mode, including
  loading and empty states.
- Detail cursor clamping no longer blocks Jenkins tab navigation.
- Jenkins shallow graph preload includes `changeSets` / `changeSet` data for
  more reliable SHA matching.
- Ambiguous multi-SCM Jenkins builds no longer attach the same run to multiple
  commits.
- Jenkins `wfapi` timing now drives build/stage durations, avoiding mismatched
  build vs stage time after expansion.
- Failed or empty log loads are cached in the dialog to avoid repeated fetch
  loops.
- Type-check issues in provider menu config and Jenkins fetch mocks were fixed.

### Refactored

- Extracted shared provider run tree UI used by GitHub Actions and Jenkins.
- Extracted shared provider status and HTTP retry/timeout utilities.
- Removed unused provider foundation interfaces and unused GitHub log fetch prop
  plumbing.
- Kept Jenkins auth tokens as environment variable references only; raw tokens
  are never stored in config.

## [0.3.0] - 2026-05-03

### Added

- **GitHub Actions provider** — browse workflow runs, jobs, and logs from
  selected commits
- **Providers configuration** — menu + help dialog now document setup, token
  environment var, and enterprise trust flow
- **Provider mode switching** —  `tab` cycles git and provider views with
  contextual setup guidance when unavailable
- **GitHub graph columns** — graph view can show CI status and last run
  details for commits
- **GitHub detail tree** — run/job layout, inline jobs, log dialog, loading
  states, and keyboard navigation for CI detail views
- **Provider status lane** — non-fatal integration errors now show above
  command bar
- **`:clear` command** — dismisses current status message

### Changed

- Remote CI fetch stays manual by default; local repo refresh remains separate
- GitHub host trust is per-repo and remembers only current enterprise host
- Startup repo switching now reuses canonical git root paths
- Dialog layout and error surfaces unified across repo selector, dialogs, and
  startup
- CLI help and branch-push CI now include explicit TypeScript checks

### Removed

- Startup CLI flags beyond positional repo path, `--help`, and `--version`
- `gh auth` token fallback for GitHub authentication; provider now uses
  configured environment variable
- Automatic remote fetch on startup; remote fetching is manual by default
- Explicit "Save to config" action; settings now persist automatically

### Fixed

- Cross-branch and selected-commit CI loading now resolves data for
  detached, or older SHA values more reliably
- GitHub request handling now covers timeouts, transient retries, and clearer
  rate-limit messaging
- GitHub job log retries no longer loop forever on empty/failing responses
- Missing jobs and failed job fetches now surface distinct errors instead of
  empty-state confusion
- Background CI errors no longer block normal navigation
- Provider view, setup, and refresh flows avoid stale loading races and preserve
  graph scroll better
- Diff/blame and dialog workflows surface load failures more consistently
- `:help` now lists `:clear` for status dismissal

### Refactored

- Provider status moved to typed helpers with shared API result shapes and SHA
  selection helpers
- Repo selector and dialog UIs now reuse shared message-box and indexed scroll
  helpers

## [0.2.0] - 2026-04-15

### Added

- **Command bar** — `:` opens command mode; supports `:quit`, `:menu`, `:help`,
  `:theme`, `:fetch`, `:reload`, `:search`, `:path`, `:ancestry`, `:repo`
- **Ancestry highlighting** — `a` or `:ancestry` highlights the first-parent
  chain through the selected commit with dimming of non-ancestor rows
- **Path filter** — `:path <path>` highlights commits that touched files
  matching the given path, dimming the rest
- **Unified highlighting** — search, ancestry, and path are mutually exclusive
  modes; `↑/↓` skip dimmed rows when any is active
- **Diff line wrapping** — `w` toggles line wrap in the diff dialog
- **Mode cycling** — `shift + ←/→` cycles through idle → command →
  search → path → ancestry
- **Setup screen** — first-launch welcome screen with logo banner shown when a
  repo has no config entry yet
- **Project selector** — switch between repos from the menu or at startup;
  shown when launched from a non-git directory
- **`:repo` command** — opens the menu dialog pre-focused on the Repository tab
- **Proximity preload** — lazy-loads next page when highlight navigation
  approaches the boundary

### Changed

- Help dialog rewritten as 3-tab layout (General / Diff / Commands)
- Keybinds extracted to shared `keybinds.ts` module, reused in help dialog and
  CLI `--help`
- Badge component unified — replaces old `detail-badge.tsx` with a single
  `Badge` component
- `ctrl + t` theme shortcut removed; use `:theme` command instead
- Footer hints are now context-aware

### Fixed

- Shell injection in `project-selector.tsx` — replaced `execSync` shell
  substring with `spawnSync` array args
- Renderer freeze when toggling command bar input mount/unmount
- Dialog rendering bugs — command bar execute order and TDZ in diff dialog
- Ancestry highlighting edge cases — junction replacement, fan-out vertical,
  intermediate row brightening
- Stale `ctrl + t` hotkey label in menu dialog (displayed but non-functional)

### Refactored

- Extracted pure utilities with new tests: `keyboard-nav-utils.ts`,
  `command-bar-utils.ts`, `data-loader-utils.ts`
- Extracted `useDetailCursor` hook from `detail.tsx`
- Extracted `useAncestry`, `usePathFilter` hooks and `DetailDialog` from
  `app.tsx`
- Extracted per-mode keyboard handlers from `useKeyboardNavigation`:
  `handle-command-bar-keys.ts`, `handle-detail-keys.ts`, `handle-graph-keys.ts`,
  `handle-cascade-close.ts`
- Extracted `DiffLineRow` component and `diff-utils` pure helpers with new tests
- Extracted `CommandBar`, `FileListView`, `LogoBanner` components
- Extracted ancestry highlight logic into testable pure functions
  (`graph-highlight.ts`)

## [0.1.0] - 2026-04-07

### Added

- **Config file support** — `~/.config/codepulse/config.json` with save/reset
  from the menu dialog and CLI override precedence
- **Regex search** — `/pattern/` syntax in the search input; invalid regex
  falls back to substring match
- **Lazy commit loading** — cursor-triggered pagination replaces the hard
  commit cap; page size configurable via menu
- **Adaptive compact mode** — detail panel switches to a dialog overlay on
  narrow terminals; too-small terminal guard prevents rendering artifacts
- **In-TUI error screen** — friendly startup error display with dual-tone
  logo, wrapped messages, and resolution hints
- **Upstream ahead/behind** — `↑N ↓M` shown inline in the branch section
  and menu dialog
- **Banner scroll** — long graph commit descriptions scroll horizontally when
  highlighted
- **Live debounced search** — results update as you type with cursor position
  preserved on filter clear

### Changed

- Menu label renamed from "Max commits" to "Page size"
- Dialogs harmonized to width 72 and H-8 height cap
- Version display moved to footer left section
- Process title set to `codepulse` on startup for consistent terminal tab names

### Fixed

- Detail dialog focus, padding, footer label, and left-arrow behavior
- Diff-blame dialog opens correctly from detail dialog in compact mode
- Continuous bottom border on tab bar
- Banner width accuracy across resize
- Compact footer label for "show details"
- Race condition in data loading with concurrent page fetches
- Stale ref labels after branch switches
- `dimChars` mutation on shared commit objects
- `rowRefs` array truncation on graph rebuild
- Silent wrong-file fallback in diff target resolution
- Unhandled promise rejection in stash state hook

### Refactored

- Split `graph.ts` into `graph-build.ts`, `graph-render.ts`, `graph-viewport.ts`
- Split `repo.ts` into `repo-git.ts`, `repo-diff.ts`, `repo-status.ts`
- Decomposed `buildGraph` main loop into `assignNodeColumn`,
  `buildBaseConnectors`, `buildFanOutRows`, `resolveParentLanes`,
  `buildRelationEntries`
- Extracted hooks: `useDataLoader`, `useDetailLoader`, `useClipboard`,
  `useFileTree`, `useStashState`, `useMenuItems`, `useBannerScroll`, `useT`
- Extracted components: `KeyHint`, `FileTreeEntry`, `StashEntry`,
  `TotalLinesChangedRow`, `DetailPanel`, `CopyableRow`
- Extracted utilities: `scrollElementIntoView`, `buildDiffTarget`,
  `isUncommittedHash`, `detail-cursor` helpers
- Extracted CLI parsing into `src/cli/` module
- Removed deprecated `computeViewportOffsets`
- Removed dead code: unused exports, stale signals, redundant destructures
- Eliminated cross-file duplication (~400 lines removed across clipboard,
  file-tree, scroll, theme access, and key-hint patterns)

## [0.0.2] - 2026-04-03

### Fixed

- Global installs now preload the Solid OpenTUI runtime plugin correctly at
  startup

### Changed

- CI workflows now use clearer step names and Node 24 consistently
- Updated README with vision section and roadmap overview

## [0.0.1] - 2026-04-02

### Added

- **Diff + blame dialog** — open a full-screen diff viewer for any file by
  pressing Enter on a file row; cycle through diff / blame / new-only views with
  `b` and `n`
- **Diff stats line** — shows file status badge, `+additions −deletions`,
  and a `truncated` indicator for very large diffs
- **Structured diff title bar** — width-aware path display with truncation,
  view mode label, and file navigation counter
- **Windowed diff rendering** — only visible lines + a small buffer are
  rendered, keeping the dialog fast on large diffs
- **PgUp/PgDn** half-page scroll in the diff dialog
- **Diff truncation** — diffs exceeding 5000 lines are capped; a `truncated`
  flag is shown in the stats line
- **Alternating hunk background tints** for visual separation between hunks
- **File navigation in diff dialog** — `[`/`]` moves between files while
  keeping the dialog open; detail panel cursor stays in sync
- **Copyable detail fields** — hash, author, date, subject etc. can be copied
  with Enter; shows a `✓ copied` badge
- **Tab bar** in the detail panel — Files / Stashes / Details tabs for
  committed commits; Staged / Unstaged / Untracked for the uncommitted node
- **File tree** — modified files shown as a collapsible tree with directory
  grouping and path compaction
- **Stash entries** in the git graph with expandable file trees
- **Uncommitted changes node** at the top of the graph showing staged and
  unstaged changes
- **Branch perspective** — pressing Enter on a branch ref filters the graph to
  that branch's history
- **Fetch UI** — `f` triggers `git fetch`; last-fetch timestamp shown in the
  Menu dialog
- **Menu dialog** (`m`) — Repository tab with copyable origin/path, fetch
  action, and preferences
- **Help dialog** (`?`) — comprehensive keybindings reference including all
  diff dialog keys
- **Theme dialog** (`t`) — live preview of 11 color themes: Catppuccin Mocha
  (default), Dracula, Nord, Gruvbox Dark, Solarized Dark, Tokyo Night, One Dark,
  and more
- **Context-aware footer hints** — footer updates based on focused panel and
  active dialog
- **`--branch`** CLI flag to start in a specific branch perspective
- **`--no-all`** CLI flag to show only the current branch (equivalent to
  omitting `--all` from `git log`)
- **`--theme`** CLI flag to set the color theme from the command line
- **GitHub Actions CI** — runs Biome check and tests on every push/PR to `main`

### Changed

- Renamed from **gittree** to **codepulse**
- Scoped npm package to `@andreduejon/codepulse`
- Simplified keybindings — removed Vim aliases, `tab`, and `ctrl` combos; `m`
  opens menu, `q` cascades close/back/quit
- Detail panel now defaults to Files tab; auto-switches away from empty tabs
- Diff hunk separators unified to single-row horizontal rules with `·`
  separators
- Gutter columns sized to actual max line number width (not a fixed minimum)
- Author names normalized to NFC before truncation to avoid display artifacts
- `git log` field separator changed from `|` to ASCII RS (`\x1e`) to avoid
  conflicts

### Fixed

- Blame reactivity and human-readable hunk header rendering
- Cursor reset on tab switch and child/parent jump navigation
- Content-aware dialog height — shrinks to fit short diffs, caps at 90% of
  terminal height
- Horizontal rule spanning full width including the blame column
- Hunk header alignment with line numbers and content
- Cross-platform clipboard support
- Git argument sanitization to prevent injection
