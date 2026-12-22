import { describe, expect, test } from "bun:test";
import { githubEvents, githubPullEventKind, githubPullEvents } from "../github/events";
import type { GitHubPullRequest, GitHubWorkflowRun } from "../github/types";
import { jenkinsEvents } from "../jenkins/events";
import type { JenkinsRun } from "../jenkins/types";
import { isOpenShiftWarningEvent, openShiftEvents } from "../openshift/events";
import { warningTarget } from "../openshift/warnings";
import { snykEvents } from "../snyk/events";
import {
  type DashboardEvent,
  dashboardFilterWords,
  dashboardRows,
  eventsInWindow,
  eventsSince,
  gitEvents,
  isDashboardProblem,
  keepUnchangedRows,
  markFixed,
  matchesDashboardFilter,
  mergeEvents,
  seenOnLeaving,
} from "./events";

const SHA = "e6209dd7a1b2c3d4e5f60718293a4b5c6d7e8f90";
const HOUR = 3_600_000;
const at = (iso: string) => Date.parse(iso);

const run = (overrides: Partial<GitHubWorkflowRun> = {}): GitHubWorkflowRun => ({
  id: 1,
  name: "CI",
  status: "completed",
  conclusion: "failure",
  headSha: SHA,
  event: "push",
  runNumber: 812,
  updatedAt: "2026-03-02T10:52:00Z",
  url: "https://github.com/demo/shop/actions/runs/1",
  ...overrides,
});

describe("events", () => {
  test("each provider's finished work becomes one event at the time it ended, with its status", () => {
    expect(
      gitEvents("/repo/shop", [{ hash: SHA, time: at("2026-03-02T09:20:00Z"), subject: "feat(api): health" }]),
    ).toEqual([
      {
        id: `/repo/shop:git:${SHA}`,
        app: "/repo/shop",
        source: "git",
        time: at("2026-03-02T09:20:00Z"),
        status: null,
        text: "feat(api): health",
        sha: SHA,
      },
    ]);
    // The same run cached under two commits' snapshots is one event.
    expect(
      githubEvents("/repo/shop", [
        { sha: SHA, runs: [run()] },
        { sha: SHA, runs: [run()] },
      ]),
    ).toEqual([
      expect.objectContaining({ source: "github-actions", status: "fail", text: "CI #812 failed", sha: SHA }),
    ]);
    const jenkins: JenkinsRun = {
      id: "j-412",
      name: "shop",
      status: "completed",
      conclusion: "success",
      headSha: SHA,
      runNumber: 412,
      startedAt: null,
      updatedAt: "2026-03-02T10:41:00Z",
      url: "https://jenkins.example/job/shop/412/",
      jobLabel: "shop",
      jobUrl: "https://jenkins.example/job/shop/",
    };
    expect(jenkinsEvents("/repo/shop", [{ sha: SHA, runs: [jenkins] }])).toEqual([
      expect.objectContaining({ source: "jenkins", status: "pass", text: "shop #412 passed" }),
    ]);
    // A multibranch branch job's build carries the branch; a plain job's leaves it to Git.
    expect(jenkinsEvents("/repo/shop", [{ sha: SHA, runs: [{ ...jenkins, branch: "develop" }] }])[0]?.branch).toBe(
      "develop",
    );
    expect(jenkinsEvents("/repo/shop", [{ sha: SHA, runs: [jenkins] }])[0]).not.toHaveProperty("branch");
    expect(
      openShiftEvents("/repo/shop", [
        {
          sha: SHA,
          builds: [
            {
              id: "Build/shop-api-12",
              name: "shop-api-12",
              namespace: "shop-dev",
              status: "pass",
              imageRefs: [],
              commitSha: SHA,
              updatedAt: "2026-03-02T10:20:00Z",
            },
          ],
        },
      ]),
    ).toEqual([
      expect.objectContaining({ source: "openshift", status: "pass", text: "shop-api #12 passed in shop-dev" }),
    ]);
    // A cancelled build says so, in the neutral status.
    expect(
      openShiftEvents("/repo/shop", [
        {
          sha: SHA,
          builds: [
            {
              id: "Build/shop-api-13",
              name: "shop-api-13",
              namespace: "shop-dev",
              status: "cancelled",
              imageRefs: [],
              commitSha: SHA,
              updatedAt: "2026-03-02T10:20:00Z",
            },
          ],
        },
      ]),
    ).toEqual([expect.objectContaining({ status: "cancelled", text: "shop-api #13 cancelled in shop-dev" })]);
    // One cached as failed before cancelled was a status of its own: its saved object says it was cancelled.
    expect(
      openShiftEvents("/repo/shop", [
        {
          sha: SHA,
          builds: [
            {
              id: "Build/shop-api-14",
              name: "shop-api-14",
              namespace: "shop-dev",
              status: "fail",
              imageRefs: [],
              commitSha: SHA,
              updatedAt: "2026-03-02T10:20:00Z",
              object: { status: { phase: "Cancelled" } },
            },
          ],
        },
      ]),
    ).toEqual([expect.objectContaining({ status: "cancelled", text: "shop-api #14 cancelled in shop-dev" })]);
    // A finished build's own end time, also when the build carries no creation time.
    expect(
      openShiftEvents("/repo/shop", [
        {
          sha: SHA,
          builds: [
            {
              id: "Build/shop-api-13",
              name: "shop-api-13",
              namespace: "shop-dev",
              status: "fail",
              imageRefs: [],
              commitSha: SHA,
              updatedAt: null,
              object: {
                spec: { source: { git: { uri: "https://git.example/shop.git", ref: "refs/heads/develop" } } },
                status: { phase: "Failed", completionTimestamp: "2026-03-02T10:25:00Z" },
              },
            },
          ],
        },
      ]),
    ).toEqual([
      // The build's Git ref is the branch it built.
      expect.objectContaining({
        time: at("2026-03-02T10:25:00Z"),
        text: "shop-api #13 failed in shop-dev",
        branch: "develop",
      }),
    ]);
    const counts = { critical: 1, high: 3, medium: 0, low: 2 };
    expect(snykEvents("/repo/shop", [{ sha: SHA, scannedAt: "2026-03-02T10:30:00Z", counts }])).toEqual([
      expect.objectContaining({
        source: "snyk",
        status: "fail",
        severity: "critical",
        // Every severity, in order, also when none was found: the counts line up from scan to scan.
        text: "scan · 6 vulnerabilities · 1 critical · 3 high · 0 medium · 2 low",
        counts,
      }),
    ]);
    expect(
      snykEvents("/repo/shop", [
        { sha: SHA, scannedAt: "2026-03-02T10:30:00Z", counts: { critical: 0, high: 0, medium: 1, low: 0 } },
      ]),
    ).toEqual([
      expect.objectContaining({
        severity: "medium",
        text: "scan · 1 vulnerability · 0 critical · 0 high · 1 medium · 0 low",
      }),
    ]);
    expect(
      snykEvents("/repo/shop", [
        { sha: SHA, scannedAt: "2026-03-02T10:30:00Z", counts: { critical: 0, high: 0, medium: 0, low: 0 } },
      ]),
    ).toEqual([
      // Like Snyk's own C0 H0 M0 L0: every severity at zero, no mark.
      expect.objectContaining({
        status: "pass",
        severity: null,
        text: "scan · 0 vulnerabilities · 0 critical · 0 high · 0 medium · 0 low",
        counts: { critical: 0, high: 0, medium: 0, low: 0 },
        partial: false,
      }),
    ]);
    // Some projects failed: zero findings is not a clean result, so the scan is partial and not a pass.
    expect(
      snykEvents("/repo/shop", [
        {
          sha: SHA,
          scannedAt: "2026-03-02T10:30:00Z",
          counts: { critical: 0, high: 0, medium: 0, low: 0 },
          partial: true,
          failedProjects: 1,
        },
      ]),
    ).toEqual([expect.objectContaining({ status: "unknown", severity: null, partial: true })]);
  });
});

