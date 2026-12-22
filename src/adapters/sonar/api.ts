/**
 * SonarQube Server's Web API, as the Sonar service asks it: a project's branches and their analyses, an analysis's
 * quality gate, the measures over time, the background queue, a branch's open issues and a project's name. A token
 * goes as a Bearer header. Refused credentials, and a login page in front of Sonar, throw a `ProviderAuthError`; any
 * other
 * failure throws its banner (`forbidden`, `notFound`, `fetchFailed`), what Sonar said going to the debug log.
 */
import { addDebugEvent, redactDebugValue } from "../../core/debug-events";
import { ProviderAuthError } from "../../core/provider-failure";
import { SONAR_BANNER } from "../../core/sonar/banner";
import type { SonarAnalysisRef, SonarBranchInfo, SonarHistoryPoint, SonarQueueTask } from "../../core/sonar/service";
import {
  SONAR_RATING_KINDS,
  type SonarCondition,
  type SonarGate,
  type SonarIssue,
  type SonarIssues,
  type SonarMeasures,
  type SonarRatingKind,
  type SonarSeverity,
} from "../../core/sonar/types";
import {
  isValidSonarUrl,
  sonarBase,
  sonarGate,
  sonarIssuePage,
  sonarPercent,
  sonarRating,
  sonarSeverity,
} from "../../core/sonar/values";
import { fetchWithRetry as fetchWithRetryPolicy } from "../http";

const SONAR_HTTP_POLICY = {
  timeoutMs: 20_000,
  attempts: 2,
  retryDelayMs: 500,
  timeoutMessage: SONAR_BANNER.timeout,
};

/** How many open issues a branch's tab reads: Sonar's largest page. */
export const SONAR_ISSUE_LIMIT = 500;

/** How many redirects on the server itself are followed (a moved context path, a trailing slash). */
const MAX_REDIRECTS = 3;

/**
 * A GET of `path` (with its query) on the server, as JSON. A redirect on the server itself is followed, the token kept.
 * Sonar's API never sends one elsewhere nor answers with a page: a redirect to another host, or an HTML answer
 * whatever its status, is a login page in front of Sonar (single sign-on), so refused credentials.
 */
async function get<T>(server: string, token: string, path: string, signal?: AbortSignal): Promise<T> {
  if (!isValidSonarUrl(server)) throw new Error(SONAR_BANNER.invalidUrl);
  const url = `${sonarBase(server)}/api/${path}`;
  const origin = new URL(url).origin;
  let target = url;
  let res: Response;
  for (let hop = 0; ; hop++) {
    res = await fetchWithRetryPolicy(
      target,
      { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal, redirect: "manual" },
      SONAR_HTTP_POLICY,
      "Sonar",
    );
    if (res.status < 300 || res.status >= 400) break;
    const location = res.headers.get("location");
    const next = location ? new URL(location, target) : null;
    if (!next || next.origin !== origin || hop >= MAX_REDIRECTS) {
      addDebugEvent({
        source: "Sonar",
        message: redactDebugValue(`redirect ${url} to ${location ?? "nowhere"}`),
        status: "error",
      });
      throw new ProviderAuthError(SONAR_BANNER.authFailed);
    }
    target = next.href;
  }
  if (/text\/html/i.test(res.headers.get("content-type") ?? "")) {
    addDebugEvent({ source: "Sonar", message: redactDebugValue(`${res.status} html ${url}`), status: "error" });
    throw new ProviderAuthError(SONAR_BANNER.authFailed);
  }
  // A token Sonar doesn't take is 401. 403 is a project (or its queue) this token may not see, and 404 something Sonar
  // doesn't have (a project key, a branch deleted meanwhile): that request's own failure, never a reason to stop
  // asking about the others.
  if (res.status === 401) throw new ProviderAuthError(SONAR_BANNER.authFailed);
  if (res.status === 403) throw new Error(SONAR_BANNER.forbidden);
  if (!res.ok) {
    // Sonar says why in `errors[].msg` (a project or branch that doesn't exist).
    const body = (await res.json().catch(() => null)) as { errors?: { msg?: string }[] } | null;
    const reason = body?.errors?.[0]?.msg;
    addDebugEvent({
      source: "Sonar",
      message: redactDebugValue(`${res.status} ${url}${reason ? ` ${reason}` : ""}`),
      status: "error",
    });
    throw new Error(res.status === 404 ? SONAR_BANNER.notFound : SONAR_BANNER.fetchFailed);
  }
  return (await res.json()) as T;
}

