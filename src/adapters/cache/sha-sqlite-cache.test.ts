import { Database } from "bun:sqlite";
import { afterEach, describe, expect, mock, setSystemTime, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { clearDebugEvents, getDebugEvents } from "../../core/debug-events";
import * as monotonic from "../../core/monotonic";
import { removeFolder } from "../../testing/remove-folder";
import { waitFor } from "../../testing/wait";
import { decodeBody, encodeBody } from "./frames";
import { CachePausedError } from "./registry";
import {
  closeProviderCaches,
  mergeById,
  onProviderCacheWrite,
  ProviderCacheRegistry,
  persistMergedSnapshots,
  providerCacheDatabase,
  providerCacheRegistry,
  repositoryIdentity,
  ShaSqliteCache,
  TOUCH_EVERY_MS,
} from "./sha-sqlite-cache";

const roots: string[] = [];
afterEach(async () => {
  setSystemTime();
  mock.restore();
  for (const root of roots.splice(0)) {
    closeProviderCaches(root);
    await removeFolder(root);
  }
});

interface Entry {
  sha: string;
  value: string;
}
function isEntry(value: unknown): value is Entry {
  return (
    typeof value === "object" &&
    value !== null &&
    "sha" in value &&
    typeof value.sha === "string" &&
    "value" in value &&
    typeof value.value === "string"
  );
}
async function cacheRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "codepulse-sqlite-cache-test-"));
  roots.push(root);
  return root;
}
function cache(root: string, provider = "test", maxEntries = 20) {
  return new ShaSqliteCache<Entry>({ root, provider, maxEntries, isEntry, invalidMessage: "bad" });
}
/** Puts this text in place of every body of `provider`'s entries, as the cache would write it. */
function setBody(root: string, text: string, provider = "test") {
  providerCacheDatabase(root)
    .query("UPDATE entry_bodies SET body = ? WHERE entry_id IN (SELECT id FROM entries WHERE provider = ?)")
    .run(encodeBody(text), provider);
}
function setAccess(root: string, sha: string, accessedAt: number) {
  providerCacheDatabase(root)
    .query("UPDATE entries SET accessed_at = ? WHERE provider = ? AND sha = ?")
    .run(accessedAt, "test", sha);
}

describe("persistMergedSnapshots", () => {
  test("merges per SHA, skips empty and stale work, then applies the count limit once", async () => {
    setSystemTime(new Date("2026-01-01T00:00:00.000Z")); // equal access times: eviction order falls back to sha
    const root = await cacheRoot();
    const disk = cache(root, "test", 10);
    const shas = Array.from({ length: 12 }, (_, index) => index.toString(16).padStart(40, "0"));
    await disk.write("/repo", { sha: shas[10], value: "old" });
    const merge = (sha: string, existing: Entry | null, incoming: string[]) => ({
      sha,
      value: [existing?.value, ...incoming].filter(Boolean).join("+"),
    });

    await persistMergedSnapshots(
      disk,
      "/repo",
      shas,
      () => false,
      () => ["new"],
      merge,
    );
    expect(await disk.list("/repo")).toEqual([shas[10]]);

    await persistMergedSnapshots(
      disk,
      "/repo",
      shas,
      () => true,
      sha => (sha === shas[11] ? [] : ["new"]),
      merge,
    );
    expect((await disk.list("/repo")).sort()).toEqual(shas.slice(1, 11));
    expect((await disk.read("/repo", shas[10]))?.value).toBe("old+new");
    expect((await disk.read("/repo", shas[1]))?.value).toBe("new");
  });
});

describe("persistMergedSnapshots, saving a fetch at once", () => {
  const shas = Array.from({ length: 50 }, (_, index) => (index + 1).toString(16).padStart(40, "0"));
  const merge = (sha: string, existing: Entry | null, incoming: string[]) => ({
    sha,
    value: [...new Set([...(existing?.value.split("+") ?? []), ...incoming])].join("+"),
  });

  test("a fetch's commits are saved in one go: the Dashboard is told once, not once per commit", async () => {
    const root = await cacheRoot();
    const disk = cache(root, "test", 100);
    const told: string[] = [];
    const stop = onProviderCacheWrite(repo => told.push(repo));
    try {
      await persistMergedSnapshots(
        disk,
        "/repo",
        shas,
        () => true,
        () => ["run"],
        merge,
      );
      expect(told).toEqual(["/repo"]);
      expect((await disk.list("/repo")).length).toBe(50);
    } finally {
      stop();
    }
  });

  test("a cache with a registry of its own tells that registry's listeners, not the process's", async () => {
    const root = await cacheRoot();
    const registry = new ProviderCacheRegistry();
    const disk = new ShaSqliteCache<Entry>({ root, provider: "test", isEntry, invalidMessage: "bad", registry });
    const own: string[] = [];
    const process: string[] = [];
    const stopOwn = registry.onWrite(repo => own.push(repo));
    const stopProcess = onProviderCacheWrite(repo => process.push(repo));
    try {
      await persistMergedSnapshots(
        disk,
        "/repo",
        shas.slice(0, 2),
        () => true,
        () => ["run"],
        merge,
      );
      expect(own).toEqual(["/repo"]);
      expect(process).toEqual([]);
    } finally {
      stopOwn();
      stopProcess();
      registry.close();
    }
  });

  test("a refresh that brings nothing new writes nothing, so the Dashboard isn't told to read again", async () => {
    const root = await cacheRoot();
    const disk = cache(root, "test", 100);
    await persistMergedSnapshots(
      disk,
      "/repo",
      shas,
      () => true,
      () => ["run"],
      merge,
    );
    const told: string[] = [];
    const stop = onProviderCacheWrite(repo => told.push(repo));
    try {
      await persistMergedSnapshots(
        disk,
        "/repo",
        shas,
        () => true,
        () => ["run"],
        merge,
      );
      expect(told).toEqual([]);
      // Something new for one commit: written, and told once.
      await persistMergedSnapshots(
        disk,
        "/repo",
        shas,
        () => true,
        sha => (sha === shas[0] ? ["rerun"] : ["run"]),
        merge,
      );
      expect(told).toEqual(["/repo"]);
      expect((await disk.read("/repo", shas[0] as string))?.value).toBe("run+rerun");
    } finally {
      stop();
    }
  });
});

