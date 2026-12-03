import { DEFAULT_PROVIDER_CACHE_LIMIT, type ProviderCacheLimit } from "../provider-settings";
import type { Severity, SeverityCounts } from "../severity";

export type SnykSeverity = Severity;

export type SnykDependencyScope = "prod" | "dev" | "unknown";

export type SnykDependencyPackageManager = "bun" | "maven" | "npm" | "pnpm" | "yarn";

/** A version the project forces: `override` (overrides or resolutions) or Maven `managed` (dependencyManagement). */
export type SnykDependencyPin = "override" | "managed";

export interface SnykDependencyPackage {
  id: string;
  name: string;
  version: string | null;
  pin?: SnykDependencyPin;
  /** The override could go: every parent's own range already resolves to an allowed version. */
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
  /** All Snyk `fixedIn` versions. */
  fixedIn: string[];
  /** Snyk exploit maturity, e.g. `Mature`, `Proof of Concept`; null when absent. */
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
  /** Manifests Snyk could not resolve, when it named them; only on partial scans. */
  failedTargets?: string[];
  /** Snyk's reason per failed target, when it printed one; only for targets in `failedTargets`. */
  failureReasons?: Record<string, string>;
}

export type SnykCacheLimit = ProviderCacheLimit;

export interface SnykScanOptions {
  repoPath: string;
  sha: string;
  tokenEnvVar?: string;
  signal?: AbortSignal;
  force?: boolean;
  maxCachedScans?: SnykCacheLimit;
}

export const DEFAULT_SNYK_CACHE_LIMIT: SnykCacheLimit = DEFAULT_PROVIDER_CACHE_LIMIT;
