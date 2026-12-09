import { describe, expect, test } from "bun:test";
import { buildGraph, computeBrightColumns } from "../src/core/git/graph";
import { assertDefined, findRow, makeCommit, printGraph } from "./test-helpers";

const brightByRow = (result: ReturnType<typeof computeBrightColumns>) =>
  Object.fromEntries([...result.vertical].map(([hash, columns]) => [hash, [...columns].sort()]));

const branchRef = (name: string, isCurrent = false) => [{ name, type: "branch" as const, isCurrent }];

const expectSpan = (cols: Set<number>, a: number, b: number) => {
  for (let c = Math.min(a, b); c <= Math.max(a, b); c++) expect(cols.has(c)).toBe(true);
};

describe("computeBrightColumns", () => {
  test("same-column linear chain, empty set, single node, and intermediate passthrough", () => {
    const linear = buildGraph([
      makeCommit("a", ["b"], branchRef("main", true)),
      makeCommit("b", ["c"]),
      makeCommit("c", []),
    ]);
    printGraph(linear);

    const empty = computeBrightColumns(new Set(), linear);
    expect([empty.vertical.size, empty.fanOutHorizontal.size, empty.commitHorizontal.size]).toEqual([0, 0, 0]);

    const twoNode = buildGraph([makeCommit("a", ["b"], branchRef("main", true)), makeCommit("b", [])]);
    const single = computeBrightColumns(new Set(["a"]), twoNode);
    expect(brightByRow(single)).toEqual({ a: [0] });
    expect([single.fanOutHorizontal.size, single.commitHorizontal.size]).toEqual([0, 0]);

    const full = computeBrightColumns(new Set(["a", "b", "c"]), linear);
    expect(brightByRow(full)).toEqual({ a: [0], b: [0], c: [0] });
    expect(full.fanOutHorizontal.size).toBe(0);

    // Skipping intermediate b still brightens its passthrough column
    const skipped = computeBrightColumns(new Set(["a", "c"]), linear);
    expect(skipped.vertical.get("b")?.has(findRow(linear, "a").nodeColumn)).toBe(true);
    expect(findRow(linear, "b").columns[findRow(linear, "a").nodeColumn]?.active).toBe(true);
  });

  test("different-column ancestry pairs brighten only the matching fan-out row and span [lo..hi]", () => {
    const two = buildGraph([
      makeCommit("a1", ["d1"], branchRef("feat-A")),
      makeCommit("b1", ["d1"], branchRef("feat-B")),
      makeCommit("d1", ["d0"], branchRef("develop", true)),
      makeCommit("d0", []),
    ]);
    const a1 = findRow(two, "a1");
    const d1 = findRow(two, "d1");
    const rTwo = computeBrightColumns(new Set(["a1", "d1"]), two);
    expect(rTwo.vertical.get("a1")?.has(a1.nodeColumn)).toBe(true);
    expect(rTwo.vertical.get("d1")?.has(d1.nodeColumn)).toBe(true);
    expect(rTwo.vertical.has("d0")).toBe(false);
    expect(rTwo.fanOutHorizontal.has("d0")).toBe(false);
    expect(rTwo.fanOutHorizontal.has("a1")).toBe(false);
    if (a1.nodeColumn !== d1.nodeColumn) {
      const foMap = rTwo.fanOutHorizontal.get("d1");
      assertDefined(foMap, "fanOutHorizontal for d1");
      expect(foMap.size).toBe(1);
      expectSpan([...foMap.values()][0], a1.nodeColumn, d1.nodeColumn);
    }

    const three = buildGraph([
      makeCommit("a1", ["d1"], branchRef("feat-A")),
      makeCommit("b1", ["d1"], branchRef("feat-B")),
      makeCommit("c1", ["d1"], branchRef("feat-C")),
      makeCommit("d1", ["d0"], branchRef("develop", true)),
      makeCommit("d0", []),
    ]);
    const rThree = computeBrightColumns(new Set(["a1", "d1"]), three);
    const a1Col = findRow(three, "a1").nodeColumn;
    const d1Three = findRow(three, "d1");
    if (a1Col !== d1Three.nodeColumn) {
      const foMap = rThree.fanOutHorizontal.get("d1");
      assertDefined(foMap, "fanOutHorizontal for d1");
      expect(foMap.size).toBe(1);
      const [foIdx] = [...foMap.keys()];
      assertDefined(d1Three.fanOutRows, "fanOutRows on d1");
      expect(
        d1Three.fanOutRows[foIdx].some(
          c => c.column === a1Col && (c.type === "corner-bottom-right" || c.type === "corner-bottom-left"),
        ),
      ).toBe(true);
    }
  });

  test("intermediate row passthrough and commit-row horizontal brightening", () => {
    const simple = buildGraph([
      makeCommit("m1", ["m2"], branchRef("main", true)),
      makeCommit("f1", ["m2"], branchRef("feat")),
      makeCommit("m2", []),
    ]);
    const rSimple = computeBrightColumns(new Set(["m1", "m2"]), simple);
    const validCols = new Set([findRow(simple, "m1").nodeColumn, findRow(simple, "m2").nodeColumn]);
    expect(rSimple.vertical.get("m1")?.has(findRow(simple, "m1").nodeColumn)).toBe(true);
    expect(rSimple.vertical.get("m2")?.has(findRow(simple, "m2").nodeColumn)).toBe(true);
    for (const col of rSimple.vertical.get("f1") ?? []) expect(validCols.has(col)).toBe(true);

    const merged = buildGraph([
      makeCommit("m1", ["d1", "f1"], branchRef("main", true)),
      makeCommit("f1", ["d1"], branchRef("feature")),
      makeCommit("d1", []),
    ]);
    const m1 = findRow(merged, "m1");
    const f1 = findRow(merged, "f1");
    const d1 = findRow(merged, "d1");
    if (f1.nodeColumn !== d1.nodeColumn) {
      const rMerge = computeBrightColumns(new Set(["f1", "d1"]), merged);
      const foMap = rMerge.fanOutHorizontal.get("d1");
      const chMap = rMerge.commitHorizontal.get("d1");
      expect(Boolean(foMap?.size || chMap?.size)).toBe(true);
      if (chMap?.size) expectSpan(chMap, f1.nodeColumn, d1.nodeColumn);
    }
    if (m1.nodeColumn === d1.nodeColumn) {
      expect(computeBrightColumns(new Set(["m1", "d1"]), merged).commitHorizontal.has("d1")).toBe(false);
    }
  });

  test("lane-switch chain: fanOutHorizontal bridges columns, intermediate picks childCol only, fanOutVertical tracks straights", () => {
    const rows = buildGraph([
      makeCommit("s1", ["c2"], branchRef("side1")),
      makeCommit("c1", ["c2"], branchRef("main", true)),
      makeCommit("s2", ["c3"], branchRef("side2")),
      makeCommit("c2", ["c3"]),
      makeCommit("c3", []),
    ]);
    const c1 = findRow(rows, "c1");
    const c2 = findRow(rows, "c2");
    const c3 = findRow(rows, "c3");
    const s2 = findRow(rows, "s2");
    expect(c2.nodeColumn).toBe(c3.nodeColumn);
    expect(c1.nodeColumn).not.toBe(c2.nodeColumn);

    const result = computeBrightColumns(new Set(["c1", "c2", "c3"]), rows);
    expect(result.vertical.get("c1")?.has(c1.nodeColumn)).toBe(true);
    expect(result.vertical.get("c2")?.has(c2.nodeColumn)).toBe(true);
    expect(result.vertical.get("c3")?.has(c2.nodeColumn)).toBe(true);
    expect(result.vertical.get("s2")?.has(c1.nodeColumn)).toBe(true);
    expect(result.vertical.get("s2")?.has(c2.nodeColumn)).toBeFalsy();
    expect(s2.columns[c1.nodeColumn]?.active).toBe(true);
    expect(c2.columns[c1.nodeColumn]?.active).toBe(false);
    expect(result.vertical.get("c2")?.has(c1.nodeColumn)).toBeFalsy();
    expect(result.fanOutVertical.get("c2")?.has(c1.nodeColumn)).toBeFalsy();

    const foMap = result.fanOutHorizontal.get("c2");
    assertDefined(foMap, "fanOutHorizontal for c2");
    expect(foMap.size).toBe(1);
    expectSpan([...foMap.values()][0], c1.nodeColumn, c2.nodeColumn);

    // When an earlier fan-out row has a straight at f1Col (forming a ┼), fanOutVertical includes f1Col
    const withCrossing = buildGraph([
      makeCommit("s1", ["d1"], branchRef("side")),
      makeCommit("f1", ["d1"], branchRef("feat-F")),
      makeCommit("g1", ["d1"], branchRef("feat-G")),
      makeCommit("d1", ["d0"], branchRef("develop", true)),
      makeCommit("d0", []),
    ]);
    const f1Col = findRow(withCrossing, "f1").nodeColumn;
    const d1Row = findRow(withCrossing, "d1");
    const rCross = computeBrightColumns(new Set(["f1", "d1", "d0"]), withCrossing);
    expect(d1Row.columns[f1Col]?.active).toBeFalsy();
    expect(d1Row.fanOutRows?.some(fo => fo.some(c => c.column === f1Col && c.type === "straight"))).toBe(true);
    expect(rCross.fanOutVertical.get("d1")?.has(f1Col)).toBe(true);
  });

  test("trailing rows extend past unloaded parent; leading rows never extend above first ancestry node", () => {
    const unloaded = buildGraph([
      makeCommit("a", ["b"], branchRef("main", true)),
      makeCommit("b", ["unloaded"]),
      makeCommit("c", ["d"]),
      makeCommit("d", []),
    ]);
    const rUnloaded = computeBrightColumns(new Set(["a", "b"]), unloaded);
    const bCol = findRow(unloaded, "b").nodeColumn;
    expect(rUnloaded.vertical.get("c")?.has(bCol)).toBe(true);
    expect(rUnloaded.vertical.get("d")?.has(bCol)).toBe(true);

    // Commits merging d1 as second parent sit above d1 on its active lane, but stay dim
    const mergedAbove = buildGraph([
      makeCommit("b1", ["z", "d1"]),
      makeCommit("c1", ["z", "d1"]),
      makeCommit("d1", ["d0"], branchRef("main", true)),
      makeCommit("z", ["d0"]),
      makeCommit("d0", []),
    ]);
    const d1Col = findRow(mergedAbove, "d1").nodeColumn;
    expect(mergedAbove[1]?.columns[d1Col]?.active).toBe(true);
    const rMergedAbove = computeBrightColumns(new Set(["d1", "d0"]), mergedAbove);
    expect(rMergedAbove.vertical.get("b1")?.has(d1Col) ?? false).toBe(false);
    expect(rMergedAbove.vertical.get("c1")?.has(d1Col) ?? false).toBe(false);

    // No leading extension at row 0 or when lane is inactive above first ancestry node
    const top = buildGraph([makeCommit("a", ["b"], branchRef("main", true)), makeCommit("b", [])]);
    expect(brightByRow(computeBrightColumns(new Set(["a", "b"]), top))).toEqual({ a: [0], b: [0] });

    const sideAbove = buildGraph([
      makeCommit("s1", ["b"], branchRef("side")),
      makeCommit("a", ["b"], branchRef("main", true)),
      makeCommit("b", []),
    ]);
    expect(findRow(sideAbove, "a").nodeColumn).toBe(1);
    expect(brightByRow(computeBrightColumns(new Set(["a", "b"]), sideAbove))).toEqual({ a: [1], b: [0] });
  });

  test("fanOutNodeFrom: dim for selected node alone, 0 for straight child, joining line index for side child", () => {
    const rows = buildGraph([
      makeCommit("a1", ["d1"]),
      makeCommit("b1", ["d1"]),
      makeCommit("c1", ["d1"]),
      makeCommit("d1", ["d0"], branchRef("main", true)),
      makeCommit("d0", []),
    ]);
    expect(computeBrightColumns(new Set(["d1", "d0"]), rows).fanOutNodeFrom.has("d1")).toBe(false);
    expect(computeBrightColumns(new Set(["a1", "d1", "d0"]), rows).fanOutNodeFrom.get("d1")).toBe(0);
    expect(computeBrightColumns(new Set(["c1", "d1", "d0"]), rows).fanOutNodeFrom.get("d1")).toBe(0);
    expect(computeBrightColumns(new Set(["b1", "d1", "d0"]), rows).fanOutNodeFrom.get("d1")).toBe(1);
  });
});
