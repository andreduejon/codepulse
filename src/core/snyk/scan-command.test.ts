import { describe, expect, test } from "bun:test";
import { fixedTokens } from "../../testing/tokens";
import { ProviderError } from "../provider-failure";
import { SNYK_BANNER } from "./banner";
import { hasScans, runScanCommand, type ScanCommandPorts, scanFindingsText, scanRepositories } from "./scan-command";
import type { ScanBranch } from "./scan-targets";
import type { SnykSettings } from "./service";
import type { SnykScanResult } from "./types";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const NOW = Date.parse("2026-12-23T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

const SETTINGS: SnykSettings = {
  enabled: true,
  tokenEnvVar: "SNYK_TOKEN",
  autoScanBranches: ["main", "develop"],
  scanLatestTag: false,
  maxCachedScans: 200,
  staleAfterDays: 7,
  rescanStale: true,
};

const BRANCHES: ScanBranch[] = [
  { name: "main", isRemote: false, lastCommitHash: A, upstream: "origin/main" },
  { name: "develop", isRemote: false, lastCommitHash: B },
  { name: "origin/main", isRemote: true, lastCommitHash: A },
  { name: "origin/release", isRemote: true, lastCommitHash: C },
];

function scanOf(sha: string, counts: Partial<SnykScanResult["counts"]> = {}, extra: Partial<SnykScanResult> = {}) {
  return {
    sha,
    scannedAt: new Date(NOW - DAY).toISOString(),
    includesDev: true,
    dependencyProjects: [],
    counts: { critical: 0, high: 0, medium: 0, low: 0, ...counts },
    findings: [],
    ...extra,
  } satisfies SnykScanResult;
}

/** Snyk's settings with these branches to scan. */
const on = (...autoScanBranches: string[]) => ({ settings: { ...SETTINGS, autoScanBranches } });

function harness(overrides: Partial<ScanCommandPorts> = {}, found: Record<string, SnykScanResult> = {}) {
  const lines: string[] = [];
  const cache = new Map(Object.entries(found));
  const scanned: { sha: string; force?: boolean }[] = [];
  const ports: ScanCommandPorts = {
    settings: SETTINGS,
    token: fixedTokens(),
    withheld: ["GITHUB_TOKEN"],
    branches: async () => BRANCHES,
    latestTag: async () => null,
    fetch: async () => ({ ok: true }),
    readCache: async sha => cache.get(sha) ?? null,
    scan: async options => {
      scanned.push({ sha: options.sha, force: options.force });
      const scan = scanOf(options.sha);
      cache.set(options.sha, scan);
      return scan;
    },
    print: line => lines.push(line),
    now: () => NOW,
    ...overrides,
  };
  return { ports, lines, scanned, cache };
}

test("a scan's text: clean, its counts from the most severe, and the projects a partial scan left out", () => {
  expect(scanFindingsText(scanOf(A))).toBe("clean");
  expect(scanFindingsText(scanOf(A, { medium: 1, high: 3 }))).toBe("3 high, 1 medium");
  expect(scanFindingsText(scanOf(A, {}, { partial: true, failedProjects: 2 }))).toBe(
    "clean, 2 projects could not be scanned",
  );
});

describe("runScanCommand", () => {
  test("scans the branches set for automatic scans that have no scan: one aligned line each, 0 when clean", async () => {
    const h = harness();
    expect(await runScanCommand(h.ports, { fetch: false })).toBe(0);
    expect(h.lines).toEqual(["main     aaaaaaa  clean", "develop  bbbbbbb  clean"]);
    expect(h.scanned.map(scan => scan.sha)).toEqual([A, B]);
  });

  test("a second run reads the cache and scans nothing", async () => {
    const h = harness();
    await runScanCommand(h.ports, { fetch: false });
    h.scanned.length = 0;
    h.lines.length = 0;
    expect(await runScanCommand(h.ports, { fetch: false })).toBe(0);
    expect(h.scanned).toEqual([]);
    expect(h.lines).toEqual(["main     aaaaaaa  clean", "develop  bbbbbbb  clean"]);
  });

  test("findings exit 1, a failed scan or a missing branch 2, and the others still scan", async () => {
    const cached = { [A]: scanOf(A, { high: 3, medium: 1 }) };
    const found = harness(on("main"), cached);
    expect(await runScanCommand(found.ports, { fetch: false })).toBe(1);
    expect(found.lines).toEqual(["main  aaaaaaa  3 high, 1 medium"]);
    const h = harness(
      {
        ...on("origin/release", "gone", "develop"),
        scan: async options => {
          if (options.sha === C) throw new Error("Snyk returned unusable results.");
          return scanOf(options.sha);
        },
      },
      cached,
    );
    expect(await runScanCommand(h.ports, { fetch: false })).toBe(2);
    expect(h.lines).toEqual([
      "origin/release  ccccccc  scan failed: Snyk returned unusable results",
      "gone                     no such branch",
      "develop         bbbbbbb  clean",
    ]);
  });

  test("a partial scan exits 2: what it left out may have findings", async () => {
    const h = harness(on("main"), { [A]: scanOf(A, {}, { partial: true, failedProjects: 1 }) });
    expect(await runScanCommand(h.ports, { fetch: false })).toBe(2);
    expect(h.lines).toEqual(["main  aaaaaaa  clean, 1 project could not be scanned"]);
  });

  test("a stale scan is scanned again with Rescan stale on, and kept when the rescan comes back partial", async () => {
    const stale = scanOf(A, { low: 2 }, { scannedAt: new Date(NOW - 8 * DAY).toISOString() });
    const h = harness(on("main"), { [A]: stale });
    await runScanCommand(h.ports, { fetch: false });
    expect(h.scanned).toEqual([{ sha: A, force: true }]);
    expect(h.lines).toEqual(["main  aaaaaaa  clean"]);

    const kept = harness(
      {
        ...on("main"),
        scan: async () => {
          throw new ProviderError(SNYK_BANNER.partialRescan, "partial");
        },
      },
      { [A]: stale },
    );
    expect(await runScanCommand(kept.ports, { fetch: false })).toBe(1);
    expect(kept.lines).toEqual(["main  aaaaaaa  2 low"]);

    const off = harness({ settings: { ...on("main").settings, rescanStale: false } }, { [A]: stale });
    await runScanCommand(off.ports, { fetch: false });
    expect(off.scanned).toEqual([]);
  });

  test("without a token each scan fails with why, before Snyk runs, and a cached scan still shows", async () => {
    const h = harness({ token: fixedTokens(null) }, { [A]: scanOf(A) });
    h.ports.scan = async options => {
      await options.token?.();
      throw new Error("unreachable");
    };
    expect(await runScanCommand(h.ports, { fetch: false })).toBe(2);
    expect(h.lines).toEqual([
      "main     aaaaaaa  clean",
      "develop  bbbbbbb  scan failed: Snyk unavailable. Missing SNYK_TOKEN",
    ]);
  });

  test("a cache that can't be read scans nothing: each scan can cost a Snyk test", async () => {
    const h = harness({
      ...on("main"),
      readCache: async () => {
        throw new Error("database is locked");
      },
    });
    expect(await runScanCommand(h.ports, { fetch: false })).toBe(2);
    expect(h.scanned).toEqual([]);
    expect(h.lines).toEqual(["main  aaaaaaa  scan failed: database is locked"]);
  });

  test("--fetch fetches first, and a fetch that fails says so, scans the tips as they are and exits 2", async () => {
    const order: string[] = [];
    const h = harness({
      ...on("main"),
      fetch: async () => {
        order.push("fetch");
        return { ok: false, error: "network" };
      },
      branches: async () => {
        order.push("branches");
        return BRANCHES;
      },
    });
    expect(await runScanCommand(h.ports, { fetch: true })).toBe(2);
    expect(order).toEqual(["fetch", "branches"]);
    expect(h.lines).toEqual(["Fetch failed: network. Scanning the tips as they are.", "main  aaaaaaa  clean"]);
    const quiet = harness(on("main"));
    await runScanCommand(quiet.ports, { fetch: false });
    expect(quiet.lines).toEqual(["main  aaaaaaa  clean"]);
  });

  test("Latest tag scans the newest tag on each branch too: on its branch's line, or one of its own", async () => {
    const settings = { ...on("main", "develop").settings, scanLatestTag: true };
    const tags: Record<string, string> = { [A]: A, [B]: C };
    const asked: string[] = [];
    const latestTag = async (sha: string) => {
      asked.push(sha);
      return { name: sha === A ? "v2.0.0" : "v1.9.0", sha: tags[sha] as string };
    };
    const h = harness({ settings, latestTag }, { [C]: scanOf(C, { high: 1 }) });
    expect(await runScanCommand(h.ports, { fetch: false })).toBe(1);
    expect(h.lines).toEqual([
      "main, v2.0.0  aaaaaaa  clean",
      "develop       bbbbbbb  clean",
      "v1.9.0        ccccccc  1 high",
    ]);
    expect(asked).toEqual([A, B]);
    // Off, Git isn't asked for one.
    const off = harness({ ...on("main"), latestTag });
    await runScanCommand(off.ports, { fetch: false });
    expect(asked).toHaveLength(2);
    expect(off.lines).toEqual(["main  aaaaaaa  clean"]);
  });

  test("a latest tag Git can't read says why and exits 2, and the branches are scanned", async () => {
    const h = harness({
      settings: { ...on("main").settings, scanLatestTag: true },
      latestTag: async () => {
        throw new Error("bad object");
      },
    });
    expect(await runScanCommand(h.ports, { fetch: false })).toBe(2);
    expect(h.lines).toEqual(["The latest tag can't be read: bad object", "main  aaaaaaa  clean"]);
  });

  test("Snyk turned off, or no branch set: says why and exits 2", async () => {
    const off = harness({ settings: { ...SETTINGS, enabled: false } });
    expect(await runScanCommand(off.ports, { fetch: false })).toBe(2);
    expect(off.lines).toEqual(["Snyk is turned off for this repository. Turn it on in Menu → Providers."]);
    const none = harness(on());
    expect(await runScanCommand(none.ports, { fetch: false })).toBe(2);
    expect(none.lines[0]).toStartWith("No branches to scan.");
    expect(none.scanned).toEqual([]);
  });
});

describe("several repositories", () => {
  test("each under its path, the worst exit code, and one that throws stops none", async () => {
    const lines: string[] = [];
    const exits: Record<string, number> = { "/a": 1, "/c": 0 };
    const scan = async (path: string) => {
      const exit = exits[path];
      if (exit === undefined) throw new Error("the cache is damaged");
      lines.push(`main  ${path}`);
      return exit;
    };
    const print = (line: string) => lines.push(line);
    expect(await scanRepositories(["/a", "/b", "/c"], scan, print)).toBe(2);
    expect(lines).toEqual(["/a", "main  /a", "", "/b", "scan failed: the cache is damaged", "", "/c", "main  /c"]);
    expect(await scanRepositories(["/c", "/a"], scan, print)).toBe(1);
    expect(await scanRepositories(["/c"], scan, print)).toBe(0);
  });

  test("--all takes those with Snyk on and branches set", () => {
    expect(hasScans(SETTINGS)).toBe(true);
    expect(hasScans({ ...SETTINGS, enabled: false })).toBe(false);
    expect(hasScans({ ...SETTINGS, autoScanBranches: [] })).toBe(false);
  });
});
