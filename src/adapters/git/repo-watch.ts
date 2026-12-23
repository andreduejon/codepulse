/**
 * What lets the auto refresh skip when nothing changed: a fingerprint of what Git keeps about the repository, read
 * in-process (stats, no Git process), and a watch on the working tree. An idle repository then costs no Git process at
 * all, where a refresh ran seven every interval.
 */
import { type Dirent, type FSWatcher, watch } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { RECENT_APPS, rememberRecent } from "../../core/recent";
import { runGit } from "./repo-git";

/**
 * Each repository's Git folders, read once: the worktree's own (HEAD, index) and the shared one (refs, packs). Only
 * the last few repositories' (`RECENT_APPS`): an older one's are read again, with one Git process.
 */
let folders = new Map<string, Promise<{ gitDir: string; commonDir: string } | null>>();

/** Git's answer to `--git-dir --git-common-dir` (one per line) for `cwd`: both folders, or null. */
export function gitFoldersOf(cwd: string, lines: string[]): { gitDir: string; commonDir: string } | null {
  const [gitDir, commonDir] = lines;
  return gitDir && commonDir ? { gitDir: resolve(cwd, gitDir), commonDir: resolve(cwd, commonDir) } : null;
}

/** A repository's Git folders read with another question (its root at startup): no Git process of their own. */
export function knowGitFolders(repoPath: string, dirs: { gitDir: string; commonDir: string }): void {
  if (!folders.has(repoPath)) folders = rememberRecent(folders, repoPath, Promise.resolve(dirs), RECENT_APPS);
}

export function gitFolders(repoPath: string) {
  let known = folders.get(repoPath);
  if (!known) {
    known = runGit(repoPath, ["rev-parse", "--git-dir", "--git-common-dir"]).then(({ stdout, exitCode }) =>
      exitCode === 0 ? gitFoldersOf(repoPath, stdout.trim().split(/\r?\n/)) : null,
    );
    // A failed read is asked again next time (a repository still being cloned).
    known.then(result => result === null && folders.delete(repoPath)).catch(() => folders.delete(repoPath));
    folders = rememberRecent(folders, repoPath, known, RECENT_APPS);
  }
  return known;
}

/**
 * A file's stamp, or `-` when it isn't there: its time and size, and its inode and change time. Git replaces a ref, HEAD
 * and the index by writing a new file and renaming it over, so the inode changes even where the times are coarse (FAT,
 * HFS+, some network drives: a second or two) and the size is the same (a ref is always 41 bytes).
 */
async function stamp(path: string): Promise<string> {
  try {
    const info = await stat(path);
    return `${info.mtimeMs}:${info.ctimeMs}:${info.size}:${info.ino}`;
  } catch {
    return "-";
  }
}

/** Every file under a folder (loose refs), with its stamp, in a fixed order. */
async function stamps(dir: string): Promise<string[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const sorted = entries.sort((a, b) => (a.name < b.name ? -1 : 1));
  const parts = await Promise.all(
    sorted.map(async entry => {
      const path = join(dir, entry.name);
      return entry.isDirectory() ? await stamps(path) : [`${entry.name}=${await stamp(path)}`];
    }),
  );
  return parts.flat();
}

/**
 * A fingerprint of the repository as Git keeps it: HEAD and its log, the index, every ref (loose, packed or a reftable),
 * the last fetch, the stash, an operation in progress (merge, rebase), the settings and `info/exclude`. The same
 * fingerprint means a refresh would read the same history, refs and staged files. Null when it can't be read; then
 * nothing is skipped. Read off the main thread (asynchronous stats): thousands of loose refs took 100 ms read at once.
 */
export async function repoFingerprint(repoPath: string): Promise<string | null> {
  const dirs = await gitFolders(repoPath).catch(() => null);
  if (!dirs) return null;
  const { gitDir, commonDir } = dirs;
  const named = (dir: string, names: string[]) => names.map(async name => `${name}=${await stamp(join(dir, name))}`);
  const parts = await Promise.all([
    ...named(gitDir, [
      "HEAD",
      // Grows with every move of HEAD: a commit seen even where a stamp's times are too coarse to tell.
      "logs/HEAD",
      "index",
      "FETCH_HEAD",
      "ORIG_HEAD",
      "MERGE_HEAD",
      "CHERRY_PICK_HEAD",
      "REVERT_HEAD",
      "rebase-merge",
      "rebase-apply",
      // A worktree's own settings (its remote, its branch's upstream).
      "config.worktree",
    ]),
    // `info/exclude`: which untracked files show.
    ...named(commonDir, [
      "packed-refs",
      "config",
      "FETCH_HEAD",
      "logs/refs/stash",
      "reftable/tables.list",
      "info/exclude",
    ]),
  ]);
  const refs = await stamps(join(commonDir, "refs"));
  // A linked worktree keeps its own refs (bisect, worktree refs) beside its HEAD.
  const own = gitDir !== commonDir ? await stamps(join(gitDir, "refs")) : [];
  return Bun.hash([...parts, ...refs, ...own].join("\n")).toString(36);
}

/** A path the watch reports, relative to the working tree, that is Git's own (the fingerprint covers it). */
export const isInsideGitFolder = (name: string) => /^\.git(?:[\\/]|$)/.test(name);

/**
 * Calls `onChange` when a file of the working tree changes; what changes inside `.git` is the fingerprint's. Null on
 * Linux and when the system can't watch the folder, and `watching()` false once a watch failed: then every refresh reads
 * the working tree, as without one.
 */
export function watchWorkTree(
  repoPath: string,
  onChange: () => void,
  platform: NodeJS.Platform = process.platform,
): { stop: () => void; watching: () => boolean } | null {
  // Linux watches each folder on its own (inotify): a walk of the whole tree on the main thread (460 ms with 85,000
  // folders), and a watch per folder, node_modules too, out of a limit the user's editor and build tools share. WSL's
  // Windows drives send no events at all. There every refresh reads the working tree, as without a watch.
  if (platform === "linux") return null;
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
