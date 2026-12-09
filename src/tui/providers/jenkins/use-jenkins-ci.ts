import type { Accessor } from "solid-js";
import type { JenkinsAdapters } from "../../../core/jenkins/service";
import { createJenkinsService } from "../../../core/jenkins/service";
import type {
  JenkinsCommitData,
  JenkinsJobFetchResult,
  JenkinsProviderConfig,
  JenkinsRun,
} from "../../../core/jenkins/types";
import { DEFAULT_JENKINS_CONFIG } from "../../../core/jenkins/types";
import type { AppActions, AppState } from "../../context/state";
import { usePollingProvider } from "../shared/use-polling-provider";

export interface UseJenkinsCIResult {
  getCommitData: (sha: string) => JenkinsCommitData | null;
  heldEntries: () => JenkinsCommitData[];
  fetchJobsForRun: (run: JenkinsRun, signal?: AbortSignal) => Promise<JenkinsJobFetchResult>;
  fetchRunLog: (run: JenkinsRun, signal?: AbortSignal) => Promise<string>;
  fetchCommitDataForSHA: (sha: string, force?: boolean) => Promise<void>;
  refresh: () => Promise<void>;
  isAvailable: () => boolean;
  invalidate: () => void;
}

export function useJenkinsCI(opts: {
  state: AppState;
  actions: AppActions;
  config?: Partial<JenkinsProviderConfig> | Accessor<Partial<JenkinsProviderConfig>>;
  adapters: JenkinsAdapters;
  suspended?: Accessor<boolean>;
}): UseJenkinsCIResult {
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
    heldEntries: track(service.heldEntries),
    fetchJobsForRun: service.fetchJobsForRun,
    fetchRunLog: service.fetchRunLog,
    fetchCommitDataForSHA: service.fetchCommitDataForSHA,
    refresh: service.refreshWindow,
    isAvailable: service.isAvailable,
    invalidate: lifecycle.resetCaches,
  };
}
