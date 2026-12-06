import type { Database } from "bun:sqlite";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  CACHE_INACTIVITY_MS,
  type CacheEvictionResult,
  type CacheGroupSummary,
  type ProviderCacheSummary,
} from "../../core/cache-store";
import { DEFAULT_PROVIDER_CACHE_ROOT, type ProviderCacheRegistry, providerCacheRegistry } from "./sha-sqlite-cache";

function fileSize(path: string): number {
  try {
    return statSync(path).size;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return 0;
    throw error;
  }
}

function assertRepositoryHash(hash: string): string {
  if (typeof hash !== "string" || !/^[0-9a-f]{64}$/i.test(hash))
    throw new Error("Cache operation requires a repository hash.");
  return hash.toLowerCase();
}

function assertTimestamp(now: number): void {
  if (!Number.isSafeInteger(now) || now < 0 || now + CACHE_INACTIVITY_MS > 8_640_000_000_000_000)
    throw new Error("Cache operation requires a valid timestamp.");
}

/**
 * Each entry's sizes, whichever layout holds it: the new one keeps them beside the entry (nothing large is read), the
 * old one's rows not yet moved over are measured.
 */
const ENTRY_SIZES = `
  SELECT e.provider, e.repo_hash, e.repo_path, e.accessed_at, e.cleanup_reset_at, e.body_bytes AS payload_bytes,
    (SELECT COUNT(*) FROM entry_logs l WHERE l.entry_id = e.id) AS artifact_count,
    (SELECT COALESCE(SUM(l.bytes), 0) FROM entry_logs l WHERE l.entry_id = e.id) AS artifact_bytes,
    (SELECT COUNT(*) FROM entry_logs l WHERE l.entry_id = e.id) AS log_count,
    (SELECT COALESCE(SUM(l.bytes), 0) FROM entry_logs l WHERE l.entry_id = e.id) AS log_bytes
  FROM entries e
  UNION ALL
  SELECT s.provider, s.repo_hash, s.repo_path, s.accessed_at, s.cleanup_reset_at,
    length(CAST(s.payload AS BLOB)),
    (SELECT COUNT(*) FROM artifacts a WHERE a.snapshot_id = s.id),
    (SELECT COALESCE(SUM(length(CAST(a.content AS BLOB))), 0) FROM artifacts a WHERE a.snapshot_id = s.id),
    (SELECT COUNT(*) FROM artifacts a WHERE a.snapshot_id = s.id AND a.kind = 'log'),
    (SELECT COALESCE(SUM(length(CAST(a.content AS BLOB))), 0) FROM artifacts a
      WHERE a.snapshot_id = s.id AND a.kind = 'log')
  FROM snapshots s
  WHERE NOT EXISTS (
    SELECT 1 FROM entries e WHERE e.provider = s.provider AND e.repo_hash = s.repo_hash AND e.sha = s.sha
  )`;

export function getProviderCacheSummary(
  root = DEFAULT_PROVIDER_CACHE_ROOT,
  registry: ProviderCacheRegistry = providerCacheRegistry,
): ProviderCacheSummary {
  const path = join(resolve(root), "cache.sqlite");
  const groups = existsSync(path)
    ? registry
        .database(root)
        .query<CacheGroupSummary, [number]>(`
    WITH sizes AS (${ENTRY_SIZES}), repository_activity AS (
      SELECT repo_hash, MAX(MAX(accessed_at, cleanup_reset_at)) AS latest
      FROM sizes GROUP BY repo_hash
    )
    SELECT s.provider, s.repo_hash AS repoHash, MAX(s.repo_path) AS repoPath,
      COUNT(*) AS snapshotCount, SUM(s.payload_bytes) AS payloadBytes,
      SUM(s.artifact_count) AS artifactCount, SUM(s.artifact_bytes) AS artifactBytes,
      SUM(s.log_count) AS logCount, SUM(s.log_bytes) AS logBytes,
      MAX(s.accessed_at) AS lastAccessed, r.latest + ? AS cleanupAt
    FROM sizes s JOIN repository_activity r ON r.repo_hash = s.repo_hash
    GROUP BY s.repo_hash, s.provider
    ORDER BY lastAccessed ASC, repoPath, s.provider
  `)
        .all(CACHE_INACTIVITY_MS)
    : [];
  return {
    path,
    databaseBytes: fileSize(path),
    journalBytes: fileSize(`${path}-wal`) + fileSize(`${path}-shm`),
    groups,
  };
}

export function resetRepositoryCacheTimer(
  repoHash: string,
  root = DEFAULT_PROVIDER_CACHE_ROOT,
  now = Date.now(),
  registry: ProviderCacheRegistry = providerCacheRegistry,
): number {
  const hash = assertRepositoryHash(repoHash);
  assertTimestamp(now);
  if (!existsSync(join(resolve(root), "cache.sqlite"))) return 0;
  const db = registry.database(root);
  return db
    .transaction(() => {
      const changes =
        db.query("UPDATE entries SET cleanup_reset_at = ? WHERE repo_hash = ?").run(now, hash).changes +
        db.query("UPDATE snapshots SET cleanup_reset_at = ? WHERE repo_hash = ?").run(now, hash).changes;
      return changes > 0 ? 1 : 0;
    })
    .immediate();
}

