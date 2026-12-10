/**
 * What codepulse needs on this machine. Git it checks at startup (it can't start without it, or with one too old); a
 * provider lists the tools it needs for this repository, each with its own check (Snyk's: `core/snyk/requirements.ts`),
 * and the menu shows them. Nothing here names a provider or its tools.
 */

/** What a check found: the version (or the wrapper) it read, or nothing. */
export interface ToolCheck {
  /** On this machine and it runs: its version command ended well. Looked up only (`locate`): on PATH. */
  found: boolean;
  /** As the row shows it: `maven 3.9.9`, `mvnw`; null when not found, or found on PATH by `locate`. */
  version: string | null;
  /** Not found, though it is on PATH: its version command failed (the macOS `java` stub without a Java). */
  broken?: boolean;
}

export interface Requirement {
  /** Which tool: one row each, whichever providers need it (`java`). */
  id: string;
  /** The row's name: `Java`, `pnpm`. */
  label: string;
  /** Its tooltip, one pattern for all: `‹who› uses ‹tool› to ‹verb› ‹what›.` */
  neededFor: string;
  /** Its tooltip when missing, under the tool's name, one pattern for all: `‹what happens›. ‹the fix›.` */
  missing: string;
  /**
   * Tools that do the same job (pnpm and npm, for the override hints): one found is enough, so the others missing aren't
   * listed; none found, each is listed missing.
   */
  oneOf?: string;
  /** Looks for it on this machine, and runs it. */
  check: () => Promise<ToolCheck>;
  /**
   * Looks for it on this machine without running anything (on PATH, a wrapper committed, JAVA_HOME's Java there): the
   * guided setup's, which runs nothing before Save. A broken install it can't tell.
   */
  locate?: () => Promise<ToolCheck>;
  /** What the setup's Still needed calls it, when not its label: `the Snyk CLI`. */
  noun?: string;
}

/**
 * The requirements shown of `list`, as Menu → Providers and the guided setup list them: of tools doing the same job
 * (pnpm and npm), one found is enough, so the others missing are left out. None found: each is shown missing.
 */
export function shownRequirements(list: readonly Requirement[], checks: ReadonlyMap<string, ToolCheck>): Requirement[] {
  const covered = new Set(list.filter(need => need.oneOf && checks.get(need.id)?.found).map(need => need.oneOf));
  return list.filter(need => !(need.oneOf && covered.has(need.oneOf) && checks.get(need.id)?.found === false));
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