describe("ShaSqliteCache", () => {
  test("stores normalized snapshots, canonical path, schema version and bound JSON", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const sha = "A".repeat(40);
    const value = "quote ' ; DROP TABLE snapshots; 雪";
    await disk.write("/repo", { sha, value });
    expect(await disk.read("/repo", sha)).toEqual({ sha: sha.toLowerCase(), value });
    const db = providerCacheDatabase(root);
    const row = db
      .query<{ body: Uint8Array; repo_path: string; cleanup_reset_at: number }, []>(
        "SELECT b.body, e.repo_path, e.cleanup_reset_at FROM entries e JOIN entry_bodies b ON b.entry_id = e.id",
      )
      .get();
    expect(JSON.parse(decodeBody(row?.body) ?? "")).toEqual({ sha: sha.toLowerCase(), value });
    expect(row?.repo_path).toBe(resolve("/repo"));
    expect(row?.cleanup_reset_at).toBe(0);
    expect(db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version).toBe(2);
    expect(db.query<{ foreign_keys: number }, []>("PRAGMA foreign_keys").get()?.foreign_keys).toBe(1);
    expect(db.query<{ journal_mode: string }, []>("PRAGMA journal_mode").get()?.journal_mode).toBe("wal");
    closeProviderCaches(root);
    expect(await disk.read("/repo", sha)).toEqual({ sha: sha.toLowerCase(), value });
    expect(
      providerCacheDatabase(root).query<{ foreign_keys: number }, []>("PRAGMA foreign_keys").get()?.foreign_keys,
    ).toBe(1);
  });

  test("shares one connection but isolates providers and repository folders", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const other = cache(root, "future/provider");
    const sha = "a".repeat(40);
    await disk.write("/repo-a", { sha, value: "a" });
    await disk.write("/repo-b", { sha, value: "b" });
    await other.write("/repo-a", { sha, value: "other" });
    expect(providerCacheDatabase(root)).toBe(providerCacheDatabase(root));
    expect((await disk.read("/repo-a", sha))?.value).toBe("a");
    expect((await disk.read("/repo-b", sha))?.value).toBe("b");
    expect((await other.read("/repo-a", sha))?.value).toBe("other");
    expect(await disk.read("/repo-c", sha)).toBeNull();
    expect(await disk.list("/repo-c")).toEqual([]);
    const rows = providerCacheDatabase(root).query<{ id: number }, []>("SELECT id FROM entries").all();
    expect(new Set(rows.map(row => row.id)).size).toBe(3);
    expect(rows.every(row => Number.isInteger(row.id) && row.id > 0)).toBe(true);
  });

  test("symlink aliases share canonical repository identity", async () => {
    const root = await cacheRoot();
    const repo = join(root, "repo");
    const alias = join(root, "alias");
    await mkdir(repo);
    await symlink(repo, alias, process.platform === "win32" ? "junction" : "dir");
    const sha = "a".repeat(40);
    const disk = cache(root);
    await disk.write(repo, { sha, value: "same" });
    expect((await disk.read(alias, sha))?.value).toBe("same");
    expect(providerCacheDatabase(root).query("SELECT sha FROM entries").all()).toHaveLength(1);
  });

  test("rejects invalid writes, abbreviated SHAs and missing provider IDs", async () => {
    const disk = cache(await cacheRoot());
    await expect(disk.write("/repo", { sha: "a".repeat(40), value: 1 } as unknown as Entry)).rejects.toThrow("bad");
    await expect(disk.write("/repo", { sha: "abcdef0", value: "bad" })).rejects.toThrow("exact commit SHA");
    await expect(disk.read("/repo", "../escape")).rejects.toThrow("exact commit SHA");
    expect(await disk.readLog("/repo", "abcdef0", "job")).toBeNull();
    expect(() => cache(disk.root, "")).toThrow("Provider cache ID is required.");
  });

  test("deletes only invalid provider snapshots", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const sha = "b".repeat(40);
    const other = cache(root, "other");
    await disk.write("/repo", { sha, value: "ok" });
    await other.write("/repo", { sha, value: "keep" });
    await disk.writeLog("/repo", sha, "job", "drop");
    await other.writeLog("/repo", sha, "job", "keep");
    setBody(root, JSON.stringify({ sha, value: 1 }));
    expect(await disk.read("/repo", sha)).toBeNull();
    expect(await disk.list("/repo")).toEqual([]);
    expect((await other.read("/repo", sha))?.value).toBe("keep");
    expect(await disk.readLog("/repo", sha, "job")).toBeNull();
    expect(await other.readLog("/repo", sha, "job")).toBe("keep");
  });

  test("treats mismatched payload SHA as invalid", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const sha = "b".repeat(40);
    await disk.write("/repo", { sha, value: "ok" });
    setBody(root, JSON.stringify({ sha: "c".repeat(40), value: "wrong SHA" }));
    expect(await disk.read("/repo", sha)).toBeNull();
    expect(await disk.list("/repo")).toEqual([]);
  });

  test("invalid read cannot delete snapshot refreshed after its payload was selected", async () => {
    const root = await cacheRoot();
    const sha = "a".repeat(40);
    let refreshDuringValidation = false;
    const disk = new ShaSqliteCache<Entry>({
      root,
      provider: "test",
      invalidMessage: "bad",
      isEntry: (value): value is Entry => {
        if (refreshDuringValidation) {
          refreshDuringValidation = false;
          setBody(root, JSON.stringify({ sha, value: "refreshed" }));
        }
        return isEntry(value);
      },
    });
    await disk.write("/repo", { sha, value: "initial" });
    await disk.writeLog("/repo", sha, "job", "keep log");
    setBody(root, JSON.stringify({ sha, value: 1 }));
    refreshDuringValidation = true;
    expect(await disk.read("/repo", sha)).toBeNull();
    expect((await disk.read("/repo", sha))?.value).toBe("refreshed");
    expect(await disk.readLog("/repo", sha, "job")).toBe("keep log");
  });

  test("evicts least recently accessed SHA and its logs without touching neighbours", async () => {
    const root = await cacheRoot();
    const disk = cache(root, "test", 10);
    const other = cache(root, "other");
    const shas = Array.from({ length: 10 }, (_, index) => index.toString(16).padStart(40, "0"));
    for (const [index, sha] of shas.entries()) {
      await disk.write("/repo", { sha, value: "n" });
      await disk.writeLog("/repo", sha, "job-1", "log-body");
      setAccess(root, sha, 1_700_000_000_000 + index * 1_000);
    }
    await disk.write("/neighbour", { sha: shas[1], value: "keep" });
    await other.write("/repo", { sha: shas[1], value: "keep" });
    await other.writeLog("/repo", shas[1], "job-1", "keep-log");
    await disk.read("/repo", shas[0]);
    const newest = "f".repeat(40);
    await disk.write("/repo", { sha: newest, value: "new" });
    expect(await disk.read("/repo", shas[0])).not.toBeNull();
    expect(await disk.read("/repo", shas[1])).toBeNull();
    expect(await disk.readLog("/repo", shas[1], "job-1")).toBeNull();
    expect(await disk.readLog("/repo", shas[0], "job-1")).toBe("log-body");
    expect(await other.readLog("/repo", shas[1], "job-1")).toBe("keep-log");
    expect(await disk.read("/neighbour", shas[1])).not.toBeNull();
    expect(await other.read("/repo", shas[1])).not.toBeNull();
  });

  test.each([100, 200, 500] as const)(
    "retains %i entries and deterministically breaks access-time ties",
    async limit => {
      const root = await cacheRoot();
      const disk = cache(root, "test", limit);
      for (let index = 0; index <= limit; index++) {
        const sha = index.toString(16).padStart(40, "0");
        await disk.write("/repo", { sha, value: "n" }, { evict: false });
      }
      providerCacheDatabase(root).query("UPDATE entries SET accessed_at = 1").run();
      await disk.evictForRepo("/repo");
      expect(await disk.list("/repo")).toHaveLength(limit);
      expect(await disk.read("/repo", "0".repeat(40))).toBeNull();
      expect(await disk.read("/repo", limit.toString(16).padStart(40, "0"))).not.toBeNull();
    },
    // Windows writes SQLite far slower: 501 writes take seconds on its CI runner.
    30_000,
  );

  test("upsert preserves manual reset metadata and deferred eviction", async () => {
    const root = await cacheRoot();
    const disk = cache(root, "test", 10);
    const sha = "0".repeat(40);
    await disk.write("/repo", { sha, value: "old" });
    await disk.writeLog("/repo", sha, "job", "keep log");
    const id = providerCacheDatabase(root).query<{ id: number }, []>("SELECT id FROM entries").get()?.id;
    providerCacheDatabase(root).query("UPDATE entries SET cleanup_reset_at = 123").run();
    await disk.write("/repo", { sha, value: "new" });
    expect(
      providerCacheDatabase(root).query<{ cleanup_reset_at: number }, []>("SELECT cleanup_reset_at FROM entries").get()
        ?.cleanup_reset_at,
    ).toBe(123);
    expect((await disk.read("/repo", sha))?.value).toBe("new");
    expect(providerCacheDatabase(root).query<{ id: number }, []>("SELECT id FROM entries").get()?.id).toBe(id);
    expect(await disk.readLog("/repo", sha, "job")).toBe("keep log");
    await Promise.all(
      Array.from({ length: 11 }, (_, index) =>
        disk.write(
          "/repo",
          {
            sha: index.toString(16).padStart(40, "0"),
            value: "n",
          },
          { evict: false },
        ),
      ),
    );
    expect(await disk.list("/repo")).toHaveLength(11);
    await disk.evictForRepo("/repo");
    expect(await disk.list("/repo")).toHaveLength(10);
  });

  test("rolls back upsert and parent eviction if artifact cascade fails", async () => {
    const root = await cacheRoot();
    const disk = cache(root, "test", 10);
    for (let index = 0; index < 10; index++)
      await disk.write("/repo", { sha: index.toString(16).padStart(40, "0"), value: "n" });
    await disk.writeLog("/repo", "0".repeat(40), "job", "keep log");
    setAccess(root, "0".repeat(40), 1);
    providerCacheDatabase(root).exec(
      "CREATE TRIGGER deny_delete BEFORE DELETE ON entry_logs BEGIN SELECT RAISE(ABORT, 'test rollback'); END;",
    );
    const sha = "f".repeat(40);
    await disk.write("/repo", { sha, value: "must roll back" });
    expect(await disk.read("/repo", sha)).toBeNull();
    expect(await disk.list("/repo")).toHaveLength(10);
    expect(await disk.readLog("/repo", "0".repeat(40), "job")).toBe("keep log");
  });

  test("foreign keys reject orphans and cascade the body and logs on parent deletion", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const sha = "a".repeat(40);
    await disk.write("/repo", { sha, value: "parent" });
    await disk.writeLog("/repo", sha, "job", "log text");
    const db = providerCacheDatabase(root);
    const parent = db.query<{ id: number }, []>("SELECT id FROM entries").get();
    if (!parent) throw new Error("Missing test snapshot");
    const insert = db.query("INSERT INTO entry_logs (entry_id, log_key, bytes, body) VALUES (?, ?, 1, ?)");
    expect(() => insert.run(parent.id + 1, "orphan", encodeBody("bad"))).toThrow();
    expect(await disk.readLog("/repo", sha, "job")).toBe("log text");
    expect(db.query("SELECT entry_id FROM entry_logs").all()).toHaveLength(1);
    db.query("DELETE FROM entries WHERE id = ?").run(parent.id);
    expect(db.query("SELECT entry_id FROM entry_logs").all()).toEqual([]);
    expect(db.query("SELECT entry_id FROM entry_bodies").all()).toEqual([]);
    expect(await disk.readLog("/repo", sha, "job")).toBeNull();
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  test("log writes skip missing parents and cannot attach late logs to reused IDs", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const sha = "a".repeat(40);
    await disk.writeLog("/repo", sha, "job", "missing parent");
    expect(await disk.list("/repo")).toEqual([]);
    const db = providerCacheDatabase(root);
    expect(db.query("SELECT entry_id FROM entry_logs").all()).toEqual([]);
    await disk.write("/repo", { sha, value: "first" });
    const originalId = db.query<{ id: number }, []>("SELECT id FROM entries").get()?.id;
    db.query("DELETE FROM entries").run();
    const otherSha = "b".repeat(40);
    await disk.write("/repo", { sha: otherSha, value: "new parent" });
    expect(db.query<{ id: number }, []>("SELECT id FROM entries").get()?.id).toBe(originalId);
    await disk.writeLog("/repo", sha, "job", "late old log");
    await disk.writeLog("/other-repo", otherSha, "job", "wrong repository");
    await cache(root, "other").writeLog("/repo", otherSha, "job", "wrong provider");
    expect(db.query("SELECT entry_id FROM entry_logs").all()).toEqual([]);
    expect(await disk.list("/repo")).toEqual([otherSha]);
    expect(await disk.readLog("/repo", otherSha, "job")).toBeNull();
  });

  test("logs update actual last access without changing manual reset metadata", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const sha = "a".repeat(40);
    await disk.write("/repo", { sha, value: "parent" });
    const db = providerCacheDatabase(root);
    db.query("UPDATE entries SET accessed_at = 1, cleanup_reset_at = 123").run();
    const writtenAt = Date.now();
    await disk.writeLog("/repo", sha, "job", "log");
    expect(
      db.query<{ accessed_at: number }, []>("SELECT accessed_at FROM entries").get()?.accessed_at,
    ).toBeGreaterThanOrEqual(writtenAt);
    db.query("UPDATE entries SET accessed_at = 1").run();
    const readAt = Date.now();
    expect(await disk.readLog("/repo", sha, "job")).toBe("log");
    const row = db
      .query<{ accessed_at: number; cleanup_reset_at: number }, []>("SELECT accessed_at, cleanup_reset_at FROM entries")
      .get();
    expect(row?.accessed_at).toBeGreaterThanOrEqual(readAt);
    expect(row?.cleanup_reset_at).toBe(123);
  });

  test("snapshot limit does not count log artifacts", async () => {
    const root = await cacheRoot();
    const disk = cache(root, "test", 10);
    const sha = "a".repeat(40);
    await disk.write("/repo", { sha, value: "parent" });
    for (let index = 0; index < 20; index++) await disk.writeLog("/repo", sha, String(index), "log");
    await disk.evictForRepo("/repo");
    expect(await disk.list("/repo")).toEqual([sha]);
    expect(providerCacheDatabase(root).query("SELECT entry_id FROM entry_logs").all()).toHaveLength(20);
  });

  test("log upsert and last-access update roll back together", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const sha = "a".repeat(40);
    await disk.write("/repo", { sha, value: "parent" });
    await disk.writeLog("/repo", sha, "job", "original");
    const db = providerCacheDatabase(root);
    db.exec(
      "CREATE TRIGGER deny_touch BEFORE UPDATE OF accessed_at ON entries BEGIN SELECT RAISE(ABORT, 'test log rollback'); END;",
    );
    await disk.writeLog("/repo", sha, "job", "must roll back");
    expect(await disk.readLog("/repo", sha, "job")).toBe("original");
    expect(db.query("SELECT entry_id FROM entry_logs").all()).toHaveLength(1);
  });

  test("known development v1 cache rebuilds cold without snapshot migration", async () => {
    const root = await cacheRoot();
    const old = new Database(join(root, "cache.sqlite"));
    old.exec(`CREATE TABLE snapshots (
      provider TEXT NOT NULL, repo_hash TEXT NOT NULL, repo_path TEXT NOT NULL,
      sha TEXT NOT NULL, payload TEXT NOT NULL CHECK (json_valid(payload)),
      accessed_at INTEGER NOT NULL, cleanup_reset_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (provider, repo_hash, sha)
    ); PRAGMA user_version = 1;`);
    old
      .query(
        "INSERT INTO snapshots (provider, repo_hash, repo_path, sha, payload, accessed_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run("test", "old-hash", "/repo", "a".repeat(40), JSON.stringify({ sha: "a".repeat(40), value: "old" }), 1);
    old.close();
    const db = providerCacheDatabase(root);
    expect(db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version).toBe(2);
    expect(db.query("SELECT id FROM entries").all()).toEqual([]);
    expect(db.query("SELECT snapshot_id FROM artifacts").all()).toEqual([]);
    const disk = cache(root);
    await disk.write("/repo", { sha: "a".repeat(40), value: "new" });
    await disk.writeLog("/repo", "a".repeat(40), "job", "new log");
    expect(await disk.readLog("/repo", "a".repeat(40), "job")).toBe("new log");
  });

  test("unknown schema stays intact instead of resetting data", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const sha = "a".repeat(40);
    await disk.write("/repo", { sha, value: "keep" });
    await disk.writeLog("/repo", sha, "job", "keep log");
    providerCacheDatabase(root).exec("PRAGMA user_version = 99;");
    closeProviderCaches(root);
    expect(await disk.read("/repo", sha)).toBeNull();
    expect(await disk.readLog("/repo", sha, "job")).toBeNull();
    await disk.write("/repo", { sha, value: "must not overwrite" });
    const db = new Database(join(root, "cache.sqlite"));
    try {
      expect(db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version).toBe(99);
      expect(decodeBody(db.query<{ body: Uint8Array }, []>("SELECT body FROM entry_logs").get()?.body)).toBe(
        "keep log",
      );
      expect(
        JSON.parse(decodeBody(db.query<{ body: Uint8Array }, []>("SELECT body FROM entry_bodies").get()?.body) ?? "")
          .value,
      ).toBe("keep");
    } finally {
      db.close();
    }
  });

  test("second connection can read and write, contention is bounded and nonfatal", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const sha = "a".repeat(40);
    await disk.write("/repo", { sha, value: "first" });
    const second = new Database(join(root, "cache.sqlite"));
    try {
      expect(second.query("SELECT sha FROM entries").all()).toHaveLength(1);
      second.query("UPDATE entry_bodies SET body = ?").run(encodeBody(JSON.stringify({ sha, value: "second" })));
      expect((await disk.read("/repo", sha))?.value).toBe("second");
      // Counted, not timed (a loaded runner stretches the time): a write meeting the lock waits the busy timeout once and
      // reports it; reads while it's held wait on nothing.
      const reported = spyOn(providerCacheRegistry, "reportError");
      second.exec("BEGIN IMMEDIATE;");
      // It waits out the pause, and writes once the lock is let go: a scan that cost minutes isn't lost to it.
      const locked = disk.write("/repo", { sha: "b".repeat(40), value: "locked" });
      await waitFor(() => reported.mock.calls.length > 0);
      for (let index = 0; index < 10; index++) expect((await disk.read("/repo", sha))?.value).toBe("second");
      expect(reported).toHaveBeenCalledTimes(1);
      second.exec("ROLLBACK;");
      await locked;
      expect(reported).toHaveBeenCalledTimes(1);
      reported.mockRestore();
      expect((await disk.read("/repo", "b".repeat(40)))?.value).toBe("locked");
      await disk.write("/repo", { sha, value: "recovered" });
      expect((await disk.read("/repo", sha))?.value).toBe("recovered");
    } finally {
      second.close();
    }
  });

  test("queued snapshot writes wait out the contention cooldown, and are written once the lock is let go", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const shas = Array.from({ length: 10 }, (_, index) => index.toString(16).padStart(40, "0"));
    await disk.write("/repo", { sha: "f".repeat(40), value: "keep" });
    const writer = new Database(join(root, "cache.sqlite"));
    const reported = spyOn(providerCacheRegistry, "reportError");
    try {
      writer.exec("BEGIN IMMEDIATE;");
      const writes = Promise.all(shas.map(sha => disk.write("/repo", { sha, value: "waited" })));
      await waitFor(() => reported.mock.calls.length > 0);
      writer.exec("ROLLBACK;");
      await writes;
      // The first met the lock; the cooldown kept the other nine from waiting on it too.
      expect(reported).toHaveBeenCalledTimes(1);
      expect((await disk.list("/repo")).sort()).toEqual([...shas, "f".repeat(40)]);
    } finally {
      reported.mockRestore();
      writer.close();
    }
  });

  test("queued log writes wait out the contention cooldown, and are written once the lock is let go", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const sha = "a".repeat(40);
    await disk.write("/repo", { sha, value: "keep" });
    const writer = new Database(join(root, "cache.sqlite"));
    const reported = spyOn(providerCacheRegistry, "reportError");
    try {
      writer.exec("BEGIN IMMEDIATE;");
      // Sonar's issues are written once, as a log: a moment's lock must not lose them.
      const writes = Promise.all(
        Array.from({ length: 10 }, (_, index) => disk.writeLog("/repo", sha, `issues-${index}`, `log ${index}`)),
      );
      await waitFor(() => reported.mock.calls.length > 0);
      writer.exec("ROLLBACK;");
      await writes;
      // The first met the lock; the cooldown kept the other nine from waiting on it too.
      expect(reported).toHaveBeenCalledTimes(1);
      for (let index = 0; index < 10; index++)
        expect(await disk.readLog("/repo", sha, `issues-${index}`)).toBe(`log ${index}`);
    } finally {
      reported.mockRestore();
      writer.close();
    }
  });

  test("queued eviction writes respect contention cooldown", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const sha = "a".repeat(40);
    await disk.write("/repo", { sha, value: "keep" });
    await disk.writeLog("/repo", sha, "job", "keep log");
    const writer = new Database(join(root, "cache.sqlite"));
    // Each write that meets the lock waits SQLite's busy timeout (100 ms) and reports it: counted, not timed (a loaded
    // runner stretches the time).
    const reported = spyOn(providerCacheRegistry, "reportError");
    try {
      writer.exec("BEGIN IMMEDIATE;");
      await Promise.all(Array.from({ length: 10 }, () => disk.evictForRepo("/repo")));
      // The first meets the lock; the cooldown keeps the other nine from waiting on it too.
      expect(reported).toHaveBeenCalledTimes(1);
      expect(await disk.list("/repo")).toEqual([sha]);
      expect(await disk.readLog("/repo", sha, "job")).toBe("keep log");
      expect(providerCacheDatabase(root).query("SELECT entry_id FROM entry_logs").all()).toHaveLength(1);
      writer.exec("ROLLBACK;");
    } finally {
      reported.mockRestore();
      writer.close();
    }
  });

  test("a current cache file opens and reads while another process holds its write lock; an older one gets its new tables", async () => {
    const root = await cacheRoot();
    const sha = "a".repeat(40);
    await cache(root).write("/repo", { sha, value: "kept" });
    closeProviderCaches(root);
    const other = new Database(join(root, "cache.sqlite"));
    try {
      // Another codepulse writing: opening needs no schema change, so it reads at once instead of failing.
      other.exec("BEGIN IMMEDIATE;");
      const reported = spyOn(providerCacheRegistry, "reportError");
      expect((await cache(root).read("/repo", sha))?.value).toBe("kept");
      expect(reported).not.toHaveBeenCalled();
      reported.mockRestore();
      other.exec("ROLLBACK;");
      closeProviderCaches(root);
      // A version 2 file from before the logs had a table of their own: opening adds it, and keeps the entries.
      other.exec("DROP TABLE entry_logs;");
      const disk = cache(root);
      expect((await disk.read("/repo", sha))?.value).toBe("kept");
      await disk.writeLog("/repo", sha, "job", "a log");
      expect(await disk.readLog("/repo", sha, "job")).toBe("a log");
    } finally {
      other.close();
    }
  });

  test("temporary startup contention recovers instead of disabling cache for session", async () => {
    const root = await cacheRoot();
    const writer = new Database(join(root, "cache.sqlite"));
    try {
      writer.exec("PRAGMA journal_mode = WAL; BEGIN IMMEDIATE;");
      const disk = cache(root);
      const sha = "a".repeat(40);
      expect(await disk.read("/repo", sha)).toBeNull();
      writer.exec("ROLLBACK;");
      // Past the 1 s write cooldown without waiting.
      spyOn(monotonic, "monotonicNow").mockReturnValue(monotonic.monotonicNow() + 1_050);
      await disk.write("/repo", { sha, value: "recovered" });
      await disk.writeLog("/repo", sha, "job", "recovered log");
      expect((await disk.read("/repo", sha))?.value).toBe("recovered");
      expect(await disk.readLog("/repo", sha, "job")).toBe("recovered log");
    } finally {
      writer.close();
    }
  });

  test("bad DB is preserved and cache failure doesn't lose live results", async () => {
    const root = await cacheRoot();
    const path = join(root, "cache.sqlite");
    await writeFile(path, "broken database");
    const disk = cache(root);
    clearDebugEvents();
    await disk.write("/repo", { sha: "a".repeat(40), value: "live" });
    expect(await disk.read("/repo", "a".repeat(40))).toBeNull();
    expect(await disk.list("/repo")).toEqual([]);
    expect(await readFile(path, "utf8")).toBe("broken database");
    expect(getDebugEvents().some(event => event.message.startsWith("Provider cache:"))).toBe(true);
  });

  test("stores arbitrary log keys as bound data without creating text files", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const sha = "a".repeat(40);
    await disk.write("/repo", { sha, value: "parent" });
    const key = "../../escape'; DROP TABLE snapshots; --";
    const log = "line one\n雪 '\"\n".repeat(10_000);
    await disk.writeLog("/repo", sha, key, log);
    expect(await disk.readLog("/repo", sha, key)).toBe(log);
    await disk.writeLog("/repo", sha, key, "updated");
    expect(await disk.readLog("/repo", sha, key)).toBe("updated");
    expect(providerCacheDatabase(root).query("SELECT entry_id FROM entry_logs").all()).toHaveLength(1);
    closeProviderCaches(root);
    expect(await disk.readLog("/repo", sha, key)).toBe("updated");
    expect(await Bun.file(join(root, "test")).exists()).toBe(false);
    expect(await Bun.file(join(root, "escape")).exists()).toBe(false);
  });

  test("does not read or migrate legacy JSON snapshots or text logs", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const sha = "a".repeat(40);
    const hash = createHash("sha256").update(resolve("/repo")).digest("hex");
    const directory = join(root, "test", hash);
    await mkdir(join(directory, "logs"), { recursive: true });
    const path = join(directory, `${sha}.json`);
    await writeFile(path, JSON.stringify({ sha, value: "legacy" }));
    const logPath = join(directory, "logs", `${sha}_job.txt`);
    await writeFile(logPath, "legacy log");
    expect(await disk.read("/repo", sha)).toBeNull();
    await disk.write("/repo", { sha, value: "new" });
    expect(await disk.readLog("/repo", sha, "job")).toBeNull();
    expect(await Bun.file(path).exists()).toBe(true);
    expect(await readFile(logPath, "utf8")).toBe("legacy log");
  });

  test.skipIf(process.platform === "win32")(
    "restricts DB and journal file permissions for snapshots and logs",
    async () => {
      const root = await cacheRoot();
      const disk = cache(root);
      const sha = "a".repeat(40);
      await disk.write("/repo", { sha, value: "n" });
      await disk.writeLog("/repo", sha, "job", "log");
      for (const path of [join(root, "cache.sqlite"), join(root, "cache.sqlite-wal"), join(root, "cache.sqlite-shm")]) {
        expect((await stat(path)).mode & 0o777).toBe(0o600);
      }
    },
  );
});

