/**
 * The Quality tab's tree and its JSON: each project's and branch's newest analysis of the commit, its gate's
 * conditions and what it measured (with what changed since the analysis before), and the earlier analyses of the same
 * commit folded below it. A scan still waiting in Sonar's queue comes first.
 */

import { type SonarChange, sonarChange } from "../../../core/sonar/change";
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
  | { kind: "conditions"; failed: number; total: number }
  /** `widths`: its group's value and rule columns, so they stand in columns. */
  | { kind: "condition"; condition: SonarCondition; widths: { value: number; rule: number } }
  | { kind: "measures"; compared: boolean }
  | {
      kind: "measure";
      label: string;
      /** The rating's letter, or the value (`76.4%`). */
      value: string;
      rating?: SonarRating;
      /** How the rating or the value moved. */
      change: SonarChange | null;
      /** The count and how it moved: `11 open · 1 more`. */
      detail?: string;
    }
  | { kind: "earlier"; count: number };

const NAMES: Record<SonarRatingKind, string> = {
  security: "Security",
  reliability: "Reliability",
  maintainability: "Maintainability",
  hotspots: "Security hotspots",
};

/** A count and how it moved since the analysis before: `11 open · 1 more`, `2 to review · 1 fewer`. */
function countDetail(kind: SonarRatingKind, now: number | undefined, before: number | undefined): string | undefined {
  if (now === undefined) return undefined;
  const words = kind === "hotspots" ? `${now} to review` : `${now} open`;
  if (before === undefined || before === now) return words;
  return `${words} · ${Math.abs(now - before)} ${now > before ? "more" : "fewer"}`;
}

/** What an analysis measured over the whole code, each with what changed since the branch's analysis before. */
export function measureLines(analysis: SonarAnalysis): Extract<GateLine, { kind: "measure" }>[] {
  const { measures, previous } = analysis;
  const lines: Extract<GateLine, { kind: "measure" }>[] = [];
  for (const kind of SONAR_RATING_KINDS) {
    const rating = measures.ratings[kind];
    const count = measures.issues[kind];
    if (!rating && count === undefined) continue;
    lines.push({
      kind: "measure",
      label: NAMES[kind],
      value: rating ?? "-",
      ...(rating ? { rating } : {}),
      change: sonarChange("rating", rating, previous?.ratings[kind]),
      detail: countDetail(kind, count, previous?.issues[kind]),
    });
  }
  if (measures.coverage !== null)
    lines.push({
      kind: "measure",
      label: "Coverage",
      value: sonarPercentText(measures.coverage) ?? "",
      change: sonarChange("coverage", measures.coverage, previous?.coverage),
    });
  if (measures.duplication !== null)
    lines.push({
      kind: "measure",
      label: "Duplication",
      value: sonarPercentText(measures.duplication) ?? "",
      change: sonarChange("duplication", measures.duplication, previous?.duplication),
    });
  return lines;
}

/** An analysis's node: its conditions (failed ones open) and its measures, and the earlier ones of its branch. */
function analysisNode(analysis: SonarAnalysis, earlier: readonly SonarAnalysis[]): TreeNode<GateLine> {
  const failed = analysis.conditions.filter(condition => !condition.passed).length;
  const widths = {
    value: Math.max(0, ...analysis.conditions.map(c => sonarConditionValue(c.metric, c.actual).length)),
    rule: Math.max(0, ...analysis.conditions.map(c => sonarConditionRule(c).length)),
  };
  const measures = measureLines(analysis);
  const children: TreeNode<GateLine>[] = [];
  if (analysis.conditions.length > 0)
    children.push({
      key: `${analysis.key}:conditions`,
      value: { kind: "conditions", failed, total: analysis.conditions.length },
      open: true,
      children: analysis.conditions.map(condition => ({
        key: `${analysis.key}:condition:${condition.metric}`,
        value: { kind: "condition", condition, widths },
      })),
    });
  if (measures.length > 0)
    children.push({
      key: `${analysis.key}:measures`,
      value: { kind: "measures", compared: !!analysis.previous },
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

/** An analysis as the copy gives it: what the tab shows, in words a reader (or an LLM) needs no legend for. */
function analysisJson(analysis: SonarAnalysis) {
  return {
    project: analysis.project,
    projectName: analysis.projectName,
    branch: analysis.branch,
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

/** The commit's analyses and queued scans as JSON, for a reader or an LLM. */
export function qualityGateJson(sha: string, data: SonarCommitData | null): string {
  const latest = latestAnalyses(data?.analyses ?? []);
  return JSON.stringify(
    {
      commit: sha,
      queued: (data?.queued ?? []).map(scan => ({
        project: scan.project,
        branch: scan.branch,
        submittedAt: scan.submittedAt,
      })),
      analyses: latest.map(analysisJson),
      earlierAnalyses: (data?.analyses ?? []).filter(analysis => !latest.includes(analysis)).map(analysisJson),
    },
    null,
    2,
  );
}
