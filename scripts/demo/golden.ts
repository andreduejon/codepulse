/**
 * Golden plays: a fixed set of headless demo plays whose screens are kept in `scripts/demo/golden/`. A refactoring
 * step should leave every screen as it was; a change to the UI shows here as the screens it changed.
 *
 *   bun run demo:golden            plays them all and shows each screen line that changed (exits with 1 if any did)
 *   bun run demo:golden --update   plays them and writes the screens they print now
 *   bun run demo:golden dashboard  only the plays whose name contains "dashboard"
 *
 * Screens are a fixed grid, so a changed screen is shown line by line: `-` as kept, `+` as printed now.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { removeFolder } from "../../src/adapters/system/remove-folder";
import { FIXED_NOW } from "./scenario";
import { createWorldTemplate, DEMO_TEMPLATE_ENV } from "./world";

interface GoldenPlay {
  name: string;
  /** What it covers, for whoever reads a changed screen. */
  covers: string;
  args: string[];
}

const WIDE = ["--size", "200x45"];
const COMPACT = ["--size", "160x45"];

/**
 * The play the demo's end-to-end test runs on every OS (`demo.test.ts`): once, against these kept screens, so the same
 * screens every run and on every machine is one check. Each detail is waited for, not expected at once: its row can
 * show a frame before it does (Linux ARM64 did).
 */
export const END_TO_END_PLAY = [
  "j j enter",
  'tab wait:"CI #812" wait:"attempt 2" shot:actions',
  "tab wait:Unit wait:aborted shot:jenkins",
  'esc g tab enter wait:pull9 advance wait:"✗2   ✓2         2   2" shot:openshift',
  // A followed log: its lines are dated by their number, so they come out the same every run too.
  'click:shop-api-7d9f8-r2m4p wait:"213  2026-03-02T09:30:00.720" shot:log',
].join("\n");

