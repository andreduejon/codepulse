/** Rows every provider's Menu section can use. */

import {
  cycleAutoRefreshSeconds,
  cycleProviderCacheLimit,
  cycleProviderLimit,
  PROVIDER_AUTO_REFRESH_OPTIONS,
  PROVIDER_CACHE_LIMIT_OPTIONS,
  PROVIDER_LIMIT_OPTIONS,
  PROVIDER_MS_TO_LABEL,
  type ProviderAutoRefreshSeconds,
  type ProviderCacheLimit,
  type ProviderLimit,
} from "../../../core/provider-settings";
import { splitCommand, TOKEN_FROM, type TokenFrom, type TokenPort, type TokenSettings } from "../../../core/token";
import type { SettingItem } from "../../hooks/menu-items-types";
import { listLabels } from "../../settings/list-labels";

/** Header, Enabled toggle, and Last refresh/scan info row shared by every provider section. */
export function providerHeaderItems(opts: {
  title: string;
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  lastLabel?: string;
  lastValue: () => string;
}): SettingItem[] {
  return [
    { kind: "header", label: opts.title },
    { kind: "toggle", label: "Enabled", get: () => opts.enabled, set: opts.setEnabled },
    { kind: "info", label: opts.lastLabel ?? "Last refresh", get: opts.lastValue },
  ];
}

/** Cache count, Fetch size, and Auto refresh rows shared by every polling provider. */
export function pollingDataItems(
  cfg: { cacheLimit: ProviderCacheLimit; fetchDepth: ProviderLimit; autoRefreshSeconds: ProviderAutoRefreshSeconds },
  save: (
    changes: Partial<{
      cacheLimit: ProviderCacheLimit;
      fetchDepth: ProviderLimit;
      autoRefreshSeconds: ProviderAutoRefreshSeconds;
    }>,
  ) => void,
): SettingItem[] {
  return [
    {
      kind: "cycle",
      label: "Cache count",
      options: PROVIDER_CACHE_LIMIT_OPTIONS.map(String),
      get: () => String(cfg.cacheLimit),
      set: v => save({ cacheLimit: cycleProviderCacheLimit(v) }),
    },
    {
      kind: "cycle",
      label: "Fetch size",
      options: PROVIDER_LIMIT_OPTIONS.map(String),
      get: () => String(cfg.fetchDepth),
      set: v => save({ fetchDepth: cycleProviderLimit(v) }),
    },
    {
      kind: "cycle",
      label: "Auto refresh",
      options: [...PROVIDER_AUTO_REFRESH_OPTIONS],
      get: () => PROVIDER_MS_TO_LABEL[cfg.autoRefreshSeconds * 1000] ?? "2m",
      set: v => save({ autoRefreshSeconds: cycleAutoRefreshSeconds(v) }),
    },
  ];
}

/**
 * Add-row editable + removable copyable list rows (jobs, namespaces, branches, projects), labelled from what an entry
 * is as the setup's `listSection` names it (`New job`, `Job #1`).
 */
export function listFieldItems(opts: {
  noun: string;
  placeholder: string;
  values: readonly string[];
  isDraftValid: (value: string) => boolean;
  onAdd: (value: string) => void;
  onRemove: (index: number) => void;
}): SettingItem[] {
  const { adder, entry } = listLabels(opts.noun);
  return [
    {
      kind: "editable",
      label: adder,
      placeholder: opts.placeholder,
      get: () => "",
      set: v => {
        const trimmed = v.trim();
        if (opts.isDraftValid(trimmed)) opts.onAdd(trimmed);
      },
      valid: () => opts.values.length > 0,
      showValidity: false,
      isDraftValid: opts.isDraftValid,
      staySelectedOnSave: true,
    },
    ...opts.values.map((value, idx) => ({
      kind: "copyable" as const,
      label: `${entry}${idx + 1}`,
      get: () => value,
      visualPrefix: "· ",
      onForget: () => opts.onRemove(idx),
    })),
  ];
}

/**
 * What the Menu asks of the app's tokens: whether one is set up, why a command gave none, whether it has run (no mark
 * until it has), and to run it once entered.
 */
export type TokenChecks = Pick<TokenPort, "isSet" | "failure"> &
  Partial<Pick<TokenPort, "ran">> & { check?: (settings: TokenSettings) => void };
/** No token anywhere: what a section built without the app's tokens (a test) shows. */
export const NO_TOKENS: TokenChecks = { isSet: () => false, failure: () => null };

const isValidEnvVarName = (value: string): boolean => /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);

