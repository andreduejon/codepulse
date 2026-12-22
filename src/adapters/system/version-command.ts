/**
 * A tool's version command, run where no project's settings apply: in a new folder of its own under codepulse's cache
 * (never the repository, never the shared temporary folder, whose parents anyone can write to), removed afterwards.
 * Maven and Go look further up for settings of their own: `MAVEN_BASEDIR` stops Maven's search (`.mvn/jvm.config`)
 * at the folder, and `GOTOOLCHAIN=local` keeps Go from starting another toolchain a `go.mod` above it names.
 */
import { mkdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { DEFAULT_PROVIDER_CACHE_ROOT } from "../cache/sha-sqlite-cache";
import { batchCommand, isBatch, NODE_TOOLS, nodeToolCommand } from "./launch";
import { removeFolder } from "./remove-folder";

const TIMEOUT_MS = 10_000;
/** How long its output may go on after it ended (a child still holding the pipes): then what was read is the answer. */
export const OUTPUT_GRACE_MS = 1_000;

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
  /** How long it may run (tests): 10 s unless given. */
  timeoutMs?: number;
}

/** A pipe read as it comes: what was read so far stays readable when the reading is given up. */
export function collect(stream: ReadableStream<Uint8Array> | null | undefined) {
  let text = "";
  const reader = stream?.getReader();
  const decoder = new TextDecoder();
  const done = (async () => {
    if (!reader) return;
    for (;;) {
      const { value, done: ended } = await reader.read();
      if (ended) break;
      text += decoder.decode(value, { stream: true });
    }
  })().catch(() => {});
  return { done, text: () => text, cancel: () => void reader?.cancel().catch(() => {}) };
}

/** How long stopping a process tree on Windows (taskkill) is waited for. */
const KILL_WAIT_MS = 5_000;

/** Stops the command and what it started: its process group on POSIX, its tree on Windows. */
export async function killTree(pid: number | undefined, platform: NodeJS.Platform): Promise<void> {
  if (!pid || !Number.isSafeInteger(pid) || pid < 1) return;
  try {
    if (platform === "win32") {
      // Done once taskkill is: until then the process still runs, and holds its folder (Windows can't remove it). A
      // taskkill that hangs isn't waited for past a few seconds.
      const taskkill = Bun.spawn(["taskkill.exe", "/PID", String(pid), "/T", "/F"], {
        stdout: "ignore",
        stderr: "ignore",
      });
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([taskkill.exited, new Promise(resolve => (timer = setTimeout(resolve, KILL_WAIT_MS)))]);
      clearTimeout(timer);
    } else process.kill(-pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

/**
 * Runs `command`: a tool by its path (`/usr/bin/mvn`), or a Node tool by its name (`["npm", "--version"]`), which on
 * Windows starts as scans start it. Out of time it is killed and ends with a failing exit code. Once it has ended, what
 * it printed is its answer: a process it started that still holds its output (a launcher's child) gets a moment, then
 * it and the rest of the command's processes are stopped. Throws only when it doesn't start.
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
      windowsVerbatimArguments: verbatim,
      // Its own process group on POSIX, so what it started can be stopped with it.
      detached: platform !== "win32",
    });
    const stdout = collect(proc.stdout as ReadableStream<Uint8Array>);
    const stderr = collect(proc.stderr as ReadableStream<Uint8Array>);
    // Out of time, the whole tree is stopped while the command still runs: stopping only the command would leave what
    // it started running (a launcher's Java), and on Windows its tree can't be found once it has ended.
    let timedOut = false;
    const deadline = setTimeout(() => {
      timedOut = true;
      // A taskkill that failed leaves the command running: it is stopped itself then, or its end is waited for forever.
      void killTree(proc.pid, platform).then(() => proc.kill("SIGKILL"));
    }, options.timeoutMs ?? TIMEOUT_MS);
    const exited = await proc.exited;
    clearTimeout(deadline);
    const exitCode = timedOut && exited === 0 ? 1 : exited;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ended = await Promise.race([
      Promise.all([stdout.done, stderr.done]).then(() => true),
      new Promise<false>(resolve => {
        timer = setTimeout(() => resolve(false), OUTPUT_GRACE_MS);
      }),
    ]);
    clearTimeout(timer);
    if (!ended) {
      stdout.cancel();
      stderr.cancel();
      await killTree(proc.pid, platform);
    }
    return { exitCode, stdout: stdout.text(), stderr: stderr.text() };
  } finally {
    // A folder Windows still holds after 5 s stays behind: the answer counts more than a tidy cache.
    await removeFolder(folder).catch(() => {});
  }
}
