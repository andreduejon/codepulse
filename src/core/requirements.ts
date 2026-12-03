/**
 * What codepulse needs on this machine. Git it checks at startup (it can't start without it, or with one too old); a
 * provider lists the tools it needs for this repository (`core/snyk/requirements.ts`), and the menu shows them.
 */

/** A tool codepulse or Snyk runs, as the system port checks it. */
export type ToolId = "snyk" | "java" | "maven" | "gradle" | "bun" | "go" | "pnpm" | "npm";

/** What a check found: the version (or the wrapper) it read, or nothing. */
export interface ToolCheck {
  /** On this machine and it runs: its version command ended well. */
  found: boolean;
  /** As the row shows it: `maven 3.9.9`, `mvnw`; null when not found. */
  version: string | null;
  /** Not found, though it is on PATH: its version command failed (the macOS `java` stub without a Java). */
  broken?: boolean;
}

export interface Requirement {
  tool: ToolId;
  /** The row's name: `Java`, `pnpm`. */
  label: string;
  /** Its tooltip, one pattern for all: `‹who› needs ‹tool› to ‹verb› ‹what›.` */
  neededFor: string;
  /** Its tooltip when missing, one pattern for all: `Without ‹tool›, ‹what happens›. ‹the fix›.` */
  missing: string;
  /**
   * Tools that do the same job (pnpm and npm, for the override hints): one found is enough, so the others missing aren't
   * listed; none found, each is listed missing.
   */
  oneOf?: string;
}

/**
 * The oldest Git codepulse runs on: a scan removes its worktree with `git worktree remove`, new in Git 2.17, and the
 * branch list reads `%(upstream:track,nobracket)`, new in 2.13. Everything else it runs is older.
 */
export const MIN_GIT_VERSION = { major: 2, minor: 17 } as const;

/**
 * Why codepulse can't start with this machine's Git, from what `git --version` printed (null: no Git ran), or null
 * when it can, one sentence a line as the error screen shows it. A version it can't read is let through: Git itself
 * then says what fails.
 */
export function gitProblem(versionOutput: string | null): string | null {
  if (versionOutput === null) return "Git is not installed or not on PATH.\nInstall Git, or add it to PATH.";
  const match = /git version ((\d+)\.(\d+)(?:\.\d+)*)/.exec(versionOutput);
  if (!match) return null;
  const [major, minor] = [Number(match[2]), Number(match[3])];
  const { major: needMajor, minor: needMinor } = MIN_GIT_VERSION;
  if (major > needMajor || (major === needMajor && minor >= needMinor)) return null;
  return `codepulse needs Git ${needMajor}.${needMinor} or newer.\nThis machine has Git ${match[1]}.\nUpdate Git, or put a newer one first on PATH.`;
}

/** How each tool prints its version, and the name the row shows before it. */
const VERSIONS: Record<ToolId, { name: string; pattern: RegExp }> = {
  snyk: { name: "snyk", pattern: /(\d+\.\d+[\w.]*)/ },
  java: { name: "java", pattern: /version "([^"]+)"/ },
  maven: { name: "maven", pattern: /Apache Maven (\d[\w.]*)/ },
  gradle: { name: "gradle", pattern: /Gradle (\d[\w.]*)/ },
  bun: { name: "bun", pattern: /(\d+\.\d+[\w.]*)/ },
  go: { name: "go", pattern: /go version go(\d[\w.]*)/ },
  npm: { name: "npm", pattern: /(\d+\.\d+[\w.]*)/ },
  pnpm: { name: "pnpm", pattern: /(\d+\.\d+[\w.]*)/ },
};

/** A tool's version as the row shows it (`maven 3.9.9`), from what its version command printed; its name alone without. */
export function toolVersion(tool: ToolId, output: string): string {
  const { name, pattern } = VERSIONS[tool];
  const version = pattern.exec(output)?.[1];
  return version ? `${name} ${version}` : name;
}
