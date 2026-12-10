import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { addDebugEvent, redactDebugValue } from "../../core/debug-events";
import { monotonicNow, NEVER } from "../../core/monotonic";
import { DEFAULT_PROVIDER_CACHE_LIMIT } from "../../core/provider-settings";
import { storageRoot } from "../system/storage-path";
import { decodeBody, encodeBody, isForeignFrame } from "./frames";

/** An entry read counts as used again at most this often: eviction order an hour coarse, and reads write nothing. */
export const TOUCH_EVERY_MS = 60 * 60_000;

export const DEFAULT_PROVIDER_CACHE_ROOT = storageRoot("cache");
function isCacheBusy(error: unknown): boolean {
  return !!(
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string" &&
    (error.code.startsWith("SQLITE_BUSY") || error.code.startsWith("SQLITE_LOCKED"))
  );
}

/**
 * The open cache databases (one connection per folder) and what belongs to each: a folder that couldn't open, a busy
 * one's pause, the cache screen's suspension, the write epochs that drop writes started before an eviction, and the
 * listeners told about each write. The terminal app uses `providerCacheRegistry`, the process's; a host with several
 * apps (a web host) can give each its own.
 */
export class ProviderCacheRegistry {
  private readonly databases = new Map<string, Database>();
  private readonly unavailableRoots = new Set<string>();
  private readonly reportedErrors = new Map<string, string>();
  private readonly writesBlockedUntil = new Map<string, number>();
  private readonly suspendedRoots = new Set<string>();
  private readonly writeEpochs = new Map<string, number>();
  private readonly providerVersions = new Map<string, number>();
  private readonly writeListeners = new Set<(repoPath: string) => void>();

  /**
   * Calls `listener` with the repository after each snapshot a provider writes, so a view built from the caches (the
   * dashboard) can read them again. Returns the function that stops it.
   */
  onWrite(listener: (repoPath: string) => void): () => void {
    this.writeListeners.add(listener);
    return () => this.writeListeners.delete(listener);
  }

  notifyWrite(repoPath: string): void {
    for (const listener of this.writeListeners) listener(repoPath);
  }

  /** Writes started before now are dropped (an eviction or reset ran meanwhile). */
  invalidateWrites(root = DEFAULT_PROVIDER_CACHE_ROOT): void {
    const directory = resolve(root);
    this.writeEpochs.set(directory, (this.writeEpochs.get(directory) ?? 0) + 1);
  }

  /** While the cache screen shows, nothing writes. */
  setSuspended(suspended: boolean, root = DEFAULT_PROVIDER_CACHE_ROOT): void {
    const directory = resolve(root);
    if (suspended && !this.suspendedRoots.has(directory)) {
      this.invalidateWrites(directory);
      this.suspendedRoots.add(directory);
    } else if (!suspended) this.suspendedRoots.delete(directory);
  }

  writeEpoch(root: string): number {
    return this.writeEpochs.get(root) ?? 0;
  }

  providerVersion(root: string, provider: string): number {
    return this.providerVersions.get(`${root}\0${provider}`) ?? 0;
  }

  bumpProvider(root: string, provider: string): void {
    const key = `${root}\0${provider}`;
    this.providerVersions.set(key, (this.providerVersions.get(key) ?? 0) + 1);
  }

  /** A write that started at `epoch` may go ahead: not suspended, not invalidated since, not paused after a busy one. */
  canWrite(root: string, epoch: number): boolean {
    return (
      !this.suspendedRoots.has(root) &&
      epoch === this.writeEpoch(root) &&
      monotonicNow() >= (this.writesBlockedUntil.get(root) ?? NEVER)
    );
  }

  /** Puts a cache error in Debug once; a busy database pauses writes for a second. */
  reportError(root: string, error: unknown): void {
    if (isCacheBusy(error)) this.writesBlockedUntil.set(root, monotonicNow() + 1_000);
    const message = redactDebugValue(error instanceof Error ? error.message : String(error));
    if (this.reportedErrors.get(root) === message) return;
    this.reportedErrors.set(root, message);
    addDebugEvent({ source: "error", status: "error", message: `Provider cache: ${message}` });
  }

