/** Sonar as core knows it: its names, its second detail tab and its settings. */

import type { ProviderDefinition } from "../provider-set";
import {
  DEFAULT_PROVIDER_CACHE_LIMIT,
  PROVIDER_AUTO_REFRESH_SECONDS,
  PROVIDER_LIMIT_OPTIONS,
  readProviderCacheLimit,
} from "../provider-settings";
import { definedFields, type SettingsSection } from "../settings/provider-section";
import { readTokenSource } from "../token";
import { SONAR_BANNER } from "./banner";
import { sonarEvents } from "./events";
import { SONAR_ID, SONAR_ISSUES_TAB } from "./id";
import type { SonarAdapters } from "./service";
import { DEFAULT_SONAR_CONFIG, type SonarProviderConfig } from "./types";
import { isOnSonarServer, isValidSonarUrl, SONAR_URL_MAX_LENGTH } from "./values";

const TEXT_MAX_LENGTH = 255;

export type SonarSettings = SonarProviderConfig & SettingsSection;

export const sonarProvider: ProviderDefinition<SonarAdapters, SonarSettings> = {
  id: SONAR_ID,
  key: "sonar",
  displayName: "Sonar",
  detailLabel: "Quality",
  category: "scan-quality",
  messages: SONAR_BANNER,
  moreTabs: [{ id: SONAR_ISSUES_TAB, label: "Issues" }],
  // As the view shows them: only the configured projects' analyses on the configured server.
  storedEvents: async (adapters, app, settings) => {
    const analyses = (await adapters.cache(DEFAULT_PROVIDER_CACHE_LIMIT).peekAll(app)).flatMap(entry => entry.analyses);
    if (!settings) return sonarEvents(app, analyses);
    const projects = new Set((settings.projects ?? []).map(project => project.key));
    const server = settings.url;
    return sonarEvents(
      app,
      analyses.filter(analysis => projects.has(analysis.project) && !!server && isOnSonarServer(analysis.url, server)),
    );
  },
  settings: {
    defaults: { ...DEFAULT_SONAR_CONFIG },
    // In the section's order, so several wrong values warn in that order.
    read: (raw, reader) => {
      const enabled = reader.boolean("enabled", raw.enabled);
      const rawUrl = reader.text("url", raw.url, SONAR_URL_MAX_LENGTH);
      let url = rawUrl;
      if (rawUrl !== undefined && rawUrl !== "" && !isValidSonarUrl(rawUrl)) {
        reader.warn("url", "must be a valid HTTPS URL");
        url = undefined;
      }
      const tokenEnvVar = reader.text("tokenEnvVar", raw.tokenEnvVar, TEXT_MAX_LENGTH);
      const fetchDepth = reader.oneOf("fetchDepth", raw.fetchDepth, PROVIDER_LIMIT_OPTIONS);
      const cacheLimit = readProviderCacheLimit(reader, "cacheLimit", raw.cacheLimit);
      const autoRefreshSeconds = reader.oneOf(
        "autoRefreshSeconds",
        raw.autoRefreshSeconds,
        PROVIDER_AUTO_REFRESH_SECONDS,
      );
      const projects = reader.list("projects", raw.projects)?.flatMap((project, index) => {
        if (typeof project !== "object" || project === null || Array.isArray(project)) {
          reader.warn(`projects[${index}]`, "must be an object");
          return [];
        }
        const rawProject = project as Record<string, unknown>;
        const key = reader.text(`projects[${index}].key`, rawProject.key, TEXT_MAX_LENGTH);
        return key ? [{ key }] : [];
      });
      return definedFields({
        ...readTokenSource(raw, reader),
        enabled,
        url,
        tokenEnvVar,
        fetchDepth,
        cacheLimit,
        autoRefreshSeconds,
        projects,
      });
    },
  },
};
