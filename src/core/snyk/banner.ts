/** Snyk's messages: what its status and banners say. */
import { banners } from "../banner";
import { missingTokenText, type TokenSettings } from "../token";

export const SNYK_BANNER = banners({
  disabled: "Snyk is disabled.",
  missingToken: (settings: TokenSettings, failure?: string | null) => missingTokenText("Snyk", settings, failure),
  exactCommit: "Snyk scan requires an exact commit SHA.",
  partialRescan: "Partial scan. Kept last complete snapshot.",
  authFailed: "Snyk refused the token. Scans unavailable. Rescan to retry.",
  workingTreeChanged: "The working tree's dependencies changed while it scanned. Scan it again.",
  noDependencyProject:
    "No supported dependency project. Dependency graphs support Bun, npm, pnpm, Yarn, and Maven projects.",
} as const);