test("mergeById lets incoming values win without dropping other IDs", () => {
  expect(
    mergeById(
      [{ id: "a", n: 1 }],
      [
        { id: "a", n: 2 },
        { id: "b", n: 3 },
      ],
    ),
  ).toEqual([
    { id: "a", n: 2 },
    { id: "b", n: 3 },
  ]);
});

describe("peekAll", () => {
  test("returns every snapshot of one repository without marking any as used", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const a = "a".repeat(40);
    const b = "b".repeat(40);
    await disk.write("/repo", { sha: a, value: "a" });
    await disk.write("/repo", { sha: b, value: "b" });
    await disk.write("/other", { sha: a, value: "other" });
    setAccess(root, a, 1_000);
    setAccess(root, b, 2_000);
    const entries = await disk.peekAll("/repo");
    expect(entries.map(entry => entry.value).sort()).toEqual(["a", "b"]);
    // Eviction order stays as it was: peeking is not a use.
    const accessed = providerCacheDatabase(root)
      .query<{ accessed_at: number }, []>("SELECT accessed_at FROM entries ORDER BY accessed_at")
      .all()
      .map(row => row.accessed_at);
    expect(accessed).toEqual([1_000, 1_000, 2_000]);
  });

  test("the commits it reads come out as each one's own read: missing, stale, damaged, older forms and both layouts", async () => {
    const now = new Date("2026-06-01T12:00:00.000Z").getTime();
    setSystemTime(now);
    const sha = (n: number) => n.toString(16).padStart(40, "0");
    const window = Array.from({ length: 10 }, (_, index) => sha(index + 1));
    /** The same cache in each root: commit 10 missing, 11 and 12 below the window. */
    const fixture = async (root: string) => {
      const disk = cache(root);
      for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12]) await disk.write("/repo", { sha: sha(n), value: `v${n}` });
      const db = providerCacheDatabase(root);
      const body = (n: number, value: Uint8Array) =>
        db
          .query("UPDATE entry_bodies SET body = ? WHERE entry_id = (SELECT id FROM entries WHERE sha = ?)")
          .run(value, sha(n));
      // Damaged on disk, another commit's, a later codepulse's, without its body, an older form, not JSON.
      body(3, new Uint8Array([0x43, 0x50, 1, 0, 0, 0, 0, 0, 0x7b]));
      body(4, encodeBody(JSON.stringify({ sha: sha(5), value: "another commit's" })));
      const later = encodeBody(JSON.stringify({ sha: sha(5), value: "later" }));
      later[2] = 2;
      body(5, later);
      db.query("DELETE FROM entry_bodies WHERE entry_id = (SELECT id FROM entries WHERE sha = ?)").run(sha(6));
      body(9, encodeBody(JSON.stringify({ sha: sha(9) })));
      body(12, encodeBody("not json"));
      db.query("UPDATE entries SET accessed_at = ?").run(now - 2 * TOUCH_EVERY_MS);
      setAccess(root, sha(2), now - 60_000);
      // An older codepulse's rows over two of them: one it reads first, one in a form no longer read.
      const { hash, path } = await repositoryIdentity("/repo");
      const legacy = db.query(
        "INSERT INTO snapshots (provider, repo_hash, repo_path, sha, payload, accessed_at) VALUES ('test', ?, ?, ?, ?, ?)",
      );
      legacy.run(hash, path, sha(7), JSON.stringify({ sha: sha(7), value: "legacy" }), now - 2 * TOUCH_EVERY_MS);
      legacy.run(hash, path, sha(8), JSON.stringify({ sha: sha(8) }), now - 2 * TOUCH_EVERY_MS);
      return disk;
    };
    const state = (root: string) =>
      providerCacheDatabase(root)
        .query(`
          SELECT 'entries' AS layout, sha, accessed_at, (SELECT body FROM entry_bodies WHERE entry_id = id) AS body
          FROM entries UNION ALL SELECT 'snapshots', sha, accessed_at, payload FROM snapshots ORDER BY layout, sha`)
        .all();
    const values = (entries: (Entry | null)[]) => entries.map(entry => entry?.value ?? null);

    // As the commits were read before: each read on its own, beside a peek of them all.
    const apart = await cacheRoot();
    const before = await fixture(apart);
    const peekedApart = await before.peekAll("/repo");
    const readApart = await Promise.all(window.map(sha => before.read("/repo", sha)));
    const together = await cacheRoot();
    const after = await fixture(together);
    const peekedTogether = await after.peekAll("/repo", { read: window });
    const readTogether = window.map(sha => peekedTogether.find(entry => entry.sha === sha) ?? null);

    expect(values(readTogether)).toEqual(values(readApart));
    expect(values(readTogether)).toEqual(["v1", "v2", null, null, null, null, "legacy", null, null, null]);
    expect(values(peekedTogether)).toEqual(values(peekedApart));
    // The same marked as used (1 and the old layout's 7, not the fresh 2 nor 11 below the window), the same deleted
    // (3, 4, 6, 9 and the old row of 8, not a later codepulse's 5 nor 12 below the window).
    expect(state(together)).toEqual(state(apart));
    expect(state(together).map(row => (row as { sha: string }).sha)).toEqual([1, 2, 5, 7, 8, 11, 12, 7].map(sha));
    expect(values(await after.peekAll("/repo"))).toEqual(values(await before.peekAll("/repo")));
  });
});

