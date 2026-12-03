/**
 * Sonar's section of Menu → Providers: the server, the token, the cache and fetch size, and the projects. A project
 * is added by searching the server (`New project`): each match is a row, Enter adds it.
 */
import { createSignal } from "solid-js";
import { bannerOrFallback } from "../../../core/banner";
import {
  cycleAutoRefreshSeconds,
  cycleProviderCacheLimit,
  cycleProviderLimit,
  PROVIDER_AUTO_REFRESH_OPTIONS,
  PROVIDER_CACHE_LIMIT_OPTIONS,
  PROVIDER_LIMIT_OPTIONS,
  PROVIDER_MS_TO_LABEL,
} from "../../../core/provider-settings";
import { SONAR_BANNER } from "../../../core/sonar/banner";
import type { SonarSettings } from "../../../core/sonar/definition";
import type { SonarAdapters } from "../../../core/sonar/service";
import type { SonarProjectMatch } from "../../../core/sonar/types";
import { isValidSonarUrl } from "../../../core/sonar/values";
import type { SettingItem } from "../../hooks/menu-items-types";
import { BUSY } from "../../utils/busy-text";
import { tokenVariableItem } from "../shared/menu-rows";

/** The last search: what was typed, and what the server found or why it couldn't. */
interface ProjectSearch {
  query: string;
  busy: boolean;
  matches: SonarProjectMatch[];
  error: string | null;
}

/** One search at a time, kept while the menu shows its rows again (a memo builds them anew). */
const [search, setSearch] = createSignal<ProjectSearch | null>(null);
let searchRun = 0;

/** Forgets the last search: the menu closed, or a project was added. */
export const clearSonarProjectSearch = () => {
  searchRun++;
  setSearch(null);
};

/** Searches the server for `query`, the newest search winning. */
function startSearch(query: string, settings: SonarSettings, adapters: SonarAdapters): void {
  const run = ++searchRun;
  const token = adapters.token(settings.tokenEnvVar);
  if (!isValidSonarUrl(settings.url)) {
    setSearch({ query, busy: false, matches: [], error: SONAR_BANNER.noUrl });
    return;
  }
  if (!token) {
    setSearch({ query, busy: false, matches: [], error: SONAR_BANNER.missingToken(settings.tokenEnvVar) });
    return;
  }
  setSearch({ query, busy: true, matches: [], error: null });
  adapters.api.searchProjects(settings.url, token, query).then(
    matches => {
      if (run === searchRun) setSearch({ query, busy: false, matches, error: null });
    },
    error => {
      if (run === searchRun)
        setSearch({
          query,
          busy: false,
          matches: [],
          error: bannerOrFallback(error, SONAR_BANNER.searchFailed, "Sonar"),
        });
    },
  );
}

export function buildSonarProviderItems(
  settings: SonarSettings,
  save: (next: SonarSettings) => void,
  adapters: SonarAdapters,
  lastRefresh: () => string = () => "never",
  tokenIsSet: (envVar: string) => boolean = () => false,
): SettingItem[] {
  const update = (changes: Partial<SonarSettings>) => save({ ...settings, ...changes });
  const items: SettingItem[] = [
    { kind: "header", label: "Sonar" },
    { kind: "toggle", label: "Enabled", get: () => settings.enabled, set: enabled => update({ enabled }) },
    { kind: "info", label: "Last refresh", get: lastRefresh },
  ];
  if (!settings.enabled) return items;

  const added = new Set(settings.projects.map(project => project.key));
  items.push(
    {
      kind: "editable",
      label: "Server",
      placeholder: "Enter server URL…",
      get: () => settings.url,
      set: value => update({ url: value.trim() }),
      valid: () => isValidSonarUrl(settings.url),
      isDraftValid: value => value.trim() === "" || isValidSonarUrl(value),
    },
    tokenVariableItem({
      current: settings.tokenEnvVar,
      fallback: "SONAR_TOKEN",
      isSet: () => tokenIsSet(settings.tokenEnvVar),
      save: tokenEnvVar => update({ tokenEnvVar }),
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
      placeholder: "Search projects…",
      get: () => "",
      set: value => {
        const query = value.trim();
        if (query) startSearch(query, settings, adapters);
      },
      valid: () => settings.projects.length > 0,
      showValidity: false,
      staySelectedOnSave: true,
    },
  );

  // The search's matches below it: Enter on one adds it.
  const found = search();
  if (found?.busy) items.push({ kind: "info", label: `Searching "${found.query}"`, get: () => BUSY.searching });
  else if (found?.error) items.push({ kind: "info", label: found.error, get: () => "" });
  else if (found && found.matches.length === 0)
    items.push({ kind: "info", label: `No project matches "${found.query}"`, get: () => "" });
  else if (found)
    items.push(
      ...found.matches.map(match => ({
        kind: "action" as const,
        label: `+ ${match.name}`,
        get: () => (added.has(match.key) ? "added" : match.key),
        disabled: () => added.has(match.key),
        run: () => {
          if (added.has(match.key)) return;
          update({ projects: [...settings.projects, { key: match.key, name: match.name }] });
          clearSonarProjectSearch();
        },
      })),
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
