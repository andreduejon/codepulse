import { DEFAULT_PROVIDER_CACHE_LIMIT, type ProviderCacheLimit } from "../provider-settings";
import type { Severity, SeverityCounts } from "../severity";

export type SnykSeverity = Severity;

export type SnykDependencyScope = "prod" | "dev" | "unknown";

export type SnykDependencyPackageManager = "bun" | "maven" | "npm" | "pnpm" | "yarn";

export type SnykDependencyPin = "override" | "managed";

export interface SnykDependencyPackage {
  id: string;
  name: string;
  version: string | null;
  pin?: SnykDependencyPin;
  removable?: boolean;
}

export interface SnykDependencyNode {
  nodeId: string;
  pkgId: string;
  deps: string[];
  scope: SnykDependencyScope;
  referenceNodeId: string | null;
}

export interface SnykDependencyGraph {
  targetFile: string;
  packageManager: string;
  rootNodeId: string;
  packages: SnykDependencyPackage[];
  nodes: SnykDependencyNode[];
}

export interface SnykDependencyProjectResult {
  targetFile: string;
  packageManager: SnykDependencyPackageManager;
  status: "scanned" | "skipped" | "failed";
  graphs: SnykDependencyGraph[];
  reason: string | null;
}

export type SnykSeverityCounts = SeverityCounts;

export interface SnykFinding {
  id: string;
  title: string;
  severity: SnykSeverity;
  dependency: string;
  installedVersion: string;
  fixedVersion: string | null;
  fixedIn: string[];
  exploit: string | null;
  cvssScore: number | null;
  dependencyType?: "direct" | "transitive" | "unknown";
  dependencyPath?: string[];
  upgradeDependency?: string | null;
  upgradeVersion?: string | null;
  cves?: string[];
  project: string | null;
  targetFile: string | null;
  /** Its versions aren't SemVer (Maven, Gradle, sbt): `1.2.3-1` is a later build, not a prerelease. */
  notSemver?: boolean;
}

export interface SnykScanResult {
  sha: string;
  scannedAt: string;
  includesDev: true;
  dependencyProjects: SnykDependencyProjectResult[];
  counts: SnykSeverityCounts;
  findings: SnykFinding[];
  partial?: boolean;
  failedProjects?: number;
  failedTargets?: string[];
  failureReasons?: Record<string, string>;
}

export type SnykScanSummary = Pick<SnykScanResult, "sha" | "scannedAt" | "counts"> &
  Partial<Pick<SnykScanResult, "partial" | "failedProjects">>;

export const summarizeSnykScan = (scan: SnykScanResult): SnykScanSummary => ({
  sha: scan.sha,
  scannedAt: scan.scannedAt,
  counts: scan.counts,
  ...(scan.partial === undefined ? {} : { partial: scan.partial }),
  ...(scan.failedProjects === undefined ? {} : { failedProjects: scan.failedProjects }),
});

export function isSnykScanSummary(value: unknown): value is SnykScanSummary {
  if (!value || typeof value !== "object") return false;
  const summary = value as Record<string, unknown>;
  const counts = summary.counts as Record<string, unknown> | null | undefined;
  return (
    typeof summary.sha === "string" &&
    typeof summary.scannedAt === "string" &&
    !!counts &&
    typeof counts === "object" &&
    ["critical", "high", "medium", "low"].every(severity => typeof counts[severity] === "number") &&
    (summary.partial === undefined || typeof summary.partial === "boolean") &&
    (summary.failedProjects === undefined || typeof summary.failedProjects === "number")
  );
}

export type SnykCacheLimit = ProviderCacheLimit;

export interface SnykScanOptions {
  repoPath: string;
  sha: string;
  token?: () => Promise<string>;
  signal?: AbortSignal;
  force?: boolean;
  maxCachedScans?: SnykCacheLimit;
}

export const DEFAULT_SNYK_CACHE_LIMIT: SnykCacheLimit = DEFAULT_PROVIDER_CACHE_LIMIT;
