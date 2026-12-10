import { describe, expect, test } from "bun:test";
import {
  attemptStatus,
  isRunSettled,
  type ProviderTreeJob,
  type ProviderTreeRun,
  siblingJobs,
  splitAttempts,
} from "./run-tree";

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

describe("run tree", () => {
  test("a re-run's latest attempt shows, earlier ones fold newest first, each with its status", () => {
    const split = splitAttempts([
      job("a1", { attempt: 1, conclusion: "failure" }),
      job("a3", { attempt: 3 }),
      job("a2", { attempt: 2, conclusion: "cancelled" }),
    ]);
    expect(split.latest).toBe(3);
    expect(split.current.map(j => j.id)).toEqual(["a3"]);
    expect(split.attempts.map(a => a.number)).toEqual([2, 1]);
    expect(attemptStatus(split.attempts[0]?.jobs ?? [])).toEqual({ status: "completed", conclusion: "cancelled" });
    expect(attemptStatus(split.attempts[1]?.jobs ?? [])).toEqual({ status: "completed", conclusion: "failure" });
    expect(siblingJobs(split, job("a2", { attempt: 2 })).map(j => j.id)).toEqual(["a2"]);
    expect(siblingJobs(split, job("a3", { attempt: 3 })).map(j => j.id)).toEqual(["a3"]);
  });

  test("settled: completed with every job and step done, and its jobs final", () => {
    const done = [job("unit", { steps: [{ id: "s", name: "s", status: "completed", conclusion: "success" }] })];
    expect(isRunSettled(run("r"), done)).toBe(true);
    expect(isRunSettled(run("r", "in_progress"), done)).toBe(false);
    expect(isRunSettled(run("r"), [job("unit", { status: "in_progress" })])).toBe(false);
    expect(isRunSettled(run("r"), done, () => false)).toBe(false);
  });
});