export const GOLDEN_PLAYS: readonly GoldenPlay[] = [
  {
    name: "end-to-end",
    covers:
      "the end-to-end test's play: GitHub's and Jenkins's runs, an OpenShift rollout failing once the world moves on, " +
      "a followed log",
    args: [...COMPACT, "--play", END_TO_END_PLAY],
  },
  {
    name: "graph-wide",
    covers: "graph selection, the side panel's tabs and files, the diff dialog and back",
    args: [
      ...WIDE,
      "--play",
      'wait:"M +35 -2" shot:start j j wait:"+267 -5" shot:selected right shot:files down*3 enter wait:"esc close" ' +
        'wait:"const waits: number[]" shot:diff esc wait:"▾ src/payments/" shot:back right wait:"Parents (1)" shot:info left left shot:graph',
    ],
  },
  {
    name: "graph-compact",
    covers: "the compact details dialog: open, its tabs, close",
    args: [...COMPACT, "--play", 'j j enter wait:"+267 -5" shot:dialog right shot:info esc shot:closed'],
  },
  {
    name: "views-compact",
    covers: "the graph's compact details and the Dashboard: each keeps its own, away and back",
    args: [
      ...COMPACT,
      "--play",
      'j j enter wait:"+267 -5" shot:details tab tab tab tab tab tab wait:"58 events" shot:dashboard tab wait:"+267 -5" shot:back j shot:after-j',
    ],
  },
  {
    name: "highlights",
    covers: "search, ancestry and path modes, and Esc out of each",
    args: [
      ...WIDE,
      "--play",
      '/ type:retry enter wait:"2 / 86 commits" wait:"retry-policy-with-exponential-backoff.ts" shot:search esc ' +
        'shot:search-cleared j a wait:"23 / 86 commits" wait:"+267 -5" shot:ancestry esc p type:src/payments enter ' +
        'wait:"4 / 86 commits" shot:path esc shot:normal',
    ],
  },
  {
    name: "graph-node",
    covers:
      "a commit's node: every provider's line in its tooltip, in a provider's view, and a click on it for ancestry",
    args: [
      ...WIDE,
      "--play",
      'tab wait:"✗1" wait:"▸ CI #813" hover:█#4 wait:"click to enable ancestry" wait:"Jenkins    ✗1" wait:"M28   H2" ' +
        'shot:tooltip click:█#4 wait:"click to disable ancestry" wait:"▸ CI #815" shot:ancestry',
    ],
  },
  {
    name: "graph-node-states",
    covers:
      "the node tooltip with GitHub failing (401) and Snyk's command-line tool missing: `failed` and `unavailable`",
    args: [
      ...WIDE,
      "--github",
      "error:401",
      "--snyk",
      "error:no-cli",
      "--play",
      'wait:"86 commits" wait:"CLI not found" hover:█ wait:"unavailable" wait:"GitHub    failed" wait:"●1  running" ' +
        'wait:"OpenShift  ✓1" wait:"Sonar     queued" shot:tooltip',
    ],
  },
  {
    name: "copy-prompts",
    covers:
      "Menu → Prompts: Enabled, Scope, the copy chosen, its prompt whole under its label, the list of every provider's copies, and " +
      "the prompt edited where it shows, then saved: Reset to default on above it, the cursor still on the prompt",
    args: [
      ...WIDE,
      "--play",
      'wait:"86 commits" wait:"M +35 -2" type::prompts enter wait:"GitHub · run" shot:tab down down enter ' +
        'wait:"Jenkins · build" shot:list esc down enter type:" Answer in English." ' +
        'wait:"English." shot:editing enter wait:"enter edit" shot:saved',
    ],
  },
  {
    name: "snyk-working-tree",
    covers:
      "Snyk's scan of the working tree on the uncommitted node: its tabs instead of the files, Scan working tree, the " +
      "finding the uncommitted change adds marked new against HEAD, and the uncommitted row's counts",
    args: [
      ...WIDE,
      "--dirty",
      "--play",
      'click:Snyk wait:"metrics          C1" wait:"new…   C1" g wait:"Scan working tree" shot:before l enter ' +
        'wait:"Rescan working tree" wait:"M1   L0" wait:"FIXED  against parent" shot:scanned',
    ],
  },
  {
    name: "snyk-working-tree-colors",
    covers:
      "the uncommitted row after Scan working tree, colors named: its counts in their severities' colors, as a " +
      "commit's, while the rest of the row stays dimmed",
    args: [
      ...WIDE,
      "--dirty",
      "--colors",
      "--play",
      'click:Snyk wait:"metrics          C1" wait:"new…   C1" g wait:"Scan working tree" l enter ' +
        'wait:"Rescan working tree" wait:"M1   L0" wait:"FIXED  against parent" shot:scanned',
    ],
  },
  {
    name: "github-pulls",
    covers:
      "GitHub's PR chips on the commits open pull requests' branches point at, a commit's Pull requests tab, a pull " +
      "request's files and a file's diff in it, and back",
    args: [
      ...WIDE,
      "--play",
      [
        'click:GitHub wait:"PR #124" wait:"▸ CI #813" shot:chips click:bf08113 click:"Pull requests" wait:"total pull requests" ' +
          'wait:"▸ PR #125 release" shot:pulls',
        'click:"PR #124 release" wait:"metrics.ts" wait:"█◀╯" shot:files',
        'click:"metrics.ts" wait:"esc close" wait:"x-exporter" shot:diff right wait:"cartRoutes(request)" shot:next-file ' +
          'esc wait:"▾ api/" shot:back',
      ].join("\n"),
    ],
  },
  {
    name: "github-pull-events",
    covers:
      "pull requests on the Dashboard: opened, merged, closed, a draft, each at its time; a merged one's details on " +
      "its Pull requests row, muted with its mark, and the legend",
    args: [
      "--size",
      "240x100",
      "--play",
      [
        'click:Dashboard wait:"58 events" wait:"CVE-2024-4068" shot:log',
        'click:"PR #23 merged" wait:"total pull requests" wait:"PR #23 feat(i18n)" shot:merged',
        'click:"PR #119 opened" wait:"▸ PR #119 feat(theme)" shot:draft',
        // Show in GitHub: the graph's details on the event's own tab.
        'click:"PR #124 opened" enter wait:"Last run" wait:"▸ PR #125 release" shot:show-in-github',
      ].join("\n"),
    ],
  },
  {
    name: "github-dashboard-diff",
    covers: "a pull request's file diff from the Dashboard's compact details (the cursor starts on its row), and back",
    args: [
      ...COMPACT,
      "--play",
      [
        'click:Dashboard wait:"58 events" click:"PR #124 opened" enter wait:"total pull requests" wait:"▸ PR #125 release" ' +
          "shot:details",
        'enter wait:"metrics.ts" click:"metrics.ts" wait:"x-exporter" shot:diff esc wait:"Details" wait:"▾ api/" shot:back',
      ].join("\n"),
    ],
  },
  {
    name: "github-show-in-again",
    covers: "Show in the same event a second time, after the cursor moved: back on its row (colors name the cursor's)",
    args: [
      ...WIDE,
      "--colors",
      "--play",
      [
        'click:Dashboard wait:"58 events" click:"PR #125 opened" enter wait:"total pull requests" wait:"▸ PR #125 release" ' +
          "up up shot:moved",
        'click:Dashboard wait:"58 events" click:"PR #125 opened" enter wait:"total pull requests" wait:"█─────────────────╮" ' +
          "shot:again",
      ].join("\n"),
    ],
  },
  {
    name: "github-show-in",
    covers:
      "Show in GitHub back on the commit and view the graph was left on: the event's tab, not the one left open " +
      "(a pull request's: Pull requests; a run's: its provider's first, Actions)",
    args: [
      ...WIDE,
      "--play",
      [
        'click:GitHub wait:"PR #124" click:bf08113 click:Actions wait:"total workflow runs" wait:"▸ Deploy preview #78" ' +
          "shot:left-on-actions",
        'click:Dashboard wait:"58 events" click:"PR #124 opened" enter wait:"total pull requests" wait:"▸ PR #125 release" ' +
          "shot:back",
        'click:Dashboard wait:"58 events" click:"CI #814 running" enter wait:"total workflow runs" wait:"Run tests" ' +
          'wait:"click to open the Info tab" shot:run-back',
      ].join("\n"),
    ],
  },
  {
    name: "github-merge-preview",
    covers:
      "the graph's preview of the merge of the pull request under the mouse or the cursor, each case: none selected, " +
      "the target one row above, the target below, a long line crossing lanes, a draft right of the lanes, a target " +
      "the clone hasn't: its commits fetched on opening, its files shown (no line: the graph has no staging yet)",
    args: [
      "--size",
      "200x100",
      "--play",
      [
        'click:GitHub wait:"PR #124" click:6adc455 click:"Pull requests" wait:"total pull requests" ' +
          'wait:"▸ PR #123 feat(payments)" shot:none',
        'hover:"PR #123 feat" wait:"█◀╮" shot:target-above',
        'click:bf08113 click:"Pull requests" wait:"PR #124 release" hover:"PR #124 release" wait:"█◀╯" shot:target-below',
        // The cursor, not the mouse: Enter (a click) on it.
        'click:"PR #125 release" wait:"dev → release/1.x" wait:"README.md" wait:"█─────────────────╮" shot:crossing-lanes',
        'click:69ddc1f click:"Pull requests" wait:"PR #119" hover:"PR #119 feat" wait:"█◀──────────────╮" shot:draft',
        'click:e37842a click:"Pull requests" wait:"PR #127 feat" click:"PR #127 feat" wait:"SalesDashboard.tsx" shot:fetched-on-open',
      ].join("\n"),
    ],
  },
  {
    name: "providers",
    covers: "each provider tab with its details, OpenShift's Events tab, a CI log, an OpenShift resource log, Snyk",
    args: [
      ...WIDE,
      "--play",
      [
        "j j",
        'tab wait:"CI #812" right wait:"Process completed with exit code 1." wait:"▸ attempt 1" shot:github',
        'esc tab wait:"main #41" right wait:"CartTest › roundsDiscountsToCents" wait:"Branch jobs · 25 of 30 read" shot:jenkins',
        'esc g tab wait:pull9 wait:"8   8   5" right shot:openshift',
        // The first commit has no warnings yet; the one shop-test runs has several.
        'right wait:"total events" esc j j j j right right wait:"BackOff" wait:"No permission to list events" j ' +
          "shot:openshift-events",
        'esc tab wait:"Vulnerabilities" wait:"metrics          C1" wait:"new…   C1" shot:snyk',
      ].join("\n"),
    ],
  },
  {
    name: "sonar",
    covers:
      "Sonar's view (the gate and each quality's badge, a queued scan), its Quality tab with a running and a queued " +
      "scan, the gate's conditions, the measures and the build, its Issues tab, an older analysis without issues, " +
      "and the Menu's project key added",
    args: [
      ...WIDE,
      "--play",
      [
        'click:Sonar wait:"queued" wait:"Duplication" shot:view',
        // A scan Sonar runs, then one waiting its turn: no analysis yet.
        'click:917f7b3 enter wait:"running 1m ago" shot:running',
        'esc click:bf08113 enter wait:"queued 1m ago" shot:queued',
        'esc click:64ddc8a enter wait:"Conditions" wait:"76.4%" shot:quality-gate',
        'right wait:"Group by" wait:"Remove this unused import" shot:issues',
        // main's analysis before: Sonar keeps no issues of it.
        'esc click:3447db9 enter right wait:"only for the newest" shot:older',
        // Sonar's rows come last, before the requirements: down to them, and to the project added below the last.
        'esc type::providers enter down*45 wait:"New project" click:"New project" type:7_shop:shop-web-multi-branch-pipeline enter down*2 wait:"· 7_shop:shop-web" shot:project',
      ].join("\n"),
    ],
  },
  {
    name: "token-command",
    covers:
      "Token from a command: the Command row (no mark until it ran, then ✗, the program kept when cut, the whole " +
      "command under the mouse), its program in Requirements, and the provider's banner saying why and what to do",
    args: [
      "--size",
      "120x45",
      "--play",
      [
        // The mouse off the row it changed: its tooltip would cover the row below.
        'wait:"86 commits" type::providers enter wait:"Token from" click:"[variable]" wait:"Command" hover:"Last refresh"',
        // A program the demo doesn't have: it runs once entered, and its mark turns to ✗.
        'click:"Enter command…" type:"codepulse-test-vault read --field=token secret/ci/github" enter',
        'wait:"--field… " wait:"✗" wait:"The token is never saved" shot:command',
        'down*60 wait:"not on PATH" wait:"snyk 1.1300.0" wait:"pnpm 10.0.0" wait:"npm 11.0.0" shot:requirements',
        'esc click:GitHub wait:"No token from" shot:banner',
      ].join("\n"),
    ],
  },
  {
    name: "menu-provider-enabled",
    covers: "A provider's Enabled under the mouse in Menu → Providers explains what it shows, as its setup step does",
    args: [
      "--size",
      "130x45",
      "--play",
      'wait:"86 commits" type::providers enter wait:"Token from" hover:Enabled#2 wait:"Shows GitHub workflow runs" shot',
    ],
  },
  {
    name: "guided-setup",
    covers:
      "the guided setup on a repository codepulse doesn't know: the Welcome step (its introduction, Copy from's list, the help " +
      "saying what the chosen repository has), the Repository step (the remote and folder, the group's list, the help saying who uses the chosen one), the Theme step (Nord shown under the cursor and picked), the " +
      "Dashboard step (Enabled and its time window), GitHub's step (turned on: its sign-in, host and data below Enabled), the Preferences " +
      "step (a switch flipped), the Summary step's changes, and the Menu showing them saved",
    args: [
      "--setup",
      "--size",
      "100x40",
      "--play",
      [
        'wait:"codepulse shows the builds" shot:welcome',
        // Copy from opens on its list: the other repositories, one group, so no header.
        'enter wait:"│ shop-web" shot:copy-from esc esc',
        'tab wait:"App name" shot:general',
        // A list opens with ↓.
        'enter down wait:"│ demo" shot:groups',
        // Chosen in the list, Enter puts it in the field and Enter takes it. Typed, with no suggestion chosen: Enter
        // takes what was typed.
        'down enter enter down enter type:Shop enter wait:"esc close"',
        'tab wait:"Predefined" down down down down enter wait:"enter select" shot:themes',
        'tab wait:"in one view" shot:dashboard',
        'tab wait:"next to each commit" enter wait:"Token from" shot:github',
        'tab tab tab tab tab wait:"Start in" down down enter wait:"[off]" shot:preferences',
        'tab wait:"Changes" shot:summary',
        'enter wait:"commits" type::repo enter wait:"Colour theme" shot:menu',
      ].join("\n"),
    ],
  },
  {
    name: "sonar-error",
    covers: "Sonar refusing the token: its banner in the Sonar view",
    args: [...WIDE, "--sonar", "error:401", "--play", 'click:Sonar wait:"Refused the token · Sonar" shot:auth'],
  },
  {
    name: "openshift-cached",
    covers:
      "the next phases: (cached) in the Events tab (a pruned build, a replaced pod, a deleted event, a build's pod, a " +
      "pod recreated twice under its name), the Cached section, a pruned build without a saved log, a ReplicaSet",
    args: [
      ...WIDE,
      "--play",
      [
        // The next phase has no BuildFailed event any more: only the cache keeps it.
        'click:OpenShift wait:"8   8   5" advance type::reload enter',
        'wait:"5   5   3   7" click:64ddc8a enter right wait:"shop-api-41 (cached)" wait:"No permission to list events" shot:events',
        'click:"shop-api-41 (cached)" enter wait:"Cached (no longer" shot:dialog',
        // Nobody opened 41's log before OpenShift pruned it: the cache has none.
        'c wait:"No saved log" shot:no-saved-log',
        // No commit holds a ReplicaSet: its warning opens it all the same.
        'esc click:"30m ago" enter wait:"exceeded quota" shot:replicaset',
        // shop-cache-0 is recreated once more: a (cached) row for each earlier one, then today's. The reload keeps
        // 64ddc8a selected, on its Events tab.
        'esc advance type::reload enter wait:"5   5   3   8" click:64ddc8a enter wait:"5m ago" ' +
          'wait:"No permission to list events" shot:recreated',
      ].join("\n"),
    ],
  },
  {
    name: "openshift-events",
    covers:
      "OpenShift's Events tab: failures in red, warnings, Normal events, a build's pod; a failing pod's dialog, the build pod's",
    args: [
      "--size",
      "200x60",
      "--play",
      [
        'click:OpenShift wait:"8   8   5" click:64ddc8a enter right wait:"OOMKilling" wait:"No permission to list events" ' +
          "shot:tab",
        // Why the pod is ✗ (its status, red), then its events.
        'click:waiting enter wait:"LAST SEEN" wait:"Successfully assigned" shot:failing-pod',
        // The pod 41 ran in: its steps that passed plain, the one that failed red, then its warning.
        'esc click:"ended docker-build" enter wait:"step 7/9" shot:build-pod',
      ].join("\n"),
    ],
  },
  {
    name: "openshift-events-failed",
    covers:
      "a resource's events that cannot load: its dialog lists the warnings saved about it, without saying they are gone",
    args: [
      ...WIDE,
      "--openshift",
      "error:events",
      "--play",
      'click:OpenShift wait:"64ddc8a" click:64ddc8a enter right wait:"OOMKilling" click:"just now" enter wait:"Saved warnings" ' +
        'wait:"Readiness probe failed" wait:"The token needs list on events" shot:saved',
    ],
  },
  {
    name: "logs",
    covers: "the CI job log dialog: views, search, Esc back to the details",
    args: [
      ...WIDE,
      "--play",
      [
        'j j tab wait:"CI #812" right',
        'down enter wait:"esc close" wait:"(fail) retry > charges once after a timeout" shot:log',
        "c shot:issues c c c",
        "/ type:retry enter shot:search esc esc",
        'wait:"▸ attempt 1" shot:back',
      ].join("\n"),
    ],
  },
  {
    name: "dashboard-since-last-looked",
    covers:
      "what came in since the Dashboard was last left: a line under it and the count says how many, none the first time; through :reload",
    // Narrow enough for no side panel, so the bar has room for the count's `3 new, 1 failed` beside every project.
    args: [
      "--size",
      "120x45",
      "--play",
      [
        'click:Dashboard wait:"58 events" absent:"since you last looked" tab',
        // The world moves on while another view shows: the running work ends, a refresh reads it.
        'later:20m advance click:Dashboard r wait:"61 events · 3 new, 1 failed"',
        // A reload is no leaving: the line and the count stay once its fetches are done.
        'type::reload enter wait:"61 events · 3 new, 1 failed" shot:back',
      ].join("\n"),
    ],
  },
  {
    name: "dashboard-wide",
    covers: "the Dashboard with its side panel, the panel's keyboard, Show in provider",
    args: [
      ...WIDE,
      "--play",
      [
        'click:Dashboard wait:"58 events" wait:"CVE-2024-4068" shot:dashboard',
        'j j wait:"deploy" shot:selected',
        "right shot:panel-focused down shot:panel-down left shot:back",
        "enter shot:shown-in-provider",
      ].join("\n"),
    ],
  },
  {
    name: "dashboard-filter-typing",
    covers:
      "a filter typed in the Dashboard's details keeps every key: m, q, f and s type, not Menu, quit, fetch or Show in",
    args: [
      ...COMPACT,
      "--play",
      [
        'click:Dashboard wait:"58 events" click:"scan" enter wait:"Enter vulnerability filter…" click:"Enter vulnerability filter…" type:mqfs wait:"mqfs" shot:compact',
        // Wide: the side panel's filter, the same keys.
        'esc esc esc size:230x50 click:"scan" wait:"Enter vulnerability filter…" click:"Enter vulnerability filter…" type:mqfs wait:"mqfs" shot:wide',
      ].join("\n"),
    ],
  },
  {
    name: "dashboard-keys",
    covers:
      "shift+tab back from Git to the Dashboard; / filters its events (p, m and q type), Enter applies, Esc clears; " +
      "a filter matching nothing says so",
    args: [
      ...COMPACT,
      "--play",
      [
        'wait:"86 commits" shift+tab wait:"58 events" shot:shift-tab',
        '/ type:"github fail" wait:"github fail" shot:typing enter wait:"filter · github" shot:filtered',
        'esc wait:"58 events" shot:cleared',
        '/ type:pmq enter wait:"No event matches" shot:nothing',
      ].join("\n"),
    ],
  },
  {
    name: "basic-layout",
    covers:
      "below 90 columns or 30 rows: the command bar showing only its views until ▴ opens it (▾ closing it again), the " +
      "graph without Author and Date (and a provider's view without its columns), the Dashboard, no footer key hints, a " +
      "wide but low terminal keeping the columns, the cache screen without its logo, and the screen saying the terminal " +
      "is too small over it, gone again once it is larger",
    args: [
      "--size",
      "80x20",
      "--play",
      [
        'wait:"health endpoint" shot:graph',
        'click:▴ wait:"commits" shot:opened',
        'tab wait:"PR #124" shot:github',
        'click:Dashboard wait:"58 events" shot:dashboard',
        'click:▾ wait:▴ wait:"02. Mar 2026 09:00" shot:dashboard-closed',
        'tab wait:"health endpoint" size:120x24 wait:"Author" shot:low-wide',
        // The cache screen's sizes change from run to run: checked, not kept.
        'size:80x20 : type:cache enter wait:"a reset all" absent:"██████▌"',
        'size:79x20 wait:"Terminal too small" shot:too-small',
        'size:80x20 wait:"a reset all" absent:"Terminal too small"',
      ].join("\n"),
    ],
  },
  {
    name: "details-basic",
    covers:
      "the Details dialog at 80x20 and 80x24: its run rows between the tabs and the legend, and its key hints fitting " +
      "beside ↓ more, the least needed left out",
    args: [
      "--size",
      "80x20",
      "--play",
      'wait:"health endpoint" j j enter tab wait:"CI #812" wait:"Set up job" shot:details size:80x24 wait:"Install dependencies" shot:taller',
    ],
  },
  {
    name: "server-lists",
    covers:
      "Menu → Providers: New job's list as it opens reads Jenkins' jobs, those last built from this repository first and chosen, " +
      "then its group's (shop-web's job under the group, not the name), the one listed shown with ✓; New namespace's, the projects OpenShift lets the token see",
    args: [
      "--size",
      "120x45",
      "--play",
      [
        'type::providers enter down*22 wait:"New job" click:"New job" down wait:"Built from shop" shot:jobs',
        'esc esc down*13 wait:"New namespace" click:"New namespace" down wait:"platform-monitoring" shot:namespaces',
      ].join("\n"),
    ],
  },
  {
    name: "guided-setup-server-list",
    covers:
      "the guided setup's New job on a repository without jobs: Jenkins' jobs from the server the other repositories " +
      "use, this repository's first, the first of them chosen as they come (not the other repositories' value chosen before), the help saying what it is",
    args: [
      "--setup",
      "--size",
      "100x40",
      "--play",
      [
        'wait:"codepulse shows the builds" tab tab tab tab tab wait:"Shows Jenkins" enter wait:"Username"',
        'down enter type:demo enter down down down enter down wait:"Built from shop" shot:jobs',
      ].join("\n"),
    ],
  },
  {
    name: "guided-setup-basic",
    covers: "the guided setup at 80x20: no logo, its steps lower so the card and its key hints fit",
    args: [
      "--setup",
      "--size",
      "80x20",
      "--play",
      'wait:"New repository" shot:welcome tab tab wait:"Predefined" shot:themes',
    ],
  },
  {
    name: "drag-changes-nothing",
    covers:
      "a drag over a row copies its text and changes nothing: a Colour theme row stays unpicked (✓ on the theme " +
      "before), the guided setup's Jenkins Enabled stays [on]",
    args: [
      "--size",
      "100x30",
      "--play",
      [
        'wait:"86 commits" type::theme enter drag:"Catppuccin Mocha" shot:theme esc',
        'type::setup enter wait:"codepulse shows the builds" tab*5 wait:"Shows Jenkins" drag:Enabled shot:setup',
      ].join("\n"),
    ],
  },
  {
    name: "dashboard-compact",
    covers: "the Dashboard's compact dialog and s",
    args: [
      ...COMPACT,
      "--play",
      'click:Dashboard wait:"58 events" j j enter wait:"Copy run as JSON" shot:dialog esc shot:closed j enter s wait:"Run tests" ' +
        "shot:shown-in-provider",
    ],
  },
  {
    name: "dialogs",
    covers: "menu tabs, the requirements at the end of Providers, help, the theme dialog",
    args: [
      ...WIDE,
      "--play",
      'wait:"M +35 -2" m shot:menu right wait:"↑0 ↓2" shot:branches right shot:providers down*60 wait:"snyk 1.1300.0" ' +
        'wait:"pnpm 10.0.0" wait:"npm 11.0.0" shot:requirements esc ? shot:help esc : type:theme enter shot:theme esc shot:closed',
    ],
  },
  {
    name: "errors",
    covers: "provider failures: a tab's banner and the Dashboard's error box",
    args: [
      ...WIDE,
      "--github",
      "error:401",
      "--jenkins",
      "error:offline",
      "--play",
      'tab wait:"Refused the token · GitHub" shot:github-error click:Dashboard wait:"Errors from GitHub and Jenkins" ' +
        'wait:"36 events" wait:"CVE-2024-4068" shot:dashboard-errors',
    ],
  },
  {
    name: "repositories",
    covers: "switching apps of the group, and ctrl+f's warnings in shop-web",
    args: [
      ...WIDE,
      "--play",
      'shift+right wait:"7 commits" wait:"price.ts" shot:shop-web ctrl+f wait:"not fast-forwarded" ' +
        'wait:"main is checked out" shot:fast-forward shift+left wait:"86 commits" wait:"M +35 -2" wait:"Stashes (1)" shot:shop',
    ],
  },
  {
    name: "snyk-stale-scans",
    covers:
      "a scan older than Stale after (set to 1 day, 2 days later): its age in the warning colour in the Snyk view " +
      "and on the Dashboard, and what it says under the mouse",
    args: [
      ...COMPACT,
      "--colors",
      "--play",
      [
        'click:Snyk wait:"metrics                                    C1" wait:"flow …    C1" m wait:Menu click:Providers ' +
          'wait:"Cache count" scroll:down*40@"Cache count"',
        'click:"[7d]" wait:"[10d]" click:"[10d]" wait:"[14d]" click:"[14d]" wait:"[1d]" wait:"Scans older than this" shot:setting esc',
        'later:2d click:Git click:Snyk wait:"2d ago" hover:"2d ago" wait:"Rescan commit." shot:snyk',
        'click:Dashboard wait:"54 events" hover:"09:30" wait:"Rescan commit." shot:dashboard',
      ].join("\n"),
    ],
  },
  {
    name: "colors",
    covers: "the Dashboard and a provider tab with every color named, so a color change shows",
    args: [
      ...WIDE,
      "--colors",
      "--play",
      'j j click:Dashboard wait:"58 events" j wait:"CVE-2024-4068" shot:dashboard tab tab wait:"CI #812" shot:github ' +
        'click:OpenShift wait:"8   8   5" click:64ddc8a enter right wait:"OOMKilling" wait:"No permission to list events" ' +
        "shot:openshift-events",
    ],
  },
];

