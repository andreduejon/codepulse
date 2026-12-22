/**
 * The Pull requests tab's rows without a screen: which rows show (an open one's facts, its files or why not, the ended
 * ones after), each row's key, which keys the cursor stops at, what Enter does on each, and how a pull request's files
 * are read once per version. The tab draws them.
 */
import type { FileChange, GraphRow } from "../../../core/git/types";
import type { GitHubPullRequest } from "../../../core/github/types";
import { targetRowIndex } from "../../graph/merge-preview";
import { BUSY } from "../../utils/busy-text";
import { buildFileTree, type FileTreeRow, flattenFileTree } from "../../utils/file-tree";

/** A pull request's files: where its branch left the target's, and what it changed since. */
export interface PullFiles {
  mergeBase: string;
  files: FileChange[];
}

/** A pull request's files read: their stat columns' widths too, measured once (not per row). */
export type ReadyFiles = PullFiles & { state: "ready"; widths: { add: number; del: number } };
export type Loaded = { state: "loading" } | { state: "fetching" } | { state: "missing" } | ReadyFiles;

export type PullRow =
  | { kind: "pull"; key: string; pr: GitHubPullRequest; last: boolean; open: boolean }
  | { kind: "ended"; key: string; pr: GitHubPullRequest; last: boolean }
  | { kind: "note"; key: string; lead: string; text: string; last: boolean }
  | { kind: "file"; key: string; pr: GitHubPullRequest; row: FileTreeRow; loaded: ReadyFiles; collapsed: boolean };

export const RELOAD = "reload";
export const pullKey = (pr: GitHubPullRequest) => `pull:${pr.number}`;
/** One version of a pull request: another head or target is another set of files. */
export const versionKey = (pr: GitHubPullRequest) => `${pr.number}:${pr.headSha}:${pr.baseSha}:${pr.baseRef}`;
/** A folder's key in the collapsed set: the pull request's number and the folder's path. */
/**
 * Where a pull request's files are read from, in turn: the target as GitHub names it, alone: the branch in a clone not
 * fetched lately points at an older commit, whose range lists what the target had since. Without it, the commit its
 * branch points at in the graph (on any remote, as the merge preview finds it), else the local branch.
 */
export function pullBases(rows: readonly GraphRow[], pr: GitHubPullRequest): string[] {
  if (pr.baseSha) return [pr.baseSha];
  const target = rows[targetRowIndex(rows, { base: "", baseRef: pr.baseRef })]?.commit.hash;
  return [...new Set([target ?? "", pr.baseRef])].filter(Boolean);
}

export const folderKey = (pr: GitHubPullRequest, dirPath: string) => `${pr.number}:${dirPath}`;

/** The stat columns' widths: as wide as the widest count of the pull request's files. */
export const statWidths = (files: readonly FileChange[]) => ({
  add: Math.max(2, ...files.map(f => `+${f.additions}`.length)),
  del: Math.max(2, ...files.map(f => `-${f.deletions}`.length)),
});

/** Files read: ready, with their widths, or missing. */
export const readyOrMissing = (files: PullFiles | null): Loaded =>
  files ? { state: "ready", ...files, widths: statWidths(files.files) } : { state: "missing" };

