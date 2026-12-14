/** The rendered graph's characters cut to the columns the viewport shows, and the marks at its edges. */
import type { GraphRow } from "../../core/git/types";
import { COMPACT_THRESHOLD_WIDTH, MEDIUM_THRESHOLD_WIDTH } from "../constants";
import type { GraphChar, RenderOptions } from "./render";

/** The most graph columns (lanes) the graph shows, in the wide layout; commits on lanes beyond are still laid out. */
export const MAX_GRAPH_COLUMNS = 12;

/**
 * How many lanes the graph shows in a terminal this wide: 6 in the narrow layout, 9 in the medium one, 12 in the wide
 * one. A graph with more scrolls sideways to the cursor's lane; one with fewer takes only its own width.
 */
export function graphLaneLimit(terminalWidth: number): number {
  if (terminalWidth < MEDIUM_THRESHOLD_WIDTH) return 6;
  if (terminalWidth < COMPACT_THRESHOLD_WIDTH) return 9;
  return MAX_GRAPH_COLUMNS;
}

/**
 * Slice a rendered GraphChar[] array to the viewport window.
 *
 * Each graph column occupies 2 characters. The viewport shows columns
 * [viewportOffset, viewportOffset + depthLimit). Pure slicer — no edge
 * decoration. Edge indicators (◀/▶) are handled separately by the component.
 *
 * @param chars - The full-width rendered GraphChar[] from renderGraphRow / renderConnectorRow / renderFanOutRow
 * @param viewportOffset - The first visible column index
 * @param depthLimit - Number of columns in the viewport
 * @param row - The GraphRow (used for early-exit check)
 * @param opts - RenderOptions (for padToColumns check)
 * @returns Sliced GraphChar[] fitting within depthLimit columns
 */
export function sliceGraphToViewport(
  chars: GraphChar[],
  viewportOffset: number,
  depthLimit: number,
  row: GraphRow,
  opts: RenderOptions = {},
): GraphChar[] {
  // No slicing needed
  if (viewportOffset === 0 && depthLimit >= (opts.padToColumns ?? row.columns.length)) {
    return chars;
  }

  const padColor = opts.padColor ?? "#6c7086";

  // Each graph column = 2 character positions. The viewport covers char
  // positions [startCharPos, endCharPos). Instead of flattening the entire
  // GraphChar[] to per-character entries, we walk the sparse array and only
  // emit entries that overlap with the viewport window.
  const startCharPos = viewportOffset * 2;
  const endCharPos = (viewportOffset + depthLimit) * 2;

  const result: GraphChar[] = [];
  let pos = 0; // current character position in the full-width row

  for (const gc of chars) {
    const gcLen = gc.char.length;
    const gcEnd = pos + gcLen;

    if (gcEnd <= startCharPos) {
      // Entirely before viewport — skip
      pos = gcEnd;
      continue;
    }
    if (pos >= endCharPos) {
      // Past viewport — done
      break;
    }

    if (pos >= startCharPos && gcEnd <= endCharPos) {
      // Entirely within viewport — emit as-is
      result.push(gc);
    } else {
      // Partially overlapping — need to split.
      // This happens when a 2-char entry straddles the viewport boundary.
      const clipStart = Math.max(0, startCharPos - pos);
      const clipEnd = Math.min(gcLen, endCharPos - pos);
      for (let i = clipStart; i < clipEnd; i++) {
        result.push({ char: gc.char[i], color: gc.color, bold: gc.bold });
      }
    }

    pos = gcEnd;
  }

  // Pad if the rendered content didn't fill the viewport
  const targetWidth = depthLimit * 2;
  let currentWidth = 0;
  for (const gc of result) currentWidth += gc.char.length;
  while (currentWidth < targetWidth) {
    result.push({ char: "  ", color: padColor });
    currentWidth += 2;
  }

  return result;
}

/** The marks at the graph's two edges while it scrolls sideways (empty when it does not). */
export interface EdgeMarks {
  left: GraphChar[];
  right: GraphChar[];
}

/** The character at a position of a full-width row (entries may hold one or two characters). */
function charAt(chars: GraphChar[], position: number): GraphChar | null {
  let pos = 0;
  for (const gc of chars) {
    if (position < pos + gc.char.length)
      return { char: gc.char[position - pos] ?? " ", color: gc.color, bold: gc.bold };
    pos += gc.char.length;
  }
  return null;
}

