/**
 * Shared primitives for polling provider services (GitHub, Jenkins, OpenShift, Sonar):
 * cache hydration, auth-freeze tracking, branch extraction, window refresh, and epoch-guarded token requests.
 */

import { abortError } from "./abort";
import type { GraphRow } from "./git/types";
import type { ProviderFailure } from "./provider-failure";
import type { ProviderView } from "./provider-model";
import type { ProviderAppPort, ProviderLifecycle } from "./provider-ports";
import { collectTopSHAs } from "./sha-selection";
import { refusingToken, type TokenPort, type TokenSettings } from "./token";

export interface ShaCachePort<Entry extends { sha: string }> {
  read: (repoPath: string, sha: string) => Promise<Entry | null>;
  /** Every entry, only shown; those of `read` are read (see the cache's `peekAll`). */
  peekAll: (repoPath: string, options?: { read?: readonly string[] }) => Promise<Entry[]>;
  mergeMany: <I>(
    repoPath: string,
    items: readonly { sha: string; incoming: readonly I[] }[],
    merge: (sha: string, existing: Entry | null, incoming: I[]) => Entry,
    isCurrent?: () => boolean,
    options?: { touch?: boolean },
  ) => Promise<number>;
}

export interface LogCachePort<Entry extends { sha: string }> extends ShaCachePort<Entry> {
  readLog: (repoPath: string, sha: string, key: string) => Promise<string | null>;
  writeLog: (repoPath: string, sha: string, key: string, log: string) => Promise<void>;
}

/** Branch names in the loaded graph (local, and remote without the remote's name). */
export function graphBranches(rows: readonly GraphRow[]): Set<string> {
  const names = new Set<string>();
  for (const row of rows) {
    for (const ref of row.commit.refs) {
      if (ref.type === "branch") names.add(ref.name);
      else if (ref.type === "remote") names.add(ref.name.slice(ref.name.indexOf("/") + 1));
    }
  }
  return names;
}

/** Tracks an auth freeze (401 stops automatic polls until an explicit Reload retries the token). */
export function createAuthFreeze(token: TokenPort, config: () => TokenSettings) {
  let frozen = false;
  let error: string | null = null;
  return {
    isFrozen: () => frozen,
    error: () => error,
    /** Returns false when frozen and not an explicit retry; lifts the freeze and retries token commands on retry. */
    beginFetch(retry?: boolean): boolean {
      if (frozen && !retry) return false;
      if (retry) {
        frozen = false;
        token.retry(config());
      }
      return true;
    },
    record(failure: ProviderFailure | undefined, message: string | null = null): void {
      if (failure !== "auth") return;
      frozen = true;
      error = message;
      token.refused(config());
    },
    reset(): void {
      frozen = false;
      error = null;
    },
  };
}

/**
 * Read target SHAs (and optionally all cached SHAs via peekAll) from disk while the epoch stays current. With every
 * cached SHA, the targets are read in the same peek: each entry decoded once.
 */
export async function readCachedEntries<Entry extends { sha: string }>(opts: {
  cache: Pick<ShaCachePort<Entry>, "read" | "peekAll">;
  repoPath: string;
  shas: readonly string[];
  everyCached: boolean;
  isCurrent: () => boolean;
}): Promise<{ read: Array<{ sha: string; entry: Entry | null }>; peeked: Entry[] } | null> {
  if (!opts.isCurrent()) return null;
  let read: Array<{ sha: string; entry: Entry | null }>;
  let peeked: Entry[] = [];
  if (opts.everyCached) {
    peeked = await opts.cache.peekAll(opts.repoPath, { read: opts.shas });
    const bySha = new Map(peeked.map(entry => [entry.sha.toLowerCase(), entry]));
    read = opts.shas.map(sha => ({ sha, entry: bySha.get(sha.toLowerCase()) ?? null }));
  } else {
    read = await Promise.all(opts.shas.map(async sha => ({ sha, entry: await opts.cache.read(opts.repoPath, sha) })));
  }
  return opts.isCurrent() ? { read, peeked } : null;
}

/** Reload the graph's fetch window and restart auto-refresh when the provider's own view is active. */
export async function refreshProviderWindow(
  app: ProviderAppPort,
  lifecycle: ProviderLifecycle,
  view: ProviderView,
  fetchDepth: number,
): Promise<void> {
  if (app.suspended()) return;
  const window = collectTopSHAs(app.graphRows(), fetchDepth);
  await lifecycle.fetchInitial(undefined, window, true, true);
  if (app.view() === view) lifecycle.startAutoRefresh();
}

/**
 * Epoch-guarded token acquisition + refusingToken(lifecycle.runRequest(...)) wrapper for on-demand reads. A read for
 * another repository or settings (the epoch moved on) gives `fallback`, or with `rejectStale` rejects as aborted: a
 * copy built of its reads is not copied with an empty part.
 */
export async function runTokenRequest<T>(opts: {
  app: ProviderAppPort;
  lifecycle: ProviderLifecycle;
  token: TokenPort;
  config: () => TokenSettings;
  missingError: () => string;
  fallback: T;
  rejectStale?: boolean;
  signal?: AbortSignal;
  run: (token: string, signal: AbortSignal | undefined, isCurrent: () => boolean) => Promise<T>;
}): Promise<T> {
  const epoch = opts.lifecycle.getEpoch();
  const repoPath = opts.app.repoPath();
  const isCurrent = () => opts.lifecycle.isCurrent(epoch, repoPath);
  const stale = (): T => {
    if (opts.rejectStale) throw abortError();
    return opts.fallback;
  };
  if (!isCurrent()) return stale();
  const cfg = opts.config();
  const token = await opts.token.get(cfg);
  if (!isCurrent()) return stale();
  if (!token) throw new Error(opts.missingError());
  const result = await refusingToken(
    opts.token,
    cfg,
    opts.lifecycle.runRequest(signal => opts.run(token, signal, isCurrent), opts.signal),
  );
  return isCurrent() ? result : stale();
}
