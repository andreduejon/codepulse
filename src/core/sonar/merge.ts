/**
 * Sonar's analyses as the cache keeps them, per commit, and how new ones merge in: plain functions, no storage. An
 * analysis never changes once Sonar has processed it, so the cache keeps every one it saw: Sonar itself keeps only a
 * day's last after a day.
 */
import { arr, bool, isRecord, nullNum, nullStr, num, oneOf, opt, shape, str } from "../schema";
import {
  SONAR_SEVERITIES,
  type SonarAnalysis,
  type SonarCondition,
  type SonarIssues,
  type SonarMeasures,
} from "./types";
import { sonarTime } from "./values";

/**
 * Raised when codepulse starts reading something new of an analysis. Keep older versions readable in
 * `READABLE_VERSIONS` whenever new fields are optional, because raising drops cached history Sonar no longer holds.
 */
export const SONAR_CACHE_VERSION = 4;

/** Versions read as they are: 3 lacks only each analysis's `build`, filled in when its branch is listed again. */
const READABLE_VERSIONS = new Set([3, SONAR_CACHE_VERSION]);

export interface SonarCacheEntry {
  version: number;
  sha: string;
  analyses: SonarAnalysis[];
}

const isMeasures = shape<SonarMeasures>({
  ratings: isRecord,
  coverage: nullNum,
  duplication: nullNum,
  issues: isRecord,
  openIssues: opt(nullNum),
});

const isCondition = shape<SonarCondition>({
  metric: str,
  passed: bool,
  comparator: str,
  threshold: str,
  actual: nullStr,
});

const isQuality = oneOf("security", "reliability", "maintainability");
const isSeverity = oneOf(...SONAR_SEVERITIES);

const isSonarIssue = shape({
  key: str,
  rule: str,
  message: str,
  file: str,
  line: nullNum,
  severity: isSeverity,
  quality: isQuality,
  createdAt: str,
  url: str,
});

/** An analysis's open issues as the cache keeps them, apart from its commit's entry. */
export const isSonarIssues = shape<SonarIssues>({
  total: num,
  counts: opt(v => isRecord(v) && Object.entries(v).every(([k, count]) => isSeverity(k) && num(count))),
  issues: arr(isSonarIssue),
});

export const isSonarAnalysis = shape<SonarAnalysis>({
  key: str,
  project: str,
  projectName: str,
  branch: nullStr,
  sonarBranch: nullStr,
  sha: str,
  date: str,
  build: opt(str),
  gate: oneOf("passed", "failed", "none"),
  conditions: arr(isCondition),
  measures: isMeasures,
  previous: opt(isMeasures),
  url: str,
});

export const isSonarCacheEntry = shape<SonarCacheEntry>({
  version: v => num(v) && READABLE_VERSIONS.has(v),
  sha: str,
  analyses: arr(isSonarAnalysis),
});

/** The analyses of both, one of each key (the incoming one wins), newest first. */
export function mergeSonarAnalyses(
  existing: readonly SonarAnalysis[],
  incoming: readonly SonarAnalysis[],
): SonarAnalysis[] {
  const byKey = new Map(existing.map(analysis => [analysis.key, analysis]));
  for (const analysis of incoming) byKey.set(analysis.key, analysis);
  return [...byKey.values()].sort((a, b) => sonarTime(b.date) - sonarTime(a.date));
}
