/**
 * What Snyk's output says, read without running anything: its error, a refused token, the projects it could not
 * resolve, and which dependency project each of its results belongs to.
 */
import { isAbsolute, posix, relative } from "node:path";
import { addDebugEvent, redactDebugValue } from "../../core/debug-events";
import { ProviderAuthError } from "../../core/provider-failure";
import { SNYK_BANNER } from "../../core/snyk/banner";
import { normalizeSnykTargetFile } from "../../core/snyk/dep-graph";
import { snykFailureReason } from "../../core/snyk/failure-reason";
import type { SnykDependencyProjectResult } from "../../core/snyk/types";
import type { SnykDependencyProjectInput } from "./projects";

function outputError(stdout: string, stderr: string | undefined): string {
  const stderrMessage = stderr?.trim();
  if (stderrMessage) return redactDebugValue(stderrMessage);
  try {
    const parsed: unknown = JSON.parse(stdout);
    const entries = Array.isArray(parsed) ? parsed : [parsed];
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const value = entry as Record<string, unknown>;
      for (const key of ["userMessage", "error", "message"]) {
        if (typeof value[key] === "string" && value[key].trim()) return redactDebugValue(value[key].trim());
      }
    }
  } catch {}
  return "";
}

/** Whether Snyk's output says it refused the token: its 401, or its words for it (SNYK-0005 asks for `snyk auth`). */
export const isSnykAuthFailure = (output: string): boolean =>
  /authentication failed|requires an authenticated account|\bSNYK-0005\b|"code"\s*:\s*401\b|\b401 unauthori[sz]ed/i.test(
    output,
  );

export function throwScanFailure(
  stdout: string,
  stderr: string | undefined,
  exitCode: number,
  roots: readonly string[],
): never {
  const detail = outputError(stdout, stderr);
  if (detail) addDebugEvent({ source: "Snyk", message: detail, status: "error" });
  // A refused token (expired, or of another account): the service forgets a command's token, so a rescan asks anew.
  if (isSnykAuthFailure(`${stdout}\n${stderr ?? ""}`)) throw new ProviderAuthError(SNYK_BANNER.authFailed);
  // Same words as the Dependencies tab, with the supported managers, so the banner says what would work.
  if (exitCode === 3) throw new Error(SNYK_BANNER.noDependencyProject);
  // Every project failed: name them with Snyk's reasons, as a partial scan does.
  const failures = parseSnykProjectFailures(detail, roots);
  if (failures.targets.length > 0)
    throw new Error(
      [
        "Snyk could not resolve any project.",
        ...failures.targets.map(target => `${target}: ${failures.reasons[target] ?? "no reason given"}`),
      ].join("\n"),
    );
  throw new Error("Snyk scan failed.");
}

export function projectForTarget(
  target: string,
  projects: readonly SnykDependencyProjectInput[],
  trackedFiles: readonly string[],
  packageManager?: string,
): SnykDependencyProjectInput | undefined {
  const normalized = target.replaceAll("\\", "/");
  // Snyk reports every pom.xml under its own path, so Maven graphs match exactly.
  if (packageManager === "maven")
    return projects.find(project => project.packageManager === "maven" && project.targetFile === normalized);
  const containsTarget = (file: string) =>
    posix.dirname(file) === "." || normalized.startsWith(`${posix.dirname(file)}/`);
  const closestLockfile = trackedFiles
    .filter(
      file =>
        ["bun.lock", "pnpm-lock.yaml", "yarn.lock", "package-lock.json", "npm-shrinkwrap.json"].includes(
          posix.basename(file),
        ) && containsTarget(file),
    )
    .sort((left, right) => right.split("/").length - left.split("/").length)[0];
  return projects
    .filter(project => {
      if (project.packageManager === "maven") return false;
      if (packageManager && (project.packageManager === "bun" ? "yarn" : project.packageManager) !== packageManager) {
        return false;
      }
      if (closestLockfile && posix.dirname(closestLockfile) !== posix.dirname(project.targetFile)) return false;
      return containsTarget(project.targetFile);
    })
    .sort((left, right) => right.targetFile.split("/").length - left.targetFile.split("/").length)[0];
}

