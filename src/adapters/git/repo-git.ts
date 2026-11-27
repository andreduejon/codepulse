import { existsSync } from "node:fs";
import { addDebugEvent, redactDebugValue } from "../../core/debug-events";
import { monotonicNow } from "../../core/monotonic";

function spawnGit(repoPath: string, args: string[]) {
  return Bun.spawn(["git", "-c", "core.quotePath=false", ...args], {
    cwd: repoPath,
    stdout: "pipe",
    stderr: "pipe",
  });
}

/** Read a stream as text, stopping (and calling `onLimit`) once it exceeds `maxBytes`. */
async function readCapped(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number | undefined,
  onLimit: () => void,
): Promise<{ text: string; truncated: boolean }> {
  if (maxBytes === undefined) return { text: await new Response(stream).text(), truncated: false };
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of stream) {
    chunks.push(chunk);
    size += chunk.byteLength;
    if (size > maxBytes) {
      onLimit();
      return { text: new TextDecoder().decode(Buffer.concat(chunks).subarray(0, maxBytes)), truncated: true };
    }
  }
  return { text: new TextDecoder().decode(Buffer.concat(chunks)), truncated: false };
}

/** A Git command still running after this says so in the debug log. */
const GIT_SLOW_MS = 10_000;
/** A local Git command stops after this; one over the network (`fetch`) after `GIT_NETWORK_TIMEOUT_MS`. */
const GIT_TIMEOUT_MS = 60_000;
const GIT_NETWORK_TIMEOUT_MS = 300_000;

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
  limits: { slowMs?: number; timeoutMs?: number } = {},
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
  // Git can spawn credential/network helpers; stop descendants on Windows too.
  const stop = () => {
    try {
      if (process.platform === "win32") {
        treeCleanup = Bun.spawn(["taskkill.exe", "/PID", String(proc.pid), "/T", "/F"], {
          stdout: "ignore",
          stderr: "ignore",
        }).exited;
      } else proc.kill();
    } catch {}
  };
  if (signal) {
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    proc.exited.then(() => signal.removeEventListener("abort", stop)).catch(() => {});
  }
  const timeoutMs = limits.timeoutMs ?? (args.includes("fetch") ? GIT_NETWORK_TIMEOUT_MS : GIT_TIMEOUT_MS);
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

  try {
    const [out, stderr] = await Promise.all([
      readCapped(proc.stdout, maxStdoutBytes, () => proc.kill()),
      new Response(proc.stderr).text(),
    ]);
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
    await treeCleanup;
  }
}

/** A command stopped at its time limit: a failure with its own debug entry. */
function timedOutResult(command: string, started: number, timeoutMs: number) {
  addDebugEvent({ source: "Git", message: command, status: "timed out", durationMs: monotonicNow() - started });
  return { stdout: "", stderr: `${command} timed out after ${Math.round(timeoutMs / 1000)} s`, exitCode: 124 };
}
