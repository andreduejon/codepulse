import { expect, test } from "bun:test";
import type { GraphBadge } from "./provider-model";
import { collectRunningSHAs } from "./sha-selection";

const badge = (sha: string, over: Partial<GraphBadge>): GraphBadge => ({
  sha,
  badge: "pass",
  passCount: 0,
  failCount: 0,
  runningCount: 0,
  latestRunAt: "",
  latestStatus: "pass",
  ...over,
});

test("a commit with a running run is polled, also when a failed run of it outranks it on the badge", () => {
  const badges = new Map([
    ["a", badge("a", { badge: "running", runningCount: 1 })],
    ["b", badge("b", { badge: "fail", failCount: 1, runningCount: 1 })],
    ["c", badge("c", { badge: "fail", failCount: 1 })],
    ["d", badge("d", { badge: "pass", passCount: 2 })],
  ]);
  expect(collectRunningSHAs(badges)).toEqual(["a", "b"]);
});