describe("Snyk scans as problems", () => {
  const scan = (counts: { critical: number; high: number; medium: number; low: number }, partial = false) =>
    snykEvents("/repo/shop", [{ sha: SHA, scannedAt: "2026-03-02T10:30:00Z", counts, partial }])[0] as DashboardEvent;

  test("a scan that found anything, or could not scan everything, is a problem; a clean complete one is not", () => {
    expect(isDashboardProblem(scan({ critical: 1, high: 0, medium: 0, low: 0 }))).toBe(true);
    // Medium and low findings are not a failure, but they want a look: problems first and problems only list them.
    expect(isDashboardProblem(scan({ critical: 0, high: 0, medium: 1, low: 0 }))).toBe(true);
    expect(isDashboardProblem(scan({ critical: 0, high: 0, medium: 0, low: 2 }))).toBe(true);
    // Incomplete, its `?`: zero findings is not a clean result.
    expect(isDashboardProblem(scan({ critical: 0, high: 0, medium: 0, low: 0 }, true))).toBe(true);
    expect(isDashboardProblem(scan({ critical: 0, high: 0, medium: 0, low: 0 }))).toBe(false);
  });
});

describe("open problems: a failure a later run of the same thing on its branch passed", () => {
  const APP = "/repo/shop";
  const ci = (id: number, runNumber: number, minute: number, conclusion: string | null, overrides = {}) =>
    githubEvents(APP, [
      {
        sha: SHA,
        runs: [
          run({
            id,
            runNumber,
            conclusion,
            status: conclusion === null ? "in_progress" : "completed",
            headBranch: "main",
            updatedAt: `2026-03-02T10:${String(minute).padStart(2, "0")}:00Z`,
            ...overrides,
          }),
        ],
      },
    ])[0] as DashboardEvent;
  const NOW = at("2026-03-02T12:00:00Z");
  const fixedBy = (events: DashboardEvent[]) => markFixed(events, NOW).map(event => event.fixedBy);

  test("a later pass of the same workflow on the same branch fixes it: muted with what fixed it, no problem", () => {
    const marked = markFixed([ci(1, 812, 10, "failure"), ci(2, 813, 20, "success")], NOW);
    expect(marked.map(event => event.fixedBy)).toEqual(["#813", undefined]);
    expect(isDashboardProblem(marked[0] as DashboardEvent)).toBe(false);
    // Two failures before the pass: both fixed by it. One after it stays open.
    expect(
      fixedBy([
        ci(1, 811, 5, "failure"),
        ci(2, 812, 10, "failure"),
        ci(3, 813, 20, "success"),
        ci(4, 814, 30, "failure"),
      ]),
    ).toEqual(["#813", "#813", undefined, undefined]);
  });

  test("an older commit's pass after the tip's failure fixes nothing, also when a run of the group has no place", () => {
    // #40 reruns the tip's parent and passes after the tip's #41 failed. #39 failed on a commit off the branch's line
    // (amended), so the group is in time order: #40 came after it and fixes it.
    const offLine = { ...ci(1, 39, 5, "failure"), depth: undefined };
    const tip = { ...ci(2, 41, 10, "failure"), depth: 0 };
    const parent = { ...ci(3, 40, 13, "success"), depth: 1 };
    expect(fixedBy([offLine, tip, parent])).toEqual(["#40", undefined, undefined]);
  });

  test("a cancelled, queued or running run Git didn't place keeps the group in its commits' order", () => {
    // The parent's #40 failed after the tip's #41 passed: #41 is on the newer commit and fixes it.
    const parent = { ...ci(1, 40, 13, "failure"), depth: 1 };
    const tip = { ...ci(2, 41, 10, "success"), depth: 0 };
    expect(fixedBy([parent, tip])).toEqual(["#41", undefined]);
    for (const offLine of [ci(3, 39, 5, "cancelled"), ci(3, 42, 15, null), ci(3, 42, 15, null, { status: "queued" })])
      expect(fixedBy([parent, tip, { ...offLine, depth: undefined }])).toEqual(["#41", undefined, undefined]);
  });

  test("a pass ending in the same second as a failure doesn't fix it", () => {
    // GitHub lists the newer run first; both end at 10:20.
    const failed = { ...ci(2, 813, 20, "failure"), depth: 0 };
    const passed = { ...ci(1, 812, 20, "success"), depth: 0 };
    expect(fixedBy([failed, passed])).toEqual([undefined, undefined]);
    expect(fixedBy([failed, passed].map(event => ({ ...event, depth: undefined })))).toEqual([undefined, undefined]);
  });

  test("another workflow, another branch, or a pass before it fixes nothing", () => {
    expect(fixedBy([ci(1, 812, 10, "failure"), ci(2, 9, 20, "success", { name: "Deploy" })])).toEqual([
      undefined,
      undefined,
    ]);
    expect(fixedBy([ci(1, 812, 10, "failure"), ci(2, 813, 20, "success", { headBranch: "dev" })])).toEqual([
      undefined,
      undefined,
    ]);
    expect(fixedBy([ci(1, 812, 20, "failure"), ci(2, 813, 10, "success")])).toEqual([undefined, undefined]);
  });

  test("two workflows with one name are told apart by their id; a run cached before it, by its name while one has it", () => {
    const fixed = (runs: GitHubWorkflowRun[]) =>
      Object.fromEntries(markFixed(githubEvents(APP, [{ sha: SHA, runs }]), NOW).map(e => [e.label, e.fixedBy]));
    const r = (id: number, runNumber: number, minute: number, conclusion: string, workflowId?: number) =>
      run({
        id,
        runNumber,
        conclusion,
        status: "completed",
        headBranch: "main",
        updatedAt: `2026-03-02T10:${minute}:00Z`,
        ...(workflowId === undefined ? {} : { workflowId }),
      });
    // A docs workflow named CI as well passes: the tests' failure stays.
    expect(fixed([r(1, 24, 10, "failure", 100), r(2, 7, 20, "success", 200)])).toEqual({
      "#24": undefined,
      "#7": undefined,
    });
    expect(fixed([r(1, 24, 10, "failure", 100), r(2, 25, 20, "success", 100)])).toEqual({
      "#24": "#25",
      "#25": undefined,
    });
    // Cached before codepulse read the id: its name is enough while one workflow has it.
    expect(fixed([r(1, 24, 10, "failure"), r(2, 25, 20, "success", 100)])).toEqual({ "#24": "#25", "#25": undefined });
    // With two, which one it was isn't known: it stays open.
    expect(fixed([r(1, 24, 10, "failure"), r(2, 7, 20, "success", 200), r(3, 25, 30, "success", 100)])).toEqual({
      "#24": undefined,
      "#7": undefined,
      "#25": undefined,
    });
    // A workflow named `100`, cached without its id, is not the one whose id is 100.
    const named100 = (id: number, runNumber: number, minute: number, conclusion: string, workflowId?: number) => ({
      ...r(id, runNumber, minute, conclusion, workflowId),
      name: workflowId === undefined ? "100" : "Tests",
    });
    expect(fixed([named100(1, 24, 10, "failure"), named100(2, 25, 20, "success", 100)])).toEqual({
      "#24": undefined,
      "#25": undefined,
    });
  });

  test("a cancelled, queued or running run fixes nothing", () => {
    expect(fixedBy([ci(1, 812, 10, "failure"), ci(2, 813, 20, "cancelled")])).toEqual([undefined, undefined]);
    expect(fixedBy([ci(1, 812, 10, "failure"), ci(2, 813, 20, null)])).toEqual([undefined, undefined]);
    expect(fixedBy([ci(1, 812, 10, "failure"), ci(2, 813, 20, null, { status: "queued" })])).toEqual([
      undefined,
      undefined,
    ]);
  });

  test("Jenkins: a later pass of the same job; OpenShift: of the same BuildConfig in the same namespace", () => {
    const build = (id: string, runNumber: number, minute: number, conclusion: string) =>
      jenkinsEvents(APP, [
        {
          sha: SHA,
          runs: [
            {
              id,
              name: "main",
              status: "completed",
              conclusion,
              headSha: SHA,
              runNumber,
              updatedAt: `2026-03-02T10:${minute}:00Z`,
              startedAt: null,
              url: `https://ci.example.com/job/shop/job/main/${runNumber}/`,
              jobLabel: "main",
              jobUrl: "https://ci.example.com/job/shop/job/main/",
              branch: "main",
            } as unknown as JenkinsRun,
          ],
        },
      ])[0] as DashboardEvent;
    expect(fixedBy([build("a", 41, 10, "failure"), build("b", 42, 20, "success")])).toEqual(["#42", undefined]);
  });

  test("Snyk: only a later clean scan, whole and fresh, fixes the findings of one before it", () => {
    const scan = (sha: string, minute: number, counts: { critical: number; high: number }, partial = false) =>
      ({
        ...(snykEvents(
          APP,
          [{ sha, scannedAt: `2026-03-02T10:${minute}:00Z`, counts: { ...counts, medium: 0, low: 0 }, partial }],
          7,
        )[0] as DashboardEvent),
        branch: "main",
      }) as DashboardEvent;
    const found = scan("a".repeat(40), 10, { critical: 1, high: 0 });
    const clean = scan("b".repeat(40), 20, { critical: 0, high: 0 });
    expect(fixedBy([found, clean])).toEqual(["bbbbbbb", undefined]);
    expect(fixedBy([found, scan("b".repeat(40), 20, { critical: 0, high: 0 }, true)])).toEqual([undefined, undefined]);
    // An older commit scanned later, clean: it came before the tip on the branch, so the tip's findings stay.
    const tip = { ...found, depth: 0 };
    const older = { ...clean, depth: 3 };
    expect(fixedBy([tip, older])).toEqual([undefined, undefined]);
    // A newer commit's clean scan fixes an older one's findings, whenever each was scanned.
    expect(
      fixedBy([
        { ...found, depth: 2, time: clean.time + HOUR },
        { ...clean, depth: 0 },
      ]),
    ).toEqual(["bbbbbbb", undefined]);
    // A run Git didn't place (newer than the read) puts the group in time order: no cycle between the two orders.
    const newer = { ...clean, id: "newer", time: clean.time + 2 * HOUR };
    expect(fixedBy([{ ...found, depth: 0 }, { ...clean, depth: 3, time: clean.time + HOUR }, newer])).toEqual([
      "bbbbbbb",
      undefined,
      undefined,
    ]);
    // A clean scan past Stale after doesn't say what is known today.
    expect(markFixed([found, clean], at("2026-03-12T12:00:00Z")).map(event => event.fixedBy)).toEqual([
      undefined,
      undefined,
    ]);
  });
});

