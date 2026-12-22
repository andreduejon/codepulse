/**
 * The open cache databases, one per folder, and what belongs to each: whether a write may go ahead, the listeners told
 * about writes, and each repository's identity in the cache.
 */
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, mkdirSync, openSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { addDebugEvent, redactDebugValue } from "../../core/debug-events";
import { monotonicNow, NEVER } from "../../core/monotonic";
import { RECENT_APPS, rememberRecent } from "../../core/recent";
import { storageRoot } from "../system/storage-path";
import { prepareCacheSchema } from "./schema";

export const DEFAULT_PROVIDER_CACHE_ROOT = storageRoot("cache");

/** Another codepulse holds the file: a moment's pause, not a cache that fails. */
export function isCacheBusy(error: unknown): boolean {
  return !!(
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string" &&
    (error.code.startsWith("SQLITE_BUSY") || error.code.startsWith("SQLITE_LOCKED"))
  );
}

/** The cache not opened while a busy one's pause lasts: a read waits it out, as it does SQLite's own lock. */
export class CachePausedError extends Error {
  constructor() {
    super("Provider cache temporarily busy.");
  }
}

/** Another codepulse holds the file, or its pause lasts: a read waits a moment and tries again. */
export const isCacheBusyRead = (error: unknown): boolean => isCacheBusy(error) || error instanceof CachePausedError;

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

  /** A write that started at `epoch` may go ahead: not suspended, not invalidated since, not paused after a busy one. */
  canWrite(root: string, epoch: number): boolean {
    return (
      !this.suspendedRoots.has(root) &&
      epoch === this.writeEpoch(root) &&
      monotonicNow() >= (this.writesBlockedUntil.get(root) ?? NEVER)
    );
  }

  /** How long writes stay paused after a busy database, in milliseconds: 0 when they aren't. */
  writePause(root: string): number {
    return Math.max(0, (this.writesBlockedUntil.get(root) ?? NEVER) - monotonicNow());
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
    if (monotonicNow() < (this.writesBlockedUntil.get(directory) ?? NEVER)) throw new CachePausedError();
    let db: Database | undefined;
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const path = join(directory, "cache.sqlite");
      closeSync(openSync(path, "a", 0o600));
      if (process.platform !== "win32") chmodSync(path, 0o600);
      db = new Database(path, { strict: true });
      prepareCacheSchema(db);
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
/**
 * Each repository's identity, found once: every cache read and write asks for it. Only a path that exists and is its
 * own real path is kept: a repository made later is still found by its real path, and one opened through a link is
 * looked up each time, so a link pointed at another repository finds that one's cache. Only the last few repositories'
 * (`RECENT_APPS`): an older one's is found again.
 */
let identities = new Map<string, { hash: string; path: string }>();

export const closeProviderCaches = (root?: string): void => {
  identities.clear();
  providerCacheRegistry.close(root);
};

export async function repositoryIdentity(repoPath: string): Promise<{ hash: string; path: string }> {
  const resolved = resolve(repoPath);
  const known = identities.get(resolved);
  if (known) return known;
  let path = resolved;
  let real = false;
  try {
    path = await realpath(path);
    real = true;
  } catch {}
  const identity = Object.freeze({ path, hash: createHash("sha256").update(path).digest("hex") });
  if (real && path === resolved) identities = rememberRecent(identities, resolved, identity, RECENT_APPS);
  return identity;
}
