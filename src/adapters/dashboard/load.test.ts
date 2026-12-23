import { afterEach, expect, test } from "bun:test";
import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BranchWalk, MainBranch } from "../../core/dashboard/load";
import type { GitPort } from "../../core/git/port";
import { githubProvider } from "../../core/github/definition";
import { jenkinsProvider } from "../../core/jenkins/definition";
import { openShiftProvider } from "../../core/openshift/definition";
import { createProviderSet, providerEntry } from "../../core/provider-set";
import { RECENT_APPS } from "../../core/recent";
import { snykProvider } from "../../core/snyk/definition";
import { sonarProvider } from "../../core/sonar/definition";
import { SONAR_CACHE_VERSION } from "../../core/sonar/merge";
import type { SonarAnalysis } from "../../core/sonar/types";
import { removeFolder } from "../../testing/remove-folder";
import { closeProviderCaches } from "../cache/sha-sqlite-cache";
import { githubAdapters } from "../github/adapters";
import { GitHubCache } from "../github/cache";
import { jenkinsAdapters } from "../jenkins/adapters";
import { openShiftAdapters } from "../openshift/adapters";
import { snykAdapters } from "../snyk/adapters";
import { SnykCache } from "../snyk/cache";
import { sonarAdapters } from "../sonar/adapters";
import { SonarCache } from "../sonar/cache";
import { cachedDashboardGit, loadAppEvents, loadCommitInfo } from "./load";

/** The providers with their adapters on this cache folder: the Dashboard reads their stored events. */
const providersAt = (cacheRoot: string) =>
  createProviderSet([
    providerEntry(githubProvider, githubAdapters(cacheRoot)),
    providerEntry(jenkinsProvider, jenkinsAdapters(cacheRoot)),
    providerEntry(openShiftProvider, openShiftAdapters(cacheRoot)),
    providerEntry(snykProvider, snykAdapters(cacheRoot)),
  ]);

/** Tests that make a repository run many Git processes, which start slowly on Windows (seconds on its ARM64 runner). */
const GIT_TIMEOUT = 30_000;

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots) closeProviderCaches(join(root, "cache"));
  await Promise.all(roots.splice(0).map(root => removeFolder(root)));
});

async function git(cwd: string, ...args: string[]): Promise<string> {
  const child = Bun.spawn(["git", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Dev",
      GIT_AUTHOR_EMAIL: "dev@example.invalid",
      GIT_COMMITTER_NAME: "Dev",
      GIT_COMMITTER_EMAIL: "dev@example.invalid",
    },
  });
  const [stdout, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code !== 0) throw new Error(`git ${args.join(" ")} failed`);
  return stdout.trim();
}

async function commit(repo: string, message: string, iso: string): Promise<string> {
  await writeFile(join(repo, `${message.length}-${Date.parse(iso)}.txt`), message);
  await git(repo, "add", "-A");
  const child = Bun.spawn(["git", "commit", "-q", "-m", message], {
    cwd: repo,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Dev",
      GIT_AUTHOR_EMAIL: "dev@example.invalid",
      GIT_COMMITTER_NAME: "Dev",
      GIT_COMMITTER_EMAIL: "dev@example.invalid",
      GIT_AUTHOR_DATE: iso,
      GIT_COMMITTER_DATE: iso,
    },
  });
  if ((await child.exited) !== 0) throw new Error("commit failed");
  return git(repo, "rev-parse", "HEAD");
}

test(
  "an app's events: its main branch's commits since the window starts, and what its provider caches hold",
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "codepulse-dashboard-")));
    roots.push(root);
    const repo = join(root, "shop");
    await Bun.spawn(["git", "init", "-q", "-b", "main", repo]).exited;
    await commit(repo, "old work", "2026-02-01T10:00:00Z");
    const recent = await commit(repo, "feat(api): health", "2026-03-02T09:20:00Z");
    const cacheRoot = join(root, "cache");
    await new GitHubCache({ root: cacheRoot }).write(repo, {
      sha: recent,
      runs: [
        {
          id: 7,
          name: "CI",
          status: "completed",
          conclusion: "failure",
          headSha: recent,
          event: "push",
          runNumber: 812,
          updatedAt: "2026-03-02T10:52:00Z",
        },
      ],
    });
    await new SnykCache({ root: cacheRoot }).write(repo, {
      sha: recent,
      scannedAt: "2026-03-02T10:30:00Z",
      includesDev: true,
      dependencyProjects: [],
      counts: { critical: 0, high: 0, medium: 0, low: 0 },
      findings: [],
    });

    const events = await loadAppEvents(repo, { since: Date.parse("2026-03-01T00:00:00Z") }, providersAt(cacheRoot));
    expect(events.map(event => [event.source, event.text]).sort()).toEqual([
      ["git", "feat(api): health"],
      ["github-actions", "CI #812 failed"],
      ["snyk", "scan · 0 vulnerabilities · 0 critical · 0 high · 0 medium · 0 low"],
    ]);
    // Older than the window: left out.
    expect(await loadAppEvents(repo, { since: Date.parse("2026-03-03T00:00:00Z") }, providersAt(cacheRoot))).toEqual(
      [],
    );
  },
  GIT_TIMEOUT,
);

