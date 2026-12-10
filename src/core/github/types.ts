import type { ProviderFailure } from "../provider-failure";
import {
  DEFAULT_PROVIDER_AUTO_REFRESH_SECONDS,
  DEFAULT_PROVIDER_CACHE_LIMIT,
  DEFAULT_PROVIDER_LIMIT,
  type ProviderAutoRefreshSeconds,
  type ProviderCacheLimit,
  type ProviderLimit,
} from "../provider-settings";
import type { TokenFrom } from "../token";

// ── GitHub API response shapes ────────────────────────────────────────────/** Raw job as returned by GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs */
export interface GitHubApiJob {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
  steps: GitHubApiStep[];
  run_attempt?: number;
}

export interface GitHubApiStep {
  name: string;
  status: string;
  conclusion: string | null;
  number: number;
  started_at: string | null;
  completed_at: string | null;
}

// ── Derived / mapped types used by the UI ────────────────────────────────

export interface GitHubWorkflowRun {
  id: number;
  name: string;
  url?: string;
  status: string;
  conclusion: string | null;
  headSha: string;
  headBranch?: string;
  event: string;
  runNumber: number;
  startedAt?: string | null;
  updatedAt: string;
}

export interface GitHubAnnotation {
  level: "failure" | "warning" | "notice";
  path: string;
  line: number | null;
  message: string;
}

export interface GitHubJob {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
  steps: GitHubStep[];
  annotations?: GitHubAnnotation[];
  runAttempt?: number;
}

export interface GitHubJobFetchResult {
  jobs: GitHubJob[];
  error: string | null;
  failure?: ProviderFailure;
}

export interface GitHubResult<T> {
  data: T;
  error: string | null;
  failure?: ProviderFailure;
}

export interface GitHubStep {
  name: string;
  status: string;
  conclusion: string | null;
  number: number;
  startedAt: string | null;
  completedAt: string | null;
}

export interface GitHubCommitData {
  sha: string;
  runs: GitHubWorkflowRun[];
}

export interface GitHubPullRequest {
  number: number;
  state: "open" | "merged" | "closed";
  title: string;
  url: string;
  draft: boolean;
  author: string;
  headSha: string;
  headRef: string;
  baseRef: string;
  baseSha: string;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

export interface GitHubRepo {
  owner: string;
  repo: string;
  hostname: string;
}

export interface GitHubProviderConfig {
  enabled: boolean;
  tokenEnvVar: string;
  tokenFrom?: TokenFrom;
  tokenCommand?: string;
  trustedEnterpriseHost: string | null;
  fetchDepth: ProviderLimit;
  cacheLimit: ProviderCacheLimit;
  autoRefreshSeconds: ProviderAutoRefreshSeconds;
}

export const DEFAULT_GITHUB_CONFIG: GitHubProviderConfig = {
  enabled: false,
  tokenEnvVar: "GITHUB_TOKEN",
  trustedEnterpriseHost: null,
  fetchDepth: DEFAULT_PROVIDER_LIMIT,
  cacheLimit: DEFAULT_PROVIDER_CACHE_LIMIT,
  autoRefreshSeconds: DEFAULT_PROVIDER_AUTO_REFRESH_SECONDS,
};

export type GraphQLFetchResult = GitHubResult<GitHubWorkflowRun[]>;
