import { describe, expect, test } from "bun:test";
import { buildGraph } from "../src/core/git/graph";
import {
  assertDefined,
  br,
  CONNECTION_TYPES,
  findConnector,
  findRow,
  hasConnector,
  makeCommit,
  printGraph,
  rem,
} from "./test-helpers";

const isCloseConn = (type: string) =>
  ["corner-bottom-right", "corner-bottom-left", "tee-left", "tee-right", "horizontal"].includes(type);

describe("Edge Cases", () => {
  test("octopus merge (3 parents) produces node and spanning connectors for secondary parents", () => {
    const rows = buildGraph([
      makeCommit("m1", ["d1", "a1", "b1"], [br("develop", true)], "Octopus merge"),
      makeCommit("a1", ["d0"], [br("feat-A")]),
      makeCommit("b1", ["d0"], [br("feat-B")]),
      makeCommit("d1", ["d0"]),
      makeCommit("d0", []),
    ]);
    printGraph(rows);
    expect(rows[0].commit.hash).toBe("m1");
    expect(hasConnector(rows[0].connectors, "node", rows[0].nodeColumn)).toBe(true);
    expect(rows[0].connectors.filter(c => CONNECTION_TYPES.has(c.type)).length).toBeGreaterThanOrEqual(2);
  });

  test("single-commit repo, multiple refs on same commit, and root commit handling", () => {
    const single = buildGraph([makeCommit("abc123", [], [br("main", true)])]);
    expect(single).toHaveLength(1);
    expect(single[0].nodeColumn).toBe(0);
    expect(findConnector(single[0].connectors, "node")?.column).toBe(0);
    expect(single[0].connectors.filter(c => c.type !== "empty")).toHaveLength(1);
    expect(single[0].fanOutRows).toBeUndefined();

    const multiRef = buildGraph([
      makeCommit("d2", ["d1"], [br("develop", true), rem("origin/develop"), rem("origin/HEAD")]),
      makeCommit("d1", []),
    ]);
    expect(multiRef).toHaveLength(2);
    expect(multiRef[0].nodeColumn).toBe(0);
    expect(multiRef[0].columns.length).toBeLessThanOrEqual(1);
    expect(multiRef[1].columns.length).toBeLessThanOrEqual(1);
    expect(hasConnector(multiRef[1].connectors, "node", multiRef[1].nodeColumn)).toBe(true);
    expect(multiRef[1].columns.filter(c => c.active)).toHaveLength(0);
  });

  test("lane reuse keeps column width bounded across sequential merges", () => {
    const rows = buildGraph([
      makeCommit("d5", ["m2"], [br("develop", true)]),
      makeCommit("m2", ["d4", "b1"]),
      makeCommit("b1", ["d3"], [br("feat-B")]),
      makeCommit("d4", ["m1"]),
      makeCommit("m1", ["d3", "a1"]),
      makeCommit("a1", ["d2"], [br("feat-A")]),
      makeCommit("d3", ["d2"]),
      makeCommit("r1", ["d2"], [br("release")]),
      makeCommit("d2", ["d1"]),
      makeCommit("d1", []),
    ]);
    printGraph(rows);
    expect(rows).toHaveLength(10);
    expect(findRow(rows, "a1")).toBeDefined();
    expect(findRow(rows, "b1")).toBeDefined();
    expect(Math.max(...rows.map(r => r.nodeColumn))).toBeLessThanOrEqual(3);
  });

  test("already-processed parent closes lane, merges onto existing lane, and records parentColors", () => {
    const closing = buildGraph([
      makeCommit("c1", ["p1"], [br("feat-A")]),
      makeCommit("p1", ["root"]),
      makeCommit("c2", ["p1"], [br("feat-B", true)]),
      makeCommit("root", []),
    ]);
    expect(findRow(closing, "c2").connectors.some(c => isCloseConn(c.type))).toBe(true);
    expect(findRow(closing, "p1").columns.some(c => c.active)).toBe(true);

    const merging = buildGraph([
      makeCommit("c1", ["p1"], [br("feat-A")]),
      makeCommit("p1", ["root"], [br("main", true)]),
      makeCommit("c2", ["p1"], [br("feat-B")]),
      makeCommit("root", []),
    ]);
    const c2 = findRow(merging, "c2");
    expect(c2.connectors.some(c => isCloseConn(c.type))).toBe(true);
    expect(c2.parentColors).toHaveLength(1);
    expect(typeof c2.parentColors[0]).toBe("number");
  });

  test("detached HEAD (with and without other branches) is current, local, and named HEAD", () => {
    const head = { name: "HEAD", type: "head" as const, isCurrent: true };
    const withBranch = buildGraph([makeCommit("d2", ["d1"], [head]), makeCommit("d1", [], [br("main")])]);
    expect(withBranch[0]).toMatchObject({ isOnCurrentBranch: true, isRemoteOnly: false, branchName: "HEAD" });
    const alone = buildGraph([makeCommit("d1", [], [head])]);
    assertDefined(alone[0]);
    expect(alone[0]).toMatchObject({ isOnCurrentBranch: true, branchName: "HEAD" });
    expect(hasConnector(alone[0].connectors, "node", 0)).toBe(true);
  });
});
