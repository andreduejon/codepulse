/**
 * Whether a tool codepulse or Snyk runs is on this machine, and its version: Git, the Snyk CLI, and what Snyk needs
 * for the repository's projects (Java with Maven or Gradle, Bun, Go, pnpm or npm). A committed wrapper (`mvnw`,
 * `gradlew`) counts, as Snyk runs it. Each check runs the tool's version command once, stopped after 10 s.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type ToolCheck, type ToolId, toolVersion } from "../../core/requirements";
import { runSnykCommand } from "../snyk/scanner";

const TIMEOUT_MS = 10_000;

export interface ToolCheckDependencies {
  which: (name: string) => string | null;
  run: (command: string[], cwd: string) => Promise<{ exitCode: number; stdout: string; stderr?: string }>;
  env: Record<string, string | undefined>;
  exists?: (path: string) => boolean;
}

const NOT_FOUND: ToolCheck = { found: false, version: null };

/** Runs `path args` and reads its version; found even when it prints none (it is there, and ran). */
async function versionOf(
  tool: ToolId | "pnpm",
  command: string[],
  cwd: string,
  deps: ToolCheckDependencies,
): Promise<ToolCheck> {
  try {
    const result = await deps.run(command, cwd);
    return { found: true, version: toolVersion(tool, `${result.stdout}\n${result.stderr ?? ""}`) };
  } catch {
    return { found: true, version: toolVersion(tool, "") };
  }
}

const hasWrapper = (files: readonly string[], name: string) =>
  files.some(path => path === name || path.endsWith(`/${name}`));

/** Checks one tool for the repository at `repoPath`, whose tracked paths are `files`. */
export async function checkTool(
  tool: ToolId,
  repoPath: string,
  files: readonly string[],
  deps: ToolCheckDependencies = defaultDependencies(),
): Promise<ToolCheck> {
  const onPath = (name: string) => deps.which(name);
  switch (tool) {
    case "maven": {
      if (hasWrapper(files, "mvnw")) return { found: true, version: "mvnw" };
      const mvn = onPath("mvn");
      return mvn ? versionOf("maven", [mvn, "--version"], repoPath, deps) : NOT_FOUND;
    }
    case "gradle": {
      if (hasWrapper(files, "gradlew")) return { found: true, version: "gradlew" };
      const gradle = onPath("gradle");
      return gradle ? versionOf("gradle", [gradle, "--version"], repoPath, deps) : NOT_FOUND;
    }
    case "java": {
      const home = deps.env.JAVA_HOME;
      const fromHome = home ? join(home, "bin", process.platform === "win32" ? "java.exe" : "java") : null;
      const java = onPath("java") ?? (fromHome && (deps.exists ?? existsSync)(fromHome) ? fromHome : null);
      // `java -version` prints to stderr.
      return java ? versionOf("java", [java, "-version"], repoPath, deps) : NOT_FOUND;
    }
    case "go": {
      const go = onPath("go");
      return go ? versionOf("go", [go, "version"], repoPath, deps) : NOT_FOUND;
    }
    case "npm": {
      // As the override hints pick it: pnpm first, then npm, never a .cmd or .bat shim (they can't run it).
      for (const name of ["pnpm", "npm"] as const) {
        const path = onPath(name);
        if (path && !/\.(cmd|bat)$/i.test(path))
          return versionOf(name === "pnpm" ? "pnpm" : "npm", [path, "--version"], repoPath, deps);
      }
      return NOT_FOUND;
    }
    case "snyk": {
      const snyk = onPath("snyk") ?? onPath("snyk.exe") ?? onPath("snyk.cmd");
      // As scans run it: on Windows a global npm install is started through its Node, not its .cmd.
      return snyk ? versionOf("snyk", ["snyk", "--version"], repoPath, deps) : NOT_FOUND;
    }
    default: {
      const path = onPath(tool);
      return path ? versionOf(tool, [path, "--version"], repoPath, deps) : NOT_FOUND;
    }
  }
}

function defaultDependencies(): ToolCheckDependencies {
  return {
    which: name => Bun.which(name),
    env: process.env,
    run: async (command, cwd) => {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      // The Snyk CLI the way scans start it (Windows needs its Node); every other tool directly.
      if (command[0] === "snyk") return runSnykCommand(command, { cwd, signal });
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
