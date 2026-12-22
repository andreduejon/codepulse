import { afterEach, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeFolder } from "../../testing/remove-folder";
import { getMainBranchCommits } from "./repo-dashboard";
import { runGit } from "./repo-git";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => removeFolder(root)));
});

test("a tracked file named HEAD doesn't empty the main branch's commits", async () => {
  const repo = await mkdtemp(join(tmpdir(), "codepulse-dashboard-"));
  roots.push(repo);
  const git = (...args: string[]) => runGit(repo, ["-c", "user.name=T", "-c", "user.email=t@example.test", ...args]);
  await git("init", "-q");
  await writeFile(join(repo, "HEAD"), "a file\n");
  await git("add", "HEAD");
  await git("commit", "-q", "-m", "adds a file named HEAD");

  const commits = await getMainBranchCommits(repo, { ref: "HEAD" }, 0);
  expect(commits.map(commit => commit.subject)).toEqual(["adds a file named HEAD"]);
}, 30_000);
