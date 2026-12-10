/**
 * OpenShift in the app: the Solid side of the OpenShift service (core/openshift/service.ts), which holds the builds and
 * live resources and decides what to ask the cluster. This hook gives it its ports through usePollingProvider (which
 * keeps its settings, registers the provider and makes the service's reads reactive) and runs the live session while a
 * view shows live resources.
 */
import type { Accessor } from "solid-js";
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import type { OpenShiftAdapters } from "../../../core/openshift/service";
import { createOpenShiftService, type OpenShiftLiveState } from "../../../core/openshift/service";
import type { OpenShiftProviderConfig } from "../../../core/openshift/types";
import { DEFAULT_OPENSHIFT_AUTO_REFRESH_SECONDS, DEFAULT_OPENSHIFT_CONFIG } from "../../../core/openshift/types";
import type { AppActions, AppState } from "../../context/state";
import { usePollingProvider } from "../shared/use-polling-provider";

export function useOpenShift(opts: {
  state: AppState;
  actions: AppActions;
  config?: Partial<OpenShiftProviderConfig> | Accessor<Partial<OpenShiftProviderConfig>>;
  /** Its API, cache and token: the root's (src/ports.ts). */
  adapters: OpenShiftAdapters;
  suspended?: Accessor<boolean>;
  /** See the service's `watchRetryDelayMs`: for tests. */
  watchRetryDelayMs?: number;
}) {
  const { state, actions } = opts;
  /** Live list/watch state: `loading` while a live list is requested, `live` while watches stream. */
  const [liveState, setLiveState] = createSignal<OpenShiftLiveState>("idle");
  /** Bumped to start the live session again (a retry, a reset, the token freeze). */
  const [watchEpoch, setWatchEpoch] = createSignal(0);

  const { service, lifecycle, configAccessor, track } = usePollingProvider({
    id: "openshift",
    displayName: "OpenShift",
    state,
    actions,
    suspended: opts.suspended,
    defaults: DEFAULT_OPENSHIFT_CONFIG,
    config: opts.config,
    normalize: partial => ({ ...DEFAULT_OPENSHIFT_CONFIG, ...partial, namespaces: partial.namespaces ?? [] }),
    cache: opts.adapters.cache,
    defaultAutoRefreshSeconds: DEFAULT_OPENSHIFT_AUTO_REFRESH_SECONDS,
    skipShaBackground: true,
    // The build list once the repository loads, so the graph and the dashboard show builds before the tab is opened.
    fetchOnLoad: true,
    // Build inventory (lifecycle) or the live list before watches start; streaming watches are not "fetching".
    activity: lc => (lc.isFetching() || liveState() === "loading" ? "fetching" : null),
    isBackgroundReady: () => false,
    identity: partial =>
      JSON.stringify({
        repoPath: state.repoPath(),
        enabled: partial.enabled ?? DEFAULT_OPENSHIFT_CONFIG.enabled,
        serverUrl: partial.serverUrl ?? "",
        tokenEnvVar: partial.tokenEnvVar ?? DEFAULT_OPENSHIFT_CONFIG.tokenEnvVar,
        tokenFrom: partial.tokenFrom ?? null,
        tokenCommand: partial.tokenCommand ?? null,
        namespaces: partial.namespaces ?? [],
        commitShaAnnotation: partial.commitShaAnnotation ?? DEFAULT_OPENSHIFT_CONFIG.commitShaAnnotation,
        cacheLimit: partial.cacheLimit ?? DEFAULT_OPENSHIFT_CONFIG.cacheLimit,
        fetchDepth: partial.fetchDepth ?? DEFAULT_OPENSHIFT_CONFIG.fetchDepth,
      }),
    createService: ctx =>
      createOpenShiftService({
        ...ctx,
        api: opts.adapters.api,
        token: opts.adapters.token,
        onLiveState: setLiveState,
        restartLive: () => setWatchEpoch(value => value + 1),
        watchRetryDelayMs: opts.watchRetryDelayMs,
      }),
  });

  // Keep live watches across openshift <-> dashboard transitions.
  const liveShown = createMemo(() => {
    const view = state.activeProviderView();
    return view === "openshift" || view === "dashboard";
  });
  createEffect(() => {
    if (opts.suspended?.()) {
      setLiveState("idle");
      return;
    }
    configAccessor();
    state.repoPath();
    watchEpoch();
    if (!liveShown() || !service.isAvailable() || service.isFrozen()) return;
    const ctrl = new AbortController();
    void service.runWatchSession(ctrl.signal, lifecycle.getEpoch());
    onCleanup(() => ctrl.abort());
  });

  return {
    getCommitData: track(service.getCommitData),
    /**
     * Every build it holds for the open repository, shaped like its cache entries: the dashboard shows the running ones
     * from here (the cache keeps only what ended). Reactive.
     */
    heldEntries: track(service.heldEntries),
    refresh: service.refresh,
    fetchCommitDataForSHA: service.fetchCommitDataForSHA,
    isLoading: (_sha: string) => liveState() === "loading",
    liveAge: () => (liveState() === "live" ? "live" : ""),
    /** Whether an expired token stopped the live list until a Reload. */
    isFrozen: service.isFrozen,
    isAvailable: service.isAvailable,
    invalidate: lifecycle.resetCaches,
    loadBuildLog: service.loadBuildLog,
    loadPodLog: service.loadPodLog,
    followLog: service.followLog,
    /** The resource's object; `force` (refresh) asks the API instead of using the embedded or cached copy. */
    loadResourceObject: service.loadResourceObject,
    /** The events about the resource, always from the API (they change by the minute and are not cached). */
    loadResourceEvents: service.loadResourceEvents,
    /** Whether the commit still has what the warning is about; true until the live list loaded. Reactive. */
    warningIsPresent: track(service.warningIsPresent),
    /** Whether only the cache has the warning: its namespace's last list didn't. Reactive. */
    warningIsCached: track(service.warningIsCached),
    /** Every warning kept about a resource, newest first. Reactive. */
    warningsAboutResource: track(service.warningsAboutResource),
    /** The namespaces whose warnings the token may not read. Reactive. */
    warningsDenied: track(service.warningsDenied),
    warningsFailed: track(service.warningsFailed),
  };
}

export type UseOpenShiftResult = ReturnType<typeof useOpenShift>;
