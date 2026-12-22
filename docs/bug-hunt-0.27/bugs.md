# codepulse v0.27.0 bug hunt: merged list

Nine reports (GPT, Fable and Gemini, each in areas A, B and C) merged by `docs/bug-hunt.md`, "Merge and split". 100
findings became **91 bugs** after 1 drop and 8 merges. Fable's round 3 report (`fable-a/`) counts as Fable.

- Paths under `$B` are in `/private/var/folders/k_/8qrj1nrj5p7c15d2fpsyvd280000gp/T/opencode/bughunt-0.27/`. A
  `§n` is the finding's number in that reviewer's report, where its demo play is written out.
- Severity: the highest given. "⚠" marks reviewers 3 or more apart.
- "2+" in the release tables: found by two or more reviewers (the same reviewer twice counts once).
- IDs: `G` the Git side, `U` shared UI (Menu, dialogs, footer, layout, themes, keys, command bar, settings), `C` CI
  and the Dashboard, `S` Snyk, Sonar, OpenShift, cache, processes. Numbered by severity within each area.

## Release split

**Decided by the user (overrides the split below):** 0.27.1 = severity 8 to 10 plus the five found by two or more
reviewers (31 bugs, released). 0.27.2 = severity 5 to 7 (37), plus P1–P6 and S7b from the performance round (released).
0.27.3 = severity 1 to 4: C26–C29, G12–G17, S18–S21, U16–U24.

### v0.27.1: 68 bugs (found by 2+ reviewers, or severity 5 or more)

Found by two or more reviewers first:

| ID | Sev | Bug | Where | Reporters | Evidence | Fix |
|----|-----|-----|-------|-----------|----------|-----|
| C6 | 8 | A running, queued or cancelled run with no commit depth puts its whole group in time order, so "fixed by" is lost or wrong (Sonar `main` in the demo) | `src/core/dashboard/events.ts:225-247` | GPT r2 §13 (6), Gemini r3 §2 (8) | `$B/gpt/area-b.test.ts:101`, `$B/gemini/area-b-proofs.test.ts` test 3, demo `click:Dashboard wait:"58 events" shot` | small |
| G2 | 8 ⚠ | A page of older history read after the history changed outside codepulse repeats a commit or leaves one out | `src/core/git/data-service.ts:326-342` | GPT r1 §8 (8), Fable r3 §2 (5) | `$B/gpt/area-a.test.ts:130`, `$B/fable-a/paging-after-change.test.ts`, demo in Fable r3 §2 | GPT medium, Fable small |
| C11 | 7 ⚠ | `r` in a Jenkins log updates only its text: a new failed stage can't be reached with the arrows, and the title's duration stays old (running builds also get a `completedAt`) | `src/tui/providers/jenkins/log-target.ts:48-58`, `src/adapters/jenkins/api.ts:681,689` | GPT r2 §10 (7), Gemini r3 §12 (4) | demo in GPT r2 §10, `$B/gemini/area-b-proofs.test.ts` test 9 | GPT medium, Gemini small |
| U7 | 6 | The theme dialog hides the selected theme off screen after `d` `d` (details and back) and after a shrink | `src/tui/components/dialogs/theme-dialog.tsx:168-170` | Gemini r2 §3 (6), GPT r1 §4 (part of its 9) | demo `--size 80x20 --play ': type:theme enter down*11 d d shot'` | small |
| S11 | 6 | A partial Snyk rescan's notice is decided from the disk alone: missing when the complete scan was evicted and only memory holds it, shown wrongly ("Kept the last complete scan") when the kept scan is itself partial | `src/adapters/snyk/scanner.ts:529-537`, `src/core/snyk/service.ts:410-443` | GPT r3 §13 (6), Gemini r1 §5 (6) | `$B/gpt/round3-area-C.test.ts:68`, `$B/gemini/repro.test.ts` test 4 | small, trivial |

Then the rest, by area and severity:

