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
  | { kind: "build"; build: string }
  | { kind: "conditions" }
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
      count: number | null;
      value: string;
      rating?: SonarRating;
      widths: { number: number };
    }
  | { kind: "earlier"; count: number };

const NAMES: Record<SonarRatingKind, string> = {
  security: "Security",
  reliability: "Reliability",
  maintainability: "Maintainability",
  hotspots: "Security hotspots",
};

export const measureNumber = (line: { count: number | null; rating?: SonarRating; value: string }) =>
  line.count !== null ? String(line.count) : line.rating ? "" : line.value;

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
