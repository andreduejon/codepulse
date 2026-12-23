/**
 * Where a provider's token comes from: an environment variable (`GITHUB_TOKEN`), or a command whose output is the token
 * (`gh auth token`, `oc whoami --show-token`) where a company allows no personal tokens. A command runs once, its token
 * kept in memory only, and runs again after a server refused the token. One that gave none runs again on Reload only:
 * a password manager asks once, not at every refresh. Its settings live in each provider's section.
 */

import { failureOf } from "./provider-failure";
import type { Requirement, ToolCheck } from "./requirements";

/** Menu → Providers' Token from: a variable, or a command. */
export const TOKEN_FROM = ["variable", "command"] as const;
export type TokenFrom = (typeof TOKEN_FROM)[number];

/** A provider's token settings, as each provider's section holds them. */
export interface TokenSettings {
  /** The variable's name: what `variable` reads. */
  tokenEnvVar: string;
  /** Where the token comes from: the variable unless set to `command`. */
  tokenFrom?: TokenFrom;
  /** What `command` runs: a program and its arguments, as typed (`gh auth token --hostname github.example.com`). */
  tokenCommand?: string;
}

/** The command the token comes from, as typed; null when it comes from the variable or none is entered. */
export function tokenCommandOf(settings: TokenSettings): string | null {
  const command = settings.tokenFrom === "command" ? settings.tokenCommand?.trim() : "";
  return command ? command : null;
}

/** Why a variable gives no token when it is set, but to nothing (a password manager's lookup that found none). */
export const EMPTY_VARIABLE = "empty";

/** What a missing token names: the variable, or the command it comes from. */
export const tokenSourceName = (settings: TokenSettings): string =>
  settings.tokenFrom === "command" ? (settings.tokenCommand?.trim() ?? "") : settings.tokenEnvVar;

/**
 * Why a provider has no token, after its name: `Missing GITHUB_TOKEN.`, or for a command its program (the whole command
 * is in the Menu) and why it gave none, then what to do: `No token from gh: not logged in. Sign in, then Reload.`
 */
export function missingTokenText(
  provider: string,
  settings: TokenSettings,
  failure?: string | null,
  retry = "Reload",
): string {
  if (settings.tokenFrom !== "command")
    return failure === EMPTY_VARIABLE
      ? `${provider} unavailable. ${settings.tokenEnvVar} is set but empty.`
      : `${provider} unavailable. Missing ${settings.tokenEnvVar}.`;
  const command = settings.tokenCommand?.trim();
  if (!command) return `${provider} unavailable. No token command.`;
  const program = tokenProgramOf(command) ?? command;
  if (failure === PROGRAM_NOT_FOUND)
    return `${provider} unavailable. No token from ${program}: ${PROGRAM_NOT_FOUND}. Install it, or change Token from.`;
  return failure
    ? `${provider} unavailable. No token from ${program}: ${failure}. Sign in, then ${retry}.`
    : `${provider} unavailable. No token from ${program}.`;
}

/** Why a command gave no token when its program isn't installed: as Requirements says it. */
export const PROGRAM_NOT_FOUND = "not on PATH";

/**
 * A command as typed, as a program and its arguments: split at spaces, quotes (`"` or `'`) keep spaces in one argument,
 * and nothing else is special. No shell runs it: pipes, variables and `~` mean nothing. Null when it holds no program
 * or a quote is left open.
 */
export function splitCommand(command: string): string[] | null {
  const parts: string[] = [];
  let current = "";
  let started = false;
  let quote: '"' | "'" | null = null;
  for (const char of command) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) parts.push(current);
      current = "";
      started = false;
    } else {
      current += char;
      started = true;
    }
  }
  if (quote) return null;
  if (started) parts.push(current);
  return parts.length > 0 && parts[0] !== "" ? parts : null;
}

