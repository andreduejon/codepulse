/** The settings of a repository: their shape, defaults, how the settings file is read and checked, and what the app opens with. */

import { PROMPT_ONLY_KEYS } from "../copy-prompts";
import {
  DASHBOARD_MODES,
  DASHBOARD_WINDOW_DAYS,
  type DashboardMode,
  type DashboardWindowDays,
  DEFAULT_DASHBOARD_SETTINGS,
} from "../dashboard-settings";
import { type DebugLog, debugLog } from "../debug-events";
import { samePath } from "../paths";
import type { ProviderView } from "../provider-model";
import type { ProviderDefinition } from "../provider-set";
import { isRecord } from "../schema";
import {
  ListChange,
  missingSettings,
  type SettingsOwner,
  type SettingsSection,
  sectionReader,
} from "./provider-section";

/** The providers whose sections the settings hold: their definitions, from the app's provider set. */
type Providers = readonly ProviderDefinition[];

export const GENERAL_TEXT_MAX_LENGTH = 255;
export const REPO_METADATA_MAX_LENGTH = 64;
/** How long (ms) the mouse rests on a badge before its tooltip opens, unless the config says otherwise. */
export const DEFAULT_TOOLTIP_DELAY_MS = 500;
/** The theme a new setup starts with: codepulse's own. */
export const DEFAULT_THEME = "codepulse-original";
/** Default number of commits to load when repo config does not override page size. */
export const DEFAULT_MAX_COUNT = 200;
export const DEFAULT_AUTO_REFRESH_INTERVAL = 30000;
export const DEFAULT_AUTO_FETCH_INTERVAL = 0;

/** A provider's section as the settings hold it: what else is in it is its provider's definition's. */
export type ProviderSection = SettingsSection & { readonly [field: string]: unknown };

/** A provider's section, typed by its definition; undefined when the settings have none. */
export function providerSettings<Settings extends SettingsSection>(
  config: CodepulseConfig,
  definition: Pick<SettingsOwner<Settings>, "key">,
): Partial<Settings> | undefined {
  return config.providers?.[definition.key] as Partial<Settings> | undefined;
}

export interface CodepulseConfig {
  group?: string;
  appName?: string;
  theme?: string;
  pageSize?: number;
  branch?: string;
  showAllBranches?: boolean;
  /** A commit that starts several branches draws its block on each of their rows, a tall bar. Off by default. */
  tallCommitBlocks?: boolean;
  /** Auto-refresh interval in seconds. 0 = off. */
  autoRefreshSeconds?: number;
  /** Auto-fetch interval in seconds. 0 = off. */
  autoFetchSeconds?: number;
  /** The view codepulse opens in: Git by default, the dashboard or a provider that is turned on. */
  startView?: ProviderView;
  /** `f` and Auto fetch also fast-forward the branches that are only behind their remote branch. Off by default. */
  autoFastForward?: boolean;
  /** A badge whose text is cut or that counts hidden ones shows the rest under the mouse. On by default. */
  tooltips?: boolean;
  /** How long (ms) the mouse rests on a badge before its tooltip opens; 0 opens it at once. 500 by default. */
  tooltipDelayMs?: number;
  /** The dashboard: whether it shows (on by default), how many days back it reads, and its mode. */
  dashboard?: {
    enabled?: boolean;
    windowDays?: DashboardWindowDays;
    mode?: DashboardMode;
  };
  /**
   * Each provider's section by its key (`github`, `jenkins`): what a section holds is its provider's definition's
   * (core/<provider>/definition.ts). Read one typed with providerSettings.
   */
  providers?: Partial<Record<string, ProviderSection>>;
}

/** Return the built-in default config (all fields populated): each provider's section from its definition. */
export function defaultConfig(
  providers: Providers = [],
): Required<Omit<CodepulseConfig, "branch" | "group" | "appName">> {
  return {
    theme: DEFAULT_THEME,
    pageSize: DEFAULT_MAX_COUNT,
    showAllBranches: true,
    tallCommitBlocks: false,
    autoRefreshSeconds: DEFAULT_AUTO_REFRESH_INTERVAL / 1000,
    autoFetchSeconds: DEFAULT_AUTO_FETCH_INTERVAL / 1000,
    startView: "git",
    autoFastForward: false,
    tooltips: true,
    tooltipDelayMs: DEFAULT_TOOLTIP_DELAY_MS,
    dashboard: { ...DEFAULT_DASHBOARD_SETTINGS },
    providers: Object.fromEntries(
      providers.map(provider => [provider.key, { ...provider.settings.defaults } as ProviderSection]),
    ),
  };
}

