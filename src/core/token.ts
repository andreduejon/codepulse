import { failureOf } from "./provider-failure";
import type { Requirement, ToolCheck } from "./requirements";

export const TOKEN_FROM = ["variable", "command"] as const;
export type TokenFrom = (typeof TOKEN_FROM)[number];

export interface TokenSettings {
  tokenEnvVar: string;
  tokenFrom?: TokenFrom;
  tokenCommand?: string;
}

export function tokenCommandOf(settings: TokenSettings): string | null {
  const command = settings.tokenFrom === "command" ? settings.tokenCommand?.trim() : "";
  return command ? command : null;
}

export const tokenSourceName = (settings: TokenSettings): string =>
  settings.tokenFrom === "command" ? (settings.tokenCommand?.trim() ?? "") : settings.tokenEnvVar;

export function missingTokenText(provider: string, settings: TokenSettings, failure?: string | null): string {
  if (settings.tokenFrom !== "command") return `${provider} unavailable. Missing ${settings.tokenEnvVar}.`;
  const command = settings.tokenCommand?.trim();
  if (!command) return `${provider} unavailable. No token command.`;
  const program = tokenProgramOf(command) ?? command;
  if (failure === PROGRAM_NOT_FOUND)
    return `${provider} unavailable. No token from ${program}: ${PROGRAM_NOT_FOUND}. Install it, or change Token from.`;
  return failure
    ? `${provider} unavailable. No token from ${program}: ${failure}. Sign in, then Reload.`
    : `${provider} unavailable. No token from ${program}.`;
}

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

export interface TokenPort {
  isSet: (settings: TokenSettings) => boolean;
  get: (settings: TokenSettings) => Promise<string | null>;
  failure: (settings: TokenSettings) => string | null;
  ran: (settings: TokenSettings) => boolean;
  refused: (settings: TokenSettings) => void;
  retry: (settings: TokenSettings) => void;
  /** Calls `listener` whenever a command's answer changes (ran, refused, retried). Returns how to stop. */
  subscribe: (listener: () => void) => () => void;
  checkProgram: (program: string) => Promise<ToolCheck>;
  locateProgram: (program: string) => Promise<ToolCheck>;
}

export async function refusingToken<T>(tokens: TokenPort, settings: TokenSettings, request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (failureOf(error) === "auth") tokens.refused(settings);
    throw error;
  }
}

const COMMAND_MAX_LENGTH = 500;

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

export const tokenProgramOf = (command: string): string | null => splitCommand(command)?.[0] ?? null;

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
