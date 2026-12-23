/**
 * OpenShift for one open repository, without any UI framework: the build list (which commits ran where), the live list
 * of what runs in each namespace and its watches, logs (followed or read), objects and events, what the cache keeps,
 * and the freeze after an expired token. When the build list is fetched is the fetch lifecycle's
 * (core/fetch-lifecycle.ts); when the live session runs is the adapter's (while a view shows live resources).
 *
 * Everything outside comes through ports; the Solid hook (providers/openshift/use-openshift.ts) builds them.
 */

import { debugError } from "../banner";
import type { ProviderFetchArgs } from "../fetch-lifecycle";
import { createAuthFreeze, runTokenRequest, type ShaCachePort } from "../polling-service";
import { failureOf } from "../provider-failure";
import type { ProviderAppPort, ProviderLifecycle } from "../provider-ports";
import type { ProviderCacheLimit } from "../provider-settings";
import { providerError, providerIdle, providerLoading, providerUnavailable, providerWarning } from "../provider-status";
import { collectTopSHAs } from "../sha-selection";
import type { TokenPort } from "../token";
import { OPENSHIFT_BANNER } from "./banner";
import { mergeById, type OpenShiftCachedBuild, type OpenShiftCacheEntry } from "./merge";
import { isTerminalBuildStatus, metadata, openShiftBuildLogUrl, openShiftPodLogUrl, str } from "./resources";
import { createOpenShiftStore, terminalBuildsOf } from "./store";
import type {
  OpenShiftClusterConfig,
  OpenShiftCommitData,
  OpenShiftEvent,
  OpenShiftFetchOptions,
  OpenShiftInventoryMode,
  OpenShiftInventoryResult,
  OpenShiftListedInventory,
  OpenShiftLiveState,
  OpenShiftProviderConfig,
  OpenShiftResource,
} from "./types";
import { mergeWarnings, type OpenShiftWarningList } from "./warnings";
import { appendOpenShiftLogFollow } from "./watch";
import { createWatchSessions, type WatchApi } from "./watch-session";

/** The cluster's API: the build list, the live session's list and watches (`WatchApi`), logs, objects and events. */
export interface OpenShiftApiPort extends WatchApi {
  /** The projects (namespaces) the token can see, by name, for the setup's list. */
  listProjects: (serverUrl: string, token: string, signal?: AbortSignal) => Promise<string[]>;
  fetchOpenShiftInventory: (
    config: OpenShiftClusterConfig,
    token: string,
    signal?: AbortSignal,
    mode?: OpenShiftInventoryMode,
    options?: OpenShiftFetchOptions,
  ) => Promise<OpenShiftInventoryResult>;
  fetchOpenShiftBuildLog: (
    serverUrl: string,
    token: string,
    namespace: string,
    buildName: string,
    signal?: AbortSignal,
  ) => Promise<string>;
  fetchOpenShiftPodLog: (
    serverUrl: string,
    token: string,
    namespace: string,
    podName: string,
    container?: string,
    signal?: AbortSignal,
  ) => Promise<string>;
  /** Streams a log from `url` until it ends or `signal` stops it. */
  followOpenShiftLog: (
    url: string,
    token: string,
    signal: AbortSignal,
    onChunk: (text: string) => void,
  ) => Promise<void>;
  fetchOpenShiftObject: (
    serverUrl: string,
    token: string,
    resource: OpenShiftResource,
    signal?: AbortSignal,
  ) => Promise<unknown>;
  fetchOpenShiftEvents: (
    serverUrl: string,
    token: string,
    resource: OpenShiftResource,
    signal?: AbortSignal,
  ) => Promise<OpenShiftEvent[]>;
  /** Every configured namespace's warnings. */
  fetchOpenShiftWarnings: (
    config: OpenShiftClusterConfig,
    token: string,
    signal?: AbortSignal,
  ) => Promise<OpenShiftWarningList>;
}

