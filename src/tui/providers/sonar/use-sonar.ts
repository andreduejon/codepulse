import type { Accessor } from "solid-js";
import { SONAR_ID } from "../../../core/sonar/id";
import { createSonarService, type SonarAdapters } from "../../../core/sonar/service";
import { DEFAULT_SONAR_CONFIG, type SonarProviderConfig } from "../../../core/sonar/types";
import type { AppActions, AppState } from "../../context/state";
import { usePollingProvider } from "../shared/use-polling-provider";

export function useSonar(opts: {
  state: AppState;
  actions: AppActions;
  config: Accessor<Partial<SonarProviderConfig>>;
  /** Its API, cache and token: the root's (src/ports.ts). */
  adapters: SonarAdapters;
  suspended?: Accessor<boolean>;
}) {
  const { service, lifecycle, track } = usePollingProvider({
    id: SONAR_ID,
    displayName: "Sonar",
    state: opts.state,
    actions: opts.actions,
    suspended: opts.suspended,
    defaults: DEFAULT_SONAR_CONFIG,
    config: opts.config,
    normalize: partial => ({ ...DEFAULT_SONAR_CONFIG, ...partial, projects: partial.projects ?? [] }),
    cache: opts.adapters.cache,
    identity: partial =>
      JSON.stringify({
        repoPath: opts.state.repoPath(),
        enabled: partial.enabled ?? DEFAULT_SONAR_CONFIG.enabled,
        url: partial.url ?? "",
        tokenEnvVar: partial.tokenEnvVar ?? DEFAULT_SONAR_CONFIG.tokenEnvVar,
        tokenFrom: partial.tokenFrom ?? null,
        tokenCommand: partial.tokenCommand ?? null,
        fetchDepth: partial.fetchDepth ?? DEFAULT_SONAR_CONFIG.fetchDepth,
        cacheLimit: partial.cacheLimit ?? DEFAULT_SONAR_CONFIG.cacheLimit,
        projects: (partial.projects ?? []).map(project => project.key),
      }),
    createService: ctx => createSonarService({ ...ctx, api: opts.adapters.api, token: opts.adapters.token }),
  });

  return {
    getCommitData: track(service.getCommitData),
    held: track(service.held),
    fetchCommitDataForSHA: service.fetchCommitDataForSHA,
    fetchIssues: service.fetchIssues,
    refresh: service.refreshWindow,
    isAvailable: service.isAvailable,
    invalidate: lifecycle.resetCaches,
    server: () => opts.config().url ?? "",
    projectCount: () => opts.config().projects?.length ?? 0,
  };
}

export type UseSonarResult = ReturnType<typeof useSonar>;