describe("OpenShift warnings", () => {
  const warning = {
    id: "event-backoff",
    namespace: "shop-test",
    kind: "Pod",
    name: "shop-api-7d9f8-x2k4q",
    uid: "pod-uid",
    reason: "BackOff",
    message: "Back-off restarting failed container api in pod shop-api-7d9f8-x2k4q",
    count: 61,
    firstSeen: "2026-03-02T09:00:00Z",
    lastSeen: "2026-03-02T09:30:00Z",
  };

  test("a saved warning is one event at the time it was first seen, so repeating never moves it", () => {
    const events = openShiftEvents("/repo/shop", [
      { sha: SHA, builds: [], warnings: [warning, { ...warning, id: "event-once", reason: "OOMKilling", count: 1 }] },
    ]);
    expect(events.map(event => [event.text, event.time, event.sha])).toEqual([
      ["BackOff · pod shop-api-7d9f8-x2k4q in shop-test · 61 times", at("2026-03-02T09:00:00Z"), SHA],
      ["OOMKilling · pod shop-api-7d9f8-x2k4q in shop-test", at("2026-03-02T09:00:00Z"), SHA],
    ]);
    // A warning, not how something ended: neutral, never a failure. Its mark is OpenShift's own `!`.
    expect(events[0]?.status).toBe("unknown");
    // Not how something ended, but a problem: the mode `problems first` lists it with the failures.
    expect(events[0]?.warning).toBe(true);
    expect(isDashboardProblem(events[0] as DashboardEvent)).toBe(true);
    expect(isOpenShiftWarningEvent(events[0] as DashboardEvent)).toBe(true);
    expect(events[0]?.facts).toEqual([
      { label: "Namespace", value: "shop-test" },
      { label: "Resource", value: "Pod shop-api-7d9f8-x2k4q" },
      { label: "Reason", value: "BackOff" },
      { label: "Message", value: "Back-off restarting failed container api in pod shop-api-7d9f8-x2k4q" },
      { label: "Times", value: "61" },
      { label: "Repeated for", value: "30m 00s" },
    ]);
    // Its details open on the Events tab, marking its own row: its reason and the pod by uid.
    expect([events[0]?.tab, events[0]?.entry]).toEqual(["openshift-events", warningTarget(warning)]);
  });

  test("one warning saved with two commits is one event; one without a time is left out", () => {
    const events = openShiftEvents("/repo/shop", [
      { sha: SHA, builds: [], warnings: [warning] },
      {
        sha: "b".repeat(40),
        builds: [],
        warnings: [warning, { ...warning, id: "no-time", firstSeen: null, lastSeen: null }],
      },
    ]);
    expect(events.map(event => event.id)).toEqual([`/repo/shop:openshift:warning:shop-test/event-backoff`]);
  });

  test("of one warning saved with two commits, the newest copy shows, with the same commit whatever the order", () => {
    const older = {
      sha: "b".repeat(40),
      builds: [],
      warnings: [{ ...warning, count: 1, lastSeen: warning.firstSeen }],
    };
    const newer = { sha: SHA, builds: [], warnings: [warning] };
    for (const entries of [
      [older, newer],
      [newer, older],
    ]) {
      const [event] = openShiftEvents("/repo/shop", entries);
      expect([event?.text, event?.sha]).toEqual(["BackOff · pod shop-api-7d9f8-x2k4q in shop-test · 61 times", SHA]);
    }
    // The same copy in both: the same commit either way.
    const twice = [newer, { ...newer, sha: "b".repeat(40) }];
    expect(openShiftEvents("/repo/shop", twice)[0]?.sha).toBe(openShiftEvents("/repo/shop", twice.reverse())[0]?.sha);
  });

  test("a build's event is not a warning", () => {
    const [build] = openShiftEvents("/repo/shop", [
      {
        sha: SHA,
        builds: [
          {
            id: "Build/shop-api-13",
            name: "shop-api-13",
            namespace: "shop-dev",
            status: "pass",
            imageRefs: [],
            commitSha: SHA,
            updatedAt: "2026-03-02T10:20:00Z",
          },
        ],
      },
    ]);
    expect(isOpenShiftWarningEvent(build as DashboardEvent)).toBe(false);
    expect(build?.warning).toBeUndefined();
  });

  test("a build made again under its old name is an event of its own, whichever commit is read first", () => {
    const build = (sha: string, uid: string, status: "pass" | "fail", updatedAt: string) => ({
      sha,
      builds: [
        {
          id: "Build:shop-dev:shop-api-1",
          name: "shop-api-1",
          namespace: "shop-dev",
          uid,
          status,
          imageRefs: [],
          commitSha: sha,
          updatedAt,
        },
      ],
    });
    const events = openShiftEvents("/repo/shop", [
      build(SHA, "old", "pass", "2026-03-01T10:00:00Z"),
      build("b".repeat(40), "new", "fail", "2026-03-02T10:00:00Z"),
    ]);
    expect(events.map(event => [event.sha, event.status])).toEqual([
      [SHA, "pass"],
      ["b".repeat(40), "fail"],
    ]);
  });
});

