/**
 * Test: verifies the sliding graph viewport functions.
 *
 * Covers: computeSingleViewportOffset, sliceGraphToViewport,
 * getMaxGraphColumns, edgeMarks, isOnNode.
 */
import { describe, expect, test } from "bun:test";
import { buildGraph, computeSingleViewportOffset, getMaxGraphColumns } from "../src/core/git/graph";
import type { GraphChar, RenderOptions } from "../src/tui/graph/render";
import { renderConnectorRow, renderGraphRow } from "../src/tui/graph/render";
import { edgeMarks, isOnNode, sliceGraphToViewport, withNodeColor } from "../src/tui/graph/viewport";
import { makeCommit, printGraph } from "./test-helpers";

describe("Viewport", () => {
  test("No sliding when depth limit >= max columns", () => {
    const commits = [
      makeCommit("c1", ["c2"], [{ name: "main", type: "branch", isCurrent: true }]),
      makeCommit("c2", ["c3"]),
      makeCommit("c3", []),
    ];

    const rows = buildGraph(commits);
    printGraph(rows);
    const maxCols = getMaxGraphColumns(rows);

    let offset = 0;
    for (const row of rows) {
      offset = computeSingleViewportOffset(offset, row.nodeColumn, maxCols + 5, maxCols);
      expect(offset).toBe(0);
    }
  });

  test("Basic sliding for branched graph", () => {
    const commits = [
      makeCommit("c1", ["c2"], [{ name: "main", type: "branch", isCurrent: true }]),
      makeCommit("f1", ["c3"], [{ name: "feat-1", type: "branch", isCurrent: false }]),
      makeCommit("f2", ["c3"], [{ name: "feat-2", type: "branch", isCurrent: false }]),
      makeCommit("f3", ["c3"], [{ name: "feat-3", type: "branch", isCurrent: false }]),
      makeCommit("f4", ["c3"], [{ name: "feat-4", type: "branch", isCurrent: false }]),
      makeCommit("c2", ["c3"]),
      makeCommit("c3", []),
    ];

    const rows = buildGraph(commits);
    printGraph(rows);
    const maxCols = getMaxGraphColumns(rows);

    const depthLimit = 3;
    let offset = 0;
    for (const row of rows) {
      offset = computeSingleViewportOffset(offset, row.nodeColumn, depthLimit, maxCols);
      const nc = row.nodeColumn;
      expect(nc >= offset && nc < offset + depthLimit).toBe(true);
    }
  });

  test("Smooth camera follow - offset doesn't jump unnecessarily", () => {
    const commits = [
      makeCommit("a", ["b"], [{ name: "main", type: "branch", isCurrent: true }]),
      makeCommit("b", ["c"]),
      makeCommit("c", ["d"]),
      makeCommit("d", []),
    ];

    const rows = buildGraph(commits);
    printGraph(rows);
    const maxCols = getMaxGraphColumns(rows);

    let offset = 0;
    for (const row of rows) {
      offset = computeSingleViewportOffset(offset, row.nodeColumn, 2, maxCols);
      expect(offset).toBe(0);
    }
  });

  test("Basic graph char slicing", () => {
    const commits = [
      makeCommit("c1", ["c2"], [{ name: "main", type: "branch", isCurrent: true }]),
      makeCommit("f1", ["c3"], [{ name: "f1", type: "branch", isCurrent: false }]),
      makeCommit("f2", ["c3"], [{ name: "f2", type: "branch", isCurrent: false }]),
      makeCommit("f3", ["c3"], [{ name: "f3", type: "branch", isCurrent: false }]),
      makeCommit("c2", ["c3"]),
      makeCommit("c3", []),
    ];

    const rows = buildGraph(commits);
    printGraph(rows);
    const maxCols = getMaxGraphColumns(rows);
    const opts: RenderOptions = { padToColumns: maxCols };

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const fullChars = renderGraphRow(row, opts);

      let fullWidth = 0;
      for (const gc of fullChars) fullWidth += gc.char.length;
      expect(fullWidth).toBe(maxCols * 2);

      const depthLimit = 3;
      const sliced = sliceGraphToViewport(fullChars, 0, depthLimit, row, opts);

      let slicedWidth = 0;
      for (const gc of sliced) slicedWidth += gc.char.length;
      expect(slicedWidth).toBe(depthLimit * 2);
    }
  });

  test("Edge marks: a triangle for a hidden commit, a dashed end for a line that goes on", () => {
    const muted = "#6c7086";
    /** A full-width row from text: two characters per column, the commit's block in its own color. */
    const full = (text: string): GraphChar[] =>
      Array.from({ length: text.length / 2 }, (_, i) => text.slice(i * 2, i * 2 + 2)).flatMap(char =>
        char.startsWith("█")
          ? [
              { char: "█", color: "#node", bold: true },
              { char: char.slice(1), color: "#line" },
            ]
          : [{ char, color: "#line" }],
      );
    const text = (chars: GraphChar[]) => chars.map(gc => gc.char).join("");
    // Columns 1 and 2 of 6 are visible.
    const marks = (row: string, node: number | null, depth = 2, max = 6) =>
      edgeMarks(full(row), 1, depth, max, node, muted);

    // A line that only goes on past an edge fades out: no triangle, no commit there.
    const lines = marks("█─┼─┼─╯     ", null);
    expect(text(lines.left)).toBe("╌─");
    expect(text(lines.right)).toBe("─╌");
    expect(lines.left.every(gc => gc.color === "#line")).toBe(true);

    // This row's commit is off-screen: a triangle on its side, in the commit's color.
    const hidden = marks("█ │ │ │     ", 0);
    expect(text(hidden.left)).toBe("◀ ");
    expect(hidden.left[0]).toEqual({ char: "◀", color: "#node", bold: true });
    expect(text(marks("│ │ │ │ █   ", 4).right)).toBe(" ▶");
    expect(text(marks("│ │ │ │ █   ", 4).left)).toBe("  ");

    // A line runs to the hidden commit: it leads into the triangle.
    const both = marks("█─┼─┼─╯     ", 0);
    expect(text(both.left)).toBe("◀─");
    expect(both.left[0]?.color).toBe("#node");
    expect(both.left[1]?.color).toBe("#line");
    expect(text(both.right)).toBe("─╌");

    // Lanes that only run down past the edges cut nothing.
    expect(text(marks("│ │ │ │ │ │ ", null).left)).toBe("  ");
    expect(text(marks("│ │ │ │ │ │ ", null).right)).toBe("  ");

    // Without scrolling, there are no edges.
    const wide = marks("█─┼─┼─╯     ", 0, 6, 6);
    expect(text(wide.left)).toBe("");
    expect(text(wide.right)).toBe("");
  });

  test("No slicing when viewport covers full width", () => {
    const commits = [makeCommit("a", ["b"], [{ name: "main", type: "branch", isCurrent: true }]), makeCommit("b", [])];

    const rows = buildGraph(commits);
    printGraph(rows);
    const maxCols = getMaxGraphColumns(rows);
    const opts: RenderOptions = { padToColumns: maxCols };

    const row = rows[0];
    const fullChars = renderGraphRow(row, opts);
    const sliced = sliceGraphToViewport(fullChars, 0, maxCols, row, opts);

    expect(sliced).toBe(fullChars);
  });

  test("Node at high column triggers rightward shift", () => {
    const commits = [
      makeCommit("m1", ["m2"], [{ name: "main", type: "branch", isCurrent: true }]),
      makeCommit("f1", ["b1"], [{ name: "f1", type: "branch", isCurrent: false }]),
      makeCommit("f2", ["b1"], [{ name: "f2", type: "branch", isCurrent: false }]),
      makeCommit("f3", ["b1"], [{ name: "f3", type: "branch", isCurrent: false }]),
      makeCommit("f4", ["b1"], [{ name: "f4", type: "branch", isCurrent: false }]),
      makeCommit("f5", ["b1"], [{ name: "f5", type: "branch", isCurrent: false }]),
      makeCommit("m2", ["b1"]),
      makeCommit("b1", []),
    ];

    const rows = buildGraph(commits);
    printGraph(rows);
    const maxCols = getMaxGraphColumns(rows);
    const depthLimit = 4;

    if (maxCols > depthLimit) {
      let offset = 0;
      let maxNodeCol = 0;
      let maxNodeOffset = 0;
      for (const row of rows) {
        offset = computeSingleViewportOffset(offset, row.nodeColumn, depthLimit, maxCols);
        if (row.nodeColumn > maxNodeCol) {
          maxNodeCol = row.nodeColumn;
          maxNodeOffset = offset;
        }
      }

      if (maxNodeCol >= depthLimit) {
        expect(maxNodeOffset).toBeGreaterThan(0);
        expect(maxNodeCol >= maxNodeOffset && maxNodeCol < maxNodeOffset + depthLimit).toBe(true);
      }
    }
  });

  test("Connector row slicing", () => {
    const commits = [
      makeCommit("c1", ["c2"], [{ name: "main", type: "branch", isCurrent: true }]),
      makeCommit("f1", ["c3"], [{ name: "f1", type: "branch", isCurrent: false }]),
      makeCommit("f2", ["c3"], [{ name: "f2", type: "branch", isCurrent: false }]),
      makeCommit("c2", ["c3"]),
      makeCommit("c3", []),
    ];

    const rows = buildGraph(commits);
    printGraph(rows);
    const maxCols = getMaxGraphColumns(rows);
    const opts: RenderOptions = { padToColumns: maxCols };

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const connChars = renderConnectorRow(row, opts);
      const depthLimit = 2;
      const sliced = sliceGraphToViewport(connChars, 0, depthLimit, row, opts);

      let slicedWidth = 0;
      for (const gc of sliced) slicedWidth += gc.char.length;
      expect(slicedWidth).toBe(depthLimit * 2);
    }
  });

  test("Single viewport offset (reactive scrolling)", () => {
    const depthLimit = 4;
    const maxColumns = 12;

    let offset = computeSingleViewportOffset(0, 0, depthLimit, maxColumns);
    expect(offset).toBe(0);

    offset = computeSingleViewportOffset(offset, 3, depthLimit, maxColumns);
    expect(offset).toBe(0);

    offset = computeSingleViewportOffset(offset, 5, depthLimit, maxColumns);
    expect(offset).toBeGreaterThan(0);
    expect(5 >= offset && 5 < offset + depthLimit).toBe(true);

    offset = computeSingleViewportOffset(offset, 10, depthLimit, maxColumns);
    expect(10 >= offset && 10 < offset + depthLimit).toBe(true);
    expect(offset).toBeLessThanOrEqual(maxColumns - depthLimit);

    offset = computeSingleViewportOffset(offset, 0, depthLimit, maxColumns);
    expect(0 >= offset && 0 < offset + depthLimit).toBe(true);

    offset = computeSingleViewportOffset(5, 10, maxColumns, maxColumns);
    expect(offset).toBe(0);
  });
});

