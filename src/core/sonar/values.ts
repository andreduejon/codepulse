import { HTTPS_URL_MAX_LENGTH, isValidHttpsUrl } from "../provider-settings";
import type { SonarGate, SonarRating, SonarSeverity } from "./types";

export const SONAR_URL_MAX_LENGTH = HTTPS_URL_MAX_LENGTH;

/** A server URL as configured: HTTPS, no credentials, query or fragment. */
export const isValidSonarUrl = isValidHttpsUrl;

export function sonarTime(date: string): number {
  const time = Date.parse(date.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isNaN(time) ? 0 : time;
}

export const sonarBase = (url: string) => url.trim().replace(/\/+$/, "");

const RATINGS: readonly SonarRating[] = ["A", "B", "C", "D", "E"];

export function sonarRating(value: string | null | undefined): SonarRating | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Math.round(Number(value));
  return RATINGS[number - 1] ?? null;
}

export function sonarPercent(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function sonarGate(status: string | null | undefined): SonarGate {
  if (status === "OK" || status === "WARN") return "passed";
  if (status === "ERROR") return "failed";
  return "none";
}

export function sonarBranchName(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

export function sonarSeverity(value: string | null | undefined): SonarSeverity {
  const lower = value?.toLowerCase();
  return lower === "blocker" || lower === "high" || lower === "medium" || lower === "low" ? lower : "info";
}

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

export interface SonarIssueFilter {
  impactSeverities?: string;
  impactSoftwareQualities?: string;
  files?: string;
}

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
