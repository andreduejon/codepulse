import { snykProvider } from "../../core/snyk/definition";
import { isSnykScanResult } from "../../core/snyk/parser";
import {
  DEFAULT_SNYK_CACHE_LIMIT,
  isSnykScanSummary,
  type SnykScanResult,
  type SnykScanSummary,
  summarizeSnykScan,
} from "../../core/snyk/types";
import { type CacheLocation, DEFAULT_PROVIDER_CACHE_ROOT, ShaSqliteCache } from "../cache/sha-sqlite-cache";

export const DEFAULT_SNYK_CACHE_ROOT = DEFAULT_PROVIDER_CACHE_ROOT;

export interface SnykCacheOptions extends CacheLocation {
  maxEntries?: number;
}

export class SnykCache extends ShaSqliteCache<SnykScanResult, SnykScanSummary> {
  constructor(options: SnykCacheOptions = {}) {
    super({
      // Its rows are its provider's: the cache screen and evictions group them by its id.
      provider: snykProvider.id,
      root: options.root ?? DEFAULT_SNYK_CACHE_ROOT,
      maxEntries: options.maxEntries ?? DEFAULT_SNYK_CACHE_LIMIT,
      isEntry: isSnykScanResult,
      invalidMessage: "Cannot cache an invalid Snyk scan result.",
      registry: options.registry,
      // The Dashboard's counts, without reading up to 4 MB a scan.
      summary: { of: summarizeSnykScan, is: isSnykScanSummary },
    });
  }
}
