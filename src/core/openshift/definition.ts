/** OpenShift as core knows it: its names and its settings. */
import type { ProviderDefinition } from "../provider-set";
import {
  DEFAULT_PROVIDER_CACHE_LIMIT,
  PROVIDER_TEXT_MAX_LENGTH,
  type ProviderAutoRefreshSeconds,
  type ProviderCacheLimit,
  type ProviderLimit,
  readHttpsUrl,
  readPollingSettings,
} from "../provider-settings";
import { definedFields, type SettingsSection } from "../settings/provider-section";
import type { TokenFrom } from "../token";
import { OPENSHIFT_BANNER } from "./banner";
import { openShiftEvents } from "./events";
import { OPENSHIFT_EVENTS_TAB, OPENSHIFT_ID } from "./id";
import type { OpenShiftAdapters } from "./service";
import { DEFAULT_OPENSHIFT_CONFIG } from "./types";
import { isValidOpenShiftNamespace, OPENSHIFT_NAMESPACE_MAX_LENGTH } from "./validation";

export interface OpenShiftSettings extends SettingsSection {
  enabled: boolean;
  serverUrl: string;
  /** Web console, for opening resources in the browser (`o`); empty when not set. */
  consoleUrl: string;
  tokenEnvVar: string;
  /** Where the token comes from: the variable unless `command` (Menu → Providers' Token from). */
  tokenFrom?: TokenFrom;
  /** What `command` runs for the token (`gh auth token`). */
  tokenCommand?: string;
  namespaces: string[];
  commitShaAnnotation: string;
  cacheLimit: ProviderCacheLimit;
  fetchDepth: ProviderLimit;
  autoRefreshSeconds: ProviderAutoRefreshSeconds;
}

export const openShiftProvider: ProviderDefinition<OpenShiftAdapters, OpenShiftSettings> = {
  id: OPENSHIFT_ID,
  key: "openshift",
  displayName: "OpenShift",
  detailLabel: "Resources",
  category: "runtime",
  moreTabs: [{ id: OPENSHIFT_EVENTS_TAB, label: "Events" }],
  messages: OPENSHIFT_BANNER,
  storedEvents: async (adapters, app) =>
    openShiftEvents(app, await adapters.cache(DEFAULT_PROVIDER_CACHE_LIMIT).peekAll(app)),
  settings: {
    // The service's defaults (types.ts).
    defaults: DEFAULT_OPENSHIFT_CONFIG,
    read: (raw, reader) =>
      definedFields({
        ...readPollingSettings(raw, reader),
        serverUrl: readHttpsUrl(reader, "serverUrl", raw.serverUrl),
        consoleUrl: readHttpsUrl(reader, "consoleUrl", raw.consoleUrl),
        commitShaAnnotation: reader.text("commitShaAnnotation", raw.commitShaAnnotation, PROVIDER_TEXT_MAX_LENGTH),
        namespaces: reader.list("namespaces", raw.namespaces)?.flatMap((namespace, index) => {
          const field = `namespaces[${index}]`;
          const value = reader.text(field, namespace, OPENSHIFT_NAMESPACE_MAX_LENGTH);
          if (value === undefined) return [];
          if (isValidOpenShiftNamespace(value)) return [value];
          reader.warn(field, "must be a DNS-1123 label");
          return [];
        }),
      }),
    // The console's address is optional: a backfill doesn't add it.
    backfill: [
      "enabled",
      "serverUrl",
      "tokenEnvVar",
      "namespaces",
      "commitShaAnnotation",
      "cacheLimit",
      "fetchDepth",
      "autoRefreshSeconds",
    ],
  },
};
