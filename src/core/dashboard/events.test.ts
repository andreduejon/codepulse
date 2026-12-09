import { describe, expect, test } from "bun:test";
import { githubEvents, githubPullEventKind, githubPullEvents } from "../github/events";
import type { GitHubPullRequest, GitHubWorkflowRun } from "../github/types";
import { jenkinsEvents } from "../jenkins/events";
import type { JenkinsRun } from "../jenkins/types";
import { isOpenShiftWarningEvent, openShiftEvents } from "../openshift/events";
import type { OpenShiftCachedBuild } from "../openshift/merge";
import { warningTarget } from "../openshift/warnings";
import { snykEvents } from "../snyk/events";
import {
  type DashboardEvent,
  dashboardFilterWords,
  dashboardRows,
  gitEvents,
  isDashboardProblem,
  keepUnchangedRows,
  markFixed,
  matchesDashboardFilter,
} from "./events";

const SHA = "e6209dd7a1b2c3d4e5f60718293a4b5c6d7e8f90";
const APP = "/repo/shop";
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

const jenkinsRun = (overrides: Partial<JenkinsRun> = {}): JenkinsRun => ({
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
  ...overrides,
});

const osBuild = (overrides: Partial<OpenShiftCachedBuild> = {}): OpenShiftCachedBuild => ({
  id: "Build/shop-api-12",
  name: "shop-api-12",
  namespace: "shop-dev",
  status: "pass",
  imageRefs: [],
  commitSha: SHA,
  updatedAt: "2026-03-02T10:20:00Z",
  ...overrides,
});

const scanEvent = (
  counts: { critical: number; high: number; medium: number; low: number },
  extra: { partial?: boolean; failedProjects?: number } = {},
) => snykEvents(APP, [{ sha: SHA, scannedAt: "2026-03-02T10:30:00Z", counts, ...extra }])[0] as DashboardEvent;

