/** Sonar's cache on SQLite: each analysis's issues kept apart from the analyses, and gone with their commit. */
import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SONAR_CACHE_VERSION } from "../../core/sonar/merge";
import type { SonarAnalysis, SonarIssues } from "../../core/sonar/types";
import { removeFolder } from "../../testing/remove-folder";
import { closeProviderCaches } from "../cache/sha-sqlite-cache";
import { SonarCache } from "./cache";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots) closeProviderCaches(join(root, "cache"));
  await Promise.all(roots.splice(0).map(root => removeFolder(root)));
});

const sha = (n: number) => String(n).repeat(40);
const analysis = (key: string, commit: string): SonarAnalysis => ({
  key,
  project: "shop:web",
  projectName: "shop",
  branch: "main",
  sonarBranch: "main",
  sha: commit,
  date: "2026-12-02T10:00:00+0000",
  gate: "passed",
  conditions: [],
  measures: { ratings: {}, coverage: null, duplication: null, issues: {} },
  url: "https://sonar.example.com/dashboard?id=shop%3Aweb",
});
const issues: SonarIssues = {
  issues: [
    {
      key: "i1",
      rule: "java:S1",
      message: "m",
      file: "src/A.java",
      line: 1,
      severity: "high",
      quality: "security",
      createdAt: "2026-12-01T10:00:00+0000",
      url: "https://sonar.example.com/project/issues?open=i1",
    },
  ],
  total: 3,
  counts: { low: 2 },
};

test("an entry kept by an older codepulse that is still whole (version 3, no build) is read, its issues with it", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "codepulse-sonar-cache-")));
  roots.push(root);
  const repo = join(root, "repo");
  await mkdir(repo);
  const cache = new SonarCache({ root: join(root, "cache"), maxEntries: 10 });
  await cache.write(repo, { version: 3, sha: sha(1), analyses: [analysis("an-1", sha(1))] });
  await cache.writeIssues(repo, sha(1), "an-1", issues);
  // Read as a fetch reads it: an entry it can't read would be deleted, its issues with it.
  expect((await cache.read(repo, sha(1)))?.analyses.map(held => held.key)).toEqual(["an-1"]);
  expect(await cache.readIssues(repo, sha(1), "an-1")).toEqual(issues);
  // Saved again in the current shape, with the build: the issues stay.
  await cache.mergeMany(
    repo,
    [{ sha: sha(1), incoming: [{ ...analysis("an-1", sha(1)), build: "1.4.2" }] }],
    (commit, _existing, incoming) => ({
      version: SONAR_CACHE_VERSION,
      sha: commit,
      analyses: incoming,
    }),
  );
  expect((await cache.read(repo, sha(1)))?.analyses[0]?.build).toBe("1.4.2");
  expect(await cache.readIssues(repo, sha(1), "an-1")).toEqual(issues);
});

test("an analysis's issues are kept apart: not in the commit's entry, kept when the entry changes, gone with it", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "codepulse-sonar-cache-")));
  roots.push(root);
  const repo = join(root, "repo");
  await mkdir(repo);
  // Room for one commit: another evicts it.
  const cache = new SonarCache({ root: join(root, "cache"), maxEntries: 1 });
  const entry = (commit: string, key: string) => ({
    version: SONAR_CACHE_VERSION,
    sha: commit,
    analyses: [analysis(key, commit)],
  });
  // Without its commit's entry, nothing is written, and the service is told so (it keeps them itself).
  expect(await cache.writeIssues(repo, sha(1), "an-1", issues)).toBe(false);
  expect(await cache.readIssues(repo, sha(1), "an-1")).toBeNull();
  await cache.write(repo, entry(sha(1), "an-1"));
  expect(await cache.writeIssues(repo, sha(1), "an-1", issues)).toBe(true);
  expect(await cache.readIssues(repo, sha(1), "an-1")).toEqual(issues);
  expect(JSON.stringify(await cache.peekAll(repo))).not.toContain("java:S1");
  // The entry merged with a new analysis: the issues stay.
  await cache.mergeMany(
    repo,
    [{ sha: sha(1), incoming: [analysis("an-2", sha(1))] }],
    (commit, existing, incoming) => ({
      version: SONAR_CACHE_VERSION,
      sha: commit,
      analyses: [...(existing?.analyses ?? []), ...incoming],
    }),
  );
  expect(await cache.readIssues(repo, sha(1), "an-1")).toEqual(issues);
  // Another commit evicts it: its issues go with it.
  await cache.write(repo, entry(sha(2), "an-3"));
  expect(await cache.readIssues(repo, sha(1), "an-1")).toBeNull();
});
