/** The Dashboard's reading without Git or caches: the branch walk and the events come from fakes. */
import { expect, test } from "bun:test";
import { githubEvents } from "../github/events";
import type { GitHubCacheEntry } from "../github/merge";
import { type DashboardEvent, eventsInWindow, markFixed } from "./events";
import {
  branchDepths,
  branchOwners,
  type DashboardGit,
  type DashboardSources,
  isCommitHash,
  readAppEvents,
} from "./load";

// main: m3 → m2 → m1; develop branched at m1: d2 → d1 → m1, merged into main at m3 (m3's second parent is d2).
const walk = {
  firstParent: new Map<string, string | undefined>([
    ["m3", "m2"],
    ["m2", "m1"],
    ["m1", undefined],
    ["d2", "d1"],
    ["d1", "m1"],
  ]),
  tips: [
    { sha: "m3", name: "main", refname: "refs/remotes/origin/main" },
    { sha: "d2", name: "develop", refname: "refs/remotes/origin/develop" },
  ],
};

test("main owns its own line; a commit merged into it from develop stays develop's", () => {
  const owners = branchOwners(new Set(["m2", "d1", "x"]), walk, { name: "main", tip: "m3" });
  expect(owners).toEqual(
    new Map([
      ["m2", { name: "main", depth: 1 }],
      ["d1", { name: "develop", depth: 1 }],
    ]),
  );
});

test("a run's depth on its branch: as far behind its tip as the branch's whole line says, the main branch's from its tip", () => {
  // The whole line per branch, as the depths were read before: what the walk only as far as needed must answer.
  const tipOf = new Map(walk.tips.map(tip => [tip.name, tip.sha] as const));
  tipOf.set("main", "m2");
  const lineDepth = (branch: string, sha: string) => {
    const line: string[] = [];
    for (let at = tipOf.get(branch); at && walk.firstParent.has(at); at = walk.firstParent.get(at)) line.push(at);
    return line.includes(sha) ? line.indexOf(sha) : undefined;
  };
  const asked = [
    { branch: "main", sha: "m1" },
    { branch: "main", sha: "m3" }, // past the main branch's tip: not on its line
    { branch: "develop", sha: "d2" },
    { branch: "develop", sha: "m1" },
    { branch: "develop", sha: "m1" }, // asked twice
    { branch: "develop", sha: "x" }, // in no branch's history
    { branch: "gone", sha: "d1" }, // no such branch
  ];
  const depthOn = branchDepths(walk, { name: "main", tip: "m2" }, asked);
  expect(asked.map(({ branch, sha }) => depthOn(branch, sha))).toEqual(
    asked.map(({ branch, sha }) => lineDepth(branch, sha)),
  );
  expect(asked.map(({ branch, sha }) => depthOn(branch, sha))).toEqual([1, undefined, 0, 2, 2, undefined, undefined]);
});

test("an app's events: main's commits with its name, and a run's commit named by the branch walk", async () => {
  const git: DashboardGit = {
    getMainBranch: async () => ({ ref: "origin/main", name: "main" }),
    getMainBranchCommits: async () => [{ hash: "m3", time: 2_000, subject: "Merge develop" }],
    getBranchWalk: async () => walk,
    resolveCommit: async () => "",
  };
  const run = {
    sha: "d1",
    runs: [
      {
        id: 1,
        name: "CI",
        status: "completed",
        conclusion: "failure",
        headSha: "d1",
        startedAt: "1970-01-01T00:00:01Z",
        updatedAt: "1970-01-01T00:00:03Z",
        runNumber: 1,
        url: "",
      },
    ],
  } as unknown as GitHubCacheEntry;
  const sources: DashboardSources = [async app => githubEvents(app, [run])];
  const events = await readAppEvents("/repo", { since: 0 }, { git, sources });
  expect(events.map(event => [event.source, event.sha, event.branch])).toEqual([
    ["git", "m3", "main"],
    ["github-actions", "d1", "develop"],
  ]);
});

test("a run on its own branch gets its commit's place there: an older commit's pass, ending later, fixes nothing", async () => {
  const git: DashboardGit = {
    getMainBranch: async () => ({ ref: "origin/main", name: "main" }),
    getMainBranchCommits: async () => [],
    getBranchWalk: async () => walk,
    resolveCommit: async () => "",
  };
  const ci = (id: number, sha: string, conclusion: string, updatedAt: string) => ({
    id,
    name: "CI",
    workflowId: 7,
    status: "completed",
    conclusion,
    headSha: sha,
    headBranch: "main",
    startedAt: "1970-01-01T00:00:01Z",
    updatedAt,
    runNumber: id,
    url: "",
  });
  // m3 (the tip) failed at 10 s; m1, two commits behind, passed later (a slow run, or run again).
  const entries = [
    { sha: "m3", runs: [ci(25, "m3", "failure", "1970-01-01T00:00:10Z")] },
    { sha: "m1", runs: [ci(24, "m1", "success", "1970-01-01T00:00:20Z")] },
  ] as unknown as GitHubCacheEntry[];
  const events = await readAppEvents(
    "/repo",
    { since: 0 },
    { git, sources: [async app => githubEvents(app, entries)] },
  );
  expect(events.map(event => [event.sha, event.depth])).toEqual([
    ["m3", 0],
    ["m1", 2],
  ]);
  expect(markFixed(events, 30_000).map(event => event.fixedBy)).toEqual([undefined, undefined]);
});

