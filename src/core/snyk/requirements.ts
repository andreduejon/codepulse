/**
 * What Snyk needs on this machine for this repository, from its tracked paths, found the way scans find the projects
 * (adapters/snyk/projects.ts): nothing under `node_modules` or `.git`, an npm project is a folder with `package.json`
 * and one of the lockfiles below, and every `pom.xml` is a Maven project. Gradle and Go projects are what Snyk's
 * `--all-projects` finds: every build file and `go.mod`.
 * Snyk reads npm, pnpm and Yarn lockfiles itself. It runs Maven and Gradle (with Java) and Go to resolve theirs, and
 * codepulse runs Bun to read `bun.lock`. The override hints ask the registry through pnpm or npm: either is enough.
 */
import type { Requirement } from "../requirements";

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
  /** Each npm project's lockfiles, in the order of `NPM_LOCKFILES`. */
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

/** What Snyk needs for this repository, in one order: its CLI, then each tool its projects need. */
export function snykRequirements(paths: readonly string[]): Requirement[] {
  const projects = snykProjectFiles(paths);
  /** Which of `order` these files are, in that order. */
  const names = (files: readonly string[], order: readonly string[]) =>
    order.filter(name => files.some(file => base(file) === name));
  const maven = names(projects.maven, ["pom.xml"]);
  const gradle = names(projects.gradle, GRADLE_BUILDS);
  const bun = projects.npm.some(project => project.lockfiles.includes("bun.lock")) ? ["bun.lock"] : [];
  const jvm = [...maven, ...gradle];
  const hints = projects.npm.length > 0;
  const both = (list: readonly string[]) => list.join(" and ");
  const all: (Requirement & { needed: boolean })[] = [
    {
      tool: "snyk",
      label: "Snyk CLI",
      needed: true,
      neededFor: "Snyk needs its CLI to scan the repository.",
      missing: "Without the Snyk CLI, there are no scans. Install the Snyk CLI.",
    },
    {
      tool: "java",
      label: "Java",
      needed: jvm.length > 0,
      neededFor: `Snyk needs Java to resolve ${both(jvm)}.`,
      missing: `Without Java, scans skip ${both(jvm)}. Install a Java Development Kit or set JAVA_HOME.`,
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
      neededFor: "codepulse needs Bun to read bun.lock.",
      missing: "Without Bun, scans skip bun.lock. Install Bun.",
    },
    {
      tool: "go",
      label: "Go",
      needed: projects.go.length > 0,
      neededFor: "Snyk needs Go to resolve go.mod.",
      missing: "Without Go, scans fail on go.mod. Install Go.",
    },
    {
      tool: "pnpm",
      label: "pnpm",
      needed: hints,
      oneOf: "override hints",
      neededFor: "Snyk needs pnpm to look up override hints.",
      missing: "Without pnpm, there are no override hints. Scans still run. Install pnpm.",
    },
    {
      tool: "npm",
      label: "npm",
      needed: hints,
      oneOf: "override hints",
      neededFor: "Snyk needs npm to look up override hints.",
      missing: "Without npm, there are no override hints. Scans still run. Install npm.",
    },
  ];
  return all.filter(need => need.needed).map(({ needed: _, ...need }) => need);
}