/**
 * The `Token` row every provider shares. It holds the name of an environment variable (never the secret): the
 * draft must be a valid name, an empty value falls back to the provider's default (`GITHUB_TOKEN`, …), and the row
 * is valid once that variable is set.
 */
export function tokenVariableItem(opts: {
  current: string;
  fallback: string;
  save: (name: string) => void;
  /** Whether the variable is set (the system port answers; the menu never reads the environment itself). */
  isSet: () => boolean;
}): SettingItem {
  return {
    kind: "editable",
    label: "Token variable",
    placeholder: "Enter variable name…",
    get: () => opts.current,
    set: value => opts.save(value.trim() || opts.fallback),
    valid: () => isValidEnvVarName(opts.current) && opts.isSet(),
    isDraftValid: value => isValidEnvVarName(value.trim() || opts.fallback),
  };
}

/**
 * A provider's token rows: Token from (a variable, or a command where a company allows no personal tokens), then the
 * variable's name (Token variable) or the command (Command). Each keeps its value when the other is chosen. A command runs once
 * entered: its row has no mark until it has run, then ✓ or ✗ as it gave a token.
 */
export function tokenItems(opts: {
  settings: TokenSettings;
  /** The provider's variable when none is entered: `GITHUB_TOKEN`. */
  fallback: string;
  save: (changes: Partial<TokenSettings>) => void;
  tokens: TokenChecks;
}): SettingItem[] {
  const from: TokenFrom = opts.settings.tokenFrom ?? "variable";
  const fromRow: SettingItem = {
    kind: "cycle",
    label: "Token from",
    options: [...TOKEN_FROM],
    get: () => from,
    set: value => opts.save({ tokenFrom: value === "command" ? "command" : "variable" }),
  };
  if (from === "variable")
    return [
      fromRow,
      tokenVariableItem({
        current: opts.settings.tokenEnvVar,
        fallback: opts.fallback,
        isSet: () => opts.tokens.isSet(opts.settings),
        save: tokenEnvVar => opts.save({ tokenEnvVar }),
      }),
    ];
  return [
    fromRow,
    {
      kind: "editable",
      label: "Command",
      placeholder: "Enter command…",
      get: () => opts.settings.tokenCommand ?? "",
      // Run at once, so its mark says whether it gives a token: entering it is asking for that.
      set: value => {
        opts.save({ tokenCommand: value.trim() });
        if (value.trim()) opts.tokens.check?.({ ...opts.settings, tokenCommand: value.trim() });
      },
      // ✗ without one; no mark until it has run; then ✓ or ✗ as it gave a token.
      valid: () => {
        if (!opts.tokens.isSet(opts.settings)) return false;
        if (opts.tokens.ran && !opts.tokens.ran(opts.settings)) return null;
        return opts.tokens.failure(opts.settings) === null;
      },
      // Empty clears it.
      isDraftValid: value => !value.trim() || splitCommand(value) !== null,
      keepStart: true,
    },
  ];
}

/**
 * Cache count, Fetch size and Auto refresh in a provider's guided setup step, last: what it keeps and fetches, and how
 * often. `what` is what it fetches for a commit (builds, analyses).
 */
export const dataSetup = (name: string, what: string) =>
  ({
    header: "Data",
    rows: ["Cache count", "Fetch size", "Auto refresh"],
    explanations: {
      "Cache count": `Caches the ${what} of this many commits.`,
      "Fetch size": `Fetches ${what} for this many of the newest commits.`,
      "Auto refresh": `How often new ${what} are fetched while ${name}'s view or the Dashboard is open.`,
    },
  }) as const;

/** The Command row's explanation, with a command that prints this provider's token (`gh auth token`), or a password
 * manager's without one. The example comes first, so the banner keeps it on one line. */
export const commandExplanation = (example?: string) =>
  example
    ? `A command that prints the token, as ${example} does. The token is never saved.`
    : "A command that prints the token, a password manager's for example. The token is never saved.";

/** The token rows in a provider's guided setup step: under this header, explained, offered what others use. */
export const TOKEN_SETUP = {
  header: "Sign in",
  rows: ["Token from", "Token variable", "Command"],
  explanations: {
    "Token from": "Where the token comes from: an environment variable, or a command that prints it.",
    "Token variable":
      "The environment variable holding the token. ✓ means it is set and not empty, not that the token works.",
    Command: commandExplanation(),
  },
  suggest: {
    "Token variable": (other: Partial<TokenSettings>) => other.tokenEnvVar,
    Command: (other: Partial<TokenSettings>) => other.tokenCommand,
  },
} as const;