test("a scan older than the window stays while it is stale and on a branch's tip, named by that branch", async () => {
  const git: DashboardGit = {
    getMainBranch: async () => ({ ref: "origin/main", name: "main" }),
    getMainBranchCommits: async () => [],
    getBranchWalk: async () => walk,
    resolveCommit: async () => "",
  };
  const scan = (sha: string, time: number, staleAt?: number): DashboardEvent => ({
    id: `snyk:${sha}`,
    app: "/repo",
    source: "snyk",
    time,
    status: "pass",
    text: "scan · 0 vulnerabilities",
    sha,
    ...(staleAt === undefined ? {} : { staleAt }),
  });
  const sources: DashboardSources = [
    async () => [
      scan("m3", 100, 500), // main's tip, stale at 1 000
      scan("d2", 100, 5_000), // develop's tip, not stale yet
      scan("m2", 100, 500), // stale, but no tip
      scan("d1", 100), // no staleAt: an older event goes, as any
    ],
  ];
  const events = await readAppEvents("/repo", { since: 900, now: 1_000 }, { git, sources });
  expect(eventsInWindow(events, 900, 1_000).map(event => [event.sha, event.branch, event.onBranchTip])).toEqual([
    ["m3", "main", true],
  ]);
  // A tip's scan not stale yet is kept for when it is: an open Dashboard shows it then, without reading again.
  expect(eventsInWindow(events, 4_900, 5_000).map(event => [event.sha, event.branch])).toEqual([
    ["m3", "main"],
    ["d2", "develop"],
  ]);
  // Without a time to tell, nothing older than the window stays.
  expect(await readAppEvents("/repo", { since: 900 }, { git, sources })).toEqual([]);
  // In the window: a tip's scan is marked so (an open Dashboard keeps it once stale), another commit's is not.
  const recent = await readAppEvents("/repo", { since: 0, now: 1_000 }, { git, sources });
  expect(recent.filter(event => event.onBranchTip).map(event => event.sha)).toEqual(["m3", "d2"]);
});

test("a provider's runs read the branch walk beside the main branch's commits, and the checked-out branch's tip from it", async () => {
  let walked = () => {};
  const walkAsked = new Promise<void>(resolve => {
    walked = resolve;
  });
  const resolved: string[] = [];
  const git = (branch: { ref: string; name?: string }): DashboardGit => ({
    getMainBranch: async () => branch,
    // Waits for the walk to be asked: read one after the other, this read would never end.
    getMainBranchCommits: async () => {
      await walkAsked;
      return [{ hash: "m3", time: 2_000, subject: "Merge develop" }];
    },
    getBranchWalk: async () => {
      walked();
      return { ...walk, tips: [...walk.tips, { sha: "m3", name: "main", refname: "refs/heads/main" }] };
    },
    resolveCommit: async (_app, ref) => {
      resolved.push(ref);
      return "m3";
    },
  });
  const run: DashboardEvent = {
    id: "ci:1",
    app: "/repo",
    source: "github-actions",
    time: 1_000,
    status: "fail",
    text: "CI",
    sha: "d1",
    branch: "develop",
    subject: "CI",
  };
  const sources: DashboardSources = [async () => [run]];
  const named = await readAppEvents("/repo", { since: 0 }, { git: git({ ref: "HEAD", name: "main" }), sources });
  expect(named.map(event => [event.sha, event.branch, event.depth])).toEqual([
    ["m3", "main", undefined],
    ["d1", "develop", 1],
  ]);
  expect(resolved).toEqual([]);
  // A detached HEAD has no branch of its own among the tips: Git resolves it, and its commits have no branch.
  const detached = await readAppEvents("/repo", { since: 0 }, { git: git({ ref: "HEAD" }), sources: [] });
  expect(detached.map(event => [event.sha, event.branch])).toEqual([["m3", undefined]]);
  expect(resolved).toEqual(["HEAD"]);
});

test("the side panel asks Git about a SHA-1 or SHA-256 commit, short or whole, and nothing that could be an option", () => {
  expect(isCommitHash("abc1234")).toBe(true);
  expect(isCommitHash("a".repeat(40))).toBe(true);
  expect(isCommitHash("3918957c3117c000868e22ae8bf8d0611fe56a9dd02e1c1c52b1b6e310f25854")).toBe(true);
  expect(isCommitHash("a".repeat(65))).toBe(false);
  expect(isCommitHash("--output=x")).toBe(false);
});
