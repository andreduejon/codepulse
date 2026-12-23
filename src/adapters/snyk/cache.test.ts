import { afterEach, describe, expect, mock, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isSnykScanResult } from "../../core/snyk/parser";
import { createSnykService, type SnykServicePorts } from "../../core/snyk/service";
import type { SnykDependencyGraph, SnykScanResult } from "../../core/snyk/types";
import { removeFolder } from "../../testing/remove-folder";
import { fixedTokens } from "../../testing/tokens";
import { settle, waitFor } from "../../testing/wait";
import { decodeBody, encodeBody } from "../cache/frames";
import { closeProviderCaches, ProviderCacheRegistry, providerCacheDatabase } from "../cache/sha-sqlite-cache";
import { snykAdapters } from "./adapters";
import { SnykCache } from "./cache";

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots) closeProviderCaches(root);
  await Promise.all(roots.splice(0).map(path => removeFolder(path)));
});

function result(sha: string): SnykScanResult {
  return {
    sha,
    scannedAt: "2026-08-21T10:00:00.000Z",
    includesDev: true,
    dependencyProjects: [],
    counts: { critical: 0, high: 0, medium: 0, low: 0 },
    findings: [],
  };
}

function dependencyGraph(targetFile = "yarn.lock", packageManager = "yarn"): SnykDependencyGraph {
  return {
    targetFile,
    packageManager,
    rootNodeId: "root",
    packages: [
      { id: "fixture@", name: "fixture", version: null },
      { id: "dependency@1.0.0", name: "dependency", version: "1.0.0" },
    ],
    nodes: [
      {
        nodeId: "root",
        pkgId: "fixture@",
        deps: ["dependency", "dependency:pruned"],
        scope: "unknown",
        referenceNodeId: null,
      },
      { nodeId: "dependency", pkgId: "dependency@1.0.0", deps: [], scope: "prod", referenceNodeId: null },
      { nodeId: "dependency:pruned", pkgId: "dependency@1.0.0", deps: [], scope: "dev", referenceNodeId: "dependency" },
    ],
  };
}

async function cacheRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "codepulse-snyk-cache-test-"));
  roots.push(root);
  return root;
}

