/**
 * OpenShift's live session: the list of what runs in each namespace, then a watch of each kind in each namespace from
 * that list's version, read again whenever one ends. A session owns what it gathers between builds of the commits (a
 * rollout's burst of events) and stops it when it ends; a newer session stops the one before it.
 */

import { sleep } from "../abort";
import { debugError } from "../banner";
import { monotonicNow } from "../monotonic";
import { OPENSHIFT_BANNER } from "./banner";
import { keepFailedLiveSlices } from "./commit-data";
import { metadata, openShiftKindPath, str } from "./resources";
import {
  OPENSHIFT_WATCH_KINDS,
  type OpenShiftClusterConfig,
  type OpenShiftFetchOptions,
  type OpenShiftInventoryMode,
  type OpenShiftListedInventory,
  type OpenShiftLiveState,
  type OpenShiftWatchResult,
} from "./types";
import type { OpenShiftWatchEvent } from "./watch";

/** How long a burst of watch events (a rollout) is gathered before the commits are built again. */
const WATCH_BURST_MS = 100;

/** What a session asks the cluster: the live list, and a watch of one kind from its version. */
export interface WatchApi {
  fetchOpenShiftResources: (
    config: OpenShiftClusterConfig,
    token: string,
    signal?: AbortSignal,
    mode?: OpenShiftInventoryMode,
    options?: OpenShiftFetchOptions,
  ) => Promise<OpenShiftListedInventory>;
  watchOpenShiftStream: (
    serverUrl: string,
    token: string,
    path: string,
    resourceVersion: string,
    signal: AbortSignal,
    onEvent: (event: OpenShiftWatchEvent) => void,
  ) => Promise<OpenShiftWatchResult>;
}

export interface WatchSessionPorts {
  api: WatchApi;
  config: () => OpenShiftClusterConfig;
  /** The token for this config, or null when there is none. */
  token: () => Promise<string | null>;
  /** The first wait before a dropped watch starts again, doubled up to 10 s (1 s by default). */
  retryDelayMs?: number;
  onLiveState: (state: OpenShiftLiveState) => void;
  /** The live list as the service keeps it: a session's list keeps the slices a failed request left as they were. */
  listed: () => Readonly<OpenShiftListedInventory> | null;
  setListed: (listed: OpenShiftListedInventory) => void;
  /** Takes a watch's event into the live list the service keeps (ignored while there is none). */
  applyEvent: (event: OpenShiftWatchEvent) => "gone" | "applied" | "ignored";
  /** Builds the commits from the live list. */
  apply: (listed: OpenShiftListedInventory) => void;
  /** The live list's own status: a failed or partial list, refused watches. */
  setStatus: (kind: "error" | "warning", message: string) => void;
  clearStatus: () => void;
  /** An expired token: the session stops, and nothing asks again until a retry. */
  freeze: () => void;
}

export interface WatchSessions {
  /** Runs a session until `signal` aborts or it stops being current (another repository, a newer epoch). */
  run: (signal: AbortSignal, isCurrent: () => boolean) => Promise<void>;
  /** Drops the events gathered and not built yet: the commits are built from the whole list now, or cleared. */
  cancelFlush: () => void;
}

/** How long its watches must last before the list is read again soon after they end: else the wait grows. */
const WATCH_LASTED_MS = 10_000;

