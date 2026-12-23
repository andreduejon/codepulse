/** Snyk's adapters for its service: the scanner (the Snyk CLI), its cache, and the token in the environment. */

import type { SnykAdapters } from "../../core/snyk/service";
import type { ProviderCacheRegistry } from "../cache/sha-sqlite-cache";
import { getLatestTag } from "../git/repo";
import { terminalTokens } from "../system/token";
import { SnykCache } from "./cache";
import { checkSnykTool, defaultSnykToolDependencies } from "./requirements";
import * as scanner from "./scanner";
import { dependencyFingerprint } from "./working-tree";

export function snykAdapters(cacheRoot?: string, registry?: ProviderCacheRegistry): SnykAdapters {
  const at = { cacheRoot, registry };
  return {
    scan: options => scanner.scanSnykCommit(options, at),
    scanWorkingTree: options => scanner.scanSnykWorkingTree(options, at),
    workingTreeFingerprint: (repoPath, signal) => dependencyFingerprint(repoPath, signal),
    readCache: (repoPath, sha, options) => scanner.getCachedSnykScan(repoPath, sha, { ...options, ...at }),
    latestTag: getLatestTag,
    token: terminalTokens,
    storedScans: app => new SnykCache({ root: cacheRoot, registry }).peekSummaries(app),
    checkTool: (tool, files) => checkSnykTool(tool, files),
    locateTool: (tool, files) => checkSnykTool(tool, files, { ...defaultSnykToolDependencies(), runs: false }),
  };
}
