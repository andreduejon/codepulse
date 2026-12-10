import { describe, expect, test } from "bun:test";
import { buildGraph } from "../src/core/git/graph";
import { type GraphChar, type RenderOptions, renderFanOutRow, renderGraphRow } from "../src/tui/graph/render";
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

const renderOpts = (padToColumns?: number): RenderOptions => ({ themeColors: THEME_COLORS, padToColumns });
const hasChar = (chars: GraphChar[], ch: string) => chars.some(gc => gc.char.includes(ch));
const charWidth = (chars: GraphChar[]) => chars.reduce((sum, gc) => sum + gc.char.length, 0);

describe("Block Commit", () => {
  test("linear commits render █ with trailing space and never ●", () => {
    const rows = buildGraph([
      makeCommit("c3", ["c2"], [br("main", true)]),
      makeCommit("c2", ["c1"]),
      makeCommit("c1", []),
    ]);
    printGraph(rows);
    for (const row of rows) {
      const chars = renderGraphRow(row, renderOpts());
      expect(hasChar(chars, "█")).toBe(true);
      expect(hasChar(chars, "●")).toBe(false);
    }
    expect(renderGraphRow(rows[0], renderOpts()).some(gc => gc.char === "█ ")).toBe(true);
  });

  test("merge commit renders █ followed by ─ on right connection", () => {
    const rows = buildGraph([
      makeCommit("m1", ["c1", "f1"], [br("main", true)], "Merge feature"),
      makeCommit("f1", ["c1"], [br("feature")]),
      makeCommit("c1", []),
    ]);
    printGraph(rows);
    const chars = renderGraphRow(rows[0], renderOpts());
    expect(hasChar(chars, "█")).toBe(true);
    expect(hasChar(chars, "●")).toBe(false);
    expect(graphCharsToAscii(chars)).toContain("█─");
    expect(graphCharsToAscii(renderGraphRow(rows[0], {}))).toContain("█─");
  });

  test("fan-out rows draw colored ├/├─ above commit, █ on merged commit row, and match padded width", () => {
    const rows = buildGraph([
      makeCommit("c1", ["p1"], [br("branch-a")]),
      makeCommit("c2", ["p1"], [br("branch-b")]),
      makeCommit("c3", ["p1"], [br("branch-c")]),
      makeCommit("p1", [], [br("main", true)]),
    ]);
    printGraph(rows);
    const padCols = Math.max(...rows.map(r => r.columns.length));
    const p1 = findRow(rows, "p1");
    assertDefined(p1.fanOutRows, "p1.fanOutRows");
    expect(p1.fanOutRows.length).toBeGreaterThanOrEqual(2);
    expect(hasMergeConnectors(p1.connectors)).toBe(false);
    expect(p1.fanOutRows.length - 1).toBeGreaterThanOrEqual(1);

    const commitChars = renderGraphRow(p1, renderOpts());
    const commitBlock = commitChars.find(gc => gc.char.includes("█"));
    assertDefined(commitBlock, "commitBlock");
    const paddedCommitWidth = charWidth(renderGraphRow(p1, renderOpts(padCols)));

    for (const fo of p1.fanOutRows) {
      const above = renderFanOutRow(fo, renderOpts(), p1.nodeColumn);
      expect(hasChar(above, "█")).toBe(false);
      expect(hasChar(above, "├")).toBe(true);
      expect(graphCharsToAscii(above)).toContain("├─");
      expect(above.find(gc => gc.char.includes("├"))?.color).toBe(commitBlock.color);
      const asCommit = renderFanOutRow(fo, renderOpts(), p1.nodeColumn, true);
      expect(hasChar(asCommit, "█")).toBe(true);
      expect(hasChar(asCommit, "├")).toBe(false);
      expect(asCommit.find(gc => gc.char.includes("█"))?.color).toBe(commitBlock.color);
      expect(charWidth(renderFanOutRow(fo, renderOpts(padCols)))).toBe(paddedCommitWidth);
    }
  });

  test("left-connection node renders without trailing dash and places connectors between parent and node", () => {
    const rows = buildGraph([
      makeCommit("c1", ["p1"], [br("feat-A")]),
      makeCommit("p1", ["root"], [br("main", true)]),
      makeCommit("c2", ["p1"], [br("feat-B")]),
      makeCommit("root", []),
    ]);
    printGraph(rows);
    const c2 = findRow(rows, "c2");
    const p1 = findRow(rows, "p1");
    const nodeChar = renderGraphRow(c2, {}).find(gc => gc.char.includes("█"));
    assertDefined(nodeChar, "nodeChar");
    expect(nodeChar.char).not.toContain("─");
    if (c2.nodeColumn > p1.nodeColumn) {
      expect(
        c2.connectors.some(
          c => c.column < c2.nodeColumn && c.column >= p1.nodeColumn && !["straight", "empty", "node"].includes(c.type),
        ),
      ).toBe(true);
    }
  });

  test("fan-out merge optimization vs skip when commit has merge connectors", () => {
    const simple = findRow(
      buildGraph([
        makeCommit("c1", ["p1"], [br("a")]),
        makeCommit("c2", ["p1"], [br("b")]),
        makeCommit("p1", [], [br("main", true)]),
      ]),
      "p1",
    );
    expect(hasMergeConnectors(simple.connectors)).toBe(false);
    expect(simple.fanOutRows?.length).toBeGreaterThanOrEqual(1);

    const merged = findRow(
      buildGraph([
        makeCommit("c1", ["m1"], [br("a")]),
        makeCommit("c2", ["m1"], [br("b")]),
        makeCommit("m1", ["p1", "f1"], [br("main", true)]),
        makeCommit("f1", ["p1"], [br("feature")]),
        makeCommit("p1", []),
      ]),
      "m1",
    );
    expect(merged.fanOutRows?.length).toBeGreaterThan(0);
    expect(hasMergeConnectors(merged.connectors)).toBe(true);
  });

  test("no ● in any rendered output across complex multi-merge graph", () => {
    const rows = buildGraph([
      makeCommit("d4", ["m2"], [br("develop", true)]),
      makeCommit("m2", ["d3", "f2"]),
      makeCommit("f2", ["d2"], [br("feature-2")]),
      makeCommit("d3", ["m1"]),
      makeCommit("m1", ["d2", "f1"]),
      makeCommit("f1", ["d1"], [br("feature-1")]),
      makeCommit("d2", ["d1"]),
      makeCommit("d1", []),
    ]);
    printGraph(rows);
    const padCols = Math.max(...rows.map(r => r.columns.length));
    for (const row of rows) {
      expect(hasChar(renderGraphRow(row, renderOpts(padCols)), "●")).toBe(false);
      for (const fo of row.fanOutRows ?? []) {
        for (const asCommit of [false, true]) {
          expect(hasChar(renderFanOutRow(fo, renderOpts(padCols), row.nodeColumn, asCommit), "●")).toBe(false);
        }
      }
    }
  });
});
