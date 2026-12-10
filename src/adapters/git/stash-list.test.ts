import { afterEach, expect, test } from "bun:test";
import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeFolder } from "../../testing/remove-folder";
import { getStashList } from "./repo";

/** Each test makes a repository and runs a few Git processes, which start slowly on Windows' ARM64 runner. */
const GIT_TIMEOUT = 30_000;

const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "Dev",
  GIT_AUTHOR_EMAIL: "dev@example.invalid",
  GIT_COMMITTER_NAME: "Dev",
  GIT_COMMITTER_EMAIL: "dev@example.invalid",
};

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => removeFolder(root)));
});

async function git(cwd: string, ...args: string[]): Promise<number> {
  return Bun.spawn(["git", ...args], { cwd, env: ENV, stdout: "ignore", stderr: "ignore" }).exited;
}

/** A repository with one commit and a change in its working tree; null when this Git can't make one of that format. */
async function repository(format: "files" | "reftable"): Promise<string | null> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "codepulse-stash-")));
  roots.push(root);
  const repo = join(root, "repo");
  if ((await git(root, "init", "-q", "-b", "main", `--ref-format=${format}`, repo)) !== 0) return null;
  await writeFile(join(repo, "a.txt"), "one\n");
  await git(repo, "add", "-A");
  await git(repo, "commit", "-q", "-m", "first");
  await writeFile(join(repo, "a.txt"), "two\n");
  return repo;
}

test(
  "a repository without a stash lists none; one with a stash lists it",
  async () => {
    const repo = await repository("files");
    if (!repo) throw new Error("git init failed");
    expect(await getStashList(repo)).toEqual([]);
    expect(await git(repo, "stash", "-q")).toBe(0);
    const stashes = await getStashList(repo);
    expect(stashes).toHaveLength(1);
    expect(stashes[0].refs[0]?.name).toBe("stash@{0}");
  },
  GIT_TIMEOUT,
);

test(
  "a reftable repository's stash is listed too: its refs are not files under .git",
  async () => {
    const repo = await repository("reftable");
    // Git before 2.45 has no reftable: nothing to check.
    if (!repo) return;
    expect(await git(repo, "stash", "-q")).toBe(0);
    expect(await getStashList(repo)).toHaveLength(1);
  },
  GIT_TIMEOUT,
);
