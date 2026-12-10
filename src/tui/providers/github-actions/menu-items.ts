import type { GitHubSettings } from "../../../core/github/definition";
import { parseGitHubRemote } from "../../../core/github/host";
import type { SettingItem } from "../../hooks/menu-items-types";
import type { ProviderSetup } from "../module";
import {
  commandExplanation,
  dataSetup,
  pollingDataItems,
  providerHeaderItems,
  TOKEN_SETUP,
  type TokenChecks,
  tokenItems,
} from "../shared/menu-rows";

export function buildGitHubProviderItems(
  ghCfg: GitHubSettings,
  remoteUrl: string,
  /** The app's tokens: whether this one is set up. */
  tokens: TokenChecks,
  onChange?: (cfg: GitHubSettings) => void,
  persist?: (cfg: GitHubSettings) => void,
  lastRefresh: () => string = () => "never",
): SettingItem[] {
  const update = (changes: Partial<GitHubSettings>) => {
    const next = { ...ghCfg, ...changes };
    onChange?.(next);
    persist?.(next);
  };
  const remoteHost = parseGitHubRemote(remoteUrl)?.hostname ?? null;
  const hostAllowed = remoteHost === "github.com" || (remoteHost != null && ghCfg.trustedEnterpriseHost === remoteHost);
  const items = providerHeaderItems({
    title: "GitHub",
    enabled: ghCfg.enabled,
    setEnabled: enabled => update({ enabled }),
    lastValue: lastRefresh,
  });
  if (!ghCfg.enabled) return items;

  items.push(
    ...tokenItems({ settings: ghCfg, fallback: "GITHUB_TOKEN", tokens, save: update }),
    { kind: "info", label: "Host", get: () => remoteHost ?? "not detected", valid: () => hostAllowed },
    {
      kind: "toggle",
      label: "Allow host",
      get: () => hostAllowed,
      set: v => update({ trustedEnterpriseHost: v ? (remoteHost ?? undefined) : undefined }),
      disabled: () => remoteHost == null || remoteHost === "github.com",
    },
    ...pollingDataItems(ghCfg, update),
  );
  return items;
}

/** Its step in the guided setup: these of its rows. */
const DATA = dataSetup("GitHub", "workflow runs");
export const GITHUB_SETUP: ProviderSetup<GitHubSettings> = {
  shows: "workflow runs",
  needs: "a token",
  sections: [
    { header: TOKEN_SETUP.header, rows: TOKEN_SETUP.rows },
    { header: "Server", rows: ["Host", "Allow host"] },
    { header: DATA.header, rows: DATA.rows },
  ],
  explanations: {
    ...TOKEN_SETUP.explanations,
    ...DATA.explanations,
    Command: commandExplanation("gh auth token"),
    Host: "The server from this repository's remote. The token is only sent to github.com, unless Allow host is on.",
    "Allow host": "Sends the token to the Host above (GitHub Enterprise). Not needed for github.com.",
  },
  suggest: TOKEN_SETUP.suggest,
};