describe("event details", () => {
  test("each event carries what its side panel shows, and its page when it has one", () => {
    const [github] = githubEvents("/repo/shop", [
      { sha: SHA, runs: [run({ startedAt: "2026-03-02T10:41:00Z", updatedAt: "2026-03-02T10:52:30Z" })] },
    ]);
    expect(github?.url).toBe("https://github.com/demo/shop/actions/runs/1");
    expect(github?.facts).toEqual([
      { label: "Workflow", value: "CI" },
      { label: "Run", value: "#812" },
      { label: "Trigger", value: "push" },
      { label: "Duration", value: "11m 30s" },
    ]);
    const [failed] = openShiftEvents("/repo/shop", [
      {
        sha: SHA,
        builds: [
          {
            id: "Build/shop-api-41",
            name: "shop-api-41",
            namespace: "shop-dev",
            status: "fail",
            imageRefs: [],
            commitSha: SHA,
            updatedAt: "2026-03-02T10:19:00Z",
            object: {
              status: {
                completionTimestamp: "2026-03-02T10:25:00Z",
                reason: "DockerBuildFailed",
                message: "Docker build strategy has failed.",
              },
            },
          },
        ],
      },
    ]);
    expect(failed?.url).toBeUndefined();
    expect(failed?.facts).toEqual([
      { label: "Namespace", value: "shop-dev" },
      { label: "Build", value: "shop-api-41" },
      { label: "Reason", value: "DockerBuildFailed: Docker build strategy has failed." },
      { label: "Duration", value: "6m 00s" },
    ]);
    const [scan] = snykEvents("/repo/shop", [
      {
        sha: SHA,
        scannedAt: "2026-03-02T10:30:00Z",
        counts: { critical: 1, high: 3, medium: 0, low: 2 },
        partial: true,
        failedProjects: 1,
      },
    ]);
    expect(scan?.facts).toEqual([
      { label: "Vulnerabilities", value: "6 (1 critical, 3 high, 0 medium, 2 low)" },
      { label: "Partial", value: "1 project could not be scanned" },
    ]);
  });
});

