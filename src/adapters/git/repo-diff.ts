import { lstat, readlink } from "node:fs/promises";
import { join } from "node:path";
import {
  bytesAreBinary,
  MAX_FILE_BYTES,
  parseBlameOutput,
  parseUnifiedDiff,
  textToFileContent,
} from "../../core/git/diff";
import type { BlameLine, DiffSource, FileContent, FileDiff } from "../../core/git/types";
import { runGit } from "./repo-git";
import { NO_REVISION } from "./repo-status";

/**
 * Read at most MAX_FILE_BYTES of a working-tree file; null when it does not exist. A symbolic link is where it points,
 * as Git stores and diffs it, not the file there (which may be outside the repository).
 */
async function readWorktreeFile(repoPath: string, filePath: string): Promise<FileContent | null> {
  const path = join(repoPath, filePath);
  const link = await lstat(path).catch(() => null);
  if (link?.isSymbolicLink()) return textToFileContent(filePath, await readlink(path));
  const file = Bun.file(path);
  if (!(await file.exists())) return null;
  const cut = file.size > MAX_FILE_BYTES;
  const view = new Uint8Array(await (cut ? file.slice(0, MAX_FILE_BYTES) : file).arrayBuffer());
  if (bytesAreBinary(view)) return { filePath, lines: [], isBinary: true };
  return textToFileContent(filePath, new TextDecoder().decode(view), cut);
}

/** A file's exact path for a diff: Git reads `--` arguments as patterns (`:(top)x`, `*`) without this. */
const literal = (path: string) => `:(literal)${path}`;

/**
 * The plain patch, whatever the user's Git config says: an external diff tool (difftastic) or colours would leave no
 * hunks to read, and `diff.context=0` hunks without a line on one side, which the whole file and staged blame misplace.
 */
const PLAIN = ["--no-ext-diff", "--no-color", "--unified=3"];

/** A file with a merge conflict: Git gives a combined diff (`diff --cc`) or, for the index, only says it's unmerged. */
const UNMERGED = /^(diff --cc |\* Unmerged path )/m;

/** Git's word for a file with a merge conflict, which the index holds only as its two sides and their base. */
const CONFLICTED = /is in the index, but not at stage 0/i;

/** Git's word for a path a commit hasn't, as `show` and `blame` say it. */
const MISSING_PATH = /exists on disk, but not in|does not exist|no such path/i;

/**
 * Fetch the unified diff for a specific file.
 * The git command varies based on the diff source:
 * - commit: `git diff-tree -p <hash>^1 <hash> -- <path>` (or `--root <hash>` for root commits)
 * - stash: `git diff -p <hash>^1 <hash> -- <path>`
 * - staged: `git diff --cached -p -- <path>`
 * - unstaged: `git diff -p -- <path>`
 * - untracked: reads the file directly and presents as all-added
 * - range: `git diff -p <base> <hash> -- <path>` (a pull request's change)
 */
export async function getFileDiff(
  repoPath: string,
  commitHash: string,
  filePath: string,
  source: DiffSource,
  signal?: AbortSignal,
  base?: string,
): Promise<FileDiff> {
  // Untracked files have no git diff — read the file and synthesize an all-added diff
  if (source === "untracked") {
    return getUntrackedFileDiff(repoPath, filePath);
  }

  let args: string[];
  switch (source) {
    case "commit":
      // First parent, like the commit's file list (merges included); root commits fall back below.
      args = ["diff-tree", ...PLAIN, "-p", "--no-commit-id", `${commitHash}^1`, commitHash, "--", literal(filePath)];
      break;
    case "stash":
      args = ["diff", ...PLAIN, "-p", `${commitHash}^1`, commitHash, "--", literal(filePath)];
      break;
    case "staged":
      args = ["diff", ...PLAIN, "--cached", "-p", "--", literal(filePath)];
      break;
    case "unstaged":
      args = ["diff", ...PLAIN, "-p", "--", literal(filePath)];
      break;
    case "range":
      args = ["diff", ...PLAIN, "-p", base ?? `${commitHash}^1`, commitHash, "--", literal(filePath)];
      break;
  }

  // A blank unchanged line without its space (`diff.suppressBlankEmpty`) would be dropped, and the lines after it misnumbered.
  const patch = (args: string[]) =>
    runGit(repoPath, ["-c", "diff.suppressBlankEmpty=false", ...args], signal, MAX_FILE_BYTES);
  let result = await patch(args);

  // Root commits have no ^1: diff against the empty tree instead.
  if (result.exitCode !== 0 && source === "commit" && /bad revision|unknown revision/.test(result.stderr)) {
    result = await patch([
      "diff-tree",
      ...PLAIN,
      "-p",
      "--no-commit-id",
      "--root",
      commitHash,
      "--",
      literal(filePath),
    ]);
  }

  // A stash's untracked file (`git stash -u`) is in its third parent.
  if (source === "stash" && result.exitCode === 0 && !result.stdout.trim()) {
    const untracked = await patch([
      "diff",
      ...PLAIN,
      "-p",
      `${commitHash}^1`,
      `${commitHash}^3`,
      "--",
      literal(filePath),
    ]);
    // No third parent (a stash without -u): the empty diff stands. Any other failure is said below.
    if (!NO_REVISION.test(untracked.stderr)) result = untracked;
  }

  // A conflicted file is shown against HEAD: its conflict markers as added lines.
  if ((source === "staged" || source === "unstaged") && result.exitCode === 0 && UNMERGED.test(result.stdout)) {
    result = await patch(["diff", ...PLAIN, "-p", "HEAD", "--", literal(filePath)]);
  }

  // A failed read is an error, not a file without changes.
  if (result.exitCode !== 0 && !result.truncated && !signal?.aborted)
    throw new Error(result.stderr.trim() || "git could not read the diff");
  if (!result.stdout.trim()) return { filePath, hunks: [], isBinary: false };

  return parseUnifiedDiff(result.stdout, filePath, result.truncated);
}