const here = import.meta.dir;
const repoRoot = join(here, "..", "..");
const goldenDir = join(here, "golden");

/** The screens a golden play keeps, as written by `--update`. */
export const keptScreens = (name: string): string => readFileSync(join(goldenDir, `${name}.txt`), "utf8");

/**
 * Runs one play in its own process, with no latency unless the play sets one (the screens are the same, only sooner).
 * With `templateDir` the world is copied from the template the run made once (its Git repositories and their SHAs),
 * not built again for each play. demo.test.ts builds its world afresh, so the kept end-to-end screens hold for both.
 */
export async function playOnce(
  play: Pick<GoldenPlay, "args">,
  templateDir?: string,
  limitMs = PLAY_LIMIT_MS,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const args = play.args.includes("--latency") ? play.args : ["--latency", "0", ...play.args];
  const child = Bun.spawn([process.execPath, join(here, "run.ts"), ...args], {
    cwd: repoRoot,
    env: templateDir ? { ...process.env, [DEMO_TEMPLATE_ENV]: templateDir } : process.env,
    stdout: "pipe",
    stderr: "pipe",
  });
  // Read as it comes: a play stopped at its limit still shows how far it got.
  const read = async (stream: ReadableStream<Uint8Array>, into: string[]) => {
    const decoder = new TextDecoder();
    for await (const chunk of stream) into.push(decoder.decode(chunk, { stream: true }));
  };
  const stdout: string[] = [];
  const stderr: string[] = [];
  const reading = Promise.all([read(child.stdout, stdout), read(child.stderr, stderr)]);
  let overdue = false;
  let hard: ReturnType<typeof setTimeout> | undefined;
  const limit = setTimeout(() => {
    overdue = true;
    // The launcher passes a signal on to the app; on Windows nothing is passed on, so the whole tree goes at once.
    if (process.platform === "win32") Bun.spawnSync(["taskkill", "/pid", String(child.pid), "/T", "/F"]);
    else {
      child.kill("SIGTERM");
      // A launcher stuck before it could pass the signal on: stopped hard, after the grace it gives the app.
      hard = setTimeout(() => child.kill("SIGKILL"), 10_000);
    }
  }, limitMs);
  const code = await child.exited;
  clearTimeout(limit);
  clearTimeout(hard);
  // An app the launcher couldn't stop may still hold the output open: what came so far is enough.
  await Promise.race([reading, Bun.sleep(1000)]);
  if (overdue) stderr.push(`\nThe play took more than ${limitMs / 1000} s and was stopped.\n`);
  return { code: overdue ? 124 : code, stdout: stdout.join(""), stderr: stderr.join("") };
}

