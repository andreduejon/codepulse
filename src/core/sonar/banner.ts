/** Sonar's messages: what its status and banners say. */
import { banners } from "../banner";
import { missingTokenText, type TokenSettings } from "../token";

export const SONAR_BANNER = banners({
  noUrl: "Sonar unavailable. No server configured.",
  noProjects: "Sonar unavailable. No projects configured.",
  missingToken: (settings: TokenSettings, failure?: string | null) => missingTokenText("Sonar", settings, failure),
  authFailed: "Sonar authentication failed. Live data unavailable. Reload to retry.",
  fetchFailed: "Sonar fetch failed.",
  forbidden: "Sonar refused the request. The token may not see this project.",
  projectForbidden: (project: string) => `Sonar refused ${project}. The token may not see this project.`,
  notFound: "Sonar has no such project or branch.",
  projectNotFound: (project: string) => `Sonar has no project ${project}. Check its key in Menu → Providers.`,
  serverNotFound: "Sonar has none of the projects. Check the server's address and the keys in Menu → Providers.",
  issuesFailed: "Sonar issues failed.",
  invalidUrl: "Sonar server URL invalid.",
  timeout: "Sonar request timed out.",
} as const);
