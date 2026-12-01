/**
 * The working tree as a commit, for a Snyk scan of what is not committed yet. Nothing of the user's changes: Git adds
 * every file as it is now (changed, staged and new ones; not the ignored) to a copy of the index, writes that as a
 * tree, and makes a commit of it on top of HEAD. The user's index, files, branch and stash stay as they were. The
 * commit has no ref, so Git's garbage collection takes it, with its objects, once it is old.
 */
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export interface WorkingTreeSnapshot {
  /** The snapshot commit: the working tree's files, HEAD its parent. */
  commit: string;
  /** HEAD when it was taken; null in a repository without a commit yet. */
  head: string | null;
}

type Run = (
  command: string[],
  options: { cwd: string; env?: Record<string, string | undefined>; signal?: AbortSignal },
) => Promise<{ stdout: string; stderr?: string; exitCode: number }>;

const spawnRun: Run = async (command, options) => {
  const child = Bun.spawn(command, {
    cwd: options.cwd,
    env: options.env,
    stdout: "pipe",
    stderr: "pipe",
    signal: options.signal,
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
};

/** The name the snapshot commit is made under: the user's own may not be set, and it is no one's commit. */
const IDENTITY = {
  GIT_AUTHOR_NAME: "codepulse",
  GIT_AUTHOR_EMAIL: "codepulse@localhost",
  GIT_COMMITTER_NAME: "codepulse",
  GIT_COMMITTER_EMAIL: "codepulse@localhost",
};

export async function snapshotWorkingTree(
  repoPath: string,
  signal?: AbortSignal,
  env: Record<string, string | undefined> = process.env,
  run: Run = spawnRun,
): Promise<WorkingTreeSnapshot> {
  const git = async (args: string[], extra: Record<string, string> = {}) => {
    const result = await run(["git", ...args], { cwd: repoPath, env: { ...env, ...extra }, signal });
    if (result.exitCode !== 0) throw new Error("Unable to read the working tree for a scan.");
    return result.stdout.trim();
  };
  const head = await run(["git", "rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { cwd: repoPath, env, signal });
  const parent = head.exitCode === 0 ? head.stdout.trim() : null;
  const folder = await mkdtemp(join(tmpdir(), `codepulse-snyk-index-${process.pid}-`));
  try {
    // A copy of the index: Git hashes again only the files that changed since it was written.
    const index = join(folder, "index");
    await copyFile(resolve(repoPath, await git(["rev-parse", "--git-path", "index"])), index).catch(() => {});
    const own = { GIT_INDEX_FILE: index };
    await git(["add", "--all"], own);
    const tree = await git(["write-tree"], own);
    const commit = await git(
      ["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", "codepulse: the working tree, for a Snyk scan"],
      IDENTITY,
    );
    return { commit, head: parent };
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}
