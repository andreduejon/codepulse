/**
 * Providers' tokens: from an environment variable, read each time, or from a command (`gh auth token`), run once and
 * kept in memory until a server refuses the token. One store for the app, so providers (and repositories) with the same
 * command run it once. A token is never written anywhere.
 */
import { homedir } from "node:os";
import type { ToolCheck } from "../../core/requirements";
import { splitCommand, type TokenPort, type TokenSettings, tokenCommandOf } from "../../core/token";
import { batchCommand, isBatch } from "./launch";
import { runVersionCommand } from "./version-command";

const TIMEOUT_MS = 10_000;
/** The longest reason a failed command's message gives: its first line, cut. */
const REASON_MAX = 120;

/** What a command gave: its token, or why none. */
export type CommandToken = { token: string } | { failure: string };

/** The first line of what a command printed, without the trailing dot a banner adds itself. */
const firstLine = (text: string): string =>
  (
    text
      .split(/\r?\n/)
      .find(line => line.trim())
      ?.trim() ?? ""
  )
    .replace(/\.+$/, "")
    .slice(0, REASON_MAX);

/**
 * Runs a token command: the program found on PATH, started without a shell (a `.cmd` launcher through cmd.exe, which
 * takes only plain arguments), in the home folder, out of time after 10 s. Its token is the first line it prints.
 */
export async function runTokenCommand(
  command: string,
  options: { env?: Record<string, string | undefined>; platform?: NodeJS.Platform } = {},
): Promise<CommandToken> {
  const argv = splitCommand(command);
  if (!argv) return { failure: "it can't be read: a quote is left open" };
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const [program = "", ...args] = argv;
  const path = Bun.which(program, { PATH: env.PATH });
  if (!path) return { failure: `${program} not found` };
  let spawned: string[];
  try {
    spawned =
      platform === "win32" && isBatch(path) ? batchCommand(path, args, env.ComSpec ?? "cmd.exe") : [path, ...args];
  } catch {
    return { failure: `${program} can't be started safely with these arguments` };
  }
  // Bun says a process ended on its own was killed too: out of time is ours to tell.
  let timedOut = false;
  const timeout = new AbortController();
  const timer = setTimeout(() => {
    timedOut = true;
    timeout.abort();
  }, TIMEOUT_MS);
  try {
    const proc = Bun.spawn(spawned, {
      cwd: homedir(),
      env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      signal: timeout.signal,
      windowsVerbatimArguments: platform === "win32" && isBatch(path),
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (timedOut) return { failure: "it took over 10 s" };
    // Why it failed is its error output only: what it printed may be a token, and a banner is on screen.
    if (exitCode !== 0) return { failure: firstLine(stderr) || `it ended with ${exitCode}` };
    const token = stdout
      .split(/\r?\n/)
      .find(line => line.trim())
      ?.trim();
    return token ? { token } : { failure: "it printed nothing" };
  } catch (error) {
    return { failure: firstLine(error instanceof Error ? error.message : String(error)) || "it didn't start" };
  } finally {
    clearTimeout(timer);
  }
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

/** The app's tokens: a variable read each time, a command's token kept until refused. */
export function tokenStore(
  run: (command: string) => Promise<CommandToken> = command => runTokenCommand(command),
  env: () => Record<string, string | undefined> = () => process.env,
  checkProgram: (program: string) => Promise<ToolCheck> = checkTokenProgram,
): TokenPort {
  /** Each command's token as it comes, so providers asking at once run it once. */
  const tokens = new Map<string, Promise<string | null>>();
  /** Why each command last gave no token, for the banner. */
  const failures = new Map<string, string>();
  const variable = (settings: TokenSettings): string | null => env()[settings.tokenEnvVar]?.trim() || null;
  return {
    // A command entered counts before it runs, and after it failed: the next fetch runs it again (signed in since).
    isSet: settings =>
      settings.tokenFrom === "command" ? tokenCommandOf(settings) !== null : variable(settings) !== null,
    get: settings => {
      if (settings.tokenFrom !== "command") return Promise.resolve(variable(settings));
      const command = tokenCommandOf(settings);
      if (!command) return Promise.resolve(null);
      const known = tokens.get(command);
      if (known) return known;
      const read = run(command).then(result => {
        if ("token" in result) {
          failures.delete(command);
          return result.token;
        }
        failures.set(command, result.failure);
        // Asked again, it runs again: the user may have signed in since.
        tokens.delete(command);
        return null;
      });
      tokens.set(command, read);
      return read;
    },
    failure: settings => {
      const command = tokenCommandOf(settings);
      return command ? (failures.get(command) ?? null) : null;
    },
    refused: settings => {
      const command = tokenCommandOf(settings);
      if (command) tokens.delete(command);
    },
    checkProgram,
  };
}

/** The terminal app's one store: every provider's adapters read their tokens from it. */
export const terminalTokens: TokenPort = tokenStore();
