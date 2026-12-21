/**
 * Sonar's adapters for its service: the HTTP API, the SQLite cache and the token from the environment. Calls go
 * through the modules at call time, so a test's spy on one of their functions sees them.
 */

import type { SonarAdapters } from "../../core/sonar/service";
import type { ProviderCacheRegistry } from "../cache/sha-sqlite-cache";
import { terminalTokens } from "../system/token";
import * as api from "./api";
import { SonarCache } from "./cache";
import { readSonarKeyFiles } from "./files";

export function sonarAdapters(cacheRoot?: string, registry?: ProviderCacheRegistry): SonarAdapters {
  return {
    api: {
      branches: (...args) => api.fetchSonarBranches(...args),
      analyses: (...args) => api.fetchSonarAnalyses(...args),
      gate: (...args) => api.fetchSonarGate(...args),
      measures: (...args) => api.fetchSonarMeasures(...args),
      queue: (...args) => api.fetchSonarQueue(...args),
      issues: (...args) => api.fetchSonarIssues(...args),
      projectName: (...args) => api.fetchSonarProjectName(...args),
      searchProjects: (...args) => api.searchSonarProjects(...args),
    },
    keyFiles: readSonarKeyFiles,
    cache: maxEntries => new SonarCache({ root: cacheRoot, maxEntries, registry }),
    token: terminalTokens,
  };
}
