/**
 * The compact layout beside the one up to v0.23: what an older codepulse wrote is read as it is, moved over on a write
 * or by `tidyProviderCache`, and an older codepulse still opens the file.
 */
import { Database } from "bun:sqlite";
import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeFolder } from "../../testing/remove-folder";
import { cleanupInactiveProviderCaches, getProviderCacheSummary } from "./cache-management";
import { decodeBody, encodeBody } from "./frames";
import { adoptLegacyKey } from "./schema";
import {
  closeProviderCaches,
  providerCacheDatabase,
  repositoryIdentity,
  ShaSqliteCache,
  setProviderCacheSuspended,
  tidyProviderCache,
} from "./sha-sqlite-cache";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) {
    closeProviderCaches(root);
    await removeFolder(root);
  }
});

interface Entry {
  sha: string;
  value: string;
  count?: number;
}
const isEntry = (value: unknown): value is Entry =>
  !!value &&
  typeof value === "object" &&
  typeof (value as Entry).sha === "string" &&
  typeof (value as Entry).value === "string";
const isCount = (value: unknown): value is { count: number } =>
  !!value && typeof value === "object" && typeof (value as { count: unknown }).count === "number";

const cache = (root: string, maxEntries = 20) =>
  new ShaSqliteCache<Entry, { count: number }>({
    root,
    provider: "test",
    maxEntries,
    isEntry,
    invalidMessage: "bad",
    summary: { of: entry => ({ count: entry.count ?? 0 }), is: isCount },
  });

const sha = (n: number) => n.toString(16).padStart(40, "0");
const DAY = 24 * 60 * 60_000;

async function cacheRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "codepulse-cache-layout-test-"));
  roots.push(root);
  return root;
}

