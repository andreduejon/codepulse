/**
 * `codepulse scan`: the branch tips without a cached scan, scanned into the cache the app reads, for cron, launchd or
 * Task Scheduler. What it decides is here (which branches, which tips need a scan, the line printed per branch, the
 * exit code); src/cli/scan.ts builds its ports.
 */

import type { Branch } from "../git/types";
import { failureOf } from "../provider-failure";
import { EXACT_SHA } from "../sha-selection";
import { missingTokenText, type TokenPort } from "../token";
import type { SnykSettings } from "./service";
import { isStaleSnykScan } from "./stale-scans";
import type { SnykScanOptions, SnykScanResult } from "./types";

/** Every branch tip scanned or read was clean. */
export const SCAN_CLEAN = 0;
/** A tip has findings. */
export const SCAN_FINDINGS = 1;
/** A scan failed, a branch wasn't found, or nothing could be scanned. */
export const SCAN_FAILED = 2;

export type ScanBranch = Pick<Branch, "name" | "isRemote" | "lastCommitHash" | "upstream">;

/** A branch to scan: its name and its tip, or no tip when no branch has the name. */
export interface ScanTarget {
  name: string;
  sha: string | null;
}

/**
 * The branches named, each at its tip: a local branch, else a remote one (`origin/main`). A local branch whose upstream
 * is at another commit brings that tip too, under the upstream's name: after a fetch it is what the server has.
 */
export function scanTargets(branches: readonly ScanBranch[], names: readonly string[]): ScanTarget[] {
  const targets: ScanTarget[] = [];
  const seen = new Set<string>();
  const add = (name: string, sha: string | null) => {
    if (seen.has(name)) return;
    seen.add(name);
    targets.push({ name, sha });
  };
  for (const name of names) {
    const branch =
      branches.find(candidate => !candidate.isRemote && candidate.name === name) ??
      branches.find(candidate => candidate.isRemote && candidate.name === name);
    const sha = branch?.lastCommitHash.toLowerCase() ?? "";
    add(name, EXACT_SHA.test(sha) ? sha : null);
    const upstream = branch?.upstream && branches.find(other => other.isRemote && other.name === branch.upstream);
    const upstreamSha = upstream ? upstream.lastCommitHash.toLowerCase() : "";
    if (upstream && upstreamSha !== sha && EXACT_SHA.test(upstreamSha)) add(upstream.name, upstreamSha);
  }
  return targets;
}

/** What a scan found, as its line says it: `clean`, `3 high, 1 medium`, and the projects a partial scan left out. */
export function scanFindingsText(scan: Pick<SnykScanResult, "counts" | "partial" | "failedProjects">): string {
  const counts = (["critical", "high", "medium", "low"] as const)
    .filter(severity => scan.counts[severity] > 0)
    .map(severity => `${scan.counts[severity]} ${severity}`);
  const failed = scan.failedProjects ?? 1;
  const partial = scan.partial ? [`${failed} ${failed === 1 ? "project" : "projects"} could not be scanned`] : [];
  return [...(counts.length > 0 ? counts : ["clean"]), ...partial].join(", ");
}

/** A scan's exit code: findings 1, a partial scan 2 (what it left out may have some), else 0. */
const exitOf = (scan: Pick<SnykScanResult, "counts" | "partial">): number =>
  scan.partial ? SCAN_FAILED : Object.values(scan.counts).some(count => count > 0) ? SCAN_FINDINGS : SCAN_CLEAN;

/** Whether `--all` scans a repository: Snyk is on there, and it has branches to scan or some are named. */
export const hasScans = (settings: Pick<SnykSettings, "enabled" | "autoScanBranches">, named: readonly string[]) =>
  settings.enabled && (named.length > 0 || settings.autoScanBranches.length > 0);

/**
 * Scans several repositories one after the other, each under its path, and gives the worst exit code. One that throws
 * is said under its path, and the others are still scanned.
 */
