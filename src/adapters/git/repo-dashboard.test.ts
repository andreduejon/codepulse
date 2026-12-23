import { afterEach, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeFolder } from "../../testing/remove-folder";
import { getMainBranch, getMainBranchCommits } from "./repo-dashboard";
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

test("the main branch: the remote's default, else the checked-out one (known), without a name when detached", async () => {
  const repo = await mkdtemp(join(tmpdir(), "codepulse-dashboard-"));
  roots.push(repo);
  const git = (...args: string[]) => runGit(repo, ["-c", "user.name=T", "-c", "user.email=t@example.test", ...args]);
  await git("init", "-q", "-b", "trunk");
  await git("commit", "-q", "--allow-empty", "-m", "first");
  expect(await getMainBranch(repo)).toEqual({ ref: "HEAD", name: "trunk", known: true });
  await git("update-ref", "refs/remotes/origin/main", "HEAD");
  await git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  expect(await getMainBranch(repo)).toEqual({ ref: "origin/main", name: "main" });
  await git("symbolic-ref", "-d", "refs/remotes/origin/HEAD");
  await git("checkout", "-q", "--detach");
  expect(await getMainBranch(repo)).toEqual({ ref: "HEAD", known: true });
  // A cancelled read answers the same, but not as known: the Dashboard asks again.
  const cancelled = new AbortController();
  cancelled.abort();
  expect(await getMainBranch(repo, cancelled.signal)).toEqual({ ref: "HEAD" });
}, 30_000);
