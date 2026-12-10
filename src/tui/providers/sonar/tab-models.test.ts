import { expect, test } from "bun:test";
import type { SonarAnalysis, SonarCommitData, SonarIssue } from "../../../core/sonar/types";
import { sonarIssuePage } from "../../../core/sonar/values";
import { filterIssues, type IssuesState, issuesJson, issuesTree } from "./issues-model";
import { qualityGateJson, qualityGateTree } from "./quality-gate-model";
import { treeMarker, treeRows } from "./tree";

const analysis = (key: string, date: string, gate: SonarAnalysis["gate"]): SonarAnalysis => ({
  key,
  project: "42_shop:web",
  projectName: "shop",
  branch: "main",
  sonarBranch: "main",
  sha: "a".repeat(40),
  date,
  gate,
  conditions: [
    { metric: "new_coverage", passed: false, comparator: "LT", threshold: "80", actual: "72.5" },
    { metric: "new_violations", passed: true, comparator: "GT", threshold: "0", actual: "0" },
  ],
  measures: {
    ratings: { security: "A", reliability: "C" },
    coverage: 76.4,
    duplication: 2.4,
    issues: { security: 0, reliability: 11 },
  },
  previous: {
    ratings: { security: "A", reliability: "A" },
    coverage: 80,
    duplication: 2.4,
    issues: { reliability: 10 },
  },
  url: "https://sonar.example.com/dashboard?id=42_shop%3Aweb&branch=main",
});

const issue = (
  key: string,
  severity: SonarIssue["severity"],
  quality: SonarIssue["quality"],
  file: string,
): SonarIssue => ({
  key,
  rule: "java:S1",
  message: `${key} message`,
  file,
  line: 7,
  severity,
  quality,
  createdAt: "2026-12-01T10:00:00+0000",
  url: `https://sonar.example.com/project/issues?open=${key}`,
});

const drawn = (rows: ReturnType<typeof treeRows<{ kind: string }>>, text: (value: never) => string) =>
  rows.map(row => `${row.prefix}${treeMarker(row)}${text(row.value as never)}`);

test("the Quality tree: each project's newest analysis, its build, its conditions, its measures, earlier ones folded", () => {
  const newest = { ...analysis("an-2", "2026-12-02T10:00:00+0000", "failed"), build: "jenkins-shop-main-46" };
  const earlier = { ...analysis("an-1", "2026-12-01T10:00:00+0000", "passed") };
  const data: SonarCommitData = { sha: newest.sha, analyses: [earlier, newest], queued: [] };
  const rows = treeRows(qualityGateTree(data), new Set());
  const text = (line: { kind: string; [key: string]: unknown }) =>
    line.kind === "analysis"
      ? `${(line.analysis as SonarAnalysis).key} ${(line.analysis as SonarAnalysis).gate}`
      : line.kind === "conditions"
        ? "Conditions"
        : line.kind === "condition"
          ? `${(line.condition as { metric: string }).metric} ${line.value} / ${line.threshold} ${(line.condition as { passed: boolean }).passed ? "✓" : "✗"}`
          : line.kind === "measure"
            ? [
                line.label,
                line.count ?? "",

                line.value,
              ]
                .filter(part => part !== "")
                .join(" ")
            : line.kind === "earlier"
              ? `Earlier ${line.count}`
              : line.kind === "build"
                ? `Build ${line.build}`
                : line.kind;
  expect(drawn(rows, text)).toEqual([
    "▾ an-2 failed",
    // What its pipeline named its build, as it sent it.
    "├─ Build jenkins-shop-main-46",
    "├─ ▾ Conditions",
    // Each condition with what was measured, the gate's threshold and its mark.
    "│  ├─ new_coverage 72.5% / 80% ✗",
    "│  └─ new_violations 0 / 0 ✓",
    "├─ ▾ measures",
    // The count, then the rating or the percent.
    "│  ├─ Security 0 A",
    "│  ├─ Reliability 11 C",
    "│  ├─ Coverage 76.4%",
    "│  └─ Duplication 2.4%",
    "└─ ▸ Earlier 1",
  ]);
  const json = JSON.parse(qualityGateJson(newest.sha, data));
  expect(json.earlierAnalyses[0].build).toBeNull();
  expect(json.analyses[0]).toMatchObject({
    build: "jenkins-shop-main-46",
    qualityGate: "failed",
    conditions: [{ measure: "Coverage on new code", value: "72.5%", asks: "at least 80%", passed: false }, {}],
  });
  expect(json.earlierAnalyses.map((older: { analysedAt: string }) => older.analysedAt)).toEqual([earlier.date]);
});

