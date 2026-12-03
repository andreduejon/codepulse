/**
 * A tool's version command, run where no project's settings apply: in a new folder of its own under codepulse's cache
 * (never the repository, never the shared temporary folder, whose parents anyone can write to), removed afterwards.
 * Maven and Go look further up for settings of their own: `MAVEN_BASEDIR` stops Maven's search (`.mvn/jvm.config`)
 * at the folder, and `GOTOOLCHAIN=local` keeps Go from starting another toolchain a `go.mod` above it names.
 */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { DEFAULT_PROVIDER_CACHE_ROOT } from "../cache/sha-sqlite-cache";
import { batchCommand, isBatch, NODE_TOOLS, nodeToolCommand } from "./launch";

const TIMEOUT_MS = 10_000;

export interface VersionResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface VersionCommandOptions {
  /** Where its folder is made: codepulse's cache unless given. */
  root?: string;
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  which?: (name: string) => string | null;
}

/**
 * Runs `command`: a tool by its path (`/usr/bin/mvn`), or a Node tool by its name (`["npm", "--version"]`), which on
 * Windows starts as scans start it. Throws when it doesn't start or runs out of time.
 */
export async function runVersionCommand(
  command: string[],
  options: VersionCommandOptions = {},
): Promise<VersionResult> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const which = options.which ?? ((name: string) => Bun.which(name, { PATH: env.PATH }));
  const root = options.root ?? DEFAULT_PROVIDER_CACHE_ROOT;
  await mkdir(root, { recursive: true });
  const folder = await mkdtemp(join(root, "check-"));
  try {
    const [first = "", ...args] = command;
    let spawned = command;
    let verbatim = false;
    if (platform === "win32" && NODE_TOOLS.has(first)) spawned = await nodeToolCommand(command, which);
    else if (platform === "win32" && isBatch(first)) {
      spawned = batchCommand(first, args, env.ComSpec ?? env.COMSPEC ?? "cmd.exe");
      verbatim = true;
    }
    const proc = Bun.spawn(spawned, {
      cwd: folder,
      env: { ...env, MAVEN_BASEDIR: folder, GOTOOLCHAIN: "local" },
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      windowsVerbatimArguments: verbatim,
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { exitCode, stdout, stderr };
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 50, retryDelay: 100 });
  }
}