const query = (values: Record<string, string | number>) =>
  new URLSearchParams(Object.entries(values).map(([key, value]) => [key, String(value)])).toString();

export async function fetchSonarBranches(
  server: string,
  token: string,
  project: string,
  signal?: AbortSignal,
): Promise<SonarBranchInfo[]> {
  const body = await get<{ branches?: { name?: string; isMain?: boolean; analysisDate?: string }[] }>(
    server,
    token,
    `project_branches/list?${query({ project })}`,
    signal,
  );
  return (body.branches ?? []).flatMap(branch =>
    branch.name
      ? [{ name: branch.name, isMain: branch.isMain === true, analysisDate: branch.analysisDate ?? null }]
      : [],
  );
}

export async function fetchSonarAnalyses(
  server: string,
  token: string,
  project: string,
  branch: string,
  count: number,
  signal?: AbortSignal,
): Promise<SonarAnalysisRef[]> {
  const body = await get<{
    analyses?: { key?: string; date?: string; revision?: string; buildString?: string }[];
  }>(server, token, `project_analyses/search?${query({ project, branch, ps: count })}`, signal);
  return (body.analyses ?? []).flatMap(analysis =>
    analysis.key && analysis.date
      ? [
          {
            key: analysis.key,
            date: analysis.date,
            revision: analysis.revision ?? null,
            build: analysis.buildString?.trim() || null,
          },
        ]
      : [],
  );
}

export async function fetchSonarGate(
  server: string,
  token: string,
  analysis: string,
  signal?: AbortSignal,
): Promise<{ gate: SonarGate; conditions: SonarCondition[] }> {
  const body = await get<{
    projectStatus?: {
      status?: string;
      conditions?: {
        status?: string;
        metricKey?: string;
        comparator?: string;
        errorThreshold?: string;
        actualValue?: string;
      }[];
    };
  }>(server, token, `qualitygates/project_status?${query({ analysisId: analysis })}`, signal);
  const status = body.projectStatus;
  return {
    gate: sonarGate(status?.status),
    conditions: (status?.conditions ?? []).flatMap(condition =>
      condition.metricKey
        ? [
            {
              metric: condition.metricKey,
              passed: condition.status !== "ERROR",
              comparator: condition.comparator ?? "",
              threshold: condition.errorThreshold ?? "",
              actual: condition.actualValue ?? null,
            },
          ]
        : [],
    ),
  };
}

/** The measures a row shows, by the metric Sonar names them with. */
const RATING_METRICS: Record<SonarRatingKind, string> = {
  security: "software_quality_security_rating",
  reliability: "software_quality_reliability_rating",
  maintainability: "software_quality_maintainability_rating",
  hotspots: "security_review_rating",
};
const ISSUE_METRICS = {
  security: "software_quality_security_issues",
  reliability: "software_quality_reliability_issues",
  maintainability: "software_quality_maintainability_issues",
  // The hotspots still to review, beside their rating (how many were reviewed).
  hotspots: "security_hotspots",
} as const;
const METRICS = [
  ...Object.values(RATING_METRICS),
  ...Object.values(ISSUE_METRICS),
  "coverage",
  "duplicated_lines_density",
  // Each open issue once, whatever qualities it is of.
  "violations",
  // How each analysis's gate ended: no request per analysis for it.
  "alert_status",
];