| ID | Sev | Bug | Where | Reporters | Evidence | Fix |
|----|-----|-----|-------|-----------|----------|-----|
| G1 | 10 | Fast-forward with `branch.<name>.mergeOptions=--squash` stages the incoming changes, leaves HEAD where it was and reports the branch moved (Auto fast-forward too) | `src/adapters/git/repo.ts:513,569` | GPT r1 §2 | `$B/gpt/area-a.test.ts:36` | small |
| G3 | 8 | A refresh that moves HEAD (commit elsewhere, one file still dirty) leaves Uncommitted's details on the old file list | `src/core/git/data-service.ts:199,225`, `src/tui/hooks/use-detail-loader.ts:90,184` | GPT r1 §5 | `$B/gpt/area-a.test.ts:121` | small |
| G4 | 8 | A slower working-tree read finishes after a newer one and puts the old files back | `src/core/git/commit-detail.ts:59,86,112` | GPT r1 §6 | `$B/gpt/area-a.test.ts:138` | small |
| G5 | 8 | With `diff.suppressBlankEmpty=true`, blank context lines are dropped, so line numbers drift and blame names the wrong author | `src/adapters/git/repo-diff.ts:34`, `src/core/git/diff.ts:102` | GPT r1 §7 | `$B/gpt/area-a.test.ts:56` | small |
| G6 | 7 | With Tall blocks, the first click on the upper part of a tall block doesn't turn ancestry on | `src/tui/components/graph-line.tsx:189,252,460` | GPT r1 §9 | demo in GPT r1 §9 (80x24) | small |
| G7 | 7 | A tall branch junction pushes the selected commit's own line off screen; Enter opens a commit you can't see | `src/tui/components/graph-line.tsx:590`, `src/core/scroll-window.ts:81` | GPT r1 §10 | demo `--size 80x20 --play 'b / type:renovate enter G esc j shot enter shot'` | small |
| G8 | 7 | With `diff.context=0`, Whole file shows only the deleted line, and staged blame maps to the wrong old line | `src/tui/components/dialogs/diff-utils.ts:50,67`, `src/core/git/diff.ts:187` | GPT r1 §11 | `$B/gpt/area-a.test.ts:63-86` | small |
| G9 | 5 | An open diff of an uncommitted file isn't read again when the file changes; `b` and `v` then show the new file beside the old diff | `src/tui/components/dialogs/diff-blame-dialog.tsx:121,144,159,335` | Fable r3 §1 | demo (`run.ts`) in Fable r3 §1 | small |
| G10 | 5 | The diff dialog's hunk separator rules keep their old width after a resize | `src/tui/components/dialogs/diff-line-row.tsx:39-55,77` | Gemini r2 §4 | demo `--size 80x24 --play 'enter down*5 enter size:160x45 shot'` | small |
| G11 | 5 | Long hunk headers are cut at the dialog's edge without `…` | `src/tui/components/dialogs/diff-line-row.tsx:68-70` | Gemini r2 §5 | demo `--dirty --size 80x24 --play 'g enter down enter shot b shot'` | tiny |
| U1 | 10 | Ctrl+F (any modifier + f) forgets a repository in Switch repository and deletes its settings entry; Alt/Ctrl+F also removes a saved Jenkins job in the Menu and a draft job in the guided setup | `src/tui/components/project-selector.tsx:137,214`, `src/tui/components/dialogs/menu-keymap.ts:71`, `src/tui/components/guided-setup/guided-setup.tsx:283` | GPT r1 §1 | demo `--size 80x20 --play 'type::switch enter up*3 ctrl+f shot'` | small |
| U2 | 10 | Two windows adding different list entries (jobs, namespaces, projects, scan branches) lose one: each writes its whole old list plus its addition, which can also bring back a removed entry | `src/tui/hooks/use-menu-items.ts:271-274`, `src/core/settings/config.ts:296-299`, `src/tui/app/guided-setup-controller.ts:224` | GPT r1 §3, GPT r3 §2 | `$B/gpt/area-a.test.ts:93`, `$B/gpt/round3-area-C.test.ts:135` | medium |
| U3 | 9 | A field's list capped at 100 drops the value the field holds or the one chosen with ↑/↓, so Tab saves another (a late server list replacing a chosen job, a saved Group past the 100th) | `src/tui/components/dropdown-list.ts:39-46,82-91`, `src/tui/components/dropdown-field.tsx:108,245-251` | GPT r1 §12 (6), GPT r3 §6 (9) | `$B/gpt/area-a.test.ts:50`, `$B/gpt/round3-area-C.test.ts:171` | small |
| U4 | 9 | After the Menu shrinks, the selected Jenkins job is out of view while `f remove` shows, and `f` removes it | `src/tui/components/dialogs/menu-dialog.tsx:152,415,445` | GPT r1 §4 | demo `--size 200x45 --play 'type::providers enter down*16 size:80x20 shot f shot'` | small |
| U5 | 7 | An empty `New …` field in Menu → Providers can't be left by Enter or a click: every click on Menu rows and tabs does nothing until Esc | `src/tui/components/dialogs/menu-dialog.tsx:208,259,559` | Gemini r2 §1 | demo in Gemini r2 §1 | small |
| U6 | 7 | The guided setup's list opens upward over the top banner at 80x24 and 80x20, hiding the chosen value's address and `Last built from` | `src/tui/components/guided-setup/setup-row.tsx:226-246`, `guided-setup.tsx:400` | Gemini r1 §2 | demo in Gemini r1 §2 | small |
| U8 | 6 | Backfill writes the default over a value it rejected (`"pageSize":"450"` becomes `200`), so the hand edit and its warning are lost | `src/adapters/settings/config-write.ts:44`, `src/core/settings/config.ts:192,389` | GPT r1 §13 | `$B/gpt/area-a.test.ts:87` | small to medium |
| U9 | 6 | `Already listed` stays red while ↓ has chosen a value that isn't listed | `src/tui/components/dialogs/menu-dialog.tsx:237-247,598-601` | Gemini r2 §2 | demo in Gemini r2 §2 | tiny |
| U10 | 5 | Resizing a wrapped log loses the current search hit (counter says 2/4, the hit is off screen) | `src/tui/components/dialogs/log-viewer.tsx:123,170` | GPT r1 §14 | demo in GPT r1 §14, screens `$B/gpt/hit.txt` | small |
| U11 | 5 | The footer offers `shift ←/→ switch repository` while typing in `:`, `/` and `p`, where it moves the cursor instead | `src/tui/components/footer.tsx:169-174` | Gemini r2 §6 | demo `--play ': type:reload shot'` | tiny |
| U12 | 5 | Switch repository's footer offers `q quit` while the path field is focused, where `q` types | `src/tui/components/project-selector.tsx:388` | Gemini r2 §7 | demo in Gemini r2 §7 | tiny |
| U13 | 5 | `No Git repository there.` stays over the scroll marker after ↑ back to the list | `src/tui/components/project-selector.tsx:191-193,361` | Gemini r2 §8 | demo in Gemini r2 §8 | tiny |
| U14 | 5 | Same-named repositories in Switch repository and the cache screen: Windows paths aren't shortened, and `~` replaces a home prefix of a sibling folder (`/Users/alice-work` → `~-work`) | `src/tui/utils/project-selector-rows.ts:97-117`, `src/tui/components/project-selector.tsx:236` | Gemini r2 §9 | `$B/gemini/area-a-evidence.test.ts` test 1 | small |
| U15 | 5 | Menu → Repository's Group and App name take more than 64 characters, then refuse Enter silently and block clicks | `src/tui/hooks/menu-repository-items.ts:54-65`, `src/tui/components/dialogs/menu-input-row.tsx:112-115` | Gemini r2 §10 | demo in Gemini r2 §10 | tiny |
| C1 | 10 | Jenkins keeps a green badge after a newer build failed: a graph change asks about one commit, the build is dropped, yet its number is recorded as settled | `src/core/jenkins/service.ts:261,363`, `src/adapters/jenkins/api.ts:573-592` | GPT r2 §1 | `$B/gpt/area-b.test.ts:39` | small |
| C2 | 10 | Opening a sibling run in an older window writes its older attempt over a failed rerun in the cache | `src/core/github/merge.ts:87-101`, `src/core/merge-by-id.ts:5`, `src/core/github/service.ts:269-285` | GPT r2 §2 | `$B/gpt/area-b.test.ts:80` | small |
| C3 | 10 | A pull request lists changes already on its target when the local `origin/main` is stale: the branch-name fallback wins over GitHub's base hash and is remembered | `src/tui/providers/github-actions/detail-entry.tsx:83-109`, `src/tui/graph/merge-preview.ts:69-80` | GPT r2 §3 | code (traced in GPT r2 §3) | small |
| C4 | 10 | Two runs ending in the same second: the pass marks the newer failure `fixed by` and hides it from "problems only" | `src/core/github/merge.ts:64-67`, `src/core/dashboard/events.ts:223-253` | GPT r2 §4 | `$B/gpt/area-b.test.ts:113` | small |
| C5 | 9 | Closing a run while its jobs reload keeps the old jobs marked loaded, so Copy run as JSON copies the running job of a finished run | `src/core/ci/run-jobs.ts:102-152`, `src/tui/providers/shared/provider-run-tree.tsx:205-265` | GPT r2 §5 | `$B/gpt/area-b.test.ts:64` | small |
| C7 | 8 | Leaving GitHub or Sonar before its first read finishes: coming back reads nothing until the next auto refresh (or ever, with it off) | `src/core/github/service.ts:313,343`, `src/core/sonar/service.ts:677-688` | Gemini r3 §1 | `$B/gemini/area-b-proofs.test.ts` tests 1, 2 | small |
| C8 | 8 | A Jenkins job removed from settings comes back from the cache when discovery is incomplete (more than 25 branch jobs, a partial failure) | `src/core/jenkins/service.ts:258,296-303` | GPT r2 §6 | `$B/gpt/area-b.test.ts:56` | small |
| C9 | 8 | Two Jenkins stages with the same name show the first one's output for both, in the log and in Copy build as JSON | `src/core/jenkins/stage-log.ts:16-21`, `src/tui/providers/jenkins/log-target.ts:50-54`, `src/core/jenkins/run-json.ts:68-74` | GPT r2 §7 | `$B/gpt/area-b.test.ts:120` | small to medium |
| C10 | 8 | A refused jobs request freezes GitHub polling, then an older successful list sets the status to idle: polling stays stopped with no reason shown | `src/core/github/service.ts:342-359,453-459`, `src/core/polling-service.ts:51-63` | GPT r2 §8 | `$B/gpt/area-b.test.ts:149` | small |
| C12 | 7 | With a Dashboard filter, a refresh moves the selection off the event Enter opened (the lock is skipped because an old key is still set) | `src/tui/dashboard/use-dashboard.ts:270-278,298-300` | GPT r2 §9 | demo in GPT r2 §9 | tiny |
| C13 | 7 | A GitHub run that finished and was deleted before the next poll stays running forever, and its commit keeps being polled | `src/core/github/service.ts:214-219,346-352`, `src/core/merge-by-id.ts:2-6` | GPT r2 §11 | `$B/gpt/area-b.test.ts:139` | medium |
| C14 | 7 | A commit dated in the future moves "since you last looked" to the time you left, so a failure read later doesn't count as new (the CHANGELOG says such a time doesn't move the line) | `src/core/dashboard/events.ts:164-184` | GPT r2 §12 | `$B/gpt/area-b.test.ts:96` | small |
| C15 | 7 | `r` that fails in a log whose view (errors only) shows no lines says nothing | `src/tui/providers/shared/job-log-dialog.tsx:206-209,275-281` | Gemini r3 §3 | `$B/gemini/area-b-ui-proofs.test.tsx` test 1 | small |
| C16 | 7 | Ctrl and Alt with a Dashboard key act as the bare key: `ctrl+p` changes the mode and saves it, `ctrl+r` refreshes, `ctrl+o` opens the browser | `src/tui/app/dashboard-controller.tsx:393-493` | Gemini r3 §4 | demo `--play 'click:Dashboard wait:"58 events" ctrl+p shot'` | small |
| C17 | 7 | A Jenkins job address with a bare `%` (`100%_coverage`) throws `URIError` and its builds fail to map | `src/adapters/jenkins/api.ts:74-77` | Gemini r3 §5 | `$B/gemini/area-b-proofs.test.ts` test 7 | tiny |
| C18 | 6 | A queued fetch ignores its caller's signal: leaving the view still runs it and sets the loading status | `src/core/fetch-lifecycle.ts:209-265,394-399` | Gemini r3 §6 | `$B/gemini/area-b-proofs.test.ts` test 5 | medium |
| C19 | 6 | Reload commit that resolves after the run tree closed starts job reads nothing can stop | `src/tui/providers/shared/provider-run-tree.tsx:268-273` | Gemini r3 §7 | `$B/gemini/area-b-ui-proofs.test.tsx` test 2 | small |
| C20 | 6 | GitHub batches read in parallel: a 500 in one hides a 401 in another, so polling isn't frozen and the token message isn't shown | `src/core/github/service.ts:202-203,223` | Gemini r3 §8 | `$B/gemini/area-b-proofs.test.ts` test 6 | tiny |
| C21 | 5 | An open Dashboard doesn't show a branch tip's Snyk scan turning stale; reopening does | `src/core/dashboard/load.ts:176-186,206-224` | GPT r2 §14 | `$B/gpt/area-b.test.ts:106` | small to medium |
| C22 | 5 | `https://github.com:443/…` sends requests to Enterprise endpoints | `src/core/github/host.ts:43-48,72-76`, `src/adapters/github/api.ts:26-32` | GPT r2 §15 | `$B/gpt/area-b.test.ts:129` | tiny |
| C23 | 5 | A failed Jenkins stages read says `Jenkins fetch failed.` instead of `Jenkins stages failed.` | `src/adapters/jenkins/api.ts:667,698` | Gemini r3 §9 | `$B/gemini/area-b-proofs.test.ts` test 4 | small |
| C24 | 5 | With an empty or unreadable graph, GitHub's `:reload` keeps a stale error and its refresh skips pull requests (the CHANGELOG says `:reload` refreshes even then) | `src/core/github/service.ts:316-317,348` | Gemini r3 §10 | `$B/gemini/area-b-proofs.test.ts` test 10 | small |
| C25 | 5 | Pull requests are still requested after their caller aborted during the token lookup | `src/core/github/pulls.ts:71-77` | Gemini r3 §11 | `$B/gemini/area-b-proofs.test.ts` test 11 | tiny |
| S1 | 10 | Snyk marks a finding FIXED (or NEW) when its project failed to scan, because the failure names `package.json` and the finding `yarn.lock` | `src/core/snyk/parser.ts:364`, `src/adapters/snyk/output.ts:154`, `src/tui/providers/snyk/scan-diff.ts:46-53` | GPT r3 §1 | `$B/gpt/round3-area-C.test.ts:62` | small |
| S2 | 10 | OpenShift puts another application's failed pod on a healthy commit through a shared sidecar image digest | `src/core/openshift/resources.ts:340-349,479-511,626-643` | GPT r3 §3 | `$B/gpt/round3-area-C.test.ts:79` | medium |
| S3 | 9 | A recreated OpenShift build (same name, new UID) gets the old one's event ID, so its failure is dropped from the Dashboard | `src/core/openshift/events.ts:22-36`, `src/core/openshift/resources.ts:257` | GPT r3 §4 | `$B/gpt/round3-area-C.test.ts:96` | small |
| S4 | 9 | A Snyk project failure is lost when the dependency graph can't be parsed: the scan shows complete and clean | `src/adapters/snyk/scanner.ts:386-399,691-699`, `src/core/snyk/dep-graph.ts:173-189` | GPT r3 §5 | `$B/gpt/round3-area-C.test.ts:43` | small |
| S5 | 9 | One historical Sonar gate answering 404 drops all gates and is read as a deleted branch: the newest failed analysis disappears | `src/adapters/sonar/api.ts:95`, `src/core/sonar/service.ts:282-287,363-370,660-666` | GPT r3 §7 | `$B/gpt/round3-area-C.test.ts:116` | small to medium |
| S6 | 8 | Cache reads give up during a brief lock: `read()`'s retries end inside the 1 s pause, and `peekAll`, `peekSummaries`, `list` and `readLog` don't retry at all (scanned commits show unscanned, cached logs missing) | `src/adapters/cache/sha-sqlite-cache.ts:32-34,133-145,205-298,311-328,562-592`, `src/adapters/cache/registry.ts:101-114` | Gemini r1 §1 (8), §3 (7); Fable r2 suspicion | `$B/gemini/repro.test.ts` tests 1, 5 | small |
| S7 | 8 | `r` in an OpenShift pod's dialog after the pod was replaced shows the new pod's object with the old pod's events | `src/tui/providers/openshift/resource-dialog.tsx:94-130`, `src/adapters/openshift/api.ts:480-483,576-578` | GPT r3 §8 | demo in GPT r3 §8 | medium |
| S8 | 8 | One failed OpenShift list read leaves that kind missing (with the partial warning beside `live`) for as long as the cluster stays quiet | `src/core/openshift/watch-session.ts:147-198`, `src/adapters/openshift/api.ts:366-373` | GPT r3 §9 | `$B/gpt/round3-area-C.test.ts:104` | medium |
| S9 | 8 | A DeploymentConfig's pods are missing when only its flat `spec.selector` names them (a pending pod with no image) | `src/core/openshift/resources.ts:74,321-336,495-505` | GPT r3 §10 | `$B/gpt/round3-area-C.test.ts:86` | small |
| S10 | 7 | Cancelling a Snyk scan during its checkout leaves Git's child processes running on macOS (Git isn't in the scan's process group) | `src/adapters/snyk/scanner.ts:153-188,585-588` | GPT r3 §11 | `$B/gpt/round3-area-C.test.ts:180` | small |
| S12 | 6 | A SHA-256 commit makes an invalid label selector (64 > 63 characters), and the fallback that would find its builds is skipped | `src/core/openshift/resources.ts:55-57`, `src/adapters/openshift/api.ts:419-433` | GPT r3 §12 | `$B/gpt/round3-area-C.test.ts:92` | small |
| S13 | 6 | Another window migrating the cache between the two table reads makes a cached scan disappear, and the probe is remembered as done | `src/adapters/cache/sha-sqlite-cache.ts:209-216,244-275`, `src/adapters/cache/tidy.ts:45-64` | GPT r3 §14 | `$B/gpt/round3-area-C.test.ts:148` | small to medium |
| S14 | 6 | OpenShift's Server can't be cleared once set (Enter refuses silently, the footer still says `enter save`), unlike Sonar's Server and OpenShift's Console | `src/tui/providers/openshift/menu-items.ts:52` | Gemini r1 §4 | `$B/gemini/repro.test.ts` test 2, demo in Gemini r1 §4 | trivial |
| S15 | 6 | A failed `r` in an OpenShift resource dialog replaces the loaded log, object or events with the error | `src/tui/providers/openshift/resource-dialog.tsx:108-181,245-266` | Gemini r1 §6 | `$B/gemini/repro-ui.test.ts` test 1 | medium |
| S16 | 5 | Sonar's New project suggests `demo\:shop` (an escaped properties key) and a key from a commented-out pipeline line | `src/core/sonar/project-keys.ts:24-53` | GPT r3 §15 | `$B/gpt/round3-area-C.test.ts:130` | small |
| S17 | 5 | OpenShift's New namespace list says `OpenShift fetch failed.` on a timeout, where Jenkins and Sonar say it timed out | `src/adapters/openshift/api.ts:668-678` | Gemini r1 §7 | `$B/gemini/repro.test.ts` test 3 | trivial |

