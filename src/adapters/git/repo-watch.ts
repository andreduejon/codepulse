import { type Dirent, type FSWatcher, watch } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { runGit } from "./repo-git";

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

async function stamp(path: string): Promise<string> {
  try {
    const info = await stat(path);
    return `${info.mtimeMs}:${info.ctimeMs}:${info.size}:${info.ino}`;
  } catch {
    return "-";
  }
}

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

export const isInsideGitFolder = (name: string) => /^\.git(?:[\\/]|$)/.test(name);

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
