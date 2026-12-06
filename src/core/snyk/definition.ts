/** Snyk as core knows it: its names, its second detail tab and its settings. */

import type { ProviderDefinition } from "../provider-set";
import { DEFAULT_PROVIDER_CACHE_LIMIT, readProviderCacheLimit } from "../provider-settings";
import { definedFields } from "../settings/provider-section";
import { SNYK_BANNER } from "./banner";
import { snykEvents } from "./events";
import { SNYK_ID } from "./id";
import { DEFAULT_SNYK_OLD_SCAN_DAYS, SNYK_OLD_SCAN_DAYS } from "./old-scans";
import type { SnykAdapters, SnykSettings } from "./service";

const TEXT_MAX_LENGTH = 255;

export const snykProvider: ProviderDefinition<SnykAdapters, SnykSettings> = {
  id: SNYK_ID,
  key: "snyk",
  displayName: "Snyk",
  detailLabel: "Vulnerabilities",
  category: "scan-quality",
  messages: SNYK_BANNER,
  moreTabs: [{ id: "snyk-deps", label: "Dependencies" }],
  // A scan of the working tree, only when asked: never cached.
  workingTree: true,
  storedEvents: async (adapters, app) => snykEvents(app, await adapters.storedScans(app)),
  settings: {
    defaults: {
      enabled: false,
      tokenEnvVar: "SNYK_TOKEN",
      autoScanBranches: [],
      maxCachedScans: DEFAULT_PROVIDER_CACHE_LIMIT,
      oldScanAfterDays: DEFAULT_SNYK_OLD_SCAN_DAYS,
    },
    // In the section's order, so several wrong values warn in that order.
    read: (raw, reader) => {
      const enabled = reader.boolean("enabled", raw.enabled);
      const tokenEnvVar = reader.text("tokenEnvVar", raw.tokenEnvVar, TEXT_MAX_LENGTH);
      const branches = reader.list("autoScanBranches", raw.autoScanBranches);
      return definedFields({
        enabled,
        tokenEnvVar,
        autoScanBranches: branches && [
          ...new Set(
            branches.flatMap((branch, index) => {
              const value = reader.text(`autoScanBranches[${index}]`, branch, TEXT_MAX_LENGTH);
              return value === undefined ? [] : [value];
            }),
          ),
        ],
        maxCachedScans: readProviderCacheLimit(reader, "maxCachedScans", raw.maxCachedScans),
        oldScanAfterDays: reader.oneOf("oldScanAfterDays", raw.oldScanAfterDays, SNYK_OLD_SCAN_DAYS),
      });
    },
  },
};
