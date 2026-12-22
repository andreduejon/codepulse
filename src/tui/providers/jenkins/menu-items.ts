import type { JenkinsSettings } from "../../../core/jenkins/definition";
import { jenkinsJobPath } from "../../../core/jenkins/job-list";
import { isValidJenkinsJobUrl } from "../../../core/jenkins/validation";
import type { SettingItem } from "../../hooks/menu-items-types";
import { listSection, type ProviderSetup } from "../module";
import {
  dataSetup,
  listFieldItems,
  NO_TOKENS,
  pollingDataItems,
  providerHeaderItems,
  TOKEN_SETUP,
  type TokenChecks,
  tokenItems,
} from "../shared/menu-rows";

export function buildJenkinsProviderItems(
  jenkinsCfg: JenkinsSettings,
  onChange?: (cfg: JenkinsSettings) => void,
  persist?: (cfg: JenkinsSettings) => void,
  lastRefresh: () => string = () => "never",
  /** The app's tokens: whether this one is set up. */
  tokens: TokenChecks = NO_TOKENS,
): SettingItem[] {
  const update = (changes: Partial<JenkinsSettings>) => {
    const next = { ...jenkinsCfg, ...changes };
    onChange?.(next);
    persist?.(next);
  };
  const sameJob = (url: string) => url.trim().replace(/\/+$/, "");
  const isNewJob = (value: string) =>
    isValidJenkinsJobUrl(value.trim()) && !jenkinsCfg.jobs.some(job => sameJob(job.url) === sameJob(value));
  const items = providerHeaderItems({
    title: "Jenkins",
    enabled: jenkinsCfg.enabled,
    setEnabled: enabled => update({ enabled }),
    lastValue: lastRefresh,
  });
  if (!jenkinsCfg.enabled) return items;

  items.push(
    {
      kind: "editable",
      label: "Username",
      placeholder: "Enter username…",
      get: () => jenkinsCfg.username ?? "",
      set: v => update({ username: v.trim() || undefined }),
      valid: () => !!jenkinsCfg.username?.trim(),
    },
    ...tokenItems({ settings: jenkinsCfg, fallback: "JENKINS_TOKEN", tokens, save: update }),
    ...pollingDataItems(jenkinsCfg, update),
    ...listFieldItems({
      noun: "job",
      placeholder: "Enter job address…",
      values: jenkinsCfg.jobs.map(job => job.url),
      // A job already in the list (same URL, ignoring a trailing slash) is an invalid draft, like a duplicate branch.
      isDraftValid: isNewJob,
      onAdd: url => update({ jobs: [...jenkinsCfg.jobs, { url }] }),
      onRemove: idx => update({ jobs: jenkinsCfg.jobs.filter((_, i) => i !== idx) }),
    }),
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
    listSection("Jobs", "job"),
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
  labels: {
    "New job": jenkinsJobPath,
  },
};