describe("read without touch", () => {
  test("returns the snapshot and leaves its last access alone", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const sha = "c".repeat(40);
    await disk.write("/repo", { sha, value: "c" });
    setAccess(root, sha, 1_000);
    expect((await disk.read("/repo", sha, { touch: false }))?.value).toBe("c");
    const accessed = () =>
      providerCacheDatabase(root).query<{ accessed_at: number }, []>("SELECT accessed_at FROM entries").get()
        ?.accessed_at;
    expect(accessed()).toBe(1_000);
    await disk.read("/repo", sha);
    expect(accessed()).not.toBe(1_000);
  });
});

test("a read that meets a moment's lock waits it out and reads the entry, not none", async () => {
  const root = await cacheRoot();
  const disk = cache(root);
  const sha = "d".repeat(40);
  await disk.write("/repo", { sha, value: "kept" });
  // SQLite's own lock, and the pause after one, before this codepulse opened the file.
  for (const busy of [
    Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" }),
    new CachePausedError(),
  ]) {
    const opened = spyOn(providerCacheRegistry, "database").mockImplementationOnce(() => {
      throw busy;
    });
    try {
      // None would make a scanned commit show as not scanned until the provider starts over.
      expect((await disk.read("/repo", sha, { touch: false }))?.value).toBe("kept");
      expect(opened.mock.calls.length).toBeGreaterThan(1);
    } finally {
      opened.mockRestore();
    }
  }
});