test("Copy analysis as JSON says of each scan still to come whether it waits its turn or Sonar runs it, and since when", () => {
  const scan = (id: string, startedAt: string | null) => ({
    id,
    project: "42_shop:web",
    projectName: "shop",
    branch: "main",
    submittedAt: "2026-12-01T10:00:00+0000",
    startedAt,
    sha: "a".repeat(40),
  });
  const data: SonarCommitData = {
    sha: "a".repeat(40),
    analyses: [],
    queued: [scan("t1", null), scan("t2", "2026-12-02T09:00:00+0000")],
  };
  expect(JSON.parse(qualityGateJson(data.sha, data)).queued).toEqual([
    {
      project: "42_shop:web",
      projectName: "shop",
      branch: "main",
      state: "queued",
      submittedAt: "2026-12-01T10:00:00+0000",
      startedAt: null,
    },
    {
      project: "42_shop:web",
      projectName: "shop",
      branch: "main",
      state: "running",
      submittedAt: "2026-12-01T10:00:00+0000",
      startedAt: "2026-12-02T09:00:00+0000",
    },
  ]);
});

test("the Issues tree: by severity (an empty one a leaf), by quality, by file; an issue opens to one fact a leaf, none its group or row says", () => {
  const one = analysis("an-2", "2026-12-02T10:00:00+0000", "failed");
  const data: SonarCommitData = { sha: one.sha, analyses: [one], queued: [] };
  const issues = [
    issue("i1", "high", "security", "src/a/Signature.java"),
    issue("i2", "low", "maintainability", "src/a/Signature.java"),
    issue("i3", "low", "reliability", "src/Metrics.java"),
    // Another file of the same name: its group says its folder.
    issue("i4", "medium", "reliability", "src/b/Signature.java"),
  ];
  const states = new Map<string, IssuesState>([["an-2", { kind: "issues", issues: { issues, total: 4 } }]]);
  const text = (line: { kind: string; [key: string]: unknown }) =>
    line.kind === "group"
      ? `${line.label}${line.tail ?? ""} ${line.count}`
      : line.kind === "issue"
        ? `${(line.issue as SonarIssue).key}${line.mark ? " ▲" : ""}`
        : `${line.text}`;
  const tree = (groupBy: "severity" | "quality" | "file", toggled = new Set<string>()) =>
    drawn(
      treeRows(
        issuesTree(data, states, groupBy, "", () => "1d ago", { busy: "fetching…", unknown: "not read" }),
        toggled,
      ),
      text,
    );
  // The group says the severity: no triangle, the quality a leaf.
  expect(tree("severity", new Set(["an-2:severity:high:i1"]))).toEqual([
    "· BLOCKER 0",
    "▾ HIGH 1",
    "└─ ▾ i1",
    "   ├─ i1 message",
    "   ├─ Signature.java:7",
    "   ├─ src/a",
    "   ├─ java:S1",
    "   ├─ Security",
    "   └─ Created 1d ago",
    "▾ MEDIUM 1",
    "└─ ▸ i4",
    "▾ LOW 2",
    "├─ ▸ i2",
    "└─ ▸ i3",
    "· INFO 0",
  ]);
  // The group says the quality, the triangle the severity: neither a leaf.
  expect(tree("quality", new Set(["an-2:quality:security:i1"]))).toEqual([
    "▾ SECURITY 1",
    "└─ ▾ i1 ▲",
    "   ├─ i1 message",
    "   ├─ Signature.java:7",
    "   ├─ src/a",
    "   ├─ java:S1",
    "   └─ Created 1d ago",
    "▾ RELIABILITY 2",
    "├─ ▸ i3 ▲",
    "└─ ▸ i4 ▲",
    "▾ MAINTAINABILITY 1",
    "└─ ▸ i2 ▲",
  ]);
  // The files with the most issues first, each closed, by name; the folder only where two share one. Inside, the line.
  expect(tree("file", new Set(["an-2:file:src/Metrics.java", "an-2:file:src/Metrics.java:i3"]))).toEqual([
    "▸ Signature.java  src/a 2",
    "▾ Metrics.java 1",
    "└─ ▾ i3 ▲",
    "   ├─ i3 message",
    "   ├─ Line 7",
    "   ├─ src",
    "   ├─ java:S1",
    "   ├─ Reliability",
    "   └─ Created 1d ago",
    "▸ Signature.java  src/b 1",
  ]);
  expect(filterIssues(issues, "SECURITY").map(found => found.key)).toEqual(["i1"]);
  expect(filterIssues(issues, "metrics.java:7").map(found => found.key)).toEqual(["i3"]);
  const json = JSON.parse(issuesJson(one.sha, data, states, "low"));
  expect(json.filter).toBe("low");
  expect(json.analyses[0].issues.map((kept: { message: string }) => kept.message)).toEqual([
    "i2 message",
    "i3 message",
  ]);
});

