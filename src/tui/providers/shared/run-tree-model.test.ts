import { describe, expect, test } from "bun:test";
import { type ProviderTreeJob, type ProviderTreeRun, splitAttempts } from "../../../core/ci/run-tree";
import { firstJobIndex, rowKey, rowUrl, runTreeItemKey, runTreeItems } from "./run-tree-model";

const run = (id: string, status = "completed"): ProviderTreeRun<null> => ({
  id,
  label: id,
  status,
  conclusion: status === "completed" ? "success" : null,
  runNumber: 1,
  updatedAt: "2026-03-02T10:00:00Z",
  raw: null,
});
const job = (id: string, more: Partial<ProviderTreeJob<null>> = {}): ProviderTreeJob<null> => ({
  id,
  name: id,
  status: "completed",
  conclusion: "success",
  completedAt: null,
  steps: [],
  raw: null,
  ...more,
});

describe("run tree rows", () => {
  test("rows: reload, runs, an open run's jobs and notes, its copy row, its attempts, and failure first", () => {
    const jobs = splitAttempts([
      job("lint"),
      job("unit", { conclusion: "failure", notes: [{ id: "n", mark: "fail", text: "x" }] }),
      job("old", { attempt: 0 }),
    ]);
    const items = runTreeItems({
      runs: [run("r"), run("s")],
      reload: true,
      expandedRuns: new Set(["r"]),
      expandedAttempts: new Set(["r:0"]),
      jobsOf: id => (id === "r" ? jobs : { latest: 1, current: [], attempts: [] }),
      canCopy: true,
    });
    expect(items.map(runTreeItemKey)).toEqual([
      "reload",
      "run:r",
      "job:r:lint",
      "job:r:unit",
      "note:r:unit:n",
      "copy:r",
      "attempt:r:0",
      "job:r:old",
      "run:s",
    ]);
    expect(items.every((item, at) => item.flatIndex === at)).toBe(true);
    expect(firstJobIndex(items, "r")).toBe(3);
    expect(firstJobIndex(items, "s")).toBe(-1);
  });

  test("an open run shows its copy row only once its jobs are there", () => {
    const items = runTreeItems({
      runs: [run("r")],
      reload: false,
      expandedRuns: new Set(["r"]),
      expandedAttempts: new Set(),
      jobsOf: () => ({ latest: 1, current: [], attempts: [] }),
      canCopy: true,
    });
    expect(items.map(runTreeItemKey)).toEqual(["run:r"]);
  });

  test("a row's key is the one its row is drawn with, and o opens a note's page, else its job's", () => {
    const items = runTreeItems({
      runs: [{ ...run("r"), url: "https://ci/runs/r" }],
      reload: false,
      expandedRuns: new Set(["r"]),
      expandedAttempts: new Set(),
      jobsOf: () =>
        splitAttempts([job("unit", { url: "https://ci/jobs/unit", notes: [{ id: "n", mark: "fail", text: "x" }] })]),
      canCopy: false,
    });
    expect(items.map(runTreeItemKey)).toEqual([
      rowKey.run("r"),
      rowKey.job("r", "unit"),
      rowKey.note("r", "unit", "n"),
    ]);
    expect(rowUrl(items[0])).toBe("https://ci/runs/r");
    expect(rowUrl(items[2])).toBe("https://ci/jobs/unit");
  });
});
