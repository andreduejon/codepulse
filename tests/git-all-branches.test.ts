import { expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getBranches, getCommits, getPathMatchingHashes, runGit } from "../src/adapters/git/repo";
import { debugLog } from "../src/core/debug-events";
import { branchLabel } from "../src/core/git/log";
import { removeFolder } from "../src/testing/remove-folder";
import { branchItems } from "../src/tui/hooks/menu-branch-items";

async function repo() {
  const root = await mkdtemp(join(tmpdir(), "codepulse all branches "));
  const git = async (...args: string[]) => {
    const result = await runGit(root, ["-c", "user.name=Test", "-c", "user.email=test@example.test", ...args]);
    if (result.exitCode !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };
  await git("init", "-b", "main");
  return { root, git };
}

test("all branches skip tool refs and stash internals but keep branches, tags and a detached HEAD", async () => {
  const { root, git } = await repo();
  try {
    await writeFile(join(root, "file.txt"), "one\n");
    await git("add", "file.txt");
    await git("commit", "-m", "main commit");
    await git("checkout", "-b", "feature");
    await git("commit", "--allow-empty", "-m", "feature commit");
    await git("tag", "v1");
    await git("checkout", "main");
    // A T3-style checkpoint: a commit only a private ref points to.
    const tree = await git("rev-parse", "HEAD^{tree}");
    const checkpoint = await git("commit-tree", tree, "-p", "HEAD", "-m", "t3 checkpoint");
    await git("update-ref", "refs/t3/orchestration-v2/checkpoints/thread/ordinal/1", checkpoint);
    await writeFile(join(root, "file.txt"), "stashed\n");
    await git("stash");
    await git("checkout", "--detach");
    await git("commit", "--allow-empty", "-m", "detached commit");

    const subjects = (await getCommits(root, { all: true })).map(commit => commit.subject);
    expect(subjects).toEqual(expect.arrayContaining(["detached commit", "feature commit", "main commit"]));
    expect(subjects).not.toContain("t3 checkpoint");
    expect(subjects.some(subject => subject.includes("WIP on") || subject.startsWith("index on"))).toBe(false);
    expect(await getPathMatchingHashes(root, "file.txt", { all: true })).not.toContain(checkpoint);
  } finally {
    await removeFolder(root);
  }
});

test("the checked-out branch alone (Show all branches off) loads before the first commit, and then its own history", async () => {
  const { root, git } = await repo();
  try {
    await writeFile(join(root, "new.txt"), "new\n");
    // Before the first commit: no history, and no failure (the Uncommitted row still shows the change).
    expect(await getCommits(root, { all: false })).toEqual([]);
    await git("add", "new.txt");
    await git("commit", "-m", "first");
    await git("checkout", "-b", "side");
    await git("commit", "--allow-empty", "-m", "side work");
    await git("checkout", "main");
    expect((await getCommits(root, { all: false })).map(commit => commit.subject)).toEqual(["first"]);
  } finally {
    await removeFolder(root);
  }
});

test("all branches load an empty repository and a file named HEAD", async () => {
  const { root, git } = await repo();
  try {
    expect(await getCommits(root, { all: true })).toEqual([]);
    await writeFile(join(root, "HEAD"), "not a revision\n");
    await git("add", "HEAD");
    await git("commit", "-m", "adds HEAD file");
    expect((await getCommits(root, { all: true })).map(commit => commit.subject)).toEqual(["adds HEAD file"]);
  } finally {
    await removeFolder(root);
  }
});

test("a refresh reads no remotes, and a local branch named origin/x stays local beside a remote called origin", async () => {
  const { root, git } = await repo();
  try {
    await git("commit", "--allow-empty", "-m", "first");
    await git("remote", "add", "origin", "https://example.invalid/r.git");
    await git("update-ref", "refs/remotes/origin/main", "HEAD");
    await git("checkout", "-b", "origin/topic");
    const remoteReads = () => debugLog.all().filter(event => event.message === "git remote").length;
    const before = remoteReads();
    const [commits, branches] = await Promise.all([getCommits(root, { all: true }), getBranches(root)]);
    expect(remoteReads() - before).toBe(0);
    expect(branches.find(branch => branch.name === "origin/main")?.isRemote).toBe(true);
    expect(branches.find(branch => branch.name === "origin/topic")).toEqual(
      expect.objectContaining({ isRemote: false, isCurrent: true }),
    );
    expect(commits[0]?.refs).toEqual(
      expect.arrayContaining([
        { name: "origin/main", type: "remote", isCurrent: false },
        { name: "origin/topic", type: "branch", isCurrent: true },
        { name: "main", type: "branch", isCurrent: false },
      ]),
    );
  } finally {
    await removeFolder(root);
  }
});

test("the Menu's remote branch origin/topic shows the remote's history, not a local branch of that name", async () => {
  const { root, git } = await repo();
  try {
    await git("commit", "--allow-empty", "-m", "first");
    await git("commit", "--allow-empty", "-m", "remote tip");
    await git("update-ref", "refs/remotes/origin/topic", "HEAD");
    await git("reset", "--hard", "HEAD~1");
    await git("checkout", "-b", "origin/topic");
    await git("commit", "--allow-empty", "-m", "local tip");
    const viewed: (string | null)[] = [];
    const rows = branchItems({
      branches: await getBranches(root),
      currentBranch: "origin/topic",
      shown: null,
      viewing: false,
      colorIndex: () => 0,
      collapsed: { local: () => false, remote: () => false },
      toggle: { local: () => {}, remote: () => {} },
      view: branch => viewed.push(branch),
    });
    const remoteRows = rows.slice(rows.findIndex(row => row.kind === "section" && row.label === "Remote"));
    for (const row of remoteRows) if (row.kind === "branch" && row.name === "origin/topic") row.run();
    expect(viewed).toHaveLength(1);
    const [commit] = await getCommits(root, { branch: viewed[0] ?? "" });
    expect(commit?.subject).toBe("remote tip");
    // The bar and the Menu name it as the row did.
    expect(branchLabel(viewed[0] ?? "")).toBe("origin/topic");
  } finally {
    await removeFolder(root);
  }
});
