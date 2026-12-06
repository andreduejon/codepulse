/**
 * A graph's rows keep their lanes and relations; each row's drawing (connectors, fan-out lines) is built again when
 * read, from the lanes saved every 64 rows, and kept for the rows looked at. Read in any order, a drawing is the one the
 * first pass built, and what reads every row (heights, the width) reads what the row keeps.
 */
import { heapStats } from "bun:jsc";
import { expect, test } from "bun:test";
import { buildGraph, getMaxGraphColumns } from "../src/core/git/graph";
import { GRAPH_CHECKPOINT_ROWS, GRAPH_KEPT_DRAWINGS } from "../src/core/git/graph-build";
import type { Commit, GraphRow } from "../src/core/git/types";
import { graphFingerprint, history, overlappingHistory } from "./graph-history";

/**
 * What the builder before drawings were built on demand (v0.23) made of these histories, every row and its drawing:
 * the rows read from the bottom up are built again from saved lanes, and must come out the same.
 */
const BEFORE = [
  [() => history(3000, 1), "b3e6222182213619ed2fd7d9d19156dc330c7647f5d880ce1ec42a9909aec586"],
  [() => history(3000, 2), "a8ce389a9805622e104c0cbf97ab2b21fefd049aefcacfcc38f37c8302301400"],
  [() => history(2500, 3, 40), "348590a0695edcaad47f381b6df537fc6794d401c90740717826226cf0ef1f7c"],
  // A stretch listed twice, as overlapping pages give: a commit's latest copy above a row is the one its lines join.
  [() => overlappingHistory(3000, 4), "bd22b061b1af0b9d80d5fec5aae649827bacfd2ec9748beda0240b2d2d52bdc6"],
  [() => overlappingHistory(3000, 5), "0c37567b9d8e0d241abbfd594c99a0d3a45b93ba35f9d4132173ca217af86696"],
] as const;

test("every row, drawn again from its saved lanes, is the row the builder before drew", () => {
  for (const [make, fingerprint] of BEFORE) expect(graphFingerprint(buildGraph(make()))).toBe(fingerprint);
});

const drawing = (row: GraphRow) => ({ connectors: row.connectors, fanOutRows: row.fanOutRows });

test("a row's drawing read in any order is the one read in order, and what the row keeps of it matches it", () => {
  for (const seed of [1, 2, 3]) {
    const commits = history(GRAPH_KEPT_DRAWINGS * 3, seed);
    const inOrder = buildGraph(commits).map(drawing);
    const rows = buildGraph(commits);
    // Far from the first rows (kept from the build): each block is built again from its saved lanes, backwards.
    for (let i = rows.length - 1; i >= 0; i -= 7) {
      const row = rows[i] as GraphRow;
      expect(drawing(row)).toEqual(inOrder[i] as ReturnType<typeof drawing>);
      expect(row.fanOutCount).toBe(row.fanOutRows?.length ?? 0);
    }
    // The width kept per row is the drawing's.
    const fresh = buildGraph(commits);
    const measured = Math.max(
      ...fresh.map(row =>
        Math.max(
          row.columns.length,
          ...row.connectors.map(c => c.column + 1),
          ...(row.fanOutRows ?? []).flat().map(c => c.column + 1),
        ),
      ),
    );
    expect(getMaxGraphColumns(buildGraph(commits))).toBe(measured);
  }
});

test("rows that show the same lanes share their columns, and the dimmed rows on top get their own", () => {
  const commits = history(500, 4, 6);
  // Remote-only commits on top: the rows above the first tracked branch are dimmed.
  const top = commits.slice(0, 3).map((commit, index) => ({
    ...commit,
    hash: `f${String(index).padStart(39, "0")}`,
    parents: [index < 2 ? `f${String(index + 1).padStart(39, "0")}` : (commits[0] as Commit).hash],
    refs: index === 0 ? [{ name: "origin/renovate/x", type: "remote" as const, isCurrent: false }] : [],
  }));
  const rows = buildGraph([...top, ...commits]);
  const shared = rows.filter((row, index) => index > 0 && row.columns === rows[index - 1]?.columns).length;
  expect(shared).toBeGreaterThan(rows.length / 2);
  const dimmed = rows.findIndex(row => !row.isRemoteOnly);
  expect(dimmed).toBeGreaterThan(0);
  for (let i = 0; i < dimmed; i++) {
    const row = rows[i] as GraphRow;
    expect(row.columns.every(column => column.isRemoteOnly)).toBe(true);
    expect(row.connectors.every(connector => connector.isRemoteOnly)).toBe(true);
    expect(row.columns).not.toBe(rows[dimmed]?.columns);
  }
  expect(rows[dimmed]?.columns.some(column => !column.isRemoteOnly)).toBe(true);
});

test("a wide history's rows hold their lanes once, not once per row", () => {
  const commits = history(20_000, 5, 200);
  Bun.gc(true);
  const before = heapStats().heapSize;
  const rows = buildGraph(commits);
  Bun.gc(true);
  const held = heapStats().heapSize - before;
  expect(rows.length).toBe(20_000);
  // Each row's own drawing, as wide as all its lanes, took 460 MB here.
  expect(held).toBeLessThan(120 * 1024 * 1024);
  // A row deep down draws as the rows around it: its lanes continue from the saved state before its block.
  const deep = rows[15_000 + GRAPH_CHECKPOINT_ROWS - 1] as GraphRow;
  expect(deep.connectors.find(connector => connector.type === "node")?.column).toBe(deep.nodeColumn);
});
