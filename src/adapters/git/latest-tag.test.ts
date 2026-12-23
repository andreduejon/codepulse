import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeFolder } from "../../testing/remove-folder";
import { getLatestTag } from "./repo";

let repo = "";
/** Each Git process a minute after the last: a tag's date is what orders them. */
let minute = 0;

async function git(...args: string[]): Promise<string> {
  const date = new Date(Date.UTC(2026, 0, 1, 0, minute++)).toISOString();
  const child = Bun.spawn(["git", "-c", "user.name=Dev", "-c", "user.email=dev@example.invalid", ...args], {
    cwd: repo,
    env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
  return stdout.trim();
}

const commit = async (message: string) => {
  await git("commit", "-q", "--allow-empty", "-m", message);
  return git("rev-parse", "HEAD");
};

const shas: Record<"first" | "second" | "tip" | "side" | "untagged", string> = {
  first: "",
  second: "",
  tip: "",
  side: "",
  untagged: "",
};

beforeAll(async () => {
  repo = await realpath(await mkdtemp(join(tmpdir(), "codepulse-latest-tag-")));
  await git("init", "-q", "-b", "main");
  shas.untagged = await commit("before any tag");
  shas.first = await commit("first release");
  await git("tag", "v1.9.0");
  shas.second = await commit("second release");
  await git("tag", "-a", "v1.10.0", "-m", "Release v1.10.0");
  await git("checkout", "-q", "-b", "side", shas.first);
  shas.side = await commit("a hotfix");
  await git("tag", "-a", "v1.9.1", "-m", "Release v1.9.1");
  await git("checkout", "-q", "main");
  shas.tip = await commit("work since");
}, 30_000);

afterAll(() => removeFolder(repo));

test("the newest tag on a commit's history, annotated or not, at the commit it is on", async () => {
  expect(await getLatestTag(repo, shas.tip)).toEqual({ name: "v1.10.0", sha: shas.second });
  expect(await getLatestTag(repo, shas.second)).toEqual({ name: "v1.10.0", sha: shas.second });
  expect(await getLatestTag(repo, shas.first)).toEqual({ name: "v1.9.0", sha: shas.first });
}, 30_000);

test("a tag on another branch doesn't count until it is merged, then the newest by date does", async () => {
  expect(await getLatestTag(repo, shas.side)).toEqual({ name: "v1.9.1", sha: shas.side });
  await git("merge", "-q", "--no-ff", "-m", "merge the hotfix", "side");
  expect(await getLatestTag(repo, await git("rev-parse", "HEAD"))).toEqual({ name: "v1.9.1", sha: shas.side });
}, 30_000);

test("two tags of one date: the higher version, counted as numbers", async () => {
  await git("checkout", "-q", "-b", "same-date", shas.untagged);
  const sha = await commit("released twice");
  await git("tag", "v2.9.0");
  await git("tag", "v2.10.0");
  expect(await getLatestTag(repo, sha)).toEqual({ name: "v2.10.0", sha });
}, 30_000);

test("null without a tag, and it throws for a commit that isn't there", async () => {
  expect(await getLatestTag(repo, shas.untagged)).toBeNull();
  await expect(getLatestTag(repo, "f".repeat(40))).rejects.toThrow(/^option .* must point to a commit$/);
}, 30_000);
