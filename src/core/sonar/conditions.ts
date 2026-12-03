/**
 * A quality gate's condition in words: which measure (`Coverage on new code`), what the analysis measured (`84.6%`)
 * and what the gate asks (`at least 80%`). A rating's values read as letters, a percent's with its sign.
 */
import type { SonarCondition } from "./types";
import { sonarRating } from "./values";

const NAMES: Record<string, string> = {
  coverage: "Coverage",
  duplicated_lines_density: "Duplication",
  violations: "Issues",
  security_hotspots_reviewed: "Security hotspots reviewed",
  software_quality_security_rating: "Security",
  software_quality_reliability_rating: "Reliability",
  software_quality_maintainability_rating: "Maintainability",
  security_review_rating: "Security hotspots reviewed",
  security_rating: "Security",
  reliability_rating: "Reliability",
  sqale_rating: "Maintainability",
  software_quality_security_issues: "Security issues",
  software_quality_reliability_issues: "Reliability issues",
  software_quality_maintainability_issues: "Maintainability issues",
  software_quality_blocker_issues: "Blocker issues",
  software_quality_high_issues: "High issues",
};

const isPercent = (metric: string) => /coverage|density|reviewed$/.test(metric);
const isRating = (metric: string) => metric.endsWith("_rating");

/** The measure a condition is on: `Coverage on new code`, or the metric's key when Sonar has one codepulse doesn't know. */
export function sonarConditionName(metric: string): string {
  const overall = metric.startsWith("new_") ? metric.slice(4) : metric;
  const name = NAMES[overall] ?? overall.replaceAll("_", " ");
  return metric.startsWith("new_") ? `${name} on new code` : name;
}

/** A value of the condition's measure as it reads: `84.6%`, `C`, `2`. */
export function sonarConditionValue(metric: string, value: string | null): string {
  if (value === null || value === "") return "-";
  if (isRating(metric)) return sonarRating(value) ?? value;
  const number = Number(value);
  if (!Number.isFinite(number)) return value;
  const shown = Number.isInteger(number) ? String(number) : number.toFixed(1);
  return isPercent(metric) ? `${shown}%` : shown;
}

/**
 * What the gate asks, by when it fails: `LT` fails below the threshold (`at least 80%`), `GT` above it (`at most 0`);
 * for a rating, `GT` 1 asks for `A`, `GT` 2 for `B` or better.
 */
export function sonarConditionRule(condition: Pick<SonarCondition, "metric" | "comparator" | "threshold">): string {
  const threshold = sonarConditionValue(condition.metric, condition.threshold);
  if (isRating(condition.metric) && condition.comparator === "GT")
    return threshold === "A" ? "A" : `${threshold} or better`;
  if (condition.comparator === "LT") return `at least ${threshold}`;
  if (condition.comparator === "GT") return `at most ${threshold}`;
  return threshold;
}

/** What the gate asks, as symbols where numbers speak for themselves: `≥ 80%`, `≤ 0`; a rating as words (`B or better`). */
export function sonarConditionSymbol(condition: Pick<SonarCondition, "metric" | "comparator" | "threshold">): string {
  const threshold = sonarConditionValue(condition.metric, condition.threshold);
  if (isRating(condition.metric)) return sonarConditionRule(condition);
  if (condition.comparator === "LT") return `≥ ${threshold}`;
  if (condition.comparator === "GT") return `≤ ${threshold}`;
  return threshold;
}
