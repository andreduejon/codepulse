import type { Accessor } from "solid-js";
import { createEffect, createSignal } from "solid-js";
import { isTrustedGitHubHost, parseGitHubRemote } from "../../../core/github/host";
import type { GitHubAdapters } from "../../../core/github/service";
import { createGitHubService } from "../../../core/github/service";
import type {
  GitHubCommitData,
  GitHubJobFetchResult,
  GitHubProviderConfig,
  GitHubPullRequest,
  GitHubWorkflowRun,
} from "../../../core/github/types";
import { DEFAULT_GITHUB_CONFIG } from "../../../core/github/types";
import type { AppActions, AppState } from "../../context/state";
import { usePollingProvider } from "../shared/use-polling-provider";

export interface UseGitHubCIResult {
  getCommitData: (sha: string) => GitHubCommitData | null;
  heldEntries: () => GitHubCommitData[];
  pullRequestsAt: (sha: string) => GitHubPullRequest[];
  closedPullRequestsAt: (sha: string) => GitHubPullRequest[];
  heldPullRequests: () => GitHubPullRequest[];
  fetchJobsForRun: (run: GitHubWorkflowRun, signal?: AbortSignal) => Promise<GitHubJobFetchResult>;
  fetchJobLogForJob: (jobId: number, run: { headSha: string; status: string }, signal?: AbortSignal) => Promise<string>;
  fetchCommitDataForSHA: (sha: string, force?: boolean) => Promise<void>;
  refresh: () => Promise<void>;
  isAvailable: () => boolean;
  invalidate: () => void;
}

export function useGitHubCI(opts: {
  state: AppState;
  actions: AppActions;
  config?: Partial<GitHubProviderConfig> | Accessor<Partial<GitHubProviderConfig>>;
  adapters: GitHubAdapters;
  suspended?: Accessor<boolean>;
}): UseGitHubCIResult {
  const { state, actions } = opts;
  const staticCfg = typeof opts.config === "function" ? null : (opts.config ?? {});
  const configInput: Accessor<Partial<GitHubProviderConfig>> =
    typeof opts.config === "function" ? opts.config : () => staticCfg as Partial<GitHubProviderConfig>;
  const [parsedGitHubRepo, setParsedGitHubRepo] = createSignal(parseGitHubRemote(state.remoteUrl()));
  const [cachedGitHubRepo, setCachedGitHubRepo] = createSignal<ReturnType<typeof parseGitHubRemote>>(null);
  createEffect(() => {
    const repo = parseGitHubRemote(state.remoteUrl());
    setParsedGitHubRepo(repo);
    setCachedGitHubRepo(
      repo && isTrustedGitHubHost(repo.hostname, configInput().trustedEnterpriseHost ?? null) ? repo : null,
    );
  });

  const { service, lifecycle, track } = usePollingProvider({
    id: "github-actions",
    displayName: "GitHub",
    state,
    actions,
    suspended: opts.suspended,
    defaults: DEFAULT_GITHUB_CONFIG,
    config: configInput,
    cache: opts.adapters.cache,
    identity: partial =>
      JSON.stringify({
        repoPath: state.repoPath(),
        remoteUrl: state.remoteUrl(),
        enabled: partial.enabled ?? DEFAULT_GITHUB_CONFIG.enabled,
        tokenEnvVar: partial.tokenEnvVar ?? DEFAULT_GITHUB_CONFIG.tokenEnvVar,
        tokenFrom: partial.tokenFrom ?? null,
        tokenCommand: partial.tokenCommand ?? null,
        trustedEnterpriseHost: partial.trustedEnterpriseHost ?? null,
        fetchDepth: partial.fetchDepth ?? DEFAULT_GITHUB_CONFIG.fetchDepth,
        cacheLimit: partial.cacheLimit ?? DEFAULT_GITHUB_CONFIG.cacheLimit,
      }),
    isBackgroundReady: () => cachedGitHubRepo() !== null,
    createService: ctx =>
      createGitHubService({
        ...ctx,
        api: opts.adapters.api,
        repo: cachedGitHubRepo,
        parsedRepo: parsedGitHubRepo,
        token: opts.adapters.token,
      }),
  });

  return {
    getCommitData: track(service.getCommitData),
    heldEntries: track(service.heldEntries),
    pullRequestsAt: track(service.pullRequestsAt),
    closedPullRequestsAt: track(service.closedPullRequestsAt),
    heldPullRequests: track(service.heldPullRequests),
    fetchJobsForRun: service.fetchJobsForRun,
    fetchJobLogForJob: service.fetchJobLogForJob,
    fetchCommitDataForSHA: service.fetchCommitDataForSHA,
    refresh: service.refreshWindow,
    isAvailable: service.isAvailable,
    invalidate: lifecycle.resetCaches,
  };
}