test("every read that meets a lock as the file opens waits out the pause after it and reads what is there", async () => {
  const root = await cacheRoot();
  const sha = "d".repeat(40);
  const summary = {
    of: (entry: Entry) => entry.value,
    is: (value: unknown): value is string => typeof value === "string",
  };
  const registry = new ProviderCacheRegistry();
  const disk = new ShaSqliteCache<Entry, string>({
    root,
    provider: "test",
    isEntry,
    invalidMessage: "bad",
    summary,
    registry,
  });
  await disk.write("/repo", { sha, value: "kept" });
  await disk.writeLog("/repo", sha, "job", "a log");
  registry.close();
  // Another codepulse's lock as this one opens the file: reported, it pauses the cache for a second.
  spyOn(registry, "database").mockImplementationOnce(() => {
    const busy = Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });
    registry.reportError(resolve(root), busy);
    throw busy;
  });
  try {
    expect(
      await Promise.all([
        disk.read("/repo", sha, { touch: false }).then(entry => entry?.value),
        disk.list("/repo"),
        disk.peekAll("/repo"),
        disk.peekSummaries("/repo"),
        disk.readLog("/repo", sha, "job"),
      ]),
    ).toEqual(["kept", [sha], [{ sha, value: "kept" }], ["kept"], "a log"]);
  } finally {
    registry.close();
  }
});

