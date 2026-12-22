/**
 * GitHub Actions provider — type definitions.
 *
 * These types model the GitHub Actions API responses and the derived
 * data structures used by the UI.  Nothing in this file is shared with
 * other providers; each provider owns its own type hierarchy.
 */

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
  /** Which attempt of the run the job belongs to (re-runs). */
  run_attempt?: number;
}

/** Raw step within a job. */
export interface GitHubApiStep {
  name: string;
  status: string;
  conclusion: string | null;
  number: number;
  started_at: string | null;
  completed_at: string | null;
}

// ── Derived / mapped types used by the UI ────────────────────────────────

/**
 * Mapped workflow run — GitHub API fields normalised to camelCase and
 * trimmed to the fields actually used by the UI.
 */
export interface GitHubWorkflowRun {
  id: number;
  /** Workflow name, defaulting to "(unnamed)" when the API returns null. */
  name: string;
  /**
   * Its workflow's id: two workflow files can have the same name. Missing in runs cached before codepulse read it.
   */
  workflowId?: number;
  url?: string;
  status: string;
  conclusion: string | null;
  headSha: string;
  /** The branch it ran for (a pull request's head branch); missing in runs cached before codepulse read it. */
  headBranch?: string;
  event: string;
  runNumber: number;
  startedAt?: string | null;
  updatedAt: string;
}

/** An artifact a run uploaded (`actions/upload-artifact`): a zip GitHub keeps for a while, downloaded behind its login. */
export interface GitHubArtifact {
  id: number;
  name: string;
  sizeBytes: number;
  /** Past its retention: GitHub has deleted it. */
  expired: boolean;
}

/** A check run annotation: what failed (or warns) and where. */
export interface GitHubAnnotation {
  level: "failure" | "warning" | "notice";
  path: string;
  /** Start line, or null when it names no line. */
  line: number | null;
  message: string;
}

/** Mapped job within a workflow run. */
export interface GitHubJob {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
  steps: GitHubStep[];
  /** A failed job's annotations, once read (an Actions job is a check run with the same id). */
  annotations?: GitHubAnnotation[];
  /** The run attempt (1 for the first run). Unknown for jobs listed by GraphQL, which lists the latest only. */
  runAttempt?: number;
}

export interface GitHubJobFetchResult {
  jobs: GitHubJob[];
  error: string | null;
  /** What kind of failure `error` is (core/provider-failure.ts). */
  failure?: ProviderFailure;
  /** Answered after the settings or the repository changed: no one's answer, not a run with no jobs. */
  stale?: true;
}

export interface GitHubResult<T> {
  data: T;
  error: string | null;
  /** What kind of failure `error` is (core/provider-failure.ts). */
  failure?: ProviderFailure;
}

/** Mapped step within a job. */
export interface GitHubStep {
  name: string;
  status: string;
  conclusion: string | null;
  number: number;
  startedAt: string | null;
  completedAt: string | null;
}

/**
 * All CI data for a single commit SHA.
 * Stored in the provider's in-memory cache keyed by SHA.
 */
export interface GitHubCommitData {
  sha: string;
  /** All runs associated with this SHA, most-recently-updated first. */
  runs: GitHubWorkflowRun[];
}

/**
 * A pull request: an open one as the graph's chip, the Pull requests tab and the Dashboard show it; a merged or closed
 * one in the tab and on the Dashboard only.
 */
export interface GitHubPullRequest {
  number: number;
  state: "open" | "merged" | "closed";
  title: string;
  url: string;
  draft: boolean;
  /** Its author's login. */
  author: string;
  /** The commit its branch points at now: the one the graph marks. */
  headSha: string;
  headRef: string;
  /** The branch it would merge into, and the commit that branch points at ("" when GitHub didn't say). */
  baseRef: string;
  baseSha: string;
  createdAt: string;
  updatedAt: string;
  /** When it was merged, or closed without merging; null while it is open. */
  closedAt: string | null;
}

/** GitHub repository coordinates, parsed from the remote URL. */
export interface GitHubRepo {
  owner: string;
  repo: string;
  /** Hostname of the GitHub instance (e.g. "github.com" or "github.example.com"). */
  hostname: string;
}

/** Config for the GitHub Actions provider (subset of CodepulseConfig). */
export interface GitHubProviderConfig {
  /** Whether the provider is enabled. Defaults to false. */
  enabled: boolean;
  /** Name of the environment variable holding the Personal Access Token.
   *  Defaults to "GITHUB_TOKEN". */
  tokenEnvVar: string;
  /** Where the token comes from: the variable unless `command` (Menu → Providers' Token from). */
  tokenFrom?: TokenFrom;
  /** What `command` runs for the token (`gh auth token`). */
  tokenCommand?: string;
  /** Trusted GitHub Enterprise host for this repo. github.com is always trusted. */
  trustedEnterpriseHost: string | null;
  /** Graph SHA window queried from Actions. */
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

/**
 * One GraphQL listing of the runs of some commits. `incomplete`: the commits whose runs were not all read (the others'
 * are whole), on an error on a later page or cut short at the page limit. An error without it leaves every commit
 * incomplete.
 */
export type GraphQLFetchResult = GitHubResult<GitHubWorkflowRun[]> & { incomplete?: string[] };
