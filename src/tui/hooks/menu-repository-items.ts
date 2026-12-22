/**
 * The Menu's Repository tab: its origin and folder, its labels (group, app name), the actions (fetch, fast-forward,
 * switch, the cache, the guided setup), its preferences and where the settings are kept. Plain: the hook gives it what
 * each row reads and does.
 */
import { type CodepulseConfig, REPO_METADATA_MAX_LENGTH } from "../../core/settings/config";
import { SETTING_EXPLANATIONS } from "../setting-explanations";
import {
  type PreferenceChoices,
  type PreferenceDefinition,
  type PreferenceStore,
  setCycled,
  showStored,
} from "../settings/repository-preferences";
import type { SettingItem } from "./menu-items-types";

/**
 * `just now`, `5m ago`, `3h ago`, `4d ago`: as the graph says a commit's age, whole minutes, hours and days. A time the
 * clock puts ahead of now (a clock that is off) is `just now` too.
 */
export const relativeAgeLabel = (time: Date): string => {
  const mins = Math.floor((Date.now() - time.getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
};

export const isOptionalRepoMetadataValid = (value: string): boolean => value.trim().length <= REPO_METADATA_MAX_LENGTH;
export const optionalRepoMetadataValue = (value: string): string | undefined => value.trim() || undefined;

type Label = "group" | "appName";

export interface RepositoryTabInput {
  remoteUrl: () => string;
  repoPath: () => string;
  /** A label as saved (empty when none), and saving it (empty removes it). */
  label: (key: Label) => string;
  setLabel: (key: Label, value: string | undefined) => void;
  /** When the remote was last fetched, or that it is fetching. */
  lastFetch: () => string;
  fetch: () => void;
  /** The actions this Menu offers: each left out without its handler. */
  fastForward?: () => void;
  switchRepository?: () => void;
  inspectCache?: () => void;
  guidedSetup?: () => void;
  preferences: readonly SettingItem[];
  /** The settings file, when known. */
  configPath?: string;
}

export function repositoryItems(input: RepositoryTabInput): SettingItem[] {
  const labelRow = (key: Label, label: string, placeholder: string): SettingItem => ({
    kind: "editable",
    label,
    explanation: SETTING_EXPLANATIONS[key],
    placeholder,
    get: () => input.label(key),
    // Empty clears it: saved as removed, not left as it was.
    set: v => input.setLabel(key, optionalRepoMetadataValue(v)),
    isDraftValid: isOptionalRepoMetadataValid,
    maxLength: REPO_METADATA_MAX_LENGTH,
    showValidity: false,
    staySelectedOnSave: true,
  });
  const optionalActions: SettingItem[] = (
    [
      ["Fast-forward", "ctrl+f", input.fastForward],
      ["Switch repository", undefined, input.switchRepository],
      ["Inspect cache", undefined, input.inspectCache],
      ["Guided setup", undefined, input.guidedSetup],
    ] as const
  ).flatMap(([label, hotkey, fn]) =>
    fn ? [{ kind: "action" as const, label, ...(hotkey ? { hotkey } : {}), run: () => fn() }] : [],
  );
  const items: SettingItem[] = [
    { kind: "header", label: "Origin" },
    {
      kind: "copyable",
      label: "URL",
      get: () => input.remoteUrl() || "(none)",
      explanation: SETTING_EXPLANATIONS.origin,
    },
    { kind: "header", label: "Path" },
    {
      kind: "copyable",
      label: "Directory",
      get: () => input.repoPath() || "(unknown)",
      explanation: SETTING_EXPLANATIONS.path,
    },
    { kind: "header", label: "Labels" },
    labelRow("group", "Group", "Enter group…"),
    labelRow("appName", "App name", "Enter name…"),
    { kind: "header", label: "Actions" },
    { kind: "action", label: "Fetch remote", hotkey: "f", get: input.lastFetch, run: () => input.fetch() },
    ...optionalActions,
    { kind: "header", label: "Preferences" },
    ...input.preferences,
  ];
  const path = input.configPath;
  if (path !== undefined)
    items.push({ kind: "header", label: "Configuration" }, { kind: "copyable", label: "Config file", get: () => path });
  return items;
}

/**
 * A preference's Menu row, from its definition: the guided setup draws the same. It changes at once, and is written to
 * the settings file (`persist`).
 */
export function preferenceItem(
  definition: PreferenceDefinition,
  store: PreferenceStore,
  choices: PreferenceChoices,
  persist: (changes: Partial<CodepulseConfig>) => void,
): SettingItem {
  const common = { label: definition.label, explanation: definition.explanation, needsReload: definition.needsReload };
  if (definition.kind === "theme")
    return { ...common, kind: "dialog", dialogId: "theme", get: () => showStored(definition, store, choices) };
  if (definition.kind === "toggle") {
    const own = store[definition.key];
    return {
      ...common,
      kind: "toggle",
      get: own.get,
      set: value => {
        own.set(value);
        persist({ [definition.key]: value });
      },
    };
  }
  return {
    ...common,
    kind: "cycle",
    options: definition.options(choices),
    get: () => showStored(definition, store, choices),
    set: label => {
      setCycled(definition, store, label, choices);
      persist({ [definition.key]: store[definition.key].get() });
    },
  };
}
