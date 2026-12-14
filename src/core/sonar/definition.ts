/** Sonar as core knows it: its names, its second detail tab and its settings. */
import type { ProviderDefinition } from "../provider-set";
import {
  DEFAULT_PROVIDER_CACHE_LIMIT,
  PROVIDER_TEXT_MAX_LENGTH,
  readHttpsUrl,
  readPollingSettings,
} from "../provider-settings";
import { definedFields, type SettingsSection } from "../settings/provider-section";
import { SONAR_BANNER } from "./banner";
import { SONAR_ANALYSIS_COPY, SONAR_ISSUES_COPY } from "./copies";
import { sonarEvents } from "./events";
import { SONAR_ID, SONAR_ISSUES_TAB } from "./id";
import type { SonarAdapters } from "./service";
import { DEFAULT_SONAR_CONFIG, type SonarProviderConfig } from "./types";
import { isOnSonarServer } from "./values";

export type SonarSettings = SonarProviderConfig & SettingsSection;

export const sonarProvider: ProviderDefinition<SonarAdapters, SonarSettings> = {
  id: SONAR_ID,
  key: "sonar",
  displayName: "Sonar",
  detailLabel: "Quality",
  category: "scan-quality",
  copies: [SONAR_ISSUES_COPY, SONAR_ANALYSIS_COPY],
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
    read: (raw, reader) =>
      definedFields({
        ...readPollingSettings(raw, reader),
        url: readHttpsUrl(reader, "url", raw.url),
        projects: reader.list("projects", raw.projects)?.flatMap((project, index) => {
          if (typeof project !== "object" || project === null || Array.isArray(project)) {
            reader.warn(`projects[${index}]`, "must be an object");
            return [];
          }
          const key = reader.text(
            `projects[${index}].key`,
            (project as Record<string, unknown>).key,
            PROVIDER_TEXT_MAX_LENGTH,
          );
          return key ? [{ key }] : [];
        }),
      }),
  },
};
