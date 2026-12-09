/**
 * Sonar (SonarQube Server) as codepulse reads it: a project's analyses, each of one commit on one branch, with its
 * quality gate, ratings and coverage; the scans still waiting in Sonar's queue; and a branch's open issues.
 */

import {
  DEFAULT_PROVIDER_AUTO_REFRESH_SECONDS,
  DEFAULT_PROVIDER_CACHE_LIMIT,
  DEFAULT_PROVIDER_LIMIT,
  type ProviderAutoRefreshSeconds,
  type ProviderCacheLimit,
  type ProviderLimit,
} from "../provider-settings";
import type { TokenFrom } from "../token";

/** A project the repository is analysed as, by its exact key (`2598_e-ant:frontend-multi-branch-pipeline`). */
export interface SonarProjectConfig {
  key: string;
}

export interface SonarProviderConfig {
  enabled: boolean;
  /** The server: `https://sonar.example.com`. */
  url: string;
  tokenEnvVar: string;
  /** Where the token comes from: the variable unless `command` (Menu → Providers' Token from). */
  tokenFrom?: TokenFrom;
  /** What `command` runs for the token (`gh auth token`). */
  tokenCommand?: string;
  /** Analyses read per branch. */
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

/** A quality gate's outcome: `none` when the project has no gate. */
export type SonarGate = "passed" | "failed" | "none";

/** A rating, best to worst. */
export type SonarRating = "A" | "B" | "C" | "D" | "E";

/** The four ratings, in the order they show. */
export const SONAR_RATING_KINDS = ["security", "reliability", "maintainability", "hotspots"] as const;
export type SonarRatingKind = (typeof SONAR_RATING_KINDS)[number];

/** What each rating is of, by its full name. */
export const SONAR_RATING_NAMES: Record<SonarRatingKind, string> = {
  security: "Security",
  reliability: "Reliability",
  maintainability: "Maintainability",
  hotspots: "Security hotspots reviewed",
};

/** One condition of the gate: a metric, its threshold and what the analysis measured. */
export interface SonarCondition {
  metric: string;
  passed: boolean;
  /** `LT`: fails below the threshold; `GT`: fails above it. */
  comparator: string;
  threshold: string;
  actual: string | null;
}

/** What an analysis measured over the whole code. */
export interface SonarMeasures {
  ratings: Partial<Record<SonarRatingKind, SonarRating>>;
  /** Percent, or null when not measured. */
  coverage: number | null;
  duplication: number | null;
  /** Open issues by software quality; for `hotspots`, the security hotspots still to review. */
  issues: Partial<Record<SonarRatingKind, number>>;
  /** Open issues, each once (one of several qualities counts once); missing in analyses read before it was. */
  openIssues?: number | null;
}

export interface SonarAnalysis {
  /** Sonar's analysis key. */
  key: string;
  project: string;
  projectName: string;
  /** The branch it analysed (decoded: `feature/x`, not `feature%2Fx`); null for a pull request. */
  branch: string | null;
  /** The branch as Sonar names it, for its API and pages. */
  sonarBranch: string | null;
  sha: string;
  /** When it was analysed (the scanner's time), ISO. */
  date: string;
  /**
   * What the pipeline that scanned it named its build (the scanner's `sonar.buildString`): free text, as the pipeline
   * sent it, missing when it sent none.
   */
  build?: string;
  gate: SonarGate;
  conditions: SonarCondition[];
  measures: SonarMeasures;
  /** The branch's analysis before it, for what changed since. */
  previous?: SonarMeasures;
  /** Its page on the server. */
  url: string;
}

/** A scan Sonar has but not yet processed: its branch and when it came, without a commit until it is processed. */
export interface SonarQueuedScan {
  id: string;
  project: string;
  projectName: string;
  /** Decoded, as Git has it. */
  branch: string;
  submittedAt: string;
  /**
   * When Sonar started processing it (running, a couple of minutes); null while it waits its turn in the queue
   * (queued, which can be hours).
   */
  startedAt: string | null;
  /** The commit it is taken to be of: the branch's newest commit from before it came. */
  sha: string;
}

export interface SonarCommitData {
  sha: string;
  analyses: SonarAnalysis[];
  queued: SonarQueuedScan[];
}

/** An issue's severity, worst first (Sonar's software-quality impact). */
export const SONAR_SEVERITIES = ["blocker", "high", "medium", "low", "info"] as const;
export type SonarSeverity = (typeof SONAR_SEVERITIES)[number];

export interface SonarIssue {
  key: string;
  rule: string;
  message: string;
  /** The file, from the project's root. */
  file: string;
  line: number | null;
  severity: SonarSeverity;
  quality: "security" | "reliability" | "maintainability";
  createdAt: string;
  url: string;
}

/** A branch's open issues: as many as were read, of how many. */
export interface SonarIssues {
  issues: SonarIssue[];
  total: number;
  /**
   * When more were open than read: Sonar's count of each severity not read in full (an issue of several severities
   * counts under each), so a severity cut short shows how many it has.
   */
  counts?: Partial<Record<SonarSeverity, number>>;
}
