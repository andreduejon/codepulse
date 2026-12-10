import { describe, expect, test } from "bun:test";
import { buildGraph } from "../src/core/git/graph";
import type { Connector } from "../src/core/git/types";
import { type GraphChar, renderFanOutRow } from "../src/tui/graph/render";
import {
  assertDefined,
  br,
  findRow,
  graphCharsToAscii,
  hasMergeConnectors,
  makeCommit,
  printGraph,
  THEME_COLORS,
} from "./test-helpers";

const isBottomCorner = (c: Connector) => c.type === "corner-bottom-right" || c.type === "corner-bottom-left";
const isTee = (c: Connector) => c.type === "tee-left" || c.type === "tee-right";

function assertConnectorsVisible(connectors: Connector[], rendered: GraphChar[]) {
  for (const conn of connectors) {
    if (conn.type === "empty") continue;
    let w = 0;
    let colStr = "";
    for (const gc of rendered) {
      if (w >= conn.column * 2 && w < (conn.column + 1) * 2) colStr += gc.char;
      w += gc.char.length;
    }
    if (colStr.length > 0) expect(colStr.trim().length).toBeGreaterThan(0);
  }
}

describe("Fan-Out", () => {
  test("basic fan-out has matched corner/tee pairs and clears closed columns on commit row", () => {
    const rows = buildGraph([
      makeCommit("a1", ["d1"], [br("feat-A")], "feat-A work"),
      makeCommit("b1", ["d1"], [br("feat-B")], "feat-B work"),
      makeCommit("d1", ["d0"], [br("develop", true)], "develop tip"),
      makeCommit("d0", [], [], "initial"),
    ]);
    printGraph(rows);
    const d1 = findRow(rows, "d1");
    assertDefined(d1.fanOutRows, "d1.fanOutRows");
    expect(d1.fanOutRows.length).toBeGreaterThan(0);
    for (const fo of d1.fanOutRows) {
      const corners = fo.filter(isBottomCorner);
      expect(corners).toHaveLength(1);
      const right = corners[0].column > d1.nodeColumn;
      expect(corners[0].type).toBe(right ? "corner-bottom-right" : "corner-bottom-left");
      const tees = fo.filter(c => isTee(c) && c.column === d1.nodeColumn);
      expect(tees).toHaveLength(1);
      expect(tees[0].type).toBe(right ? "tee-left" : "tee-right");
      expect(d1.connectors.some(c => c.column === corners[0].column && c.type === "straight")).toBe(false);
    }
  });

  test("three-branch fan-out orders farthest lane first and keeps crossings well-formed", () => {
    const rows = buildGraph([
      makeCommit("a1", ["d1"], [br("feat-A")], "feat-A"),
      makeCommit("b1", ["d1"], [br("feat-B")], "feat-B"),
      makeCommit("c1", ["d1"], [br("feat-C")], "feat-C"),
      makeCommit("d1", ["d0"], [br("develop", true)], "develop"),
      makeCommit("d0", [], [], "initial"),
    ]);
    printGraph(rows);
    const d1 = findRow(rows, "d1");
    assertDefined(d1.fanOutRows, "d1.fanOutRows");
    expect(d1.fanOutRows.length).toBeGreaterThanOrEqual(2);
    const dists = d1.fanOutRows.flatMap(fo => fo.filter(isBottomCorner).map(c => Math.abs(c.column - d1.nodeColumn)));
    for (let i = 1; i < dists.length; i++) expect(dists[i - 1]).toBeGreaterThanOrEqual(dists[i]);
    const first = d1.fanOutRows[0];
    const tee = first.find(isTee);
    const corner = first.find(isBottomCorner);
    if (tee && corner) {
      const [lo, hi] = [Math.min(tee.column, corner.column), Math.max(tee.column, corner.column)];
      expect(first.filter(c => c.column > lo && c.column < hi).every(c => c.type !== undefined && c.column >= 0)).toBe(
        true,
      );
    }
  });

  test("fan-out + opposite-side merge combines into one row with visible corner glyphs", () => {
    for (const [m, a, b, d, m0, d0, mb, ab, bb, db] of [
      ["m1", "f1", "g1", "d1", "m0", "d0", "main", "feat-F", "feat-G", "develop"],
      ["t1", "x1", "y1", "r1", "t0", "r0", "trunk", "hotfix-X", "hotfix-Y", "release"],
      ["p1", "h1", "k1", "s1", "p0", "s0", "prod", "fix-H", "fix-K", "staging"],
    ] as const) {
      const rows = buildGraph([
        makeCommit(m, [m0], [br(mb)]),
        makeCommit(a, [d], [br(ab)]),
        makeCommit(b, [d], [br(bb)]),
        makeCommit(d, [d0, m], [br(db, true)]),
        makeCommit(m0, []),
        makeCommit(d0, []),
      ]);
      printGraph(rows);
      const row = findRow(rows, d);
      assertDefined(row.fanOutRows, "fanOutRows");
      const lastFO = row.fanOutRows.at(-1);
      assertDefined(lastFO, "lastFO");
      const foCorner = lastFO.find(isBottomCorner);
      expect(foCorner).toBeDefined();
      const topCorner = lastFO.find(c => c.type === "corner-top-left" || c.type === "corner-top-right");
      const teeAtMerge = lastFO.find(c => isTee(c) && c.column !== row.nodeColumn);
      const mergeHoriz = lastFO.find(c => c.type === "horizontal" && c.column !== foCorner?.column);
      expect(Boolean(topCorner || teeAtMerge || mergeHoriz)).toBe(true);
      expect(row.connectors.some(c => c.column !== row.nodeColumn && hasMergeConnectors([c]))).toBe(false);
      for (const foRow of row.fanOutRows) {
        const rendered = renderFanOutRow(foRow, { themeColors: THEME_COLORS });
        const str = graphCharsToAscii(rendered);
        assertConnectorsVisible(foRow, rendered);
        if (foRow.some(c => c.type === "corner-top-left")) expect(str.includes("╭") || str.includes("┬")).toBe(true);
        if (foRow.some(c => c.type === "corner-top-right")) expect(str.includes("╮") || str.includes("┬")).toBe(true);
      }
      if (topCorner) {
        const str = graphCharsToAscii(renderFanOutRow(lastFO, { themeColors: THEME_COLORS }));
        const glyph = str.slice(topCorner.column * 2, topCorner.column * 2 + 2).trim();
        expect(glyph.includes("╭") || glyph.includes("╮") || glyph.includes("┬")).toBe(true);
      }
    }
  });

  test("fan-out + same-side merge keeps separate commit connectors without absorbing top corners", () => {
    const rows = buildGraph([
      makeCommit("f1", ["d1"], [br("feat-F", true)]),
      makeCommit("g1", ["d1"], [br("feat-G")]),
      makeCommit("m1", ["m0"], [br("main")]),
      makeCommit("d1", ["d0", "m1"], [br("develop")]),
      makeCommit("m0", []),
      makeCommit("d0", []),
    ]);
    printGraph(rows);
    const d1 = findRow(rows, "d1");
    const lastFO = d1.fanOutRows?.at(-1);
    if (lastFO?.some(isBottomCorner)) {
      const commitMB = d1.connectors.filter(c => c.column !== d1.nodeColumn && hasMergeConnectors([c]));
      if (commitMB.length > 0) {
        expect(
          lastFO.some(
            c =>
              (isTee(c) || c.type === "corner-top-right" || c.type === "corner-top-left") && c.column !== d1.nodeColumn,
          ),
        ).toBe(false);
      }
    }
  });

  test("synthetic fan-out corner rendering and crossings", () => {
    const merged = graphCharsToAscii(
      renderFanOutRow(
        [
          { type: "straight", color: 0, column: 0 },
          { type: "tee-left", color: 1, column: 1 },
          { type: "horizontal", color: 2, column: 2 },
          { type: "corner-top-right", color: 2, column: 3 },
        ],
        { themeColors: THEME_COLORS },
        1,
        true,
      ),
    );
    expect(merged).toContain("╮");
    expect(merged.includes("  ╮") || merged.endsWith("  ")).toBe(false);
    expect(merged.startsWith("│")).toBe(true);
    expect(merged).toContain("█");

    const crossed = graphCharsToAscii(
      renderFanOutRow(
        [
          { type: "straight", color: 0, column: 0 },
          { type: "tee-left", color: 1, column: 1 },
          { type: "horizontal", color: 3, column: 2 },
          { type: "corner-top-right", color: 2, column: 3 },
          { type: "horizontal", color: 3, column: 3 },
          { type: "corner-bottom-right", color: 3, column: 4 },
        ],
        { themeColors: THEME_COLORS },
      ),
    );
    expect(crossed).toContain("┬");
    expect(crossed).toContain("╯");

    for (const [type, glyph] of [
      ["corner-bottom-right", "╯"],
      ["corner-bottom-left", "╰"],
      ["corner-top-right", "╮"],
      ["corner-top-left", "╭"],
    ] as const) {
      const str = graphCharsToAscii(renderFanOutRow([{ type, color: 0, column: 0 }], { themeColors: THEME_COLORS }));
      expect(str).toContain(glyph);
      expect(str.trim().length).toBeGreaterThan(0);
    }
  });
});
