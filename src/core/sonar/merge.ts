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
 *
 * Raising it costs what Sonar can't give again: the cache deletes an entry it can't read, and with it the issues kept
 * for its analyses (Sonar keeps them only for a branch's newest) and the analyses Sonar has since dropped (one a day
 * after a day). So a new field that may be missing is optional instead, filled in when its branch is listed again,
 * and an older version whose entries are still whole stays readable (`READABLE_VERSIONS`).
 */
export const SONAR_CACHE_VERSION = 4;

/** Versions read as they are: 3 lacks only each analysis's `build`, filled in when its branch is listed again. */
const READABLE_VERSIONS = new Set([3, SONAR_CACHE_VERSION]);

export interface SonarCacheEntry {
  version: number;
  sha: string;
  analyses: SonarAnalysis[];
}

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

/** An analysis's open issues as the cache keeps them, apart from its commit's entry. */
export function isSonarIssues(value: unknown): value is SonarIssues {
  return (
    isRecord(value) &&
    typeof value.total === "number" &&
    (value.counts === undefined ||
      (isRecord(value.counts) &&
        Object.entries(value.counts).every(([key, count]) => SEVERITIES.has(key) && typeof count === "number"))) &&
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
    (value.build === undefined || typeof value.build === "string") &&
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
    typeof value.version === "number" &&
    READABLE_VERSIONS.has(value.version) &&
    typeof value.sha === "string" &&
    Array.isArray(value.analyses) &&
    value.analyses.every(isSonarAnalysis)
  );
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
