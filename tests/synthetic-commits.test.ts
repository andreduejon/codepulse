import { describe, expect, test } from "bun:test";
import { buildGraph } from "../src/core/git/graph";
import { assertDefined, br, findRow, makeCommit, printGraph } from "./test-helpers";

const ucRef = { name: "uncommitted", type: "uncommitted" as const, isCurrent: false };
const stashRef = (n: number) => ({ name: `stash (${n})`, type: "stash" as const, isCurrent: false });

describe("Uncommitted node & stash badges", () => {
  test("uncommitted stays on lane 0 with or without side branches and produces no fan-out", () => {
    const linear = buildGraph([
      makeCommit("uc", ["tip"], [ucRef]),
      makeCommit("tip", ["base"], [br("main", true)]),
      makeCommit("base", []),
    ]);
    printGraph(linear);
    expect([findRow(linear, "uc").nodeColumn, findRow(linear, "tip").nodeColumn]).toEqual([0, 0]);
    expect(findRow(linear, "tip").fanOutRows).toBeUndefined();

    const branched = buildGraph([
      makeCommit("uc", ["tip"], [ucRef]),
      makeCommit("feat", ["base"], [br("feature")]),
      makeCommit("tip", ["base"], [br("main", true)]),
      makeCommit("base", []),
    ]);
    expect(findRow(branched, "uc").nodeColumn).toBe(0);
  });

  test("stash badge creates no extra lane and coexists with uncommitted node on lane 0", () => {
    const plain = buildGraph([makeCommit("tip", ["base"], [br("main", true), stashRef(2)]), makeCommit("base", [])]);
    expect([plain[0].nodeColumn, plain[1].nodeColumn]).toEqual([0, 0]);
    expect(plain[0].fanOutRows).toBeUndefined();
    const ref = plain[0].commit.refs.find(r => r.type === "stash");
    assertDefined(ref, "stashRef");
    expect(ref.name).toBe("stash (2)");

    const both = buildGraph([
      makeCommit("uc", ["tip"], [ucRef]),
      makeCommit("tip", ["base"], [br("main", true), stashRef(1)]),
      makeCommit("base", []),
    ]);
    expect([findRow(both, "uc").nodeColumn, findRow(both, "tip").nodeColumn]).toEqual([0, 0]);
    expect(findRow(both, "tip").commit.refs.some(r => r.type === "stash")).toBe(true);
  });
});