/** The cache: finished builds per commit, and build logs. */
export interface OpenShiftCachePort extends ShaCachePort<OpenShiftCacheEntry> {
  readLog: (repoPath: string, sha: string, namespace: string, name: string) => Promise<string | null>;
  writeLog: (repoPath: string, sha: string, namespace: string, name: string, log: string) => Promise<void>;
}

/**
 * What the app gives the provider from outside: its API, a cache with a limit, and the token in an environment
 * variable. The terminal app's are in src/adapters/openshift/adapters.ts.
 */
export interface OpenShiftAdapters {
  api: OpenShiftApiPort;
  cache: (maxEntries: ProviderCacheLimit) => OpenShiftCachePort;
  token: TokenPort;
}

export interface OpenShiftServicePorts {
  app: ProviderAppPort;
  api: OpenShiftApiPort;
  cache: () => OpenShiftCachePort;
  config: () => OpenShiftProviderConfig;
  token: TokenPort;
  lifecycle: () => ProviderLifecycle;
  onDataChange: () => void;
  /** The live list's state: `loading` while it is requested, `live` while watches stream. */
  onLiveState: (state: OpenShiftLiveState) => void;
  /** The live session should start again (a retry, a reset): the adapter runs a new one. */
  restartLive: () => void;
  /** The first wait before a dropped watch starts again, doubled up to 10 s (1 s by default): a test's shorter one. */
  watchRetryDelayMs?: number;
}

/** Merge each commit's incoming items into its cached snapshot, in one go, while `isCurrent`. */
async function persistMerged<I>(
  cache: OpenShiftCachePort,
  repoPath: string,
  shas: readonly string[],
  isCurrent: () => boolean,
  incomingFor: (sha: string) => I[],
  merge: (sha: string, existing: OpenShiftCacheEntry | null, incoming: I[]) => OpenShiftCacheEntry,
  /** `touch: false`: an entry only shown keeps its place for eviction. */
  options?: { touch?: boolean },
): Promise<void> {
  if (!isCurrent()) return;
  const items = shas.map(sha => ({ sha, incoming: incomingFor(sha) })).filter(item => item.incoming.length > 0);
  if (items.length === 0) return;
  await cache.mergeMany(repoPath, items, merge, isCurrent, options);
}

