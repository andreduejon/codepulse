/**
 * Pure functions for ancestry-highlight column computation (the dimming of the drawn graph is tui/graph/dim.ts).
 *
 * These are extracted from the reactive component code in graph.tsx so they can
 * be unit-tested without a SolidJS runtime.
 */

import type { GraphRow } from "./types";

// ── Bright-column computation ───────────────────────────────────────────────

export interface BrightColumns {
  /** Per-row-hash set of column indices where │ passthroughs and █ nodes stay bright.
   *  Used by commit rows and connector rows. */
  vertical: Map<string, Set<number>>;
  /** Per-row-hash set of extra column indices that should be vertical-bright ONLY
   *  on fan-out rows (not on commit or connector rows). This is used when the
   *  ancestry child's column passes through the parent's fan-out row as a ┼
   *  crossing — the vertical arm (│) should stay bright, but the same column's
   *  │ on the connector row below belongs to a different branch and must stay dimmed. */
  fanOutVertical: Map<string, Set<number>>;
  /** Per-row-hash, per-fan-out-row-index set of column indices where ─, corners,
   *  and tees stay bright (the arm connecting an ancestry child to the parent's
   *  nodeColumn). Only the specific fan-out row that reaches the ancestry child
   *  gets brightened — other fan-out rows stay dimmed. */
  fanOutHorizontal: Map<string, Map<number, Set<number>>>;
  /** Per-row-hash set of column indices where horizontal glyphs on the commit row
   *  itself stay bright (when the ancestry connection uses the commit row's own
   *  connectors rather than a fan-out row). */
  commitHorizontal: Map<string, Set<number>>;
  /** Per-row-hash: the first of its fan-out rows (above its own line) from which its node column is bright, where the
   *  ancestry path runs down into the node: 0 when it comes straight down the node's column, the row it joins on when
   *  it comes from the side. Absent: none, as for the topmost ancestry commit, whose children's lanes join there
   *  (drawn as junctions, ├, that stay dim). */
  fanOutNodeFrom: Map<string, number>;
}

/**
 * For each row, compute which column indices should stay bright when ancestry
 * highlighting is active.
 *
 * Algorithm:
 *   1. Walk rows top-to-bottom, collecting ancestry row indices.
 *   2. For each ancestry row: add its nodeColumn to vertical.
 *   3. For each consecutive pair (child @ i, parent @ j):
 *      Intermediate rows r in (i, j): add childCol if active to vertical.
 *      The parent's column is NOT added — it's just that branch's own
 *      passthrough, not the ancestry path.
 *   4. When childCol ≠ parentCol, find the specific fan-out row on the parent
 *      that reaches childCol, and store its index + column span in fanOutHorizontal.
 *      If the connection is on the commit row itself (no matching fan-out row),
 *      store the column span in commitHorizontal instead.
 */
