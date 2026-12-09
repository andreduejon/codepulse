import type { Accessor } from "solid-js";
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import type { OpenShiftCacheEntry } from "../../../core/openshift/merge";
import type { OpenShiftAdapters } from "../../../core/openshift/service";
import { createOpenShiftService, type OpenShiftLiveState } from "../../../core/openshift/service";
import type {
  OpenShiftCommitData,
  OpenShiftEvent,
  OpenShiftProviderConfig,
  OpenShiftResource,
} from "../../../core/openshift/types";
import { DEFAULT_OPENSHIFT_AUTO_REFRESH_SECONDS, DEFAULT_OPENSHIFT_CONFIG } from "../../../core/openshift/types";
import type { OpenShiftWarning } from "../../../core/openshift/warnings";
import type { AppActions, AppState } from "../../context/state";
import { usePollingProvider } from "../shared/use-polling-provider";

export interface UseOpenShiftResult {
  getCommitData: (sha: string) => OpenShiftCommitData | null;
  heldEntries: () => OpenShiftCacheEntry[];
  refresh: () => Promise<void>;
  fetchCommitDataForSHA: (sha: string, force?: boolean) => Promise<void>;
  isLoading: (sha: string) => boolean;
  liveAge: () => string;
  isFrozen: () => boolean;
  isAvailable: () => boolean;
  invalidate: () => void;
  loadBuildLog: (resource: OpenShiftResource, force?: boolean) => Promise<string>;
  loadPodLog: (resource: OpenShiftResource, container?: string) => Promise<string>;
  followLog: (resource: OpenShiftResource, signal: AbortSignal, onText: (text: string) => void) => Promise<void>;
  loadResourceObject: (resource: OpenShiftResource, force?: boolean) => Promise<unknown>;
  loadResourceEvents: (resource: OpenShiftResource) => Promise<OpenShiftEvent[]>;
  warningIsCached: (warning: OpenShiftWarning) => boolean;
  warningIsPresent: (sha: string, warning: OpenShiftWarning) => boolean;
  warningsAboutResource: (resource: OpenShiftResource) => OpenShiftWarning[];
  warningsDenied: () => readonly string[];
  warningsFailed: () => readonly string[];
}

export function useOpenShift(opts: {
  state: AppState;
  actions: AppActions;
  config?: Partial<OpenShiftProviderConfig> | Accessor<Partial<OpenShiftProviderConfig>>;
  adapters: OpenShiftAdapters;
  suspended?: Accessor<boolean>;
}): UseOpenShiftResult {
  const { state, actions } = opts;
  const [liveState, setLiveState] = createSignal<OpenShiftLiveState>("idle");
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
    fetchOnLoad: true,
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
    heldEntries: track(service.heldEntries),
    refresh: service.refresh,
    fetchCommitDataForSHA: service.fetchCommitDataForSHA,
    isLoading: () => liveState() === "loading",
    liveAge: () => (liveState() === "live" ? "live" : ""),
    isFrozen: service.isFrozen,
    isAvailable: service.isAvailable,
    invalidate: lifecycle.resetCaches,
    loadBuildLog: service.loadBuildLog,
    loadPodLog: service.loadPodLog,
    followLog: service.followLog,
    loadResourceObject: service.loadResourceObject,
    loadResourceEvents: service.loadResourceEvents,
    warningIsPresent: track(service.warningIsPresent),
    warningIsCached: track(service.warningIsCached),
    warningsAboutResource: track(service.warningsAboutResource),
    warningsDenied: track(service.warningsDenied),
    warningsFailed: track(service.warningsFailed),
  };
}