/** Resolved options ready for the app (all fields required). */
export interface AppOptions {
  repoPath: string;
  branch: string | undefined;
  all: boolean;
  maxCount: number;
  themeName: string;
  autoRefreshInterval: number;
  autoFetchInterval: number;
}

/** Information about the global config file and repo-specific overrides. */
export interface ConfigInfo {
  /** Absolute path to the global config file. */
  globalPath: string;
  /** Whether the global config file exists on disk. */
  globalExists: boolean;
  /** Whether the current repo has specific overrides in the config. */
  hasRepoOverrides: boolean;
  /** Non-fatal warnings encountered while reading/validating the config. */
  warnings: string[];
}

export interface KnownRepoInfo {
  path: string;
  group?: string;
  appName?: string;
}

/** Puts the config's warnings (a value it ignores, and why) in Debug, each once per run. */
export function reportConfigWarnings(warnings: readonly string[], log: DebugLog = debugLog): void {
  for (const warning of warnings) log.addOnce({ source: "error", status: "warning", message: warning });
}

const SCALAR_KEYS = [
  "theme",
  "pageSize",
  "branch",
  "showAllBranches",
  "tallCommitBlocks",
  "autoRefreshSeconds",
  "autoFetchSeconds",
  "startView",
  "autoFastForward",
  "tooltips",
  "tooltipDelayMs",
] as const;

const BACKFILL_KEYS = ["theme", "pageSize", "showAllBranches", "autoRefreshSeconds", "autoFetchSeconds"] as const;

/**
 * Validate and sanitize a raw config object. Unknown keys are silently ignored.
 * Invalid values for known keys produce a warning in the provided array.
 */
export function validateConfig(
  raw: Record<string, unknown>,
  path: string,
  warnings: string[],
  providers: Providers,
): CodepulseConfig {
  const config: CodepulseConfig = {};
  const warn = (field: string, msg: string) => warnings.push(`${path}: "${field}" ${msg}, ignoring`);
  const parseText = (field: string, value: unknown, max: number): string | undefined => {
    if (value === undefined) return undefined;
    if (typeof value !== "string") {
      warn(field, "must be a string");
      return undefined;
    }
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (trimmed.length > max) {
      warn(field, `must be at most ${max} characters`);
      return undefined;
    }
    return trimmed;
  };
  const check = <K extends keyof CodepulseConfig>(field: K, ok: (v: unknown) => boolean, msg: string) => {
    const v = raw[field];
    if (v === undefined) return;
    if (ok(v)) (config as Record<string, unknown>)[field] = v;
    else warn(field, msg);
  };

  for (const [field, max] of [
    ["group", REPO_METADATA_MAX_LENGTH],
    ["appName", REPO_METADATA_MAX_LENGTH],
    ["theme", GENERAL_TEXT_MAX_LENGTH],
    ["branch", GENERAL_TEXT_MAX_LENGTH],
  ] as const) {
    const value = parseText(field, raw[field], max);
    if (value !== undefined) config[field] = value;
  }

  check("pageSize", v => typeof v === "number" && Number.isInteger(v) && v >= 1, "must be a positive integer");
  check("showAllBranches", v => typeof v === "boolean", "must be a boolean");
  check("autoRefreshSeconds", v => typeof v === "number" && v >= 0, "must be a non-negative number");
  check("autoFetchSeconds", v => typeof v === "number" && v >= 0, "must be a non-negative number");

  if (raw.providers !== undefined) {
    if (isRecord(raw.providers)) {
      config.providers = {};
      for (const provider of providers) {
        const section = raw.providers[provider.key];
        if (!isRecord(section)) continue;
        config.providers[provider.key] = provider.settings.read(
          section,
          sectionReader(path, provider.key, warnings),
        ) as ProviderSection;
      }
    } else warn("providers", "must be an object");
  }

  check("autoFastForward", v => typeof v === "boolean", "must be a boolean");
  check("tallCommitBlocks", v => typeof v === "boolean", "must be a boolean");
  check("tooltips", v => typeof v === "boolean", "must be a boolean");
  check("tooltipDelayMs", v => typeof v === "number" && Number.isFinite(v) && v >= 0, "must be a non-negative number");

  if (raw.startView !== undefined) {
    const views = ["dashboard", "git", ...providers.map(p => p.id)];
    if (typeof raw.startView === "string" && views.includes(raw.startView)) config.startView = raw.startView;
    else warn("startView", `must be one of ${views.join(", ")}`);
  }

  if (raw.dashboard !== undefined) {
    if (isRecord(raw.dashboard)) {
      const d = raw.dashboard;
      config.dashboard = {};
      if (d.enabled !== undefined) {
        if (typeof d.enabled === "boolean") config.dashboard.enabled = d.enabled;
        else warn("dashboard.enabled", "must be a boolean");
      }
      if (d.windowDays !== undefined) {
        if ((DASHBOARD_WINDOW_DAYS as readonly unknown[]).includes(d.windowDays))
          config.dashboard.windowDays = d.windowDays as DashboardWindowDays;
        else warn("dashboard.windowDays", `must be one of ${DASHBOARD_WINDOW_DAYS.join(", ")}`);
      }
      if (d.mode !== undefined) {
        if ((DASHBOARD_MODES as readonly unknown[]).includes(d.mode)) config.dashboard.mode = d.mode as DashboardMode;
        else warn("dashboard.mode", `must be one of ${DASHBOARD_MODES.join(", ")}`);
      }
    } else warn("dashboard", "must be an object");
  }

  return config;
}