/** A cache file as v0.23 wrote it: its rows and their logs, with its own statements. */
async function olderCache(
  root: string,
  rows: { sha: string; value: string; count?: number; accessedAt?: number; log?: string; provider?: string }[],
  repoPath = "/repo",
) {
  const { hash, path } = await repositoryIdentity(repoPath);
  const db = new Database(join(root, "cache.sqlite"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE snapshots (
      id INTEGER PRIMARY KEY, provider TEXT NOT NULL, repo_hash TEXT NOT NULL, repo_path TEXT NOT NULL,
      sha TEXT NOT NULL, payload TEXT NOT NULL CHECK (json_valid(payload)), accessed_at INTEGER NOT NULL,
      cleanup_reset_at INTEGER NOT NULL DEFAULT 0, UNIQUE (provider, repo_hash, sha)
    );
    CREATE TABLE artifacts (
      snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE, kind TEXT NOT NULL,
      artifact_key TEXT NOT NULL, content TEXT NOT NULL CHECK (kind != 'json' OR json_valid(content)),
      PRIMARY KEY (snapshot_id, kind, artifact_key)
    );
    PRAGMA user_version = 2;
  `);
  for (const row of rows) {
    const { id } = db
      .query<{ id: number }, [string, string, string, string, string, number]>(
        "INSERT INTO snapshots (provider, repo_hash, repo_path, sha, payload, accessed_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
      )
      .get(
        row.provider ?? "test",
        hash,
        path,
        row.sha,
        JSON.stringify({ sha: row.sha, value: row.value, ...(row.count === undefined ? {} : { count: row.count }) }),
        row.accessedAt ?? Date.now(),
      ) as { id: number };
    if (row.log)
      db.query("INSERT INTO artifacts (snapshot_id, kind, artifact_key, content) VALUES (?, 'log', 'job', ?)").run(
        id,
        row.log,
      );
  }
  db.close();
  return hash;
}

const count = (root: string, table: string) =>
  providerCacheDatabase(root).query<{ count: number }, []>(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count;

test("a body is kept compressed when that is smaller, and one damaged on disk reads as missing", () => {
  const long = JSON.stringify({ findings: Array.from({ length: 500 }, (_, index) => ({ id: index, name: "lodash" })) });
  const frame = encodeBody(long);
  expect(frame.length).toBeLessThan(long.length / 10);
  expect(decodeBody(frame)).toBe(long);
  expect(decodeBody(encodeBody("short 雪"))).toBe("short 雪");
  const damaged = frame.slice();
  damaged[damaged.length - 1] = (damaged[damaged.length - 1] ?? 0) ^ 0xff;
  expect(decodeBody(damaged)).toBeNull();
  expect(decodeBody(new TextEncoder().encode(long))).toBeNull();
  expect(decodeBody(null)).toBeNull();
});

test("what an older codepulse wrote is read as it is: entries, their logs, the list and a peek", async () => {
  const root = await cacheRoot();
  await olderCache(root, [
    { sha: sha(1), value: "one", log: "log one" },
    { sha: sha(2), value: "two" },
  ]);
  const disk = cache(root);
  expect((await disk.read("/repo", sha(1)))?.value).toBe("one");
  expect(await disk.readLog("/repo", sha(1), "job")).toBe("log one");
  expect((await disk.list("/repo")).sort()).toEqual([sha(1), sha(2)]);
  expect((await disk.peekAll("/repo")).map(entry => entry.value).sort()).toEqual(["one", "two"]);
  // Read, not moved: an older codepulse still finds them.
  expect(count(root, "snapshots")).toBe(2);
});

test("a write to a commit an older codepulse wrote merges with it and moves it over, its logs with it", async () => {
  const root = await cacheRoot();
  await olderCache(root, [{ sha: sha(1), value: "old", log: "kept log" }]);
  const disk = cache(root);
  await disk.mergeMany("/repo", [{ sha: sha(1), incoming: ["new"] }], (entrySha, existing, incoming) => ({
    sha: entrySha,
    value: [existing?.value, ...incoming].join("+"),
  }));
  expect((await disk.read("/repo", sha(1)))?.value).toBe("old+new");
  expect(await disk.readLog("/repo", sha(1), "job")).toBe("kept log");
  expect(count(root, "snapshots")).toBe(0);
  expect(count(root, "entries")).toBe(1);
  expect(count(root, "entry_logs")).toBe(1);
});

test("the count limit counts both layouts, least recently used first", async () => {
  const root = await cacheRoot();
  const now = Date.now();
  await olderCache(root, [
    { sha: sha(1), value: "oldest", accessedAt: now - 3 * DAY },
    { sha: sha(2), value: "recent", accessedAt: now - DAY },
  ]);
  const disk = cache(root, 2);
  await disk.write("/repo", { sha: sha(3), value: "new" });
  expect((await disk.list("/repo")).sort()).toEqual([sha(2), sha(3)]);
  expect(count(root, "snapshots")).toBe(1);
});

test("the move-over takes every row and its logs, keeps when each was used, then gives the space back", async () => {
  const root = await cacheRoot();
  const now = Date.now();
  const big = "x".repeat(200_000);
  await olderCache(
    root,
    Array.from({ length: 30 }, (_, index) => ({
      sha: sha(index + 1),
      value: `${index}${big}`,
      accessedAt: now - index * 1_000,
      ...(index % 3 === 0 ? { log: `log ${index} ${big}` } : {}),
    })),
  );
  const before = (await stat(join(root, "cache.sqlite"))).size;
  const disk = cache(root);
  let pauses = 0;
  expect(
    await tidyProviderCache(root, undefined, async () => {
      pauses++;
    }),
  ).toBe(30);
  // A few at a time: the write lock is held for at most 1 MB of rows (five of these), then let go.
  expect(pauses).toBe(6);
  expect(count(root, "snapshots")).toBe(0);
  expect(count(root, "artifacts")).toBe(0);
  expect(count(root, "entries")).toBe(30);
  expect(count(root, "entry_logs")).toBe(10);
  expect((await disk.read("/repo", sha(4), { touch: false }))?.value).toBe(`3${big}`);
  expect(await disk.readLog("/repo", sha(4), "job")).toBe(`log 3 ${big}`);
  const accessed = providerCacheDatabase(root)
    .query<{ accessed_at: number }, [string]>("SELECT accessed_at FROM entries WHERE sha = ?")
    .get(sha(10))?.accessed_at;
  expect(accessed).toBe(now - 9_000);
  const db = providerCacheDatabase(root);
  expect(db.query<{ auto_vacuum: number }, []>("PRAGMA auto_vacuum").get()?.auto_vacuum).toBe(2);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
  const after = (await stat(join(root, "cache.sqlite"))).size;
  expect(after).toBeLessThan(before / 10);
  // Nothing left to move: nothing to do.
  expect(await tidyProviderCache(root)).toBe(0);
});

test("the move-over stops while the cache screen shows, and goes on the next time", async () => {
  const root = await cacheRoot();
  await olderCache(
    root,
    Array.from({ length: 20 }, (_, index) => ({ sha: sha(index + 1), value: String(index) })),
  );
  cache(root);
  let moved = 0;
  moved += await tidyProviderCache(root, undefined, async () => setProviderCacheSuspended(true, root));
  expect(moved).toBe(8);
  expect(count(root, "snapshots")).toBe(12);
  setProviderCacheSuspended(false, root);
  moved += await tidyProviderCache(root, undefined, async () => {});
  expect(moved).toBe(20);
  expect(count(root, "snapshots")).toBe(0);
});

test("an older codepulse still opens the file: the same version, and its own tables as it left them", async () => {
  const root = await cacheRoot();
  await olderCache(root, [{ sha: sha(1), value: "old" }]);
  const disk = cache(root);
  await disk.write("/repo", { sha: sha(2), value: "new" });
  await tidyProviderCache(root);
  closeProviderCaches(root);
  const older = new Database(join(root, "cache.sqlite"));
  try {
    expect(older.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version).toBe(2);
    // What it runs on opening, and a write of its own.
    older.exec("CREATE TABLE IF NOT EXISTS snapshots (id INTEGER PRIMARY KEY);");
    const { hash, path } = await repositoryIdentity("/repo");
    older
      .query(
        "INSERT INTO snapshots (provider, repo_hash, repo_path, sha, payload, accessed_at) VALUES ('test', ?, ?, ?, ?, ?)",
      )
      .run(hash, path, sha(3), JSON.stringify({ sha: sha(3), value: "from v0.23" }), Date.now());
  } finally {
    older.close();
  }
  expect((await disk.read("/repo", sha(3)))?.value).toBe("from v0.23");
  expect((await disk.list("/repo")).sort()).toEqual([sha(1), sha(2), sha(3)]);
});

test("summaries are listed without reading the entries; one moved over gets its summary on the first listing", async () => {
  const root = await cacheRoot();
  await olderCache(root, [
    { sha: sha(1), value: "moved", count: 1 },
    { sha: sha(2), value: "not yet", count: 2 },
  ]);
  const disk = cache(root);
  await disk.write("/repo", { sha: sha(3), value: "new", count: 3 });
  const db = providerCacheDatabase(root);
  db.transaction(() => {
    const row = db.query("SELECT * FROM snapshots WHERE sha = ?").get(sha(1)) as Record<string, unknown>;
    // As the move-over leaves it: no summary yet.
    db.query(
      "INSERT INTO entries (provider, repo_hash, repo_path, sha, accessed_at, body_bytes) VALUES (?, ?, ?, ?, ?, 1)",
    ).run(row.provider as string, row.repo_hash as string, row.repo_path as string, sha(1), Date.now());
    db.query("INSERT INTO entry_bodies (entry_id, body) SELECT id, ? FROM entries WHERE sha = ?").run(
      encodeBody(row.payload as string),
      sha(1),
    );
    db.query("DELETE FROM snapshots WHERE sha = ?").run(sha(1));
  })();
  const summaries = async () => (await disk.peekSummaries("/repo")).map(summary => summary.count).sort();
  expect(await summaries()).toEqual([1, 2, 3]);
  expect(
    db.query<{ summary: string }, [string]>("SELECT summary FROM entries WHERE sha = ?").get(sha(1))?.summary,
  ).toBe(JSON.stringify({ count: 1 }));
  // From the summaries alone: a body gone from under them changes nothing.
  db.query("UPDATE entry_bodies SET body = ?").run(encodeBody("{}"));
  expect(await summaries()).toEqual([1, 2, 3]);
});

test("a row another window moves over between the two layouts' reads is still listed", async () => {
  const root = await cacheRoot();
  const hash = await olderCache(root, [
    { sha: sha(1), value: "one", count: 1 },
    { sha: sha(2), value: "two", count: 2 },
  ]);
  const disk = cache(root);
  const db = providerCacheDatabase(root);
  const other = new Database(join(root, "cache.sqlite"));
  const query = db.query.bind(db);
  const moving = [sha(1), sha(2)];
  // Once the new layout is read and before the old one is, another window moves a row over.
  const spy = spyOn(db, "query").mockImplementation(((sql: string) => {
    const next = sql.includes("payload AS text FROM snapshots") && moving.shift();
    if (next) other.transaction(() => adoptLegacyKey(other, "test", hash, next)).immediate();
    return query(sql);
  }) as typeof db.query);
  try {
    expect((await disk.peekAll("/repo")).map(entry => entry.value)).toEqual(["one", "two"]);
    expect((await disk.peekSummaries("/repo")).map(summary => summary.count)).toEqual([1, 2]);
    expect(moving).toEqual([]);
  } finally {
    spy.mockRestore();
    other.close();
  }
});

test("the cache screen and the cleanup see both layouts", async () => {
  const root = await cacheRoot();
  const now = Date.now();
  const hash = await olderCache(root, [{ sha: sha(1), value: "old", accessedAt: now - 200 * DAY, log: "log" }]);
  const disk = cache(root);
  await disk.write("/repo", { sha: sha(2), value: "new" });
  await disk.writeLog("/repo", sha(2), "job", "new log");
  const group = getProviderCacheSummary(root).groups.find(item => item.repoHash === hash);
  expect(group?.snapshotCount).toBe(2);
  expect(group?.logCount).toBe(2);
  expect(group?.payloadBytes).toBeGreaterThan(0);
  // In use (the new entry): kept, old one included.
  expect(cleanupInactiveProviderCaches(root, now)).toBe(0);
  expect(cleanupInactiveProviderCaches(root, now + 200 * DAY)).toBe(1);
  expect(count(root, "snapshots")).toBe(0);
  expect(count(root, "entries")).toBe(0);
});

/** What a v0.23 window on the same file writes: a commit's row and a log, in its own tables. */
async function olderWrites(root: string, entry: { sha: string; value: string; log?: string }, repoPath = "/repo") {
  const { hash, path } = await repositoryIdentity(repoPath);
  const older = new Database(join(root, "cache.sqlite"));
  try {
    const row = older
      .query<{ id: number }, [string, string, string, string, number]>(
        "INSERT INTO snapshots (provider, repo_hash, repo_path, sha, payload, accessed_at) VALUES ('test', ?, ?, ?, ?, ?) RETURNING id",
      )
      .get(hash, path, entry.sha, JSON.stringify({ sha: entry.sha, value: entry.value }), Date.now()) as { id: number };
    if (entry.log)
      older
        .query("INSERT INTO artifacts (snapshot_id, kind, artifact_key, content) VALUES (?, 'log', 'job', ?)")
        .run(row.id, entry.log);
  } finally {
    older.close();
  }
}

test("a commit an older codepulse wrote after this one did is read as it wrote it, and moved over so, logs merged", async () => {
  const root = await cacheRoot();
  await olderCache(root, []);
  const disk = cache(root);
  await disk.write("/repo", { sha: sha(1), value: "ours, older" });
  await disk.writeLog("/repo", sha(1), "job", "our log");
  await disk.writeLog("/repo", sha(1), "other", "our other log");
  // v0.23 in another window: it can't see ours, so it writes its own, newer.
  await olderWrites(root, { sha: sha(1), value: "theirs, newer", log: "their log" });
  expect((await disk.read("/repo", sha(1)))?.value).toBe("theirs, newer");
  expect((await disk.peekAll("/repo")).map(entry => entry.value)).toEqual(["theirs, newer"]);
  expect(await disk.list("/repo")).toEqual([sha(1)]);
  expect(await disk.readLog("/repo", sha(1), "job")).toBe("their log");
  expect(await disk.readLog("/repo", sha(1), "other")).toBe("our other log");
  expect(await tidyProviderCache(root)).toBe(1);
  expect(count(root, "snapshots")).toBe(0);
  expect((await disk.read("/repo", sha(1)))?.value).toBe("theirs, newer");
  expect(await disk.readLog("/repo", sha(1), "job")).toBe("their log");
  expect(await disk.readLog("/repo", sha(1), "other")).toBe("our other log");
});

test("an evicted commit goes from both layouts: no older copy shows again", async () => {
  const root = await cacheRoot();
  await olderCache(root, []);
  const disk = cache(root, 1);
  await disk.write("/repo", { sha: sha(1), value: "ours" });
  await olderWrites(root, { sha: sha(1), value: "theirs" });
  await disk.write("/repo", { sha: sha(2), value: "next" });
  expect(await disk.list("/repo")).toEqual([sha(2)]);
  expect(count(root, "snapshots")).toBe(0);
});

test("an entry a later codepulse stored in a form this one doesn't know is left as it is, not removed as damaged", async () => {
  const root = await cacheRoot();
  const disk = cache(root);
  await disk.write("/repo", { sha: sha(1), value: "later" });
  await disk.writeLog("/repo", sha(1), "job", "later log");
  const db = providerCacheDatabase(root);
  const later = encodeBody(JSON.stringify({ sha: sha(1), value: "later" }));
  later[2] = 2;
  db.query("UPDATE entry_bodies SET body = ?").run(later);
  expect(await disk.read("/repo", sha(1))).toBeNull();
  await disk.mergeMany("/repo", [{ sha: sha(1), incoming: ["mine"] }], (entrySha, _existing, incoming) => ({
    sha: entrySha,
    value: incoming.join(),
  }));
  expect(count(root, "entries")).toBe(1);
  expect(db.query<{ body: Uint8Array }, []>("SELECT body FROM entry_bodies").get()?.body[2]).toBe(2);
  expect(count(root, "entry_logs")).toBe(1);
  // One damaged on disk is removed (it is read again from its provider).
  db.query("UPDATE entry_bodies SET body = ?").run(new Uint8Array([0x43, 0x50, 1, 0, 0, 0, 0, 0, 0x7b]));
  expect(await disk.read("/repo", sha(1))).toBeNull();
  expect(count(root, "entries")).toBe(0);
});

test("a summary is written back only onto the entry it was made from, and one another version made is replaced", async () => {
  const root = await cacheRoot();
  await olderCache(root, []);
  let reuse: (() => void) | null = null;
  const disk = new ShaSqliteCache<Entry, { count: number }>({
    root,
    provider: "test",
    isEntry,
    invalidMessage: "bad",
    summary: {
      of: entry => {
        // Between reading the entry and writing its summary, its row becomes another commit's.
        reuse?.();
        reuse = null;
        return { count: entry.count ?? 0 };
      },
      is: isCount,
    },
  });
  await disk.write("/repo", { sha: sha(1), value: "one", count: 1 });
  const db = providerCacheDatabase(root);
  const summaryOf = (of: string) =>
    db.query<{ summary: string | null }, [string]>("SELECT summary FROM entries WHERE sha = ?").get(of)?.summary;
  // Another version's shape: not this one's, so it is made again and written back.
  db.query("UPDATE entries SET summary = ?").run(JSON.stringify({ other: true }));
  expect((await disk.peekSummaries("/repo")).map(item => item.count)).toEqual([1]);
  expect(summaryOf(sha(1))).toBe(JSON.stringify({ count: 1 }));
  db.query("UPDATE entries SET summary = NULL").run();
  reuse = () => db.query("UPDATE entries SET sha = ?").run(sha(2));
  expect((await disk.peekSummaries("/repo")).map(item => item.count)).toEqual([1]);
  expect(summaryOf(sha(2))).toBeNull();
});

test("the move-over makes no cache where there is none, and gives up without pausing writes when another holds the lock", async () => {
  const root = await cacheRoot();
  expect(await tidyProviderCache(root)).toBe(0);
  expect(await Bun.file(join(root, "cache.sqlite")).exists()).toBe(false);
  await olderCache(root, [{ sha: sha(1), value: "old" }]);
  const disk = cache(root);
  await disk.write("/repo", { sha: sha(2), value: "new" });
  const writer = new Database(join(root, "cache.sqlite"));
  try {
    writer.exec("BEGIN IMMEDIATE;");
    expect(await tidyProviderCache(root)).toBe(0);
    writer.exec("ROLLBACK;");
  } finally {
    writer.close();
  }
  // This window's own write right after goes through.
  await disk.write("/repo", { sha: sha(3), value: "right after" });
  expect((await disk.read("/repo", sha(3)))?.value).toBe("right after");
  expect(await tidyProviderCache(root)).toBe(1);
});
