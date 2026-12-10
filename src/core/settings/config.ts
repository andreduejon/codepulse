/** The settings of a repository: their shape, defaults, how the settings file is read and checked, and what the app opens with. */
import {
  DASHBOARD_MODES,
  DASHBOARD_WINDOW_DAYS,
  type DashboardMode,
  type DashboardWindowDays,
  DEFAULT_DASHBOARD_SETTINGS,
} from "../dashboard-settings";
import { type DebugLog, debugLog } from "../debug-events";
import type { ProviderView } from "../provider-model";
import type { ProviderDefinition } from "../provider-set";
import { isRecord } from "../schema";
import { missingSettings, type SettingsOwner, type SettingsSection, sectionReader } from "./provider-section";

type Providers = readonly ProviderDefinition[];

export const GENERAL_TEXT_MAX_LENGTH = 255;
export const REPO_METADATA_MAX_LENGTH = 64;
export const DEFAULT_TOOLTIP_DELAY_MS = 500;
export const DEFAULT_THEME = "codepulse-original";
export const DEFAULT_MAX_COUNT = 200;
export const DEFAULT_AUTO_REFRESH_INTERVAL = 30000;
export const DEFAULT_AUTO_FETCH_INTERVAL = 0;

export type ProviderSection = SettingsSection & { readonly [field: string]: unknown };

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
  autoRefreshSeconds?: number;
  autoFetchSeconds?: number;
  startView?: ProviderView;
  autoFastForward?: boolean;
  tooltips?: boolean;
  tooltipDelayMs?: number;
  dashboard?: {
    enabled?: boolean;
    windowDays?: DashboardWindowDays;
    mode?: DashboardMode;
  };
  providers?: Partial<Record<string, ProviderSection>>;
}

export function defaultConfig(
  providers: Providers = [],
): Required<Omit<CodepulseConfig, "branch" | "group" | "appName">> {
  return {
    theme: DEFAULT_THEME,
    pageSize: DEFAULT_MAX_COUNT,
    showAllBranches: true,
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

export interface AppOptions {
  repoPath: string;
  branch: string | undefined;
  all: boolean;
  maxCount: number;
  themeName: string;
  autoRefreshInterval: number;
  autoFetchInterval: number;
}

export interface ConfigInfo {
  globalPath: string;
  globalExists: boolean;
  hasRepoOverrides: boolean;
  warnings: string[];
}

export interface KnownRepoInfo {
  path: string;
  group?: string;
  appName?: string;
}

export function reportConfigWarnings(warnings: readonly string[], log: DebugLog = debugLog): void {
  for (const warning of warnings) log.addOnce({ source: "error", status: "warning", message: warning });
}

const SCALAR_KEYS = [
  "theme",
  "pageSize",
  "branch",
  "showAllBranches",
  "autoRefreshSeconds",
  "autoFetchSeconds",
  "startView",
  "autoFastForward",
  "tooltips",
  "tooltipDelayMs",
] as const;

const BACKFILL_KEYS = ["theme", "pageSize", "showAllBranches", "autoRefreshSeconds", "autoFetchSeconds"] as const;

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

export function startViewFor(config: CodepulseConfig, providers: Providers): ProviderView {
  const view = config.startView ?? "git";
  if (view === "dashboard") return config.dashboard?.enabled === false ? "git" : view;
  const provider = providers.find(candidate => candidate.id === view);
  return provider && config.providers?.[provider.key]?.enabled === true ? view : "git";
}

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
    const existingProviders = isRecord(target.providers) ? { ...target.providers } : {};
    for (const [key, section] of Object.entries(config.providers)) {
      if (section === undefined) continue;
      const existing = isRecord(existingProviders[key]) ? { ...existingProviders[key] } : {};
      for (const [field, value] of Object.entries(section)) {
        if (value === null) delete existing[field];
        else if (value !== undefined) existing[field] = value;
      }
      existingProviders[key] = existing;
    }
    target.providers = existingProviders;
  }
}

const reposOf = (document: Record<string, unknown>): Record<string, unknown> | null =>
  isRecord(document.repos) ? document.repos : null;

export function hasRepoSettings(document: Record<string, unknown>, repoKey: string): boolean {
  const repos = reposOf(document);
  return !!repos && repoKey in repos;
}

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

export function knownReposIn(document: Record<string, unknown>, source: string, warnings: string[]): KnownRepoInfo[] {
  return Object.entries(reposOf(document) ?? {}).map(([path, entry]) => {
    if (!isRecord(entry)) return { path };
    const config = validateConfig(entry, `${source} [repos]`, warnings, []);
    return {
      path,
      ...(config.group === undefined ? {} : { group: config.group }),
      ...(config.appName === undefined ? {} : { appName: config.appName }),
    };
  });
}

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

export function missingDefaults(existing: CodepulseConfig, providers: Providers): CodepulseConfig | null {
  const defaults = defaultConfig();
  const missing: CodepulseConfig = {};
  for (const key of BACKFILL_KEYS) {
    if (existing[key] === undefined) (missing as Record<string, unknown>)[key] = defaults[key];
  }
  for (const provider of providers) {
    const section = missingSettings(provider.settings, existing.providers?.[provider.key]);
    if (section) missing.providers = { ...missing.providers, [provider.key]: section as ProviderSection };
  }
  return Object.keys(missing).length > 0 ? missing : null;
}
