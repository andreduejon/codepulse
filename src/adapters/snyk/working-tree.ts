import { existsSync } from "node:fs";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDependencyFile } from "../../core/snyk/dependency-files";

export interface WorkingTreeSnapshot {
  commit: string;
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

/** Paths per `git hash-object`: well under Windows' 32,767-character command line. */
const HASH_BATCH = 100;

export async function dependencyFingerprint(
  repoPath: string,
  signal?: AbortSignal,
  env: Record<string, string | undefined> = process.env,
  run: Run = spawnRun,
): Promise<string> {
  const git = async (args: string[]) => {
    const result = await run(["git", ...args], { cwd: repoPath, env, signal });
    if (result.exitCode !== 0) throw new Error("Unable to read the working tree for a scan.");
    return result.stdout;
  };
  const head = await run(["git", "rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { cwd: repoPath, env, signal });
  const status = await git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"]);
  // Each entry: two status letters, a space, the path.
  const paths = [
    ...new Set(
      status
        .split("\0")
        .filter(entry => entry.length > 3)
        .map(entry => entry.slice(3))
        .filter(isDependencyFile),
    ),
  ].sort();
  const present = paths.filter(path => existsSync(join(repoPath, path)));
  // In batches: a change across hundreds of manifests would not fit one command line on Windows.
  const hashes: string[] = [];
  for (let start = 0; start < present.length; start += HASH_BATCH)
    hashes.push(
      ...(await git(["hash-object", "--", ...present.slice(start, start + HASH_BATCH)])).trim().split(/\r?\n/),
    );
  const byPath = new Map(present.map((path, index) => [path, hashes[index] ?? ""]));
  return [
    head.exitCode === 0 ? head.stdout.trim() : "",
    ...paths.map(path => `${path} ${byPath.get(path) ?? "deleted"}`),
  ].join("\n");
}
