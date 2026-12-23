import { existsSync } from "node:fs";
import { addDebugEvent, redactDebugValue } from "../../core/debug-events";
import { monotonicNow } from "../../core/monotonic";

/**
 * Git's environment: its messages in English, since the app reads them (`ahead 1`, `does not exist`), and the user's
 * character set kept, so paths and messages with accents stay as they are. `LC_ALL` would override both, so its value
 * moves to `LC_CTYPE`. Git never asks for a user name on the terminal the app draws on (a fetch fails instead), and
 * never takes the index lock only to save what a `status` refreshed: a commit in another terminal would fail on it.
 */
export function gitEnvironment(env: Record<string, string | undefined>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && key !== "LC_ALL" && key !== "LANGUAGE") result[key] = value;
  }
  const charset = env.LC_ALL || env.LC_CTYPE || env.LANG;
  if (charset) result.LC_CTYPE = charset;
  result.LC_MESSAGES = "C";
  result.GIT_TERMINAL_PROMPT = "0";
  result.GIT_OPTIONAL_LOCKS = "0";
  return result;
}

function spawnGit(repoPath: string, args: string[]) {
  return Bun.spawn(["git", "-c", "core.quotePath=false", ...args], {
    cwd: repoPath,
    env: gitEnvironment(process.env),
    // A session of its own has no terminal: an ssh asking for a passphrase or a new host's key fails at once instead of
    // writing over the app and reading its keys. The user's own ssh command stays. Windows has no such session.
    detached: process.platform !== "win32",
    stdout: "pipe",
    stderr: "pipe",
  });
}

/**
 * Read a stream as text, stopping (and calling `onLimit`) once it exceeds `maxBytes`. It ends when the stream does, or
 * when `until` comes first: a helper Git started may hold the stream open after Git is gone, and what was read stays.
 */
async function readCapped(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number | undefined,
  onLimit: () => void,
  until: Promise<void>,
): Promise<{ text: string; truncated: boolean }> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = stream.getReader();
  const ended = until.then(() => null);
  try {
    for (;;) {
      const next = await Promise.race([reader.read(), ended]);
      if (next === null) {
        void reader.cancel().catch(() => {});
        break;
      }
      if (next.done) break;
      chunks.push(next.value);
      size += next.value.byteLength;
      if (maxBytes !== undefined && size > maxBytes) {
        onLimit();
        void reader.cancel().catch(() => {});
        return { text: new TextDecoder().decode(Buffer.concat(chunks).subarray(0, maxBytes)), truncated: true };
      }
    }
  } finally {
    reader.releaseLock();
  }
  return { text: new TextDecoder().decode(Buffer.concat(chunks)), truncated: false };
}

/**
 * How long Git's output may stay open once Git is gone: what it wrote is read in far less. Past it, a helper holding
 * it open (an ssh master of `ControlPersist`, an alias's background job) no longer keeps the call waiting.
 */
const OUTPUT_AFTER_EXIT_MS = 500;

/** A Git command still running after this says so in the debug log. */
const GIT_SLOW_MS = 10_000;
/** A local Git command stops after this; one that can take long (`GIT_LONG_COMMANDS`) after `GIT_LONG_TIMEOUT_MS`. */
const GIT_TIMEOUT_MS = 60_000;
const GIT_LONG_TIMEOUT_MS = 300_000;
/** Over the network (`fetch`, `ls-remote`), or through the whole history of a big repository (`log`, `rev-list`). */
const GIT_LONG_COMMANDS = new Set(["fetch", "ls-remote", "log", "rev-list", "blame"]);

/** The time limit for these arguments: Git's command is the first after its own `-c name=value` options. */
export function gitTimeLimitMs(args: readonly string[]): number {
  let index = 0;
  while (args[index] === "-c" || args[index] === "-C") index += 2;
  return GIT_LONG_COMMANDS.has(args[index] ?? "") ? GIT_LONG_TIMEOUT_MS : GIT_TIMEOUT_MS;
}

