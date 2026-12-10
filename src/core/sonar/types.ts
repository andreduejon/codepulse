import {
  DEFAULT_PROVIDER_AUTO_REFRESH_SECONDS,
  DEFAULT_PROVIDER_CACHE_LIMIT,
  DEFAULT_PROVIDER_LIMIT,
  type ProviderAutoRefreshSeconds,
  type ProviderCacheLimit,
  type ProviderLimit,
} from "../provider-settings";
import type { TokenFrom } from "../token";

export interface SonarProjectConfig {
  key: string;
}

export interface SonarProviderConfig {
  enabled: boolean;
  url: string;
  tokenEnvVar: string;
  tokenFrom?: TokenFrom;
  tokenCommand?: string;
  fetchDepth: ProviderLimit;
  cacheLimit: ProviderCacheLimit;
  autoRefreshSeconds: ProviderAutoRefreshSeconds;
  projects: SonarProjectConfig[];
}

export const DEFAULT_SONAR_CONFIG: SonarProviderConfig = {
  enabled: false,
  url: "",
  tokenEnvVar: "SONAR_TOKEN",
  fetchDepth: DEFAULT_PROVIDER_LIMIT,
  cacheLimit: DEFAULT_PROVIDER_CACHE_LIMIT,
  autoRefreshSeconds: DEFAULT_PROVIDER_AUTO_REFRESH_SECONDS,
  projects: [],
};

export type SonarGate = "passed" | "failed" | "none";

export type SonarRating = "A" | "B" | "C" | "D" | "E";

export const SONAR_RATING_KINDS = ["security", "reliability", "maintainability", "hotspots"] as const;
export type SonarRatingKind = (typeof SONAR_RATING_KINDS)[number];

export const SONAR_RATING_NAMES: Record<SonarRatingKind, string> = {
  security: "Security",
  reliability: "Reliability",
  maintainability: "Maintainability",
  hotspots: "Security hotspots reviewed",
};

export interface SonarCondition {
  metric: string;
  passed: boolean;
  comparator: string;
  threshold: string;
  actual: string | null;
}

export interface SonarMeasures {
  ratings: Partial<Record<SonarRatingKind, SonarRating>>;
  coverage: number | null;
  duplication: number | null;
  /** Open issues by software quality; for `hotspots`, the security hotspots still to review. */
  issues: Partial<Record<SonarRatingKind, number>>;
  openIssues?: number | null;
}

export interface SonarAnalysis {
  key: string;
  project: string;
  projectName: string;
  branch: string | null;
  sonarBranch: string | null;
  sha: string;
  date: string;
  build?: string;
  gate: SonarGate;
  conditions: SonarCondition[];
  measures: SonarMeasures;
  previous?: SonarMeasures;
  url: string;
}

export interface SonarQueuedScan {
  id: string;
  project: string;
  projectName: string;
  branch: string;
  submittedAt: string;
  startedAt: string | null;
  sha: string;
}

export interface SonarCommitData {
  sha: string;
  analyses: SonarAnalysis[];
  queued: SonarQueuedScan[];
}

export const SONAR_SEVERITIES = ["blocker", "high", "medium", "low", "info"] as const;
export type SonarSeverity = (typeof SONAR_SEVERITIES)[number];

export interface SonarIssue {
  key: string;
  rule: string;
  message: string;
  file: string;
  line: number | null;
  severity: SonarSeverity;
  quality: "security" | "reliability" | "maintainability";
  createdAt: string;
  url: string;
}

export interface SonarIssues {
  issues: SonarIssue[];
  total: number;
  counts?: Partial<Record<SonarSeverity, number>>;
}
