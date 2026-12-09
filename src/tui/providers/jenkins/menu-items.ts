import type { JenkinsSettings } from "../../../core/jenkins/definition";
import { isValidJenkinsJobUrl } from "../../../core/jenkins/validation";
import {
  cycleAutoRefreshSeconds,
  cycleProviderCacheLimit,
  cycleProviderLimit,
  PROVIDER_AUTO_REFRESH_OPTIONS,
  PROVIDER_CACHE_LIMIT_OPTIONS,
  PROVIDER_LIMIT_OPTIONS,
  PROVIDER_MS_TO_LABEL,
} from "../../../core/provider-settings";
import type { SettingItem } from "../../hooks/menu-items-types";
import type { ProviderSetup } from "../module";
import { dataSetup, NO_TOKENS, TOKEN_SETUP, type TokenChecks, tokenItems } from "../shared/menu-rows";

export function buildJenkinsProviderItems(
  jenkinsCfg: JenkinsSettings,
  onChange?: (cfg: JenkinsSettings) => void,
  persist?: (cfg: JenkinsSettings) => void,
  lastRefresh: () => string = () => "never",
  /** The app's tokens: whether this one is set up. */
  tokens: TokenChecks = NO_TOKENS,
): SettingItem[] {
  const sameJob = (url: string) => url.trim().replace(/\/+$/, "");
  const isNewJob = (value: string) =>
    isValidJenkinsJobUrl(value.trim()) && !jenkinsCfg.jobs.some(job => sameJob(job.url) === sameJob(value));
  const items: SettingItem[] = [
    { kind: "header", label: "Jenkins" },
    {
      kind: "toggle",
      label: "Enabled",
      get: () => jenkinsCfg.enabled,
      set: v => {
        const newCfg = { ...jenkinsCfg, enabled: v };
        onChange?.(newCfg);
        persist?.(newCfg);
      },
    },
    { kind: "info", label: "Last refresh", get: lastRefresh },
  ];

  if (!jenkinsCfg.enabled) return items;

  items.push(
    {
      kind: "editable",
      label: "Username",
      placeholder: "Enter username…",
      get: () => jenkinsCfg.username ?? "",
      set: v => {
        const username = v.trim() || undefined;
        const newCfg = { ...jenkinsCfg, username };
        onChange?.(newCfg);
        persist?.(newCfg);
      },
      valid: () => !!jenkinsCfg.username?.trim(),
    },
    ...tokenItems({
      settings: jenkinsCfg,
      fallback: "JENKINS_TOKEN",
      tokens,
      save: changes => {
        const newCfg = { ...jenkinsCfg, ...changes };
        onChange?.(newCfg);
        persist?.(newCfg);
      },
    }),
    {
      kind: "cycle",
      label: "Cache count",
      options: PROVIDER_CACHE_LIMIT_OPTIONS.map(String),
      get: () => String(jenkinsCfg.cacheLimit),
      set: v => {
        const newCfg = { ...jenkinsCfg, cacheLimit: cycleProviderCacheLimit(v) };
        onChange?.(newCfg);
        persist?.(newCfg);
      },
    },
    {
      kind: "cycle",
      label: "Fetch size",
      options: PROVIDER_LIMIT_OPTIONS.map(String),
      get: () => String(jenkinsCfg.fetchDepth),
      set: v => {
        const newCfg = { ...jenkinsCfg, fetchDepth: cycleProviderLimit(v) };
        onChange?.(newCfg);
        persist?.(newCfg);
      },
    },
    {
      kind: "cycle",
      label: "Auto refresh",
      options: [...PROVIDER_AUTO_REFRESH_OPTIONS],
      get: () => PROVIDER_MS_TO_LABEL[jenkinsCfg.autoRefreshSeconds * 1000] ?? "2m",
      set: v => {
        const newCfg = { ...jenkinsCfg, autoRefreshSeconds: cycleAutoRefreshSeconds(v) };
        onChange?.(newCfg);
        persist?.(newCfg);
      },
    },
    {
      kind: "editable",
      label: "New job",
      placeholder: "Enter job address…",
      get: () => "",
      set: v => {
        const url = v.trim();
        if (!isNewJob(url)) return;
        const newCfg = { ...jenkinsCfg, jobs: [...jenkinsCfg.jobs, { url }] };
        onChange?.(newCfg);
        persist?.(newCfg);
      },
      valid: () => jenkinsCfg.jobs.length > 0,
      showValidity: false,
      // A job already in the list (same URL, ignoring a trailing slash) is an invalid draft, like a duplicate branch.
      isDraftValid: isNewJob,
      staySelectedOnSave: true,
    },
  );

  items.push(
    ...jenkinsCfg.jobs.map((job, idx) => ({
      kind: "copyable" as const,
      label: `Job #${idx + 1}`,
      get: () => job.url,
      visualPrefix: "· ",
      onForget: () => {
        const newCfg = { ...jenkinsCfg, jobs: jenkinsCfg.jobs.filter((_, jobIdx) => jobIdx !== idx) };
        onChange?.(newCfg);
        persist?.(newCfg);
      },
    })),
  );

  return items;
}

/** Its step in the guided setup: these of its rows. */
const DATA = dataSetup("Jenkins", "builds");
export const JENKINS_SETUP: ProviderSetup<JenkinsSettings> = {
  shows: "builds",
  needs: "a username, a token and a job",
  sections: [
    { header: TOKEN_SETUP.header, rows: ["Username", ...TOKEN_SETUP.rows] },
    { header: "Jobs", rows: ["New job", "Job #"] },
    { header: DATA.header, rows: DATA.rows },
  ],
  explanations: {
    ...TOKEN_SETUP.explanations,
    ...DATA.explanations,
    Username: "The Jenkins user the token belongs to.",
    "New job": "The address of a Jenkins job that builds this repository, as the browser shows it.",
    "Job #": "Builds are fetched from this job.",
  },
  suggest: {
    ...TOKEN_SETUP.suggest,
    Username: other => other.username,
    "New job": other => other.jobs?.map(job => job.url),
  },
};