describe("dashboardRows", () => {
  const event = (app: string, minute: number, source: DashboardEvent["source"] = "git"): DashboardEvent => ({
    id: `${app}:${source}:${minute}`,
    app,
    source,
    time: at("2026-03-02T10:00:00Z") + minute * 60_000,
    status: null,
    text: `${source} at ${minute}`,
    sha: SHA,
  });

  const ids = (rows: ReturnType<typeof dashboardRows>) =>
    rows.map(row =>
      row.kind === "event"
        ? row.event.id
        : row.kind === "seen"
          ? `seen ${new Date(row.time).toISOString().slice(11, 16)}`
          : `date ${new Date(row.time).toISOString().slice(0, 10)}`,
    );

  test("a line under what came in since the Dashboard was last left: above the day an older event starts", () => {
    const yesterday = { ...event("shop", 0), id: "yesterday", time: at("2026-03-01T15:00:00Z") };
    const events = [event("shop", 52), event("shop", 12), event("shop", -40), yesterday];
    const rows = (seenAt: number | null, problemsFirst = false) =>
      ids(
        dashboardRows(events, {
          utcOffset: () => 0,
          seen: seenAt === null ? null : { newest: seenAt, left: seenAt },
          problemsFirst,
        }),
      );
    expect(rows(at("2026-03-02T10:30:00Z"))).toEqual([
      "date 2026-03-02",
      "shop:git:52",
      "seen 10:30",
      "shop:git:12",
      "shop:git:-40",
      "date 2026-03-01",
      "yesterday",
    ]);
    // Left yesterday evening: today's events are all newer, the line goes above yesterday's date.
    expect(rows(at("2026-03-01T20:00:00Z")).slice(3)).toEqual([
      "shop:git:-40",
      "seen 20:00",
      "date 2026-03-01",
      "yesterday",
    ]);
    // Every event newer: the line at the end. None newer, never left, or problems first: no line.
    expect(rows(at("2026-02-28T20:00:00Z")).at(-1)).toBe("seen 20:00");
    for (const none of [rows(at("2026-03-02T11:00:00Z")), rows(null), rows(at("2026-03-02T10:30:00Z"), true)])
      expect(none.some(id => id.startsWith("seen"))).toBe(false);
  });

  test("what came in since: how many events are newer, and how many of them failed", () => {
    const failed = { ...event("shop", 30), id: "failed", status: "fail" as const };
    const events = [event("shop", 52), failed, event("shop", -40)];
    const time = at("2026-03-02T10:00:00Z");
    const now = at("2026-03-02T11:00:00Z");
    expect(eventsSince(events, { newest: time, left: time }, now)).toEqual({ count: 2, failed: 1 });
    expect(eventsSince(events, null, now)).toEqual({ count: 0, failed: 0 });
  });

  test("new is newer than the newest event shown on leaving, not than the leaving: one read after it still counts", () => {
    // Shown: an event at 09:40. Left at 09:50. The refresh after it reads a build that failed at 09:49.
    const shown = { ...event("shop", 0), id: "shown", time: at("2026-03-02T09:40:00Z") };
    const late = { ...event("shop", 0), id: "late", status: "fail" as const, time: at("2026-03-02T09:49:00Z") };
    const seen = seenOnLeaving([shown], at("2026-03-02T09:50:00Z"));
    expect(seen).toEqual({ newest: shown.time, left: at("2026-03-02T09:50:00Z") });
    expect(eventsSince([late, shown], seen, at("2026-03-02T10:00:00Z"))).toEqual({ count: 1, failed: 1 });
    // The line says when it was left, under the late one.
    expect(ids(dashboardRows([late, shown], { utcOffset: () => 0, seen }))).toEqual([
      "date 2026-03-02",
      "late",
      "seen 09:50",
      "shown",
    ]);
    // Nothing shown: the newest saved before stays, and without one nothing is saved.
    const later = at("2026-03-02T11:00:00Z");
    expect(seenOnLeaving([], later, seen)).toEqual({ newest: shown.time, left: later });
    expect(seenOnLeaving([], later)).toBeNull();
    // Shown only older than the newest saved before (a filter, problems only): it doesn't go back.
    expect(seenOnLeaving([{ ...shown, time: shown.time - 60_000 }], later, seen)).toEqual({
      newest: shown.time,
      left: later,
    });
  });

  test("a time from a clock far ahead (a commit made on another machine) isn't saved as the newest seen", () => {
    const left = at("2026-03-02T10:00:00Z");
    const ahead = { ...event("shop", 0), id: "ahead", time: at("2026-03-03T10:00:00Z") };
    const slightly = { ...event("shop", 0), id: "slightly", time: at("2026-03-02T10:02:00Z") };
    expect(seenOnLeaving([ahead], left)).toEqual({ newest: left, left });
    // A server's clock a little ahead is kept, and one saved before from a clock far ahead goes.
    expect(seenOnLeaving([slightly], left)).toEqual({ newest: slightly.time, left });
    expect(seenOnLeaving([], left, { newest: ahead.time, left: ahead.time })).toEqual({ newest: left, left });
    // A real event after it is new again.
    const real = { ...event("shop", 0), id: "real", time: at("2026-03-02T10:30:00Z") };
    expect(eventsSince([real], seenOnLeaving([ahead], left), real.time)).toEqual({ count: 1, failed: 0 });
  });

  test("a time from a clock far ahead doesn't move the newest seen past a real one: a failure read later is new", () => {
    // Shown: a run at 09:00 and a commit dated tomorrow. Left at 10:00. The refresh after it reads a failure at 09:55.
    const left = at("2026-03-02T10:00:00Z");
    const shown = { ...event("shop", 0), id: "shown", time: at("2026-03-02T09:00:00Z") };
    const ahead = { ...event("shop", 0), id: "ahead", time: at("2026-03-03T10:00:00Z") };
    const late = { ...event("shop", 0), id: "late", status: "fail" as const, time: at("2026-03-02T09:55:00Z") };
    const seen = seenOnLeaving([shown, ahead], left);
    expect(seen).toEqual({ newest: shown.time, left });
    expect(eventsSince([ahead, late, shown], seen, at("2026-03-02T11:00:00Z"))).toEqual({ count: 1, failed: 1 });
    // One saved before from a clock far ahead doesn't either.
    expect(seenOnLeaving([shown], left, { newest: ahead.time, left: ahead.time })).toEqual({
      newest: shown.time,
      left,
    });
  });

  test("an event from a clock far ahead isn't new on each visit until its time: only one really newer is", () => {
    const left = at("2026-03-02T10:00:00Z");
    const ahead = { ...event("shop", 0), id: "ahead", time: at("2026-03-03T10:00:00Z") };
    const old = { ...event("shop", 0), id: "old", time: at("2026-03-02T09:00:00Z") };
    const seen = seenOnLeaving([ahead, old], left);
    const now = at("2026-03-02T11:00:00Z");
    const real = { ...event("shop", 0), id: "real", time: at("2026-03-02T10:30:00Z") };
    expect(eventsSince([ahead, old], seen, now)).toEqual({ count: 0, failed: 0 });
    expect(eventsSince([ahead, real, old], seen, now)).toEqual({ count: 1, failed: 0 });
    // It sorts where it sorts; the line goes under the real one.
    const rows = (events: DashboardEvent[]) => ids(dashboardRows(events, { utcOffset: () => 0, seen, now }));
    expect(rows([ahead, old]).some(id => id.startsWith("seen"))).toBe(false);
    expect(rows([ahead, real, old])).toEqual([
      "date 2026-03-03",
      "ahead",
      "date 2026-03-02",
      "real",
      "seen 10:00",
      "old",
    ]);
    // Once its time is near, it is new as any other.
    expect(eventsSince([ahead, old], seen, ahead.time)).toEqual({ count: 1, failed: 0 });
  });

  test("newest first, a date row where a day starts, and nothing else between the events of a day", () => {
    const yesterday = { ...event("shop", 0), id: "yesterday", time: at("2026-03-01T15:00:00Z") };
    const rows = dashboardRows([event("shop", -40), yesterday, event("shop", 52), event("shop", 12)], {
      utcOffset: () => 0,
    });
    expect(ids(rows)).toEqual([
      "date 2026-03-02",
      "shop:git:52",
      "shop:git:12",
      "shop:git:-40",
      "date 2026-03-01",
      "yesterday",
    ]);
  });

  test("a day follows the local clock: 23:30 UTC is the next day two hours east", () => {
    const late = { ...event("shop", 0), id: "late", time: at("2026-03-01T23:30:00Z") };
    const early = { ...event("shop", 0), id: "early", time: at("2026-03-01T21:00:00Z") };
    expect(ids(dashboardRows([late, early], { utcOffset: () => 2 * HOUR }))).toEqual([
      "date 2026-03-01",
      "late",
      "date 2026-03-01",
      "early",
    ]);
  });

  test("problems first: in each day the failed, warning and running events come first, newest first, then the rest", () => {
    const failed = { ...event("shop", 10, "jenkins"), id: "failed", status: "fail" as const };
    const running = { ...event("shop", 30, "github"), id: "running", status: "running" as const };
    const warning = { ...event("shop", 5, "openshift"), id: "warning", status: "unknown" as const, warning: true };
    const passed = { ...event("shop", 40, "github"), id: "passed", status: "pass" as const };
    const yesterdayFailed = { ...failed, id: "yesterday failed", time: at("2026-03-01T15:00:00Z") };
    const yesterdayCommit = { ...event("shop", 0), id: "yesterday commit", time: at("2026-03-01T16:00:00Z") };
    const events = [passed, failed, running, warning, event("shop", 50), yesterdayFailed, yesterdayCommit];
    expect(ids(dashboardRows(events, { utcOffset: () => 0, problemsFirst: true }))).toEqual([
      "date 2026-03-02",
      "running",
      "failed",
      "warning",
      "shop:git:50",
      "passed",
      "date 2026-03-01",
      "yesterday failed",
      "yesterday commit",
    ]);
  });

  test("a problem is a failure, a warning or something still running; what passed, is queued, was cancelled or is a commit is not", () => {
    const of = (status: DashboardEvent["status"], warning?: boolean) => ({
      ...event("shop", 0),
      status,
      ...(warning ? { warning } : {}),
    });
    expect(isDashboardProblem(of("fail"))).toBe(true);
    expect(isDashboardProblem(of("running"))).toBe(true);
    expect(isDashboardProblem(of("unknown", true))).toBe(true);
    for (const status of ["pass", "queued", "cancelled", "skipped", "unknown", null] as const)
      expect(isDashboardProblem(of(status))).toBe(false);
  });

  test("a run GitHub hasn't started yet is queued, not running: no problem until it runs", () => {
    for (const status of ["queued", "waiting", "requested", "pending"]) {
      const [queued] = githubEvents("/repo/shop", [{ sha: SHA, runs: [run({ status, conclusion: null })] }]);
      expect(queued).toMatchObject({ status: "queued", text: "CI #812 queued" });
      expect(queued && isDashboardProblem(queued)).toBe(false);
    }
    const [running] = githubEvents("/repo/shop", [
      { sha: SHA, runs: [run({ status: "in_progress", conclusion: null })] },
    ]);
    expect(running).toMatchObject({ status: "running", text: "CI #812 running" });
  });
});

