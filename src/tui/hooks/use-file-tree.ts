import type { Accessor } from "solid-js";
import { createMemo } from "solid-js";
import type { FileChange } from "../../core/git/types";
import { createRememberedSignal, type DetailMemory } from "../components/detail-memory";
import type { FileTreeNode, FileTreeRow } from "../utils/file-tree";
import { buildFileTree, flattenFileTree } from "../utils/file-tree";

interface UseFileTreeResult {
  fileTree: Accessor<FileTreeNode>;
  fileTreeRows: Accessor<FileTreeRow[]>;
  collapsedDirs: Accessor<Set<string>>;
  toggleDir: (dirPath: string) => void;
}

export function useFileTree(
  files: Accessor<FileChange[]>,
  subject: Accessor<string>,
  memory?: DetailMemory,
): UseFileTreeResult {
  const fileTree = createMemo((): FileTreeNode => {
    const f = files();
    if (f.length === 0) return { name: "/", fullPath: "/", children: [] };
    return buildFileTree(f);
  });

  const [collapsedDirs, setCollapsedDirs] = createRememberedSignal(
    memory,
    "files.collapsed",
    subject,
    () => new Set<string>(),
  );

  const toggleDir = (dirPath: string) => {
    const next = new Set(collapsedDirs());
    if (next.has(dirPath)) next.delete(dirPath);
    else next.add(dirPath);
    setCollapsedDirs(next);
  };

  // NOTE: fileTreeRows must be defined AFTER fileTree and collapsedDirs
  // per the createMemo TDZ rule (see AGENTS.md).
  const fileTreeRows = createMemo((): FileTreeRow[] => flattenFileTree(fileTree(), collapsedDirs()));

  return { fileTree, fileTreeRows, collapsedDirs, toggleDir };
}
