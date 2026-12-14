/** Jenkins as core knows it: its names and its settings. */
import type { ProviderDefinition } from "../provider-set";
import {
  DEFAULT_PROVIDER_CACHE_LIMIT,
  PROVIDER_LIMIT_OPTIONS,
  PROVIDER_TEXT_MAX_LENGTH,
  type ProviderAutoRefreshSeconds,
  type ProviderCacheLimit,
  type ProviderLimit,
  readHttpsUrl,
  readPollingSettings,
} from "../provider-settings";
import { definedFields, type SettingsSection } from "../settings/provider-section";
import type { TokenFrom } from "../token";
import { JENKINS_BANNER } from "./banner";
import { JENKINS_BUILD_COPY } from "./copies";
import { jenkinsEvents } from "./events";
import { JENKINS_ID } from "./id";
import type { JenkinsAdapters } from "./service";
import { DEFAULT_JENKINS_CONFIG, isConfiguredJob, type JenkinsJobConfig } from "./types";

export interface JenkinsSettings extends SettingsSection {
  enabled: boolean;
  username?: string;
  tokenEnvVar: string;
  /** Where the token comes from: the variable unless `command` (Menu → Providers' Token from). */
  tokenFrom?: TokenFrom;
  /** What `command` runs for the token (`gh auth token`). */
  tokenCommand?: string;
  /** @deprecated Prefer fetchDepth. Still read as its fallback. */
  graphBuildLimit?: ProviderLimit;
  fetchDepth: ProviderLimit;
  cacheLimit: ProviderCacheLimit;
  autoRefreshSeconds: ProviderAutoRefreshSeconds;
  jobs: JenkinsJobConfig[];
}

export const jenkinsProvider: ProviderDefinition<JenkinsAdapters, JenkinsSettings> = {
  id: JENKINS_ID,
  key: "jenkins",
  displayName: "Jenkins",
  detailLabel: "Builds",
  category: "ci",
  copies: [JENKINS_BUILD_COPY],
  messages: JENKINS_BANNER,
  // As the view shows them: a job no longer configured takes its builds along.
  storedEvents: async (adapters, app, settings) => {
    const entries = await adapters.cache(DEFAULT_PROVIDER_CACHE_LIMIT).peekAll(app);
    const jobs = settings?.jobs;
    if (!jobs) return jenkinsEvents(app, entries);
    return jenkinsEvents(
      app,
      entries.map(entry => ({ ...entry, runs: entry.runs.filter(run => isConfiguredJob(run.jobUrl, jobs)) })),
    );
  },
  settings: {
    // The service's defaults (types.ts); graphBuildLimit is read only as fetchDepth's fallback, never written.
    defaults: { ...DEFAULT_JENKINS_CONFIG, username: undefined, graphBuildLimit: undefined },
    read: (raw, reader) => {
      const polling = readPollingSettings(raw, reader);
      const username = reader.text("username", raw.username, PROVIDER_TEXT_MAX_LENGTH);
      const graphBuildLimit = reader.oneOf("graphBuildLimit", raw.graphBuildLimit, PROVIDER_LIMIT_OPTIONS);
      const jobs = reader.list("jobs", raw.jobs)?.flatMap((job, index) => {
        if (typeof job !== "object" || job === null || Array.isArray(job)) {
          reader.warn(`jobs[${index}]`, "must be an object");
          return [];
        }
        const rawJob = job as Record<string, unknown>;
        const url = readHttpsUrl(reader, `jobs[${index}].url`, rawJob.url);
        if (url === undefined) return [];
        const label = reader.text(`jobs[${index}].label`, rawJob.label, PROVIDER_TEXT_MAX_LENGTH);
        return [{ url, ...(label === undefined ? {} : { label }) }];
      });
      return definedFields({
        ...polling,
        username,
        graphBuildLimit,
        fetchDepth: polling.fetchDepth ?? graphBuildLimit,
        jobs,
      });
    },
    // A section with only the older graphBuildLimit keeps it as its fetch depth.
    missing: (existing, defaults) => {
      const fetchDepth = existing.fetchDepth ?? existing.graphBuildLimit;
      if (
        existing.enabled !== undefined &&
        existing.tokenEnvVar !== undefined &&
        fetchDepth !== undefined &&
        existing.cacheLimit !== undefined &&
        existing.autoRefreshSeconds !== undefined &&
        existing.jobs !== undefined
      )
        return null;
      return {
        ...(existing.enabled === undefined ? { enabled: defaults.enabled } : {}),
        ...(existing.tokenEnvVar === undefined ? { tokenEnvVar: defaults.tokenEnvVar } : {}),
        ...(existing.fetchDepth === undefined ? { fetchDepth: fetchDepth ?? defaults.fetchDepth } : {}),
        ...(existing.cacheLimit === undefined ? { cacheLimit: defaults.cacheLimit } : {}),
        ...(existing.autoRefreshSeconds === undefined ? { autoRefreshSeconds: defaults.autoRefreshSeconds } : {}),
        ...(existing.jobs === undefined ? { jobs: defaults.jobs } : {}),
      };
    },
  },
};