export function resetAllCacheTimers(
  root = DEFAULT_PROVIDER_CACHE_ROOT,
  now = Date.now(),
  registry: ProviderCacheRegistry = providerCacheRegistry,
): number {
  assertTimestamp(now);
  if (!existsSync(join(resolve(root), "cache.sqlite"))) return 0;
  const db = registry.database(root);
  return db
    .transaction(() => {
      const count =
        db.query<{ count: number }, []>("SELECT COUNT(DISTINCT repo_hash) AS count FROM cache_rows").get()?.count ?? 0;
      db.query("UPDATE entries SET cleanup_reset_at = ?").run(now);
      db.query("UPDATE snapshots SET cleanup_reset_at = ?").run(now);
      return count;
    })
    .immediate();
}

/**
 * How many entries and logs match, in both layouts: `where` names an entry's columns (no log table has them), its `?`s
 * are `params`.
 */
function countEntries(db: Database, where: string, params: string[]): CacheEvictionResult {
  const query = <R>(sql: string) => db.query<R, string[]>(sql).get(...params);
  const count = (sql: string) => query<{ count: number }>(sql)?.count ?? 0;
  return {
    snapshotCount: count(`SELECT COUNT(*) AS count FROM cache_rows WHERE ${where}`),
    artifactCount:
      count(`SELECT COUNT(*) AS count FROM entry_logs l JOIN entries e ON e.id = l.entry_id WHERE ${where}`) +
      count(`SELECT COUNT(*) AS count FROM artifacts a JOIN snapshots s ON s.id = a.snapshot_id
        WHERE ${where}
        AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.provider = s.provider AND e.repo_hash = s.repo_hash
          AND e.sha = s.sha)`),
  };
}

export function evictProviderCache(
  repoHash: string,
  provider: string,
  root = DEFAULT_PROVIDER_CACHE_ROOT,
  registry: ProviderCacheRegistry = providerCacheRegistry,
): CacheEvictionResult {
  const hash = assertRepositoryHash(repoHash);
  if (typeof provider !== "string" || !provider) throw new Error("Cache eviction requires a provider ID.");
  if (!existsSync(join(resolve(root), "cache.sqlite"))) return { snapshotCount: 0, artifactCount: 0 };
  const db = registry.database(root);
  const result = db
    .transaction(() => {
      const counts = countEntries(db, "repo_hash = ? AND provider = ?", [hash, provider]);
      db.query("DELETE FROM entries WHERE repo_hash = ? AND provider = ?").run(hash, provider);
      db.query("DELETE FROM snapshots WHERE repo_hash = ? AND provider = ?").run(hash, provider);
      return counts;
    })
    .immediate();
  registry.invalidateWrites(root);
  return result;
}

export function evictRepositoryCache(
  repoHash: string,
  root = DEFAULT_PROVIDER_CACHE_ROOT,
  registry: ProviderCacheRegistry = providerCacheRegistry,
): CacheEvictionResult {
  const hash = assertRepositoryHash(repoHash);
  if (!existsSync(join(resolve(root), "cache.sqlite"))) return { snapshotCount: 0, artifactCount: 0 };
  const db = registry.database(root);
  const result = db
    .transaction(() => {
      const counts = countEntries(db, "repo_hash = ?", [hash]);
      db.query("DELETE FROM entries WHERE repo_hash = ?").run(hash);
      db.query("DELETE FROM snapshots WHERE repo_hash = ?").run(hash);
      return counts;
    })
    .immediate();
  registry.invalidateWrites(root);
  return result;
}

export function cleanupInactiveProviderCaches(
  root = DEFAULT_PROVIDER_CACHE_ROOT,
  now = Date.now(),
  registry: ProviderCacheRegistry = providerCacheRegistry,
): number {
  assertTimestamp(now);
  if (!existsSync(join(resolve(root), "cache.sqlite"))) return 0;
  const db = registry.database(root);
  const cutoff = now - CACHE_INACTIVITY_MS;
  const count = db
    .transaction(() => {
      const expired = db
        .query<{ repo_hash: string }, [number]>(`
      SELECT repo_hash FROM cache_rows GROUP BY repo_hash
      HAVING MAX(MAX(accessed_at, cleanup_reset_at)) <= ?
    `)
        .all(cutoff)
        .map(row => row.repo_hash);
      const fromEntries = db.query("DELETE FROM entries WHERE repo_hash = ?");
      const fromSnapshots = db.query("DELETE FROM snapshots WHERE repo_hash = ?");
      for (const hash of expired) {
        fromEntries.run(hash);
        fromSnapshots.run(hash);
      }
      return expired.length;
    })
    .immediate();
  if (count > 0) registry.invalidateWrites(root);
  return count;
}