export function createWatchSessions(ports: WatchSessionPorts): WatchSessions {
  let generation = 0;
  /** The watch events taken since the commits were last built from the list: they are built once, a moment later. */
  let flush: ReturnType<typeof setTimeout> | undefined;
  const cancelFlush = () => {
    clearTimeout(flush);
    flush = undefined;
  };

  async function run(signal: AbortSignal, isCurrent: () => boolean): Promise<void> {
    const token = await ports.token();
    if (!token || signal.aborted || !isCurrent()) return;
    const gen = ++generation;
    // A session before it that hasn't ended yet builds nothing more: this one builds from its own list.
    cancelFlush();
    const baseDelayMs = ports.retryDelayMs ?? 1000;
    let delayMs = baseDelayMs;
    /** Watches the cluster refused: not asked again this session, and their warning stays. */
    const denied = new Set<string>();
    ports.onLiveState("loading");
    try {
      while (!signal.aborted && isCurrent()) {
        try {
          ports.onLiveState("loading");
          const listed = await ports.api.fetchOpenShiftResources(ports.config(), token, signal, "live", {
            commitShas: [],
          });
          if (signal.aborted || !isCurrent()) return;
          if (listed.failure === "auth") {
            ports.freeze();
            ports.setStatus("error", OPENSHIFT_BANNER.tokenExpired);
            return;
          }
          // Every request failed: keep the last live data visible, report, and retry with backoff.
          if (listed.successfulRequests === 0 && listed.error) {
            ports.setStatus("error", listed.error);
            // Waiting to ask again is not fetching: the tab says the error, and Reload commit asks at once.
            ports.onLiveState("idle");
            await sleep(delayMs, signal);
            delayMs = Math.min(delayMs * 2, 10_000);
            continue;
          }
          const merged = keepFailedLiveSlices(ports.listed(), listed);
          ports.setListed(merged);
          ports.apply(merged);
          if (listed.error) ports.setStatus("warning", listed.error);
          else if (denied.size > 0) ports.setStatus("warning", OPENSHIFT_BANNER.watchDenied);
          else ports.clearStatus();
          const child = new AbortController();
          const onAbort = () => child.abort();
          signal.addEventListener("abort", onAbort, { once: true });
          const onEvent = (event: OpenShiftWatchEvent) => {
            // A watch of a session that ended (one of its watches failed) changes nothing any more.
            if (child.signal.aborted || signal.aborted || !isCurrent()) return;
            const result = ports.applyEvent(event);
            if (result === "gone") {
              child.abort();
              return;
            }
            // A rollout sends many events at once: the list takes each now, the commits and badges follow once.
            if (result === "applied" && !flush) {
              flush = setTimeout(() => {
                flush = undefined;
                const now = ports.listed();
                // Only the session that gathered it builds: not one cancelled or followed by another meanwhile.
                if (!signal.aborted && gen === generation && isCurrent() && now) ports.apply(now);
              }, WATCH_BURST_MS);
            }
          };
          const watches = ports.config().namespaces.flatMap(ns =>
            OPENSHIFT_WATCH_KINDS.map(kind => {
              const key = `${ns}:${kind}`;
              const resourceVersion = listed.resourceVersions.get(key);
              if (!resourceVersion || resourceVersion === "0" || denied.has(key)) return null;
              // One watch that ends ends the others too: the list is read again and every watch starts from it, so
              // none stays stale behind ones still open. A refused one is said at once and the others go on. A quiet
              // one (a namespace where nothing happens, on a cluster that sends no bookmarks) watches again on its
              // own from the last version it heard: the server says if that is gone. After a list that partly
              // failed, a quiet one reads the list again instead, so what failed is asked again on a quiet cluster.
              const watch = (from: string): Promise<OpenShiftWatchResult> => {
                let heard = from;
                return ports.api
                  .watchOpenShiftStream(
                    ports.config().serverUrl,
                    token,
                    openShiftKindPath(ns, kind),
                    from,
                    child.signal,
                    event => {
                      heard = str(metadata(event.object).resourceVersion) ?? heard;
                      onEvent(event);
                    },
                  )
                  .then(result =>
                    result === "quiet" && !child.signal.aborted && listed.failures.length === 0 ? watch(heard) : result,
                  );
              };
              return watch(resourceVersion).then(result => {
                if (result !== "forbidden") child.abort();
                else if (!signal.aborted && isCurrent()) {
                  denied.add(key);
                  ports.setStatus("warning", OPENSHIFT_BANNER.watchDenied);
                }
                return result;
              });
            }),
          );
          const running = watches.filter((job): job is NonNullable<typeof job> => job !== null);
          // Every watch refused: nothing would ever end to read the list again.
          if (running.length === 0 && denied.size > 0) {
            signal.removeEventListener("abort", onAbort);
            return;
          }
          ports.onLiveState(running.length > 0 ? "live" : "idle");
          const watchedFrom = monotonicNow();
          let results: Awaited<(typeof running)[number]>[] = [];
          try {
            results = running.length > 0 ? await Promise.all(running) : [];
          } finally {
            // Also when one failed (a reset connection): the others stop before the list is read again.
            child.abort();
            signal.removeEventListener("abort", onAbort);
          }
          if (signal.aborted || !isCurrent()) return;
          // Its watches ended: no longer live. Waiting to read the list again is not fetching (with nothing to watch
          // it was never live, and waits up to 10 s): the next read says it is.
          if (running.length > 0) ports.onLiveState("idle");
          if (results.includes("auth")) {
            ports.freeze();
            ports.setStatus("error", OPENSHIFT_BANNER.tokenExpired);
            return;
          }
          if (results.length > 0 && results.every(result => result === "forbidden")) {
            // The live list's own warning: a build inventory that lands later must not clear it, a good list after
            // Reload does.
            ports.setStatus("warning", OPENSHIFT_BANNER.watchDenied);
            return;
          }
          // Watches that lasted (the server ends each after a while) read the list again soon. Nothing to watch (no
          // kind gave a version to watch from), or watches ended at once (a proxy closing them): less often each time.
          const lasted = running.length > 0 && monotonicNow() - watchedFrom >= WATCH_LASTED_MS;
          if (lasted) delayMs = baseDelayMs;
          await sleep(delayMs, signal);
          if (!lasted) delayMs = Math.min(delayMs * 2, 10_000);
        } catch (err) {
          if (signal.aborted || !isCurrent()) return;
          debugError("OpenShift", err);
          ports.onLiveState("idle");
          try {
            await sleep(delayMs, signal);
            delayMs = Math.min(delayMs * 2, 10_000);
          } catch {
            return;
          }
        }
      }
    } finally {
      // A session that ends builds nothing after it: its last events' flush goes with it. A newer session's stays.
      if (gen === generation) {
        cancelFlush();
        ports.onLiveState("idle");
      }
    }
  }

  return { run, cancelFlush };
}
