/**
 * The Issues tab's tree, its filter and its JSON: the open issues of each of the commit's analyses, grouped by severity
 * (worst first), by software quality, or by file, each issue opening to where it is and what it is. Sonar keeps
 * issues only for a branch's newest analysis: an older one says so.
 */
import { latestAnalyses } from "../../../core/sonar/commit-data";
import {
  SONAR_SEVERITIES,
  type SonarAnalysis,
  type SonarCommitData,
  type SonarIssue,
  type SonarIssues,
  type SonarSeverity,
} from "../../../core/sonar/types";
import type { TreeNode } from "./tree";

export type IssuesGroupBy = "severity" | "quality" | "file";
export const ISSUES_GROUP_BY: readonly IssuesGroupBy[] = ["severity", "quality", "file"];

/** What the tab knows of an analysis's issues. */
export type IssuesState =
  | { kind: "loading" }
  | { kind: "issues"; issues: SonarIssues }
  | { kind: "older" }
  | { kind: "unknown" }
  | { kind: "error"; message: string };

export type IssueLine =
  | { kind: "project"; analysis: SonarAnalysis; shown: number; total: number | null }
  | { kind: "group"; label: string; tail?: string; severity?: SonarSeverity; count: number }
  | { kind: "issue"; issue: SonarIssue }
  /** `copy`: what Enter copies (a place's whole path and line). */
  | { kind: "field"; text: string; tail?: string; copy?: string }
  | { kind: "note"; text: string; tone: "muted" | "error" };

const QUALITIES = ["security", "reliability", "maintainability"] as const;
const QUALITY_NAMES: Record<SonarIssue["quality"], string> = {
  security: "Security",
  reliability: "Reliability",
  maintainability: "Maintainability",
};

/** Where an issue is: `src/app.ts:12`. */
export const issuePlace = (issue: SonarIssue) => (issue.line === null ? issue.file : `${issue.file}:${issue.line}`);

/** A path as a row shows it: its file first (what a cut must keep), its folder after it. */
export function splitPath(path: string): { name: string; folder: string } {
  const at = path.lastIndexOf("/");
  return at < 0 ? { name: path, folder: "" } : { name: path.slice(at + 1), folder: path.slice(0, at) };
}

/** The issues whose message, file, rule, severity or quality holds the query (any case). */
export function filterIssues(issues: readonly SonarIssue[], query: string): SonarIssue[] {
  const term = query.trim().toLowerCase();
  if (!term) return [...issues];
  return issues.filter(issue =>
    [issue.message, issuePlace(issue), issue.rule, issue.severity, issue.quality].some(value =>
      value.toLowerCase().includes(term),
    ),
  );
}

/** An issue and what it opens to: where it is, then its rule, quality and age. */
function issueNode(prefix: string, issue: SonarIssue, age: (date: string) => string): TreeNode<IssueLine> {
  const key = `${prefix}:${issue.key}`;
  return {
    key,
    value: { kind: "issue", issue },
    children: [
      {
        key: `${key}:place`,
        value: (() => {
          const { name, folder } = splitPath(issue.file);
          return {
            kind: "field" as const,
            text: issue.line === null ? name : `${name}:${issue.line}`,
            ...(folder ? { tail: `  ${folder}` } : {}),
            copy: issuePlace(issue),
          };
        })(),
      },
      {
        key: `${key}:about`,
        value: { kind: "field", text: `${issue.rule} · ${QUALITY_NAMES[issue.quality]} · ${age(issue.createdAt)}` },
      },
    ],
  };
}

