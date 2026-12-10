/**
 * GitHub Actions in the app: the Solid side of the GitHub service (core/github/service.ts), which holds the runs, jobs
 * and annotations and decides what to ask GitHub. This hook gives it its ports — the app's state, GitHub's API, the
 * cache, the token, the fetch lifecycle — and keeps the parsed remote reactive. usePollingProvider keeps its settings,
 * registers the provider and makes the service's reads reactive (`getCommitData` and `heldEntries` follow new data).
 *
 * Accepts state/actions directly (not via useContext) because this hook is called during AppContent setup — before
 * the AppStateContext.Provider renders in JSX (see AGENTS.md rule 5).
 */
import type { Accessor } from "solid-js";
import { createEffect, createSignal } from "solid-js";
import { isTrustedGitHubHost, parseGitHubRemote } from "../../../core/github/host";
import type { GitHubAdapters } from "../../../core/github/service";
import { createGitHubService } from "../../../core/github/service";
import { DEFAULT_GITHUB_CONFIG, type GitHubProviderConfig } from "../../../core/github/types";
import type { AppActions, AppState } from "../../context/state";
import { usePollingProvider } from "../shared/use-polling-provider";

export function useGitHubCI(opts: {
  state: AppState;
  actions: AppActions;
  /**
   * Provider config — a plain object snapshot or a reactive accessor. Pass the signal (not its value) so that toggling
   * `enabled` in the Providers menu is reflected immediately without a restart.
   */
  config?: Partial<GitHubProviderConfig> | Accessor<Partial<GitHubProviderConfig>>;
  /** Its API, cache and token: the root's (src/ports.ts). */
  adapters: GitHubAdapters;
  suspended?: Accessor<boolean>;
}) {
  const { state, actions } = opts;
  const staticCfg = typeof opts.config === "function" ? null : (opts.config ?? {});
  const configInput: Accessor<Partial<GitHubProviderConfig>> =
    typeof opts.config === "function" ? opts.config : () => staticCfg as Partial<GitHubProviderConfig>;
  // The remote as a GitHub repository: signals, so effects that ask isAvailable() run again once it is parsed.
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
    /** Retrieve all runs for a given commit SHA (null if not fetched yet). */
    getCommitData: track(service.getCommitData),
    /**
     * Every run it holds for the open repository, shaped like its cache entries: the dashboard shows the running ones
     * from here (the cache keeps only what ended). Reactive.
     */
    heldEntries: track(service.heldEntries),
    /** The open pull requests whose branch points at this commit, by number. Reactive. */
    pullRequestsAt: track(service.pullRequestsAt),
    /** The merged or closed ones whose branch pointed at it, last ended first. Reactive. */
    closedPullRequestsAt: track(service.closedPullRequestsAt),
    /** Every pull request it holds, open and recently ended: the Dashboard's events. Reactive. */
    heldPullRequests: track(service.heldPullRequests),
    /**
     * Fetch jobs for a run on demand and cache them.
     * Returns the jobs once fetched (or from cache).
     * Resolves to an empty array on provider errors; cancellation rejects with AbortError.
     */
    fetchJobsForRun: service.fetchJobsForRun,
    /**
     * Fetch the plain-text log for a specific job ID.
     * Resolves to an empty string if token or repo is unavailable.
     */
    fetchJobLogForJob: service.fetchJobLogForJob,
    /** The artifacts a run uploaded, for the copy. */
    fetchRunArtifacts: service.fetchRunArtifacts,
    /** Fetch CI data for one selected SHA on demand. `force` re-queries even if already loaded. */
    fetchCommitDataForSHA: service.fetchCommitDataForSHA,
    /** Trigger an immediate (non-conditional) refresh of CI data. */
    refresh: service.refreshWindow,
    /** True when the provider is available (token + GitHub remote detected). */
    isAvailable: service.isAvailable,
    /** Abort active work and clear repository-scoped provider state. */
    invalidate: lifecycle.resetCaches,
  };
}

export type UseGitHubCIResult = ReturnType<typeof useGitHubCI>;
