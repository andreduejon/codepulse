import { expect, test } from "bun:test";
import type { SnykFinding, SnykScanResult } from "../../../core/snyk/types";
import { compareSnykScans, diffSnykScans, findSnykBaseline, snykBaselineNote } from "./scan-diff";
import { finding } from "./test-findings";

test("new findings are the ones the parent did not have; fixed ones the parent had and this commit has not", () => {
  const kept = finding("SNYK-JS-MINIMIST-1", "minimist", "1.2.5");
  const added = finding("SNYK-JS-LODASH-1", "lodash", "4.17.20");
  const gone = finding("SNYK-JS-AXIOS-1", "axios", "0.21.0");
  const diff = diffSnykScans([kept, added], [kept, gone]);
  expect([...diff.added]).toEqual([added]);
  expect(diff.fixed).toEqual([gone]);
});

test("a dependency bump that keeps the same vulnerability is neither new nor fixed", () => {
  const before = finding("SNYK-JS-LODASH-1", "lodash", "4.17.19");
  const after = finding("SNYK-JS-LODASH-1", "lodash", "4.17.20");
  const diff = diffSnykScans([after], [before]);
  expect(diff.added.size).toBe(0);
  expect(diff.fixed).toEqual([]);
});

test("a vulnerability that moved to another manifest is new there and fixed where it was", () => {
  const web = finding("SNYK-JS-LODASH-1", "lodash", "4.17.20", { targetFile: "web/package.json" });
  const api = finding("SNYK-JS-LODASH-1", "lodash", "4.17.20", { targetFile: "api/package.json" });
  const diff = diffSnykScans([api], [web]);
  expect([...diff.added]).toEqual([api]);
  expect(diff.fixed).toEqual([web]);
  // In both manifests before, in one after: only the other one is fixed.
  const both = diffSnykScans([web], [web, api]);
  expect(both.added.size).toBe(0);
  expect(both.fixed).toEqual([api]);
});

test("compares with the first parent's scan, or else the nearest scanned commit down the first-parent line", () => {
  const firstParent: Record<string, string> = { d: "c", c: "b", b: "a" };
  const scans = new Map<string, SnykScanResult>([["a", { sha: "a" } as SnykScanResult]]);
  const baseline = (sha: string) =>
    findSnykBaseline(
      sha,
      commit => firstParent[commit],
      commit => scans.get(commit),
    );
  expect(baseline("d")).toEqual({ sha: "a", scan: scans.get("a") as SnykScanResult, stepsBack: 3 });
  scans.set("c", { sha: "c" } as SnykScanResult);
  expect(baseline("d")).toEqual({ sha: "c", scan: scans.get("c") as SnykScanResult, stepsBack: 1 });
  // The root has no parent; nothing scanned below means nothing to compare with.
  expect(baseline("a")).toBeNull();
  scans.clear();
  expect(baseline("d")).toBeNull();
});

test("the note names the parent, or how far back the compared commit is", () => {
  const scan = { sha: "x" } as SnykScanResult;
  expect(snykBaselineNote({ sha: "4c5d6e7f".repeat(5), scan, stepsBack: 1 })).toBe("against parent 4c5d6e7");
  expect(snykBaselineNote({ sha: "1a2b3c4d".repeat(5), scan, stepsBack: 3 })).toBe("against 1a2b3c4, 3 commits back");
});

const scanOf = (findings: SnykFinding[], extra: Partial<SnykScanResult> = {}) =>
  ({ sha: "a".repeat(40), findings, ...extra }) as SnykScanResult;

test("a project a partial scan could not resolve is left out on both sides, not listed as fixed or new", () => {
  const root = finding("SNYK-JS-AXIOS-1", "axios", "0.21.0");
  const admin = finding("SNYK-JS-MINIMIST-1", "minimist", "1.2.5", { targetFile: "admin/package.json" });
  const failedHere = compareSnykScans(
    scanOf([root], { partial: true, failedProjects: 1, failedTargets: ["admin/package.json"] }),
    scanOf([root, admin]),
  );
  expect(failedHere?.fixed).toEqual([]);
  const failedInParent = compareSnykScans(
    scanOf([root, admin]),
    scanOf([root], { partial: true, failedProjects: 1, failedTargets: ["admin/package.json"] }),
  );
  expect(failedInParent?.added.size).toBe(0);
});

test("a failed project's findings under its lockfile's name are left out too, not listed as fixed or new", () => {
  const root = finding("SNYK-JS-AXIOS-1", "axios", "0.21.0");
  const admin = finding("SNYK-JS-MINIMIST-1", "minimist", "1.2.5", { targetFile: "admin/yarn.lock" });
  const failed = { partial: true, failedProjects: 1, failedTargets: ["admin/package.json"] };
  expect(compareSnykScans(scanOf([root], failed), scanOf([root, admin]))?.fixed).toEqual([]);
  expect(compareSnykScans(scanOf([root, admin]), scanOf([root], failed))?.added.size).toBe(0);
});

test("nothing is compared when a partial scan does not say which projects failed", () => {
  const root = finding("SNYK-JS-AXIOS-1", "axios", "0.21.0");
  expect(compareSnykScans(scanOf([]), scanOf([root], { partial: true, failedProjects: 1 }))).toBeNull();
  expect(
    compareSnykScans(scanOf([], { partial: true, failedProjects: 2, failedTargets: ["a"] }), scanOf([root])),
  ).toBeNull();
  expect(compareSnykScans(scanOf([]), scanOf([root]))?.fixed).toEqual([root]);
});

test("a finding without a manifest path is not compared when a partial scan failed somewhere", () => {
  const unlocated = finding("SNYK-ADMIN-1", "minimist", "1.2.5", { targetFile: null, project: "admin" });
  const failed = { partial: true, failedProjects: 1, failedTargets: ["admin/package.json"] };
  expect(compareSnykScans(scanOf([], failed), scanOf([unlocated]))).toBeNull();
  expect(compareSnykScans(scanOf([unlocated]), scanOf([], failed))).toBeNull();
  // Complete scans still compare it.
  expect(compareSnykScans(scanOf([]), scanOf([unlocated]))?.fixed).toEqual([unlocated]);
});
