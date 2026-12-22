/**
 * Providers' tokens: from an environment variable, read each time, or from a command (`gh auth token`), run once and
 * kept in memory until a server refuses the token. A command that gave none runs again on Reload. One store for the
 * app, so providers (and repositories) with the same command run it once. A token is never written anywhere.
 */
import { homedir } from "node:os";
import type { ToolCheck } from "../../core/requirements";
import {
  EMPTY_VARIABLE,
  PROGRAM_NOT_FOUND,
  splitCommand,
  type TokenPort,
  type TokenSettings,
  tokenCommandOf,
} from "../../core/token";
import { batchCommand, isBatch } from "./launch";
import { collect, killTree, OUTPUT_GRACE_MS, runVersionCommand } from "./version-command";

const TIMEOUT_MS = 10_000;
/** The longest reason a failed command's message gives: its first line, cut. */
const REASON_MAX = 120;

/** What a command gave: its token, or why none. */
export type CommandToken = { token: string } | { failure: string };

/**
 * A line of a command's error output with what looks like a secret left out, as a banner may show it: a value after
 * `token=`, `password:`, `"access_token": ` and the like, after `Bearer` or `Basic`, and any long run of letters and
 * digits (`ghp_…`, each part of a JWT) or of 40 letters. A dot ends a run, so an address (`vault.corp2.example.com`)
 * stays. A tool that names the token it refused doesn't put it on screen.
 */
export function withoutSecrets(line: string): string {
  return line
    .replace(
      /(token|secret|password|passwd|api[_-]?key|credential)(s?)("?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;}]+)/gi,
      "$1$2$3…",
    )
    .replace(/\b(Bearer|Basic)(\s+)[^\s,;}]+/gi, "$1$2…")
    .replace(/[A-Za-z0-9_\-+=]{20,}/g, run =>
      (/[A-Za-z]/.test(run) && /\d/.test(run)) || run.length >= 40 ? "…" : run,
    );
}

/** The first line of what a command printed, without the trailing dot a banner adds itself, and without secrets. */
const firstLine = (text: string): string =>
  withoutSecrets(
    (
      text
        .split(/\r?\n/)
        .find(line => line.trim())
        ?.trim() ?? ""
    ).replace(/\.+$/, ""),
  ).slice(0, REASON_MAX);

/**
 * Runs a token command: the program found on PATH, started without a shell (a `.cmd` launcher through cmd.exe, which
 * takes only plain arguments), in the home folder, in a process group of its own. Its token is the first line it
 * prints. Out of time after 10 s, it and all it started are stopped. Once it has ended, a process it started that still
 * holds its output (a password manager's agent) gets a moment, then what it printed is the answer.
 */
export async function runTokenCommand(
  command: string,
  options: { env?: Record<string, string | undefined>; platform?: NodeJS.Platform; timeoutMs?: number } = {},
): Promise<CommandToken> {
  const argv = splitCommand(command);
  if (!argv) return { failure: "it can't be read: a quote is left open" };
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const [program = "", ...args] = argv;
  const path = Bun.which(program, { PATH: env.PATH });
  if (!path) return { failure: PROGRAM_NOT_FOUND };
  let spawned: string[];
  try {
    spawned =
      platform === "win32" && isBatch(path) ? batchCommand(path, args, env.ComSpec ?? "cmd.exe") : [path, ...args];
  } catch {
    return { failure: `${program} can't be started safely with these arguments` };
  }
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn(spawned, {
      cwd: homedir(),
      env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      windowsVerbatimArguments: platform === "win32" && isBatch(path),
      // Its own process group on POSIX, so what it started is stopped with it.
      detached: platform !== "win32",
    });
  } catch (error) {
    return { failure: firstLine(error instanceof Error ? error.message : String(error)) || "it didn't start" };
  }
  const stdout = collect(proc.stdout as ReadableStream<Uint8Array>);
  const stderr = collect(proc.stderr as ReadableStream<Uint8Array>);
  /** It and all it started: done once they are, so nothing it ran outlives the answer (and holds the home folder). */
  const stop = async () => {
    stdout.cancel();
    stderr.cancel();
    await killTree(proc.pid, platform);
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const after = (ms: number) =>
    new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), ms);
    });
  const exitCode = await Promise.race([proc.exited, after(options.timeoutMs ?? TIMEOUT_MS)]);
  clearTimeout(timer);
  if (exitCode === null) {
    await stop();
    return { failure: `it took over ${Math.round((options.timeoutMs ?? TIMEOUT_MS) / 1000)} s` };
  }
  const drained = await Promise.race([
    Promise.all([stdout.done, stderr.done]).then(() => true),
    after(OUTPUT_GRACE_MS),
  ]);
  clearTimeout(timer);
  if (!drained) await stop();
  // Why it failed is its error output only: what it printed may be a token, and a banner is on screen.
  if (exitCode !== 0) return { failure: firstLine(stderr.text()) || `it ended with ${exitCode}` };
  const token = stdout
    .text()
    .split(/\r?\n/)
    .find(line => line.trim())
    ?.trim();
  return token ? { token } : { failure: "it printed nothing" };
}