describe("SnykCache", () => {
  test("stores only the normalized scan and reads it back", async () => {
    const cache = new SnykCache({ root: await cacheRoot() });
    const scan = result("a".repeat(40));
    await cache.write("/repo", scan);

    expect(await cache.read("/repo", scan.sha)).toEqual(scan);
    const stored = providerCacheDatabase(cache.root)
      .query<{ body: Uint8Array }, []>("SELECT body FROM entry_bodies")
      .get();
    expect(Object.keys(JSON.parse(decodeBody(stored?.body) ?? ""))).toEqual([
      "sha",
      "scannedAt",
      "includesDev",
      "dependencyProjects",
      "counts",
      "findings",
    ]);
  });

  test("round-trips findings and dependency graphs with every project status in one snapshot", async () => {
    const cache = new SnykCache({ root: await cacheRoot() });
    const scan: SnykScanResult = {
      ...result("a".repeat(40)),
      counts: { critical: 0, high: 1, medium: 0, low: 0 },
      findings: [
        {
          id: "SNYK-FIXTURE-1",
          title: "Fixture finding",
          severity: "high",
          dependency: "dependency",
          installedVersion: "1.0.0",
          fixedVersion: "2.0.0",
          fixedIn: ["2.0.0"],
          exploit: "Mature",
          cvssScore: 9.8,
          project: "fixture",
          targetFile: "bun.lock",
        },
      ],
      dependencyProjects: [
        { targetFile: "bun.lock", packageManager: "bun", status: "scanned", graphs: [dependencyGraph()], reason: null },
        {
          targetFile: "packages/legacy/yarn.lock",
          packageManager: "yarn",
          status: "skipped",
          graphs: [],
          reason: "Unsupported lockfile version",
        },
        {
          targetFile: "packages/app/pnpm-lock.yaml",
          packageManager: "pnpm",
          status: "failed",
          graphs: [dependencyGraph("packages/app/pnpm-lock.yaml", "pnpm")],
          reason: "One workspace graph failed",
        },
        {
          targetFile: "packages/broken/yarn.lock",
          packageManager: "yarn",
          status: "failed",
          graphs: [],
          reason: "Graph command failed",
        },
      ],
    };
    await cache.write("/repo", scan);

    expect(await cache.read("/repo", scan.sha)).toEqual(scan);
    expect(
      providerCacheDatabase(cache.root).query<{ count: number }, []>("SELECT COUNT(*) AS count FROM entries").get()
        ?.count,
    ).toBe(1);
  });

  test.each(["includesDev", "dependencyProjects", "both"])(
    "rejects and deletes old entries missing %s",
    async missing => {
      const cache = new SnykCache({ root: await cacheRoot() });
      const scan = result("a".repeat(40));
      await cache.write("/repo", scan);
      const old: Record<string, unknown> = { ...scan };
      if (missing !== "dependencyProjects") delete old.includesDev;
      if (missing !== "includesDev") delete old.dependencyProjects;
      providerCacheDatabase(cache.root)
        .query("UPDATE entry_bodies SET body = ?")
        .run(encodeBody(JSON.stringify(old)));

      expect(await cache.read("/repo", scan.sha)).toBeNull();
      expect(await cache.list("/repo")).toEqual([]);
    },
  );

  test("rejects malformed normalized graphs on write and deletes malformed cached graphs on read", async () => {
    const cache = new SnykCache({ root: await cacheRoot() });
    const scan = result("a".repeat(40));
    scan.dependencyProjects = [
      { targetFile: "bun.lock", packageManager: "bun", status: "scanned", graphs: [dependencyGraph()], reason: null },
    ];
    await cache.write("/repo", scan);
    scan.dependencyProjects[0].graphs[0].nodes[1].deps = ["missing"];
    providerCacheDatabase(cache.root)
      .query("UPDATE entry_bodies SET body = ?")
      .run(encodeBody(JSON.stringify(scan)));

    await expect(cache.write("/repo", scan)).rejects.toThrow("Cannot cache an invalid Snyk scan result.");
    expect(await cache.read("/repo", scan.sha)).toBeNull();
    expect(await cache.list("/repo")).toEqual([]);
  });

  test("ignores and deletes corrupt entries", async () => {
    const cache = new SnykCache({ root: await cacheRoot() });
    const sha = "b".repeat(40);
    await cache.write("/repo", result(sha));
    providerCacheDatabase(cache.root)
      .query("UPDATE entry_bodies SET body = ?")
      .run(encodeBody(JSON.stringify({ sha })));

    expect(await cache.read("/repo", sha)).toBeNull();
    expect(await cache.list("/repo")).toEqual([]);
  });

  test("evicts the least recently accessed entry", async () => {
    const cache = new SnykCache({ root: await cacheRoot(), maxEntries: 10 });
    const shas = Array.from({ length: 10 }, (_, index) => index.toString(16).padStart(40, "0"));
    for (const [index, sha] of shas.entries()) {
      await cache.write("/repo", result(sha));
      providerCacheDatabase(cache.root)
        .query("UPDATE entries SET accessed_at = ? WHERE sha = ?")
        .run(1_700_000_000_000 + index * 1_000, sha);
    }
    await cache.read("/repo", shas[0]);
    const newest = "f".repeat(40);
    await cache.write("/repo", result(newest));

    expect(await cache.read("/repo", shas[0])).not.toBeNull();
    expect(await cache.read("/repo", shas[1])).toBeNull();
    expect(await cache.read("/repo", newest)).not.toBeNull();
  });

  test("a cache that can't be read starts no automatic scan of a branch's tip: a failed read isn't a missing scan", async () => {
    // Its folder is a file: the database can't open.
    const unreadable = join(await cacheRoot(), "cache");
    await writeFile(unreadable, "");
    const adapters = snykAdapters(unreadable, new ProviderCacheRegistry());
    const reads: Promise<unknown>[] = [];
    const scan = mock(async () => result("a".repeat(40)));
    const nothing = () => {};
    const service = createSnykService({
      app: {
        repoPath: () => "/repo",
        graphRows: () => [],
        badges: () => new Map(),
        status: () => ({ kind: "idle" }),
        setStatus: nothing,
        setBadges: nothing,
        noteSuccess: nothing,
        suspended: () => false,
        view: () => "git",
      },
      config: () => ({
        enabled: true,
        tokenEnvVar: "SNYK_TOKEN",
        autoScanBranches: ["main"],
        scanLatestTag: false,
        maxCachedScans: 50,
        staleAfterDays: 7,
        rescanStale: false,
      }),
      token: fixedTokens(),
      scan: scan as unknown as SnykServicePorts["scan"],
      scanWorkingTree: adapters.scanWorkingTree,
      latestTag: adapters.latestTag,
      workingTreeFingerprint: adapters.workingTreeFingerprint,
      readSummaries: async () => [],
      readCache: (...args) => {
        const read = adapters.readCache(...args);
        reads.push(read);
        return read;
      },
      onResultsChange: nothing,
      onScanningChange: nothing,
      onWorkChange: nothing,
      onBackgroundError: nothing,
    });
    try {
      service.autoScanTips("/repo", [{ name: "main", isRemote: false, lastCommitHash: "a".repeat(40) }]);
      await waitFor(() => reads.length > 0);
      await Promise.allSettled(reads);
      await settle();
      expect(scan).not.toHaveBeenCalled();
      // A tab's read of it reads as no scan, as before.
      expect(await adapters.readCache("/repo", "a".repeat(40), { touch: false })).toBeNull();
    } finally {
      service.dispose();
    }
  });
});

