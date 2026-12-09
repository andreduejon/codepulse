/**
 * Sonar in the app: the Solid side of the Sonar service (core/sonar/service.ts), which holds the analyses and decides
 * what to ask Sonar. This hook gives it its ports, keeps its settings reactive, registers the provider, and makes the
 * service's reads reactive.
 */

import type { Accessor } from "solid-js";
import { createEffect, createSignal, untrack } from "solid-js";
import { DEFAULT_PROVIDER_AUTO_REFRESH_SECONDS } from "../../../core/provider-settings";
import { SONAR_ID } from "../../../core/sonar/id";
import { createSonarService, type SonarAdapters, type SonarService } from "../../../core/sonar/service";
import {
  DEFAULT_SONAR_CONFIG,
  type SonarAnalysis,
  type SonarCommitData,
  type SonarProviderConfig,
  type SonarQueuedScan,
} from "../../../core/sonar/types";
import type { AppActions, AppState } from "../../context/state";
import { providerAppPort } from "../shared/app-port";
import { useProviderFetchLifecycle } from "../shared/use-provider-fetch-lifecycle";

export interface UseSonarResult {
  getCommitData: (sha: string) => SonarCommitData | null;
  /**
   * Every analysis and queued scan it holds for the open repository: the Dashboard's queued ones come from here.
   * Reactive.
   */
  held: () => { analyses: SonarAnalysis[]; queued: SonarQueuedScan[] };
  fetchCommitDataForSHA: (sha: string, force?: boolean) => Promise<void>;
  fetchIssues: SonarService["fetchIssues"];
  refresh: () => Promise<void>;
  isAvailable: () => boolean;
  invalidate: () => void;
  /** The server, for the pages rows open. */
  server: () => string;
  /** How many projects are configured: with several, a row names its project before its branch. */
  projectCount: () => number;
}

export function useSonar(opts: {
  state: AppState;
  actions: AppActions;
  config: Accessor<Partial<SonarProviderConfig>>;
  /** Its API, cache and token: the root's (src/ports.ts). */
  adapters: SonarAdapters;
  suspended?: Accessor<boolean>;
}): UseSonarResult {
  const { state, actions } = opts;

  // A plain snapshot of the merged config: reads of it while fetching must not track the config signal.
  let config: SonarProviderConfig = { ...DEFAULT_SONAR_CONFIG, ...opts.config() };
  let disk = opts.adapters.cache(config.cacheLimit);
  createEffect(() => {
    const partial = opts.config();
    config = { ...DEFAULT_SONAR_CONFIG, ...partial, projects: partial.projects ?? [] };
    disk = opts.adapters.cache(config.cacheLimit);
  });

  /** Bumped when the service's analyses change: what reads them reads again. */
  const [dataVersion, setDataVersion] = createSignal(0);
  let lifecycle!: ReturnType<typeof useProviderFetchLifecycle>;
  const service = createSonarService({
    app: providerAppPort(state, actions, SONAR_ID, opts.suspended),
    api: opts.adapters.api,
    cache: () => disk,
    config: () => config,
    token: opts.adapters.token,
    lifecycle: () => lifecycle,
    onDataChange: () => setDataVersion(version => version + 1),
  });

  createEffect(() => {
    if (opts.config().enabled === true) {
      state.providers.register({
        id: SONAR_ID,
        displayName: "Sonar",
        isAvailable: service.isAvailable,
        activity: () => (lifecycle.isFetching() ? "fetching" : null),
      });
    } else {
      state.providers.unregister(SONAR_ID);
      if (untrack(state.activeProviderView) === SONAR_ID) actions.setActiveProviderView("git");
    }
  });

  lifecycle = useProviderFetchLifecycle({
    state,
    suspended: opts.suspended,
    providerId: SONAR_ID,
    shaLimit: () => opts.config().fetchDepth ?? DEFAULT_SONAR_CONFIG.fetchDepth,
    refreshInterval: () => (opts.config().autoRefreshSeconds ?? DEFAULT_PROVIDER_AUTO_REFRESH_SECONDS) * 1000,
    identity: () => {
      const partial = opts.config();
      return JSON.stringify({
        repoPath: state.repoPath(),
        enabled: partial.enabled ?? DEFAULT_SONAR_CONFIG.enabled,
        url: partial.url ?? "",
        tokenEnvVar: partial.tokenEnvVar ?? DEFAULT_SONAR_CONFIG.tokenEnvVar,
        tokenFrom: partial.tokenFrom ?? null,
        tokenCommand: partial.tokenCommand ?? null,
        fetchDepth: partial.fetchDepth ?? DEFAULT_SONAR_CONFIG.fetchDepth,
        cacheLimit: partial.cacheLimit ?? DEFAULT_SONAR_CONFIG.cacheLimit,
        projects: (partial.projects ?? []).map(project => project.key),
      });
    },
    isAvailable: service.isAvailable,
    isBackgroundReady: () => opts.config().enabled === true && service.isAvailable(),
    queriedSHAs: service.queriedSHAs,
    reportUnavailable: service.reportUnavailable,
    onCancelledStatus: service.onCancelledStatus,
    runInitialFetch: service.runInitialFetch,
    runRefresh: service.runRefresh,
    onResetCaches: service.onResetCaches,
  });

  return {
    getCommitData: sha => {
      dataVersion();
      return service.getCommitData(sha);
    },
    held: () => {
      dataVersion();
      return service.held();
    },
    fetchCommitDataForSHA: service.fetchCommitDataForSHA,
    fetchIssues: service.fetchIssues,
    refresh: service.refreshWindow,
    isAvailable: service.isAvailable,
    invalidate: lifecycle.resetCaches,
    server: () => opts.config().url ?? "",
    projectCount: () => opts.config().projects?.length ?? 0,
  };
}