/**
 * Whether a token command's program is on this machine: found on PATH, with the version its `--version` names when it
 * names one (`gh 2.63.0`). A program without `--version` (`oc`) is found all the same.
 */
export async function checkTokenProgram(program: string): Promise<ToolCheck> {
  const path = Bun.which(program);
  if (!path) return { found: false, version: null };
  const result = await runVersionCommand([path, "--version"]).catch(() => null);
  const version = result?.exitCode === 0 ? /\d+\.\d+(?:\.\d+)?/.exec(result.stdout)?.[0] : undefined;
  return { found: true, version: version ? `${program} ${version}` : program };
}

/** Whether a token command's program is on PATH, without running it: the guided setup's. */
export async function locateTokenProgram(program: string): Promise<ToolCheck> {
  return { found: Bun.which(program) !== null, version: null };
}

/**
 * The app's tokens: a variable read each time, a command's token kept until refused, and a command that gave none
 * giving none again until an explicit Reload (`retry`): a password manager asks once, not at every refresh.
 */
export function tokenStore(
  run: (command: string) => Promise<CommandToken> = command => runTokenCommand(command),
  env: () => Record<string, string | undefined> = () => process.env,
  checkProgram: (program: string) => Promise<ToolCheck> = checkTokenProgram,
): TokenPort {
  /** Each command's answer as it comes, so providers asking at once run it once, and later ones get it without a run. */
  const answers = new Map<string, Promise<string | null>>();
  /** The commands that have answered, with why each gave no token (null: it gave one). */
  const answered = new Map<string, string | null>();
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };
  const forget = (command: string) => {
    answers.delete(command);
    answered.delete(command);
    changed();
  };
  const variable = (settings: TokenSettings): string | null => env()[settings.tokenEnvVar]?.trim() || null;
  return {
    // A command entered counts before it runs, and after it failed: Reload runs it again (signed in since).
    isSet: settings =>
      settings.tokenFrom === "command" ? tokenCommandOf(settings) !== null : variable(settings) !== null,
    get: settings => {
      if (settings.tokenFrom !== "command") return Promise.resolve(variable(settings));
      const command = tokenCommandOf(settings);
      if (!command) return Promise.resolve(null);
      const known = answers.get(command);
      if (known) return known;
      const read = run(command)
        .catch((error): CommandToken => ({ failure: error instanceof Error ? error.message : String(error) }))
        .then(result => {
          // Refused or retried while it ran: this answer is no one's now, the next `get` runs it again.
          if (answers.get(command) !== read) return "token" in result ? result.token : null;
          answered.set(command, "token" in result ? null : result.failure);
          changed();
          return "token" in result ? result.token : null;
        });
      answers.set(command, read);
      return read;
    },
    failure: settings => {
      if (settings.tokenFrom !== "command") {
        const value = env()[settings.tokenEnvVar];
        return value !== undefined && !value.trim() ? EMPTY_VARIABLE : null;
      }
      const command = tokenCommandOf(settings);
      return command ? (answered.get(command) ?? null) : null;
    },
    ran: settings => {
      const command = tokenCommandOf(settings);
      return command !== null && answered.has(command);
    },
    // Only a token can be refused: one that gave none waits for Reload.
    refused: settings => {
      const command = tokenCommandOf(settings);
      if (command && answers.has(command) && !answered.get(command)) forget(command);
    },
    retry: settings => {
      const command = tokenCommandOf(settings);
      if (command && answered.get(command)) forget(command);
    },
    subscribe: listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    checkProgram,
    locateProgram: locateTokenProgram,
  };
}

/**
 * The terminal app's one store: every provider's adapters read their tokens from it. The process's, so a token command
 * (a password manager that asks) runs once for every provider and repository that names it. A token it gave is kept
 * until a server refuses it; one that gave none runs again on Reload, Retry, or a server's list opening. It holds one
 * answer per command the settings name.
 */
export const terminalTokens: TokenPort = tokenStore();
