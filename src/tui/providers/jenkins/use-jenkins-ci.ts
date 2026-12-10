/**
 * Jenkins in the app: the Solid side of the Jenkins service (core/jenkins/service.ts), which holds the builds, stages
 * and logs and decides what to ask Jenkins. This hook gives it its ports through usePollingProvider, which keeps its
 * settings, registers the provider and makes the service's reads reactive.
 */
import type { Accessor } from "solid-js";
import type { JenkinsAdapters } from "../../../core/jenkins/service";
import { createJenkinsService } from "../../../core/jenkins/service";
import { DEFAULT_JENKINS_CONFIG, type JenkinsProviderConfig } from "../../../core/jenkins/types";
import type { AppActions, AppState } from "../../context/state";
import { usePollingProvider } from "../shared/use-polling-provider";

export function useJenkinsCI(opts: {
  state: AppState;
  actions: AppActions;
  config?: Partial<JenkinsProviderConfig> | Accessor<Partial<JenkinsProviderConfig>>;
  /** Its API, cache and token: the root's (src/ports.ts). */
  adapters: JenkinsAdapters;
  suspended?: Accessor<boolean>;
}) {
  const { service, lifecycle, track } = usePollingProvider({
    id: "jenkins",
    displayName: "Jenkins",
    state: opts.state,
    actions: opts.actions,
    suspended: opts.suspended,
    defaults: DEFAULT_JENKINS_CONFIG,
    config: opts.config,
    normalize: partial => ({ ...DEFAULT_JENKINS_CONFIG, ...partial, jobs: partial.jobs ?? [] }),
    cache: opts.adapters.cache,
    identity: partial =>
      JSON.stringify({
        repoPath: opts.state.repoPath(),
        enabled: partial.enabled ?? DEFAULT_JENKINS_CONFIG.enabled,
        username: partial.username ?? "",
        tokenEnvVar: partial.tokenEnvVar ?? DEFAULT_JENKINS_CONFIG.tokenEnvVar,
        tokenFrom: partial.tokenFrom ?? null,
        tokenCommand: partial.tokenCommand ?? null,
        fetchDepth: partial.fetchDepth ?? DEFAULT_JENKINS_CONFIG.fetchDepth,
        cacheLimit: partial.cacheLimit ?? DEFAULT_JENKINS_CONFIG.cacheLimit,
        jobs: partial.jobs ?? [],
      }),
    createService: ctx => createJenkinsService({ ...ctx, api: opts.adapters.api, token: opts.adapters.token }),
  });

  return {
    getCommitData: track(service.getCommitData),
    /**
     * Every build it holds for the open repository, shaped like its cache entries: the dashboard shows the running ones
     * from here (the cache keeps only what ended). Reactive.
     */
    heldEntries: track(service.heldEntries),
    fetchJobsForRun: service.fetchJobsForRun,
    fetchRunLog: service.fetchRunLog,
    fetchFailedStep: service.fetchFailedStep,
    fetchArtifacts: service.fetchArtifacts,
    fetchCommitDataForSHA: service.fetchCommitDataForSHA,
    refresh: service.refreshWindow,
    isAvailable: service.isAvailable,
    invalidate: lifecycle.resetCaches,
  };
}

export type UseJenkinsCIResult = ReturnType<typeof useJenkinsCI>;
