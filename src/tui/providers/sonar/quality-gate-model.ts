/**
 * The Quality tab's tree and its JSON: each project's and branch's newest analysis of the commit, its gate's
 * conditions and what it measured, and the earlier analyses of the same commit folded below it. A scan still waiting in
 * Sonar's queue comes first.
 */

import { latestAnalyses } from "../../../core/sonar/commit-data";
import { sonarConditionName, sonarConditionRule, sonarConditionValue } from "../../../core/sonar/conditions";
import { sonarPercentText } from "../../../core/sonar/events";
import {
  SONAR_RATING_KINDS,
  type SonarAnalysis,
  type SonarCommitData,
  type SonarCondition,
  type SonarQueuedScan,
  type SonarRating,
  type SonarRatingKind,
} from "../../../core/sonar/types";
import { sonarTime } from "../../../core/sonar/values";
import type { TreeNode } from "./tree";

export type GateLine =
  | { kind: "queued"; scan: SonarQueuedScan }
  | { kind: "analysis"; analysis: SonarAnalysis; earlier: boolean }
  /** What the pipeline that scanned it named its build, as it sent it. */
  | { kind: "build"; build: string }
  | { kind: "conditions" }
  /**
   * A condition: what was measured and the gate's threshold (`72.5% / 80%`), then its mark. `widths`: its group's
   * columns, so the values stand in columns.
   */
  | {
      kind: "condition";
      condition: SonarCondition;
      value: string;
      threshold: string;
      widths: { value: number; threshold: number };
    }
  | { kind: "measures" }
  | {
      kind: "measure";
      label: string;
      /** Open issues (hotspots to review); null for a percent. */
      count: number | null;
      /** The rating's letter, or the percent (`76.4%`). */
      value: string;
      rating?: SonarRating;
      /** Its group's column, so the numbers stand in a column: the count or the percent. */
      widths: { number: number };
    }
  | { kind: "earlier"; count: number };

const NAMES: Record<SonarRatingKind, string> = {
  security: "Security",
  reliability: "Reliability",
  maintainability: "Maintainability",
  hotspots: "Security hotspots",
};

/** A measure's number: its count, or (without one) its percent. A rating stands on the right, as a mark. */
export const measureNumber = (line: { count: number | null; rating?: SonarRating; value: string }) =>
  line.count !== null ? String(line.count) : line.rating ? "" : line.value;

/**
 * What an analysis measured over the whole code: each rating with its open issues, the coverage and the duplication.
 */
export function measureLines(analysis: SonarAnalysis): Extract<GateLine, { kind: "measure" }>[] {
  const { measures } = analysis;
  const lines: Omit<Extract<GateLine, { kind: "measure" }>, "widths">[] = [];
  for (const kind of SONAR_RATING_KINDS) {
    const rating = measures.ratings[kind];
    const count = measures.issues[kind];
    if (!rating && count === undefined) continue;
    lines.push({
      kind: "measure",
      label: NAMES[kind],
      count: count ?? null,
      value: rating ?? "-",
      ...(rating ? { rating } : {}),
    });
  }
  if (measures.coverage !== null)
    lines.push({
      kind: "measure",
      label: "Coverage",
      count: null,
      value: sonarPercentText(measures.coverage) ?? "",
    });
  if (measures.duplication !== null)
    lines.push({
      kind: "measure",
      label: "Duplication",
      count: null,
      value: sonarPercentText(measures.duplication) ?? "",
    });
  const widths = { number: Math.max(0, ...lines.map(line => measureNumber(line).length)) };
  return lines.map(line => ({ ...line, widths }));
}

/**
 * An analysis's node: its build (when its pipeline named one), its conditions and its measures, and the earlier ones of
 * its branch.
 */