test("an analysis without its issues says why: still reading, older (Sonar keeps none), or the failure", () => {
  const one = analysis("an-2", "2026-12-02T10:00:00+0000", "failed");
  const data: SonarCommitData = { sha: one.sha, analyses: [one], queued: [] };
  const say = (state: IssuesState) =>
    issuesTree(data, new Map([["an-2", state]]), "severity", "", () => "", {
      busy: "fetching issues…",
      unknown: "not read",
    }).map(node => (node.value as { text?: string }).text);
  expect(say({ kind: "loading" })).toEqual(["fetching issues…"]);
  // Not known, and nothing reading them: not the busy text.
  expect(say({ kind: "unknown" })).toEqual(["not read"]);
  expect(say({ kind: "older" })).toEqual([
    "Not read while it was its branch's newest analysis. Sonar keeps open issues only for the newest.",
  ]);
  expect(say({ kind: "error", message: "Sonar issues failed." })).toEqual(["Sonar issues failed."]);
});

test("a severity cut short at the limit says how many Sonar has, not muted; each group opens its own issues on the server", () => {
  const one = analysis("an-2", "2026-12-02T10:00:00+0000", "failed");
  const data: SonarCommitData = { sha: one.sha, analyses: [one], queued: [] };
  const read = [issue("i1", "high", "security", "src/a/Signature.java")];
  const states = new Map<string, IssuesState>([
    ["an-2", { kind: "issues", issues: { issues: read, total: 900, counts: { high: 300, medium: 600 } } }],
  ]);
  const groups = (query: string) =>
    issuesTree(data, states, "severity", query, () => "", { busy: "", unknown: "" }).map(
      node => node.value as unknown as { label: string; count: number; of?: number; filter: Record<string, string> },
    );
  expect(groups("").map(group => [group.label, group.count, group.of])).toEqual([
    ["BLOCKER", 0, undefined],
    ["HIGH", 1, 300],
    ["MEDIUM", 0, 600],
    ["LOW", 0, undefined],
    ["INFO", 0, undefined],
  ]);
  // A filter's groups count what it keeps, nothing beyond.
  expect(groups("Signature").map(group => group.of)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  expect(groups("")[1]?.filter).toEqual({ impactSeverities: "HIGH" });
  expect(sonarIssuePage("https://sonar.example.com", "42_shop:web", null, "main", { impactSeverities: "HIGH" })).toBe(
    "https://sonar.example.com/project/issues?id=42_shop%3Aweb&issueStatuses=OPEN%2CCONFIRMED&impactSeverities=HIGH&branch=main",
  );
});
