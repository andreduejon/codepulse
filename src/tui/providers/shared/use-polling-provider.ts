/**
 * Shared Solid bridge for polling provider services (GitHub, Jenkins, OpenShift, Sonar):
 * keeps a non-tracking merged config snapshot + disk cache, registers/unregisters the provider tab,
 * wires `useProviderFetchLifecycle`, and exposes a `track()` helper so service reads react to updates.
 */
import type { Accessor } from "solid-js";
import { createEffect, createSignal, untrack } from "solid-js";
import type { ProviderView } from "../../../core/provider-model";
import { DEFAULT_PROVIDER_AUTO_REFRESH_SECONDS, type ProviderCacheLimit } from "../../../core/provider-settings";
import { type AppActions, type AppState, providerIdle } from "../../context/state";
import { providerAppPort } from "./app-port";
import { useProviderFetchLifecycle } from "./use-provider-fetch-lifecycle";

export interface PollingConfigBase {
  enabled: boolean;
  cacheLimit: ProviderCacheLimit;
  fetchDepth: number;
  autoRefreshSeconds: number;
}

export interface PollingServiceLifecycle {
  isAvailable: () => boolean;
  queriedSHAs: Set<string>;
  reportUnavailable: (showStatus: boolean) => void;
  onCancelledStatus?: () => void;
  runInitialFetch: Parameters<typeof useProviderFetchLifecycle>[0]["runInitialFetch"];
  runRefresh: Parameters<typeof useProviderFetchLifecycle>[0]["runRefresh"];
  onResetCaches: () => void;
}

export type PollingLifecycle = ReturnType<typeof useProviderFetchLifecycle>;

export function usePollingProvider<
  TConfig extends PollingConfigBase,
  TCache,
  TService extends PollingServiceLifecycle,
>(opts: {
  id: ProviderView;
  displayName: string;
  state: AppState;
  actions: AppActions;
  suspended?: Accessor<boolean>;
  defaults: TConfig;
  config?: Partial<TConfig> | Accessor<Partial<TConfig>>;
  normalize?: (partial: Partial<TConfig>) => TConfig;
  cache: (limit: ProviderCacheLimit) => TCache;
  defaultAutoRefreshSeconds?: number;
  activity?: (lifecycle: PollingLifecycle) => string | null;
  identity: (partial: Partial<TConfig>) => string;
  isBackgroundReady?: (partial: Partial<TConfig>, service: TService) => boolean;
  skipShaBackground?: boolean;
  fetchOnLoad?: boolean;
  createService: (ctx: {
    app: ReturnType<typeof providerAppPort>;
    cache: () => TCache;
    config: () => TConfig;
    lifecycle: () => PollingLifecycle;
    onDataChange: () => void;
  }) => TService;
}) {
  const { state, actions, id, defaults } = opts;
  const staticConfig = typeof opts.config === "function" ? null : (opts.config ?? ({} as Partial<TConfig>));
  const configAccessor: Accessor<Partial<TConfig>> =
    typeof opts.config === "function" ? opts.config : () => staticConfig as Partial<TConfig>;
  const merge = (partial: Partial<TConfig>) => (opts.normalize ? opts.normalize(partial) : { ...defaults, ...partial });

  // Plain non-tracking snapshot: reads while fetching must not subscribe outer effects to config changes.
  let config = merge(configAccessor());
  let disk = opts.cache(config.cacheLimit);
  createEffect(() => {
    config = merge(configAccessor());
    disk = opts.cache(config.cacheLimit);
  });

  const [dataVersion, setDataVersion] = createSignal(0);
  let lifecycle!: PollingLifecycle;
  const service = opts.createService({
    app: providerAppPort(state, actions, id, opts.suspended),
    cache: () => disk,
    config: () => config,
    lifecycle: () => lifecycle,
    onDataChange: () => setDataVersion(version => version + 1),
  });

  createEffect(() => {
    if (configAccessor().enabled === true) {
      state.providers.register({
        id,
        displayName: opts.displayName,
        isAvailable: service.isAvailable,
        activity: () => (opts.activity ? opts.activity(lifecycle) : lifecycle.isFetching() ? "fetching" : null),
      });
    } else {
      state.providers.unregister(id);
      if (untrack(state.activeProviderView) === id) actions.setActiveProviderView("git");
    }
  });

  const defaultRefresh = opts.defaultAutoRefreshSeconds ?? DEFAULT_PROVIDER_AUTO_REFRESH_SECONDS;
  lifecycle = useProviderFetchLifecycle({
    state,
    suspended: opts.suspended,
    providerId: id,
    skipShaBackground: opts.skipShaBackground,
    fetchOnLoad: opts.fetchOnLoad,
    shaLimit: opts.skipShaBackground ? undefined : () => configAccessor().fetchDepth ?? defaults.fetchDepth,
    refreshInterval: () => (configAccessor().autoRefreshSeconds ?? defaultRefresh) * 1000,
    identity: () => opts.identity(configAccessor()),
    isAvailable: service.isAvailable,
    isBackgroundReady: () =>
      opts.isBackgroundReady
        ? opts.isBackgroundReady(configAccessor(), service)
        : configAccessor().enabled === true && service.isAvailable(),
    queriedSHAs: service.queriedSHAs,
    reportUnavailable: service.reportUnavailable,
    onCancelledStatus:
      service.onCancelledStatus ??
      (() => {
        if (state.providerStatusFor(id).kind === "loading") actions.setProviderStatus(id, providerIdle());
      }),
    runInitialFetch: service.runInitialFetch,
    runRefresh: service.runRefresh,
    onResetCaches: service.onResetCaches,
  });

  const track =
    <Args extends unknown[], R>(fn: (...args: Args) => R) =>
    (...args: Args): R => {
      dataVersion();
      return fn(...args);
    };

  return { service, lifecycle, configAccessor, track };
}
