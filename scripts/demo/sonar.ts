/**
 * The demo's SonarQube Server: shop's project with its branches' analyses (main's gate failed, dev's passed, the
 * feature branch's passed), a dev scan still waiting in Sonar's queue, and the open issues of each branch's newest
 * analysis. The fake fetch answers its Web API from here, shaped as SonarQube Server 24.12 answers.
 */
import type { DemoState, Phase } from "./scenario";

export const SONAR_SERVER = "https://sonar.demo.invalid";
export const SONAR_PROJECT = { key: "7_shop:shop-multi-branch-pipeline", name: "shop" } as const;
/** Another project on the server, never analysed: a key a user can add. */
export const SONAR_OTHER_PROJECT = { key: "7_shop:shop-web-multi-branch-pipeline", name: "shop-web" } as const;

const MIN = 60_000;
/** Sonar's dates: `2026-03-02T09:28:00+0000`. */
const sonarDate = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "+0000");

interface DemoAnalysis {
  key: string;
  revision: string;
  /** What the pipeline named its build (`sonar.buildString`); none on a branch whose pipeline sends none. */
  buildString?: string;
  agoMin: number;
  gate: "OK" | "ERROR";
  conditions: { metricKey: string; comparator: string; errorThreshold: string; actualValue: string; status: string }[];
  /** Rating numbers (1 = A … 5 = E), percents and counts, as Sonar's measures hold them. */
  measures: Record<string, string>;
}

interface DemoIssue {
  severity: string;
  quality: string;
  message: string;
  file: string;
  line?: number;
  rule: string;
}

/**
 * The project's branches, as Sonar names them (a Jenkins multibranch job encodes `/`), each with its analyses newest
 * first.
 */
function branches(state: DemoState): Record<string, DemoAnalysis[]> {
  const s = state.shas;
  const measures = (security: number, reliability: number, coverage: number, issues: number) => ({
    software_quality_security_rating: String(security),
    software_quality_reliability_rating: String(reliability),
    software_quality_maintainability_rating: "1.0",
    security_review_rating: "3.0",
    // Two hotspots to review on every branch: what keeps the hotspots' rating at C.
    security_hotspots: "2",
    coverage: String(coverage),
    duplicated_lines_density: "2.4",
    software_quality_security_issues: "0",
    software_quality_reliability_issues: String(Math.round(issues / 4)),
    software_quality_maintainability_issues: String(issues - Math.round(issues / 4)),
  });
  const passed = (coverage: string) => [
    { metricKey: "new_coverage", comparator: "LT", errorThreshold: "80", actualValue: coverage, status: "OK" },
    { metricKey: "new_violations", comparator: "GT", errorThreshold: "0", actualValue: "0", status: "OK" },
  ];
  return {
    main: [
      {
        key: "AZ-main-41",
        buildString: "jenkins-shop-multi-branch-pipeline-main-41",
        revision: s.payments,
        agoMin: 95,
        gate: "ERROR",
        conditions: [
          { metricKey: "new_coverage", comparator: "LT", errorThreshold: "80", actualValue: "72.5", status: "ERROR" },
          {
            metricKey: "new_duplicated_lines_density",
            comparator: "GT",
            errorThreshold: "3",
            actualValue: "1.2",
            status: "OK",
          },
          { metricKey: "new_violations", comparator: "GT", errorThreshold: "0", actualValue: "3", status: "ERROR" },
        ],
        measures: measures(1, 3, 76.4, 42),
      },
      {
        key: "AZ-main-40",
        buildString: "jenkins-shop-multi-branch-pipeline-main-40",
        revision: s.readme,
        agoMin: 60 * 26,
        gate: "OK",
        conditions: passed("84.0"),
        measures: measures(1, 1, 78.9, 39),
      },
    ],
    dev: [
      {
        key: "AZ-dev-6",
        buildString: "jenkins-shop-multi-branch-pipeline-dev-6",
        revision: s.health,
        agoMin: 40,
        gate: "OK",
        conditions: passed("88.1"),
        measures: measures(1, 1, 81.2, 37),
      },
    ],
    "feature%2Fpayments-retry-with-a-really-long-branch-name": [
      {
        key: "AZ-retry-3",
        revision: s.retry,
        agoMin: 330,
        gate: "OK",
        conditions: passed("91.0"),
        measures: measures(1, 1, 80.6, 38),
      },
    ],
  };
}

const ISSUES: Record<string, DemoIssue[]> = {
  main: [
    {
      severity: "HIGH",
      quality: "SECURITY",
      message: "Make sure this weak hash algorithm is not used in a sensitive context here.",
      file: "src/main/java/com/demo/shop/payments/Signature.java",
      line: 27,
      rule: "java:S4790",
    },
    {
      severity: "HIGH",
      quality: "RELIABILITY",
      message: 'Use try-with-resources or close this "HttpClient" in a "finally" clause.',
      file: "src/main/java/com/demo/shop/payments/PaymentService.java",
      line: 88,
      rule: "java:S2095",
    },
    {
      severity: "MEDIUM",
      quality: "MAINTAINABILITY",
      message: "Refactor this method to reduce its Cognitive Complexity from 21 to the 15 allowed.",
      file: "src/main/java/com/demo/shop/payments/RetryPolicy.java",
      line: 41,
      rule: "java:S3776",
    },
    {
      severity: "LOW",
      quality: "MAINTAINABILITY",
      message: "Remove this unused import 'java.util.List'.",
      file: "src/main/java/com/demo/shop/api/Metrics.java",
      line: 5,
      rule: "java:S1128",
    },
  ],
  dev: [
    {
      severity: "LOW",
      quality: "MAINTAINABILITY",
      message: "Rename this local variable to match the regular expression '^[a-z][a-zA-Z0-9]*$'.",
      file: "src/main/java/com/demo/shop/api/Health.java",
      line: 14,
      rule: "java:S117",
    },
  ],
};