test("a read woken a moment before its pause ends (a timer early on Windows) waits that moment out, not giving up", async () => {
  const root = await cacheRoot();
  const sha = "d".repeat(40);
  const registry = new ProviderCacheRegistry();
  const disk = new ShaSqliteCache<Entry>({ root, provider: "test", isEntry, invalidMessage: "bad", registry });
  await disk.write("/repo", { sha, value: "kept" });
  registry.close();
  const open = registry.database.bind(registry);
  let opens = 0;
  spyOn(registry, "database").mockImplementation(at => {
    opens++;
    if (opens === 1) throw Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });
    if (opens === 2) throw new CachePausedError();
    return open(at);
  });
  // The first wait is for a pause; woken, 3 ms of it are left.
  spyOn(registry, "writePause").mockImplementation(() => (opens === 1 ? 20 : opens === 2 ? 3 : 0));
  try {
    expect((await disk.read("/repo", sha, { touch: false }))?.value).toBe("kept");
  } finally {
    registry.close();
  }
});

describe("merge without touch", () => {
  test("writes the merged snapshot and leaves its last access alone; one the cache no longer has stays gone", async () => {
    const root = await cacheRoot();
    const disk = cache(root);
    const sha = "d".repeat(40);
    const fresh = "e".repeat(40);
    await disk.write("/repo", { sha, value: "old" });
    setAccess(root, sha, 1_000);
    await disk.mergeMany(
      "/repo",
      [
        { sha, incoming: ["new"] },
        { sha: fresh, incoming: ["fresh"] },
      ],
      (entrySha, _existing, incoming) => ({ sha: entrySha, value: incoming[0] ?? "" }),
      () => true,
      { touch: false },
    );
    expect((await disk.read("/repo", sha, { touch: false }))?.value).toBe("new");
    const accessed = (of: string) =>
      providerCacheDatabase(root)
        .query<{ accessed_at: number }, [string]>("SELECT accessed_at FROM entries WHERE sha = ?")
        .get(of)?.accessed_at;
    expect(accessed(sha)).toBe(1_000);
    // Writing it back would evict another commit's snapshot and logs in its place.
    expect(accessed(fresh)).toBeUndefined();
  });
});

