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
/** How long its output may go on after it was killed: then it is given up. */
const OUTPUT_GRACE_MS = 2_000;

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
 * Windows starts as scans start it. Out of time it is killed and ends with a failing exit code. Throws when it doesn't
 * start, or when its output doesn't end soon after (a process it started, still holding the pipes: Windows' cmd.exe).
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
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("version command output did not end")), TIMEOUT_MS + OUTPUT_GRACE_MS);
    });
    try {
      const [stdout, stderr, exitCode] = await Promise.race([
        Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]),
        late,
      ]);
      return { exitCode, stdout, stderr };
    } finally {
      clearTimeout(timer);
      // Given up on (or done): nothing of it left running.
      if (proc.exitCode === null) proc.kill?.();
    }
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 50, retryDelay: 100 });
  }
}