/** An analysis's measure as Sonar's history has it: its gate's outcome and its issues once each too. */
function measureOf(analysis: DemoAnalysis, metric: string): string | undefined {
  if (metric === "alert_status") return analysis.gate;
  if (metric === "violations")
    return String(
      ["security", "reliability", "maintainability"].reduce(
        (sum, quality) => sum + Number(analysis.measures[`software_quality_${quality}_issues`] ?? 0),
        0,
      ),
    );
  return analysis.measures[metric];
}

/** The answer to a request to the demo's Sonar; null for a path it doesn't have. */
export function sonarAnswer(url: URL, state: DemoState, phase: Phase, empty: boolean): unknown | null {
  const started = phase.at[0] ?? Date.now();
  const path = url.pathname.replace(/^\/api\//, "");
  const param = (name: string) => url.searchParams.get(name) ?? "";
  const project = param("project") || param("component") || param("components");
  const known = [SONAR_PROJECT, SONAR_OTHER_PROJECT].find(candidate => candidate.key === project);
  // An unknown key is Sonar's 404; the other project has nothing analysed.
  if (!known && path !== "qualitygates/project_status") return null;
  // A quality gate is asked for by its analysis alone: shop's are the only ones.
  const all = empty || (known !== SONAR_PROJECT && path !== "qualitygates/project_status") ? {} : branches(state);
  const dateOf = (analysis: DemoAnalysis) => sonarDate(started - analysis.agoMin * MIN);
  switch (path) {
    case "project_branches/list":
      return {
        branches: Object.entries(all).map(([name, analyses]) => ({
          name,
          isMain: name === "main",
          type: "BRANCH",
          status: { qualityGateStatus: analyses[0]?.gate ?? "NONE" },
          ...(analyses[0] ? { analysisDate: dateOf(analyses[0]) } : {}),
        })),
      };
    case "project_analyses/search": {
      const analyses = (all[param("branch")] ?? []).slice(0, Number(param("ps")) || 100);
      return {
        paging: { pageIndex: 1, pageSize: analyses.length, total: analyses.length },
        analyses: analyses.map(analysis => ({
          key: analysis.key,
          date: dateOf(analysis),
          events: [],
          revision: analysis.revision,
          ...(analysis.buildString ? { buildString: analysis.buildString } : {}),
          detectedCI: "Jenkins",
        })),
      };
    }
    case "qualitygates/project_status": {
      const analysis = Object.values(all)
        .flat()
        .find(candidate => candidate.key === param("analysisId"));
      return analysis ? { projectStatus: { status: analysis.gate, conditions: analysis.conditions } } : null;
    }
    case "measures/search_history": {
      const analyses = all[param("branch")] ?? [];
      const metrics = param("metrics").split(",");
      return {
        paging: { pageIndex: 1, pageSize: 1000, total: analyses.length },
        measures: metrics.map(metric => ({
          metric,
          history: analyses
            .map(analysis => ({ date: dateOf(analysis), value: measureOf(analysis, metric) }))
            .filter(point => point.date >= param("from"))
            .reverse(),
        })),
      };
    }
    case "ce/component":
      // dev's newest commit went to Sonar a few minutes ago: it waits its turn. main's (no branch named) is being
      // analysed.
      return {
        queue:
          empty || known !== SONAR_PROJECT
            ? []
            : [
                {
                  id: "AZ-task-dev-7",
                  type: "REPORT",
                  status: "PENDING",
                  branch: "dev",
                  submittedAt: sonarDate(started - MIN),
                },
                // main's scan of perf(cart) (committed 20 hours ago) came an hour later and waited its turn; Sonar took
                // it up a minute ago, a couple of minutes' work. Main's newest commit from before it came is
                // perf(cart).
                {
                  id: "AZ-task-main-perf",
                  type: "REPORT",
                  status: "IN_PROGRESS",
                  submittedAt: sonarDate(started - 19 * 60 * MIN),
                  startedAt: sonarDate(started - MIN),
                },
              ],
      };
    case "issues/search": {
      const issues = empty || known !== SONAR_PROJECT ? [] : (ISSUES[param("branch")] ?? []);
      return {
        total: issues.length,
        issues: issues.map((issue, index) => ({
          key: `AZ-issue-${param("branch")}-${index + 1}`,
          rule: issue.rule,
          component: `${SONAR_PROJECT.key}:${issue.file}`,
          ...(issue.line ? { line: issue.line } : {}),
          message: issue.message,
          impacts: [{ softwareQuality: issue.quality, severity: issue.severity }],
          issueStatus: "OPEN",
          creationDate: sonarDate(started - 3 * 60 * MIN),
        })),
      };
    }
    case "components/show":
      return known ? { component: { ...known, qualifier: "TRK" } } : null;
    default:
      return null;
  }
}