test("a read counts as a use at most once an hour, so reading again soon writes nothing", async () => {
  const root = await cacheRoot();
  const disk = cache(root);
  const sha = "a".repeat(40);
  const accessed = () =>
    (
      providerCacheDatabase(root)
        .query<{ accessed_at: number }, [string]>("SELECT accessed_at FROM entries WHERE sha = ?")
        .get(sha) as { accessed_at: number }
    ).accessed_at;
  setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  await disk.write("/repo", { sha, value: "one" });
  const written = accessed();
  // Read again a minute later: still the time it was written.
  setSystemTime(new Date(written + 60_000));
  expect((await disk.read("/repo", sha))?.value).toBe("one");
  expect(accessed()).toBe(written);
  // An hour on: the read counts.
  setSystemTime(new Date(written + TOUCH_EVERY_MS + 1));
  await disk.read("/repo", sha);
  expect(accessed()).toBe(written + TOUCH_EVERY_MS + 1);
});

test("a merge prepared before the write lock is merged again when another codepulse wrote the entry meanwhile", async () => {
  const root = await cacheRoot();
  const disk = cache(root);
  const sha = "a".repeat(40);
  await disk.write("/repo", { sha, value: "first" });
  const other = new Database(join(root, "cache.sqlite"));
  const merged: string[] = [];
  try {
    await disk.mergeMany("/repo", [{ sha, incoming: ["mine"] }], (entrySha, existing, incoming) => {
      merged.push(existing?.value ?? "");
      // Another window saves its own result between this merge and the write.
      if (merged.length === 1)
        other.query("UPDATE entry_bodies SET body = ?").run(encodeBody(JSON.stringify({ sha, value: "first+theirs" })));
      return { sha: entrySha, value: [existing?.value, ...incoming].join("+") };
    });
  } finally {
    other.close();
  }
  expect(merged).toEqual(["first", "first+theirs"]);
  expect((await disk.read("/repo", sha))?.value).toBe("first+theirs+mine");
  // Nobody in between: merged once, the write lock held only to write it.
  merged.length = 0;
  await disk.mergeMany("/repo", [{ sha, incoming: ["again"] }], (entrySha, existing, incoming) => {
    merged.push(existing?.value ?? "");
    return { sha: entrySha, value: [existing?.value, ...incoming].join("+") };
  });
  expect(merged).toEqual(["first+theirs+mine"]);
});

