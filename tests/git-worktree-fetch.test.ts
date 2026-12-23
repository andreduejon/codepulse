import { expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getLastFetchTime, getRepoRoot, runGit } from "../src/adapters/git/repo";
import * as repoGit from "../src/adapters/git/repo-git";
import { gitFolders, gitFoldersOf } from "../src/adapters/git/repo-watch";
import { removeFolder } from "../src/testing/remove-folder";

/** A repository with one commit and a linked worktree beside it, its path with spaces. */
async function repoWithWorktree(root: string): Promise<string> {
  const git = async (args: string[]) => {
    const result = await runGit(root, args);
    if (result.exitCode !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };
  await git(["init"]);
  await git(["-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "--allow-empty", "-m", "initial"]);
  const worktree = join(root, "linked worktree");
  await git(["worktree", "add", "--detach", worktree, "HEAD"]);
  return worktree;
}

test("last fetch time handles absolute linked-worktree Git directory and spaces", async () => {
  const root = await mkdtemp(join(tmpdir(), "codepulse git paths "));
  try {
    const worktree = await repoWithWorktree(root);
    const { stdout } = await runGit(worktree, ["rev-parse", "--git-dir"]);
    await writeFile(resolve(worktree, stdout.trim(), "FETCH_HEAD"), "test fetch\n");
    expect(await getLastFetchTime(worktree)).toBeInstanceOf(Date);
  } finally {
    await removeFolder(root);
  }
});

test("the root read from a subfolder brings its Git folders, as Git gives them: the last fetch then runs no Git", async () => {
  const root = await mkdtemp(join(tmpdir(), "codepulse git root "));
  try {
    const worktree = await repoWithWorktree(root);
    const sub = join(worktree, "a folder");
    await mkdir(sub);
    const top = await getRepoRoot(sub);
    // Windows' Git gives `C:/…`.
    expect(resolve(top as string)).toBe(await realpath(worktree));
    const asked = await runGit(top as string, ["rev-parse", "--git-dir", "--git-common-dir"]);
    expect(await gitFolders(top as string)).toEqual(gitFoldersOf(top as string, asked.stdout.trim().split(/\r?\n/)));

    const dirs = await gitFolders(top as string);
    await writeFile(join(dirs?.gitDir as string, "FETCH_HEAD"), "test fetch\n");
    const git = spyOn(repoGit, "runGit");
    try {
      expect(await getLastFetchTime(top as string)).toBeInstanceOf(Date);
      expect(git).not.toHaveBeenCalled();
    } finally {
      git.mockRestore();
    }
  } finally {
    await removeFolder(root);
  }
});