  database(root = DEFAULT_PROVIDER_CACHE_ROOT): Database {
    const directory = resolve(root);
    const cached = this.databases.get(directory);
    if (cached) return cached;
    if (this.unavailableRoots.has(directory)) throw new Error("Provider cache unavailable for this session.");
    if (monotonicNow() < (this.writesBlockedUntil.get(directory) ?? NEVER))
      throw new Error("Provider cache temporarily busy.");
    let db: Database | undefined;
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const path = join(directory, "cache.sqlite");
      closeSync(openSync(path, "a", 0o600));
      if (process.platform !== "win32") chmodSync(path, 0o600);
      db = new Database(path, { strict: true });
      db.exec("PRAGMA busy_timeout = 100; PRAGMA foreign_keys = ON;");
      const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version;
      if (version !== 0 && version !== 1 && version !== 2)
        throw new Error(`Unsupported provider cache schema version: ${version}`);
      // A new file gives the pages its deletes free back a few at a time (`tidyProviderCache`); an older one changes
      // over with its one VACUUM there. It takes effect only before the first table.
      if (version === 0) db.exec("PRAGMA auto_vacuum = INCREMENTAL;");
      // Skip the write-lock DDL transaction when the current v2 compact schema and WAL mode are already in place.
      const hasCurrentSchema =
        version === 2 &&
        db
          .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'entry_logs'")
          .get() !== null;
      const journalMode = hasCurrentSchema
        ? db.query<{ journal_mode: string }, []>("PRAGMA journal_mode").get()?.journal_mode
        : null;
      if (journalMode !== "wal") db.exec("PRAGMA journal_mode = WAL;");
      // The log of writes not yet in the file is cut back to 4 MB once written in (it kept the size of the largest
      // write, 5 MB for one Snyk result).
      db.exec("PRAGMA journal_size_limit = 4194304;");
      if (!hasCurrentSchema) {
        db.transaction(() => {
          const currentVersion = db?.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version;
          if (currentVersion !== 0 && currentVersion !== 1 && currentVersion !== 2)
            throw new Error(`Unsupported provider cache schema version: ${currentVersion}`);
          // Unreleased v1 cache is disposable, so rebuild instead of migrating it.
          if (currentVersion === 1) db?.exec("DROP TABLE snapshots;");
          // `snapshots` and `artifacts` are the layout up to v0.23, kept as they were: an older codepulse opening this
          // file reads and writes them, and this one reads what it finds there and moves it over (`tidyProviderCache`).
          // The version stays 2: an older codepulse refuses a newer one, and would have no cache at all.
          db?.exec(`
            CREATE TABLE IF NOT EXISTS snapshots (
              id INTEGER PRIMARY KEY,
              provider TEXT NOT NULL,
              repo_hash TEXT NOT NULL,
              repo_path TEXT NOT NULL,
              sha TEXT NOT NULL,
              payload TEXT NOT NULL CHECK (json_valid(payload)),
              accessed_at INTEGER NOT NULL,
              cleanup_reset_at INTEGER NOT NULL DEFAULT 0,
              UNIQUE (provider, repo_hash, sha)
            );
            CREATE TABLE IF NOT EXISTS artifacts (
              snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
              kind TEXT NOT NULL,
              artifact_key TEXT NOT NULL,
              content TEXT NOT NULL CHECK (kind != 'json' OR json_valid(content)),
              PRIMARY KEY (snapshot_id, kind, artifact_key)
            );
            CREATE TABLE IF NOT EXISTS entries (
              id INTEGER PRIMARY KEY,
              provider TEXT NOT NULL,
              repo_hash TEXT NOT NULL,
              repo_path TEXT NOT NULL,
              sha TEXT NOT NULL,
              accessed_at INTEGER NOT NULL,
              cleanup_reset_at INTEGER NOT NULL DEFAULT 0,
              summary TEXT,
              body_bytes INTEGER NOT NULL,
              UNIQUE (provider, repo_hash, sha)
            );
            CREATE INDEX IF NOT EXISTS entries_by_use ON entries (provider, repo_hash, accessed_at DESC, sha DESC);
            CREATE TABLE IF NOT EXISTS entry_bodies (
              entry_id INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
              body BLOB NOT NULL
            );
            CREATE TABLE IF NOT EXISTS entry_logs (
              entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
              log_key TEXT NOT NULL,
              bytes INTEGER NOT NULL,
              body BLOB NOT NULL,
              PRIMARY KEY (entry_id, log_key)
            );
            PRAGMA user_version = 2;
          `);
        }).immediate();
      }
      // Every entry, whichever layout holds it: the old one's not yet moved over, and the new one's. Where both have a
      // commit, the old one's: this version moves a commit's old row over whenever it writes the commit, so an old row
      // beside a new one was written later, by an older codepulse. Per connection, so nothing an older codepulse would
      // meet is kept in the file.
      db.exec(`
        CREATE TEMP VIEW IF NOT EXISTS cache_rows AS
          SELECT e.id, 0 AS legacy, e.provider, e.repo_hash, e.repo_path, e.sha, e.accessed_at, e.cleanup_reset_at
          FROM main.entries e
          WHERE NOT EXISTS (
            SELECT 1 FROM main.snapshots s WHERE s.provider = e.provider AND s.repo_hash = e.repo_hash AND s.sha = e.sha
          )
          UNION ALL
          SELECT id, 1, provider, repo_hash, repo_path, sha, accessed_at, cleanup_reset_at FROM main.snapshots;
      `);
      this.databases.set(directory, db);
      return db;
    } catch (error) {
      db?.close();
      if (!isCacheBusy(error)) this.unavailableRoots.add(directory);
      this.reportError(directory, error);
      throw error;
    }
  }

  /** Closes a folder's database (or every one) and forgets what belonged to it. */
  close(root?: string): void {
    const roots =
      root === undefined
        ? [
            ...new Set([
              ...this.databases.keys(),
              ...this.unavailableRoots,
              ...this.writesBlockedUntil.keys(),
              ...this.writeEpochs.keys(),
              ...this.suspendedRoots,
            ]),
          ]
        : [resolve(root)];
    for (const directory of roots) {
      this.databases.get(directory)?.close();
      this.databases.delete(directory);
      this.unavailableRoots.delete(directory);
      this.reportedErrors.delete(directory);
      this.writesBlockedUntil.delete(directory);
      this.suspendedRoots.delete(directory);
      this.writeEpochs.delete(directory);
      for (const key of this.providerVersions.keys())
        if (key.startsWith(`${directory}\0`)) this.providerVersions.delete(key);
    }
  }
}

/** The process's cache registry. */
export const providerCacheRegistry = new ProviderCacheRegistry();