describe("keepUnchangedRows", () => {
  const event = (id: string, minute: number, text = `commit ${id}`): DashboardEvent => ({
    id,
    app: "shop",
    source: "git",
    time: at("2026-03-02T10:00:00Z") + minute * 60_000,
    status: null,
    text,
    sha: SHA,
  });
  const rows = (events: DashboardEvent[]) => dashboardRows(events, { utcOffset: () => 0 });

  test("a row read again unchanged is the same row, so a list keyed by row keeps it mounted", () => {
    const before = rows([event("a", 50), event("b", 40), event("c", -30)]);
    // Read again: new objects, the same content, and one event changed.
    const after = keepUnchangedRows(
      before,
      rows([event("a", 50), event("b", 40, "commit b, amended"), event("c", -30)]),
    );
    expect(after.map(row => row.kind)).toEqual(["date", "event", "event", "event"]);
    // A date row is drawn again: its label depends on the clock.
    expect(after[0]).not.toBe(before[0]);
    expect(after[1]).toBe(before[1]);
    expect(after[2]).not.toBe(before[2]);
    expect(after[2]?.kind === "event" && after[2].event.text).toBe("commit b, amended");
    expect(after[3]).toBe(before[3]);
  });

  test("a new event is a new row; one that only moved keeps its row", () => {
    const before = rows([event("a", 50), event("b", -30)]);
    const after = keepUnchangedRows(before, rows([event("new", 55), event("a", 50), event("b", -30)]));
    expect(after.map(row => (row.kind === "event" ? row.event.id : row.kind))).toEqual(["date", "new", "a", "b"]);
    expect(after[2]).toBe(before[1]);
    expect(after[3]).toBe(before[2]);
  });
});

