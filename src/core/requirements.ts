/**
 * What codepulse needs on this machine: Git for everything, and for Snyk its CLI and the tools its projects here need.
 * Snyk reads npm, pnpm and Yarn lockfiles itself; it runs Maven and Gradle (with Java) and Go to resolve theirs, and
 * codepulse runs Bun to read `bun.lock`. The override hints ask the registry through pnpm or npm.
 */

/** A tool codepulse or Snyk runs, as the system port checks it. `npm` is pnpm or npm, as the override hints pick. */
export type ToolId = "git" | "snyk" | "java" | "maven" | "gradle" | "bun" | "go" | "npm";

/** What a check found: the version (or the wrapper) it read, or nothing. */
export interface ToolCheck {
  found: boolean;
  /** As the row shows it: `git 2.52.0`, `mvnw`; null when not found. */
  version: string | null;
}

export interface Requirement {
  tool: ToolId;
  /** The row's name: `Java`, `npm or pnpm`. */
  label: string;
  /** What needs it, muted after the name: `Snyk: pom.xml`; empty for what codepulse itself needs. */
  forWhat: string;
  /** Whether this repository needs it: a tool it doesn't is listed muted, and not checked. */
  needed: boolean;
  /** Its tooltip when missing: what happens without it, and how to fix it. */
  missing: string;
}

export const GIT_REQUIREMENT: Requirement = {
  tool: "git",
  label: "Git",
  forWhat: "",
  needed: true,
  missing: "Without Git codepulse can't read the repository. Install Git and make sure it is on PATH.",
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
 * Every tool Snyk can need, in one order, from the repository's tracked paths: its CLI, then each tool its projects
 * need (`needed`), the others named generally (`Snyk: build.gradle`).
 */
export function snykRequirements(paths: readonly string[]): Requirement[] {
  const files = new Set(paths.map(base));
  const maven = present(files, ["pom.xml"]);
  const gradle = present(files, ["build.gradle", "build.gradle.kts"]);
  const bun = present(files, ["bun.lock", "bun.lockb"]);
  const go = present(files, ["go.mod"]);
  const jvm = [...maven, ...gradle];
  const named = (found: readonly string[], otherwise: string) => (found.length > 0 ? found : [otherwise]);
  return [
    {
      tool: "snyk",
      label: "Snyk CLI",
      forWhat: "Snyk",
      needed: true,
      missing:
        "Without the Snyk CLI there are no scans. Install it (npm install -g snyk), then sign in with snyk auth.",
    },
    {
      tool: "java",
      label: "Java",
      forWhat: `Snyk: ${named(jvm, "pom.xml, build.gradle").join(", ")}`,
      needed: jvm.length > 0,
      missing: `Without Java Snyk can't resolve ${named(jvm, "pom.xml").join(" or ")}: scans skip that project and say so. Install a JDK, or set JAVA_HOME.`,
    },
    {
      tool: "maven",
      label: "Maven",
      forWhat: "Snyk: pom.xml",
      needed: maven.length > 0,
      missing:
        "Without Maven Snyk can't resolve pom.xml: scans skip that project and say so. Install Maven, or commit the Maven Wrapper (mvnw).",
    },
    {
      tool: "gradle",
      label: "Gradle",
      forWhat: `Snyk: ${named(gradle, "build.gradle").join(", ")}`,
      needed: gradle.length > 0,
      missing: `Without Gradle Snyk can't resolve ${named(gradle, "build.gradle").join(" or ")}: scans fail that project. Install Gradle, or commit the Gradle Wrapper (gradlew).`,
    },
    {
      tool: "bun",
      label: "Bun",
      forWhat: `Snyk: ${named(bun, "bun.lock").join(", ")}`,
      needed: bun.length > 0,
      missing: "Without Bun codepulse can't read bun.lock for Snyk: scans skip that project and say so. Install Bun.",
    },
    {
      tool: "go",
      label: "Go",
      forWhat: "Snyk: go.mod",
      needed: go.length > 0,
      missing: "Without Go Snyk can't resolve go.mod: scans fail that project. Install Go.",
    },
    {
      tool: "npm",
      label: "npm or pnpm",
      forWhat: "Snyk: override hints",
      needed: files.has("package.json") && NPM_LOCKFILES.some(name => files.has(name)),
      missing: "Without pnpm or npm the Vulnerabilities tab shows no override hints. Scans still run.",
    },
  ];
}

/** How each tool prints its version, and the name the row shows before it. */
const VERSIONS: Record<ToolId | "pnpm", { name: string; pattern: RegExp }> = {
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
export function toolVersion(tool: ToolId | "pnpm", output: string): string {
  const { name, pattern } = VERSIONS[tool];
  const version = pattern.exec(output)?.[1];
  return version ? `${name} ${version}` : name;
}