/** Where a cache lives: its folder, and the registry that holds its database (the process's unless a host gives its own). */
export interface CacheLocation {
  root?: string;
  registry?: ProviderCacheRegistry;
}

/** See ProviderCacheRegistry.onWrite. */
export const onProviderCacheWrite = (listener: (repoPath: string) => void): (() => void) =>
  providerCacheRegistry.onWrite(listener);
export const setProviderCacheSuspended = (suspended: boolean, root?: string): void =>
  providerCacheRegistry.setSuspended(suspended, root);
export const providerCacheDatabase = (root?: string): Database => providerCacheRegistry.database(root);
export const closeProviderCaches = (root?: string): void => providerCacheRegistry.close(root);

export async function repositoryIdentity(repoPath: string): Promise<{ hash: string; path: string }> {
  let path = resolve(repoPath);
  try {
    path = await realpath(path);
  } catch {}
  return { path, hash: createHash("sha256").update(path).digest("hex") };
}

export function assertExactSha(sha: string): string {
  if (!/^[0-9a-f]{40,64}$/i.test(sha)) throw new Error("Provider cache requires an exact commit SHA.");
  return sha.toLowerCase();
}

export { mergeById } from "../../core/merge-by-id";

/**
 * Merge each SHA's terminal results into its cached snapshot, then apply the count limit once.
 * Stops writing as soon as `isCurrent` turns false (repository switch, provider reset).
 */
export async function persistMergedSnapshots<T extends { sha: string }, I>(
  disk: ShaSqliteCache<T>,
  repoPath: string,
  shas: readonly string[],
  isCurrent: () => boolean,
  incomingFor: (sha: string) => I[],
  merge: (sha: string, existing: T | null, incoming: I[]) => T,
): Promise<void> {
  if (!isCurrent()) return;
  const items = shas.map(sha => ({ sha, incoming: incomingFor(sha) })).filter(item => item.incoming.length > 0);
  if (items.length === 0) return;
  await disk.mergeMany(repoPath, items, merge, isCurrent);
}

/** A merge that made an entry the cache can't keep: a programming error, not a cache failure, so it is thrown. */
class InvalidEntryError extends Error {}

/** An `entries e` row whose commit the old layout doesn't hold (where it does, that row is the newer). */
const WITHOUT_LEGACY =
  "NOT EXISTS (SELECT 1 FROM snapshots s WHERE s.provider = e.provider AND s.repo_hash = e.repo_hash AND s.sha = e.sha)";

const bySha = (a: { sha: string }, b: { sha: string }) => (a.sha < b.sha ? -1 : a.sha > b.sha ? 1 : 0);

/** A row of the layout up to v0.23, with what it holds. */
interface LegacyRow {
  id: number;
  provider: string;
  repo_hash: string;
  repo_path: string;
  sha: string;
  payload: string;
  accessed_at: number;
  cleanup_reset_at: number;
}

/**
 * Moves a row of the old layout, its logs with it, into the new one (compressed). Where the new layout has the commit
 * too, the old row is the newer (see `cache_rows`): it replaces the entry, its logs replace those of the same key, and
 * the entry's other logs stay. Runs inside the caller's transaction.
 */
function adoptLegacy(db: Database, row: LegacyRow): void {
  const body = encodeBody(row.payload);
  const entry = db
    .query<{ id: number }, [string, string, string, string, number, number, number]>(`
      INSERT INTO entries (provider, repo_hash, repo_path, sha, accessed_at, cleanup_reset_at, body_bytes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (provider, repo_hash, sha) DO UPDATE SET
        repo_path = excluded.repo_path, accessed_at = MAX(accessed_at, excluded.accessed_at),
        cleanup_reset_at = MAX(cleanup_reset_at, excluded.cleanup_reset_at), summary = NULL,
        body_bytes = excluded.body_bytes
      RETURNING id`)
    .get(row.provider, row.repo_hash, row.repo_path, row.sha, row.accessed_at, row.cleanup_reset_at, body.length);
  if (entry) {
    db.query(
      "INSERT INTO entry_bodies (entry_id, body) VALUES (?, ?) ON CONFLICT (entry_id) DO UPDATE SET body = excluded.body",
    ).run(entry.id, body);
    const logs = db
      .query<{ artifact_key: string; content: string }, [number]>(
        "SELECT artifact_key, content FROM artifacts WHERE snapshot_id = ? AND kind = 'log'",
      )
      .all(row.id);
    const insertLog = db.query(`
      INSERT INTO entry_logs (entry_id, log_key, bytes, body) VALUES (?, ?, ?, ?)
      ON CONFLICT (entry_id, log_key) DO UPDATE SET bytes = excluded.bytes, body = excluded.body`);
    for (const log of logs) {
      const frame = encodeBody(log.content);
      insertLog.run(entry.id, log.artifact_key, frame.length, frame);
    }
  }
  db.query("DELETE FROM snapshots WHERE id = ?").run(row.id);
}

/** The old layout's row of one commit, moved over (see adoptLegacy). Inside the caller's transaction. */
function adoptLegacyKey(db: Database, provider: string, hash: string, sha: string): void {
  const row = db
    .query<LegacyRow, [string, string, string]>(
      "SELECT * FROM snapshots WHERE provider = ? AND repo_hash = ? AND sha = ?",
    )
    .get(provider, hash, sha);
  if (row) adoptLegacy(db, row);
}

/**
 * What `tidyProviderCache` moves in one transaction: up to 8 old rows, fewer when they are large (a Snyk scan can be
 * 4 MB), so the write lock is held a few milliseconds at a time.
 */
