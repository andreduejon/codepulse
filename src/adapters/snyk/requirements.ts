/**
 * Whether a tool Snyk needs is on this machine and runs, and its version: its CLI, and what the repository's projects
 * need (Java with Maven or Gradle, Bun, Go, pnpm or npm). A committed wrapper (`mvnw`, `gradlew`) counts when it covers
 * every project that needs it, as Snyk runs it then. Each check runs the tool's version command once, where no
 * project's settings apply (`runVersionCommand`).
 */
import { existsSync } from "node:fs";
import { posix, win32 } from "node:path";
import type { ToolCheck } from "../../core/requirements";
import { type SnykTool, snykProjectFiles, snykToolVersion, wrapperCovers } from "../../core/snyk/requirements";
import { runVersionCommand, type VersionResult } from "../system/version-command";

export interface SnykToolDependencies {
  which: (name: string) => string | null;
  run: (command: string[]) => Promise<VersionResult>;
  env: Record<string, string | undefined>;
  exists?: (path: string) => boolean;
  platform?: NodeJS.Platform;
  /** False: found where it is looked for, its version command not run (the guided setup's lookup). */
  runs?: boolean;
}

const NOT_FOUND: ToolCheck = { found: false, version: null };
const BROKEN: ToolCheck = { found: false, version: null, broken: true };

/** Runs the version command: found when it ends well, with the version it prints (or the tool's name alone). */
async function versionOf(tool: SnykTool, command: string[], deps: SnykToolDependencies): Promise<ToolCheck> {
  if (deps.runs === false) return { found: true, version: null };
  try {
    const result = await deps.run(command);
    if (result.exitCode !== 0) return BROKEN;
    return { found: true, version: snykToolVersion(tool, `${result.stdout}\n${result.stderr}`) };
  } catch {
    // It didn't start, or it ran out of time.
    return BROKEN;
  }
}

/** Checks one tool for the repository whose tracked paths are `files`. */
export async function checkSnykTool(
  tool: SnykTool,
  files: readonly string[],
  deps: SnykToolDependencies = defaultSnykToolDependencies(),
): Promise<ToolCheck> {
  const onPath = (name: string) => deps.which(name);
  const windows = (deps.platform ?? process.platform) === "win32";
  switch (tool) {
    case "maven":
    case "gradle": {
      const projects = snykProjectFiles(files);
      const builds = tool === "maven" ? projects.maven : projects.gradle;
      const wrapper = tool === "maven" ? (windows ? "mvnw.cmd" : "mvnw") : windows ? "gradlew.bat" : "gradlew";
      if (builds.length > 0 && wrapperCovers(projects.tracked, builds, wrapper))
        return { found: true, version: wrapper };
      const command = onPath(tool === "maven" ? "mvn" : "gradle");
      return command ? versionOf(tool, [command, "--version"], deps) : NOT_FOUND;
    }
    case "java": {
      // As Maven and Gradle find it: JAVA_HOME when set, else PATH. A JAVA_HOME without a Java they refuse, never
      // falling back to PATH: so is it here.
      const home = deps.env.JAVA_HOME;
      const fromHome = home ? (windows ? win32.join(home, "bin", "java.exe") : posix.join(home, "bin", "java")) : null;
      if (fromHome && !(deps.exists ?? existsSync)(fromHome)) return BROKEN;
      const java = fromHome ?? onPath("java");
      // `java -version` prints to stderr.
      return java ? versionOf("java", [java, "-version"], deps) : NOT_FOUND;
    }
    case "go": {
      const go = onPath("go");
      return go ? versionOf("go", [go, "version"], deps) : NOT_FOUND;
    }
    case "pnpm":
    case "npm":
    case "snyk": {
      // By name, as scans and the override hints start them: on Windows a .cmd shim through its Node.
      const found = tool === "snyk" ? (onPath("snyk") ?? onPath("snyk.exe") ?? onPath("snyk.cmd")) : onPath(tool);
      return found ? versionOf(tool, [tool, "--version"], deps) : NOT_FOUND;
    }
    case "bun": {
      const bun = onPath("bun");
      return bun ? versionOf("bun", [bun, "--version"], deps) : NOT_FOUND;
    }
  }
}

export function defaultSnykToolDependencies(): SnykToolDependencies {
  return {
    which: name => Bun.which(name),
    env: process.env,
    run: command => runVersionCommand(command),
  };
}
