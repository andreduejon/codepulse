import { describe, expect, test } from "bun:test";
import { buildGraph } from "../src/core/git/graph";
import { getColorForColumn, renderGraphRow } from "../src/tui/graph/render";
import { assertDefined, br, findRow, makeCommit, printGraph } from "./test-helpers";

const isTopCorner = (type: string) => type === "corner-top-right" || type === "corner-top-left";

describe("Lane Color Consistency", () => {
  test("new lanes at reused interior slots get fresh colors distinct from freed lanes", () => {
    const r1 = buildGraph([
      makeCommit("A", ["C"], [br("main", true)]),
      makeCommit("B", ["C"], [br("feature")]),
      makeCommit("C", ["D"]),
      makeCommit("D", ["F", "E"]),
      makeCommit("E", ["F"], [br("hotfix")]),
      makeCommit("F", []),
    ]);
    printGraph(r1);
    const corner1 = findRow(r1, "D").connectors.find(c => isTopCorner(c.type));
    assertDefined(corner1, "corner1");
    expect(corner1.color).not.toBe(findRow(r1, "B").nodeColor);
    expect(findRow(r1, "A").nodeColor).not.toBe(findRow(r1, "E").nodeColor);

    const r2 = buildGraph([
      makeCommit("A", ["B"], [br("main", true)]),
      ...["1", "2", "3", "4"].map(n => makeCommit(`B${n}`, ["D"], [br(`f${n}`)])),
      makeCommit("B", ["D", "E"]),
      makeCommit("E", ["D"], [br("hotfix")]),
      makeCommit("D", []),
    ]);
    const corner2 = findRow(r2, "B").connectors.find(c => isTopCorner(c.type));
    assertDefined(corner2, "corner2");
    expect(corner2.color).not.toBe(findRow(r2, "B4").nodeColor);
  });

  test("colors increase monotonically across lanes, match straight/column/rendered colors", () => {
    const three = buildGraph([
      makeCommit("A", ["D"], [br("main", true)]),
      makeCommit("B", ["D"], [br("feat1")]),
      makeCommit("C", ["D"], [br("feat2")]),
      makeCommit("D", []),
    ]);
    expect(new Set([three[0].nodeColor, three[1].nodeColor, three[2].nodeColor]).size).toBe(3);

    const COLORS = [
      "#f38ba8",
      "#a6e3a1",
      "#89b4fa",
      "#f9e2af",
      "#cba6f7",
      "#94e2d5",
      "#fab387",
      "#74c7ec",
      "#f2cdcd",
      "#89dceb",
      "#b4befe",
      "#eba0ac",
    ];
    const two = buildGraph([
      makeCommit("A", ["C"], [br("main", true)]),
      makeCommit("B", ["C"], [br("feature")]),
      makeCommit("C", []),
    ]);
    const rowA = findRow(two, "A");
    const rowB = findRow(two, "B");
    const straight = rowB.connectors.find(c => c.type === "straight" && c.column === 0);
    assertDefined(straight, "straight");
    expect(straight.color).toBe(rowA.nodeColor);
    expect(rowB.columns.slice(0, 2).map(c => c.color)).toEqual([rowA.nodeColor, rowB.nodeColor]);
    const glyph = renderGraphRow(rowA, { themeColors: COLORS }).find(gc => gc.char.includes("█"));
    assertDefined(glyph, "glyph");
    expect(glyph.color).toBe(getColorForColumn(rowA.nodeColor, COLORS));
  });
});
