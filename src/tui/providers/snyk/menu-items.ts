/** Snyk's section of Menu → Providers. */
import type { Accessor } from "solid-js";
import { cycleProviderCacheLimit, PROVIDER_CACHE_LIMIT_OPTIONS } from "../../../core/provider-settings";
import type { SnykSettings } from "../../../core/snyk/service";
import { SNYK_STALE_DAYS, snykStaleDaysLabel, snykStaleDaysOf } from "../../../core/snyk/stale-scans";
import type { SettingItem } from "../../hooks/menu-items-types";
import type { ProviderSetup } from "../module";
import { NO_TOKENS, TOKEN_SETUP, type TokenChecks, tokenItems } from "../shared/menu-rows";

export function buildSnykProviderItems(
  cfg: SnykSettings,
  branches: Accessor<{ name: string; isRemote: boolean }[]>,
  onChange?: (cfg: SnykSettings) => void,
  persist?: (cfg: SnykSettings) => void,
  lastScan: () => string = () => "never",
  /** The app's tokens: whether this one is set up. */
  tokens: TokenChecks = NO_TOKENS,
): SettingItem[] {
  const update = (next: SnykSettings) => {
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
  const items: SettingItem[] = [
    { kind: "header", label: "Snyk" },
    { kind: "toggle", label: "Enabled", get: () => cfg.enabled, set: enabled => update({ ...cfg, enabled }) },
    { kind: "info", label: "Last scan", get: lastScan },
  ];

  if (!cfg.enabled) return items;

  items.push(
    ...tokenItems({
      settings: cfg,
      fallback: "SNYK_TOKEN",
      tokens,
      save: changes => update({ ...cfg, ...changes }),
    }),
    {
      kind: "cycle",
      label: "Cache count",
      options: PROVIDER_CACHE_LIMIT_OPTIONS.map(String),
      get: () => String(cfg.maxCachedScans),
      set: value => update({ ...cfg, maxCachedScans: cycleProviderCacheLimit(value) }),
    },
    {
      kind: "cycle",
      label: "Stale after",
      options: SNYK_STALE_DAYS.map(snykStaleDaysLabel),
      get: () => snykStaleDaysLabel(cfg.staleAfterDays),
      set: value => update({ ...cfg, staleAfterDays: snykStaleDaysOf(value) }),
    },
    {
      kind: "editable",
      label: "New branch",
      placeholder: "Enter branch…",
      get: () => "",
      set: value => {
        const branch = value.trim();
        if (!isValidBranch(branch)) return;
        update({ ...cfg, autoScanBranches: [...cfg.autoScanBranches, branch] });
      },
      valid: () => cfg.autoScanBranches.length > 0,
      showValidity: false,
      isDraftValid: isValidBranch,
      staySelectedOnSave: true,
    },
    ...cfg.autoScanBranches.map((branch, idx) => ({
      kind: "copyable" as const,
      label: `Branch #${idx + 1}`,
      get: () => branch,
      visualPrefix: "· ",
      onForget: () =>
        update({ ...cfg, autoScanBranches: cfg.autoScanBranches.filter((_, branchIdx) => branchIdx !== idx) }),
    })),
  );

  return items;
}

/** Its step in the guided setup: these of its rows. */
export const SNYK_SETUP: ProviderSetup<SnykSettings> = {
  shows: "vulnerability scans",
  needs: "a token and the Snyk CLI",
  sections: [
    { header: TOKEN_SETUP.header, rows: TOKEN_SETUP.rows },
    { header: "Branches", rows: ["New branch", "Branch #"], optional: true },
    { header: "Scans", rows: ["Cache count", "Stale after"] },
  ],
  explanations: {
    ...TOKEN_SETUP.explanations,
    "New branch": "A local branch to scan. Its newest commit is scanned if it has no scan yet.",
    "Branch #": "codepulse scans the newest commit of this branch.",
    "Cache count": "Caches the scans of this many commits.",
    "Stale after": "Scans older than this get a warning. They miss vulnerabilities found since then.",
  },
  suggest: TOKEN_SETUP.suggest,
};
