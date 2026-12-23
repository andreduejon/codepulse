/** Snyk as core knows it: its names, its second detail tab and its settings. */

import type { ProviderDefinition } from "../provider-set";
import { DEFAULT_PROVIDER_CACHE_LIMIT, readProviderCacheLimit } from "../provider-settings";
import { definedFields } from "../settings/provider-section";
import { readTokenSource } from "../token";
import { SNYK_BANNER } from "./banner";
import { SNYK_DEPENDENCIES_COPY, SNYK_SCAN_COPY } from "./copies";
import { snykEvents } from "./events";
import { SNYK_ID } from "./id";
import type { SnykAdapters, SnykSettings } from "./service";
import { DEFAULT_SNYK_STALE_DAYS, SNYK_STALE_DAYS } from "./stale-scans";

const TEXT_MAX_LENGTH = 255;

export const snykProvider: ProviderDefinition<SnykAdapters, SnykSettings> = {
  id: SNYK_ID,
  key: "snyk",
  displayName: "Snyk",
  detailLabel: "Vulnerabilities",
  category: "scan-quality",
  copies: [SNYK_SCAN_COPY, SNYK_DEPENDENCIES_COPY],
  messages: SNYK_BANNER,
  moreTabs: [{ id: "snyk-deps", label: "Dependencies" }],
  // A scan of the working tree, only when asked: never cached.
  workingTree: true,
  storedEvents: async (adapters, app, settings) =>
    snykEvents(app, await adapters.storedScans(app), settings?.staleAfterDays ?? DEFAULT_SNYK_STALE_DAYS),
  settings: {
    defaults: {
      enabled: false,
      tokenEnvVar: "SNYK_TOKEN",
      autoScanBranches: [],
      scanLatestTag: false,
      maxCachedScans: DEFAULT_PROVIDER_CACHE_LIMIT,
      staleAfterDays: DEFAULT_SNYK_STALE_DAYS,
      rescanStale: true,
    },
    // In the section's order, so several wrong values warn in that order.
    read: (raw, reader) => {
      const enabled = reader.boolean("enabled", raw.enabled);
      const tokenEnvVar = reader.text("tokenEnvVar", raw.tokenEnvVar, TEXT_MAX_LENGTH);
      const branches = reader.list("autoScanBranches", raw.autoScanBranches);
      return definedFields({
        ...readTokenSource(raw, reader),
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
        scanLatestTag: reader.boolean("scanLatestTag", raw.scanLatestTag),
        maxCachedScans: readProviderCacheLimit(reader, "maxCachedScans", raw.maxCachedScans),
        staleAfterDays: reader.oneOf("staleAfterDays", raw.staleAfterDays, SNYK_STALE_DAYS),
        rescanStale: reader.boolean("rescanStale", raw.rescanStale),
      });
    },
  },
};
