import { DEFAULT_PROVIDER_CACHE_LIMIT, type ProviderCacheLimit } from "../../core/provider-settings";
import { sonarProvider } from "../../core/sonar/definition";
import { isSonarCacheEntry, type SonarCacheEntry } from "../../core/sonar/merge";
import { type CacheLocation, DEFAULT_PROVIDER_CACHE_ROOT, ShaSqliteCache } from "../cache/sha-sqlite-cache";

/** Sonar's analyses per commit, in the providers' cache. */
export class SonarCache extends ShaSqliteCache<SonarCacheEntry> {
  constructor(options: CacheLocation & { maxEntries?: ProviderCacheLimit } = {}) {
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
}
