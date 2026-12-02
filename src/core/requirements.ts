/**
 * What codepulse needs on this machine: Git for everything, and for Snyk its CLI and the tools its projects here need.
 * Snyk reads npm, pnpm and Yarn lockfiles itself; it runs Maven and Gradle (with Java) and Go to resolve theirs, and
 * codepulse runs Bun to read `bun.lock`. The override hints ask the registry through pnpm or npm: either is enough.
 */

/** A tool codepulse or Snyk runs, as the system port checks it. */
export type ToolId = "git" | "snyk" | "java" | "maven" | "gradle" | "bun" | "go" | "pnpm" | "npm";

/** What a check found: the version (or the wrapper) it read, or nothing. */
export interface ToolCheck {
  found: boolean;
  /** As the row shows it: `git 2.52.0`, `mvnw`; null when not found. */
  version: string | null;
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

export const GIT_REQUIREMENT: Requirement = {
  tool: "git",
  label: "Git",
  neededFor: "codepulse needs Git to read the repository.",
  missing: "Without Git, codepulse can't read the repository. Install Git.",
};

const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** The file names of `names` the repository has, in the order of `names`. */
const present = (files: ReadonlySet<string>, names: readonly string[]) => names.filter(name => files.has(name));
const NPM_LOCKFILES = [
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
];

/**
 * What Snyk needs for this repository, from its tracked paths, in one order: its CLI, then each tool its projects need.
 * A tool no project here needs isn't listed.
 */
export function snykRequirements(paths: readonly string[]): Requirement[] {
  const files = new Set(paths.map(base));
  const maven = present(files, ["pom.xml"]);
  const gradle = present(files, ["build.gradle", "build.gradle.kts"]);
  const bun = present(files, ["bun.lock", "bun.lockb"]);
  const go = present(files, ["go.mod"]);
  const jvm = [...maven, ...gradle];
  const hints = files.has("package.json") && NPM_LOCKFILES.some(name => files.has(name));
  const both = (names: readonly string[]) => names.join(" and ");
  const all: (Requirement & { needed: boolean })[] = [
    {
      tool: "snyk",
      label: "Snyk CLI",
      needed: true,
      neededFor: "Snyk needs its CLI to scan the repository.",
      missing: "Without the Snyk CLI, there are no scans. Install the Snyk CLI and sign in with snyk auth.",
    },
    {
      tool: "java",
      label: "Java",
      needed: jvm.length > 0,
      neededFor: `Snyk needs Java to resolve ${both(jvm)}.`,
      missing: `Without Java, scans skip ${both(jvm)}. Install a JDK or set JAVA_HOME.`,
    },
    {
      tool: "maven",
      label: "Maven",
      needed: maven.length > 0,
      neededFor: "Snyk needs Maven or mvnw to resolve pom.xml.",
      missing: "Without Maven, scans skip pom.xml. Install Maven or commit mvnw.",
    },
    {
      tool: "gradle",
      label: "Gradle",
      needed: gradle.length > 0,
      neededFor: `Snyk needs Gradle or gradlew to resolve ${both(gradle)}.`,
      missing: `Without Gradle, scans fail on ${both(gradle)}. Install Gradle or commit gradlew.`,
    },
    {
      tool: "bun",
      label: "Bun",
      needed: bun.length > 0,
      neededFor: `Snyk needs Bun to read ${both(bun)}.`,
      missing: `Without Bun, scans skip ${both(bun)}. Install Bun.`,
    },
    {
      tool: "go",
      label: "Go",
      needed: go.length > 0,
      neededFor: "Snyk needs Go to resolve go.mod.",
      missing: "Without Go, scans fail on go.mod. Install Go.",
    },
    {
      tool: "pnpm",
      label: "pnpm",
      needed: hints,
      oneOf: "override hints",
      neededFor: "Snyk needs pnpm to look up override hints.",
      missing: "Without pnpm, there are no override hints; scans still run. Install pnpm.",
    },
    {
      tool: "npm",
      label: "npm",
      needed: hints,
      oneOf: "override hints",
      neededFor: "Snyk needs npm to look up override hints.",
      missing: "Without npm, there are no override hints; scans still run. Install npm.",
    },
  ];
  return all.filter(need => need.needed).map(({ needed: _, ...need }) => need);
}

/** How each tool prints its version, and the name the row shows before it. */
const VERSIONS: Record<ToolId, { name: string; pattern: RegExp }> = {
  git: { name: "git", pattern: /git version (\d[\w.]*)/ },
  snyk: { name: "snyk", pattern: /(\d+\.\d+[\w.]*)/ },
  java: { name: "java", pattern: /version "([^"]+)"/ },
  maven: { name: "maven", pattern: /Apache Maven (\d[\w.]*)/ },
  gradle: { name: "gradle", pattern: /Gradle (\d[\w.]*)/ },
  bun: { name: "bun", pattern: /(\d+\.\d+[\w.]*)/ },
  go: { name: "go", pattern: /go version go(\d[\w.]*)/ },
  npm: { name: "npm", pattern: /(\d+\.\d+[\w.]*)/ },
  pnpm: { name: "pnpm", pattern: /(\d+\.\d+[\w.]*)/ },
};

/** A tool's version as the row shows it (`git 2.52.0`), from what its version command printed; its name alone without. */
export function toolVersion(tool: ToolId, output: string): string {
  const { name, pattern } = VERSIONS[tool];
  const version = pattern.exec(output)?.[1];
  return version ? `${name} ${version}` : name;
}