/**
 * The output with the demo's folder masked: it is a new temporary folder each run (and another one on each machine),
 * and the menu shows the repository's path in it.
 */
export function withoutDemoFolder(output: string): string {
  return output.replace(/\S*[\\/]home[\\/]code[\\/](\S+)/g, "<demo folder>/home/code/$1");
}

/** The screens of a play's output, by their `=== shot … ===` titles. */
function screens(output: string): Map<string, string[]> {
  const result = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of output.split("\n")) {
    if (line.startsWith("=== ")) {
      current = [];
      result.set(line, current);
    } else current?.push(line);
  }
  return result;
}

/** Each screen that differs, line by line. Empty when the outputs match. */
export function screenDifferences(kept: string, now: string): string[] {
  const before = screens(kept);
  const after = screens(now);
  const out: string[] = [];
  for (const title of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(title);
    const b = after.get(title);
    if (!a) {
      out.push(`${title} is new`);
      continue;
    }
    if (!b) {
      out.push(`${title} is gone`);
      continue;
    }
    const changed: string[] = [];
    for (let row = 0; row < Math.max(a.length, b.length); row++) {
      if (a[row] === b[row]) continue;
      changed.push(`  line ${row + 1}`, `  - ${a[row] ?? ""}`, `  + ${b[row] ?? ""}`);
    }
    if (changed.length > 0) out.push(title, ...changed);
  }
  return out;
}