describe("provider events & details", () => {
  test("Git, GitHub, Jenkins, OpenShift, and Snyk convert snapshots into events with status and details", () => {
    expect(gitEvents(APP, [{ hash: SHA, time: at("2026-03-02T09:20:00Z"), subject: "feat(api): health" }])).toEqual([
      {
        id: `${APP}:git:${SHA}`,
        app: APP,
        source: "git",
        time: at("2026-03-02T09:20:00Z"),
        status: null,
        text: "feat(api): health",
        sha: SHA,
      },
    ]);

    // Same run cached under two snapshots deduplicates to one event
    expect(
      githubEvents(APP, [
        { sha: SHA, runs: [run()] },
        { sha: SHA, runs: [run()] },
      ]),
    ).toEqual([
      expect.objectContaining({ source: "github-actions", status: "fail", text: "CI #812 failed", sha: SHA }),
    ]);

    const [ghDetail] = githubEvents(APP, [
      { sha: SHA, runs: [run({ startedAt: "2026-03-02T10:41:00Z", updatedAt: "2026-03-02T10:52:30Z" })] },
    ]);
    expect(ghDetail).toMatchObject({
      url: "https://github.com/demo/shop/actions/runs/1",
      facts: [
        { label: "Workflow", value: "CI" },
        { label: "Run", value: "#812" },
        { label: "Trigger", value: "push" },
        { label: "Duration", value: "11m 30s" },
      ],
    });

    const [jkPlain] = jenkinsEvents(APP, [{ sha: SHA, runs: [jenkinsRun()] }]);
    expect(jkPlain).toMatchObject({ source: "jenkins", status: "pass", text: "shop #412 passed" });
    expect(jkPlain).not.toHaveProperty("branch");
    expect(jenkinsEvents(APP, [{ sha: SHA, runs: [jenkinsRun({ branch: "develop" })] }])[0]?.branch).toBe("develop");

    // OpenShift pass, cancelled, legacy fail→cancelled, completionTimestamp+git ref, and failure details
    expect(openShiftEvents(APP, [{ sha: SHA, builds: [osBuild()] }])).toEqual([
      expect.objectContaining({ source: "openshift", status: "pass", text: "shop-api #12 passed in shop-dev" }),
    ]);
    expect(
      openShiftEvents(APP, [
        { sha: SHA, builds: [osBuild({ id: "Build/shop-api-13", name: "shop-api-13", status: "cancelled" })] },
      ]),
    ).toEqual([expect.objectContaining({ status: "cancelled", text: "shop-api #13 cancelled in shop-dev" })]);
    expect(
      openShiftEvents(APP, [
        {
          sha: SHA,
          builds: [
            osBuild({
              id: "Build/shop-api-14",
              name: "shop-api-14",
              status: "fail",
              object: { status: { phase: "Cancelled" } },
            }),
          ],
        },
      ]),
    ).toEqual([expect.objectContaining({ status: "cancelled", text: "shop-api #14 cancelled in shop-dev" })]);
    expect(
      openShiftEvents(APP, [
        {
          sha: SHA,
          builds: [
            osBuild({
              id: "Build/shop-api-13",
              name: "shop-api-13",
              status: "fail",
              updatedAt: null,
              object: {
                spec: { source: { git: { uri: "https://git.example/shop.git", ref: "refs/heads/develop" } } },
                status: { phase: "Failed", completionTimestamp: "2026-03-02T10:25:00Z" },
              },
            }),
          ],
        },
      ]),
    ).toEqual([
      expect.objectContaining({
        time: at("2026-03-02T10:25:00Z"),
        text: "shop-api #13 failed in shop-dev",
        branch: "develop",
      }),
    ]);

    const [osFailed] = openShiftEvents(APP, [
      {
        sha: SHA,
        builds: [
          osBuild({
            id: "Build/shop-api-41",
            name: "shop-api-41",
            status: "fail",
            updatedAt: "2026-03-02T10:19:00Z",
            object: {
              status: {
                completionTimestamp: "2026-03-02T10:25:00Z",
                reason: "DockerBuildFailed",
                message: "Docker build strategy has failed.",
              },
            },
          }),
        ],
      },
    ]);
    expect(osFailed?.url).toBeUndefined();
    expect(osFailed?.facts).toEqual([
      { label: "Namespace", value: "shop-dev" },
      { label: "Build", value: "shop-api-41" },
      { label: "Reason", value: "DockerBuildFailed: Docker build strategy has failed." },
      { label: "Duration", value: "6m 00s" },
    ]);

    // Snyk counts, pluralization, clean, partial, and problem classification
    const counts = { critical: 1, high: 3, medium: 0, low: 2 };
    expect(scanEvent(counts)).toMatchObject({
      source: "snyk",
      status: "fail",
      severity: "critical",
      counts,
      text: "scan · 6 vulnerabilities · 1 critical · 3 high · 0 medium · 2 low",
    });
    expect(scanEvent({ critical: 0, high: 0, medium: 1, low: 0 })).toMatchObject({
      severity: "medium",
      text: "scan · 1 vulnerability · 0 critical · 0 high · 1 medium · 0 low",
    });
    expect(scanEvent({ critical: 0, high: 0, medium: 0, low: 0 })).toMatchObject({
      status: "pass",
      severity: null,
      partial: false,
      text: "scan · 0 vulnerabilities · 0 critical · 0 high · 0 medium · 0 low",
    });
    const partialScan = scanEvent(counts, { partial: true, failedProjects: 1 });
    expect(partialScan.facts).toEqual([
      { label: "Vulnerabilities", value: "6 (1 critical, 3 high, 0 medium, 2 low)" },
      { label: "Partial", value: "1 project could not be scanned" },
    ]);
    expect(scanEvent({ critical: 0, high: 0, medium: 0, low: 0 }, { partial: true, failedProjects: 1 })).toMatchObject({
      status: "unknown",
      severity: null,
      partial: true,
    });
    expect(isDashboardProblem(scanEvent({ critical: 1, high: 0, medium: 0, low: 0 }))).toBe(true);
    expect(isDashboardProblem(scanEvent({ critical: 0, high: 0, medium: 1, low: 0 }))).toBe(true);
    expect(isDashboardProblem(scanEvent({ critical: 0, high: 0, medium: 0, low: 2 }))).toBe(true);
    expect(isDashboardProblem(scanEvent({ critical: 0, high: 0, medium: 0, low: 0 }, { partial: true }))).toBe(true);
    expect(isDashboardProblem(scanEvent({ critical: 0, high: 0, medium: 0, low: 0 }))).toBe(false);
  });
});