const TIDY_SLICE_ROWS = 8;
const TIDY_SLICE_BYTES = 1024 * 1024;
/** Free pages worth giving back: over 1 MB, and over a quarter of the file. */
const TIDY_FREE_BYTES = 1024 * 1024;
/** Free pages given back at a time, with a pause between. */
const TIDY_VACUUM_PAGES = 256;

/**
 * Moves the rows an older codepulse wrote into the compact layout, a few at a time with a pause between (the app runs it
 * after its first frame), then gives the file's free space back: once with a VACUUM, which also turns on giving it back
 * a few pages at a time, and after that so. A user's 56 MB cache came to 5.9 MB. It stops when the cache is suspended
 * (the cache screen), when another codepulse holds the write lock, or when there is no cache file; the next start goes
 * on from there. Returns how many rows it moved.
 */
export async function tidyProviderCache(
  root = DEFAULT_PROVIDER_CACHE_ROOT,
  registry: ProviderCacheRegistry = providerCacheRegistry,
  pause: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 0)),
): Promise<number> {
  const directory = resolve(root);
  // Nothing to tidy: no cache is made for it.
  if (!existsSync(join(directory, "cache.sqlite"))) return 0;
  let moved = 0;
  const mayWrite = () => registry.canWrite(directory, registry.writeEpoch(directory));
  try {
    for (;;) {
      if (!mayWrite()) return moved;
      const db = registry.database(directory);
      // Read under the write lock: a row another codepulse changes meanwhile is moved as it is now.
      const count = db
        .transaction(() => {
          const sizes = db
            .query<{ id: number; bytes: number }, [number]>(
              "SELECT id, length(CAST(payload AS BLOB)) AS bytes FROM snapshots ORDER BY id LIMIT ?",
            )
            .all(TIDY_SLICE_ROWS);
          let bytes = 0;
          const slice = sizes.filter((row, index) => {
            bytes += row.bytes;
            return index === 0 || bytes <= TIDY_SLICE_BYTES;
          });
          const select = db.query<LegacyRow, [number]>("SELECT * FROM snapshots WHERE id = ?");
          for (const { id } of slice) {
            const row = select.get(id);
            if (row) adoptLegacy(db, row);
          }
          return slice.length;
        })
        .immediate();
      if (count === 0) break;
      moved += count;
      await pause();
    }
    const pragma = (name: string) =>
      registry.database(directory).query<Record<string, number>, []>(`PRAGMA ${name}`).get()?.[name] ?? 0;
    const free = pragma("freelist_count");
    if (!mayWrite() || free * pragma("page_size") < TIDY_FREE_BYTES || free * 4 < pragma("page_count")) return moved;
    if (pragma("auto_vacuum") !== 2) {
      registry.database(directory).exec("PRAGMA auto_vacuum = INCREMENTAL; VACUUM;");
      return moved;
    }
    while (pragma("freelist_count") > 0 && mayWrite()) {
      registry.database(directory).exec(`PRAGMA incremental_vacuum(${TIDY_VACUUM_PAGES});`);
      await pause();
    }
  } catch (error) {
    // Another codepulse writing: tried again next start, without pausing this one's own writes.
    if (!isCacheBusy(error)) registry.reportError(directory, error);
  }
  return moved;
}

export interface ShaSqliteCacheOptions<T, S = never> {
  provider: string;
  root?: string;
  /** How many commits it keeps per repository: a provider passes its setting, a test a small number. */
  maxEntries?: number;
  isEntry: (value: unknown) => value is T;
  invalidMessage: string;
  /** The open databases and their state: the process's unless a host gives its own. */
  registry?: ProviderCacheRegistry;
  /**
   * What `peekSummaries` lists of each entry, kept beside it: a few fields where the whole entry is large (a Snyk
   * result is up to 4 MB, its counts a few bytes).
   */
  summary?: { of: (entry: T) => S; is: (value: unknown) => value is S };
}

/** An entry as stored: in which layout, its id there, when it was last used, and its body (the old layout's JSON). */
interface Located {
  id: number;
  legacy: boolean;
  accessedAt: number;
  stored: Uint8Array | string | null;
}

/** The JSON an entry holds (null when damaged). */
const textOf = (located: Located) => (typeof located.stored === "string" ? located.stored : decodeBody(located.stored));

/** Whether two entries as stored are the same bytes (both absent included). */
function sameStored(a: Located | null, b: Located | null): boolean {
  if (a === null || b === null) return a === b;
  if (typeof a.stored === "string" || typeof b.stored === "string") return a.stored === b.stored;
  if (a.stored === null || b.stored === null) return a.stored === b.stored;
  return a.stored.length === b.stored.length && Buffer.compare(a.stored, b.stored) === 0;
}

/** An entry as found: in which layout, its id there, when it was last used, and its JSON (null when damaged). */
interface Found {
  id: number;
  legacy: boolean;
  accessedAt: number;
  text: string | null;
  /** The new layout's stored body, as read: a delete of a damaged one leaves one written meanwhile alone. */
  body?: Uint8Array;
}

export class ShaSqliteCache<T extends { sha: string }, S = never> {
  readonly root: string;
  readonly provider: string;
  readonly maxEntries: number;
  private readonly isEntry: (value: unknown) => value is T;
  private readonly invalidMessage: string;
  private readonly registry: ProviderCacheRegistry;
  private readonly summary?: { of: (entry: T) => S; is: (value: unknown) => value is S };
  private readonly peekCache = new Map<
    string,
    { db: Database; dataVersion: number; epoch: number; provVer: number; entries: T[] }
  >();