/** The view a repository opens in: its `startView` while that provider is turned on, else Git. */
export function startViewFor(config: CodepulseConfig, providers: Providers): ProviderView {
  const view = config.startView ?? "git";
  if (view === "dashboard") return config.dashboard?.enabled === false ? "git" : view;
  const provider = providers.find(candidate => candidate.id === view);
  return provider && config.providers?.[provider.key]?.enabled === true ? view : "git";
}

/**
 * Merge config file values with CLI options.
 * Priority: CLI (explicit) > config file > built-in defaults.
 */
export function mergeOptions(cli: { repoPath: string }, config: CodepulseConfig): AppOptions {
  const defaults = defaultConfig();
  const branch = config.branch;
  return {
    repoPath: cli.repoPath,
    branch,
    all: branch === undefined ? (config.showAllBranches ?? true) : false,
    maxCount: config.pageSize ?? defaults.pageSize,
    themeName: config.theme ?? defaults.theme,
    autoRefreshInterval: (config.autoRefreshSeconds ?? defaults.autoRefreshSeconds) * 1000,
    autoFetchInterval: (config.autoFetchSeconds ?? defaults.autoFetchSeconds) * 1000,
  };
}

/** Apply defined CodepulseConfig fields to a target object. An empty group or app name removes it. */
export function applyConfigFields(target: Record<string, unknown>, config: CodepulseConfig): void {
  for (const key of ["group", "appName"] as const) {
    if (config[key] === "") delete target[key];
    else if (config[key] !== undefined) target[key] = config[key];
  }
  for (const key of SCALAR_KEYS) {
    if (config[key] !== undefined) target[key] = config[key];
  }
  if (config.dashboard !== undefined) {
    const { knotMinutes: _retired, ...existing } = isRecord(target.dashboard) ? target.dashboard : {};
    target.dashboard = {
      ...existing,
      ...(config.dashboard.enabled !== undefined ? { enabled: config.dashboard.enabled } : {}),
      ...(config.dashboard.windowDays !== undefined ? { windowDays: config.dashboard.windowDays } : {}),
      ...(config.dashboard.mode !== undefined ? { mode: config.dashboard.mode } : {}),
    };
  }
  if (config.providers !== undefined) {
    // Each provider's fields go into its section, keeping the other providers and the fields not given (or given as
    // undefined); only a field given as null, cleared in the Menu, is removed (Allow host turned off).
    const existingProviders = isRecord(target.providers) ? { ...target.providers } : {};
    for (const [key, section] of Object.entries(config.providers)) {
      if (section === undefined) continue;
      const existing = isRecord(existingProviders[key]) ? { ...existingProviders[key] } : {};
      for (const [field, value] of Object.entries(section)) {
        if (value === null) delete existing[field];
        else if (value instanceof ListChange) existing[field] = value.applyTo(existing[field]);
        else if (value !== undefined) existing[field] = value;
      }
      existingProviders[key] = existing;
    }
    target.providers = existingProviders;
  }
}

/** The settings document's repositories, or none. */
const reposOf = (document: Record<string, unknown>): Record<string, unknown> | null =>
  isRecord(document.repos) ? document.repos : null;

/**
 * The key `repos` keeps a repository's settings under: its path itself, else a key naming the same folder the way the
 * platform compares paths (on Windows `C:\Code\Shop` opened as `c:\code\shop`), so one repository keeps one entry.
 */