describe("markFixed", () => {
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
  const fixedBy = (events: DashboardEvent[], now = NOW) => markFixed(events, now).map(e => e.fixedBy);

  test("same-workflow same-branch later pass fixes earlier failures; other workflow/branch/earlier/non-pass do not", () => {
    const marked = markFixed([ci(1, 812, 10, "failure"), ci(2, 813, 20, "success")], NOW);
    expect(marked.map(e => e.fixedBy)).toEqual(["#813", undefined]);
    expect(isDashboardProblem(marked[0] as DashboardEvent)).toBe(false);
    expect(
      fixedBy([
        ci(1, 811, 5, "failure"),
        ci(2, 812, 10, "failure"),
        ci(3, 813, 20, "success"),
        ci(4, 814, 30, "failure"),
      ]),
    ).toEqual(["#813", "#813", undefined, undefined]);
    expect(fixedBy([ci(1, 812, 10, "failure"), ci(2, 9, 20, "success", { name: "Deploy" })])).toEqual([
      undefined,
      undefined,
    ]);
    expect(fixedBy([ci(1, 812, 10, "failure"), ci(2, 813, 20, "success", { headBranch: "dev" })])).toEqual([
      undefined,
      undefined,
    ]);
    expect(fixedBy([ci(1, 812, 20, "failure"), ci(2, 813, 10, "success")])).toEqual([undefined, undefined]);
    expect(fixedBy([ci(1, 812, 10, "failure"), ci(2, 813, 20, "cancelled")])).toEqual([undefined, undefined]);
    expect(fixedBy([ci(1, 812, 10, "failure"), ci(2, 813, 20, null)])).toEqual([undefined, undefined]);
    expect(fixedBy([ci(1, 812, 10, "failure"), ci(2, 813, 20, null, { status: "queued" })])).toEqual([
      undefined,
      undefined,
    ]);
  });

  test("Jenkins same job and Snyk clean fresh scan fix earlier problems", () => {
    const jk = (id: string, runNumber: number, minute: number, conclusion: string) =>
      jenkinsEvents(APP, [
        {
          sha: SHA,
          runs: [
            jenkinsRun({
              id,
              name: "main",
              conclusion: conclusion as JenkinsRun["conclusion"],
              runNumber,
              updatedAt: `2026-03-02T10:${minute}:00Z`,
              url: `https://ci.example.com/job/shop/job/main/${runNumber}/`,
              jobLabel: "main",
              jobUrl: "https://ci.example.com/job/shop/job/main/",
              branch: "main",
            }),
          ],
        },
      ])[0] as DashboardEvent;
    expect(fixedBy([jk("a", 41, 10, "failure"), jk("b", 42, 20, "success")])).toEqual(["#42", undefined]);

    const scan = (sha: string, minute: number, critical: number, partial = false) =>
      ({
        ...(snykEvents(
          APP,
          [
            {
              sha,
              scannedAt: `2026-03-02T10:${minute}:00Z`,
              counts: { critical, high: 0, medium: 0, low: 0 },
              partial,
            },
          ],
          7,
        )[0] as DashboardEvent),
        branch: "main",
      }) as DashboardEvent;
    const found = scan("a".repeat(40), 10, 1);
    const clean = scan("b".repeat(40), 20, 0);
    expect(fixedBy([found, clean])).toEqual(["bbbbbbb", undefined]);
    expect(fixedBy([found, scan("b".repeat(40), 20, 0, true)])).toEqual([undefined, undefined]);
    expect(fixedBy([found, clean], at("2026-03-12T12:00:00Z"))).toEqual([undefined, undefined]);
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

  test("warning events keep firstSeen time, problem flag, facts, deduplication, and newest copy selection", () => {
    const events = openShiftEvents(APP, [
      { sha: SHA, builds: [], warnings: [warning, { ...warning, id: "event-once", reason: "OOMKilling", count: 1 }] },
    ]);
    expect(events.map(e => [e.text, e.time, e.sha])).toEqual([
      ["BackOff · pod shop-api-7d9f8-x2k4q in shop-test · 61 times", at("2026-03-02T09:00:00Z"), SHA],
      ["OOMKilling · pod shop-api-7d9f8-x2k4q in shop-test", at("2026-03-02T09:00:00Z"), SHA],
    ]);
    expect(events[0]).toMatchObject({
      status: "unknown",
      warning: true,
      tab: "openshift-events",
      entry: warningTarget(warning),
    });
    expect(isDashboardProblem(events[0] as DashboardEvent)).toBe(true);
    expect(isOpenShiftWarningEvent(events[0] as DashboardEvent)).toBe(true);
    expect(events[0]?.facts).toEqual([
      { label: "Namespace", value: "shop-test" },
      { label: "Resource", value: "Pod shop-api-7d9f8-x2k4q" },
      { label: "Reason", value: "BackOff" },
      { label: "Message", value: warning.message },
      { label: "Times", value: "61" },
      { label: "Repeated for", value: "30m 00s" },
    ]);

    expect(
      openShiftEvents(APP, [
        { sha: SHA, builds: [], warnings: [warning] },
        {
          sha: "b".repeat(40),
          builds: [],
          warnings: [warning, { ...warning, id: "no-time", firstSeen: null, lastSeen: null }],
        },
      ]).map(e => e.id),
    ).toEqual([`${APP}:openshift:warning:shop-test/event-backoff`]);

    const older = {
      sha: "b".repeat(40),
      builds: [],
      warnings: [{ ...warning, count: 1, lastSeen: warning.firstSeen }],
    };
    const newer = { sha: SHA, builds: [], warnings: [warning] };
    for (const pair of [
      [older, newer],
      [newer, older],
    ]) {
      const [ev] = openShiftEvents(APP, pair);
      expect([ev?.text, ev?.sha]).toEqual(["BackOff · pod shop-api-7d9f8-x2k4q in shop-test · 61 times", SHA]);
    }
    const twice = [newer, { ...newer, sha: "b".repeat(40) }];
    expect(openShiftEvents(APP, twice)[0]?.sha).toBe(openShiftEvents(APP, [...twice].reverse())[0]?.sha);

    const [buildEv] = openShiftEvents(APP, [
      { sha: SHA, builds: [osBuild({ id: "Build/shop-api-13", name: "shop-api-13" })] },
    ]);
    expect(isOpenShiftWarningEvent(buildEv as DashboardEvent)).toBe(false);
    expect(buildEv?.warning).toBeUndefined();
  });
});

describe("dashboardRows, keepUnchangedRows, PR events & filter", () => {
  const ev = (id: string, minute: number, extra: Partial<DashboardEvent> = {}): DashboardEvent => ({
    id,
    app: "shop",
    source: "git",
    time: at("2026-03-02T10:00:00Z") + minute * 60_000,
    status: null,
    text: `commit ${id}`,
    sha: SHA,
    ...extra,
  });
  const ids = (rows: ReturnType<typeof dashboardRows>) =>
    rows.map(r => (r.kind === "event" ? r.event.id : `date ${new Date(r.time).toISOString().slice(0, 10)}`));

  test("orders newest first with local day dividers, problems-first mode, and queued vs running problem rules", () => {
    const yesterday = ev("yesterday", 0, { time: at("2026-03-01T15:00:00Z") });
    expect(ids(dashboardRows([ev("a", -40), yesterday, ev("b", 52), ev("c", 12)], { utcOffset: () => 0 }))).toEqual([
      "date 2026-03-02",
      "b",
      "c",
      "a",
      "date 2026-03-01",
      "yesterday",
    ]);
    expect(
      ids(
        dashboardRows(
          [ev("late", 0, { time: at("2026-03-01T23:30:00Z") }), ev("early", 0, { time: at("2026-03-01T21:00:00Z") })],
          { utcOffset: () => 2 * HOUR },
        ),
      ),
    ).toEqual(["date 2026-03-01", "late", "date 2026-03-01", "early"]);

    const failed = ev("failed", 10, { source: "jenkins", status: "fail" });
    const events = [
      ev("passed", 40, { source: "github", status: "pass" }),
      failed,
      ev("running", 30, { source: "github", status: "running" }),
      ev("warning", 5, { source: "openshift", status: "unknown", warning: true }),
      ev("commit", 50),
      { ...failed, id: "yesterday failed", time: at("2026-03-01T15:00:00Z") },
      ev("yesterday commit", 0, { time: at("2026-03-01T16:00:00Z") }),
    ];
    expect(ids(dashboardRows(events, { utcOffset: () => 0, problemsFirst: true }))).toEqual([
      "date 2026-03-02",
      "running",
      "failed",
      "warning",
      "commit",
      "passed",
      "date 2026-03-01",
      "yesterday failed",
      "yesterday commit",
    ]);

    expect(isDashboardProblem(ev("x", 0, { status: "fail" }))).toBe(true);
    expect(isDashboardProblem(ev("x", 0, { status: "running" }))).toBe(true);
    expect(isDashboardProblem(ev("x", 0, { status: "unknown", warning: true }))).toBe(true);
    for (const status of ["pass", "queued", "cancelled", "skipped", "unknown", null] as const)
      expect(isDashboardProblem(ev("x", 0, { status }))).toBe(false);

    for (const status of ["queued", "waiting", "requested", "pending"]) {
      const [q] = githubEvents(APP, [{ sha: SHA, runs: [run({ status, conclusion: null })] }]);
      expect(q).toMatchObject({ status: "queued", text: "CI #812 queued" });
      expect(q && isDashboardProblem(q)).toBe(false);
    }
    expect(
      githubEvents(APP, [{ sha: SHA, runs: [run({ status: "in_progress", conclusion: null })] }])[0],
    ).toMatchObject({
      status: "running",
      text: "CI #812 running",
    });
  });

  test("keepUnchangedRows keeps identical event row references and refreshes date/changed/new rows", () => {
    const rows = (events: DashboardEvent[]) => dashboardRows(events, { utcOffset: () => 0 });
    const before = rows([ev("a", 50), ev("b", 40), ev("c", -30)]);
    const after = keepUnchangedRows(
      before,
      rows([ev("a", 50), ev("b", 40, { text: "commit b, amended" }), ev("c", -30)]),
    );
    expect(after.map(r => r.kind)).toEqual(["date", "event", "event", "event"]);
    expect(after[0]).not.toBe(before[0]);
    expect(after[1]).toBe(before[1]);
    expect(after[2]).not.toBe(before[2]);
    expect(after[2]?.kind === "event" && after[2].event.text).toBe("commit b, amended");
    expect(after[3]).toBe(before[3]);

    const b2 = rows([ev("a", 50), ev("b", -30)]);
    const a2 = keepUnchangedRows(b2, rows([ev("new", 55), ev("a", 50), ev("b", -30)]));
    expect(a2.map(r => (r.kind === "event" ? r.event.id : r.kind))).toEqual(["date", "new", "a", "b"]);
    expect([a2[2], a2[3]]).toEqual([b2[1], b2[2]]);
  });

  test("githubPullEvents & dashboard filter", () => {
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
    const events = githubPullEvents(APP, [
      pr(),
      pr({ number: 118, state: "merged", closedAt: "2026-03-02T08:00:00Z" }),
      pr({ number: 117, state: "closed", closedAt: "2026-03-02T07:00:00Z", createdAt: "" }),
      pr({ number: 119, draft: true }),
    ]);
    expect(events.map(e => [e.text, e.time, e.status])).toEqual([
      ["PR #123 opened · feat(payments): retry", at("2026-03-01T09:00:00Z"), "unknown"],
      ["PR #118 opened · feat(payments): retry", at("2026-03-01T09:00:00Z"), "unknown"],
      ["PR #118 merged · feat(payments): retry", at("2026-03-02T08:00:00Z"), "pass"],
      ["PR #117 closed · feat(payments): retry", at("2026-03-02T07:00:00Z"), "cancelled"],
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
    expect(githubPullEventKind({ ...events[0], id: `${APP}:github-actions:7` } as DashboardEvent)).toBeNull();

    const target: DashboardEvent = {
      id: `${APP}:github-actions:7`,
      app: APP,
      source: "github-actions",
      time: at("2026-03-02T09:20:00Z"),
      status: "fail",
      text: "CI #812 failed",
      branch: "feature/payments",
      sha: SHA,
    };
    const matches = (f: string) => matchesDashboardFilter(target, dashboardFilterWords(f), "GitHub");
    expect(dashboardFilterWords("  GitHub   FAIL ")).toEqual(["github", "fail"]);
    for (const q of ["", "github fail", "PAYMENTS", "#812", SHA.slice(0, 7)]) expect(matches(q)).toBe(true);
    for (const q of ["github passed", "jenkins", "hubfeature"]) expect(matches(q)).toBe(false);
  });
});