/**
 * Shared helper to run a git command and capture its output.
 * With `maxStdoutBytes`, git is stopped once stdout exceeds the cap and `truncated` is set
 * (exitCode then reflects the kill, so callers must check `truncated` first).
 * A command that hangs (a lock, a slow disk, a hook) says so in the debug log after `slowMs`, and is stopped after
 * `timeoutMs` as a failure (exit 124, stderr `timed out`), so the app reports it instead of waiting forever.
 */
export async function runGit(
  repoPath: string,
  args: string[],
  signal?: AbortSignal,
  maxStdoutBytes?: number,
  /** When a command counts as slow, is stopped, and is killed after it was asked to stop: tests pass shorter ones. */
  limits: { slowMs?: number; timeoutMs?: number; killGraceMs?: number } = {},
): Promise<{ stdout: string; stderr: string; exitCode: number; truncated?: boolean }> {
  const started = monotonicNow();
  const command = redactDebugValue(`git ${args.join(" ")}`);
  // Bail out before spawning if already cancelled
  if (signal?.aborted) {
    addDebugEvent({ source: "Git", message: command, status: "aborted", durationMs: 0 });
    return { stdout: "", stderr: "aborted", exitCode: 1 };
  }

  // quotePath=false: print non-ASCII paths as UTF-8 instead of quoted octal escapes.
  let proc: ReturnType<typeof spawnGit>;
  try {
    proc = spawnGit(repoPath, args);
  } catch (error) {
    // Git never started: the folder is gone (`codepulse xyz` without xyz) or Git is not installed. Callers get a
    // failed command, like Git's own errors, so the startup can say which.
    const stderr = existsSync(repoPath)
      ? `git could not start: ${error instanceof Error ? error.message : String(error)}`
      : `cannot change to '${repoPath}': No such file or directory`;
    addDebugEvent({ source: "Git", message: command, status: "error", durationMs: monotonicNow() - started });
    return { stdout: "", stderr, exitCode: existsSync(repoPath) ? 127 : 128 };
  }

  let treeCleanup: Promise<unknown> | undefined;
  // Git starts helpers (an ssh under a fetch, a credential helper, an alias's shell): they go with it. Left running,
  // one holds Git's output open, and reading it would wait for that helper well past the time limit. Outside Windows
  // Git leads a process group of its own (`detached`) that its helpers are in: one signal stops them all, without
  // waiting on a process list (an abort comes with every cursor move that leaves a commit's details behind).
  const group = process.platform === "win32" ? undefined : proc.pid;
  if (group !== undefined) runningGroups.add(group);
  let stopping = false;
  /**
   * The SIGKILL for helpers that outlast SIGTERM. Off once the group is gone (its id may be another process's by then),
   * checked for that until the grace ends (a helper may have no output of Git's to hold), and then sent only to a
   * group still running. Sent again while it runs: a helper being started just then can miss one (macOS).
   */
  let lateKill: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    if (group === undefined) {
      try {
        treeCleanup = Bun.spawn(["taskkill.exe", "/PID", String(proc.pid), "/T", "/F"], {
          stdout: "ignore",
          stderr: "ignore",
        }).exited.catch(() => {});
      } catch {
        proc.kill();
      }
      return;
    }
    if (!signalGroup(group, "SIGTERM")) proc.kill();
    // One that ignores SIGTERM (an ssh waiting on a prompt) would hold Git's output open: it goes for good. The checks
    // keep the app alive until the group is gone or killed: an app ending right after (quitting) would leave it running.
    const killAt = monotonicNow() + (limits.killGraceMs ?? HELPER_KILL_GRACE_MS);
    let kills = 0;
    const check = () => {
      if (groupRunning(group) && kills < MAX_KILLS) {
        if (monotonicNow() >= killAt) {
          signalGroup(group, "SIGKILL");
          kills++;
        }
        lateKill = setTimeout(check, GROUP_CHECK_MS);
        return;
      }
      runningGroups.delete(group);
    };
    lateKill = setTimeout(check, GROUP_CHECK_MS);
  };
  if (signal) {
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    proc.exited.then(() => signal.removeEventListener("abort", stop)).catch(() => {});
  }
  const timeoutMs = limits.timeoutMs ?? gitTimeLimitMs(args);
  let timedOut = false;
  const slow = setTimeout(
    () =>
      addDebugEvent({ source: "Git", message: command, status: "still running", durationMs: monotonicNow() - started }),
    limits.slowMs ?? GIT_SLOW_MS,
  );
  const limit = setTimeout(() => {
    timedOut = true;
    stop();
  }, timeoutMs);
  const clearTimers = () => {
    clearTimeout(slow);
    clearTimeout(limit);
  };

  let afterExit: ReturnType<typeof setTimeout> | undefined;
  const outputClosed = proc.exited.then(
    () =>
      new Promise<void>(done => {
        afterExit = setTimeout(done, OUTPUT_AFTER_EXIT_MS);
        afterExit.unref?.();
      }),
    () => {},
  );
  try {
    const [out, err] = await Promise.all([
      readCapped(proc.stdout, maxStdoutBytes, stop, outputClosed),
      readCapped(proc.stderr, undefined, () => {}, outputClosed),
    ]);
    const stderr = err.text;
    await proc.exited;
    clearTimers();
    if (timedOut) return timedOutResult(command, started, timeoutMs);
    const exitCode = proc.exitCode ?? 1;
    addDebugEvent({
      source: "Git",
      message: command,
      status: out.truncated ? "truncated" : exitCode === 0 ? "ok" : `exit ${exitCode}`,
      durationMs: monotonicNow() - started,
    });
    return { stdout: out.text, stderr, exitCode, truncated: out.truncated };
  } catch {
    clearTimers();
    if (timedOut) return timedOutResult(command, started, timeoutMs);
    // Process was killed — pipes may throw
    addDebugEvent({ source: "Git", message: command, status: "aborted", durationMs: monotonicNow() - started });
    return { stdout: "", stderr: "aborted", exitCode: 1 };
  } finally {
    clearTimers();
    clearTimeout(afterExit);
    await treeCleanup;
    // A Git that ended on its own leaves its group alone: a helper it left behind (an alias's background job) is the
    // user's, not the app's to stop.
    if (group !== undefined && (!stopping || !groupRunning(group))) {
      clearTimeout(lateKill);
      runningGroups.delete(group);
    }
  }
}

