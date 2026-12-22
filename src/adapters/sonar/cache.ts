import { DEFAULT_PROVIDER_CACHE_LIMIT } from "../../core/provider-settings";
import { sonarProvider } from "../../core/sonar/definition";
import { isSonarCacheEntry, isSonarIssues, type SonarCacheEntry } from "../../core/sonar/merge";
import type { SonarIssues } from "../../core/sonar/types";
import { type CacheLocation, DEFAULT_PROVIDER_CACHE_ROOT, ShaSqliteCache } from "../cache/sha-sqlite-cache";

/** An analysis's issues as an artifact of its commit's entry. */
const issuesKey = (analysis: string) => `sonar-issues:${analysis}`;

/**
 * Sonar's analyses per commit, in the providers' cache. Each analysis's open issues are kept apart, as an artifact of
 * the commit's entry: read only when asked, evicted with the entry.
 */
export class SonarCache extends ShaSqliteCache<SonarCacheEntry> {
  constructor(options: CacheLocation & { maxEntries?: number } = {}) {
    super({
      // Its rows are its provider's: the cache screen and evictions group them by its id.
      provider: sonarProvider.id,
      root: options.root ?? DEFAULT_PROVIDER_CACHE_ROOT,
      maxEntries: options.maxEntries ?? DEFAULT_PROVIDER_CACHE_LIMIT,
      isEntry: isSonarCacheEntry,
      invalidMessage: "Cannot cache an invalid Sonar analysis snapshot.",
      registry: options.registry,
    });
  }

  async readIssues(repoPath: string, sha: string, analysis: string): Promise<SonarIssues | null> {
    const content = await this.readLog(repoPath, sha, issuesKey(analysis));
    if (content === null) return null;
    try {
      const value: unknown = JSON.parse(content);
      return isSonarIssues(value) ? value : null;
    } catch {
      return null;
    }
  }

  async writeIssues(repoPath: string, sha: string, analysis: string, issues: SonarIssues): Promise<boolean> {
    return this.putLog(repoPath, sha, issuesKey(analysis), JSON.stringify(issues));
  }
}