describe("dependency project cache validation", () => {
  test("rejects graphs for the wrong manager or project and duplicate project coverage", () => {
    const scan = result("a".repeat(40));
    const project = {
      targetFile: "packages/app/bun.lock",
      packageManager: "bun",
      status: "scanned",
      graphs: [dependencyGraph("packages/app/yarn.lock")],
      reason: null,
    };
    expect(
      isSnykScanResult({
        ...scan,
        dependencyProjects: [{ ...project, graphs: [dependencyGraph("packages/app/yarn.lock", "npm")] }],
      }),
    ).toBe(false);
    expect(
      isSnykScanResult({
        ...scan,
        dependencyProjects: [{ ...project, graphs: [dependencyGraph("packages/other/yarn.lock")] }],
      }),
    ).toBe(false);
    expect(isSnykScanResult({ ...scan, dependencyProjects: [project, project] })).toBe(false);
  });

  test.each([
    { targetFile: "/private/fixture/bun.lock" },
    { targetFile: "../bun.lock" },
    { targetFile: "./bun.lock" },
    { targetFile: "packages\\app\\bun.lock" },
    { targetFile: "" },
    { packageManager: "npm" },
    { packageManager: null },
    { status: "unknown", reason: "not supported" },
    { status: "scanned", graphs: [] },
    { status: "scanned", reason: "unexpected" },
    { status: "skipped", reason: "not supported" },
    { status: "skipped", graphs: [], reason: " " },
    { status: "failed", reason: null },
    { status: "failed", reason: " " },
    { status: "failed", reason: "failed", graphs: [{}] },
    { graphs: null },
  ])("rejects invalid project targets, statuses, reasons or graphs (%#)", fields => {
    const scan = result("a".repeat(40));
    const project = {
      targetFile: "bun.lock",
      packageManager: "bun",
      status: "scanned",
      graphs: [dependencyGraph()],
      reason: null,
      ...fields,
    };
    expect(isSnykScanResult({ ...scan, dependencyProjects: [project] })).toBe(false);
  });
});
