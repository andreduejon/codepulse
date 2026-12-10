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

export const JENKINS_MULTIBRANCH_JOB_LIMIT = 25;

export interface JenkinsProviderConfig {
  enabled: boolean;
  username?: string;
  tokenEnvVar: string;
  tokenFrom?: TokenFrom;
  tokenCommand?: string;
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

export interface JenkinsFailedTest {
  className: string;
  name: string;
  details: string | null;
  stackTrace: string | null;
}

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
  tests?: JenkinsTestReport | null;
}

export type JenkinsTreeRow =
  | { kind: "log"; pipeline: JenkinsJob; entry: number }
  | { kind: "tests"; report: JenkinsTestReport };

export interface JenkinsCommitData {
  sha: string;
  runs: JenkinsRun[];
  resolved: boolean;
}

export interface JenkinsJobFetchResult {
  jobs: JenkinsJob[];
  error: string | null;
  failure?: ProviderFailure;
}

export interface JenkinsListedBuilds {
  data: JenkinsRun[];
  error: string | null;
  failure?: ProviderFailure;
  jobUrls: string[];
  discoveryComplete: boolean;
  discoveryTruncated: boolean;
  branchJobs: { shown: number; total: number };
  lastBuilds: Map<string, number>;
}