export async function fetchSonarMeasures(
  server: string,
  token: string,
  project: string,
  branch: string,
  from: string,
  signal?: AbortSignal,
): Promise<Map<string, SonarHistoryPoint>> {
  const body = await get<{ measures?: { metric?: string; history?: { date?: string; value?: string }[] }[] }>(
    server,
    token,
    `measures/search_history?${query({ component: project, branch, metrics: METRICS.join(","), from, ps: 1000 })}`,
    signal,
  );
  const byDate = new Map<string, Map<string, string>>();
  for (const measure of body.measures ?? []) {
    for (const point of measure.history ?? []) {
      if (!measure.metric || !point.date || point.value === undefined) continue;
      const values = byDate.get(point.date) ?? new Map<string, string>();
      values.set(measure.metric, point.value);
      byDate.set(point.date, values);
    }
  }
  const result = new Map<string, SonarHistoryPoint>();
  for (const [date, values] of byDate) {
    const ratings: SonarMeasures["ratings"] = {};
    for (const kind of SONAR_RATING_KINDS) {
      const rating = sonarRating(values.get(RATING_METRICS[kind]));
      if (rating) ratings[kind] = rating;
    }
    const issues: SonarMeasures["issues"] = {};
    for (const [quality, metric] of Object.entries(ISSUE_METRICS) as [keyof typeof ISSUE_METRICS, string][]) {
      const count = sonarPercent(values.get(metric));
      if (count !== null) issues[quality] = count;
    }
    const status = values.get("alert_status");
    result.set(date, {
      measures: {
        ratings,
        coverage: sonarPercent(values.get("coverage")),
        duplication: sonarPercent(values.get("duplicated_lines_density")),
        issues,
        openIssues: sonarPercent(values.get("violations")),
      },
      gate: status === undefined ? null : sonarGate(status),
    });
  }
  return result;
}

export async function fetchSonarQueue(
  server: string,
  token: string,
  project: string,
  signal?: AbortSignal,
): Promise<SonarQueueTask[]> {
  const body = await get<{
    queue?: {
      id?: string;
      type?: string;
      status?: string;
      branch?: string;
      pullRequest?: string;
      submittedAt?: string;
      startedAt?: string;
    }[];
  }>(server, token, `ce/component?${query({ component: project })}`, signal);
  // Only scans (a report to process): Sonar queues other work too. A scan of the main branch may name no branch. One
  // Sonar is processing now (IN_PROGRESS) has started; one waiting its turn (PENDING) hasn't.
  return (body.queue ?? []).flatMap(task =>
    task.id && task.submittedAt && (task.type ?? "REPORT") === "REPORT"
      ? [
          {
            id: task.id,
            branch: task.branch ?? null,
            pullRequest: task.pullRequest !== undefined,
            submittedAt: task.submittedAt,
            startedAt: task.status === "IN_PROGRESS" ? (task.startedAt ?? task.submittedAt) : null,
          },
        ]
      : [],
  );
}

const QUALITIES = new Set(["SECURITY", "RELIABILITY", "MAINTAINABILITY"]);
const SEVERITY_ORDER = ["blocker", "high", "medium", "low", "info"];

/** One page of `issues/search` as Sonar answers it. */
interface SonarIssuesPage {
  total?: number;
  paging?: { total?: number };
  facets?: { property?: string; values?: { val?: string; count?: number }[] }[];
  issues?: {
    key?: string;
    rule?: string;
    component?: string;
    line?: number;
    message?: string;
    impacts?: { softwareQuality?: string; severity?: string }[];
    creationDate?: string;
  }[];
}

/** Sonar's impact severities, worst first, as `impactSeverities` names them. */
const IMPACT_SEVERITIES = ["BLOCKER", "HIGH", "MEDIUM", "LOW", "INFO"] as const;

/** What one `issues/search` page may hold, and how far Sonar pages (10 000 results). */
const ISSUE_PAGE = 500;
const ISSUE_RESULTS_MAX = 10_000;

/**
 * A branch's open issues, worst first, up to `SONAR_ISSUE_LIMIT`. Sonar answers in its own order (by date), so a
 * branch with more is read a severity at a time from the worst, page after page until the limit: the ones read are
 * the worst ones, not the newest. An issue of several severities counts once, at its worst. A severity not read in full
 * keeps Sonar's count of it.
 */
