/** Sonar's messages: what its status and banners say. */
import { banners } from "../banner";

export const SONAR_BANNER = banners({
  noUrl: "Sonar unavailable. No server configured.",
  noProjects: "Sonar unavailable. No projects configured.",
  missingToken: (envVar: string) => `Sonar unavailable. Missing ${envVar}.`,
  authFailed: "Sonar authentication failed. Live data unavailable. Reload to retry.",
  fetchFailed: "Sonar fetch failed.",
  issuesFailed: "Sonar issues failed.",
  searchFailed: "Sonar project search failed.",
  invalidUrl: "Sonar server URL invalid.",
  timeout: "Sonar request timed out.",
} as const);
