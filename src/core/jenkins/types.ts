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

export interface JenkinsJobConfig {
  label?: string;
  url: string;
  /** A multibranch project's branch job: the branch it builds. Never set in the config. */
  branch?: string;
}

/** A job's URL as compared: without spaces or a slash at its end. */
export const withoutSlash = (url: string) => url.trim().replace(/\/+$/, "");

/** Whether a job is one of the configured ones, or a branch job of a configured project. */
export function isConfiguredJob(jobUrl: string, configured: readonly Pick<JenkinsJobConfig, "url">[]): boolean {
  const url = withoutSlash(jobUrl);
  return configured.some(job => {
    const root = withoutSlash(job.url);
    return url === root || url.startsWith(`${root}/`);
  });
}

export const JENKINS_MULTIBRANCH_JOB_LIMIT = 25;

export interface JenkinsProviderConfig {
  enabled: boolean;
  username?: string;
  tokenEnvVar: string;
  /** Where the token comes from: the variable unless `command` (Menu → Providers' Token from). */
  tokenFrom?: TokenFrom;
  /** What `command` runs for the token (`gh auth token`). */
  tokenCommand?: string;
  /** Graph SHA window and builds inspected per job. */
  fetchDepth: ProviderLimit;
  cacheLimit: ProviderCacheLimit;
  autoRefreshSeconds: ProviderAutoRefreshSeconds;
  jobs: JenkinsJobConfig[];
}

export const DEFAULT_JENKINS_CONFIG: JenkinsProviderConfig = {
  enabled: false,
  tokenEnvVar: "JENKINS_TOKEN",
  fetchDepth: DEFAULT_PROVIDER_LIMIT,
  cacheLimit: DEFAULT_PROVIDER_CACHE_LIMIT,
  autoRefreshSeconds: DEFAULT_PROVIDER_AUTO_REFRESH_SECONDS,
  jobs: [],
};

export interface JenkinsRun {
  id: string;
  name: string;
  status: string;
  conclusion: string | null;
  headSha: string;
  runNumber: number;
  startedAt: string | null;
  updatedAt: string;
  url: string;
  jobLabel: string;
  jobUrl: string;
  /** The branch it built, for a multibranch branch job; missing for other jobs and in older cached runs. */
  branch?: string;
}

export interface JenkinsStage {
  id: string;
  name: string;
  status: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

/**
 * A failed stage's failed step, from Jenkins's Pipeline REST API: its own log, so a stage in a parallel branch has one
 * too (the console mixes the branches' lines).
 */
export interface JenkinsFailedStep {
  /** The step's name (`Shell Script`). */
  name: string;
  /** What it ran, as Jenkins describes it (`npm run lint`). */
  command: string | null;
  /** Why it failed (`script returned exit code 1`). */
  error: string | null;
  /** Its log as plain text: Jenkins gives at most the last 10 KB. */
  log: string;
  /** Whether Jenkins left the log's beginning out. */
  cut: boolean;
}

/** A file a build archived (`archiveArtifacts`): its path in the build's artifacts and its URL (behind Jenkins's login). */
export interface JenkinsArtifact {
  path: string;
  url: string;
}

/** A failed JUnit test: where it is, and why it failed. */
export interface JenkinsFailedTest {
  className: string;
  name: string;
  details: string | null;
  stackTrace: string | null;
}

/** A finished build's JUnit test report: its counts and (up to 50) failed tests. */
export interface JenkinsTestReport {
  passCount: number;
  failCount: number;
  skipCount: number;
  failed: JenkinsFailedTest[];
}

export interface JenkinsJob {
  id: string;
  name: string;
  status: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
  steps: JenkinsStage[];
  /**
   * The build's test report, read once the build has finished: null when it has none, missing while it is not known
   * (still running, or the report could not be read, so it is asked for again).
   */
  tests?: JenkinsTestReport | null;
}

/**
 * What a row under a build stands for: an entry of its log (the whole build when it has no stages, or one stage), or
 * its test report.
 */
export type JenkinsTreeRow =
  { kind: "log"; pipeline: JenkinsJob; entry: number } | { kind: "tests"; report: JenkinsTestReport };

export interface JenkinsCommitData {
  sha: string;
  runs: JenkinsRun[];
  resolved: boolean;
}

export interface JenkinsJobFetchResult {
  jobs: JenkinsJob[];
  error: string | null;
  /** What kind of failure `error` is (core/provider-failure.ts). */
  failure?: ProviderFailure;
  /** Answered after the settings or the repository changed: no one's answer, not a run with no jobs. */
  stale?: true;
}

/** One listing of the configured jobs' builds for some commits. */
export interface JenkinsListedBuilds {
  data: JenkinsRun[];
  error: string | null;
  /** What kind of failure `error` is (core/provider-failure.ts). */
  failure?: ProviderFailure;
  jobUrls: string[];
  discoveryComplete: boolean;
  discoveryTruncated: boolean;
  branchJobs: { shown: number; total: number };
  lastBuilds: Map<string, number>;
  /** The jobs listed whole this time, by URL: kept, matched to the graph's new commits while unchanged. */
  listings?: Map<string, JenkinsJobListing>;
}

/**
 * A job's builds as last listed, all finished, while its last build is still `lastBuild`: a commit new to the graph is
 * matched to them without listing the job again. Its `depth` builds as the API gave them: the adapter's to read.
 */
export interface JenkinsJobListing {
  lastBuild: number;
  depth: number;
  builds: readonly unknown[];
}