  constructor(options: ShaSqliteCacheOptions<T, S>) {
    if (typeof options.provider !== "string" || !options.provider) throw new Error("Provider cache ID is required.");
    this.root = resolve(options.root ?? DEFAULT_PROVIDER_CACHE_ROOT);
    this.provider = options.provider;
    this.maxEntries = options.maxEntries ?? DEFAULT_PROVIDER_CACHE_LIMIT;
    this.isEntry = options.isEntry;
    this.invalidMessage = options.invalidMessage;
    this.registry = options.registry ?? providerCacheRegistry;
    this.summary = options.summary;
  }

  async list(repoPath: string): Promise<string[]> {
    const { hash } = await repositoryIdentity(repoPath);
    try {
      return this.registry
        .database(this.root)
        .query<{ sha: string }, [string, string]>("SELECT sha FROM cache_rows WHERE provider = ? AND repo_hash = ?")
        .all(this.provider, hash)
        .map(row => row.sha);
    } catch (error) {
      this.registry.reportError(this.root, error);
      return [];
    }
  }

  /** The entry a text holds, when it is one of this commit's. */
  private parse(text: string | null, sha: string): T | null {
    if (text === null) return null;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return null;
    }
    return this.isEntry(value) && value.sha.toLowerCase() === sha ? value : null;
  }

  /**
   * One commit's entry as stored, its body not decoded: the old layout's row when there is one (it is the newer, see
   * `cache_rows`), else the new layout's.
   */
  private locate(db: Database, hash: string, sha: string): Located | null {
    const legacy = db
      .query<{ id: number; accessed_at: number; payload: string }, [string, string, string]>(
        "SELECT id, accessed_at, payload FROM snapshots WHERE provider = ? AND repo_hash = ? AND sha = ?",
      )
      .get(this.provider, hash, sha);
    if (legacy) return { id: legacy.id, legacy: true, accessedAt: legacy.accessed_at, stored: legacy.payload };
    const row = db
      .query<{ id: number; accessed_at: number; body: Uint8Array | null }, [string, string, string]>(`
        SELECT e.id, e.accessed_at, b.body FROM entries e LEFT JOIN entry_bodies b ON b.entry_id = e.id
        WHERE e.provider = ? AND e.repo_hash = ? AND e.sha = ?`)
      .get(this.provider, hash, sha);
    return row ? { id: row.id, legacy: false, accessedAt: row.accessed_at, stored: row.body } : null;
  }

  /** One commit's entry, decoded (see `locate`). */
  private find(db: Database, hash: string, sha: string): Found | null {
    const located = this.locate(db, hash, sha);
    return (
      located && {
        ...located,
        text: textOf(located),
        body: located.legacy ? undefined : ((located.stored as Uint8Array | null) ?? undefined),
      }
    );
  }

  /** Removes an entry that can't be read, unless it was written again meanwhile. */
  private drop(db: Database, found: Found): void {
    if (found.legacy) db.query("DELETE FROM snapshots WHERE id = ? AND payload = ?").run(found.id, found.text ?? "");
    else
      db.query("DELETE FROM entries WHERE id = ? AND (SELECT body FROM entry_bodies WHERE entry_id = ?) IS ?").run(
        found.id,
        found.id,
        found.body ?? null,
      );
    this.registry.bumpProvider(this.root, this.provider);
  }

  /**
   * Every valid snapshot of one repository, in one query and without marking any as used, so showing the whole
   * cache does not change which snapshots are evicted first. Invalid rows are skipped (`read` deletes them).
   */
  async peekAll(repoPath: string): Promise<T[]> {
    const { hash } = await repositoryIdentity(repoPath);
    try {
      const db = this.registry.database(this.root);
      const dataVersion = db.query<{ data_version: number }, []>("PRAGMA data_version").get()?.data_version ?? 0;
      const epoch = this.registry.writeEpoch(this.root);
      const provVer = this.registry.providerVersion(this.root, this.provider);
      const cached = this.peekCache.get(hash);
      if (
        cached &&
        cached.db === db &&
        cached.dataVersion === dataVersion &&
        cached.epoch === epoch &&
        cached.provVer === provVer
      )
        return [...cached.entries];
      const held = db
        .query<{ sha: string; body: Uint8Array }, [string, string]>(`
          SELECT e.sha, b.body FROM entries e JOIN entry_bodies b ON b.entry_id = e.id
          WHERE e.provider = ? AND e.repo_hash = ? AND ${WITHOUT_LEGACY}`)
        .all(this.provider, hash)
        .map(row => ({ sha: row.sha, text: decodeBody(row.body) }));
      const entries = [...held, ...this.legacyRows(db, hash)]
        .sort(bySha)
        .flatMap(row => this.parse(row.text, row.sha) ?? []);
      if (this.peekCache.size >= 8 && !this.peekCache.has(hash)) {
        const oldest = this.peekCache.keys().next().value;
        if (oldest !== undefined) this.peekCache.delete(oldest);
      }
      this.peekCache.set(hash, { db, dataVersion, epoch, provVer, entries });
      return [...entries];
    } catch (error) {
      this.registry.reportError(this.root, error);
      return [];
    }
  }

  /** The old layout's rows of one repository (where the new one has the commit too, these are the newer). */
  private legacyRows(db: Database, hash: string): { id: number; sha: string; text: string }[] {
    return db
      .query<{ id: number; sha: string; text: string }, [string, string]>(
        "SELECT id, sha, payload AS text FROM snapshots WHERE provider = ? AND repo_hash = ?",
      )
      .all(this.provider, hash);
  }

  /**
   * Each entry's summary (see `summary` in the options), without reading the entries: a Dashboard of 200 Snyk results
   * read 65 MB for their counts. One without its summary yet (moved over from the old layout) is read once and gets it.
   * Like `peekAll`, it marks none as used.
   */
  async peekSummaries(repoPath: string): Promise<S[]> {
    const summary = this.summary;
    if (!summary) throw new Error(`The ${this.provider} cache keeps no summaries.`);
    const epoch = this.registry.writeEpoch(this.root);
    const { hash } = await repositoryIdentity(repoPath);
    try {
      const db = this.registry.database(this.root);
      const rows = db
        .query<{ id: number; sha: string; summary: string | null }, [string, string]>(
          `SELECT e.id, e.sha, e.summary FROM entries e WHERE e.provider = ? AND e.repo_hash = ? AND ${WITHOUT_LEGACY}`,
        )
        .all(this.provider, hash);
      const summaries: { sha: string; summary: S }[] = [];
      /** Summaries made here, written back for next time: each as read (its commit, old summary and body). */
      const filled: { id: number; sha: string; was: string | null; body: Uint8Array; text: string }[] = [];
      const ofEntry = (sha: string, text: string | null) => {
        const entry = this.parse(text, sha);
        return entry ? summary.of(entry) : null;
      };
      for (const row of rows) {
        let value: unknown = null;
        try {
          value = row.summary === null ? null : JSON.parse(row.summary);
        } catch {}
        if (summary.is(value)) {
          summaries.push({ sha: row.sha, summary: value });
          continue;
        }
        const body = db
          .query<{ body: Uint8Array }, [number]>("SELECT body FROM entry_bodies WHERE entry_id = ?")
          .get(row.id);
        const made = ofEntry(row.sha, decodeBody(body?.body));
        if (made === null || !body) continue;
        summaries.push({ sha: row.sha, summary: made });
        filled.push({ id: row.id, sha: row.sha, was: row.summary, body: body.body, text: JSON.stringify(made) });
      }
      for (const row of this.legacyRows(db, hash)) {
        const made = ofEntry(row.sha, row.text);
        if (made !== null) summaries.push({ sha: row.sha, summary: made });
      }
      if (filled.length > 0 && this.canWrite(epoch)) {
        try {
          // Only onto the entry it was made from: the same commit, summary and body as read (an id can be another
          // commit's by now, and a summary another version made is replaced).
          const update = db.query(`
            UPDATE entries SET summary = ? WHERE id = ? AND sha = ? AND summary IS ?
            AND (SELECT body FROM entry_bodies WHERE entry_id = ?) = ?`);
          db.transaction(() => {
            for (const item of filled) update.run(item.text, item.id, item.sha, item.was, item.id, item.body);
          }).immediate();
        } catch (error) {
          // Busy: it is made again next time.
          this.registry.reportError(this.root, error);
        }
      }
      return summaries.sort(bySha).map(item => item.summary);
    } catch (error) {
      this.registry.reportError(this.root, error);
      return [];
    }
  }

  /**
   * One commit's snapshot. A read marks it as used for eviction; `touch: false` only shows it, for commits that are
   * displayed but not worked with (cached history below a provider's fetch depth).
   */
  async read(repoPath: string, revision: string, options?: { touch?: boolean }): Promise<T | null> {
    const epoch = this.registry.writeEpoch(this.root);
    const sha = assertExactSha(revision);
    const { hash } = await repositoryIdentity(repoPath);
    try {
      const db = this.registry.database(this.root);
      const found = this.find(db, hash, sha);
      if (!found) return null;
      const value = this.parse(found.text, sha);
      if (value === null) {
        // A later codepulse's entry is left as it is.
        if (this.canWrite(epoch) && !isForeignFrame(found.body)) this.drop(db, found);
        return null;
      }
      if (options?.touch !== false) this.touch(db, found, epoch);
      return value;
    } catch (error) {
      this.registry.reportError(this.root, error);
      return null;
    }
  }

  /** The summary kept beside an entry (null without `summary` in the options). */
  private summaryText(entry: T): string | null {
    return this.summary ? JSON.stringify(this.summary.of(entry)) : null;
  }

  /**
   * Writes one commit's entry in the new layout (its old row, logs with it, moved over first). `accessedAt` null keeps
   * its place for eviction, and writes nothing when it isn't held. Inside the caller's transaction; whether it wrote.
   */
  private store(
    db: Database,
    item: { hash: string; path: string; sha: string; body: Uint8Array; summary: string | null },
    accessedAt: number | null,
    /** Whether the old layout may hold this commit (unknown, or found there). */
    adopt = true,
  ): boolean {
    if (adopt) adoptLegacyKey(db, this.provider, item.hash, item.sha);
    const entry =
      accessedAt === null
        ? db
            .query<{ id: number }, [string, string | null, number, string, string, string]>(`
              UPDATE entries SET repo_path = ?, summary = ?, body_bytes = ?
              WHERE provider = ? AND repo_hash = ? AND sha = ? RETURNING id`)
            .get(item.path, item.summary, item.body.length, this.provider, item.hash, item.sha)
        : db
            .query<{ id: number }, [string, string, string, string, number, string | null, number]>(`
              INSERT INTO entries (provider, repo_hash, repo_path, sha, accessed_at, summary, body_bytes)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT (provider, repo_hash, sha) DO UPDATE SET
                repo_path = excluded.repo_path, accessed_at = excluded.accessed_at, summary = excluded.summary,
                body_bytes = excluded.body_bytes
              RETURNING id`)
            .get(this.provider, item.hash, item.path, item.sha, accessedAt, item.summary, item.body.length);
    if (!entry) return false;
    db.query(
      "INSERT INTO entry_bodies (entry_id, body) VALUES (?, ?) ON CONFLICT (entry_id) DO UPDATE SET body = excluded.body",
    ).run(entry.id, item.body);
    return true;
  }

  async write(repoPath: string, entry: T, options?: { evict?: boolean }): Promise<void> {
    if (!this.isEntry(entry)) throw new Error(this.invalidMessage);
    const sha = assertExactSha(entry.sha);
    // Compressed before the write lock is taken.
    const body = encodeBody(JSON.stringify({ ...entry, sha }));
    const summary = this.summaryText(entry);
    const epoch = this.registry.writeEpoch(this.root);
    if (!this.canWrite(epoch)) return;
    const { hash, path } = await repositoryIdentity(repoPath);
    if (!this.canWrite(epoch)) return;
    try {
      const db = this.registry.database(this.root);
      db.transaction(() => {
        this.store(db, { hash, path, sha, body, summary }, Date.now());
        if (options?.evict !== false) this.evict(db, hash);
      }).immediate();
    } catch (error) {
      this.registry.reportError(this.root, error);
      return;
    }
    this.registry.bumpProvider(this.root, this.provider);
    this.registry.notifyWrite(repoPath);
  }

  /**
   * Merges each commit's new results into its entry, all in one transaction: an entry that comes out the same is not
   * written again, the count limit applies once, and listeners hear of it once, only when something was written.
   * Reading an entry to merge into doesn't count as using it; writing it does, unless `touch: false`: an entry only
   * shown keeps its place for eviction, and one the cache no longer has stays gone (writing it back would evict
   * another in its place). Returns how many entries it wrote.
   */
  async mergeMany<I>(
    repoPath: string,
    items: readonly { sha: string; incoming: readonly I[] }[],
    merge: (sha: string, existing: T | null, incoming: I[]) => T,
    isCurrent: () => boolean = () => true,
    options?: { touch?: boolean },
  ): Promise<number> {
    const epoch = this.registry.writeEpoch(this.root);
    if (items.length === 0 || !this.canWrite(epoch) || !isCurrent()) return 0;
    const { hash, path } = await repositoryIdentity(repoPath);
    if (!this.canWrite(epoch) || !isCurrent()) return 0;
    let written = 0;
    try {
      const db = this.registry.database(this.root);
      const now = Date.now();
      /** An item's entry merged with what the cache holds (`located`): null when there is nothing to write. */
      const mergedInto = (item: (typeof items)[number], located: Located | null) => {
        const sha = assertExactSha(item.sha);
        if (!located && options?.touch === false) return null;
        // A later codepulse's entry: merging into nothing would replace what it knows with less.
        if (located && typeof located.stored !== "string" && isForeignFrame(located.stored)) return null;
        const before = located ? textOf(located) : null;
        const existing = before === null ? null : this.parse(before, sha);
        const entry = merge(sha, existing, [...item.incoming]);
        if (!this.isEntry(entry)) throw new InvalidEntryError(this.invalidMessage);
        const text = JSON.stringify({ ...entry, sha });
        return before === text ? null : { sha, text, entry };
      };
      // Most merges change nothing (a refresh's finished runs): those ask for no lock at all. The others are merged and
      // compressed here, before the lock.
      const prepared = new Map<
        (typeof items)[number],
        { write: NonNullable<ReturnType<typeof mergedInto>>; body: Uint8Array; seen: Located | null }
      >();
      for (const item of items) {
        const seen = this.locate(db, hash, assertExactSha(item.sha));
        const write = mergedInto(item, seen);
        if (write) prepared.set(item, { write, body: encodeBody(write.text), seen });
      }
      if (prepared.size === 0) return 0;
      db.transaction(() => {
        for (const [item, ready] of prepared) {
          // Merged again under the lock when another codepulse wrote the entry meanwhile; else as merged before.
          const located = this.locate(db, hash, ready.write.sha);
          const unchanged = sameStored(located, ready.seen);
          const write = unchanged ? ready.write : mergedInto(item, located);
          if (!write) continue;
          const body = unchanged ? ready.body : encodeBody(write.text);
          const summary = this.summaryText(write.entry);
          const accessedAt = options?.touch === false ? null : now;
          if (this.store(db, { hash, path, sha: write.sha, body, summary }, accessedAt, located?.legacy === true))
            written++;
        }
        if (written > 0) this.evict(db, hash);
        // It reads, then writes what it read: taking the write lock first means another codepulse can't commit in
        // between. Deferred, that commit made this write fail at once, and the save was lost (634 of 641 with three
        // windows saving every few milliseconds).
      }).immediate();
    } catch (error) {
      if (error instanceof InvalidEntryError) throw new Error(error.message);
      this.registry.reportError(this.root, error);
      return 0;
    }
    if (written > 0) {
      this.registry.bumpProvider(this.root, this.provider);
      this.registry.notifyWrite(repoPath);
    }
    return written;
  }

  async evictForRepo(repoPath: string): Promise<void> {
    const epoch = this.registry.writeEpoch(this.root);
    if (!this.canWrite(epoch)) return;
    const { hash } = await repositoryIdentity(repoPath);
    if (!this.canWrite(epoch)) return;
    try {
      const db = this.registry.database(this.root);
      db.transaction(() => this.evict(db, hash)).immediate();
      this.registry.bumpProvider(this.root, this.provider);
    } catch (error) {
      this.registry.reportError(this.root, error);
    }
  }

  /** The commits past the limit go, least recently used first, from both layouts. */
  private evict(db: Database, hash: string): void {
    const doomed = db
      .query<{ sha: string }, [string, string, number]>(`
        SELECT sha FROM cache_rows WHERE provider = ? AND repo_hash = ?
        ORDER BY accessed_at DESC, sha DESC LIMIT -1 OFFSET ?`)
      .all(this.provider, hash, this.maxEntries);
    // The commit goes from both layouts: a copy left in the other would show again.
    const fromEntries = db.query("DELETE FROM entries WHERE provider = ? AND repo_hash = ? AND sha = ?");
    const fromSnapshots = db.query("DELETE FROM snapshots WHERE provider = ? AND repo_hash = ? AND sha = ?");
    for (const { sha } of doomed) {
      fromEntries.run(this.provider, hash, sha);
      fromSnapshots.run(this.provider, hash, sha);
    }
  }

  private canWrite(epoch: number): boolean {
    return this.registry.canWrite(this.root, epoch);
  }

  private touch(db: Database, found: Pick<Found, "id" | "legacy" | "accessedAt">, epoch: number): void {
    // Used within the hour: nothing to write, and no write lock asked for (another window may hold it).
    if (Date.now() - found.accessedAt < TOUCH_EVERY_MS) return;
    // One locked writer must not impose a busy wait on every snapshot in a hydration batch.
    if (!this.canWrite(epoch)) return;
    try {
      // At most once an hour: an entry read again soon keeps its place for eviction, and a read writes nothing (every
      // read was a write, 400 KB of WAL per provider per start).
      const now = Date.now();
      db.query(
        `UPDATE ${found.legacy ? "snapshots" : "entries"} SET accessed_at = ? WHERE id = ? AND accessed_at < ?`,
      ).run(now, found.id, now - TOUCH_EVERY_MS);
    } catch (error) {
      this.registry.reportError(this.root, error);
    }
  }

  async readLog(repoPath: string, revision: string, key: string): Promise<string | null> {
    const epoch = this.registry.writeEpoch(this.root);
    try {
      const sha = assertExactSha(revision);
      const { hash } = await repositoryIdentity(repoPath);
      const db = this.registry.database(this.root);
      // The old layout's log first: where both layouts hold the commit, its row is the newer. Its other logs are the
      // new layout's until it moves over (then they are one entry's).
      const legacy = db
        .query<{ id: number; content: string; accessed_at: number }, [string, string, string, string]>(`
          SELECT s.id, a.content, s.accessed_at FROM artifacts a JOIN snapshots s ON s.id = a.snapshot_id
          WHERE s.provider = ? AND s.repo_hash = ? AND s.sha = ? AND a.kind = 'log' AND a.artifact_key = ?`)
        .get(this.provider, hash, sha, key);
      if (legacy) {
        this.touch(db, { id: legacy.id, legacy: true, accessedAt: legacy.accessed_at }, epoch);
        return legacy.content;
      }
      const row = db
        .query<{ id: number; accessed_at: number; body: Uint8Array }, [string, string, string, string]>(`
          SELECT e.id, e.accessed_at, l.body FROM entries e JOIN entry_logs l ON l.entry_id = e.id AND l.log_key = ?
          WHERE e.provider = ? AND e.repo_hash = ? AND e.sha = ?`)
        .get(key, this.provider, hash, sha);
      const log = decodeBody(row?.body);
      if (!row || log === null) return null;
      this.touch(db, { id: row.id, legacy: false, accessedAt: row.accessed_at }, epoch);
      return log;
    } catch (error) {
      this.registry.reportError(this.root, error);
      return null;
    }
  }

  async writeLog(repoPath: string, revision: string, key: string, log: string): Promise<void> {
    const epoch = this.registry.writeEpoch(this.root);
    if (!log || !this.canWrite(epoch)) return;
    const sha = assertExactSha(revision);
    const body = encodeBody(log);
    const { hash } = await repositoryIdentity(repoPath);
    if (!this.canWrite(epoch)) return;
    try {
      const db = this.registry.database(this.root);
      db.transaction(() => {
        adoptLegacyKey(db, this.provider, hash, sha);
        // Resolve parent in the write itself, never retain IDs across a log download.
        const result = db
          .query(`
          INSERT INTO entry_logs (entry_id, log_key, bytes, body)
          SELECT id, ?, ?, ? FROM entries WHERE provider = ? AND repo_hash = ? AND sha = ?
          ON CONFLICT (entry_id, log_key) DO UPDATE SET bytes = excluded.bytes, body = excluded.body
        `)
          .run(key, body.length, body, this.provider, hash, sha);
        if (result.changes > 0)
          db.query("UPDATE entries SET accessed_at = ? WHERE provider = ? AND repo_hash = ? AND sha = ?").run(
            Date.now(),
            this.provider,
            hash,
            sha,
          );
      }).immediate();
    } catch (error) {
      this.registry.reportError(this.root, error);
    }
  }
}