test("a repository's identity is found once, and a path made later is found by its real path", async () => {
  const root = await mkdtemp(join(tmpdir(), "codepulse-identity-"));
  roots.push(root);
  const repo = join(root, "repo");
  const link = join(root, "link");
  // Not there yet: its resolved path, not kept.
  const before = await repositoryIdentity(link);
  expect(before.path).toBe(resolve(link));
  await mkdir(repo);
  await symlink(repo, link, process.platform === "win32" ? "junction" : "dir");
  const first = await repositoryIdentity(link);
  expect(first.path).not.toBe(before.path);
  const real = await repositoryIdentity(repo);
  expect(first.hash).toBe(real.hash);
  // Its real path is kept (as its real path, a temporary folder can be under a link itself).
  expect(await repositoryIdentity(real.path)).toBe(await repositoryIdentity(real.path));
});

test.skipIf(process.platform === "win32")(
  "a repository opened through a link is looked up each time: a link pointed elsewhere finds that one's cache",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "codepulse-identity-"));
    roots.push(root);
    const [shop, docs, link] = ["shop", "docs", "link"].map(name => join(root, name)) as [string, string, string];
    await mkdir(shop);
    await mkdir(docs);
    await symlink(shop, link, "dir");
    expect((await repositoryIdentity(link)).hash).toBe((await repositoryIdentity(shop)).hash);
    await unlink(link);
    await symlink(docs, link, "dir");
    expect((await repositoryIdentity(link)).hash).toBe((await repositoryIdentity(docs)).hash);
  },
);
