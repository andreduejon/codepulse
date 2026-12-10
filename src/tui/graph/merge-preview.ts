/**
 * A pull request's merge, before it happens: while its tab is open, a muted line from the commit its branch points at
 * to the one the target branch points at, with `◀` at the target, as the merge would join them. It comes straight
 * into the head along the head's own column when nothing uses it between them (a branch tip has nothing above it),
 * else it runs in the first column right of both that no line uses between them; it is drawn over the rows as they
 * are: the graph's own lanes do not move. Only when every column is taken does it get one more, right of the lanes.
 */
import type { Connector, GraphRow } from "../../core/git/types";
import type { GraphChar } from "./render";

export interface MergePreview {
  head: string;
  base: string;
  baseRef: string;
}

export interface MergePreviewSpan {
  top: number;
  bottom: number;
  topNode: number;
  bottomNode: number;
  column: number;
  extra: boolean;
  target: "top" | "bottom";
  direct: "top" | "bottom" | null;
}

const drawsAt = (connector: Connector, column: number) => connector.column === column && connector.type !== "empty";

const isFree = (row: GraphRow, column: number) =>
  (row.width !== undefined && column >= row.width) ||
  (!row.columns[column]?.active &&
    !row.connectors.some(connector => drawsAt(connector, column)) &&
    !(row.fanOutRows ?? []).some(line => line.some(connector => drawsAt(connector, column))));

function usedColumns(rows: readonly GraphRow[], from: number, columns: number): Uint8Array {
  const used = new Uint8Array(Math.max(columns, 0));
  const mark = (column: number) => {
    if (column >= from && column < columns) used[column] = 1;
  };
  for (const row of rows) {
    if (row.width !== undefined && row.width <= from) continue;
    for (const [column, cell] of row.columns.entries()) if (cell.active) mark(column);
    for (const connector of row.connectors) if (connector.type !== "empty") mark(connector.column);
    for (const line of row.fanOutRows ?? [])
      for (const connector of line) if (connector.type !== "empty") mark(connector.column);
  }
  return used;
}

/**
 * The target's row: the commit GitHub names, else the one its branch points at: a remote's (`origin/main`, whatever the
 * remote is called; origin first), else the local one.
 */
export function targetRowIndex(rows: readonly GraphRow[], preview: Omit<MergePreview, "head">): number {
  const byHash = rows.findIndex(row => row.commit.hash.toLowerCase() === preview.base.toLowerCase());
  if (byHash >= 0 || !preview.baseRef) return byHash;
  const byRef = (matches: (ref: { type: string; name: string }) => boolean) =>
    rows.findIndex(row => row.commit.refs.some(matches));
  // A remote's name has no `/`; the branch's may (`release/1.x`).
  const onRemote = (ref: { type: string; name: string }) =>
    ref.type === "remote" && ref.name.slice(ref.name.indexOf("/") + 1) === preview.baseRef;
  const origin = byRef(ref => onRemote(ref) && ref.name.startsWith("origin/"));
  if (origin >= 0) return origin;
  const remote = byRef(onRemote);
  return remote >= 0 ? remote : byRef(ref => ref.type === "branch" && ref.name === preview.baseRef);
}

export function mergePreviewSpan(
  rows: readonly GraphRow[],
  preview: MergePreview | null,
  columns: number,
  maxColumns: number,
): MergePreviewSpan | null {
  if (!preview) return null;
  const head = rows.findIndex(row => row.commit.hash.toLowerCase() === preview.head.toLowerCase());
  const base = targetRowIndex(rows, preview);
  if (head < 0 || base < 0 || head === base) return null;
  const top = Math.min(head, base);
  const bottom = Math.max(head, base);
  const topNode = rows[top]?.nodeColumn ?? 0;
  const bottomNode = rows[bottom]?.nodeColumn ?? 0;
  const target = base < head ? "top" : "bottom";
  const ends = { top, bottom, topNode, bottomNode, target } as const;
  // Straight into the head along its own column, right of the target's node: nothing on it between them, nor where the
  // corner goes on the target's line, nor on the head's side toward the target (above it: the lines fanning into it;
  // below it: its own lane, which goes on to its parent).
  const headEnd = target === "top" ? "bottom" : "top";
  const [headRow, targetRow] = headEnd === "bottom" ? [rows[bottom], rows[top]] : [rows[top], rows[bottom]];
  const headNode = headRow?.nodeColumn ?? 0;
  if (headRow && targetRow && headNode > targetRow.nodeColumn) {
    const headSideFree =
      headEnd === "bottom"
        ? !(headRow.fanOutRows ?? []).some(line => line.some(connector => drawsAt(connector, headNode)))
        : !headRow.columns[headNode]?.active;
    if (headSideFree && isFree(targetRow, headNode) && rows.slice(top + 1, bottom).every(row => isFree(row, headNode)))
      return { ...ends, column: headNode, extra: false, direct: headEnd };
  }
  // The first column from right of both nodes that no row between them uses: each row read once.
  let column = Math.max(topNode, bottomNode) + 1;
  const used = usedColumns(rows.slice(top, bottom + 1), column, columns);
  while (column < columns && used[column]) column++;
  const extra = column >= columns;
  if (extra && columns + 1 > maxColumns) return null;
  return { ...ends, column, extra, direct: null };
}

export type GraphLinePart = "above" | "commit" | "below";

/**
 * A graph line with the preview drawn on it: `│` between the ends, and on each end's own line `─` from its node to the
 * column, ending in `╮` at the top or `╯` at the bottom; the target's starts with `◀`. It fills empty cells only: a
 * lane it crosses shows as `┼` in the lane's colour, anything else stays as it is.
 */
export function withMergePreview(
  chars: GraphChar[],
  span: MergePreviewSpan | null,
  index: number,
  part: GraphLinePart,
  color: string,
): GraphChar[] {
  if (!span || index < span.top || index > span.bottom) return chars;
  const isEnd = (index === span.top || index === span.bottom) && part === "commit";
  const through =
    (index > span.top && index < span.bottom) ||
    (index === span.top && part === "below") ||
    (index === span.bottom && part === "above");
  // The head the line comes straight into: its node ends it.
  if ((!isEnd && !through) || (isEnd && span.direct === (index === span.top ? "top" : "bottom"))) return chars;
  const cells = chars.flatMap(gc => [...gc.char].map(char => ({ ...gc, char })));
  while (cells.length < span.column * 2 + 2) cells.push({ char: " ", color });
  const at = span.column * 2;
  if (!through) {
    const end = index === span.top ? "top" : "bottom";
    const node = end === "top" ? span.topNode : span.bottomNode;
    let arrow = end === span.target;
    for (let cell = node * 2 + 1; cell < at; cell++) {
      const current = cells[cell] as GraphChar;
      if (current.char === "│") cells[cell] = { ...current, char: "┼" };
      else if (current.char === " ") {
        cells[cell] = { char: arrow ? "◀" : "─", color };
        arrow = false;
      }
    }
  }
  cells[at] = { char: through ? "│" : index === span.top ? "╮" : "╯", color };
  return cells;
}