export function createOpenShiftService(ports: OpenShiftServicePorts) {
  const { app } = ports;
  const lifecycle = () => ports.lifecycle();
  const isAvailable = () => {
    const config = ports.config();
    return config.enabled && !!config.serverUrl.trim() && config.namespaces.length > 0 && ports.token.isSet(config);
  };

  const store = createOpenShiftStore();

  /** Links the listed warnings to the commits now held, attaches each commit's, and saves what is new. */
  function attachWarnings(): void {
    const { used, shown } = store.attachWarnings();
    if (used.length > 0) void persistHeld(used, true);
    if (shown.length > 0) void persistHeld(shown, false);
  }

  /**
   * Saves the commits' snapshots: what the cache has, with everything codepulse holds of each, read when the save starts
   * and again when the cache merges (a build may finish, or a refresh let the commit go, in between), then `fresh`
   * builds (the build list's). So a snapshot never has less than the cache has or the app holds at either read, and one
   * the cache limit dropped comes back whole. `touch: false` (an older commit only shown) only updates one the cache
   * still has.
   */
  async function persistHeld(
    shas: readonly string[],
    touch: boolean,
    fresh: ReadonlyMap<string, OpenShiftCachedBuild[]> = new Map(),
    epoch = lifecycle().getEpoch(),
  ): Promise<void> {
    const repoPath = app.repoPath();
    const atStart = new Map(shas.map(sha => [sha, store.heldOf(sha)]));
    try {
      await persistMerged(
        ports.cache(),
        repoPath,
        shas,
        () => lifecycle().isCurrent(epoch, repoPath) && !app.suspended(),
        sha => {
          const held = atStart.get(sha);
          const something = !!held?.builds.length || !!held?.warnings.length || !!fresh.get(sha)?.length;
          return something && held ? [held] : [];
        },
        (sha, existing, [atStartHeld]) => {
          const now = store.heldOf(sha);
          const builds = mergeById(mergeById(atStartHeld?.builds ?? [], now.builds), fresh.get(sha) ?? []);
          const warnings = mergeWarnings(existing?.warnings ?? [], [...(atStartHeld?.warnings ?? []), ...now.warnings]);
          return {
            sha,
            builds: mergeById(existing?.builds ?? [], builds),
            ...(warnings.length > 0 ? { warnings } : {}),
          };
        },
        { touch },
      );
    } catch (err) {
      debugError("OpenShift", err);
    }
  }

  function publish(): void {
    attachWarnings();
    ports.onDataChange();
    app.setBadges(store.badges(ports.config().namespaces));
  }

  function unavailableMessage(): string {
    if (!ports.config().serverUrl.trim()) return OPENSHIFT_BANNER.noServer;
    if (ports.config().namespaces.length === 0) return OPENSHIFT_BANNER.noNamespaces;
    // No variable, or a command that gave no token (not signed in).
    if (!ports.token.isSet(ports.config()) || ports.token.failure(ports.config())) return missingToken();
    return OPENSHIFT_BANNER.unavailable;
  }
  /** Why there is no token: its variable missing, or what its command said. */
  const missingToken = () => OPENSHIFT_BANNER.missingToken(ports.config(), ports.token.failure(ports.config()));

  /**
   * The status message the live list itself set (a failed or partial list). A later good list clears only that one,
   * never a build-inventory or other error it does not own.
   */
  // Owned by identity, not wording: the build inventory can report the very same banner text.
  let liveStatus: ReturnType<typeof providerError> | null = null;
  const setLiveStatus = (kind: "error" | "warning", message: string) => {
    liveStatus = kind === "error" ? providerError(message) : providerWarning(message);
    app.setStatus(liveStatus);
  };
  const clearLiveStatus = () => {
    if (liveStatus && app.status() === liveStatus) app.setStatus(providerIdle());
    liveStatus = null;
  };

  const auth = createAuthFreeze(ports.token, ports.config);
  /** Enter the freeze from any path: running watches stop now instead of streaming on. */
  const freezeAuth = () => {
    auth.record("auth");
    ports.restartLive();
  };
  /** Start the live list again after a retry or a status-showing refresh: it may have stopped on a 401. */
  const restartLive = (signal: AbortSignal | undefined, epoch: number) => {
    if (!signal?.aborted && epoch === lifecycle().getEpoch() && !auth.isFrozen()) ports.restartLive();
  };
  const tokenRequest = <T>(
    fallback: T,
    run: (token: string, signal: AbortSignal | undefined, isCurrent: () => boolean) => Promise<T>,
    signal?: AbortSignal,
  ) =>
    runTokenRequest({
      app,
      lifecycle: lifecycle(),
      token: ports.token,
      config: ports.config,
      missingError: unavailableMessage,
      fallback,
      signal,
      run,
    });

  /** Asked by name: a pod or build made again under it is another one, whose object, events and log aren't this one's. */
  const throwIfReplaced = (resource: OpenShiftResource, object: unknown) => {
    const uid = str(metadata(object).uid);
    if (resource.uid && uid && uid !== resource.uid)
      throw new Error(OPENSHIFT_BANNER.replaced(resource.kind, resource.name));
  };
  /** A log is read by name: the name still being the opened resource's says the log is its own. */
  const checkNotReplaced = async (resource: OpenShiftResource, signal?: AbortSignal) => {
    if (!resource.uid) return;
    const object = await tokenRequest<unknown>(
      null,
      (token, reqSignal) => ports.api.fetchOpenShiftObject(ports.config().serverUrl, token, resource, reqSignal),
      signal,
      // One that can't be read can't say: the log stands.
    ).catch(() => null);
    throwIfReplaced(resource, object);
  };

  /**
   * Every cached commit shows its builds, also below the fetch depth (the cache limit decides how many commits keep
   * builds, the fetch depth only which ones the inventory asks about). Commits in the fetch window are read, which
   * counts as a use for eviction; older ones are only peeked.
   */
  async function hydrateCachedCandidates(repoPath: string, epoch: number): Promise<void> {
    // Suspended or another repository while the token came: this answer is no one's.
    if (!lifecycle().isCurrent(epoch, repoPath)) return;
    const window = eligibleSHAs();
    // The window's commits not held yet are read in the same peek: each entry decoded once.
    const peeked = await ports.cache().peekAll(repoPath, { read: [...window].filter(sha => !store.has(sha)) });
    if (!lifecycle().isCurrent(epoch, repoPath)) return;
    store.noteCached(peeked.map(entry => entry.sha));
    let changed = false;
    for (const entry of peeked) {
      const sha = entry.sha.toLowerCase();
      if (store.has(sha)) continue;
      if (store.adoptCached(entry, window.has(sha))) changed = true;
    }
    if (changed) ports.onDataChange();
  }

  /**
   * Each build list: the commits it lists and those codepulse holds, with their finished builds and kept warnings (one
   * whose own save failed is saved now). An older commit only shown from the cache is left as it is.
   */
  async function persistTerminalBuilds(data: Map<string, OpenShiftCommitData>, epoch: number): Promise<void> {
    const fresh = new Map([...data].map(([sha, commit]) => [sha.toLowerCase(), terminalBuildsOf(commit)]));
    const shas = new Set([...fresh.keys(), ...store.commitShas()].filter(sha => !store.isShownFromCache(sha)));
    await persistHeld([...shas], true, fresh, epoch);
  }

  function eligibleSHAs(): Set<string> {
    const window = collectTopSHAs(app.graphRows(), ports.config().fetchDepth);
    return new Set(window.map(sha => sha.toLowerCase()));
  }

  async function runBuildInventory(args: { signal?: AbortSignal; showStatus: boolean; epoch: number }) {
    const token = await ports.token.get(ports.config());
    if (args.signal?.aborted || !lifecycle().isCurrent(args.epoch, app.repoPath())) return;
    // A command that gave no token (not signed in): say so, and ask again on the next fetch.
    if (!token) {
      app.setStatus(providerError(missingToken()));
      return;
    }
    const requestConfig = ports.config();
    const repoPath = app.repoPath();
    if (args.showStatus) app.setStatus(providerLoading());
    try {
      await hydrateCachedCandidates(repoPath, args.epoch);
      if (args.signal?.aborted || !lifecycle().isCurrent(args.epoch, repoPath)) return;
      const window = collectTopSHAs(app.graphRows(), ports.config().fetchDepth);
      // The warnings need nothing of the build list: they are asked for beside it, and dropped when it fails. The build
      // list asks first: its namespaces' label queries lead to their full lists, and the server takes a few at once.
      const listing = ports.api.fetchOpenShiftInventory(requestConfig, token, args.signal, "seeds", {
        commitShas: window,
      });
      const warnings = fetchWarnings(requestConfig, token, args.signal);
      warnings.catch(() => {});
      const result = await listing;
      if (args.signal?.aborted || !lifecycle().isCurrent(args.epoch, repoPath)) return;
      if (result.failure === "auth") {
        lifecycle().noteFetchResult(false);
        freezeAuth();
        publish();
        app.setStatus(providerError(OPENSHIFT_BANNER.tokenExpired));
        return;
      }
      if (result.successfulRequests === 0 && result.error) {
        // Failures back off like GitHub's and Jenkins': quiet fetches (the Dashboard, auto refresh) wait.
        lifecycle().noteFetchResult(false);
        publish();
        app.setStatus(providerError(result.error));
        return;
      }
      const warningList = await warnings;
      if (args.signal?.aborted || !lifecycle().isCurrent(args.epoch, repoPath)) return;
      // An expired token on the warnings: the builds still show, then requests stop as after any 401.
      const warningsAuth = warningList?.failure === "auth";
      if (warningList && !warningsAuth) store.applyWarningList(requestConfig.namespaces, warningList);
      store.takeSeeds(result.data);
      const candidates = store.candidates(collectTopSHAs(app.graphRows(), ports.config().fetchDepth));
      const forDisk = store.eligible(result.data, eligibleSHAs());
      await persistTerminalBuilds(forDisk, args.epoch);
      if (!lifecycle().isCurrent(args.epoch, repoPath)) return;
      // The commits it asked about: a build it no longer lists was pruned while the app ran.
      store.settleBuildList({ candidates, allowed: eligibleSHAs(), asked: window, failures: result.failures });
      // The live list may have landed first: commits this build list adds get their live resources now, not on the
      // next watch event or selection.
      const listed = store.listed();
      if (listed) applyLive(listed);
      else publish();
      lifecycle().noteFetchStarted();
      if (warningsAuth) {
        lifecycle().noteFetchResult(false);
        freezeAuth();
        app.setStatus(providerError(OPENSHIFT_BANNER.tokenExpired));
        return;
      }
      // Some namespaces answered: a warning, not a failure to back off from.
      lifecycle().noteFetchResult(true);
      // A status the live list set (a live 401 that froze requests, a failed list) is the live list's to clear.
      const liveOwned = liveStatus !== null && app.status() === liveStatus;
      if (result.error) {
        if (!liveOwned) app.setStatus(providerWarning(result.error));
      } else {
        if (!liveOwned) app.setStatus(providerIdle());
        app.noteSuccess();
      }
    } catch (err) {
      if (args.signal?.aborted || !lifecycle().isCurrent(args.epoch, repoPath)) return;
      debugError("OpenShift", err);
      const auth = failureOf(err) === "auth";
      const message = auth ? OPENSHIFT_BANNER.tokenExpired : OPENSHIFT_BANNER.inventoryFailed;
      if (auth) freezeAuth();
      lifecycle().noteFetchResult(false);
      publish();
      app.setStatus(providerError(message));
    }
  }

  /** Reads the warnings again, or null when the request failed: the warnings keep what they had. */
  async function fetchWarnings(
    config: OpenShiftClusterConfig,
    token: string,
    signal?: AbortSignal,
  ): Promise<OpenShiftWarningList | null> {
    try {
      return await ports.api.fetchOpenShiftWarnings(config, token, signal);
    } catch (err) {
      if (signal?.aborted) throw err;
      debugError("OpenShift", err);
      return null;
    }
  }

  function applyLive(listed: OpenShiftListedInventory, targets?: Set<string>): void {
    if (!targets) watches.cancelFlush();
    store.applyLive(listed, targets);
    publish();
  }

  const watches = createWatchSessions({
    api: ports.api,
    config: ports.config,
    token: () => ports.token.get(ports.config()),
    retryDelayMs: ports.watchRetryDelayMs,
    onLiveState: ports.onLiveState,
    listed: store.listed,
    setListed: store.setListed,
    applyEvent: event => store.applyWatchEvent(event, ports.config().commitShaAnnotation),
    apply: listed => applyLive(listed),
    setStatus: setLiveStatus,
    clearStatus: clearLiveStatus,
    // As any refusal: a command's token is forgotten, so the retry runs the command again (signed in since).
    freeze: () => auth.record("auth"),
  });
  /** The live session for the repository open now: it stops once another opens or the epoch moves on. */
  function runWatchSession(signal: AbortSignal, epoch: number): Promise<void> {
    const repoPath = app.repoPath();
    return watches.run(signal, () => lifecycle().isCurrent(epoch, repoPath));
  }

  // ── What the lifecycle runs ─────────────────────────────────────────────────────────────────────

  const reportUnavailable = (showStatus: boolean) => {
    if (showStatus) app.setStatus(providerUnavailable(unavailableMessage()));
  };
  const onCancelledStatus = () => {
    if (app.status().kind === "loading") app.setStatus(providerIdle());
  };
  const runInitialFetch = async ({ signal, showStatus, retry, epoch }: ProviderFetchArgs) => {
    if (!auth.beginFetch(retry)) return;
    await runBuildInventory({ signal, showStatus, epoch });
    // A retry the queue merged into a first fetch restarts the live list too.
    if (retry) restartLive(signal, epoch);
  };
  const runRefresh = async ({ signal, showStatus, retry, epoch }: ProviderFetchArgs) => {
    if (!auth.beginFetch(retry)) return;
    await runBuildInventory({ signal, showStatus, epoch });
    if (showStatus || retry) restartLive(signal, epoch);
  };
  const onResetCaches = () => {
    watches.cancelFlush();
    auth.reset();
    store.clear();
    ports.onLiveState("idle");
    ports.restartLive();
    ports.onDataChange();
    app.setBadges(new Map());
    app.setStatus(providerIdle());
  };

  return {
    /** A commit's builds and resources, or null. Not reactive: the adapter makes it so. */
    getCommitData: store.commit,
    /**
     * Every build and saved warning held for the open repository, shaped like cache entries. Not reactive: the adapter
     * makes it so.
     */
    heldEntries: store.heldEntries,
    queriedSHAs: store.queriedSHAs,
    /** Whether the commit still has what the warning is about (the Events tab's sections, the graph's count). */
    warningIsPresent: store.warningIsPresent,
    /** Whether only the cache has this warning: its namespace's last list didn't (or none was read yet). */
    warningIsCached: store.warningIsCached,
    /** Every warning kept about a resource, newest first: the resource dialog shows the ones OpenShift deleted. */
    warningsAboutResource: store.warningsAboutResource,
    /** The namespaces whose warnings the token may not read: the Events tab says so. */
    warningsDenied: store.warningsDenied,
    /** The namespaces whose event list failed: the Events tab says so. */
    warningsFailed: store.warningsFailed,
    /** Frozen after a 401: no live session starts until a Reload. */
    isFrozen: auth.isFrozen,
    isAvailable,
    reportUnavailable,
    onCancelledStatus,
    runInitialFetch,
    runRefresh,
    onResetCaches,
    runWatchSession,
    refresh: async () => lifecycle().fetchRefresh(undefined, true, true),
    fetchCommitDataForSHA: async (sha: string, force?: boolean) => {
      if (app.suspended()) return;
      try {
        store.useCommit(sha);
        if (!store.adoptCommit(sha) && !force) return;
        if (force) {
          // Setup missing: nothing can load, so do not look busy (the row is disabled; guard the direct call too).
          if (!isAvailable()) return;
          // Reload commit is an explicit retry: it lifts an auth freeze and reloads the build inventory as well as
          // the live list (OpenShift matches by window, so this is the same as :reload).
          await lifecycle().fetchRefresh(undefined, true, true);
          return;
        }
        const listed = store.listed();
        if (listed) applyLive(listed, new Set([sha.toLowerCase()]));
      } catch (err) {
        debugError("OpenShift", err);
      }
    },
    loadBuildLog: async (resource: OpenShiftResource, force = false) => {
      const epoch = lifecycle().getEpoch();
      const repoPath = app.repoPath();
      // Suspended or another repository while the token came: this answer is no one's.
      if (!lifecycle().isCurrent(epoch, repoPath)) return "";
      const sha = resource.commitSha;
      // Kept by its UID too: a Build deleted and started again under its name is another build, with another log.
      const logKey = resource.uid ? `${resource.name}_${resource.uid}` : resource.name;
      // A build only the cache has: its saved log or none, also on refresh. The cluster would only answer 404.
      if (sha && isTerminalBuildStatus(resource.status) && (!force || resource.cacheOnly)) {
        const cache = ports.cache();
        // One kept before the UID was (codepulse 0.25.0 and older) is still its log when the cluster no longer has it.
        const cached =
          (await cache.readLog(repoPath, sha, resource.namespace, logKey)) ??
          (resource.cacheOnly && logKey !== resource.name
            ? await cache.readLog(repoPath, sha, resource.namespace, resource.name)
            : null);
        if (!lifecycle().isCurrent(epoch, repoPath)) return "";
        if (cached) return cached;
      }
      if (resource.cacheOnly) return "";
      const log = await tokenRequest("", (token, reqSignal) =>
        ports.api.fetchOpenShiftBuildLog(ports.config().serverUrl, token, resource.namespace, resource.name, reqSignal),
      );
      await checkNotReplaced(resource);
      if (sha && isTerminalBuildStatus(resource.status) && lifecycle().isCurrent(epoch, repoPath)) {
        await ports.cache().writeLog(repoPath, sha, resource.namespace, logKey, log);
      }
      return log;
    },
    loadPodLog: async (resource: OpenShiftResource, container?: string) => {
      const log = await tokenRequest("", (token, reqSignal) =>
        ports.api.fetchOpenShiftPodLog(
          ports.config().serverUrl,
          token,
          resource.namespace,
          resource.name,
          container,
          reqSignal,
        ),
      );
      await checkNotReplaced(resource);
      return log;
    },
    followLog: async (resource: OpenShiftResource, signal: AbortSignal, onText: (text: string) => void) => {
      const url =
        resource.kind === "Pod"
          ? openShiftPodLogUrl(ports.config().serverUrl, resource.namespace, resource.name, undefined, true)
          : openShiftBuildLogUrl(ports.config().serverUrl, resource.namespace, resource.name, true);
      let acc = "";
      await checkNotReplaced(resource, signal);
      await tokenRequest(
        undefined,
        (token, reqSignal, isCurrent) =>
          ports.api.followOpenShiftLog(url, token, reqSignal as AbortSignal, chunk => {
            if (reqSignal?.aborted || !isCurrent()) return;
            acc = appendOpenShiftLogFollow(acc, chunk);
            onText(acc);
          }),
        signal,
      );
    },
    loadResourceObject: async (resource: OpenShiftResource, force = false) => {
      const epoch = lifecycle().getEpoch();
      const repoPath = app.repoPath();
      if (!force && resource.object !== undefined) return resource.object;
      // Suspended or another repository while the token came: this answer is no one's.
      if (!lifecycle().isCurrent(epoch, repoPath)) return null;
      if (!force && resource.kind === "Build" && resource.commitSha && isTerminalBuildStatus(resource.status)) {
        const entry = await ports.cache().read(repoPath, resource.commitSha);
        if (!lifecycle().isCurrent(epoch, repoPath)) return null;
        const cached = entry?.builds.find(
          build => build.id === resource.id || (build.namespace === resource.namespace && build.name === resource.name),
        );
        if (cached?.object !== undefined) return cached.object;
      }
      const object = await tokenRequest<unknown>(null, (token, reqSignal) =>
        ports.api.fetchOpenShiftObject(ports.config().serverUrl, token, resource, reqSignal),
      );
      throwIfReplaced(resource, object);
      return object;
    },
    loadResourceEvents: (resource: OpenShiftResource) =>
      tokenRequest<OpenShiftEvent[]>([], (token, reqSignal) =>
        ports.api.fetchOpenShiftEvents(ports.config().serverUrl, token, resource, reqSignal),
      ),
  };
}
