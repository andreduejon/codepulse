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

/** A history: merges, octopus merges, roots, branches ended, remote-only tips, and a few rows out of order. */
function history(total: number, seed: number, wide = 0): Commit[] {
  let x = seed;
  const rand = () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
  const hash = (n: number) => n.toString(16).padStart(40, "0");
  const commits: Commit[] = [];
  const add = (parents: string[]) => {
    const id = hash(commits.length + 1);
    commits.push({
      hash: id,
      shortHash: id.slice(0, 7),
      parents,
      subject: `commit ${commits.length}`,
      body: "",
      author: "a",
      authorEmail: "",
      authorDate: "",
      committer: "",
      committerEmail: "",
      commitDate: "",
      refs: [],
    });
    return id;
  };
  const tips = [add([])];
  for (let lane = 0; lane < wide; lane++) tips.push(add([tips[0] as string]));
  const pick = () => tips[Math.floor(rand() * tips.length)] as string;
  while (commits.length < total) {
    const r = rand();
    const at = Math.floor(rand() * tips.length);
    // A wide history keeps its width: no branch started or ended.
    if (r < 0.02 && wide === 0) tips.push(add([]));
    else if (r < 0.12 && wide === 0) tips.push(add([pick()]));
    else if (r < 0.2) tips[at] = add([tips[at] as string, pick()]);
    else if (r < 0.21) tips[at] = add([tips[at] as string, pick(), pick()]);
    else if (r < 0.23 && tips.length > 2 && wide === 0) tips.splice(at, 1);
    else tips[at] = add([tips[at] as string]);
  }
  tips.forEach((tip, index) => {
    const commit = commits.find(item => item.hash === tip) as Commit;
    commit.refs.push(
      index % 3 === 1
        ? { name: `origin/renovate/${index}`, type: "remote", isCurrent: false }
        : { name: index === 0 ? "main" : `b${index}`, type: "branch", isCurrent: index === 0 },
    );
  });
  const listed = commits.reverse();
  // A parent above its child now and then, as a date order lists them.
  for (let k = 0; k < total / 50; k++) {
    const i = Math.floor(rand() * (listed.length - 1));
    [listed[i], listed[i + 1]] = [listed[i + 1] as Commit, listed[i] as Commit];
  }
  return listed;
}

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