### v0.27.2: 23 bugs (one reviewer, severity 4 or less)

| ID | Sev | Bug | Where | Reporters | Evidence | Fix |
|----|-----|-----|-------|-----------|----------|-----|
| G12 | 4 | `:reload`, Page size and Show all branches put the cursor on the checked-out branch and the graph at its top | `src/tui/app/app-content.tsx:255` | Fable r3 §3 | demo `--size 100x24 --play 'j*30 shot : type:reload enter sleep:1200 shot'` | small |
| G13 | 4 | A branch deleted while viewed on its own keeps its graph under a `Log failed` that comes back after ✕ | `src/core/git/data-service.ts:129-142,239-241` | Fable r3 §4 | demo (`run.ts`) in Fable r3 §4 | small to medium |
| G14 | 4 | Blame pads and cuts authors by UTF-16 units, so CJK names overflow the column; `blame error` stays after `b` hides blame | `src/tui/components/dialogs/diff-blame-dialog.tsx:343-350,545` | Gemini r2 §12 | `$B/gemini/area-a-evidence.test.ts` test 4, code | small |
| G15 | 4 | A quiet refresh sets "more history" back on at the end of history, so each refresh near the bottom runs one more `git log` | `src/core/git/data-service.ts:136-180` | Gemini r2 §14; Fable r3 suspicion | `$B/gemini/area-a-evidence.test.ts` test 3 | tiny |
| G16 | 4 | An empty untracked file shows `A · ` and an empty hunk instead of `No changes` | `src/adapters/git/repo-diff.ts:126-152` | Gemini r2 §15 | `$B/gemini/area-a-evidence.test.ts` test 2 | tiny |
| G17 | 2 | A file name with a line break takes two lines in the file list and in the diff's title | `src/tui/components/file-tree-entry.tsx:94`, `src/tui/components/dialogs/diff-blame-dialog.tsx:366` | Fable r3 §5 | demo (`run.ts`) in Fable r3 §5 | small |
| U16 | 4 | Dragging over the Menu's Copy row closes its open list | `src/tui/components/dialogs/menu-dialog.tsx:281`, `menu-select-row.tsx:32` | GPT r1 §15 | demo in GPT r1 §15 | small |
| U17 | 4 | Help's footer says `pgup/pgdn` (an abbreviation) | `src/tui/components/dialogs/help-dialog.tsx:139` | Gemini r2 §11 | demo `--size 80x24 --play ': type:help enter shot'` | tiny |
| U18 | 4 | The cache screen's repository rows can't be dragged over to copy | `src/tui/components/cache-screen.tsx:364,375,391` | Gemini r2 §13 | demo in Gemini r2 §13 | tiny |
| U19 | 3 | At 80 columns, hiding a provider on the Dashboard moves the filter badge and cuts the repository's name to `…` | `src/tui/components/command-bar-layout.ts:102-142` | Fable r1 §3 | demo in Fable r1 §3 | small |
| U20 | 3 | A field's list is as narrow as its values, so `Last built from …` is cut with room to spare | `src/tui/components/dropdown-field.tsx:156-165` | Gemini r1 §10 | demo `--size 80x20 --play 'm right right down*15 enter down wait:"Built from" down shot'` | trivial |
| U21 | 2 | At 80 columns, opening the bar puts a badge's tooltip over it at once | `src/tui/components/command-bar.tsx:404,553` | Fable r1 §5 | demo `--size 80x24 --play 'click:Dashboard wait:"CI #814" click:▴ sleep:600 shot'` | small |
| U22 | 2 | A list holding only an error line still offers `enter save · ↑/↓ navigate` | `src/tui/components/dropdown-field.tsx:167-168`, `menu-dialog.tsx:506-513` | Gemini r1 §11 | demo `--openshift error:offline --size 80x24 --play 'm right right down*26 enter down sleep:500 shot'` | small |
| U23 | 1 | Help breaks a line inside `(wide)` | `src/tui/keybinds.ts:88`, `help-dialog.tsx:108` | Fable r3 §6 | demo `--play '? shot pagedown shot'` | small |
| U24 | 1 | The guided setup's Copy from cuts the start of the name while its list is open (may be meant) | `src/tui/components/dropdown-field.tsx:149,287` | Fable r3 §7 | demo `--setup --size 140x40 --play 'enter enter shot enter shot'` | small |
| C26 | 4 | A skipped or queued GitHub job's log says `Failed to load log` | `src/adapters/github/api.ts:412-417`, `job-log-dialog.tsx:286` | Fable r1 §1 | demo in Fable r1 §1, `$B/fable/plays/log-skipped.txt` | small |
| C27 | 4 | `formatDuration` shows `NaNs` for a malformed time | `src/core/duration.ts:9-19` | Gemini r3 §13 | `$B/gemini/area-b-proofs.test.ts` test 8 | tiny |
| C28 | 3 | Closing a pull request file's diff opened from the Dashboard's details (80 columns) moves the cursor to the folder | `src/tui/providers/github-actions/pulls-tab.tsx:80,110-124` | Fable r1 §4 | demo in Fable r1 §4, `$B/fable/plays/pulls-80c.txt` | small |
| C29 | 2 | Jenkins Help says `Basic auth` (an abbreviation) | `src/tui/providers/jenkins/help.ts:12` | Gemini r3 §14 | code | tiny |
| S18 | 4 | Snyk's scan worktree runs the repository's post-checkout hook: one that exits non-zero fails every scan, and every hook runs per scan with the withheld tokens | `src/adapters/snyk/scanner.ts:154,585-590` | Fable r2 §1 (4), §2 (3) | `$B/fable/c-hook-worktree.test.ts` | small (one line) |
| S19 | 4 | On Windows, a version check whose `taskkill` fails waits forever | `src/adapters/system/version-command.ts:53-70,111-118` | Gemini r1 §8 | code | small |
| S20 | 4 | An OpenShift object read that returns `null` shows `1  null` | `src/tui/providers/openshift/resource-dialog.tsx:122-136` | Gemini r1 §9 | `$B/gemini/repro-ui.test.ts` test 2 | small |
| S21 | 2 | The `?` after a partial Snyk scan's time is explained nowhere on screen | `src/tui/providers/snyk/graph-columns.tsx:36-43,148-152` | Fable r2 §3 | demo in Fable r2 §3, `$B/fable/plays/c-snyk-q.txt` | small |