/** The token every provider reads, through the app's port: from its variable, or from its command. */
export interface TokenPort {
  /** Whether a token is set up: the variable set, or a command entered (it doesn't run: a failed one runs again). */
  isSet: (settings: TokenSettings) => boolean;
  /**
   * The token: the variable's value, or the command's output (run once, then kept in memory). Null without one: a
   * command that gave none gives none again, without running, until `retry`.
   */
  get: (settings: TokenSettings) => Promise<string | null>;
  /**
   * Why the command gave no token the last time it ran (`not logged in`), or `EMPTY_VARIABLE` for a variable set to
   * nothing; null when it gave one, hasn't run, or the variable isn't set.
   */
  failure: (settings: TokenSettings) => string | null;
  /** Whether the command has run, and gave a token or why not: a variable has nothing to run. */
  ran: (settings: TokenSettings) => boolean;
  /** A server refused the token: a command runs again on the next `get`, a variable is read again anyway. */
  refused: (settings: TokenSettings) => void;
  /** An explicit Reload: a command that gave no token runs again on the next `get` (signed in since). */
  retry: (settings: TokenSettings) => void;
  /** Calls `listener` whenever a command's answer changes (ran, refused, retried). Returns how to stop. */
  subscribe: (listener: () => void) => () => void;
  /** Whether a command's program is on this machine, and its version when it says one (`gh 2.63.0`). */
  checkProgram: (program: string) => Promise<ToolCheck>;
  /** Whether it is on PATH, without running it (the guided setup's). */
  locateProgram: (program: string) => Promise<ToolCheck>;
}

/**
 * A request made with a provider's token: when its server refuses the token (a log after the token expired), a
 * command's token is forgotten, so the next request runs the command again. The request's error goes on as it was.
 */
export async function refusingToken<T>(tokens: TokenPort, settings: TokenSettings, request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (failureOf(error) === "auth") tokens.refused(settings);
    throw error;
  }
}

/** The longest token command the settings file takes. */
const COMMAND_MAX_LENGTH = 500;

/** A section's `tokenFrom` and `tokenCommand` as the settings file has them: a wrong one left out with a warning. */
export function readTokenSource(
  raw: Record<string, unknown>,
  reader: {
    oneOf: <T>(field: string, value: unknown, options: readonly T[]) => T | undefined;
    text: (field: string, value: unknown, maxLength: number) => string | undefined;
  },
): Pick<TokenSettings, "tokenFrom" | "tokenCommand"> {
  return {
    tokenFrom: reader.oneOf("tokenFrom", raw.tokenFrom, TOKEN_FROM),
    tokenCommand: reader.text("tokenCommand", raw.tokenCommand, COMMAND_MAX_LENGTH),
  };
}

/** The program a token command starts (`gh`), as the Menu's requirement names it; null when it can't be read. */
export const tokenProgramOf = (command: string): string | null => splitCommand(command)?.[0] ?? null;

/**
 * What the providers that take their token from a command need on this machine: each program once, with the
 * providers that use it (`GitHub needs gh to get its token.`).
 */
export function tokenCommandRequirements(
  uses: readonly { provider: string; command: string }[],
  check: (program: string) => Promise<ToolCheck>,
  locate?: (program: string) => Promise<ToolCheck>,
): Requirement[] {
  const byProgram = new Map<string, string[]>();
  for (const use of uses) {
    const program = tokenProgramOf(use.command);
    if (!program) continue;
    const providers = byProgram.get(program) ?? [];
    if (!providers.includes(use.provider)) providers.push(use.provider);
    byProgram.set(program, providers);
  }
  return [...byProgram].map(([program, providers]) => {
    const who = providers.length === 1 ? providers[0] : `${providers.slice(0, -1).join(", ")} and ${providers.at(-1)}`;
    const one = providers.length === 1;
    return {
      id: `token-command:${program}`,
      label: program,
      noun: `the program ${program}`,
      neededFor: `${who} ${one ? "uses" : "use"} ${program} to get ${one ? "its token" : "their tokens"}.`,
      missing: `${who} ${one ? "has" : "have"} no token. Install ${program}, or change Token from.`,
      check: () => check(program),
      ...(locate ? { locate: () => locate(program) } : {}),
    };
  });
}
