/**
 * Sonar's analyses as the cache keeps them, per commit, and how new ones merge in: plain functions, no storage. An
 * analysis never changes once Sonar has processed it, so the cache keeps every one it saw: Sonar itself keeps only a
 * day's last after a day.
 */
import {
  SONAR_SEVERITIES,
  type SonarAnalysis,
  type SonarCondition,
  type SonarIssues,
  type SonarMeasures,
} from "./types";
import { sonarTime } from "./values";

/**
 * The shape of what the cache keeps. Raised when codepulse starts reading something new of an analysis (a measure):
 * an entry of an older shape is not read, so its analyses are read again from Sonar instead of showing without it.
 */
export const SONAR_CACHE_VERSION = 2;

export interface SonarCacheEntry {
  version: number;
  sha: string;
  analyses: SonarAnalysis[];
  /**
   * The open issues of its analyses, by analysis key, as read while each was its branch's newest: Sonar keeps a
   * branch's issues only for its newest analysis, so an older one's are only here.
   */
  issues?: Record<string, SonarIssues>;
}

/** What goes into a commit's entry: analyses read, or an analysis's issues. */
export type SonarCacheIncoming = { analysis: SonarAnalysis } | { issuesOf: string; issues: SonarIssues };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const nullableString = (value: unknown) => value === null || typeof value === "string";
const nullableNumber = (value: unknown) => value === null || typeof value === "number";

function isMeasures(value: unknown): value is SonarMeasures {
  return (
    isRecord(value) &&
    isRecord(value.ratings) &&
    nullableNumber(value.coverage) &&
    nullableNumber(value.duplication) &&
    isRecord(value.issues) &&
    (value.openIssues === undefined || nullableNumber(value.openIssues))
  );
}

function isCondition(value: unknown): value is SonarCondition {
  return (
    isRecord(value) &&
    typeof value.metric === "string" &&
    typeof value.passed === "boolean" &&
    typeof value.comparator === "string" &&
    typeof value.threshold === "string" &&
    nullableString(value.actual)
  );
}

const QUALITIES = new Set(["security", "reliability", "maintainability"]);
const SEVERITIES = new Set<string>(SONAR_SEVERITIES);

function isIssues(value: unknown): value is SonarIssues {
  return (
    isRecord(value) &&
    typeof value.total === "number" &&
    Array.isArray(value.issues) &&
    value.issues.every(
      issue =>
        isRecord(issue) &&
        typeof issue.key === "string" &&
        typeof issue.rule === "string" &&
        typeof issue.message === "string" &&
        typeof issue.file === "string" &&
        nullableNumber(issue.line) &&
        SEVERITIES.has(issue.severity as string) &&
        QUALITIES.has(issue.quality as string) &&
        typeof issue.createdAt === "string" &&
        typeof issue.url === "string",
    )
  );
}

export function isSonarAnalysis(value: unknown): value is SonarAnalysis {
  return (
    isRecord(value) &&
    typeof value.key === "string" &&
    typeof value.project === "string" &&
    typeof value.projectName === "string" &&
    nullableString(value.branch) &&
    nullableString(value.sonarBranch) &&
    typeof value.sha === "string" &&
    typeof value.date === "string" &&
    (value.gate === "passed" || value.gate === "failed" || value.gate === "none") &&
    Array.isArray(value.conditions) &&
    value.conditions.every(isCondition) &&
    isMeasures(value.measures) &&
    (value.previous === undefined || isMeasures(value.previous)) &&
    typeof value.url === "string"
  );
}

export function isSonarCacheEntry(value: unknown): value is SonarCacheEntry {
  return (
    isRecord(value) &&
    value.version === SONAR_CACHE_VERSION &&
    typeof value.sha === "string" &&
    Array.isArray(value.analyses) &&
    value.analyses.every(isSonarAnalysis) &&
    (value.issues === undefined || (isRecord(value.issues) && Object.values(value.issues).every(isIssues)))
  );
}

/** A commit's entry with what came in: analyses merged (the incoming one wins), an analysis's issues set. */
export function mergeSonarEntry(
  sha: string,
  existing: SonarCacheEntry | null,
  incoming: readonly SonarCacheIncoming[],
): SonarCacheEntry {
  const analyses = mergeSonarAnalyses(
    existing?.analyses ?? [],
    incoming.flatMap(item => ("analysis" in item ? [item.analysis] : [])),
  );
  const issues = { ...existing?.issues };
  for (const item of incoming) if ("issuesOf" in item) issues[item.issuesOf] = item.issues;
  // Only the issues of an analysis the entry holds.
  const kept = Object.fromEntries(Object.entries(issues).filter(([key]) => analyses.some(a => a.key === key)));
  return { version: SONAR_CACHE_VERSION, sha, analyses, ...(Object.keys(kept).length > 0 ? { issues: kept } : {}) };
}

/** The analyses of both, one of each key (the incoming one wins), newest first. */
export function mergeSonarAnalyses(
  existing: readonly SonarAnalysis[],
  incoming: readonly SonarAnalysis[],
): SonarAnalysis[] {
  const byKey = new Map(existing.map(analysis => [analysis.key, analysis]));
  for (const analysis of incoming) byKey.set(analysis.key, analysis);
  return [...byKey.values()].sort((a, b) => sonarTime(b.date) - sonarTime(a.date));
}
