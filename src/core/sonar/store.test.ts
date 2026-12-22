import { describe, expect, test } from "bun:test";
import { createSonarStore } from "./store";
import type { SonarAnalysis, SonarQueuedScan } from "./types";

const SHA = "a".repeat(40);
const analysis = (key: string, date: string, more: Partial<SonarAnalysis> = {}): SonarAnalysis => ({
  key,
  project: "shop",
  projectName: "Shop",
  branch: "main",
  sonarBranch: "main",
  sha: SHA,
  date,
  gate: "passed",
  conditions: [],
  measures: { ratings: {}, coverage: null, duplication: null, issues: {} },
  url: "https://sonar.example.com/dashboard?id=shop",
  ...more,
});
const scan = (project: string): SonarQueuedScan => ({
  id: `task-${project}`,
  project,
  projectName: project,
  branch: "main",
  submittedAt: "2026-12-01T10:00:00Z",
  startedAt: null,
  sha: SHA,
});

describe("Sonar's store", () => {
  test("an analysis is its branch's newest by the date Sonar lists, unknown before the project is listed", () => {
    const store = createSonarStore();
    const old = analysis("old", "2026-12-01T10:00:00Z");
    const now = analysis("new", "2026-12-02T10:00:00Z");
    expect(store.isNewest(now)).toBeNull();
    store.noteListed("shop", [{ id: "shop\0main", date: "2026-12-02T10:00:00Z" }]);
    expect(store.isNewest(now)).toBe(true);
    expect(store.isNewest(old)).toBe(false);
    expect(store.isNewest(analysis("pr", now.date, { sonarBranch: null }))).toBe(false);
  });

  test("what a fetch took: its analyses, the branches read, and a project no longer configured loses its queue", () => {
    const store = createSonarStore();
    store.take([["gone", { branches: [], queue: [scan("gone")], listed: [] }]], new Set(["gone"]));
    const fresh = store.take(
      [
        [
          "shop",
          {
            branches: [{ id: "shop\0main", date: "d", latest: "a1", fresh: [analysis("a1", "2026-12-02T10:00:00Z")] }],
            queue: [scan("shop")],
            listed: [{ id: "shop\0main", date: "2026-12-02T10:00:00Z" }],
          },
        ],
      ],
      new Set(["shop"]),
    );
    expect(fresh.map(a => a.key)).toEqual(["a1"]);
    expect(store.branchRead.get("shop\0main")).toBe("d");
    expect(store.held().queued.map(q => q.project)).toEqual(["shop"]);
  });

  test("a commit's badge counts its newest analysis per branch: a failure analysed again and passed is fixed", () => {
    const store = createSonarStore();
    store.adopt([analysis("f", "2026-12-01T10:00:00Z", { gate: "failed" })], () => true);
    expect(store.rebuild().get(SHA)?.badge).toBe("fail");
    expect(store.adopt([analysis("p", "2026-12-02T10:00:00Z")], () => true)).toBe(true);
    expect(store.rebuild().get(SHA)?.badge).toBe("pass");
    expect(store.commit(SHA)?.analyses.map(a => a.key)).toEqual(["p", "f"]);
    expect(store.adopt([analysis("x", "2026-12-03T10:00:00Z")], () => false)).toBe(false);
    store.clear();
    expect(store.commit(SHA)).toBeNull();
  });

  test("of the issues the cache has, only the last few used are held; ones it couldn't keep stay", () => {
    const store = createSonarStore();
    const list = (total: number) => ({ issues: [], total });
    store.keepIssues("not-on-disk", list(-1));
    for (let n = 0; n < 50; n++) {
      const read = list(n);
      store.keepIssues(`read-${n}`, read);
      store.issuesSaved(`read-${n}`, read);
      store.keepIssues(`cached-${n}`, list(n), true);
    }
    expect(store.issues.size).toBe(11);
    expect(store.issuesOf("not-on-disk")?.total).toBe(-1);
    expect(store.issuesOf("cached-49")?.total).toBe(49);
    expect(store.issuesOf("read-1")).toBeUndefined();
    // Let go, still known: the cache is read for them when asked.
    expect(store.knowsIssues("read-1")).toBe(true);
    // A newer list read but not saved replaces the one on disk, and stays.
    store.keepIssues("cached-0", list(100));
    for (let n = 50; n < 70; n++) store.keepIssues(`cached-${n}`, list(n), true);
    expect(store.issuesOf("cached-0")?.total).toBe(100);
  });
});