export function repoKeyIn(document: Record<string, unknown>, repoPath: string, windows: boolean): string {
  const repos = reposOf(document);
  if (!repos || Object.hasOwn(repos, repoPath)) return repoPath;
  return Object.keys(repos).find(key => samePath(key, repoPath, windows)) ?? repoPath;
}

/** Whether the document holds settings for a repository (by its absolute path). */
export function hasRepoSettings(document: Record<string, unknown>, repoKey: string): boolean {
  const repos = reposOf(document);
  return !!repos && repoKey in repos && !promptsOnly(repos[repoKey]);
}

/**
 * A repository's entry holding only its prompts (Menu → Prompts' Scope, set before the guided setup's Save): it isn't
 * a repository with settings, so the setup still opens and the project list doesn't show it.
 */
const promptsOnly = (entry: unknown): boolean =>
  isRecord(entry) && Object.keys(entry).length > 0 && Object.keys(entry).every(key => PROMPT_ONLY_KEYS.includes(key));

/** A repository's settings from the document, checked: what is wrong is left out and named in `warnings`. */
export function repoSettingsIn(
  document: Record<string, unknown>,
  repoKey: string,
  source: string,
  warnings: string[],
  providers: Providers,
): CodepulseConfig {
  const entry = reposOf(document)?.[repoKey];
  return isRecord(entry) ? validateConfig(entry, `${source} [repos]`, warnings, providers) : {};
}

/** Every repository the document holds, with its group and app name. */
export function knownReposIn(document: Record<string, unknown>, source: string, warnings: string[]): KnownRepoInfo[] {
  return Object.entries(reposOf(document) ?? {}).flatMap(([path, entry]) => {
    if (promptsOnly(entry)) return [];
    if (!isRecord(entry)) return { path };
    // Only the group and the app name: no provider's section is read.
    const config = validateConfig(entry, `${source} [repos]`, warnings, []);
    return {
      path,
      ...(config.group === undefined ? {} : { group: config.group }),
      ...(config.appName === undefined ? {} : { appName: config.appName }),
    };
  });
}

/** The document with a repository's settings changed: the fields `config` sets, the rest as they were. */
export function withRepoSettings(
  document: Record<string, unknown>,
  repoKey: string,
  config: CodepulseConfig,
): Record<string, unknown> {
  const repos = { ...(reposOf(document) ?? {}) };
  const entry: Record<string, unknown> = isRecord(repos[repoKey]) ? { ...(repos[repoKey] as object) } : {};
  applyConfigFields(entry, config);
  repos[repoKey] = entry;
  return { ...document, repos };
}

/** The document without a repository's settings (and without `repos` when it was the last). */
export function withoutRepoSettings(document: Record<string, unknown>, repoKey: string): Record<string, unknown> {
  const repos = reposOf(document);
  if (!repos) return document;
  const next = { ...repos };
  delete next[repoKey];
  const result = { ...document };
  if (Object.keys(next).length === 0) delete result.repos;
  else result.repos = next;
  return result;
}

/**
 * The settings a repository lacks, from the defaults: what to write so the file shows every setting. Never a value
 * the repository already has, nor one its entry in the file (`written`) holds that the app refused: that stays for its
 * owner to correct, as its warning says. Null when nothing is missing.
 */
export function missingDefaults(
  existing: CodepulseConfig,
  providers: Providers,
  written: Record<string, unknown> = {},
): CodepulseConfig | null {
  const defaults = defaultConfig();
  // Build a partial config containing only the fields missing from the existing entry
  const missing: CodepulseConfig = {};
  for (const key of BACKFILL_KEYS) {
    if (existing[key] === undefined && written[key] === undefined)
      (missing as Record<string, unknown>)[key] = defaults[key];
  }
  for (const provider of providers) {
    // A section, or `providers`, the file has that is no object keeps all of its fields.
    const writtenSection = isRecord(written.providers) ? written.providers[provider.key] : written.providers;
    const lacking = Object.entries(missingSettings(provider.settings, existing.providers?.[provider.key]) ?? {}).filter(
      ([field]) => (isRecord(writtenSection) ? writtenSection[field] : writtenSection) === undefined,
    );
    if (lacking.length > 0)
      missing.providers = { ...missing.providers, [provider.key]: Object.fromEntries(lacking) as ProviderSection };
  }
  return Object.keys(missing).length > 0 ? missing : null;
}

/** A repository's entry as the document holds it, unchecked: none, empty. */
export function repoEntryIn(document: Record<string, unknown>, repoKey: string): Record<string, unknown> {
  const entry = reposOf(document)?.[repoKey];
  return isRecord(entry) ? entry : {};
}