/** The rows: each open pull request, an opened one with its facts and its files (or what keeps them), then the ended. */
export function pullRows(input: {
  pulls: readonly GitHubPullRequest[];
  ended: readonly GitHubPullRequest[];
  open: ReadonlySet<number>;
  loaded: ReadonlyMap<string, Loaded>;
  collapsed: ReadonlySet<string>;
}): PullRow[] {
  const { pulls, ended } = input;
  return [
    ...pulls.flatMap((pr, index): PullRow[] => {
      const last = index === pulls.length - 1 && ended.length === 0;
      const isOpen = input.open.has(pr.number);
      const head: PullRow = { kind: "pull", key: pullKey(pr), pr, last, open: isOpen };
      if (!isOpen) return [head];
      const lead = last ? "   " : "│  ";
      const files = input.loaded.get(versionKey(pr));
      const note = (key: string, text: string, isLast: boolean): PullRow => ({
        kind: "note",
        key: `${head.key}:${key}`,
        lead,
        text,
        last: isLast,
      });
      // What the closed row leaves out, a leaf each (branch names run long): its branch and the one it would merge
      // into, its author, and that it is a draft.
      const facts = [
        `${pr.headRef} → ${pr.baseRef}`,
        ...(pr.author ? [`@${pr.author}`] : []),
        ...(pr.draft ? ["draft"] : []),
      ];
      const info = (more: boolean) =>
        facts.map((text, idx) => note(`info:${idx}`, text, !more && idx === facts.length - 1));
      if (!files || files.state === "loading") return [head, ...info(true), note("note", BUSY.readingFiles, true)];
      if (files.state === "fetching") return [head, ...info(true), note("note", BUSY.fetchingCommits, true)];
      if (files.state === "missing")
        return [head, ...info(true), note("note", "Its commits couldn't be fetched. Reload commit tries again.", true)];
      const prefix = folderKey(pr, "");
      const dirs = new Set(
        [...input.collapsed].flatMap(key => (key.startsWith(prefix) ? [key.slice(prefix.length)] : [])),
      );
      return [
        head,
        ...info(files.files.length > 0),
        ...flattenFileTree(buildFileTree(files.files), dirs).map(
          (row): PullRow => ({
            kind: "file",
            key: `${head.key}:${row.isDir ? `dir:${row.dirPath}` : `file:${row.file?.path}`}`,
            pr,
            row: { ...row, prefix: lead + row.prefix },
            loaded: files,
            collapsed: row.isDir && dirs.has(row.dirPath),
          }),
        ),
      ];
    }),
    // Merged or closed: a row each, muted, no files and no cursor stop.
    ...ended.map(
      (pr, index): PullRow => ({ kind: "ended", key: `ended:${pr.number}`, pr, last: index === ended.length - 1 }),
    ),
  ];
}

/** The rows the cursor stops at, by key: Reload commit when it can be used, each pull request and its files. */
export const pullKeys = (rows: readonly PullRow[], reload: boolean): string[] => [
  ...(reload ? [RELOAD] : []),
  ...rows.flatMap(row => (row.kind === "note" || row.kind === "ended" ? [] : [row.key])),
];

/** What Enter does on the cursor's row, as the footer names it; null when nothing. */
export function pullAction(
  row: PullRow | typeof RELOAD | undefined,
  can: { reload: boolean; diff: boolean },
): string | null {
  if (!row) return null;
  if (row === RELOAD) return can.reload ? "reload" : null;
  if (row.kind === "pull") return row.open ? "collapse" : "files";
  if (row.kind === "file" && row.row.isDir) return row.collapsed ? "expand" : "collapse";
  if (row.kind === "file") return can.diff ? "view diff" : null;
  return null;
}

/**
 * Reads an opened pull request's files once per version (a push or a new target reads them again). One Git hadn't
 * (not fetched) is read again, quietly, when `want` asks again: the tab asks with each change of the provider's data
 * (a Reload commit, a refresh). Asked while it reads, it reads once more if that read finds nothing.
 */
export function createPullFilesReader(store: {
  get: (version: string) => Loaded | undefined;
  set: (version: string, loaded: Loaded) => void;
}) {
  const reading = new Set<string>();
  const changedWhileRead = new Set<string>();
  const read = (
    load: (pr: GitHubPullRequest, onFetch: () => void) => Promise<PullFiles | null>,
    pr: GitHubPullRequest,
  ) => {
    const version = versionKey(pr);
    reading.add(version);
    void load(pr, () => store.set(version, { state: "fetching" }))
      .catch(() => null)
      .then(files => {
        reading.delete(version);
        if (!files && changedWhileRead.delete(version)) return read(load, pr);
        changedWhileRead.delete(version);
        store.set(version, readyOrMissing(files));
      });
  };
  return {
    want(pr: GitHubPullRequest, load: (pr: GitHubPullRequest, onFetch: () => void) => Promise<PullFiles | null>) {
      const version = versionKey(pr);
      if (reading.has(version)) {
        changedWhileRead.add(version);
        return;
      }
      const known = store.get(version);
      if (known && known.state !== "missing") return;
      if (!known) store.set(version, { state: "loading" });
      read(load, pr);
    },
  };
}