describe("isOnNode", () => {
  const whole = { active: false, offset: 0, limit: 12 };
  test("both columns of the node's lane, nothing beside them", () => {
    // Lane 2 is drawn at columns 4 and 5.
    expect([3, 4, 5, 6].map(x => isOnNode(x, 2, whole))).toEqual([false, true, true, false]);
  });

  test("while the graph scrolls sideways, after the left edge's mark", () => {
    const scrolled = { active: true, offset: 3, limit: 6 };
    // Lane 4 is the second lane in sight: after the 2-column mark, at columns 4 and 5.
    expect([3, 4, 5, 6].map(x => isOnNode(x, 4, scrolled))).toEqual([false, true, true, false]);
  });

  test("a node out of sight is its triangle at that edge", () => {
    const scrolled = { active: true, offset: 3, limit: 6 };
    expect([0, 1, 2].map(x => isOnNode(x, 1, scrolled))).toEqual([true, true, false]);
    // The right edge's mark follows the six lanes in sight: columns 14 and 15.
    expect([13, 14, 15].map(x => isOnNode(x, 10, scrolled))).toEqual([false, true, true]);
  });
});

describe("withNodeColor", () => {
  const lighter = (color: string) => `${color}+`;
  test("only the node's character takes the colour, split out of a run it shares", () => {
    const row: GraphChar[] = [
      { char: "│ ", color: "red" },
      { char: "█─╮", color: "blue" },
    ];
    expect(withNodeColor(row, 1, lighter)).toEqual([
      { char: "│ ", color: "red" },
      { char: "█", color: "blue+" },
      { char: "─╮", color: "blue" },
    ]);
  });

  test("a blank where the node's column is stays as it is", () => {
    const row: GraphChar[] = [{ char: "  │", color: "red" }];
    expect(withNodeColor(row, 0, lighter)).toEqual(row);
  });
});
