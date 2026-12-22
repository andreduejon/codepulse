/** Diffs, file contents and blame, read from Git's output, with the limits that keep a large file from filling memory. */
import type { BlameLine, FileContent, FileDiff } from "./types";

/** Maximum number of diff lines before truncation. */
const MAX_DIFF_LINES = 5000;

/** Byte cap for loading file content into memory; far more than MAX_DIFF_LINES of typical text. */
export const MAX_FILE_BYTES = 8 * 1024 * 1024;

export function bytesAreBinary(view: Uint8Array): boolean {
  const checkLen = Math.min(view.length, 8192);
  for (let i = 0; i < checkLen; i++) {
    if (view[i] === 0) return true;
  }
  return false;
}

/** `cut` = content was stopped at MAX_FILE_BYTES, so its last line may be partial. */
export function textToFileContent(filePath: string, content: string, cut = false): FileContent {
  // A Windows file's `\r` would draw as a second line break.
  const lines = content.split(/\r?\n/);
  if (cut || (lines.length > 0 && lines[lines.length - 1] === "")) lines.pop();
  const truncated = cut || lines.length > MAX_DIFF_LINES;
  return {
    filePath,
    lines: truncated ? lines.slice(0, MAX_DIFF_LINES) : lines,
    isBinary: false,
    ...(truncated ? { truncated: true } : {}),
  };
}

/**
 * @internal Exported for testing.
 * Parse unified diff output (`git diff -p`) for a single file into a structured FileDiff.
 * `cut` = output was stopped at MAX_FILE_BYTES, so its last line may be partial.
 */
export function parseUnifiedDiff(stdout: string, filePath: string, cut = false): FileDiff {
  if (!stdout.trim()) {
    return { filePath, hunks: [], isBinary: false };
  }

  // A Windows file's `\r` would draw as a second line break.
  const lines = stdout.split(/\r?\n/);
  // Git says a file is binary in the header, before any hunk: the same words in a text file's lines don't count.
  const firstHunk = lines.findIndex(line => line.startsWith("@@"));
  const header = firstHunk === -1 ? lines : lines.slice(0, firstHunk);
  if (header.some(line => /^Binary files .* differ$/.test(line) || line === "GIT binary patch")) {
    return { filePath, hunks: [], isBinary: true };
  }

  if (cut) lines.pop();
  const hunks: import("./types").DiffHunk[] = [];
  let currentHunk: import("./types").DiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;
  let totalLines = 0;
  let truncated = cut;

  for (const line of lines) {
    // Once we hit the line limit, stop parsing
    if (totalLines >= MAX_DIFF_LINES) {
      truncated = true;
      break;
    }

    // Parse hunk header: @@ -oldStart,oldCount +newStart,newCount @@
    const hunkMatch = line.match(/^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@(.*)/);
    if (hunkMatch) {
      currentHunk = {
        oldStart: parseInt(hunkMatch[1], 10),
        oldCount: hunkMatch[2] !== undefined ? parseInt(hunkMatch[2], 10) : 1,
        newStart: parseInt(hunkMatch[3], 10),
        newCount: hunkMatch[4] !== undefined ? parseInt(hunkMatch[4], 10) : 1,
        header: line,
        lines: [],
      };
      hunks.push(currentHunk);
      oldLine = currentHunk.oldStart;
      newLine = currentHunk.newStart;
      continue;
    }

    // Skip diff header lines (diff --git, index, ---, +++)
    if (!currentHunk) continue;

    if (line.startsWith("+")) {
      currentHunk.lines.push({
        type: "add",
        content: line.slice(1),
        newLineNo: newLine,
      });
      newLine++;
      totalLines++;
    } else if (line.startsWith("-")) {
      currentHunk.lines.push({
        type: "delete",
        content: line.slice(1),
        oldLineNo: oldLine,
      });
      oldLine++;
      totalLines++;
    } else if (line.startsWith(" ")) {
      // Context line
      currentHunk.lines.push({
        type: "context",
        content: line.slice(1),
        oldLineNo: oldLine,
        newLineNo: newLine,
      });
      oldLine++;
      newLine++;
      totalLines++;
    } else if (line.startsWith("\\")) {
      // "\ No newline at end of file" — skip
    }
  }

  return {
    filePath,
    hunks,
    isBinary: false,
    ...(truncated ? { truncated: true } : {}),
  };
}

/**
 * @internal Exported for testing.
 * Parse `git blame --porcelain` output into structured BlameLine[].
 */
export function parseBlameOutput(stdout: string): BlameLine[] {
  if (!stdout.trim()) return [];

  const result: BlameLine[] = [];
  const lines = stdout.split(/\r?\n/);
  // Git names a commit's author only the first time the commit appears.
  const authors = new Map<string, string>();
  let i = 0;

  while (i < lines.length) {
    const headerLine = lines[i];
    // Blame header: <hash, 40 or 64 characters> <orig-line> <final-line> [<num-lines>]
    const headerMatch = headerLine.match(/^([0-9a-f]{40}|[0-9a-f]{64})\s+\d+\s+(\d+)/);
    if (!headerMatch) {
      i++;
      continue;
    }

    const commitHash = headerMatch[1];
    const lineNo = parseInt(headerMatch[2], 10);
    let author = authors.get(commitHash) ?? "";
    i++;

    // Read key-value pairs until the content line (starts with \t)
    while (i < lines.length && !lines[i].startsWith("\t")) {
      const kv = lines[i];
      if (kv.startsWith("author ")) {
        author = kv.slice(7);
        authors.set(commitHash, author);
      }
      i++;
    }

    // The content line starts with a tab
    let content = "";
    if (i < lines.length && lines[i].startsWith("\t")) {
      content = lines[i].slice(1);
      i++;
    }

    result.push({
      commitHash,
      shortHash: commitHash.slice(0, 7),
      author,
      lineNo,
      content,
    });
  }

  return result;
}

/**
 * The line of the diff's old side that a line of its new side was, or undefined for a line the diff added. Lines
 * outside the hunks moved by what the hunks before them added and removed. Staged changes are blamed on HEAD (the old
 * side), so their lines are matched through this.
 */
export function oldLineOf(diff: FileDiff, newLineNo: number): number | undefined {
  let shift = 0;
  for (const hunk of diff.hunks) {
    if (newLineNo < hunk.newStart) break;
    if (newLineNo < hunk.newStart + hunk.newCount) {
      const line = hunk.lines.find(l => l.newLineNo === newLineNo);
      return line?.type === "context" ? line.oldLineNo : undefined;
    }
    shift = hunk.newStart + hunk.newCount - (hunk.oldStart + hunk.oldCount);
  }
  return newLineNo - shift;
}

/** A line not committed yet (blamed on the working tree) carries Git's all-zero hash. */
export const isUncommittedBlame = (line: BlameLine): boolean => /^0+$/.test(line.commitHash);
