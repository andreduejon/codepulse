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
import type { SonarIssueFilter } from "../../../core/sonar/values";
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
  /**
   * A group without issues (`count` 0, and none Sonar has beyond those read) is muted, and no cursor stop. `of`:
   * Sonar's count of a severity not read in full. `tail`: a file's folder, when names collide. `analysis` and `filter`:
   * whose issues it groups, and which (`o` opens them on the server).
   */
  | {
      kind: "group";
      label: string;
      tail?: string;
      severity?: SonarSeverity;
      count: number;
      of?: number;
      analysis: SonarAnalysis;
      filter: SonarIssueFilter;
    }
  /** `mark`: its severity's triangle on the right, where the group doesn't say the severity. */
  | { kind: "issue"; issue: SonarIssue; mark: boolean }
  /** One fact of an issue. `copy`: what Enter copies (a place's whole path and line). `wrap`: drawn whole, wrapped. */
  | { kind: "field"; text: string; copy: string; wrap?: boolean }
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

/**
 * An issue and what it opens to, one fact a leaf: its whole message, where it is (its line, under a file's group), its
 * folder, its rule, its quality (unless its group is one) and when it was created. What the row or its group says
 * (the severity, the file) isn't repeated.
 */
function issueNode(
  prefix: string,
  issue: SonarIssue,
  groupBy: IssuesGroupBy,
  age: (date: string) => string,
): TreeNode<IssueLine> {
  const key = `${prefix}:${issue.key}`;
  const { name, folder } = splitPath(issue.file);
  const field = (id: string, text: string, extra: { copy?: string; wrap?: boolean } = {}): TreeNode<IssueLine> => ({
    key: `${key}:${id}`,
    value: { kind: "field", text, copy: extra.copy ?? text, ...(extra.wrap ? { wrap: true } : {}) },
  });
  const place =
    groupBy === "file"
      ? issue.line === null
        ? null
        : `Line ${issue.line}`
      : issue.line === null
        ? name
        : `${name}:${issue.line}`;
  return {
    key,
    value: { kind: "issue", issue, mark: groupBy !== "severity" },
    children: [
      field("message", issue.message, { wrap: true }),
      ...(place ? [field("place", place, { copy: issuePlace(issue) })] : []),
      ...(folder ? [field("folder", folder)] : []),
      field("rule", issue.rule),
      ...(groupBy === "quality" ? [] : [field("quality", QUALITY_NAMES[issue.quality])]),
      field("created", `Created ${age(issue.createdAt)}`),
    ],
  };
}

/** An analysis's issues in groups: each severity (an empty one too, as a leaf), each quality, or each file. */
function groups(
  analysis: SonarAnalysis,
  issues: readonly SonarIssue[],
  groupBy: IssuesGroupBy,
  age: (date: string) => string,
  counts?: SonarIssues["counts"],
): TreeNode<IssueLine>[] {
  const prefix = analysis.key;
  const group = (
    key: string,
    label: string,
    list: readonly SonarIssue[],
    filter: SonarIssueFilter,
    extra: { severity?: SonarSeverity; tail?: string; of?: number } = {},
  ) => ({
    key: `${prefix}:${key}`,
    value: {
      kind: "group" as const,
      analysis,
      filter,
      label,
      count: list.length,
      ...(extra.severity ? { severity: extra.severity } : {}),
      ...(extra.tail ? { tail: extra.tail } : {}),
      ...(extra.of !== undefined && extra.of > list.length ? { of: extra.of } : {}),
    },
    open: true,
    children: list.map(issue => issueNode(`${prefix}:${key}`, issue, groupBy, age)),
  });
  if (groupBy === "severity")
    return SONAR_SEVERITIES.map(severity =>
      group(
        `severity:${severity}`,
        severity.toUpperCase(),
        issues.filter(issue => issue.severity === severity),
        { impactSeverities: severity.toUpperCase() },
        { severity, ...(counts?.[severity] !== undefined ? { of: counts[severity] } : {}) },
      ),
    );
  if (groupBy === "quality")
    return QUALITIES.map(quality =>
      group(
        `quality:${quality}`,
        QUALITY_NAMES[quality].toUpperCase(),
        issues.filter(issue => issue.quality === quality),
        { impactSoftwareQualities: quality.toUpperCase() },
      ),
    );
  // By file: the files with the most issues first, then by name (as shown), then folder; each closed until opened. A file shows its name,
  // its folder too only when another file has the same name.
  const byFile = new Map<string, SonarIssue[]>();
  for (const issue of issues) byFile.set(issue.file, [...(byFile.get(issue.file) ?? []), issue]);
  const names = new Map<string, number>();
  for (const file of byFile.keys()) names.set(splitPath(file).name, (names.get(splitPath(file).name) ?? 0) + 1);
  return [...byFile]
    .sort(
      ([fileA, a], [fileB, b]) =>
        b.length - a.length || splitPath(fileA).name.localeCompare(splitPath(fileB).name) || fileA.localeCompare(fileB),
    )
    .map(([file, list]) => {
      const { name, folder } = splitPath(file);
      const tail = folder && (names.get(name) ?? 0) > 1 ? `  ${folder}` : undefined;
      return { ...group(`file:${file}`, name, list, { files: file }, tail ? { tail } : {}), open: false };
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
  /** What an analysis says while its issues are read, and when they aren't known yet and nothing reads them. */
  notes: { busy: string; unknown: string },
): TreeNode<IssueLine>[] {
  const latest = latestAnalyses(data?.analyses ?? []);
  const nodesOf = (analysis: SonarAnalysis): TreeNode<IssueLine>[] => {
    const state = states.get(analysis.key);
    const note = (text: string, tone: "muted" | "error" = "muted"): TreeNode<IssueLine>[] => [
      { key: `${analysis.key}:note`, value: { kind: "note", text, tone } },
    ];
    if (!state || state.kind === "loading") return note(notes.busy);
    if (state.kind === "unknown") return note(notes.unknown);
    // codepulse keeps a branch's issues as it reads them while the analysis is the newest: this one it never read then.
    if (state.kind === "older")
      return note("Not read while it was its branch's newest analysis. Sonar keeps open issues only for the newest.");
    if (state.kind === "error") return note(state.message, "error");
    // Sonar's count of a severity cut short says how many it has; a filter's groups count only what it keeps.
    const counts = query.trim() ? undefined : state.issues.counts;
    return groups(analysis, filterIssues(state.issues.issues, query), groupBy, age, counts);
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

/** The commit's analyses and the issues the filter keeps, as JSON, for a reader or an AI assistant. */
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
