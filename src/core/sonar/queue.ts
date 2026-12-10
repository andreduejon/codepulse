import type { GraphRow } from "../git/types";

export function queuedCommit(rows: readonly GraphRow[], branch: string, submittedAt: string): string | null {
  const submitted = Date.parse(submittedAt);
  if (Number.isNaN(submitted)) return null;
  const byHash = new Map(rows.map(row => [row.commit.hash, row.commit]));
  const holds = (type: "remote" | "branch") =>
    rows.find(row =>
      row.commit.refs.some(ref =>
        type === "remote"
          ? ref.type === "remote" && ref.name.slice(ref.name.indexOf("/") + 1) === branch
          : ref.type === "branch" && ref.name === branch,
      ),
    )?.commit;
  let commit = holds("remote") ?? holds("branch");
  while (commit && Date.parse(commit.commitDate) > submitted) commit = byHash.get(commit.parents[0] ?? "");
  return commit?.hash ?? null;
}
