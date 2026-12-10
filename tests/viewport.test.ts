import { describe, expect, test } from "bun:test";
import { buildGraph, computeSingleViewportOffset, getMaxGraphColumns } from "../src/core/git/graph";
import type { GraphChar, RenderOptions } from "../src/tui/graph/render";
import { renderConnectorRow, renderGraphRow } from "../src/tui/graph/render";
import { edgeMarks, sliceGraphToViewport } from "../src/tui/graph/viewport";
import { br, graphCharsToAscii, makeCommit, printGraph } from "./test-helpers";

const charWidth = (chars: GraphChar[]) => chars.reduce((s, gc) => s + gc.char.length, 0);

describe("Viewport", () => {
  test("offset stays 0 on linear/fitting graphs and smoothly tracks high-column branches", () => {
    const linear = buildGraph([
      makeCommit("a", ["b"], [br("main", true)]),
      makeCommit("b", ["c"]),
      makeCommit("c", ["d"]),
      makeCommit("d", []),
    ]);
    printGraph(linear);
    const linMax = getMaxGraphColumns(linear);
    for (const limit of [linMax + 5, 2]) {
      let offset = 0;
      for (const row of linear) {
        offset = computeSingleViewportOffset(offset, row.nodeColumn, limit, linMax);
        expect(offset).toBe(0);
      }
    }

    const branched = buildGraph([
      makeCommit("m1", ["m2"], [br("main", true)]),
      ...Array.from({ length: 5 }, (_, i) => makeCommit(`f${i + 1}`, ["b1"], [br(`f${i + 1}`)])),
      makeCommit("m2", ["b1"]),
      makeCommit("b1", []),
    ]);
    printGraph(branched);
    const maxCols = getMaxGraphColumns(branched);
    for (const limit of [3, 4]) {
      let offset = 0;
      let maxNodeCol = 0;
      let maxNodeOffset = 0;
      for (const row of branched) {
        offset = computeSingleViewportOffset(offset, row.nodeColumn, limit, maxCols);
        expect(row.nodeColumn >= offset && row.nodeColumn < offset + limit).toBe(true);
        if (row.nodeColumn > maxNodeCol) {
          maxNodeCol = row.nodeColumn;
          maxNodeOffset = offset;
        }
      }
      if (maxNodeCol >= limit) expect(maxNodeOffset).toBeGreaterThan(0);
    }

    // Direct reactive offset transitions
    let off = computeSingleViewportOffset(0, 0, 4, 12);
    expect(off).toBe(0);
    off = computeSingleViewportOffset(off, 3, 4, 12);
    expect(off).toBe(0);
    off = computeSingleViewportOffset(off, 5, 4, 12);
    expect(off > 0 && 5 >= off && 5 < off + 4).toBe(true);
    off = computeSingleViewportOffset(off, 10, 4, 12);
    expect(10 >= off && 10 < off + 4 && off <= 8).toBe(true);
    off = computeSingleViewportOffset(off, 0, 4, 12);
    expect(0 >= off && 0 < off + 4).toBe(true);
    expect(computeSingleViewportOffset(5, 10, 12, 12)).toBe(0);
  });

  test("slices graph and connector rows to viewport width and skips slicing when full width fits", () => {
    const small = buildGraph([makeCommit("a", ["b"], [br("main", true)]), makeCommit("b", [])]);
    const smallMax = getMaxGraphColumns(small);
    const fullSmall = renderGraphRow(small[0], { padToColumns: smallMax });
    expect(sliceGraphToViewport(fullSmall, 0, smallMax, small[0], { padToColumns: smallMax })).toBe(fullSmall);

    const rows = buildGraph([
      makeCommit("c1", ["c2"], [br("main", true)]),
      makeCommit("f1", ["c3"], [br("f1")]),
      makeCommit("f2", ["c3"], [br("f2")]),
      makeCommit("f3", ["c3"], [br("f3")]),
      makeCommit("c2", ["c3"]),
      makeCommit("c3", []),
    ]);
    const maxCols = getMaxGraphColumns(rows);
    const opts: RenderOptions = { padToColumns: maxCols };
    for (const row of rows) {
      const full = renderGraphRow(row, opts);
      expect(charWidth(full)).toBe(maxCols * 2);
      expect(charWidth(sliceGraphToViewport(full, 0, 3, row, opts))).toBe(6);
      expect(charWidth(sliceGraphToViewport(renderConnectorRow(row, opts), 0, 2, row, opts))).toBe(4);
    }
  });

  test("Edge marks: a triangle for a hidden commit, a dashed end for a line that goes on", () => {
    const full = (text: string): GraphChar[] =>
      Array.from({ length: text.length / 2 }, (_, i) => text.slice(i * 2, i * 2 + 2)).flatMap(char =>
        char.startsWith("█")
          ? [
              { char: "█", color: "#node", bold: true },
              { char: char.slice(1), color: "#line" },
            ]
          : [{ char, color: "#line" }],
      );
    const marks = (row: string, node: number | null, depth = 2, max = 6) =>
      edgeMarks(full(row), 1, depth, max, node, "#6c7086");

    const lines = marks("█─┼─┼─╯     ", null);
    expect([graphCharsToAscii(lines.left), graphCharsToAscii(lines.right)]).toEqual(["╌─", "─╌"]);
    expect(lines.left.every(gc => gc.color === "#line")).toBe(true);

    const hidden = marks("█ │ │ │     ", 0);
    expect(graphCharsToAscii(hidden.left)).toBe("◀ ");
    expect(hidden.left[0]).toEqual({ char: "◀", color: "#node", bold: true });
    expect([
      graphCharsToAscii(marks("│ │ │ │ █   ", 4).left),
      graphCharsToAscii(marks("│ │ │ │ █   ", 4).right),
    ]).toEqual(["  ", " ▶"]);

    const both = marks("█─┼─┼─╯     ", 0);
    expect([graphCharsToAscii(both.left), graphCharsToAscii(both.right)]).toEqual(["◀─", "─╌"]);
    expect([both.left[0]?.color, both.left[1]?.color]).toEqual(["#node", "#line"]);

    expect([
      graphCharsToAscii(marks("│ │ │ │ │ │ ", null).left),
      graphCharsToAscii(marks("│ │ │ │ │ │ ", null).right),
    ]).toEqual(["  ", "  "]);
    const wide = marks("█─┼─┼─╯     ", 0, 6, 6);
    expect([graphCharsToAscii(wide.left), graphCharsToAscii(wide.right)]).toEqual(["", ""]);
  });
});
