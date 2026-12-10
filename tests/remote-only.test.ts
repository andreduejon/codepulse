import { describe, expect, test } from "bun:test";
import { buildGraph } from "../src/core/git/graph";
import type { GraphRow } from "../src/core/git/types";
import {
  assertDefined,
  br,
  CONNECTION_TYPES,
  findConnector,
  findRow,
  makeCommit,
  printGraph,
  rem,
} from "./test-helpers";

function assertRowFullyDimmed(row: GraphRow) {
  expect(row.connectors.every(c => c.isRemoteOnly === true)).toBe(true);
  expect(row.columns.every(c => c.isRemoteOnly === true)).toBe(true);
  for (const fo of row.fanOutRows ?? []) expect(fo.every(c => c.isRemoteOnly === true)).toBe(true);
}

describe("Remote-Only", () => {
  test("propagates through single parent, merge first parent, and secondary merge connectors", () => {
    const single = buildGraph([
      makeCommit("f1", ["d1"], [rem("origin/feature-x")]),
      makeCommit("d1", [], [br("develop", true)]),
    ]);
    printGraph(single);
    expect(single[0].isRemoteOnly).toBe(true);
    expect(findConnector(single[0].connectors, "node")?.isRemoteOnly).toBe(true);
    expect(single[1].isRemoteOnly).toBeFalsy();
    expect(findConnector(single[1].connectors, "node")?.isRemoteOnly).not.toBe(true);

    const mergeFirst = buildGraph([
      makeCommit("m1", ["f1", "x1"], [rem("origin/feature-y")]),
      makeCommit("f1", ["d1"]),
      makeCommit("x1", ["d1"]),
      makeCommit("d1", [], [br("develop", true)]),
    ]);
    expect([mergeFirst[0].isRemoteOnly, mergeFirst[1].isRemoteOnly, Boolean(mergeFirst[3].isRemoteOnly)]).toEqual([
      true,
      true,
      false,
    ]);

    const mergeSecond = buildGraph([
      makeCommit("d3", ["m1"], [br("develop", true)]),
      makeCommit("m1", ["d2", "r1"]),
      makeCommit("r1", ["d1"], [rem("origin/remote-feat")]),
      makeCommit("d2", ["d1"]),
      makeCommit("d1", []),
    ]);
    expect(mergeSecond[1].isRemoteOnly).toBeFalsy();
    expect(mergeSecond[1].connectors.some(c => CONNECTION_TYPES.has(c.type))).toBe(true);
  });

  test("fan-out rows and post-pass dimming mark remote-only branches without dimming local parent", () => {
    const rows = buildGraph([
      makeCommit("ren1", ["d1"], [rem("origin/renovate/major")]),
      makeCommit("ren2", ["d1"], [rem("origin/renovate/minor")]),
      makeCommit("ren3", ["d1"], [rem("origin/renovate/patch")]),
      makeCommit("d1", ["d0"], [br("develop", true)]),
      makeCommit("d0", []),
    ]);
    printGraph(rows);
    const firstNonRO = rows.findIndex(r => !r.isRemoteOnly);
    expect(firstNonRO).toBeGreaterThan(0);
    for (let i = 0; i < firstNonRO; i++) assertRowFullyDimmed(rows[i]);
    const d1 = findRow(rows, "d1");
    expect(d1.isRemoteOnly).toBeFalsy();
    assertDefined(d1.fanOutRows, "d1.fanOutRows");
    for (const fo of d1.fanOutRows) {
      for (const corner of fo.filter(c => c.type === "corner-bottom-right" || c.type === "corner-bottom-left")) {
        expect(corner.isRemoteOnly).toBe(true);
      }
    }
  });

  test.each([
    [
      "upstream/ untracked",
      [makeCommit("f1", ["d1"], [rem("upstream/feature")]), makeCommit("d1", [], [br("main", true)])],
      true,
      ["upstream/feature"],
    ],
    ["upstream/ tracked locally", [makeCommit("d1", [], [br("main", true), rem("upstream/main")])], false, []],
    [
      "origin/ and upstream/ both tracked",
      [makeCommit("d1", [], [br("main", true), rem("origin/main"), rem("upstream/main")])],
      false,
      [],
    ],
    [
      "nested remote path untracked",
      [makeCommit("r1", ["d1"], [rem("origin/renovate/major")]), makeCommit("d1", [], [br("main", true)])],
      true,
      ["origin/renovate/major"],
    ],
    [
      "nested remote path tracked locally",
      [makeCommit("r1", [], [br("renovate/major"), rem("origin/renovate/major"), br("main", true)])],
      false,
      [],
    ],
    [
      "multiple remotes same branch untracked",
      [
        makeCommit("f1", ["d1"], [rem("origin/feature"), rem("upstream/feature")]),
        makeCommit("d1", [], [br("main", true)]),
      ],
      true,
      ["origin/feature", "upstream/feature"],
    ],
  ])("%s", (_label, commits, isRemoteOnly, remoteOnlyBranches) => {
    const rows = buildGraph(commits);
    expect(Boolean(rows[0].isRemoteOnly)).toBe(isRemoteOnly);
    expect([...rows[0].remoteOnlyBranches].sort()).toEqual(remoteOnlyBranches.sort());
  });
});
