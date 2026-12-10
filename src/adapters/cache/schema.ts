/**
 * The provider cache's file: its tables, the layout up to v0.23 kept beside them for an older codepulse, and moving a
 * row of that layout into the compact one.
 */
import type { Database } from "bun:sqlite";
import { encodeBody } from "./frames";

/** Makes the file's tables when it lacks them (once, under the write lock) and the view of both layouts' entries. */
export function prepareCacheSchema(db: Database): void {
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
      const currentVersion = db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version;
      if (currentVersion !== 0 && currentVersion !== 1 && currentVersion !== 2)
        throw new Error(`Unsupported provider cache schema version: ${currentVersion}`);
      // Unreleased v1 cache is disposable, so rebuild instead of migrating it.
      if (currentVersion === 1) db.exec("DROP TABLE snapshots;");
      // `snapshots` and `artifacts` are the layout up to v0.23, kept as they were: an older codepulse opening this
      // file reads and writes them, and this one reads what it finds there and moves it over (`tidyProviderCache`).
      // The version stays 2: an older codepulse refuses a newer one, and would have no cache at all.
      db.exec(`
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
}

/** An `entries e` row whose commit the old layout doesn't hold (where it does, that row is the newer). */
export const WITHOUT_LEGACY =
  "NOT EXISTS (SELECT 1 FROM snapshots s WHERE s.provider = e.provider AND s.repo_hash = e.repo_hash AND s.sha = e.sha)";

/** A row of the layout up to v0.23, with what it holds. */
export interface LegacyRow {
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
export function adoptLegacy(db: Database, row: LegacyRow): void {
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
export function adoptLegacyKey(db: Database, provider: string, hash: string, sha: string): void {
  const row = db
    .query<LegacyRow, [string, string, string]>(
      "SELECT * FROM snapshots WHERE provider = ? AND repo_hash = ? AND sha = ?",
    )
    .get(provider, hash, sha);
  if (row) adoptLegacy(db, row);
}
