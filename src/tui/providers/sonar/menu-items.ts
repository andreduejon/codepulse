/**
 * Sonar's section of Menu → Providers: the server, the token, the cache and fetch size, and the projects, each added
 * by its exact key (`New project`).
 */
import {
  cycleAutoRefreshSeconds,
  cycleProviderCacheLimit,
  cycleProviderLimit,
  PROVIDER_AUTO_REFRESH_OPTIONS,
  PROVIDER_CACHE_LIMIT_OPTIONS,
  PROVIDER_LIMIT_OPTIONS,
  PROVIDER_MS_TO_LABEL,
} from "../../../core/provider-settings";
import type { SonarSettings } from "../../../core/sonar/definition";
import { isValidSonarUrl } from "../../../core/sonar/values";
import type { SettingItem } from "../../hooks/menu-items-types";
import type { ProviderSetup } from "../module";
import { dataSetup, NO_TOKENS, TOKEN_SETUP, type TokenChecks, tokenItems } from "../shared/menu-rows";

export function buildSonarProviderItems(
  settings: SonarSettings,
  save: (next: SonarSettings) => void,
  lastRefresh: () => string = () => "never",
  /** The app's tokens: whether this one is set up. */
  tokens: TokenChecks = NO_TOKENS,
): SettingItem[] {
  const update = (changes: Partial<SonarSettings>) => save({ ...settings, ...changes });
  const items: SettingItem[] = [
    { kind: "header", label: "Sonar" },
    { kind: "toggle", label: "Enabled", get: () => settings.enabled, set: enabled => update({ enabled }) },
    { kind: "info", label: "Last refresh", get: lastRefresh },
  ];
  if (!settings.enabled) return items;

  /** A key not in the list yet: no spaces (Sonar's keys have none). */
  const isNewProject = (value: string) => {
    const key = value.trim();
    return !!key && !/\s/.test(key) && !settings.projects.some(project => project.key === key);
  };
  items.push(
    {
      kind: "editable",
      label: "Server",
      placeholder: "Enter server address…",
      get: () => settings.url,
      set: value => update({ url: value.trim() }),
      valid: () => isValidSonarUrl(settings.url),
      isDraftValid: value => value.trim() === "" || isValidSonarUrl(value),
    },
    ...tokenItems({
      settings: settings,
      fallback: "SONAR_TOKEN",
      tokens,
      save: changes => update(changes),
    }),
    {
      kind: "cycle",
      label: "Cache count",
      options: PROVIDER_CACHE_LIMIT_OPTIONS.map(String),
      get: () => String(settings.cacheLimit),
      set: value => update({ cacheLimit: cycleProviderCacheLimit(value) }),
    },
    {
      kind: "cycle",
      label: "Fetch size",
      options: PROVIDER_LIMIT_OPTIONS.map(String),
      get: () => String(settings.fetchDepth),
      set: value => update({ fetchDepth: cycleProviderLimit(value) }),
    },
    {
      kind: "cycle",
      label: "Auto refresh",
      options: [...PROVIDER_AUTO_REFRESH_OPTIONS],
      get: () => PROVIDER_MS_TO_LABEL[settings.autoRefreshSeconds * 1000] ?? "2m",
      set: value => update({ autoRefreshSeconds: cycleAutoRefreshSeconds(value) }),
    },
    {
      kind: "editable",
      label: "New project",
      placeholder: "Enter project key…",
      get: () => "",
      set: value => {
        if (isNewProject(value)) update({ projects: [...settings.projects, { key: value.trim() }] });
      },
      valid: () => settings.projects.length > 0,
      showValidity: false,
      // A key already in the list is an invalid draft, like a Jenkins job's URL.
      isDraftValid: isNewProject,
      staySelectedOnSave: true,
    },
  );

  items.push(
    ...settings.projects.map((project, index) => ({
      kind: "copyable" as const,
      label: `Project #${index + 1}`,
      get: () => project.key,
      visualPrefix: "· ",
      onForget: () => update({ projects: settings.projects.filter((_, other) => other !== index) }),
    })),
  );
  return items;
}

/** Its step in the guided setup: these of its rows. */
const DATA = dataSetup("Sonar", "analyses");
export const SONAR_SETUP: ProviderSetup<SonarSettings> = {
  shows: "analyses",
  needs: "a server, a token and a project",
  sections: [
    { header: "Server", rows: ["Server"] },
    { header: TOKEN_SETUP.header, rows: TOKEN_SETUP.rows },
    { header: "Projects", rows: ["New project", "Project #"] },
    { header: DATA.header, rows: DATA.rows },
  ],
  explanations: {
    ...TOKEN_SETUP.explanations,
    ...DATA.explanations,
    // Each of a project's branches has its own window of analyses.
    "Fetch size": "Fetches this many of the newest analyses for each branch.",
    Server: "The Sonar server's address: https://sonar.example.com.",
    "New project": "The key of this repository's project in Sonar, as its page there shows it.",
    "Project #": "Analyses are fetched from this project.",
  },
  suggest: {
    ...TOKEN_SETUP.suggest,
    Server: other => other.url,
    "New project": other => other.projects?.map(project => project.key),
  },
};