test("a folder that is not a repository has no events instead of failing the dashboard", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "codepulse-dashboard-")));
  roots.push(root);
  expect(await loadAppEvents(join(root, "missing"), { since: 0 }, providersAt(join(root, "cache")))).toEqual([]);
});

test(
  "a commit's author, date and message for the side panel; a commit the repository lacks has none",
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "codepulse-dashboard-")));
    roots.push(root);
    const repo = join(root, "shop");
    await Bun.spawn(["git", "init", "-q", "-b", "main", repo]).exited;
    const sha = await commit(repo, "feat(api): health", "2026-03-02T09:20:00Z");
    expect(await loadCommitInfo(repo, sha)).toEqual({
      author: "Dev",
      email: "dev@example.invalid",
      date: "2026-03-02T09:20:00Z",
      subject: "feat(api): health",
      body: "",
    });
    expect(await loadCommitInfo(repo, "0".repeat(40))).toBeNull();
    expect(await loadCommitInfo(repo, "--help")).toBeNull();
  },
  GIT_TIMEOUT,
);

test(
  "each event names its branch: GitHub's own, else the remote branch that holds its commit, else a local one",
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "codepulse-dashboard-")));
    roots.push(root);
    const origin = join(root, "origin.git");
    const seed = join(root, "seed");
    const repo = join(root, "shop");
    await git(root, "init", "-q", "--bare", "-b", "main", origin);
    await git(root, "init", "-q", "-b", "main", seed);
    const base = await commit(seed, "feat(api): health", "2026-03-02T09:00:00Z");
    await git(seed, "remote", "add", "origin", origin);
    await git(seed, "push", "-q", "origin", "main");
    // A branch at main's tip: the commit is still main's.
    await git(seed, "push", "-q", "origin", "main:hotfix");
    // Git flow: develop is merged into main, then moves on. Its commit is reachable from main only through the merge.
    await git(seed, "checkout", "-q", "-b", "develop");
    const developed = await commit(seed, "feat(cart): totals", "2026-03-02T09:10:00Z");
    await git(seed, "checkout", "-q", "main");
    await git(seed, "merge", "-q", "--no-ff", "-m", "Merge develop", "develop");
    await git(seed, "checkout", "-q", "develop");
    await commit(seed, "feat(cart): rounding", "2026-03-02T09:20:00Z");
    await git(seed, "push", "-q", "origin", "main", "develop");
    await git(seed, "checkout", "-q", "-b", "feature/login");
    const feature = await commit(seed, "feat(login): form", "2026-03-02T09:30:00Z");
    await git(seed, "push", "-q", "origin", "feature/login");
    await git(root, "clone", "-q", origin, repo);
    await git(repo, "checkout", "-q", "-b", "wip");
    const local = await commit(repo, "wip: not pushed", "2026-03-02T09:40:00Z");

    const cacheRoot = join(root, "cache");
    const run = (id: number, sha: string, headBranch?: string) => ({
      id,
      name: "CI",
      status: "completed",
      conclusion: "success",
      headSha: sha,
      event: "push",
      runNumber: id,
      updatedAt: "2026-03-02T10:00:00Z",
      ...(headBranch ? { headBranch } : {}),
    });
    await new GitHubCache({ root: cacheRoot }).write(repo, { sha: feature, runs: [run(1, feature)] });
    await new GitHubCache({ root: cacheRoot }).write(repo, { sha: base, runs: [run(2, base, "release/1.x")] });
    const scan = (sha: string) => ({
      sha,
      scannedAt: "2026-03-02T10:30:00Z",
      includesDev: true as const,
      dependencyProjects: [],
      counts: { critical: 0, high: 0, medium: 0, low: 0 },
      findings: [],
    });
    await new SnykCache({ root: cacheRoot }).write(repo, scan(local));
    await new SnykCache({ root: cacheRoot }).write(repo, scan(base));
    await new SnykCache({ root: cacheRoot }).write(repo, scan(developed));
    await new SnykCache({ root: cacheRoot }).write(repo, scan("0".repeat(40)));

    const events = await loadAppEvents(repo, { since: Date.parse("2026-03-01T00:00:00Z") }, providersAt(cacheRoot));
    const branchOf = (source: string, sha: string) =>
      events.find(event => event.source === source && event.sha === sha)?.branch;
    expect(branchOf("git", base)).toBe("main");
    expect(branchOf("github-actions", feature)).toBe("feature/login");
    // GitHub knows which branch it ran for.
    expect(branchOf("github-actions", base)).toBe("release/1.x");
    expect(branchOf("snyk", local)).toBe("wip");
    // On the main branch's own line, every event of that commit says main, like its commit row.
    expect(branchOf("snyk", base)).toBe("main");
    // Made on develop and merged into main: develop's, not main's.
    expect(branchOf("snyk", developed)).toBe("develop");
    expect(branchOf("snyk", "0".repeat(40))).toBeUndefined();
  },
  GIT_TIMEOUT,
);