function analysisNode(analysis: SonarAnalysis, earlier: readonly SonarAnalysis[]): TreeNode<GateLine> {
  const conditions = analysis.conditions.map(condition => ({
    condition,
    value: sonarConditionValue(condition.metric, condition.actual),
    threshold: sonarConditionValue(condition.metric, condition.threshold),
  }));
  const widths = {
    value: Math.max(0, ...conditions.map(line => line.value.length)),
    threshold: Math.max(0, ...conditions.map(line => line.threshold.length)),
  };
  const measures = measureLines(analysis);
  const children: TreeNode<GateLine>[] = [];
  if (analysis.build) children.push({ key: `${analysis.key}:build`, value: { kind: "build", build: analysis.build } });
  if (analysis.conditions.length > 0)
    children.push({
      key: `${analysis.key}:conditions`,
      value: { kind: "conditions" },
      open: true,
      children: conditions.map(line => ({
        key: `${analysis.key}:condition:${line.condition.metric}`,
        value: { kind: "condition", ...line, widths },
      })),
    });
  if (measures.length > 0)
    children.push({
      key: `${analysis.key}:measures`,
      value: { kind: "measures" },
      open: true,
      children: measures.map(line => ({ key: `${analysis.key}:measure:${line.label}`, value: line })),
    });
  if (earlier.length > 0)
    children.push({
      key: `${analysis.key}:earlier`,
      value: { kind: "earlier", count: earlier.length },
      children: earlier.map(older => ({
        key: `${analysis.key}:earlier:${older.key}`,
        value: { kind: "analysis", analysis: older, earlier: true },
      })),
    });
  return { key: analysis.key, value: { kind: "analysis", analysis, earlier: false }, open: true, children };
}

/** The tab's tree for a commit: its queued scans, then each project's and branch's newest analysis. */
export function qualityGateTree(data: SonarCommitData | null): TreeNode<GateLine>[] {
  if (!data) return [];
  const latest = latestAnalyses(data.analyses);
  const earlierOf = (analysis: SonarAnalysis) =>
    data.analyses
      .filter(
        other =>
          other.key !== analysis.key &&
          other.project === analysis.project &&
          other.sonarBranch === analysis.sonarBranch &&
          sonarTime(other.date) < sonarTime(analysis.date),
      )
      .sort((a, b) => sonarTime(b.date) - sonarTime(a.date));
  return [
    ...data.queued.map(scan => ({ key: `queued:${scan.id}`, value: { kind: "queued" as const, scan } })),
    ...latest.map(analysis => analysisNode(analysis, earlierOf(analysis))),
  ];
}

/** An analysis as the copy gives it: what the tab shows, in words a reader (or an AI assistant) needs no legend for. */
function analysisJson(analysis: SonarAnalysis) {
  return {
    project: analysis.project,
    projectName: analysis.projectName,
    branch: analysis.branch,
    build: analysis.build ?? null,
    analysedAt: analysis.date,
    qualityGate: analysis.gate,
    conditions: analysis.conditions.map(condition => ({
      measure: sonarConditionName(condition.metric),
      metric: condition.metric,
      passed: condition.passed,
      value: sonarConditionValue(condition.metric, condition.actual),
      asks: sonarConditionRule(condition),
    })),
    measures: analysis.measures,
    previousMeasures: analysis.previous ?? null,
    url: analysis.url,
  };
}

/** The commit's analyses and queued scans as JSON, for a reader or an AI assistant. */
export function qualityGateJson(sha: string, data: SonarCommitData | null): string {
  const latest = latestAnalyses(data?.analyses ?? []);
  return JSON.stringify(
    {
      commit: sha,
      // Each scan Sonar has not processed yet: waiting its turn (queued), or being analysed since `startedAt`
      // (running).
      queued: (data?.queued ?? []).map(scan => ({
        project: scan.project,
        projectName: scan.projectName,
        branch: scan.branch,
        state: scan.startedAt === null ? "queued" : "running",
        submittedAt: scan.submittedAt,
        startedAt: scan.startedAt,
      })),
      analyses: latest.map(analysisJson),
      earlierAnalyses: (data?.analyses ?? []).filter(analysis => !latest.includes(analysis)).map(analysisJson),
    },
    null,
    2,
  );
}
