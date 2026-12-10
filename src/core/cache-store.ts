export const CACHE_INACTIVITY_MS = 90 * 24 * 60 * 60 * 1_000;

export interface CacheGroupSummary {
  provider: string;
  repoHash: string;
  repoPath: string;
  snapshotCount: number;
  payloadBytes: number;
  artifactCount: number;
  artifactBytes: number;
  logCount: number;
  logBytes: number;
  lastAccessed: number;
  cleanupAt: number;
}

export interface ProviderCacheSummary {
  path: string;
  databaseBytes: number;
  journalBytes: number;
  groups: CacheGroupSummary[];
}

export interface CacheEvictionResult {
  snapshotCount: number;
  artifactCount: number;
}

export type CacheRepositorySummary = Pick<
  CacheGroupSummary,
  "repoHash" | "repoPath" | "snapshotCount" | "lastAccessed" | "cleanupAt"
>;

export interface CacheStorePort {
  path: () => string;
  summary: () => ProviderCacheSummary;
  resetTimer: (repoHash: string) => number;
  resetAllTimers: () => number;
  evictRepository: (repoHash: string) => CacheEvictionResult;
  identity: (repoPath: string) => Promise<{ hash: string }>;
  onWrite: (listener: (repoPath: string) => void) => () => void;
  setSuspended: (suspended: boolean) => void;
  cleanupInactive: () => number;
  tidy?: () => Promise<number>;
}
