/**
 * Whether a tool codepulse or Snyk runs is on this machine and runs, and its version: the Snyk CLI, and what Snyk needs
 * for the repository's projects (Java with Maven or Gradle, Bun, Go, pnpm or npm). A committed wrapper (`mvnw`,
 * `gradlew`) counts when it covers every project that needs it, as Snyk runs it then. Each check runs the tool's version
 * command once, stopped after 10 s, from the system's temporary folder: never in the repository, whose own settings
 * (Maven's `.mvn/jvm.config`) would apply to it.
 */
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ToolCheck, type ToolId, toolVersion } from "../../core/requirements";
import { snykProjectFiles, wrapperCovers } from "../../core/snyk/requirements";
import { runSnykCommand } from "../snyk/scanner";

const TIMEOUT_MS = 10_000;

export interface ToolCheckDependencies {
  which: (name: string) => string | null;
  run: (command: string[], cwd: string) => Promise<{ exitCode: number; stdout: string; stderr?: string }>;
  env: Record<string, string | undefined>;
  exists?: (path: string) => boolean;
  platform?: NodeJS.Platform;
  /** Where version commands run: a folder with no project settings in it. */
  cwd?: string;
}

const NOT_FOUND: ToolCheck = { found: false, version: null };

/** Runs the version command: found when it ends well, with the version it prints (or the tool's name alone). */
async function versionOf(tool: ToolId, command: string[], deps: ToolCheckDependencies): Promise<ToolCheck> {
  try {
    const result = await deps.run(command, deps.cwd ?? tmpdir());
    if (result.exitCode !== 0) return { found: false, version: null, broken: true };
    return { found: true, version: toolVersion(tool, `${result.stdout}\n${result.stderr ?? ""}`) };
  } catch {
    // It didn't start, or it ran out of time.
    return { found: false, version: null, broken: true };
  }
}

/** Checks one tool for the repository whose tracked paths are `files`. */
export async function checkTool(
  tool: ToolId,
  files: readonly string[],
  deps: ToolCheckDependencies = defaultDependencies(),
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
      const home = deps.env.JAVA_HOME;
      const fromHome = home ? join(home, "bin", windows ? "java.exe" : "java") : null;
      const java = onPath("java") ?? (fromHome && (deps.exists ?? existsSync)(fromHome) ? fromHome : null);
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
      // As scans and the override hints start them: on Windows a .cmd shim through its Node, never through a shell.
      const found = tool === "snyk" ? (onPath("snyk") ?? onPath("snyk.exe") ?? onPath("snyk.cmd")) : onPath(tool);
      return found ? versionOf(tool, [tool, "--version"], deps) : NOT_FOUND;
    }
    default: {
      const path = onPath(tool);
      return path ? versionOf(tool, [path, "--version"], deps) : NOT_FOUND;
    }
  }
}

/** Started the way scans start them: the Snyk CLI, pnpm and npm by name (Windows shims need their Node). */
const BY_NAME = new Set(["snyk", "pnpm", "npm"]);

function defaultDependencies(): ToolCheckDependencies {
  return {
    which: name => Bun.which(name),
    env: process.env,
    run: async (command, cwd) => {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      if (BY_NAME.has(command[0] ?? "")) return runSnykCommand(command, { cwd, signal });
      const proc = Bun.spawn(command, { cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore", signal });
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return { exitCode, stdout, stderr };
    },
  };
}

/** The repository's tracked paths, from `git ls-files`; empty when Git can't list them. */
export async function trackedFiles(repoPath: string): Promise<string[]> {
  try {
    const proc = Bun.spawn(["git", "ls-files", "-z"], {
      cwd: repoPath,
      stdout: "pipe",
      stderr: "ignore",
      stdin: "ignore",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const [out, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    return exitCode === 0 ? out.split("\0").filter(Boolean) : [];
  } catch {
    return [];
  }
}
