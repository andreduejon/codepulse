/** What the v0.25.0 bug hunt found in the diff and blame: each case failed before its fix. */
import { expect, test } from "bun:test";
import { chmod, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getBranches, runGit } from "../src/adapters/git/repo";
import { getFileBlame, getFileContent, getFileDiff } from "../src/adapters/git/repo-diff";
import { gitEnvironment } from "../src/adapters/git/repo-git";
import { oldLineOf, parseBlameOutput, parseUnifiedDiff, textToFileContent } from "../src/core/git/diff";
import { removeFolder } from "../src/testing/remove-folder";
import { buildFileDisplayLines } from "../src/tui/components/dialogs/diff-utils";

const ME = ["-c", "user.name=Alice", "-c", "user.email=alice@example.test"];

async function repo() {
  const root = await mkdtemp(join(tmpdir(), "codepulse-diff-edge-"));
  const git = async (...args: string[]) => {
    const result = await runGit(root, args);
    if (result.exitCode !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };
  await git("init", "-q", "-b", "main");
  return { root, git };
}

const hash = (c: string) => c.repeat(40);

test("blame names a commit's author on every line, though Git names it only at the commit's first line", () => {
  const out = [
    `${hash("a")} 1 1 2`,
    "author Alice",
    "filename f.txt",
    "\tone",
    `${hash("a")} 2 2`,
    "\ttwo",
    `${hash("b")} 1 3 1`,
    "author Bob",
    "filename f.txt",
    "\tthree",
  ].join("\n");
  expect(parseBlameOutput(out).map(line => `${line.lineNo}:${line.author}`)).toEqual(["1:Alice", "2:Alice", "3:Bob"]);
});

test("a text file whose lines say 'Binary files … differ' is a text diff, Git's own header line is binary", () => {
  const text = [
    "diff --git a/notes.md b/notes.md",
    "--- a/notes.md",
    "+++ b/notes.md",
    "@@ -1 +1,2 @@",
    " intro",
    "+Binary files a and b differ when this line says so",
  ].join("\n");
  const diff = parseUnifiedDiff(text, "notes.md");
  expect(diff.isBinary).toBe(false);
  expect(diff.hunks[0]?.lines).toHaveLength(2);
  const binary = ["diff --git a/logo.png b/logo.png", "Binary files a/logo.png and b/logo.png differ"].join("\n");
  expect(parseUnifiedDiff(binary, "logo.png").isBinary).toBe(true);
});

test("a Windows file's line ends are no extra lines in a diff, a file or a blame", () => {
  const diff = parseUnifiedDiff("--- a/x.bat\r\n+++ b/x.bat\r\n@@ -1 +1 @@\r\n-echo a\r\n+echo b\r\n", "x.bat");
  expect(diff.hunks[0]?.lines.map(line => line.content)).toEqual(["echo a", "echo b"]);
  expect(textToFileContent("x.bat", "one\r\ntwo\r\n").lines).toEqual(["one", "two"]);
  expect(parseBlameOutput(`${hash("a")} 1 1 1\r\nauthor A\r\n\tone\r\n`)[0]?.content).toBe("one");
});

test("a staged line is matched to HEAD's line through the diff: shifted by the hunks before it, none when added", () => {
  const diff = parseUnifiedDiff(
    ["--- a/f", "+++ b/f", "@@ -2,2 +2,3 @@", " b", "+new", " c", "@@ -10 +11,0 @@", "-gone"].join("\n"),
    "f",
  );
  expect(oldLineOf(diff, 1)).toBe(1);
  expect(oldLineOf(diff, 2)).toBe(2);
  expect(oldLineOf(diff, 3)).toBeUndefined();
  expect(oldLineOf(diff, 4)).toBe(3);
  expect(oldLineOf(diff, 8)).toBe(7);
  expect(oldLineOf(diff, 12)).toBe(12);
});

test("Git's messages are read in English and the user's character set is kept", () => {
  const env = gitEnvironment({ LANG: "de_DE.UTF-8", LC_ALL: "de_DE.UTF-8", LANGUAGE: "de", HOME: "/home/a" });
  expect(env).toEqual({
    LANG: "de_DE.UTF-8",
    LC_CTYPE: "de_DE.UTF-8",
    LC_MESSAGES: "C",
    HOME: "/home/a",
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
  });
});

test("a file with a merge conflict shows its conflict against HEAD, not 'No changes', and its whole file opens", async () => {
  const { root, git } = await repo();
  try {
    await writeFile(join(root, "a.txt"), "1\n2\n3\n");
    await git("add", ".");
    await git(...ME, "commit", "-q", "-m", "base");
    await git("checkout", "-q", "-b", "side");
    await writeFile(join(root, "a.txt"), "1\nside\n3\n");
    await git(...ME, "commit", "-q", "-am", "side");
    await git("checkout", "-q", "main");
    await writeFile(join(root, "a.txt"), "1\nmain\n3\n");
    await git(...ME, "commit", "-q", "-am", "main");
    await runGit(root, [...ME, "merge", "side"]);
    for (const source of ["unstaged", "staged"] as const) {
      const diff = await getFileDiff(root, "", "a.txt", source);
      const added = diff.hunks.flatMap(hunk => hunk.lines).filter(line => line.type === "add");
      expect(added.map(line => line.content)).toContain("side");
      // The whole file (v) is the one the diff shows: the working tree's, with its conflict markers.
      const file = await getFileContent(root, "", "a.txt", source);
      expect(file.lines).toContain("side");
      expect(file.lines).toContain("main");
    }
  } finally {
    await removeFolder(root);
  }
});

test("a diff is read as a plain patch when the user's Git hands diffs to an external tool or always colours them", async () => {
  const { root, git } = await repo();
  try {
    const tool = join(root, "..", `fake-difftool-${Date.now()}.sh`);
    await writeFile(tool, "#!/bin/sh\necho 'external tool output'\n");
    await chmod(tool, 0o755);
    await writeFile(join(root, "a.txt"), "one\n");
    await git("add", ".");
    await git(...ME, "commit", "-q", "-m", "base");
    await git("config", "diff.external", tool);
    await git("config", "color.ui", "always");
    await writeFile(join(root, "a.txt"), "two\n");
    const diff = await getFileDiff(root, "", "a.txt", "unstaged");
    expect(diff.hunks[0]?.lines.map(line => `${line.type} ${line.content}`)).toEqual(["delete one", "add two"]);
    await removeFolder(tool);
  } finally {
    await removeFolder(root);
  }
});

test("a blank unchanged line keeps its line number when the user's Git leaves out its space (diff.suppressBlankEmpty)", async () => {
  const { root, git } = await repo();
  try {
    await writeFile(join(root, "a.txt"), "one\n\nthree\n");
    await git("add", ".");
    await git(...ME, "commit", "-q", "-m", "base");
    await writeFile(join(root, "a.txt"), "one\n\nnew\nthree\n");
    await git("add", ".");
    await git(...ME, "commit", "-q", "-m", "adds a line");
    await git("config", "diff.suppressBlankEmpty", "true");
    const added = (diff: Awaited<ReturnType<typeof getFileDiff>>) =>
      diff.hunks[0]?.lines.find(line => line.type === "add")?.newLineNo;
    expect(added(await getFileDiff(root, await git("rev-parse", "HEAD"), "a.txt", "commit"))).toBe(3);
    await writeFile(join(root, "a.txt"), "one\n\nnew\nnewer\nthree\n");
    expect(added(await getFileDiff(root, "", "a.txt", "unstaged"))).toBe(4);
  } finally {
    await removeFolder(root);
  }
});

test("with the user's diff.context=0 the whole file keeps every line around a deletion, and staged blame its old line", async () => {
  const { root, git } = await repo();
  try {
    await writeFile(join(root, "a.txt"), "one\ntwo\nthree\nfour\n");
    await git("add", ".");
    await git(...ME, "commit", "-q", "-m", "base");
    await git("config", "diff.context", "0");
    await writeFile(join(root, "a.txt"), "one\nthree\nfour\n");
    const unstaged = await getFileDiff(root, "", "a.txt", "unstaged");
    const file = await getFileContent(root, "", "a.txt", "unstaged");
    const rows = buildFileDisplayLines(file, unstaged).filter(row => row.kind !== "spacer");
    expect(rows.map(row => `${row.kind} ${row.content}`)).toEqual([
      "context one",
      "delete two",
      "context three",
      "context four",
    ]);
    await writeFile(join(root, "a.txt"), "one\nnew\ntwo\nthree\nfour\n");
    await git("add", ".");
    // HEAD's line 3 ("three") is the staged file's line 4.
    expect(oldLineOf(await getFileDiff(root, "", "a.txt", "staged"), 4)).toBe(3);
  } finally {
    await removeFolder(root);
  }
});

test("blame of a working-tree change is the file on disk: a new line is not credited to an old commit", async () => {
  const { root, git } = await repo();
  try {
    await writeFile(join(root, "a.txt"), "one\nthree\n");
    await git("add", ".");
    await git(...ME, "commit", "-q", "-m", "base");
    await writeFile(join(root, "a.txt"), "one\ntwo\nthree\n");
    const blame = await getFileBlame(root, "", "a.txt", "unstaged");
    expect(blame.map(line => `${line.lineNo} ${/^0+$/.test(line.commitHash) ? "uncommitted" : line.author}`)).toEqual([
      "1 Alice",
      "2 uncommitted",
      "3 Alice",
    ]);
  } finally {
    await removeFolder(root);
  }
});

test("a German Git still gives ahead counts and a deleted file's last content", async () => {
  const { root, git } = await repo();
  const saved = { LANG: process.env.LANG, LC_ALL: process.env.LC_ALL };
  try {
    await writeFile(join(root, "a.txt"), "kept\n");
    await git("add", ".");
    await git(...ME, "commit", "-q", "-m", "base");
    await git("branch", "upstream");
    await git(...ME, "commit", "-q", "--allow-empty", "-m", "ahead");
    await git("branch", "--set-upstream-to=upstream");
    await git("rm", "-q", "a.txt");
    await git(...ME, "commit", "-q", "-m", "delete");
    const deleted = await git("rev-parse", "HEAD");
    // Where the machine has German messages (this one does, CI may not), Git answers in German without the fix.
    process.env.LANG = "de_DE.UTF-8";
    process.env.LC_ALL = "de_DE.UTF-8";
    const main = (await getBranches(root)).find(branch => branch.name === "main");
    expect(main?.ahead).toBe(2);
    expect((await getFileContent(root, deleted, "a.txt", "commit")).lines).toEqual(["kept"]);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await removeFolder(root);
  }
});

// Windows makes a symbolic link only with a privilege the runners may not have.
test.skipIf(process.platform === "win32")(
  "an untracked or changed symbolic link shows where it points, as Git stores it, not the file it points to",
  async () => {
    const { root, git } = await repo();
    try {
      await writeFile(join(root, "target.txt"), "the target's own text\n");
      await symlink("target.txt", join(root, "link"));
      const untracked = await getFileDiff(root, "", "link", "untracked");
      expect(untracked.hunks.flatMap(hunk => hunk.lines).map(line => line.content)).toEqual(["target.txt"]);
      expect((await getFileContent(root, "", "link", "untracked")).lines).toEqual(["target.txt"]);
      // Committed, then pointed elsewhere: the file view shows the new place too.
      await git("add", ".");
      await git(...ME, "commit", "-q", "-m", "link");
      await rm(join(root, "link"));
      await symlink("other.txt", join(root, "link"));
      expect((await getFileContent(root, "", "link", "unstaged")).lines).toEqual(["other.txt"]);
    } finally {
      await removeFolder(root);
    }
  },
);

test("an empty untracked file has no hunk, as Git shows an empty new file: 'No changes', not an empty hunk", async () => {
  const { root } = await repo();
  try {
    await writeFile(join(root, "empty.txt"), "");
    expect((await getFileDiff(root, "", "empty.txt", "untracked")).hunks).toEqual([]);
  } finally {
    await removeFolder(root);
  }
});