test("with the app's settings, a provider's stored events leave out what it no longer follows: a Sonar project forgotten, another server", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "codepulse-dashboard-")));
  roots.push(root);
  const repo = join(root, "repo");
  await Bun.write(join(repo, ".keep"), "");
  await git(repo, "init", "-q");
  const cacheRoot = join(root, "cache");
  const analysis = (key: string, project: string, server: string): SonarAnalysis => ({
    key,
    project,
    projectName: project,
    branch: "main",
    sonarBranch: "main",
    sha: "a".repeat(40),
    date: new Date().toISOString(),
    gate: "passed",
    conditions: [],
    measures: { ratings: {}, coverage: null, duplication: null, issues: {} },
    url: `${server}/dashboard?id=${encodeURIComponent(project)}`,
  });
  await new SonarCache({ root: cacheRoot }).write(repo, {
    version: SONAR_CACHE_VERSION,
    sha: "a".repeat(40),
    analyses: [
      analysis("kept", "shop:web", "https://sonar.example.com"),
      analysis("forgotten", "shop:old", "https://sonar.example.com"),
      analysis("legacy", "shop:web", "https://sonar.example.com/legacy"),
    ],
  });
  const providers = createProviderSet([providerEntry(sonarProvider, sonarAdapters(cacheRoot))]);
  const options = { since: Date.now() - 86_400_000 };
  const settings = (sonar: unknown) => ({
    load: () => ({ config: { providers: sonar === undefined ? {} : { sonar } }, warnings: [] }),
  });
  const entries = async (port?: ReturnType<typeof settings>) =>
    (await loadAppEvents(repo, options, providers, undefined, port as never))
      .filter(event => event.source === "sonar")
      .map(event => event.entry)
      .sort();
  expect(await entries(settings({ url: "https://sonar.example.com", projects: [{ key: "shop:web" }] }))).toEqual([
    "kept",
  ]);
  // Known settings without a Sonar section: it follows nothing.
  expect(await entries(settings(undefined))).toEqual([]);
  // A caller without settings: what the cache holds.
  expect(await entries()).toEqual(["forgotten", "kept", "legacy"]);
});

/** A Git port whose Dashboard reads count their calls and answer what each test sets, under a fingerprint it sets. */
function countingGit() {
  const calls = { mainBranch: 0, walk: 0, resolve: 0, commits: 0 };
  const now = {
    fingerprint: "one",
    mainBranch: { ref: "origin/main", name: "main" } as MainBranch,
    walk: {
      firstParent: new Map(),
      tips: [{ sha: "a".repeat(40), name: "main", refname: "refs/heads/main" }],
    } as BranchWalk | null,
    sha: "a".repeat(40),
  };
  const git = {
    repoFingerprint: async () => now.fingerprint,
    getMainBranch: async () => {
      calls.mainBranch++;
      return now.mainBranch;
    },
    getMainBranchCommits: async () => {
      calls.commits++;
      return [];
    },
    getBranchWalk: async () => {
      calls.walk++;
      return now.walk;
    },
    resolveCommit: async () => {
      calls.resolve++;
      return now.sha;
    },
  } as unknown as GitPort;
  return { git, calls, now };
}

