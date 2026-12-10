/** GitHub Actions's messages: what its status and banners say. */
import { banners } from "../banner";
import { missingTokenText, type TokenSettings } from "../token";

export const GITHUB_BANNER = banners({
  disabled: "GitHub is disabled.",
  noRemote: "GitHub unavailable. No remote.",
  untrustedHost: "GitHub unavailable. Untrusted host.",
  missingToken: (settings: TokenSettings, failure?: string | null) => missingTokenText("GitHub", settings, failure),
  unavailable: "GitHub unavailable.",
  rateLimit: "GitHub rate limit exceeded.",
  fetchFailed: "GitHub fetch failed.",
  tokenExpired: "GitHub refused the token. Live data unavailable. Reload to retry.",
  jobsFailed: "GitHub jobs failed.",
  incomplete: "GitHub data incomplete. Page limit reached.",
  logFailed: "GitHub log failed.",
  timeout: "GitHub request timed out.",
} as const);
