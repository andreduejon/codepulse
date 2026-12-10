import { describe, expect, test } from "bun:test";
import { buildGraph } from "../src/core/git/graph";
import type { Commit } from "../src/core/git/types";
import { br, makeCommit, printGraph, rem } from "./test-helpers";

function assertNoColumnJumping(commits: Commit[]) {
  const rows = buildGraph(commits);
  printGraph(rows);
  const cols = new Map<string, Set<number>>();
  for (const row of rows) {
    const bn = row.branchName || "(none)";
    if (bn === "(none)") continue;
    const set = cols.get(bn) ?? new Set<number>();
    set.add(row.nodeColumn);
    cols.set(bn, set);
  }
  for (const set of cols.values()) expect(set.size).toBe(1);
}

describe("Column Stability", () => {
  test.each<[string, Commit[]]>([
    [
      "Sequential feature merges",
      [
        makeCommit("d4", ["mergeB"], [br("develop", true)]),
        makeCommit("mergeB", ["d3", "b2"]),
        makeCommit("b2", ["b1"], [br("feat-B")]),
        makeCommit("b1", ["d3"]),
        makeCommit("d3", ["mergeA"]),
        makeCommit("mergeA", ["d2", "a2"]),
        makeCommit("a2", ["a1"], [br("feat-A")]),
        makeCommit("a1", ["d2"]),
        makeCommit("d2", ["d1"]),
        makeCommit("d1", []),
      ],
    ],
    [
      "Parallel feature branches (fan-out)",
      [
        makeCommit("d3", ["mergeC"], [br("develop", true)]),
        makeCommit("mergeC", ["mergeB", "c1"]),
        makeCommit("c1", ["d2"], [br("feat-C")]),
        makeCommit("mergeB", ["mergeA", "b1"]),
        makeCommit("b1", ["d2"], [br("feat-B")]),
        makeCommit("mergeA", ["d2", "a1"]),
        makeCommit("a1", ["d2"], [br("feat-A")]),
        makeCommit("d2", ["d1"]),
        makeCommit("d1", []),
      ],
    ],
    [
      "Renovate-style short branches",
      [
        makeCommit("d3", ["m3"], [br("develop", true)]),
        makeCommit("m3", ["m2", "rc1"]),
        makeCommit("rc1", ["m1"], [rem("origin/renovate/c")]),
        makeCommit("m2", ["m1", "rb1"]),
        makeCommit("rb1", ["d2"], [rem("origin/renovate/b")]),
        makeCommit("m1", ["d2", "ra1"]),
        makeCommit("ra1", ["d2"], [rem("origin/renovate/a")]),
        makeCommit("d2", ["d1"]),
        makeCommit("d1", []),
      ],
    ],
    [
      "Diamond pattern",
      [
        makeCommit("d3", ["mergeB"], [br("develop", true)]),
        makeCommit("mergeB", ["mergeA", "b1"]),
        makeCommit("b1", ["mergeA"], [br("feat-B")]),
        makeCommit("mergeA", ["d2", "a1"]),
        makeCommit("a1", ["d1"], [br("feat-A")]),
        makeCommit("d2", ["d1"]),
        makeCommit("d1", []),
      ],
    ],
    [
      "Cross-merge (develop + staging)",
      [
        makeCommit("d4", ["d3"], [br("develop", true)]),
        makeCommit("d3", ["d2"]),
        makeCommit("d2", ["d1"]),
        makeCommit("s2", ["merge_d2"], [br("staging")]),
        makeCommit("merge_d2", ["s1", "d2"]),
        makeCommit("s1", ["d1"]),
        makeCommit("d1", []),
      ],
    ],
    [
      "Release branch far from branch-off",
      [
        makeCommit("d5", ["d4"], [br("develop", true)]),
        makeCommit("d4", ["d3"]),
        makeCommit("d3", ["d2"]),
        makeCommit("r3", ["r2"], [br("release/1.0")]),
        makeCommit("r2", ["r1"]),
        makeCommit("r1", ["d2"]),
        makeCommit("d2", ["d1"]),
        makeCommit("d1", []),
      ],
    ],
    [
      "Unmerged remote-only branches above develop",
      [
        makeCommit("ren1", ["d3"], [rem("origin/renovate/major")]),
        makeCommit("ren2", ["d3"], [rem("origin/renovate/minor")]),
        makeCommit("ren3", ["d3"], [rem("origin/renovate/patch")]),
        makeCommit("d3", ["d2"], [br("develop", true), rem("origin/develop"), rem("origin/HEAD")]),
        makeCommit("d2", ["d1"]),
        makeCommit("d1", []),
      ],
    ],
    [
      "Develop + release + hotfix",
      [
        makeCommit("d4", ["mergeHF"], [br("develop", true)]),
        makeCommit("mergeHF", ["d3", "hf1"]),
        makeCommit("hf1", ["d2"], [br("hotfix/fix-1")]),
        makeCommit("d3", ["d2"]),
        makeCommit("r2", ["mergeHF_rel"], [br("release/1.0")]),
        makeCommit("mergeHF_rel", ["r1", "hf1"]),
        makeCommit("r1", ["d2"]),
        makeCommit("d2", ["d1"]),
        makeCommit("d1", []),
      ],
    ],
  ])("%s", (_label, commits) => assertNoColumnJumping(commits));
});