/** An analysis's issues in groups: each severity (an empty one too, as a leaf), each quality, or each file. */
function groups(
  prefix: string,
  issues: readonly SonarIssue[],
  groupBy: IssuesGroupBy,
  age: (date: string) => string,
): TreeNode<IssueLine>[] {
  const group = (key: string, label: string, list: readonly SonarIssue[], severity?: SonarSeverity, tail?: string) => ({
    key: `${prefix}:${key}`,
    value: {
      kind: "group" as const,
      label,
      count: list.length,
      ...(severity ? { severity } : {}),
      ...(tail ? { tail } : {}),
    },
    open: true,
    children: list.map(issue => issueNode(`${prefix}:${key}`, issue, age)),
  });
  if (groupBy === "severity")
    return SONAR_SEVERITIES.map(severity =>
      group(
        `severity:${severity}`,
        severity.toUpperCase(),
        issues.filter(issue => issue.severity === severity),
        severity,
      ),
    );
  if (groupBy === "quality")
    return QUALITIES.map(quality =>
      group(
        `quality:${quality}`,
        QUALITY_NAMES[quality].toUpperCase(),
        issues.filter(issue => issue.quality === quality),
      ),
    );
  // By file: the files with the most issues first, then by name; each closed until opened.
  const byFile = new Map<string, SonarIssue[]>();
  for (const issue of issues) byFile.set(issue.file, [...(byFile.get(issue.file) ?? []), issue]);
  return [...byFile]
    .sort(([fileA, a], [fileB, b]) => b.length - a.length || fileA.localeCompare(fileB))
    .map(([file, list]) => {
      const { name, folder } = splitPath(file);
      return { ...group(`file:${file}`, name, list, undefined, folder ? `  ${folder}` : undefined), open: false };
    });
}

/**
 * The tab's tree: one analysis's groups at the top; with several (projects, branches), each analysis's node holds its
 * own. An analysis without its issues says why.
 */
export function issuesTree(
  data: SonarCommitData | null,
  states: ReadonlyMap<string, IssuesState>,
  groupBy: IssuesGroupBy,
  query: string,
  age: (date: string) => string,
  busy: string,
): TreeNode<IssueLine>[] {
  const latest = latestAnalyses(data?.analyses ?? []);
  const nodesOf = (analysis: SonarAnalysis): TreeNode<IssueLine>[] => {
    const state = states.get(analysis.key);
    const note = (text: string, tone: "muted" | "error" = "muted"): TreeNode<IssueLine>[] => [
      { key: `${analysis.key}:note`, value: { kind: "note", text, tone } },
    ];
    if (!state || state.kind === "loading" || state.kind === "unknown") return note(busy);
    if (state.kind === "older") return note("Sonar keeps open issues only for a branch's newest analysis.");
    if (state.kind === "error") return note(state.message, "error");
    return groups(analysis.key, filterIssues(state.issues.issues, query), groupBy, age);
  };
  if (latest.length === 1) return nodesOf(latest[0] as SonarAnalysis);
  return latest.map(analysis => {
    const state = states.get(analysis.key);
    const shown = state?.kind === "issues" ? filterIssues(state.issues.issues, query).length : 0;
    return {
      key: analysis.key,
      value: {
        kind: "project",
        analysis,
        shown,
        total: state?.kind === "issues" ? state.issues.total : null,
      },
      open: true,
      children: nodesOf(analysis),
    };
  });
}

/** The commit's analyses and the issues the filter keeps, as JSON, for a reader or an LLM. */
export function issuesJson(
  sha: string,
  data: SonarCommitData | null,
  states: ReadonlyMap<string, IssuesState>,
  query: string,
): string {
  return JSON.stringify(
    {
      commit: sha,
      filter: query.trim() || null,
      analyses: latestAnalyses(data?.analyses ?? []).map(analysis => {
        const state = states.get(analysis.key);
        const issues = state?.kind === "issues" ? filterIssues(state.issues.issues, query) : [];
        return {
          project: analysis.project,
          projectName: analysis.projectName,
          branch: analysis.branch,
          analysedAt: analysis.date,
          qualityGate: analysis.gate,
          openIssues: state?.kind === "issues" ? state.issues.total : null,
          issuesKept:
            state?.kind === "issues"
              ? "read"
              : state?.kind === "older"
                ? "only for a branch's newest analysis"
                : "not read",
          issues: issues.map(issue => ({
            severity: issue.severity,
            quality: issue.quality,
            rule: issue.rule,
            message: issue.message,
            file: issue.file,
            line: issue.line,
            createdAt: issue.createdAt,
            url: issue.url,
          })),
        };
      }),
    },
    null,
    2,
  );
}
