/** Snyk's section of Menu → Providers. */
import type { Accessor } from "solid-js";
import { cycleProviderCacheLimit, PROVIDER_CACHE_LIMIT_OPTIONS } from "../../../core/provider-settings";
import type { SnykSettings } from "../../../core/snyk/service";
import { SNYK_STALE_DAYS, snykStaleDaysLabel, snykStaleDaysOf } from "../../../core/snyk/stale-scans";
import type { SettingItem } from "../../hooks/menu-items-types";
import { listSection, type ProviderSetup } from "../module";
import {
  listFieldItems,
  NO_TOKENS,
  providerHeaderItems,
  TOKEN_SETUP,
  type TokenChecks,
  tokenItems,
} from "../shared/menu-rows";

export function buildSnykProviderItems(
  cfg: SnykSettings,
  branches: Accessor<{ name: string; isRemote: boolean }[]>,
  onChange?: (cfg: SnykSettings) => void,
  persist?: (cfg: SnykSettings) => void,
  lastScan: () => string = () => "never",
  /** The app's tokens: whether this one is set up. */
  tokens: TokenChecks = NO_TOKENS,
): SettingItem[] {
  const update = (changes: Partial<SnykSettings>) => {
    const next = { ...cfg, ...changes };
    onChange?.(next);
    persist?.(next);
  };
  const isValidBranch = (value: string) => {
    const branch = value.trim();
    return (
      !!branch &&
      !cfg.autoScanBranches.includes(branch) &&
      branches().some(candidate => !candidate.isRemote && candidate.name === branch)
    );
  };
  const items = providerHeaderItems({
    title: "Snyk",
    enabled: cfg.enabled,
    setEnabled: enabled => update({ enabled }),
    lastLabel: "Last scan",
    lastValue: lastScan,
  });
  if (!cfg.enabled) return items;

  items.push(
    ...tokenItems({ settings: cfg, fallback: "SNYK_TOKEN", tokens, save: update }),
    {
      kind: "cycle",
      label: "Cache count",
      options: PROVIDER_CACHE_LIMIT_OPTIONS.map(String),
      get: () => String(cfg.maxCachedScans),
      set: value => update({ maxCachedScans: cycleProviderCacheLimit(value) }),
    },
    {
      kind: "cycle",
      label: "Stale after",
      options: SNYK_STALE_DAYS.map(snykStaleDaysLabel),
      get: () => snykStaleDaysLabel(cfg.staleAfterDays),
      set: value => update({ staleAfterDays: snykStaleDaysOf(value) }),
    },
    { kind: "toggle", label: "Rescan stale", get: () => cfg.rescanStale, set: rescanStale => update({ rescanStale }) },
    {
      kind: "toggle",
      label: "Latest tag",
      get: () => cfg.scanLatestTag,
      set: scanLatestTag => update({ scanLatestTag }),
    },
    ...listFieldItems({
      noun: "branch",
      placeholder: "Enter branch…",
      values: cfg.autoScanBranches,
      isDraftValid: isValidBranch,
      onAdd: branch => update({ autoScanBranches: [...cfg.autoScanBranches, branch] }),
      onRemove: idx => update({ autoScanBranches: cfg.autoScanBranches.filter((_, i) => i !== idx) }),
    }),
  );
  return items;
}

/** Its step in the guided setup: these of its rows. */
export const SNYK_SETUP: ProviderSetup<SnykSettings> = {
  shows: "vulnerability scans",
  needs: "a token and the Snyk CLI",
  sections: [
    { header: TOKEN_SETUP.header, rows: TOKEN_SETUP.rows },
    listSection("Branches", "branch", { optional: true }),
    { header: "Scans", rows: ["Cache count", "Stale after", "Rescan stale", "Latest tag"] },
  ],
  explanations: {
    ...TOKEN_SETUP.explanations,
    "New branch": "A local branch to scan. Its newest commit is scanned if it has no scan yet.",
    "Branch #": "codepulse scans the newest commit of this branch.",
    "Cache count": "Caches the scans of this many commits.",
    "Stale after": "Scans older than this get a warning. They miss vulnerabilities found since then.",
    "Rescan stale":
      "Stale branch scans rerun on open or reload. Each snyk test run can count towards your Snyk allowance.",
    "Latest tag": "Also scans the newest tag on each branch set to scan. Often it is what runs in production.",
  },
  suggest: TOKEN_SETUP.suggest,
};