describe("GitHub pull requests", () => {
  const pr = (overrides: Partial<GitHubPullRequest> = {}): GitHubPullRequest => ({
    number: 123,
    state: "open",
    title: "feat(payments): retry",
    url: "https://github.com/o/r/pull/123",
    draft: false,
    author: "mei",
    headSha: SHA,
    headRef: "feature/retry",
    baseRef: "main",
    baseSha: "",
    createdAt: "2026-03-01T09:00:00Z",
    updatedAt: "2026-03-02T09:00:00Z",
    closedAt: null,
    ...overrides,
  });

  test("each is opened at its creation, and merged or closed at its end, on its branch's commit", () => {
    const events = githubPullEvents("/repo/shop", [
      pr(),
      pr({ number: 118, state: "merged", closedAt: "2026-03-02T08:00:00Z" }),
      pr({ number: 117, state: "closed", closedAt: "2026-03-02T07:00:00Z", createdAt: "" }),
      pr({ number: 119, draft: true }),
    ]);
    expect(events.map(event => [event.text, event.time, event.status])).toEqual([
      ["PR #123 opened · feat(payments): retry", at("2026-03-01T09:00:00Z"), "unknown"],
      ["PR #118 opened · feat(payments): retry", at("2026-03-01T09:00:00Z"), "unknown"],
      ["PR #118 merged · feat(payments): retry", at("2026-03-02T08:00:00Z"), "pass"],
      // No creation time: only its end.
      ["PR #117 closed · feat(payments): retry", at("2026-03-02T07:00:00Z"), "cancelled"],
      // A draft's opening: not ready for review, its mark muted.
      ["PR #119 opened · feat(payments): retry", at("2026-03-01T09:00:00Z"), "skipped"],
    ]);
    expect(events[2]).toMatchObject({
      sha: SHA,
      branch: "feature/retry",
      url: "https://github.com/o/r/pull/123",
      tab: "github-pulls",
      entry: "118",
    });
    expect(events.map(githubPullEventKind)).toEqual(["opened", "opened", "merged", "closed", "opened"]);
    expect(githubPullEventKind({ ...events[0], id: "/repo/shop:github-actions:7" } as DashboardEvent)).toBeNull();
  });
});

