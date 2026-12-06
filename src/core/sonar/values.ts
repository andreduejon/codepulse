/** How Sonar's own values read in codepulse: its ratings, gate statuses, branch names, severities and pages. */
import type { SonarGate, SonarRating, SonarSeverity } from "./types";

export const SONAR_URL_MAX_LENGTH = 2048;

/** A server URL as configured: HTTPS, no credentials, query or fragment. */
export function isValidSonarUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > SONAR_URL_MAX_LENGTH) return false;
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" && !!url.hostname && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

/** A date Sonar gives (`2026-12-02T12:07:18+0000`) as a time to compare: its offset counts, not its text. */
export function sonarTime(date: string): number {
  const time = Date.parse(date.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isNaN(time) ? 0 : time;
}

/** The server's URL without a trailing slash, for paths after it. */
export const sonarBase = (url: string) => url.trim().replace(/\/+$/, "");

const RATINGS: readonly SonarRating[] = ["A", "B", "C", "D", "E"];

/** A rating measure (`1.0` … `5.0`) as its letter; null when it isn't one. */
export function sonarRating(value: string | null | undefined): SonarRating | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Math.round(Number(value));
  return RATINGS[number - 1] ?? null;
}

/** A percent measure (`84.6`), or null. */
export function sonarPercent(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** A quality gate status as Sonar names it (`OK`, `ERROR`, `WARN` in older servers, `NONE`). */
export function sonarGate(status: string | null | undefined): SonarGate {
  if (status === "OK" || status === "WARN") return "passed";
  if (status === "ERROR") return "failed";
  return "none";
}

/**
 * A branch name as Sonar lists it, as Git has it: a Jenkins multibranch job names `feature/x` as `feature%2Fx`, and the
 * scanner passes that on.
 */
export function sonarBranchName(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** An impact severity (`HIGH`) as codepulse names it; an unknown one as `info`. */
export function sonarSeverity(value: string | null | undefined): SonarSeverity {
  const lower = value?.toLowerCase();
  return lower === "blocker" || lower === "high" || lower === "medium" || lower === "low" ? lower : "info";
}

/** A project's page on the server, for a branch (as Sonar names it) or the main one. */
export function sonarProjectPage(server: string, project: string, branch?: string | null): string {
  const query = new URLSearchParams({ id: project });
  if (branch) query.set("branch", branch);
  return `${sonarBase(server)}/dashboard?${query}`;
}

/**
 * Whether an analysis's page is on this server: its project page at the server's own base, not on another Sonar served
 * under a path of the same host (`/legacy/`).
 */
export function isOnSonarServer(url: string, server: string): boolean {
  return url.startsWith(`${sonarBase(server)}/dashboard?`);
}

/** Which of a branch's open issues a page shows: a severity's, a software quality's, or a file's. */
export interface SonarIssueFilter {
  impactSeverities?: string;
  impactSoftwareQualities?: string;
  files?: string;
}

/** An issue's page on the server; without an issue, the project's open issues (those of `filter`). */
export function sonarIssuePage(
  server: string,
  project: string,
  issue: string | null,
  branch?: string | null,
  filter: SonarIssueFilter = {},
): string {
  const query = new URLSearchParams({ id: project });
  if (issue) query.set("open", issue);
  else {
    query.set("issueStatuses", "OPEN,CONFIRMED");
    for (const [name, value] of Object.entries(filter)) if (value) query.set(name, value);
  }
  if (branch) query.set("branch", branch);
  return `${sonarBase(server)}/project/issues?${query}`;
}