### Counts

| Area | v0.27.1 | v0.27.2 | Total |
|------|---------|---------|-------|
| G | 11 | 6 | 17 |
| U | 15 | 9 | 24 |
| C | 25 | 4 | 29 |
| S | 17 | 4 | 21 |
| **All** | **68** | **23** | **91** |

Found by two or more reviewers: 5 (G2, U7, C6, C11, S11), all in v0.27.1.

v0.27.1 is large because the brief's scale put 63 single-reviewer findings at 5 or more. The process moves a fix bigger
than a patch to v0.27.2; the reported medium ones are U2, S2, S7, S8, S15, C13, C18 and G2 (GPT's size).

## Grouping notes

Merged:

- **G2** GPT r1 §8 and Fable r3 §2: same `skip` offset at `data-service.ts:326`. Severities 8 and 5.
- **U2** GPT r1 §3 (jobs) and GPT r3 §2 (namespaces): one reviewer, the same whole-list write. Fable r3 wrote "every
  caller writes only what changed" and didn't test two windows: true per setting, not per list entry.
- **U3** GPT r1 §12 (held value) and GPT r3 §6 (chosen value): the same 100 cap at `dropdown-list.ts:39` with no
  room kept for the value. One reviewer, 6 and 9.
- **U7** Gemini r2 §3 and the theme half of GPT r1 §4. GPT's Menu half is **U4**, kept apart: it is a different
  handler (`menu-dialog.tsx:415`) and the one that removes data. The same after-layout scroll fixes both.
- **C6** GPT r2 §13 (a cancelled run) and Gemini r3 §2 (a running or queued one): both are `runOrder`'s
  `group.every(depth)` at `events.ts:226` counting events that can't open or settle a failure.
- **C11** GPT r2 §10 and Gemini r3 §12: `log-target.ts` refresh returns only the text. Gemini adds `completedAt` set
  for running builds in `api.ts:681,689`.
- **S6** Gemini r1 §1 and §3: one retry helper fixes both. Fable r2 suspected the bulk-read half.
- **S11** GPT r3 §13 and Gemini r1 §5. **Not sure:** the symptoms are opposite (a notice missing, a notice wrong),
  but both come from `scanner.ts:534-536` deciding the notice from the disk row, not from what is kept. Two fixes
  may be needed in one place.
- **S18** Fable r2 §1 and §2: the same `git worktree add` running hooks, one fix.

Kept apart, though related:

- U1 (Ctrl+F in the selector, Menu and setup) and C16 (Ctrl or Alt with Dashboard keys): the same kind of mistake in
  different handlers. Fixing both in one pass makes sense.
- U5, U15 and S14: each draft is refused by `saveEdit()` with no message, and the Menu then blocks clicks. Each has its
  own fix. A message on refusal would help all three.
- G5 (`suppressBlankEmpty`) and G8 (`diff.context=0`): different settings. Forcing both options on patch reads fixes
  both.
- S10 (Git's children outlive a cancel) and S18 (hooks run): S18's fix removes GPT's example (a checkout hook) but not
  other Git children, such as an LFS filter.
- S7, S15 and Gemini r1's 5th suspicion (repeated `r` not sequenced): the same dialog, different causes.
- S13 (a migration between two reads) and S6 (busy reads): both in `sha-sqlite-cache.ts`, different causes.
- G14 conflicts with Fable r3's "CJK and emoji authors in blame" found fine. The code (`diff-blame-dialog.tsx:348-349`)
  measures `.length` and `padEnd`, so the overflow is real for long names. Fable likely tried short ones.

## Dropped

| Finding | Reason |
|---------|--------|
| Fable r1 §2: leaving the Dashboard with a filter on counts events you already saw as new (3) | **Intended.** The CHANGELOG defines new as "what came after the newest event shown when you left". The code says on purpose that "shown" is what the filter, the mode and the provider badges leave (`dashboard-controller.tsx:107-113`, `seenOnLeaving`'s doc at `events.ts:174-175`). The brief's Leave out keeps "since you last looked" simple. Fable calls it the documented rule giving a wrong result. To change the rule, keep a running maximum during the visit (about 5 lines). |

Nothing else matched the Leave out list or something the CHANGELOG calls intended. Checked and kept:

- C14 and C24, because the CHANGELOG promises the opposite.
- U17, because the CHANGELOG's "pgup/pgdn" isn't UI text.
- U24, which Fable says may be meant but no document says so.

## Suspicions (not proven)

- Path mode: every graph change moves the cursor to the nearest match, even after a click chose another row (`src/core/git/path-filter.ts:86`). Fable r3
- A quiet refresh started while a page loads stops the page, and nothing asks again until the cursor moves (`graph.tsx:103`, `data-service.ts:315`). Fable r3
- `w` in the diff dialog and the log viewer keeps the scroll position in rows, so far down other lines show. Fable r3
- The startup selector unmounts when the terminal is briefly below 80x20, losing the typed path (`src/tui/app/app.tsx:23-36`). Gemini r2
- `DropdownField` handles `return` but not `kpenter` (`dropdown-field.tsx:245`). Gemini r2
- `refreshWorkTree()` has no disposed guard and can abort a running load (`data-service.ts:253-257`). Gemini r2
- Applying a path filter runs `git log` twice (`use-path-filter.ts:53-63`). Gemini r2
- `checkedOutBranches` doesn't trim `\r` from `git worktree list` (`repo.ts:397-400`). Gemini r2
- A still-running run counts as new once GitHub moves its `updated_at` (demo-only evidence). Fable r1
- `problems first` still says `3 new, 1 failed` though it draws no line. Fable r1
- Missing tokens (`error:no-token`) show no notice on the Dashboard, unlike 401 and offline. Fable r1
- A copied GitHub run: an earlier attempt's failed job has `annotations: null`, and `logs` doesn't name attempts. Fable r1
- `r` in the Dashboard's details panel does nothing and has no hint. Fable r1
- `isNewSince` uses a 5-minute coarse clock, so a server 2 minutes ahead may be missed for up to 5 minutes (`use-dashboard.ts:255,302`). Gemini r3
- `tipOf` lets `origin/<branch>` overwrite the local branch, leaving unpushed commits without depth (`dashboard/load.ts:133`). Gemini r3
- The footer dims `enter` on the Dashboard's side panel when the graph is empty (`footer.tsx:131`). Gemini r3
- A malformed `Location` on a Sonar 3xx throws `TypeError` (`sonar/api.ts:66`). Gemini r3
- GitHub's `oldest < until` compares ISO strings with and without milliseconds, one extra page (`github/api.ts:554`). Gemini r3
- A terminal Build's object refresh may cross UIDs when a deleted Build's name is reused. GPT r3
- On Windows, a `taskkill` that fails may leave a Git timeout waiting for exit (compare S19). GPT r3
- A second Sonar asker joining an already aborted shared read gets `unknown` (`sonar/service.ts:534-538`). Fable r2
- A working-tree fingerprint that fails to read counts as changed and drops the working tree's scan (`snyk/service.ts:685-689`). Fable r2
- Any open error that isn't busy (a file Windows holds a moment) turns the cache off for the session (`cache/registry.ts:127`). Fable r2
- A scan stopped during `git worktree add` can leave a prunable entry the orphan cleanup skips (`scanner.ts:279,702`). Fable r2
- `repositoryIdentity` hashes the path without `folderKey`, so on Windows case or slashes can split a repository's cache (`cache/registry.ts:187-200`). Gemini r1
- `RegistryCache` writes without checking `canWrite()`, bypassing the cache screen's suspension (`snyk/registry.ts:18-58`). Gemini r1
- `followOpenShiftLog` releases its reader without `cancel()` (`openshift/api.ts:291-293`). Gemini r1
- `writeJsonAtomic`'s `renameSync` may fail with `EPERM`/`EBUSY` on Windows while another window reads the file (`config-write.ts:127-136`). Gemini r1
- Repeated `r` in an OpenShift resource dialog isn't sequenced: an older slow answer can overwrite a newer one (`resource-dialog.tsx:94-136`). Gemini r1

GPT r1 and r2 listed none.

## Not reached by any reviewer

- **Windows and Linux, run natively:** `taskkill`, `.cmd` shims, `launch.ts`, `relaunch`, `clip.exe`, CRLF from a
  live Git, case-insensitive drive roots, the ssh prompt; Linux `xclip`/`wl-copy`, the no-watch fallback. All only
  read or tested on macOS (all three).
- **Real contention:** two processes on one cache file, a held file lock, the seen file and the settings file written
  from two windows. Only read, or tested in one process with an in-memory cache (GPT r2, Fable r1 and r2, Fable r3,
  Gemini r3).
- **Real servers and networks:** live timeouts, TCP resets mid-chunk, a long polling soak, the rate-limit wait,
  Enterprise hosts, GitHub paging with 500+ pull requests or 1,000+ jobs, the Jenkins branch-job limit and probe
  shortcut (GPT r2, Fable r1, Gemini r3). Auto refresh's timer, backoff and retries were only read or unit-tested.
- **Jenkins:** parallel stages, the Logs dialog's `w` with search across jobs, `r` on a log that failed (Fable r1).
- **Startup and shutdown:** the startup selector's Enter and custom path (a demo play relaunches itself), Ctrl+C and a
  closing terminal during a fetch in a real terminal (GPT r1, Fable r3). Snyk stopped on quit was only read (Fable r2).
- **Git states:** linked worktrees, submodules, a paused rebase or bisect, very large repositories, blame on large
  files, 5,000-line diffs, 100+ branches or stashes (GPT r1, Fable r3, Gemini r2).
- **Terminal features the headless play lacks:** the real clipboard, OSC 52 over SSH, focus and blur, Kitty keyboard
  modifiers (`kpenter`, `ctrl+enter`), real drag timing (GPT r1, Gemini r2).
- **Themes:** custom `themes.json` loading and reloading, contrast for colour blindness (GPT r1, Gemini r2).
- **Settings UI beyond layout:** the Menu's Providers and Prompts tabs, theme details, the guided setup past its first
  steps (Fable r3). The guided setup was played at 80x24 only and the server lists not at 80x20 (Fable r2). Other
  reviewers covered parts of this.
- **OpenShift and Sonar under stress:** the watch after a dropped connection or an expired resource version (Fable r2
  read it, GPT r3 used synthetic results), Sonar issues under a forced reload, the lookup cache under Reload while a
  list loads (Fable r2).
- **Snyk internals:** Maven `~/.m2` resolution on real multi-module trees, edge cases in `semver.ts` and `dep-graph.ts`
  (Gemini r1).
- **Dashboard edges:** the line at a day boundary, a setting changed while the app runs, closing while a load is in
  flight, huge lists (Fable r1).