describe("the Dashboard's filter", () => {
  const event: DashboardEvent = {
    id: "/repo/shop:github-actions:7",
    app: "/repo/shop",
    source: "github-actions",
    time: at("2026-03-02T09:20:00Z"),
    status: "fail",
    text: "CI #812 failed",
    branch: "feature/payments",
    sha: SHA,
  };
  const matches = (filter: string) => matchesDashboardFilter(event, dashboardFilterWords(filter), "GitHub");

  test("every word, in any case, in the provider's name, the branch, what happened or the commit", () => {
    expect(dashboardFilterWords("  GitHub   FAIL ")).toEqual(["github", "fail"]);
    expect(matches("")).toBe(true);
    expect(matches("github fail")).toBe(true);
    expect(matches("PAYMENTS")).toBe(true);
    expect(matches("#812")).toBe(true);
    expect(matches(SHA.slice(0, 7))).toBe(true);
    // One word missing leaves it out.
    expect(matches("github passed")).toBe(false);
    expect(matches("jenkins")).toBe(false);
  });

  test("a word doesn't match across two fields", () => {
    // "GitHub" then "feature": not the word "hubfeature".
    expect(matches("hubfeature")).toBe(false);
  });
});

describe("mergeEvents", () => {
  const event = (id: string, time: number, more: Partial<DashboardEvent> = {}): DashboardEvent => ({
    id,
    app: "/repo/shop",
    source: "github",
    time,
    status: "fail",
    text: `run ${id}`,
    sha: SHA,
    ...more,
  });

  test("nothing held, or nothing newer: the read list itself, so nothing after it runs again", () => {
    const read = [event("a", 2 * HOUR), event("b", HOUR)];
    expect(mergeEvents(read, [], 0)).toBe(read);
    expect(mergeEvents(read, [event("a", HOUR)], 0)).toBe(read);
    expect(mergeEvents(read, [event("a", 2 * HOUR)], 0)).toBe(read);
    expect(mergeEvents(read, [event("c", HOUR)], 2 * HOUR)).toBe(read);
  });

  test("the newer copy of an id wins, and the list stays newest first", () => {
    const read = [event("a", 3 * HOUR), event("b", HOUR)];
    const merged = mergeEvents(read, [event("b", 4 * HOUR, { status: "pass" }), event("c", 2 * HOUR)], 0);
    expect(merged.map(e => [e.id, e.status])).toEqual([
      ["b", "pass"],
      ["a", "fail"],
      ["c", "fail"],
    ]);
  });

  test("at the same time the provider's copy wins when it changed: its text or its commit", () => {
    const read = [event("w", HOUR, { text: "BackOff · 3 times" })];
    expect(mergeEvents(read, [event("w", HOUR, { text: "BackOff · 61 times" })], 0)[0]?.text).toBe(
      "BackOff · 61 times",
    );
  });

  test("a held event without a branch takes its id's on the same commit, else its commit's, and the read depth", () => {
    const other = "b".repeat(40);
    const read = [
      event("run", HOUR, { branch: "feature/pay", depth: 2 }),
      event("scan", HOUR, { sha: other, branch: "main", depth: 0 }),
    ];
    const merged = mergeEvents(read, [event("run", 2 * HOUR), event("new", 3 * HOUR, { sha: other })], 0);
    const byId = new Map(merged.map(e => [e.id, e]));
    expect(byId.get("run")).toMatchObject({ branch: "feature/pay", depth: 2 });
    expect(byId.get("new")).toMatchObject({ branch: "main", depth: 0 });
    // Its id moved to another commit: the branch it had there is not its own any more.
    const moved = mergeEvents(read, [event("run", 4 * HOUR, { sha: "c".repeat(40) })], 0);
    expect(moved.find(e => e.id === "run")?.branch).toBeUndefined();
  });
});

describe("eventsInWindow", () => {
  const event = (id: string, time: number, more: Partial<DashboardEvent> = {}): DashboardEvent => ({
    id,
    app: "/repo/shop",
    source: "github",
    time,
    status: "fail",
    text: `run ${id}`,
    sha: SHA,
    ...more,
  });

  test("all in the window and shown: the read list itself", () => {
    const read = [event("a", 3 * HOUR), event("b", 2 * HOUR)];
    expect(eventsInWindow(read, HOUR, 4 * HOUR)).toBe(read);
    expect(eventsInWindow(read, HOUR, 4 * HOUR, new Set(["github"]))).toBe(read);
  });

  test("an event older than the window leaves, as does one of a provider not shown", () => {
    const read = [event("new", 3 * HOUR), event("old", HOUR), event("snyk", 3 * HOUR, { source: "snyk" })];
    expect(eventsInWindow(read, 2 * HOUR, 4 * HOUR, new Set(["github"])).map(e => e.id)).toEqual(["new"]);
  });

  test("a stale scan of a branch's tip stays older than the window, one not yet stale or off a tip leaves", () => {
    const scan = (id: string, more: Partial<DashboardEvent>) => event(id, HOUR, { source: "snyk", ...more });
    const read = [
      scan("tip", { onBranchTip: true, staleAt: 2 * HOUR }),
      scan("fresh", { onBranchTip: true, staleAt: 5 * HOUR }),
      scan("off", { staleAt: 2 * HOUR }),
    ];
    expect(eventsInWindow(read, 3 * HOUR, 4 * HOUR).map(e => e.id)).toEqual(["tip"]);
  });
});
