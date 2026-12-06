/**
 * What lets the auto refresh skip when nothing changed: a fingerprint of what Git keeps about the repository, read
 * in-process (stats, no Git process), and a watch on the working tree. An idle repository then costs no Git process at
 * all, where a refresh ran seven every interval.
 */
import { type Dirent, type FSWatcher, readdirSync, statSync, watch } from "node:fs";
import { join, resolve } from "node:path";
import { runGit } from "./repo-git";

/** Each repository's Git folders, read once: the worktree's own (HEAD, index) and the shared one (refs, packs). */
const folders = new Map<string, Promise<{ gitDir: string; commonDir: string } | null>>();

function gitFolders(repoPath: string) {
  let known = folders.get(repoPath);
  if (!known) {
    known = runGit(repoPath, ["rev-parse", "--git-dir", "--git-common-dir"]).then(({ stdout, exitCode }) => {
      const [gitDir, commonDir] = stdout.trim().split(/\r?\n/);
      if (exitCode !== 0 || !gitDir || !commonDir) return null;
      return { gitDir: resolve(repoPath, gitDir), commonDir: resolve(repoPath, commonDir) };
    });
    // A failed read is asked again next time (a repository still being cloned).
    known.then(result => result === null && folders.delete(repoPath)).catch(() => folders.delete(repoPath));
    folders.set(repoPath, known);
  }
  return known;
}

/** A file's time and size, or `-` when it isn't there. */
function stamp(path: string): string {
  try {
    const stat = statSync(path);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch {
    return "-";
  }
}

/** Every file under a folder (loose refs), with its stamp, in a fixed order. */
function stamps(dir: string, out: string[]): void {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) stamps(path, out);
    else out.push(`${entry.name}=${stamp(path)}`);
  }
}

/**
 * A fingerprint of the repository as Git keeps it: HEAD, the index, every ref (loose, packed or a reftable), the last
 * fetch, the stash and an operation in progress (merge, rebase). The same fingerprint means a refresh would read the same
 * history, refs and staged files. Null when it can't be read; then nothing is skipped.
 */
export async function repoFingerprint(repoPath: string): Promise<string | null> {
  const dirs = await gitFolders(repoPath).catch(() => null);
  if (!dirs) return null;
  const { gitDir, commonDir } = dirs;
  const parts = [
    ...["HEAD", "index", "FETCH_HEAD", "ORIG_HEAD", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"].map(
      name => `${name}=${stamp(join(gitDir, name))}`,
    ),
    `rebase-merge=${stamp(join(gitDir, "rebase-merge"))}`,
    `rebase-apply=${stamp(join(gitDir, "rebase-apply"))}`,
    ...["packed-refs", "config", "FETCH_HEAD", "logs/refs/stash", "reftable/tables.list"].map(
      name => `${name}=${stamp(join(commonDir, name))}`,
    ),
  ];
  stamps(join(commonDir, "refs"), parts);
  // A linked worktree keeps its own refs (bisect, worktree refs) beside its HEAD.
  if (gitDir !== commonDir) stamps(join(gitDir, "refs"), parts);
  return Bun.hash(parts.join("\n")).toString(36);
}

/** A path the watch reports, relative to the working tree, that is Git's own (the fingerprint covers it). */
export const isInsideGitFolder = (name: string) => /^\.git(?:[\\/]|$)/.test(name);

/**
 * Calls `onChange` when a file of the working tree changes; what changes inside `.git` is the fingerprint's. Null when
 * the system can't watch the folder, and `watching()` false once a watch failed: then every refresh reads the working
 * tree, as without one.
 */
export function watchWorkTree(
  repoPath: string,
  onChange: () => void,
): { stop: () => void; watching: () => boolean } | null {
  let watcher: FSWatcher;
  try {
    watcher = watch(repoPath, { recursive: true }, (_event, filename) => {
      if (isInsideGitFolder(filename?.toString() ?? "")) return;
      onChange();
    });
  } catch {
    return null;
  }
  // A watch that fails later (the folder removed, too many folders to watch) stops: the tree may have changed since.
  let failed = false;
  watcher.on("error", () => {
    if (failed) return;
    failed = true;
    watcher.close();
    onChange();
  });
  return { stop: () => watcher.close(), watching: () => !failed };
}