/** How long a stopped Git's helper has after SIGTERM before it gets SIGKILL. */
const HELPER_KILL_GRACE_MS = 2_000;
/** How often a stopped Git's group is checked for being gone meanwhile. */
const GROUP_CHECK_MS = 50;
/** SIGKILLs a group gets at most: one that stays has a process even that can't end (a dead disk). */
const MAX_KILLS = 10;

/**
 * The process groups of the Git commands running, and of those stopped whose helpers may still be there. Detached,
 * they get no hangup when the app's terminal closes. Quitting stops the app's long reads through their signals (a
 * fetch); this is for an exit that doesn't wait for them (`process.exit` after a fatal error).
 */
const runningGroups = new Set<number>();
process.once("exit", () => {
  for (const group of runningGroups) signalGroup(group, "SIGTERM");
});

/** Whether a process group still has a process (signal 0 checks without sending one). */
function groupRunning(group: number): boolean {
  return signalGroup(group, 0);
}

/** A signal to a process group that may be gone already (ESRCH): false when it wasn't sent. */
function signalGroup(group: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-group, signal);
    return true;
  } catch {
    return false;
  }
}

/** A command stopped at its time limit: a failure with its own debug entry. */
function timedOutResult(command: string, started: number, timeoutMs: number) {
  addDebugEvent({ source: "Git", message: command, status: "timed out", durationMs: monotonicNow() - started });
  return { stdout: "", stderr: `${command} timed out after ${Math.round(timeoutMs / 1000)} s`, exitCode: 124 };
}