/** Read an untracked file and present as an all-added diff. */
async function getUntrackedFileDiff(repoPath: string, filePath: string): Promise<FileDiff> {
  try {
    const content = await readWorktreeFile(repoPath, filePath);
    // Empty, it has no hunk: Git shows an empty new file without one too.
    if (!content || content.isBinary || content.lines.length === 0)
      return { filePath, hunks: [], isBinary: content?.isBinary ?? false };
    const displayLines = content.lines;

    const diffLines: import("../../core/git/types").DiffLine[] = displayLines.map((line, idx) => ({
      type: "add" as const,
      content: line,
      newLineNo: idx + 1,
    }));

    return {
      filePath,
      hunks: [
        {
          oldStart: 0,
          oldCount: 0,
          newStart: 1,
          newCount: displayLines.length,
          header: `@@ -0,0 +1,${displayLines.length} @@ (new file)`,
          lines: diffLines,
        },
      ],
      isBinary: false,
      ...(content.truncated ? { truncated: true } : {}),
    };
  } catch (err) {
    // Gone since it was listed: no changes. Unreadable (permissions): an error, not an empty file.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { filePath, hunks: [], isBinary: false };
    throw err;
  }
}

/**
 * Fetch full-file content for a diff target.
 * Uses the target/right side of the diff when possible; deleted commit files
 * fall back to the first parent so the removed file can still be inspected.
 */
export async function getFileContent(
  repoPath: string,
  commitHash: string,
  filePath: string,
  source: DiffSource,
  signal?: AbortSignal,
  base?: string,
): Promise<FileContent> {
  if (source === "unstaged" || source === "untracked")
    return (await readWorktreeFile(repoPath, filePath)) ?? { filePath, lines: [], isBinary: false };

  const specs = (() => {
    switch (source) {
      case "commit":
        return [`${commitHash}:${filePath}`, `${commitHash}^:${filePath}`];
      case "stash":
        return [`${commitHash}:${filePath}`, `${commitHash}^1:${filePath}`, `${commitHash}^3:${filePath}`];
      case "staged":
        return [`:${filePath}`];
      case "range":
        return [`${commitHash}:${filePath}`, `${base ?? `${commitHash}^`}:${filePath}`];
    }
  })();

  for (const spec of specs) {
    const { stdout, exitCode, stderr, truncated } = await runGit(repoPath, ["show", spec], signal, MAX_FILE_BYTES);
    if (exitCode === 0 || truncated) {
      // Git emits this for binary blobs through stdout; keep behavior conservative.
      if (stdout.includes("\0")) return { filePath, lines: [], isBinary: true };
      return textToFileContent(filePath, stdout, truncated);
    }
    // A staged file with a merge conflict: its diff shows the working tree's file with its markers, so this does too.
    if (source === "staged" && CONFLICTED.test(stderr))
      return (await readWorktreeFile(repoPath, filePath)) ?? { filePath, lines: [], isBinary: false };
    // A side without the file (added or deleted) is no error: the next one is tried. Anything else is.
    if (!MISSING_PATH.test(stderr) && !signal?.aborted) throw new Error(stderr.trim() || "git could not read the file");
  }

  return { filePath, lines: [], isBinary: false };
}

/**
 * Fetch blame annotations for a specific file, numbered by the lines of the file it blames:
 * - commit, range, stash: that commit's file (a stash is a commit), the diff's new side
 * - unstaged, untracked: the working tree's file, with lines not committed yet on Git's all-zero hash
 * - staged: HEAD's file, the diff's old side (the viewer matches lines through the diff, `oldLineOf`)
 */
export async function getFileBlame(
  repoPath: string,
  commitHash: string,
  filePath: string,
  source: DiffSource,
  signal?: AbortSignal,
  _base?: string,
): Promise<BlameLine[]> {
  const ref =
    source === "commit" || source === "range" || source === "stash"
      ? [commitHash]
      : source === "staged"
        ? ["HEAD"]
        : // No revision: Git blames the file as it is on disk.
          [];

  const { stdout, exitCode, stderr, truncated } = await runGit(
    repoPath,
    ["blame", "--porcelain", ...ref, "--", filePath],
    signal,
    MAX_FILE_BYTES,
  );

  // A file the commit hasn't (a new one, blamed against HEAD) has no blame; any other failure is an error.
  if (exitCode !== 0 && !truncated && !signal?.aborted && !MISSING_PATH.test(stderr))
    throw new Error(stderr.trim() || "git could not read the blame");
  if ((exitCode !== 0 && !truncated) || !stdout.trim()) return [];
  const lines = parseBlameOutput(stdout);
  // A byte cut can end inside the last entry.
  return truncated ? lines.slice(0, -1) : lines;
}