/**
 * One play's limit: a play takes seconds, a slow runner's a minute. A play that hangs fails alone, with its output,
 * instead of holding the whole run until the job's limit, which says nothing of which play it was.
 */
const PLAY_LIMIT_MS = 180_000;

async function main(argv: string[]): Promise<number> {
  const update = argv.includes("--update");
  const filters = argv.filter(arg => !arg.startsWith("--"));
  const plays = GOLDEN_PLAYS.filter(play => filters.length === 0 || filters.some(f => play.name.includes(f)));
  if (plays.length === 0) {
    console.error(`No golden play matches ${filters.join(", ")}.`);
    return 2;
  }
  mkdirSync(goldenDir, { recursive: true });
  const templateDir = plays.length > 1 ? createWorldTemplate(FIXED_NOW) : undefined;
  const results = new Map<string, Awaited<ReturnType<typeof playOnce>>>();
  const queue = [...plays];
  // A few at a time: each is a whole app with its own Git repositories.
  const workers = Math.min(plays.length, Math.max(4, Math.min(8, availableParallelism())));
  try {
    await Promise.all(
      Array.from({ length: workers }, async () => {
        for (let play = queue.shift(); play; play = queue.shift())
          results.set(play.name, await playOnce(play, templateDir));
      }),
    );
  } finally {
    if (templateDir) await removeFolder(templateDir);
  }

  let failed = false;
  for (const play of plays) {
    const result = results.get(play.name);
    if (!result) continue;
    const file = join(goldenDir, `${play.name}.txt`);
    if (result.code !== 0) {
      failed = true;
      console.log(`✗ ${play.name}: the play failed (exit ${result.code})\n${result.stdout}${result.stderr}`);
      continue;
    }
    const printed = withoutDemoFolder(result.stdout);
    if (update) {
      writeFileSync(file, printed);
      console.log(`✓ ${play.name}: written`);
      continue;
    }
    if (!existsSync(file)) {
      failed = true;
      console.log(`✗ ${play.name}: no kept screens yet (run with --update)`);
      continue;
    }
    const differences = screenDifferences(readFileSync(file, "utf8"), printed);
    if (differences.length === 0) console.log(`✓ ${play.name}`);
    else {
      failed = true;
      console.log(`✗ ${play.name} (${play.covers})\n${differences.join("\n")}`);
    }
  }
  return failed ? 1 : 0;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
