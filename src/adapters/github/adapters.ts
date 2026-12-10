/**
 * GitHub's adapters for its service: the HTTP API, the SQLite cache and the token from the environment. Calls go
 * through the modules at call time, so a test's spy on one of their functions sees them.
 */
import type { GitHubAdapters } from "../../core/github/service";
import type { ProviderCacheRegistry } from "../cache/sha-sqlite-cache";
import { terminalTokens } from "../system/token";
import * as api from "./api";
import { GitHubCache } from "./cache";

export function githubAdapters(cacheRoot?: string, registry?: ProviderCacheRegistry): GitHubAdapters {
  return {
    api: {
      fetchCIDataForSHAs: (...args) => api.fetchCIDataForSHAs(...args),
      fetchRunJobs: (...args) => api.fetchRunJobs(...args),
      fetchJobAnnotations: (...args) => api.fetchJobAnnotations(...args),
      fetchJobLog: (...args) => api.fetchJobLog(...args),
      fetchRunArtifacts: (...args) => api.fetchRunArtifacts(...args),
      fetchOpenPullRequests: (...args) => api.fetchOpenPullRequests(...args),
      fetchClosedPullRequests: (...args) => api.fetchClosedPullRequests(...args),
      fetchUpdatedPullRequests: (...args) => api.fetchUpdatedPullRequests(...args),
    },
    cache: maxEntries => new GitHubCache({ root: cacheRoot, maxEntries, registry }),
    token: terminalTokens,
  };
}