export async function scanRepositories(
  paths: readonly string[],
  scan: (path: string) => Promise<number>,
  print: (line: string) => void,
): Promise<number> {
  let exit = SCAN_CLEAN;
  for (const [index, path] of paths.entries()) {
    if (index > 0) print("");
    print(path);
    try {
      exit = Math.max(exit, await scan(path));
    } catch (error) {
      print(`scan failed: ${error instanceof Error ? error.message : String(error)}`);
      exit = SCAN_FAILED;
    }
  }
  return exit;
}

export interface ScanCommandPorts {
  /** Snyk's settings for the repository, with their defaults. */
  settings: SnykSettings;
  token: TokenPort;
  /** Every provider's token variable: a scan's tools run without them. */
  withheld: readonly string[];
  branches: () => Promise<ScanBranch[]>;
  fetch: () => Promise<{ ok: boolean; error?: string }>;
  /** A commit's cached scan, or null; it throws when the cache can't be read. */
  readCache: (sha: string) => Promise<SnykScanResult | null>;
  /** Scans a commit into the cache (reading it first unless `force`). */
  scan: (options: Pick<SnykScanOptions, "sha" | "token" | "withheld" | "force" | "replace">) => Promise<SnykScanResult>;
  print: (line: string) => void;
  now: () => number;
}

/**
 * Scans each named branch's tip (the branches set for automatic scans unless named) that has no cached scan, or a stale
 * one with Rescan stale on, as the app does when it opens. One line per branch, and the exit code: 0 clean, 1 with
 * findings, 2 when a scan failed or there was nothing to scan.
 */
export async function runScanCommand(
  ports: ScanCommandPorts,
  request: { branches: readonly string[]; fetch: boolean },
): Promise<number> {
  const { settings } = ports;
  if (!settings.enabled) {
    ports.print("Snyk is turned off for this repository. Turn it on in Menu → Providers.");
    return SCAN_FAILED;
  }
  const names = request.branches.length > 0 ? request.branches : settings.autoScanBranches;
  if (names.length === 0) {
    ports.print("No branches to scan. Add them under Branches in Menu → Providers → Snyk, or name them with --branch.");
    return SCAN_FAILED;
  }
  let exit = SCAN_CLEAN;
  if (request.fetch) {
    const fetched = await ports.fetch();
    if (!fetched.ok) {
      ports.print(`Fetch failed: ${fetched.error ?? "Git gave no reason"}. Scanning the tips as they are.`);
      exit = SCAN_FAILED;
    }
  }
  const targets = scanTargets(await ports.branches(), names);
  const width = Math.max(...targets.map(target => target.name.length));
  const token = async () => {
    const value = await ports.token.get(settings);
    // Run from cron: there is no Reload, the next run is the retry.
    if (!value)
      throw new Error(missingTokenText("Snyk", settings, ports.token.failure(settings), "run the scan again"));
    return value;
  };
  for (const { name, sha } of targets) {
    const line = (text: string) => ports.print(`${name.padEnd(width)}  ${(sha ?? "").slice(0, 7).padEnd(7)}  ${text}`);
    if (!sha) {
      line("no such branch");
      exit = SCAN_FAILED;
      continue;
    }
    let cached: SnykScanResult | null = null;
    try {
      cached = await ports.readCache(sha);
      const stale =
        cached !== null &&
        settings.rescanStale &&
        isStaleSnykScan(cached.scannedAt, ports.now(), settings.staleAfterDays);
      // A stale rescan keeps a complete scan when it comes back partial, as the app's does.
      const scan =
        cached && !stale
          ? cached
          : await ports.scan({ sha, token, withheld: ports.withheld, force: stale, replace: false });
      line(scanFindingsText(scan));
      exit = Math.max(exit, exitOf(scan));
    } catch (error) {
      if (cached && failureOf(error) === "partial") {
        line(scanFindingsText(cached));
        exit = Math.max(exit, exitOf(cached));
        continue;
      }
      line(`scan failed: ${(error instanceof Error ? error.message : String(error)).replace(/\.$/, "")}`);
      exit = SCAN_FAILED;
    }
  }
  return exit;
}
