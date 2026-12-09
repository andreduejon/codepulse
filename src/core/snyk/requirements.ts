/**
 * What Snyk needs on this machine for this repository, from its tracked paths, found the way scans find the projects
 * (adapters/snyk/projects.ts): nothing under `node_modules` or `.git`, an npm project is a folder with `package.json`
 * and one of the lockfiles below, and every `pom.xml` is a Maven project. Gradle and Go projects are what Snyk's
 * `--all-projects` finds: every build file and `go.mod`.
 * Snyk reads npm, pnpm and Yarn lockfiles itself. It runs Maven and Gradle (with Java) and Go to resolve theirs, and
 * codepulse runs Bun to read `bun.lock`. The override hints ask the registry through pnpm or npm: either is enough.
 */
import type { Requirement, ToolCheck } from "../requirements";

/** A tool Snyk (or codepulse for it) runs. */
export type SnykTool = "snyk" | "java" | "maven" | "gradle" | "bun" | "go" | "pnpm" | "npm";

/** The lockfiles that make a folder with `package.json` a project, npm's first: Snyk scans it over the others. */
export const NPM_LOCKFILES = [
  ["package-lock.json", "npm"],
  ["npm-shrinkwrap.json", "npm"],
  ["pnpm-lock.yaml", "pnpm"],
  ["bun.lock", "bun"],
  ["yarn.lock", "yarn"],
] as const;

const GRADLE_BUILDS = ["build.gradle", "build.gradle.kts"];

const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** A path's folder, `.` at the top, as `posix.dirname` gives it. */
const folder = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".");
const inFolder = (directory: string, name: string) => (directory === "." ? name : `${directory}/${name}`);

/** The repository's projects as scans find them, by kind: each one's manifest or build file. */
export interface SnykProjectFiles {
  /** Every tracked path scans look at, with forward slashes. */
  tracked: ReadonlySet<string>;
  /** Each npm project's lockfiles, in the order of `NPM_LOCKFILES`: the first is the one scans read. */
  npm: { directory: string; lockfiles: string[] }[];
  maven: string[];
  gradle: string[];
  go: string[];
}

export function snykProjectFiles(paths: readonly string[]): SnykProjectFiles {
  const tracked = new Set(
    paths
      .map(path => path.replaceAll("\\", "/"))
      .filter(path => !path.split("/").some(part => part === "node_modules" || part === ".git")),
  );
  const all = [...tracked].sort();
  const named = (names: readonly string[]) => all.filter(path => names.includes(base(path)));
  const npm = named(["package.json"])
    .map(manifest => {
      const directory = folder(manifest);
      const lockfiles = NPM_LOCKFILES.map(([name]) => name).filter(name => tracked.has(inFolder(directory, name)));
      return { directory, lockfiles };
    })
    .filter(project => project.lockfiles.length > 0);
  return { tracked, npm, maven: named(["pom.xml"]), gradle: named(GRADLE_BUILDS), go: named(["go.mod"]) };
}

/**
 * Whether `wrapper` (`mvnw`, `gradlew.bat`) is tracked beside each of `buildFiles` or in a folder above it, where Maven
 * and Gradle look for it. With no build files, there is nothing it needs to cover.
 */
export function wrapperCovers(tracked: ReadonlySet<string>, buildFiles: readonly string[], wrapper: string): boolean {
  return buildFiles.every(file => {
    for (let current = folder(file); ; current = folder(current)) {
      if (tracked.has(inFolder(current, wrapper))) return true;
      if (current === ".") return false;
    }
  });
}

/**
 * What Snyk needs for this repository, in one order: its CLI, then each tool its projects need, each checked by
 * `check`, or looked up by `locate` without running it.
 */
export function snykRequirements(
  paths: readonly string[],
  check: (tool: SnykTool) => Promise<ToolCheck>,
  locate?: (tool: SnykTool) => Promise<ToolCheck>,
): Requirement[] {
  const projects = snykProjectFiles(paths);
  /** Which of `order` these files are, in that order. */
  const names = (files: readonly string[], order: readonly string[]) =>
    order.filter(name => files.some(file => base(file) === name));
  const maven = names(projects.maven, ["pom.xml"]);
  const gradle = names(projects.gradle, GRADLE_BUILDS);
  // Bun reads bun.lock for a project scans read it of: one with no npm or pnpm lockfile beside it (unless its
  // package.json's packageManager says bun, which only the scan reads).
  const bun = projects.npm.some(project => project.lockfiles[0] === "bun.lock") ? ["bun.lock"] : [];
  // Java names the kinds of project, not their files: three files would take a third line.
  const jvm = [...(maven.length > 0 ? ["Maven"] : []), ...(gradle.length > 0 ? ["Gradle"] : [])];
  const hints = projects.npm.length > 0;
  const both = (list: readonly string[]) => list.join(" and ");
  const all: (Omit<Requirement, "id" | "check"> & { tool: SnykTool; needed: boolean })[] = [
    {
      tool: "snyk",
      label: "Snyk CLI",
      noun: "the Snyk CLI",
      needed: true,
      neededFor: "Snyk uses its CLI to scan the repository.",
      missing: "Scans can't run without it. Install it with npm or Homebrew.",
    },
    {
      tool: "java",
      label: "Java",
      needed: jvm.length > 0,
      neededFor: `Snyk uses Java to read the dependencies of ${both(jvm)} projects.`,
      missing: `Scans skip ${both(jvm)} projects. Install a Java Development Kit or set JAVA_HOME.`,
    },
    {
      tool: "maven",
      label: "Maven",
      needed: maven.length > 0,
      neededFor: "Snyk uses Maven or mvnw to read the dependencies in pom.xml.",
      missing: "Scans skip pom.xml. Install Maven or commit mvnw.",
    },
    {
      tool: "gradle",
      label: "Gradle",
      needed: gradle.length > 0,
      neededFor: `Snyk uses Gradle or gradlew to read the dependencies in ${both(gradle)}.`,
      missing: `Scans fail on ${both(gradle)}. Install Gradle or commit gradlew.`,
    },
    {
      tool: "bun",
      label: "Bun",
      needed: bun.length > 0,
      neededFor: "codepulse uses Bun to read bun.lock.",
      missing: "Scans skip bun.lock. Install Bun.",
    },
    {
      tool: "go",
      label: "Go",
      needed: projects.go.length > 0,
      neededFor: "Snyk uses Go to read the dependencies in go.mod.",
      missing: "Scans fail on go.mod. Install Go.",
    },
    {
      tool: "pnpm",
      label: "pnpm",
      needed: hints,
      oneOf: "override hints",
      neededFor: "Snyk uses pnpm to suggest overrides for vulnerable packages.",
      missing: "Scans still run, but without override suggestions. Install pnpm.",
    },
    {
      tool: "npm",
      label: "npm",
      needed: hints,
      oneOf: "override hints",
      neededFor: "Snyk uses npm to suggest overrides for vulnerable packages.",
      missing: "Scans still run, but without override suggestions. Install npm.",
    },
  ];
  return all
    .filter(need => need.needed)
    .map(({ needed: _, tool, ...need }) => ({
      ...need,
      id: tool,
      check: () => check(tool),
      ...(locate ? { locate: () => locate(tool) } : {}),
    }));
}

/** How each tool prints its version, and the name the row shows before it. */
const VERSIONS: Record<SnykTool, { name: string; pattern: RegExp }> = {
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
export function snykToolVersion(tool: SnykTool, output: string): string {
  const { name, pattern } = VERSIONS[tool];
  const version = pattern.exec(output)?.[1];
  return version ? `${name} ${version}` : name;
}
