import type { DiffSource, DiffTarget, FileChange } from "../../core/git/types";
import { buildFileTree, flattenFileTree } from "./file-tree";

/**
 * Build a DiffTarget from a commit hash, file path, source, and file list. ←/→ in the diff go through the files as the
 * list shows them: a tree, folders first, not Git's order.
 */
export function buildDiffTarget(
  commitHash: string,
  filePath: string,
  source: DiffSource,
  files: FileChange[],
  /** A `range`'s base. */
  base?: string,
): DiffTarget {
  const shown = flattenFileTree(buildFileTree(files), new Set()).flatMap(row => (row.file ? [row.file] : []));
  const fileList = shown.map(f => f.path);
  const fileIndex = Math.max(0, fileList.indexOf(filePath));
  return {
    commitHash,
    filePath,
    source,
    status: shown[fileIndex]?.status,
    fileList,
    statuses: shown.map(f => f.status),
    fileIndex,
    ...(base ? { base } : {}),
  };
}
