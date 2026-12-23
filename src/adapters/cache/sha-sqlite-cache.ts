import type { Database } from "bun:sqlite";
import { resolve } from "node:path";
import { DEFAULT_PROVIDER_CACHE_LIMIT } from "../../core/provider-settings";
import { decodeBody, encodeBody, isForeignFrame } from "./frames";
import {
  DEFAULT_PROVIDER_CACHE_ROOT,
  isCacheBusy,
  isCacheBusyRead,
  type ProviderCacheRegistry,
  providerCacheRegistry,
  repositoryIdentity,
} from "./registry";
import { adoptLegacyKey, WITHOUT_LEGACY } from "./schema";

// The cache's public face: where it lives and its registry are registry.ts's, tidying is tidy.ts's.
export {
  type CacheLocation,
  closeProviderCaches,
  DEFAULT_PROVIDER_CACHE_ROOT,
  onProviderCacheWrite,
  ProviderCacheRegistry,
  providerCacheDatabase,
  providerCacheRegistry,
  repositoryIdentity,
  setProviderCacheSuspended,
} from "./registry";
export { tidyProviderCache } from "./tidy";

/** An entry read counts as used again at most this often: eviction order an hour coarse, and reads write nothing. */
export const TOUCH_EVERY_MS = 60 * 60_000;
/** How many times a write waits out a busy database's pause before it is given up. */
const BUSY_ATTEMPTS = 3;
/** How long a read that met another codepulse's lock waits before it tries again, in milliseconds. */
const BUSY_READ_WAIT_MS = 100;
/** A write's try that met another codepulse's lock. */
const BUSY = Symbol("busy");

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

