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
  maintainability_rating: "Maintainability",
  software_quality_security_issues: "Security issues",
  software_quality_reliability_issues: "Reliability issues",
  software_quality_maintainability_issues: "Maintainability issues",
  software_quality_blocker_issues: "Blocker issues",
  software_quality_high_issues: "High issues",
  sqale_debt_ratio: "Technical debt ratio",
  software_quality_maintainability_debt_ratio: "Technical debt ratio",
};

const isPercent = (metric: string) => /coverage|density|reviewed$|debt_ratio$/.test(metric);
const isRating = (metric: string) => metric.endsWith("_rating");

export function sonarConditionName(metric: string): string {
  const overall = metric.startsWith("new_") ? metric.slice(4) : metric;
  const name = NAMES[overall] ?? overall.replaceAll("_", " ");
  return metric.startsWith("new_") ? `${name} on new code` : name;
}

export function sonarConditionValue(metric: string, value: string | null): string {
  if (value === null || value === "") return "-";
  if (isRating(metric)) return sonarRating(value) ?? value;
  const number = Number(value);
  if (!Number.isFinite(number)) return value;
  const shown = Number.isInteger(number) ? String(number) : number.toFixed(1);
  return isPercent(metric) ? `${shown}%` : shown;
}

export function sonarConditionRule(condition: Pick<SonarCondition, "metric" | "comparator" | "threshold">): string {
  const threshold = sonarConditionValue(condition.metric, condition.threshold);
  if (isRating(condition.metric) && condition.comparator === "GT")
    return threshold === "A" ? "A" : `${threshold} or better`;
  if (condition.comparator === "LT") return `at least ${threshold}`;
  if (condition.comparator === "GT") return `at most ${threshold}`;
  return threshold;
}
