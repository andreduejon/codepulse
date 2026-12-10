import type { CommitInfo, DashboardGit } from "../dashboard/load";
import type { FastForwardResult } from "./log";
import type { WorkingTreeStatus } from "./status";
import type {
  BlameLine,
  Branch,
  Commit,
  CommitDetail,
  DiffSource,
  FileChange,
  FileContent,
  FileDiff,
  TagInfo,
  UncommittedDetail,
} from "./types";

export interface GitPort extends DashboardGit {
  getCommitInfo: (repo: string, sha: string, signal?: AbortSignal) => Promise<CommitInfo | null>;
  gitVersion: () => Promise<string | null>;
  trackedFiles: (repoPath: string, signal?: AbortSignal) => Promise<string[] | null>;
  isGitRepo: (path: string) => Promise<boolean>;
  getRepoRoot: (repoPath: string, signal?: AbortSignal) => Promise<string | null>;
  getCommits: (
    repoPath: string,
    options?: { maxCount?: number; skip?: number; branch?: string; all?: boolean },
    signal?: AbortSignal,
  ) => Promise<Commit[]>;
  getBranches: (repoPath: string, signal?: AbortSignal) => Promise<Branch[]>;
  getCurrentBranch: (repoPath: string, signal?: AbortSignal) => Promise<string>;
  getTagDetails: (repoPath: string, signal?: AbortSignal) => Promise<Map<string, TagInfo>>;
  getStashList: (repoPath: string, signal?: AbortSignal) => Promise<Commit[]>;
  getRemoteUrl: (repoPath: string, signal?: AbortSignal) => Promise<string>;
  getLastFetchTime: (repoPath: string) => Promise<Date | null>;
  getWorkingTreeStatus: (repoPath: string, signal?: AbortSignal) => Promise<WorkingTreeStatus | null>;
  repoFingerprint?: (repoPath: string) => Promise<string | null>;
  watchWorkTree?: (repoPath: string, onChange: () => void) => { stop: () => void; watching: () => boolean } | null;
  getCommitDetail: (
    repoPath: string,
    hash: string,
    existingCommit?: Commit,
    signal?: AbortSignal,
  ) => Promise<CommitDetail | null>;
  getUncommittedDetail: (repoPath: string, signal?: AbortSignal) => Promise<UncommittedDetail>;
  getStashFiles: (repoPath: string, stashHash: string, signal?: AbortSignal) => Promise<FileChange[]>;
  getRangeFiles: (
    repoPath: string,
    base: string,
    head: string,
    signal?: AbortSignal,
  ) => Promise<{ mergeBase: string; files: FileChange[] } | null>;
  getPathMatchingHashes: (
    repoPath: string,
    pathspec: string,
    options?: { branch?: string; all?: boolean },
    signal?: AbortSignal,
  ) => Promise<Set<string>>;
  getFileDiff: (
    repoPath: string,
    commitHash: string,
    filePath: string,
    source: DiffSource,
    signal?: AbortSignal,
    base?: string,
  ) => Promise<FileDiff>;
  getFileContent: (
    repoPath: string,
    commitHash: string,
    filePath: string,
    source: DiffSource,
    signal?: AbortSignal,
    base?: string,
  ) => Promise<FileContent>;
  getFileBlame: (
    repoPath: string,
    commitHash: string,
    filePath: string,
    source: DiffSource,
    signal?: AbortSignal,
    base?: string,
  ) => Promise<BlameLine[]>;
  fetchRemote: (repoPath: string) => Promise<{ ok: boolean; error?: string }>;
  fetchRemoteRefs: (repoPath: string, refs: readonly string[], signal?: AbortSignal) => Promise<boolean>;
  fastForwardBranches: (repoPath: string) => Promise<FastForwardResult>;
}