const bySha = (a: { sha: string }, b: { sha: string }) => (a.sha < b.sha ? -1 : a.sha > b.sha ? 1 : 0);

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
      return await this.waitingOutLocks(() =>
        this.registry
          .database(this.root)
          .query<{ sha: string }, [string, string]>("SELECT sha FROM cache_rows WHERE provider = ? AND repo_hash = ?")
          .all(this.provider, hash)
          .map(row => row.sha),
      );
    } catch (error) {
      this.registry.reportError(this.root, error);
      return [];
    }
  }

  /**
   * A read, tried again while another codepulse holds the file a moment (a few times at most, the first after a busy
   * open once its pause is over): none would read as an empty cache, and scanned commits show as not scanned.
   */
  private async waitingOutLocks<R>(read: () => R): Promise<R> {
    for (let attempt = 0, paused = false; ; attempt++) {
      try {
        return read();
      } catch (error) {
        const pause = this.registry.writePause(this.root);
        // A lock that outlasts the pause is no moment's: the read gives up. A few milliseconds left is a timer that
        // fired a moment early (Windows): waited out too.
        if (attempt >= BUSY_ATTEMPTS || !isCacheBusyRead(error) || (paused && pause > BUSY_READ_WAIT_MS)) throw error;
        paused ||= pause > 0;
        await new Promise(done => setTimeout(done, Math.max(BUSY_READ_WAIT_MS, pause)));
      }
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
  }

  /**
   * Every valid snapshot of one repository, in one query and without marking any as used, so showing the whole
   * cache does not change which snapshots are evicted first. Invalid rows are skipped (`read` deletes them). The
   * commits in `read` are read as `read` reads them (marked as used, deleted when invalid): a hydration reads its fetch
   * window and peeks the rest without decoding the window twice.
   */
  async peekAll(repoPath: string, options?: { read?: readonly string[] }): Promise<T[]> {
    const epoch = this.registry.writeEpoch(this.root);
    const read = new Set(options?.read?.map(assertExactSha));
    const { hash } = await repositoryIdentity(repoPath);
    try {
      return await this.waitingOutLocks(() => {
        const db = this.registry.database(this.root);
        // One read of both layouts: a row another window moves over meanwhile is in one of them, not in neither.
        const [held, legacy] = db.transaction(() => [
          db
            .query<{ id: number; sha: string; accessed_at: number; body: Uint8Array | null }, [string, string]>(`
            SELECT e.id, e.sha, e.accessed_at, b.body FROM entries e LEFT JOIN entry_bodies b ON b.entry_id = e.id
            WHERE e.provider = ? AND e.repo_hash = ? AND ${WITHOUT_LEGACY}`)
            .all(this.provider, hash)
            .map((row): Found & { sha: string } => ({
              id: row.id,
              legacy: false,
              sha: row.sha,
              accessedAt: row.accessed_at,
              text: decodeBody(row.body),
              body: row.body ?? undefined,
            })),
          this.legacyRows(db, hash).map((row): Found & { sha: string } => ({
            id: row.id,
            legacy: true,
            sha: row.sha,
            accessedAt: row.accessed_at,
            text: row.text,
          })),
        ])();
        // By commit, as the old layout's index gave them: events of one time keep their order.
        return [...held, ...legacy].sort(bySha).flatMap(row => {
          const value = this.parse(row.text, row.sha);
          if (!read.has(row.sha)) return value ?? [];
          if (value) this.touch(db, row, epoch);
          // A later codepulse's entry is left as it is (see `read`).
          else if (this.canWrite(epoch) && !isForeignFrame(row.body)) {
            try {
              this.drop(db, row);
            } catch (error) {
              // Another codepulse writing: deleted by a later read, and the other entries still show.
              this.registry.reportError(this.root, error);
            }
          }
          return value ?? [];
        });
      });
    } catch (error) {
      this.registry.reportError(this.root, error);
      return [];
    }
  }

  /** The old layout's rows of one repository (where the new one has the commit too, these are the newer). */
  private legacyRows(db: Database, hash: string): { id: number; sha: string; text: string; accessed_at: number }[] {
    return db
      .query<{ id: number; sha: string; text: string; accessed_at: number }, [string, string]>(
        "SELECT id, sha, accessed_at, payload AS text FROM snapshots WHERE provider = ? AND repo_hash = ?",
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
      const { db, rows, legacy } = await this.waitingOutLocks(() => {
        const db = this.registry.database(this.root);
        // One read of both layouts (see `peekAll`).
        return db.transaction(() => ({
          db,
          rows: db
            .query<{ id: number; sha: string; summary: string | null }, [string, string]>(
              `SELECT e.id, e.sha, e.summary FROM entries e WHERE e.provider = ? AND e.repo_hash = ? AND ${WITHOUT_LEGACY}`,
            )
            .all(this.provider, hash),
          legacy: this.legacyRows(db, hash),
        }))();
      });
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
      for (const row of legacy) {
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
      // Said, not taken for an empty cache: the caller asks again (the database busy a moment).
      this.registry.reportError(this.root, error);
      throw error;
    }
  }

  /**
   * One commit's snapshot. A read marks it as used for eviction; `touch: false` only shows it, for commits that are
   * displayed but not worked with (cached history below a provider's fetch depth). A read that fails reads as no
   * snapshot, unless `strict`: then it throws, for a caller that must not take it for one (it is reported either way).
   */
  async read(repoPath: string, revision: string, options?: { touch?: boolean; strict?: boolean }): Promise<T | null> {
    const epoch = this.registry.writeEpoch(this.root);
    const sha = assertExactSha(revision);
    const { hash } = await repositoryIdentity(repoPath);
    // Another codepulse holding the file a moment: waited out (a few times at most), as a write does. None would say
    // the commit has no entry, and a scanned one would show as not scanned until the provider starts over.
    try {
      return await this.waitingOutLocks(() => {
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
      });
    } catch (error) {
      this.registry.reportError(this.root, error);
      if (options?.strict) throw error;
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
    if (!this.mayWrite(epoch)) return;
    const { hash, path } = await repositoryIdentity(repoPath);
    const wrote = await this.whenFree(epoch, () => {
      try {
        const db = this.registry.database(this.root);
        db.transaction(() => {
          this.store(db, { hash, path, sha, body, summary }, Date.now());
          if (options?.evict !== false) this.evict(db, hash);
        }).immediate();
        return true;
      } catch (error) {
        this.registry.reportError(this.root, error);
        return isCacheBusy(error) ? BUSY : false;
      }
    });
    if (wrote) this.registry.notifyWrite(repoPath);
  }

  /** Whether a write started at `epoch` may still go ahead: a busy database's pause only delays it. */
  private mayWrite(epoch: number): boolean {
    return this.canWrite(epoch) || this.registry.writePause(this.root) > 0;
  }

  /**
   * Runs `write` once the cache may write. Another codepulse holding the file pauses writes for a moment: the write
   * waits it out and tries again (a few times at most), so a scan that cost minutes isn't lost to a moment's lock. A
   * suspension or an eviction since drops it (null).
   */
  private async whenFree<R>(epoch: number, write: () => R | typeof BUSY): Promise<R | null> {
    for (let attempt = 0; attempt <= BUSY_ATTEMPTS; attempt++) {
      const pause = this.registry.writePause(this.root);
      if (pause > 0) await new Promise(done => setTimeout(done, pause));
      // Checked with nothing awaited before the write: another write may have met the lock meanwhile.
      if (this.registry.writePause(this.root) > 0) continue;
      if (!this.canWrite(epoch)) return null;
      const result = write();
      if (result !== BUSY) return result;
    }
    return null;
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
    if (items.length === 0 || !this.mayWrite(epoch) || !isCurrent()) return 0;
    const { hash, path } = await repositoryIdentity(repoPath);
    const written = await this.whenFree(epoch, () =>
      isCurrent() ? this.mergeOnce(repoPath, hash, path, items, merge, options) : 0,
    );
    return written ?? 0;
  }

  /** `mergeMany`'s one try: how many entries it wrote, or BUSY (another codepulse held the file). */
  private mergeOnce<I>(
    repoPath: string,
    hash: string,
    path: string,
    items: readonly { sha: string; incoming: readonly I[] }[],
    merge: (sha: string, existing: T | null, incoming: I[]) => T,
    options?: { touch?: boolean },
  ): number | typeof BUSY {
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
      return isCacheBusy(error) ? BUSY : 0;
    }
    if (written > 0) this.registry.notifyWrite(repoPath);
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
      return await this.waitingOutLocks(() => {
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
      });
    } catch (error) {
      this.registry.reportError(this.root, error);
      return null;
    }
  }

  /**
   * A log beside its commit's entry. Another codepulse holding the file delays it, as an entry's write: a Sonar
   * analysis's issues, written once, are not lost to a moment's lock.
   */
  async writeLog(repoPath: string, revision: string, key: string, log: string): Promise<void> {
    await this.putLog(repoPath, revision, key, log);
  }

  /** `writeLog`, and whether the log was written: not without its commit's entry. */
  protected async putLog(repoPath: string, revision: string, key: string, log: string): Promise<boolean> {
    const epoch = this.registry.writeEpoch(this.root);
    if (!log || !this.mayWrite(epoch)) return false;
    const sha = assertExactSha(revision);
    const body = encodeBody(log);
    const { hash } = await repositoryIdentity(repoPath);
    if (!this.mayWrite(epoch)) return false;
    const written = await this.whenFree(epoch, () => {
      try {
        const db = this.registry.database(this.root);
        return db
          .transaction(() => {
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
            return result.changes > 0;
          })
          .immediate();
      } catch (error) {
        this.registry.reportError(this.root, error);
        return isCacheBusy(error) ? BUSY : false;
      }
    });
    return written === true;
  }
}