export function findingsWithoutUnavailableBun(
  stdout: string,
  projects: readonly SnykDependencyProjectInput[],
  unavailable: ReadonlyMap<string, SnykDependencyProjectResult>,
  trackedFiles: readonly string[],
): unknown {
  const parsed: unknown = JSON.parse(stdout);
  const unavailableBun = new Map([...unavailable].filter(([, project]) => project.packageManager === "bun"));
  if (unavailableBun.size === 0) return parsed;
  const entries = Array.isArray(parsed) ? parsed : [parsed];
  const retained = entries.filter(value => {
    if (!value || typeof value !== "object") return true;
    const entry = value as Record<string, unknown>;
    const target = entry.displayTargetFile ?? entry.targetFile;
    if (
      typeof target !== "string" ||
      !["package.json", "package-lock.json", "yarn.lock", "bun.lock", "pnpm-lock.yaml"].includes(
        posix.basename(target.replaceAll("\\", "/")),
      )
    )
      return true;
    const project = projectForTarget(target, projects, trackedFiles);
    return !project || !unavailableBun.has(project.targetFile);
  });
  return [...retained, ...[...unavailableBun.values()].map(project => ({ error: project.reason }))];
}

export interface SnykProjectFailures {
  count: number;
  /** Repository-relative manifests Snyk named; may be fewer than `count`. */
  targets: string[];
  /** Snyk's reason per named manifest, when it printed one. */
  reasons: Record<string, string>;
}

export const NO_PROJECT_FAILURES: SnykProjectFailures = { count: 0, targets: [], reasons: {} };

/** Lines that end a failed project's reason block. */
const REASON_END = /^(?:✗|✔|-{3,}|Testing |Tested )|potential projects? failed to get dependencies/;
/** Reason lines kept per project; the rest is build output. */
const MAX_REASON_LINES = 6;

/**
 * Projects Snyk found but could not resolve (`✗ 1/6 potential projects failed to get dependencies.`, each preceded by
 * `<absolute manifest path>:` and followed by its reason). Snyk prints them only on stderr, and `--json` leaves them
 * out entirely.
 */
export function parseSnykProjectFailures(stderr: string, roots: readonly string[]): SnykProjectFailures {
  const summary =
    /(\d+)\/\d+ potential projects? failed to get dependencies|Failed to get dependencies for all (\d+) potential projects?/.exec(
      stderr,
    );
  if (!summary) return NO_PROJECT_FAILURES;
  const targets = new Set<string>();
  const reasonLines = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of stderr.split(/\r?\n/)) {
    const path = /^(.+):$/.exec(line.trim())?.[1];
    if (path && isAbsolute(path)) {
      current = null;
      for (const root of roots) {
        const target = normalizeSnykTargetFile(relative(root, path));
        if (target) {
          targets.add(target);
          current = reasonLines.get(target) ?? [];
          reasonLines.set(target, current);
          break;
        }
      }
      continue;
    }
    if (!line.trim() || REASON_END.test(line.trim())) current = null;
    else if (current && current.length < MAX_REASON_LINES) current.push(line);
  }
  const reasons: Record<string, string> = {};
  for (const [target, lines] of reasonLines) {
    const reason = snykFailureReason(lines, roots);
    if (reason) reasons[target] = reason;
  }
  const count = Math.max(Number(summary[1] ?? summary[2]), targets.size);
  return { count, targets: [...targets].sort(), reasons };
}

/**
 * Snyk's reason for a project without a graph: the pom.xml itself, or the manifest beside the lockfile. Reasons for
 * nested manifests stay with the scan's failed targets, so a parent project never shows a child's failure.
 */
export function snykReasonForProject(
  project: SnykDependencyProjectInput,
  reasons: Readonly<Record<string, string>>,
): string | null {
  if (project.packageManager === "maven") return reasons[project.targetFile] ?? null;
  const directory = posix.dirname(project.targetFile);
  const target = Object.keys(reasons).find(file => posix.dirname(file) === directory);
  return target ? reasons[target] : null;
}
