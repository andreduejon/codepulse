export interface Commit {
  hash: string;
  shortHash: string;
  parents: string[];
  subject: string;
  body: string;
  author: string;
  authorEmail: string;
  authorDate: string;
  committer: string;
  committerEmail: string;
  commitDate: string;
  refs: RefInfo[];
}

export interface RefInfo {
  name: string;
  type: "branch" | "tag" | "remote" | "head" | "stash" | "uncommitted";
  isCurrent: boolean;
}

export interface Branch {
  name: string;
  isCurrent: boolean;
  isRemote: boolean;
  lastCommitHash: string;
  /** Upstream tracking branch (e.g. "origin/main"). Only set for local branches. */
  upstream?: string;
  ahead?: number;
  behind?: number;
}

export interface TagInfo {
  name: string;
  type: "annotated" | "lightweight";
  message?: string;
  tagger?: string;
  taggerDate?: string;
}

export interface FileChange {
  path: string;
  additions: number;
  deletions: number;
  status: "A" | "M" | "D" | "R" | "C" | "T" | "U";
}

export interface CommitDetail extends Commit {
  files: FileChange[];
}

export interface UncommittedDetail {
  staged: FileChange[];
  unstaged: FileChange[];
  untracked: FileChange[];
}

// ── Diff + Blame types ──────────────────────────────────────────────

export interface DiffLine {
  type: "add" | "delete" | "context";
  content: string;
  oldLineNo?: number;
  newLineNo?: number;
}

export interface DiffHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  header: string;
  lines: DiffLine[];
}

export interface FileDiff {
  filePath: string;
  hunks: DiffHunk[];
  isBinary: boolean;
  truncated?: boolean;
}

export interface FileContent {
  filePath: string;
  lines: string[];
  isBinary: boolean;
  truncated?: boolean;
}

export interface BlameLine {
  commitHash: string;
  shortHash: string;
  author: string;
  lineNo: number;
  content: string;
}

export type DiffSource = "commit" | "stash" | "staged" | "unstaged" | "untracked" | "range";

export interface DiffTarget {
  commitHash: string;
  filePath: string;
  source: DiffSource;
  status?: FileChange["status"];
  fileList: string[];
  fileIndex: number;
  base?: string;
}

export interface GraphRow {
  commit: Commit;
  columns: GraphColumn[];
  nodeColumn: number;
  connectors: Connector[];
  isOnCurrentBranch: boolean;
  nodeColor: number;
  /** Debug: the branch this commit belongs to (first-parent chain from nearest tip) */
  branchName: string;
  mergeBranch?: string;
  mergeTarget?: string;
  mergeSourceColor?: number;
  parentHashes: string[];
  parentBranches: string[];
  parentColors: number[];
  children: string[];
  childBranches: string[];
  childColors: number[];
  isRemoteOnly: boolean;
  remoteOnlyBranches: Set<string>;
  fanOutRows?: Connector[][];
  fanOutCount?: number;
  hasConnections?: boolean;
  width?: number;
}

export interface GraphColumn {
  color: number;
  active: boolean;
  isRemoteOnly?: boolean;
}

export type ConnectorType =
  | "straight" // │
  | "horizontal" // ──
  | "tee-left" // ├─ (T-junction: existing vertical lane, merge/branch joins from right)
  | "tee-right" // ─┤ (T-junction: existing vertical lane, merge/branch joins from left)
  | "corner-top-right" // ╮ (new lane starts, line comes from left, turns down)
  | "corner-top-left" // ╭ (new lane starts, line comes from right, turns down)
  | "corner-bottom-right" // ╯ (lane ends, line comes from left, turns up)
  | "corner-bottom-left" // ╰ (lane ends, line comes from right, turns up)
  | "node" // ●
  | "empty"; // space

export interface Connector {
  type: ConnectorType;
  color: number;
  column: number;
  isRemoteOnly?: boolean;
}

export const UNCOMMITTED_HASH = "0".repeat(40);

export const isUncommittedHash = (hash: string): boolean => hash === UNCOMMITTED_HASH;