test("the Dashboard's Git reads are kept while the repository's fingerprint stays, and read again once it changes", async () => {
  const { git, calls, now } = countingGit();
  for (let i = 0; i < 2; i++) {
    const read = await cachedDashboardGit("/repo", git);
    expect(await read.getMainBranch("/repo")).toEqual({ ref: "origin/main", name: "main" });
    await read.getBranchWalk("/repo");
    await read.resolveCommit("/repo", "v1");
    await read.getMainBranchCommits("/repo", now.mainBranch, i);
  }
  // The commits since the window's start are read each time: the start moves with the clock.
  expect(calls).toEqual({ mainBranch: 1, walk: 1, resolve: 1, commits: 2 });
  now.fingerprint = "two";
  const read = await cachedDashboardGit("/repo", git);
  await read.getMainBranch("/repo");
  await read.getBranchWalk("/repo");
  expect(calls).toMatchObject({ mainBranch: 2, walk: 2 });
});

test("a cancelled read, no walk and an unresolved ref are not kept: the next read asks Git again", async () => {
  const { git, calls, now } = countingGit();
  const cancelled = new AbortController();
  cancelled.abort();
  // Cancelled, Git answers as a repository without origin/HEAD: the checked-out branch.
  now.mainBranch = { ref: "HEAD", name: "feature" };
  now.walk = null;
  now.sha = "";
  let read = await cachedDashboardGit("/repo", git);
  await read.getMainBranch("/repo", cancelled.signal);
  await read.getBranchWalk("/repo");
  await read.resolveCommit("/repo", "v1");
  now.mainBranch = { ref: "origin/main", name: "main" };
  now.walk = { firstParent: new Map(), tips: [{ sha: "a".repeat(40), name: "main", refname: "refs/heads/main" }] };
  now.sha = "b".repeat(40);
  read = await cachedDashboardGit("/repo", git);
  expect(await read.getMainBranch("/repo")).toEqual({ ref: "origin/main", name: "main" });
  expect(await read.getBranchWalk("/repo")).toEqual(now.walk);
  expect(await read.resolveCommit("/repo", "v1")).toBe("b".repeat(40));
  expect(calls).toMatchObject({ mainBranch: 2, walk: 2, resolve: 2 });
});

test("a failed read is not kept either: the checked-out branch as main branch, a walk without branches", async () => {
  const { git, calls, now } = countingGit();
  // A time-out of `rev-parse origin/HEAD` answers as a repository without it, and of `for-each-ref` as one without
  // branches: not cancelled, so only their answer tells them.
  now.mainBranch = { ref: "HEAD", name: "feature" };
  now.walk = { firstParent: new Map(), tips: [] };
  let read = await cachedDashboardGit("/repo", git);
  await read.getMainBranch("/repo");
  await read.getBranchWalk("/repo");
  now.mainBranch = { ref: "origin/main", name: "main" };
  now.walk = { firstParent: new Map(), tips: [{ sha: "a".repeat(40), name: "main", refname: "refs/heads/main" }] };
  read = await cachedDashboardGit("/repo", git);
  expect(await read.getMainBranch("/repo")).toEqual({ ref: "origin/main", name: "main" });
  expect(await read.getBranchWalk("/repo")).toEqual(now.walk);
  expect(calls).toMatchObject({ mainBranch: 2, walk: 2 });
});

test("a repository without origin/HEAD keeps its checked-out branch as main branch, as Git said so", async () => {
  const { git, calls, now } = countingGit();
  now.mainBranch = { ref: "HEAD", name: "trunk", known: true };
  for (let i = 0; i < 2; i++) {
    const read = await cachedDashboardGit("/repo", git);
    expect(await read.getMainBranch("/repo")).toEqual(now.mainBranch);
  }
  expect(calls.mainBranch).toBe(1);
});

test(`only the last ${RECENT_APPS} apps keep their Git reads: an older one's walk goes, and is read again`, async () => {
  const { git, calls } = countingGit();
  const walk = async (app: string) => (await cachedDashboardGit(app, git)).getBranchWalk(app);
  for (let i = 0; i <= RECENT_APPS; i++) await walk(`/repo-${i}`);
  expect(calls.walk).toBe(RECENT_APPS + 1);
  // The newest is kept; the first, past the limit, is read again.
  await walk(`/repo-${RECENT_APPS}`);
  expect(calls.walk).toBe(RECENT_APPS + 1);
  await walk("/repo-0");
  expect(calls.walk).toBe(RECENT_APPS + 2);
});