export async function fetchSonarIssues(
  server: string,
  token: string,
  project: string,
  branch: string,
  signal?: AbortSignal,
): Promise<SonarIssues> {
  const page = (extra: Record<string, string | number>) =>
    get<SonarIssuesPage>(
      server,
      token,
      `issues/search?${query({ components: project, branch, issueStatuses: "OPEN,CONFIRMED", ...extra })}`,
      signal,
    );
  const first = await page({ ps: SONAR_ISSUE_LIMIT, facets: "impactSeverities" });
  // `total` at the top is the older servers' (deprecated since 9.8).
  const total = first.paging?.total ?? first.total ?? first.issues?.length ?? 0;
  let raw = [...(first.issues ?? [])];
  const counts: Partial<Record<SonarSeverity, number>> = {};
  if (total > raw.length) {
    const facet = new Map(
      (first.facets?.find(facet => facet.property === "impactSeverities")?.values ?? []).map(value => [
        value.val,
        value.count ?? 0,
      ]),
    );
    raw = [];
    const seen = new Set<string>();
    for (const severity of IMPACT_SEVERITIES) {
      const known = facet.get(severity);
      if (facet.size > 0 && !known) continue;
      let complete = false;
      for (let number = 1; seen.size < SONAR_ISSUE_LIMIT; number++) {
        const answer = await page({ ps: ISSUE_PAGE, p: number, impactSeverities: severity });
        const list = answer.issues ?? [];
        // The limit reached before the page's end: the severity is not read in full, also on its last page.
        let cut = false;
        for (const issue of list) {
          if (seen.size >= SONAR_ISSUE_LIMIT) {
            cut = true;
            break;
          }
          if (!issue.key || seen.has(issue.key)) continue;
          seen.add(issue.key);
          raw.push(issue);
        }
        const of = answer.paging?.total ?? answer.total ?? 0;
        if (list.length < ISSUE_PAGE || number * ISSUE_PAGE >= Math.min(of, ISSUE_RESULTS_MAX)) {
          complete = !cut && (list.length < ISSUE_PAGE || number * ISSUE_PAGE >= of);
          break;
        }
      }
      if (!complete && known !== undefined) counts[sonarSeverity(severity)] = known;
    }
  }
  const issues: SonarIssue[] = raw.flatMap(issue => {
    if (!issue.key) return [];
    // Its worst impact: an issue can be of several qualities at once.
    const impacts = (issue.impacts ?? []).filter(impact => QUALITIES.has(impact.softwareQuality ?? ""));
    const worst = impacts
      .map(impact => ({ quality: impact.softwareQuality as string, severity: sonarSeverity(impact.severity) }))
      .sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity))[0];
    const component = issue.component ?? "";
    const file = component.startsWith(`${project}:`) ? component.slice(project.length + 1) : component;
    return [
      {
        key: issue.key,
        rule: issue.rule ?? "",
        message: issue.message ?? "",
        file,
        line: issue.line ?? null,
        severity: worst?.severity ?? "info",
        quality: (worst?.quality.toLowerCase() ?? "maintainability") as SonarIssue["quality"],
        createdAt: issue.creationDate ?? "",
        url: sonarIssuePage(server, project, issue.key, branch),
      },
    ];
  });
  issues.sort(
    (a, b) =>
      SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) ||
      a.file.localeCompare(b.file) ||
      (a.line ?? 0) - (b.line ?? 0),
  );
  return {
    issues,
    total: Math.max(total, issues.length),
    ...(Object.keys(counts).length > 0 ? { counts } : {}),
  };
}

export async function fetchSonarProjectName(
  server: string,
  token: string,
  project: string,
  signal?: AbortSignal,
): Promise<string> {
  const body = await get<{ component?: { name?: string } }>(
    server,
    token,
    `components/show?${query({ component: project })}`,
    signal,
  );
  return body.component?.name ?? project;
}

/** The projects whose name or key holds `text` (at least two characters, as Sonar asks), for the setup's list. */
export async function searchSonarProjects(
  server: string,
  token: string,
  text: string,
  signal?: AbortSignal,
): Promise<{ key: string; name: string }[]> {
  const body = await get<{ components?: { key?: string; name?: string }[] }>(
    server,
    token,
    `components/search?${query({ qualifiers: "TRK", q: text, ps: 100 })}`,
    signal,
  );
  return (body.components ?? []).flatMap(project =>
    project.key ? [{ key: project.key, name: project.name ?? project.key }] : [],
  );
}
