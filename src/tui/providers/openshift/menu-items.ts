import type { OpenShiftSettings } from "../../../core/openshift/definition";
import {
  isValidOpenShiftNamespace,
  isValidOpenShiftServerUrl,
  isValidOpenShiftText,
} from "../../../core/openshift/validation";
import type { SettingItem } from "../../hooks/menu-items-types";
import { listSection, type ProviderSetup } from "../module";
import {
  commandExplanation,
  dataSetup,
  listFieldItems,
  NO_TOKENS,
  pollingDataItems,
  providerHeaderItems,
  TOKEN_SETUP,
  type TokenChecks,
  tokenItems,
} from "../shared/menu-rows";

export function buildOpenShiftProviderItems(
  cfg: OpenShiftSettings,
  onChange?: (cfg: OpenShiftSettings) => void,
  persist?: (cfg: OpenShiftSettings) => void,
  lastRefresh: () => string = () => "never",
  /** The app's tokens: whether this one is set up. */
  tokens: TokenChecks = NO_TOKENS,
): SettingItem[] {
  const update = (changes: Partial<OpenShiftSettings>) => {
    const next = { ...cfg, ...changes };
    onChange?.(next);
    persist?.(next);
  };
  const isNewNamespace = (value: string) =>
    isValidOpenShiftNamespace(value.trim()) && !cfg.namespaces.includes(value.trim());
  const items = providerHeaderItems({
    title: "OpenShift",
    enabled: cfg.enabled,
    setEnabled: enabled => update({ enabled }),
    lastValue: lastRefresh,
  });
  if (!cfg.enabled) return items;

  items.push(
    {
      kind: "editable",
      label: "Server",
      placeholder: "Enter server address…",
      get: () => cfg.serverUrl,
      set: v => update({ serverUrl: v.trim() }),
      valid: () => isValidOpenShiftServerUrl(cfg.serverUrl),
      isDraftValid: value => value.trim() === "" || isValidOpenShiftServerUrl(value),
    },
    {
      kind: "editable",
      label: "Console",
      placeholder: "Enter console address…",
      get: () => cfg.consoleUrl,
      set: v => update({ consoleUrl: v.trim() }),
      // Empty is fine, and no ✓ says it holds something.
      valid: () => (cfg.consoleUrl ? isValidOpenShiftServerUrl(cfg.consoleUrl) : null),
      isDraftValid: value => !value.trim() || isValidOpenShiftServerUrl(value),
    },
    ...tokenItems({ settings: cfg, fallback: "OPENSHIFT_TOKEN", tokens, save: update }),
    ...pollingDataItems(cfg, update),
    {
      kind: "editable",
      label: "Annotation",
      get: () => cfg.commitShaAnnotation,
      set: v => update({ commitShaAnnotation: v.trim() || "dev/commit-sha" }),
      valid: () => isValidOpenShiftText(cfg.commitShaAnnotation),
      isDraftValid: v => isValidOpenShiftText(v.trim() || "dev/commit-sha"),
    },
    ...listFieldItems({
      noun: "namespace",
      placeholder: "Enter namespace…",
      values: cfg.namespaces,
      // Like Snyk branches: a duplicate is an invalid draft, not a silent no-op.
      isDraftValid: isNewNamespace,
      onAdd: namespace => update({ namespaces: [...cfg.namespaces, namespace] }),
      onRemove: idx => update({ namespaces: cfg.namespaces.filter((_, i) => i !== idx) }),
    }),
  );
  return items;
}

/** Its step in the guided setup: these of its rows. */
const DATA = dataSetup("OpenShift", "builds and deployments");
export const OPENSHIFT_SETUP: ProviderSetup<OpenShiftSettings> = {
  shows: "builds and deployments",
  needs: "a server, a token and a namespace",
  sections: [
    { header: "Server", rows: ["Server", "Console"] },
    { header: TOKEN_SETUP.header, rows: TOKEN_SETUP.rows },
    // The annotation with what it needs: it decides which builds and deployments are a commit's.
    listSection("Namespaces", "namespace", { more: ["Annotation"] }),
    { header: DATA.header, rows: DATA.rows },
  ],
  explanations: {
    ...TOKEN_SETUP.explanations,
    ...DATA.explanations,
    Command: commandExplanation("oc whoami -t"),
    Annotation: "The label or annotation holding the commit of a build or deployment. If empty, dev/commit-sha.",
    Server: "The cluster's server address, as oc login takes it: https://api.cluster:6443.",
    Console: "The web console's address. Links open there in the browser. It can stay empty.",
    "New namespace": "The name of a namespace this repository deploys to.",
    "Namespace #": "Deployments are fetched from this namespace.",
  },
  suggest: {
    ...TOKEN_SETUP.suggest,
    Server: other => other.serverUrl,
    Console: other => other.consoleUrl,
    // New namespace offers only what the server lets the token see: another repository's may be out of its reach.
  },
};
