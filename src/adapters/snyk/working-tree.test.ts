import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UNCOMMITTED_HASH } from "../../core/git/types";
import { removeFolder } from "../../testing/remove-folder";
import { closeProviderCaches } from "../cache/sha-sqlite-cache";
import { getCachedSnykScan, runSnykCommand, type SnykCommandRunner, scanSnykWorkingTree } from "./scanner";
import { dependencyFingerprint, snapshotWorkingTree } from "./working-tree";

const folders: string[] = [];
afterEach(async () => {
  // Windows can't remove a folder holding an open file: the cache's database goes first.
  closeProviderCaches();
  for (const folder of folders.splice(0)) await removeFolder(folder);
});

function git(cwd: string, ...args: string[]): string {
  const result = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  return result.stdout.toString().trim();
}

async function repository(): Promise<string> {
  const repo = await mkdtemp(join(tmpdir(), "codepulse-working-tree-"));
  folders.push(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "user.name", "Test");
  await writeFile(join(repo, "package.json"), '{"dependencies":{"left-pad":"1.0.0"}}\n');
  await writeFile(join(repo, ".gitignore"), "build/\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "first");
  return repo;
}

test("the snapshot holds the files as they are now: changed, staged and new ones, not the ignored", async () => {
  const repo = await repository();
  await writeFile(join(repo, "package.json"), '{"dependencies":{"left-pad":"1.3.0"}}\n');
  await writeFile(join(repo, "staged.txt"), "staged\n");
  git(repo, "add", "staged.txt");
  await writeFile(join(repo, "new.txt"), "untracked\n");
  await Bun.write(join(repo, "build", "out.js"), "ignored\n");
  const head = git(repo, "rev-parse", "HEAD");

  const snapshot = await snapshotWorkingTree(repo);

  expect(snapshot.head).toBe(head);
  expect(git(repo, "rev-parse", `${snapshot.commit}^`)).toBe(head);
  expect(git(repo, "ls-tree", "-r", "--name-only", snapshot.commit).split("\n").sort()).toEqual([
    ".gitignore",
    "new.txt",
    "package.json",
    "staged.txt",
  ]);
  expect(git(repo, "show", `${snapshot.commit}:package.json`)).toContain('"1.3.0"');
});

test("taking it changes nothing of yours: the index, the branch, the stash, the files", async () => {
  const repo = await repository();
  await writeFile(join(repo, "package.json"), '{"dependencies":{"left-pad":"1.3.0"}}\n');
  await writeFile(join(repo, "new.txt"), "untracked\n");
  const before = {
    status: git(repo, "status", "--porcelain"),
    index: await readFile(join(repo, ".git", "index")),
    head: git(repo, "rev-parse", "HEAD"),
    branch: git(repo, "branch", "--show-current"),
    stash: git(repo, "stash", "list"),
    refs: git(repo, "for-each-ref"),
  };

  await snapshotWorkingTree(repo);

  expect(git(repo, "status", "--porcelain")).toBe(before.status);
  expect((await readFile(join(repo, ".git", "index"))).equals(before.index)).toBe(true);
  expect(git(repo, "rev-parse", "HEAD")).toBe(before.head);
  expect(git(repo, "branch", "--show-current")).toBe(before.branch);
  expect(git(repo, "stash", "list")).toBe(before.stash);
  // No branch, tag or other ref points at it: Git's garbage collection takes it when it is old.
  expect(git(repo, "for-each-ref")).toBe(before.refs);
});

test("without a user name or email set, the snapshot commit still gets made", async () => {
  const repo = await repository();
  git(repo, "config", "--unset", "user.email");
  git(repo, "config", "--unset", "user.name");
  await writeFile(join(repo, "new.txt"), "untracked\n");
  // An empty global config, on every OS (Windows has no /dev/null): no identity anywhere.
  const empty = join(repo, ".git", "empty-config");
  await writeFile(empty, "");
  const env = { ...process.env, GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: "1" };
  const snapshot = await snapshotWorkingTree(repo, undefined, env);
  expect(git(repo, "cat-file", "-t", snapshot.commit)).toBe("commit");
});

test("a working tree scan sees the files as they are now, is the uncommitted node's, and leaves no cache or worktree", async () => {
  const repo = await repository();
  const cacheRoot = await mkdtemp(join(tmpdir(), "codepulse-working-tree-cache-"));
  folders.push(cacheRoot);
  await writeFile(join(repo, "marker.txt"), "not committed yet\n");
  const before = git(repo, "status", "--porcelain");
  const seen: string[] = [];
  const runCommand: SnykCommandRunner = async (command, options) => {
    if (command[0] === "snyk") {
      seen.push(await readFile(join(options.cwd, "marker.txt"), "utf8"));
      if (command.includes("--print-graph")) return { stdout: "", exitCode: 0 };
      return { stdout: JSON.stringify({ packageManager: "npm", vulnerabilities: [] }), exitCode: 0 };
    }
    const child = Bun.spawnSync(command, { cwd: options.cwd, env: options.env, stdout: "pipe", stderr: "pipe" });
    return { stdout: child.stdout.toString(), stderr: child.stderr.toString(), exitCode: child.exitCode };
  };

  const result = await scanSnykWorkingTree({ repoPath: repo }, { runCommand, cacheRoot });

  expect(result.sha).toBe(UNCOMMITTED_HASH);
  // Git on Windows may check it out with CRLF (core.autocrlf): the content is what counts.
  expect(seen[0]?.replace(/\r\n/g, "\n")).toBe("not committed yet\n");
  expect(await getCachedSnykScan(repo, git(repo, "rev-parse", "HEAD"), { cacheRoot })).toBeNull();
  expect(await getCachedSnykScan(repo, UNCOMMITTED_HASH, { cacheRoot })).toBeNull();
  expect(git(repo, "worktree", "list", "--porcelain").match(/^worktree /gm)).toHaveLength(1);
  expect(git(repo, "status", "--porcelain")).toBe(before);
});

test("the dependency fingerprint follows their contents: a version change with the same line counts, a new manifest, HEAD", async () => {
  const repo = await repository();
  const print = () => dependencyFingerprint(repo);
  const clean = await print();
  // Other files leave it as it is.
  await writeFile(join(repo, "notes.md"), "notes\n");
  await writeFile(join(repo, ".gitignore"), "build/\ndist/\n");
  expect(await print()).toBe(clean);
  // One version for another: the same +1 -1 each time, other contents.
  await writeFile(join(repo, "package.json"), '{"dependencies":{"left-pad":"1.3.0"}}\n');
  const first = await print();
  expect(first).not.toBe(clean);
  await writeFile(join(repo, "package.json"), '{"dependencies":{"left-pad":"1.2.0"}}\n');
  expect(await print()).not.toBe(first);
  // An untracked manifest's edits count too (its diff counts are always none).
  await Bun.write(join(repo, "api", "pom.xml"), "<project>1</project>\n");
  const untracked = await print();
  await Bun.write(join(repo, "api", "pom.xml"), "<project>2</project>\n");
  expect(await print()).not.toBe(untracked);
  // A version kept outside the manifest that uses it (Gradle's \$libVersion): its file counts too.
  await writeFile(join(repo, "gradle.properties"), "libVersion=2.0.0\n");
  const gradle = await print();
  await writeFile(join(repo, "gradle.properties"), "libVersion=3.0.0\n");
  expect(await print()).not.toBe(gradle);
  // Snyk's policy file: an ignore changes what the scan reports.
  await writeFile(join(repo, ".snyk"), "ignore: {}\n");
  const policy = await print();
  await writeFile(join(repo, ".snyk"), "ignore:\n  SNYK-JS-X: []\n");
  expect(await print()).not.toBe(policy);
  // Another HEAD: another base, so another scan.
  const before = await print();
  git(repo, "commit", "-q", "--allow-empty", "-m", "second");
  expect(await print()).not.toBe(before);
});

test("hundreds of changed manifests are fingerprinted in batches: no command line too long for Windows", async () => {
  const repo = await repository();
  for (let index = 0; index < 250; index++)
    await Bun.write(
      join(repo, "packages", `package-with-a-long-name-${index}`, "package.json"),
      `{"name":"p${index}"}\n`,
    );
  const print = await dependencyFingerprint(repo);
  expect(print.split("\n").filter(line => line.endsWith("deleted"))).toEqual([]);
  expect(print.split("\n")).toHaveLength(251);
});

test("Git runs without its optional index lock and never asks on the terminal: the fingerprint, the snapshot and a scan's", async () => {
  const repo = await repository();
  await writeFile(join(repo, "package.json"), '{"dependencies":{"left-pad":"1.3.0"}}\n');
  const envs: (Record<string, string | undefined> | undefined)[] = [];
  const run = async (command: string[], options: { cwd: string; env?: Record<string, string | undefined> }) => {
    envs.push(options.env);
    const child = Bun.spawnSync(command, { cwd: options.cwd, env: options.env, stdout: "pipe", stderr: "pipe" });
    return { stdout: child.stdout.toString(), stderr: child.stderr.toString(), exitCode: child.exitCode };
  };

  await dependencyFingerprint(repo, undefined, process.env, run);
  await snapshotWorkingTree(repo, undefined, process.env, run);

  expect(envs.length).toBeGreaterThan(4);
  for (const env of envs) expect(env).toMatchObject({ GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" });
  // The scanner's own Git commands: its runner hands Git the same environment.
  const printed = await runSnykCommand(
    ["git", "-c", "alias.vars=!echo $GIT_OPTIONAL_LOCKS,$GIT_TERMINAL_PROMPT", "vars"],
    { cwd: repo, env: { ...process.env, GIT_OPTIONAL_LOCKS: undefined, GIT_TERMINAL_PROMPT: undefined } },
  );
  expect(printed.stdout.trim()).toBe("0,0");
});