/**
 * Marks for the graph's left and right edges while it scrolls sideways, one 2-character column each. A triangle
 * means this row's commit is off-screen on that side (`◀ `, ` ▶`). A line that runs past the edge continues into the
 * column: into the triangle when it leads to that hidden commit (`◀─`, `─▶`), into a dashed end when it just goes
 * on (`╌─`, `─╌`). So a triangle always means a commit, and a line never seems to start from nothing. The triangle
 * takes the hidden commit's color (dimmed with it), so it shows which branch is off-screen.
 *
 * @param fullChars - The row at full width, before slicing
 * @param nodeColumn - The commit's column on a commit row; null for connector and fan-out rows
 * @param color - For a triangle whose commit has no block to take the color from; lines keep their own color
 */
export function edgeMarks(
  fullChars: GraphChar[],
  viewportOffset: number,
  depthLimit: number,
  maxColumns: number,
  nodeColumn: number | null,
  color: string,
): EdgeMarks {
  if (depthLimit >= maxColumns) return { left: [], right: [] };
  const viewportEnd = viewportOffset + depthLimit;

  // A horizontal crosses an edge when the filler between the two columns there is a line.
  const leftFiller = viewportOffset > 0 ? charAt(fullChars, viewportOffset * 2 - 1) : null;
  const rightFiller = charAt(fullChars, viewportEnd * 2 - 1);
  const leftLine = leftFiller?.char === "─" ? leftFiller.color : null;
  const rightLine = rightFiller?.char === "─" ? rightFiller.color : null;
  const hiddenLeft = nodeColumn !== null && nodeColumn < viewportOffset;
  const hiddenRight = nodeColumn !== null && nodeColumn >= viewportEnd;
  const block = nodeColumn !== null ? charAt(fullChars, nodeColumn * 2) : null;
  const node: Omit<GraphChar, "char"> = block && block.char !== " " ? block : { color };

  const outer = (hidden: boolean, line: string | null, triangle: string): GraphChar =>
    hidden
      ? { char: triangle, color: node.color, bold: node.bold }
      : line
        ? { char: "╌", color: line }
        : { char: " ", color };
  const inner = (line: string | null): GraphChar => (line ? { char: "─", color: line } : { char: " ", color });

  return {
    left: [outer(hiddenLeft, leftLine, "◀"), inner(leftLine)],
    right: [inner(rightLine), outer(hiddenRight, rightLine, "▶")],
  };
}

/**
 * The column of a commit row's graph (from its left edge, as drawn) its node starts at: its lane's first, or the
 * triangle's that stands for it while the graph scrolls sideways and the node is out of sight. It takes two.
 */
export function nodeStart(
  nodeColumn: number,
  viewport: Readonly<{ active: boolean; offset: number; limit: number }>,
): number {
  if (!viewport.active) return nodeColumn * 2;
  // The left edge's 2-column mark comes first, then the lanes in sight, then the right edge's mark.
  if (nodeColumn < viewport.offset) return 0;
  if (nodeColumn >= viewport.offset + viewport.limit) return 2 + viewport.limit * 2;
  return 2 + (nodeColumn - viewport.offset) * 2;
}

/** Whether a column of a commit row's graph (from its left edge, as drawn) is on the commit's node. */
export function isOnNode(
  x: number,
  nodeColumn: number,
  viewport: Readonly<{ active: boolean; offset: number; limit: number }>,
): boolean {
  const start = nodeStart(nodeColumn, viewport);
  return x >= start && x < start + 2;
}

/**
 * A commit row's characters with its node's in another colour (lighter under the mouse, as a badge a click opens):
 * the character at the node's column, split out of a longer one if it shares one.
 */
export function withNodeColor(chars: GraphChar[], nodeColumn: number, recolor: (color: string) => string): GraphChar[] {
  const at = nodeColumn * 2;
  let pos = 0;
  return chars.flatMap(gc => {
    const start = pos;
    pos += gc.char.length;
    if (at < start || at >= pos || gc.char[at - start] === " ") return [gc];
    const cut = at - start;
    return [
      ...(cut > 0 ? [{ ...gc, char: gc.char.slice(0, cut) }] : []),
      { ...gc, char: gc.char.charAt(cut), color: recolor(gc.color) },
      ...(cut + 1 < gc.char.length ? [{ ...gc, char: gc.char.slice(cut + 1) }] : []),
    ];
  });
}
