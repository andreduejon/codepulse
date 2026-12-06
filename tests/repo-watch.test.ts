/** What lets the auto refresh skip: the repository's fingerprint, read without Git, and a watch on the working tree. */
import { afterEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runGit } from "../src/adapters/git/repo";
import { isInsideGitFolder, repoFingerprint, watchWorkTree } from "../src/adapters/git/repo-watch";
import { waitFor } from "../src/testing/wait";

/** Each test runs a dozen Git processes, which start slowly on Windows. */
const GIT_TIMEOUT = 30_000;
const roots: string[] = [];
const stops: (() => void)[] = [];

afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  await Promise.all(
    roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 50, retryDelay: 100 })),
  );
});

async function repo() {
  const root = await mkdtemp(join(tmpdir(), "codepulse-watch-"));
  roots.push(root);
  const git = async (...args: string[]) => {
    const result = await runGit(root, ["-c", "user.name=T", "-c", "user.email=t@example.test", ...args]);
    if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  };
  await git("init", "-q", "-b", "main");
  await writeFile(join(root, "file.txt"), "one\n");
  await git("add", ".");
  await git("commit", "-q", "-m", "one");
  return { root, git };
}

test(
  "the fingerprint holds while nothing happens, and moves with a commit, a branch, a tag, the index and the stash",
  async () => {
    const { root, git } = await repo();
    const now = () => repoFingerprint(root);
    const first = await now();
    expect(first).not.toBeNull();
    expect(await now()).toBe(first);
    const moves = async (change: () => Promise<unknown>) => {
      const before = await now();
      await change();
      expect(await now()).not.toBe(before);
    };
    await moves(async () => {
      await writeFile(join(root, "file.txt"), "two\n");
      await git("add", ".");
    });
    await moves(() => git("commit", "-q", "-m", "two"));
    await moves(() => git("branch", "side"));
    await moves(() => git("tag", "v1"));
    await moves(() => git("checkout", "-q", "side"));
    await moves(async () => {
      await writeFile(join(root, "file.txt"), "three\n");
      await git("stash", "-q");
    });
    await moves(() => git("pack-refs", "--all"));
    // Which untracked files show, and the settings (a remote).
    await moves(() => writeFile(join(root, ".git", "info", "exclude"), "*.log\n"));
    await moves(() => git("remote", "add", "origin", "https://example.test/repo.git"));
    // Not a repository: no fingerprint, so nothing is skipped.
    const plain = await mkdtemp(join(tmpdir(), "codepulse-watch-plain-"));
    roots.push(plain);
    expect(await repoFingerprint(plain)).toBeNull();
  },
  GIT_TIMEOUT,
);

test(
  "the watch sees a file of the working tree change; what changes inside .git is the fingerprint's",
  async () => {
    const { root } = await repo();
    let changes = 0;
    // Linux watches no tree (one watch per folder, a walk on the main thread): every refresh reads it there.
    expect(watchWorkTree(root, () => {}, "linux")).toBeNull();
    const watch = watchWorkTree(root, () => changes++, process.platform === "linux" ? "darwin" : process.platform);
    // A system that can't watch says so, and every refresh reads the working tree as before.
    if (!watch) return;
    stops.push(watch.stop);
    expect(watch.watching()).toBe(true);
    // The watch starts on its own time (macOS: a moment after it is set up): the file changes until it is seen.
    let edits = 0;
    await waitFor(() => {
      writeFileSync(join(root, "new.txt"), `edit ${++edits}\n`);
      return changes > 0;
    });
    expect(isInsideGitFolder(".git")).toBe(true);
    expect(isInsideGitFolder(join(".git", "refs", "heads", "main"))).toBe(true);
    expect(isInsideGitFolder(".github/workflows/ci.yml")).toBe(false);
    expect(isInsideGitFolder(".gitignore")).toBe(false);
  },
  GIT_TIMEOUT,
);
