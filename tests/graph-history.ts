/**
 * Generated histories for the graph's tests, and a fingerprint of a built graph: every field of every row, its drawing
 * included, so a test can hold the builder to what an earlier one built.
 */
import { createHash } from "node:crypto";
import type { Commit, GraphRow } from "../src/core/git/types";

export /** A history: merges, octopus merges, roots, branches ended, remote-only tips, and a few rows out of order. */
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

/** The history with an overlapping page: a stretch of it listed twice, as pages read while a ref moved can come. */
export function overlappingHistory(total: number, seed: number): Commit[] {
  const listed = history(total, seed);
  const at = Math.floor(total / 3);
  return [
    ...listed.slice(0, at + 40),
    ...listed.slice(at, at + 40).map(commit => ({ ...commit })),
    ...listed.slice(at + 40),
  ];
}

/** A hash of every row's fields and drawing, read from the last row up (so drawings are built again, not kept). */
export function graphFingerprint(rows: readonly GraphRow[]): string {
  const hash = createHash("sha256");
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i] as GraphRow;
    hash.update(
      JSON.stringify([
        row.commit.hash,
        row.nodeColumn,
        row.nodeColor,
        row.isOnCurrentBranch,
        row.branchName,
        row.mergeBranch ?? null,
        row.mergeTarget ?? null,
        row.mergeSourceColor ?? null,
        row.parentHashes,
        row.parentBranches,
        row.parentColors,
        row.children,
        row.childBranches,
        row.childColors,
        row.isRemoteOnly,
        [...row.remoteOnlyBranches].sort(),
        row.columns.map(c => [c.color, c.active, c.isRemoteOnly === true]),
        row.connectors.map(c => [c.type, c.color, c.column, c.isRemoteOnly === true]),
        (row.fanOutRows ?? []).map(line => line.map(c => [c.type, c.color, c.column, c.isRemoteOnly === true])),
      ]),
    );
  }
  return hash.digest("hex");
}
