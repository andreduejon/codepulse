/** GitHub Actions as core knows it: its names and its settings. */

import type { ProviderDefinition } from "../provider-set";
import {
  DEFAULT_PROVIDER_CACHE_LIMIT,
  PROVIDER_AUTO_REFRESH_SECONDS,
  PROVIDER_LIMIT_OPTIONS,
  type ProviderAutoRefreshSeconds,
  type ProviderCacheLimit,
  type ProviderLimit,
  readProviderCacheLimit,
} from "../provider-settings";
import { definedFields, type SettingsSection } from "../settings/provider-section";
import type { TokenFrom } from "../token";
import { readTokenSource } from "../token";
import { GITHUB_BANNER } from "./banner";
import { githubEvents } from "./events";
import { normalizeGitHubHost } from "./host";
import { GITHUB_ID, GITHUB_PULLS_TAB } from "./id";
import type { GitHubAdapters } from "./service";
import { DEFAULT_GITHUB_CONFIG } from "./types";

const TEXT_MAX_LENGTH = 255;

export interface GitHubSettings extends SettingsSection {
  enabled: boolean;
  /** The environment variable holding the token: GITHUB_TOKEN by default. */
  tokenEnvVar: string;
  /** Where the token comes from: the variable unless `command` (Menu → Providers' Token from). */
  tokenFrom?: TokenFrom;
  /** What `command` runs for the token (`gh auth token`). */
  tokenCommand?: string;
  /** A GitHub Enterprise host this repository trusts; github.com always is. */
  trustedEnterpriseHost?: string;
  fetchDepth: ProviderLimit;
  cacheLimit: ProviderCacheLimit;
  autoRefreshSeconds: ProviderAutoRefreshSeconds;
}

export const githubProvider: ProviderDefinition<GitHubAdapters, GitHubSettings> = {
  id: GITHUB_ID,
  key: "github",
  displayName: "GitHub",
  detailLabel: "Actions",
  category: "ci",
  // Only on a commit a pull request's branch points at, like Stashes.
  moreTabs: [{ id: GITHUB_PULLS_TAB, label: "Pull requests" }],
  messages: GITHUB_BANNER,
  storedEvents: async (adapters, app) =>
    githubEvents(app, await adapters.cache(DEFAULT_PROVIDER_CACHE_LIMIT).peekAll(app)),
  settings: {
    // The service's defaults (types.ts); no host is trusted but github.com.
    defaults: { ...DEFAULT_GITHUB_CONFIG, trustedEnterpriseHost: undefined },
    // In the section's order, so several wrong values warn in that order.
    read: (raw, reader) => {
      const enabled = reader.boolean("enabled", raw.enabled);
      const tokenEnvVar = reader.text("tokenEnvVar", raw.tokenEnvVar, TEXT_MAX_LENGTH);
      const trustedEnterpriseHost = (() => {
        const value = raw.trustedEnterpriseHost;
        if (value === undefined) return undefined;
        if (typeof value !== "string") {
          reader.warn("trustedEnterpriseHost", "must be a host string");
          return undefined;
        }
        const host = normalizeGitHubHost(value);
        if (!host || host === "github.com") {
          reader.warn("trustedEnterpriseHost", "must be a valid non-github.com host");
          return undefined;
        }
        return host;
      })();
      return definedFields({
        ...readTokenSource(raw, reader),
        enabled,
        tokenEnvVar,
        trustedEnterpriseHost,
        cacheLimit: readProviderCacheLimit(reader, "cacheLimit", raw.cacheLimit),
        fetchDepth: reader.oneOf("fetchDepth", raw.fetchDepth, PROVIDER_LIMIT_OPTIONS),
        autoRefreshSeconds: reader.oneOf("autoRefreshSeconds", raw.autoRefreshSeconds, PROVIDER_AUTO_REFRESH_SECONDS),
      });
    },
  },
};