export function computeBrightColumns(ancestrySet: Set<string>, rows: GraphRow[]): BrightColumns {
  const vertical = new Map<string, Set<number>>();
  const fanOutVertical = new Map<string, Set<number>>();
  const fanOutHorizontal = new Map<string, Map<number, Set<number>>>();
  const commitHorizontal = new Map<string, Set<number>>();
  const fanOutNodeFrom = new Map<string, number>();

  const addCol = (hash: string, col: number) => {
    let set = vertical.get(hash);
    if (!set) {
      set = new Set<number>();
      vertical.set(hash, set);
    }
    set.add(col);
  };

  const addFoVCol = (hash: string, col: number) => {
    let set = fanOutVertical.get(hash);
    if (!set) {
      set = new Set<number>();
      fanOutVertical.set(hash, set);
    }
    set.add(col);
  };

  const addFoHCol = (hash: string, foIdx: number, col: number) => {
    let byRow = fanOutHorizontal.get(hash);
    if (!byRow) {
      byRow = new Map<number, Set<number>>();
      fanOutHorizontal.set(hash, byRow);
    }
    let set = byRow.get(foIdx);
    if (!set) {
      set = new Set<number>();
      byRow.set(foIdx, set);
    }
    set.add(col);
  };

  const addCommitHCol = (hash: string, col: number) => {
    let set = commitHorizontal.get(hash);
    if (!set) {
      set = new Set<number>();
      commitHorizontal.set(hash, set);
    }
    set.add(col);
  };

  // Gather ancestry row indices and seed each with its nodeColumn
  const ancestryIndices: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (ancestrySet.has(rows[i].commit.hash)) {
      ancestryIndices.push(i);
      addCol(rows[i].commit.hash, rows[i].nodeColumn);
    }
  }

  // For each consecutive pair of ancestry rows, compute passthrough columns
  // and per-fan-out-row horizontal bright sets.
  for (let p = 0; p + 1 < ancestryIndices.length; p++) {
    const childIdx = ancestryIndices[p];
    const parentIdx = ancestryIndices[p + 1];
    const childRow = rows[childIdx];
    const parentRow = rows[parentIdx];
    const childCol = childRow.nodeColumn;
    const parentCol = parentRow.nodeColumn;

    // Straight down the parent's column: the path runs through all of the parent's fan-out rows into its node.
    if (childCol === parentCol) fanOutNodeFrom.set(parentRow.commit.hash, 0);

    // Intermediate rows: brighten only the child's column if the lane is active.
    // The parent's column on intermediate rows is just that branch's own
    // passthrough — the ancestry path doesn't run through it until the
    // horizontal fan-out/merge connection at the parent's row.
    for (let r = childIdx + 1; r < parentIdx; r++) {
      const row = rows[r];
      if (row.columns[childCol]?.active) {
        addCol(row.commit.hash, childCol);
      }
    }

    // When two consecutive ancestry nodes are in different lanes, the
    // child's column may pass through the parent's fan-out row as a ┼
    // crossing. Add childCol to fanOutVertical so the vertical arm of that
    // junction is replaced with │. This is NOT added to the shared `vertical`
    // set because that would also brighten the │ on the connector row below,
    // which belongs to a different branch's passthrough.
    //
    // NOTE: We check for a `straight` connector on any fan-out row, NOT
    // `parentRow.columns[childCol]?.active`. The `columns[].active` flag
    // reflects state at the commit row level — AFTER all fan-out rows have
    // been processed. A lane may close on a later fan-out row (e.g., ╯ on
    // FO[1]) while still having a straight passthrough on an earlier one
    // (e.g., ┼ on FO[0]). Checking the fan-out connectors directly catches
    // both cases: lanes that stay active AND lanes that close partway through
    // the fan-out sequence.
    //
    // Also find the specific fan-out row that reaches the ancestry child's
    // column and mark its columns [lo..hi] as bright in fanOutHorizontal.
    // If the connection goes through the commit row's own connectors instead,
    // mark commitHorizontal.
    if (childCol !== parentCol) {
      const lo = Math.min(childCol, parentCol);
      const hi = Math.max(childCol, parentCol);
      const parentHash = parentRow.commit.hash;

      let foundInFanOut = false;
      const foRows = parentRow.fanOutRows;
      if (foRows) {
        // Check if any fan-out row has a straight passthrough at childCol.
        // If so, the vertical arm of a ┼ crossing needs to stay bright.
        const hasStraight = foRows.some(fo => fo.some(c => c.column === childCol && c.type === "straight"));
        if (hasStraight) {
          addFoVCol(parentHash, childCol);
        }

        for (let fi = 0; fi < foRows.length; fi++) {
          const reachesChild = foRows[fi].some(
            c => c.column === childCol && (c.type === "corner-bottom-right" || c.type === "corner-bottom-left"),
          );
          if (reachesChild) {
            for (let c = lo; c <= hi; c++) addFoHCol(parentHash, fi, c);
            // From the row it joins on, the path runs down the node's column into the node.
            fanOutNodeFrom.set(parentHash, fi);
            foundInFanOut = true;
            break;
          }
        }
      }

      // If the connection wasn't found in a fan-out row, it must be on the
      // commit row's own connectors (merge arm). Brighten those columns.
      if (!foundInFanOut) {
        const hasConnectorToChild = parentRow.connectors.some(
          c =>
            c.column === childCol &&
            (c.type === "horizontal" ||
              c.type === "tee-left" ||
              c.type === "tee-right" ||
              c.type === "corner-top-right" ||
              c.type === "corner-top-left" ||
              c.type === "corner-bottom-right" ||
              c.type === "corner-bottom-left"),
        );
        if (hasConnectorToChild) {
          for (let c = lo; c <= hi; c++) addCommitHCol(parentHash, c);
        }
      }
    }
  }

  // No leading rows: newer commits are above and always loaded, and the ancestry walks forward through every loaded
  // first-parent child, so a lane active above the first ancestry commit is another commit's (a child that has it as a
  // second parent, or a branch passing by), not the path: brightening it drew a line over commits outside the ancestry.

  // Trailing rows: when the ancestry chain extends beyond the loaded data
  // (the last ancestry node's first parent is not in the loaded rows), the
  // rows below the last ancestry node should still have the ancestry column
  // brightened. This prevents the bright line from abruptly stopping and
  // looking like the ancestry ends when it actually continues past the
  // loaded data boundary.
  if (ancestryIndices.length > 0) {
    const lastIdx = ancestryIndices[ancestryIndices.length - 1];
    const lastRow = rows[lastIdx];
    const lastCol = lastRow.nodeColumn;
    const lastFirstParent = lastRow.commit.parents[0];
    // Only extend if the chain continues (has a first parent that's not loaded)
    const parentLoaded = lastFirstParent && ancestrySet.has(lastFirstParent);
    if (lastFirstParent && !parentLoaded) {
      for (let r = lastIdx + 1; r < rows.length; r++) {
        const row = rows[r];
        if (row.columns[lastCol]?.active) {
          addCol(row.commit.hash, lastCol);
        }
      }
    }
  }

  return { vertical, fanOutVertical, fanOutHorizontal, commitHorizontal, fanOutNodeFrom };
}
