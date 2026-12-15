import {
  type CodepulseConfig,
  DEFAULT_AUTO_FETCH_INTERVAL,
  DEFAULT_AUTO_REFRESH_INTERVAL,
  DEFAULT_TOOLTIP_DELAY_MS,
  defaultConfig,
} from "../../core/settings/config";
import {
  AUTO_REFRESH_MS,
  INTERVAL_OPTIONS,
  MAX_COUNT_OPTIONS,
  MS_TO_LABEL,
  TOOLTIP_DELAY_MS,
  tooltipDelayLabel,
} from "../constants";
import { SETTING_EXPLANATIONS } from "../setting-explanations";

/**
 * Menu → Repository → Preferences: the settings file's names and units. The Menu and the guided setup both draw these
 * from `REPOSITORY_PREFERENCES`, so a preference added there shows in both, with the same label, options and text.
 */
export interface RepositoryPreferences {
  theme: string;
  startView: string;
  pageSize: number;
  showAllBranches: boolean;
  tallCommitBlocks: boolean;
  autoRefreshSeconds: number;
  autoFetchSeconds: number;
  autoFastForward: boolean;
  tooltips: boolean;
  tooltipDelayMs: number;
}
export type PreferenceKey = keyof RepositoryPreferences;

/** A value to pick by its name: a colour theme, a view to start in. */
export interface PreferenceChoice {
  id: string;
  name: string;
  /** A theme's accent, its swatch in the setup's list. */
  accent?: string;
  /** A theme from themes.json, listed apart under Custom. */
  custom?: boolean;
}

/** What a preference can be set to here: the themes there are, the views turned on. */
export interface PreferenceChoices {
  themes: readonly PreferenceChoice[];
  startViews: readonly PreferenceChoice[];
}

/** Each preference read and changed where it lives: the app (the Menu, the setup's Save) or the setup's draft. */
export type PreferenceStore = {
  [K in PreferenceKey]: { get: () => RepositoryPreferences[K]; set: (value: RepositoryPreferences[K]) => void };
};

type KeysOf<Value> = { [K in PreferenceKey]: RepositoryPreferences[K] extends Value ? K : never }[PreferenceKey];
type SwitchKey = KeysOf<boolean>;
type CycleKey = Exclude<PreferenceKey, SwitchKey | "theme">;

interface Common<K extends PreferenceKey> {
  key: K;
  label: string;
  explanation: string;
  /** The graph reads again after it changes. */
  needsReload?: boolean;
}

/** A row of Menu → Repository → Preferences: a theme picked from its list, a switch, or a value cycled with Enter. */
export type PreferenceDefinition =
  | (Common<"theme"> & { kind: "theme" })
  | { [K in SwitchKey]: Common<K> & { kind: "toggle" } }[SwitchKey]
  | {
      [K in CycleKey]: Common<K> & {
        kind: "cycle";
        options: (choices: PreferenceChoices) => string[];
        show: (value: RepositoryPreferences[K], choices: PreferenceChoices) => string;
        parse: (label: string, choices: PreferenceChoices) => RepositoryPreferences[K];
      };
    }[CycleKey];

const nameOf = (choices: readonly PreferenceChoice[], id: string) => choices.find(choice => choice.id === id)?.name;
/** An interval's label: one of the options, else its seconds (a value set in the settings file). */
const intervalLabel = (seconds: number) => MS_TO_LABEL[seconds * 1000] ?? `${seconds}s`;

/** In the Menu's order. */
export const REPOSITORY_PREFERENCES: readonly PreferenceDefinition[] = [
  { key: "theme", kind: "theme", label: "Colour theme", explanation: SETTING_EXPLANATIONS.colorTheme },
  {
    key: "startView",
    kind: "cycle",
    label: "Start in",
    explanation: SETTING_EXPLANATIONS.startView,
    options: choices => choices.startViews.map(view => view.name),
    // A view turned off since starts in Git, as codepulse does.
    show: (view, choices) => nameOf(choices.startViews, view) ?? nameOf(choices.startViews, "git") ?? "Git",
    parse: (name, choices) => choices.startViews.find(view => view.name === name)?.id ?? "git",
  },
  {
    key: "pageSize",
    kind: "cycle",
    label: "Page size",
    explanation: SETTING_EXPLANATIONS.pageSize,
    needsReload: true,
    options: () => MAX_COUNT_OPTIONS.map(String),
    show: size => String(size),
    parse: label => Number.parseInt(label, 10),
  },
  {
    key: "showAllBranches",
    kind: "toggle",
    label: "Show all branches",
    explanation: SETTING_EXPLANATIONS.showAllBranches,
    needsReload: true,
  },
  {
    key: "tallCommitBlocks",
    kind: "toggle",
    label: "Tall blocks",
    explanation: SETTING_EXPLANATIONS.tallCommitBlocks,
  },
  {
    key: "autoRefreshSeconds",
    kind: "cycle",
    label: "Auto refresh",
    explanation: SETTING_EXPLANATIONS.autoRefresh,
    options: () => [...INTERVAL_OPTIONS],
    show: intervalLabel,
    parse: label => (AUTO_REFRESH_MS[label] ?? DEFAULT_AUTO_REFRESH_INTERVAL) / 1000,
  },
  {
    key: "autoFetchSeconds",
    kind: "cycle",
    label: "Auto fetch",
    explanation: SETTING_EXPLANATIONS.autoFetch,
    options: () => [...INTERVAL_OPTIONS],
    show: intervalLabel,
    parse: label => (AUTO_REFRESH_MS[label] ?? DEFAULT_AUTO_FETCH_INTERVAL) / 1000,
  },
  {
    key: "autoFastForward",
    kind: "toggle",
    label: "Auto fast-forward",
    explanation: SETTING_EXPLANATIONS.autoFastForward,
  },
  { key: "tooltips", kind: "toggle", label: "Tooltips", explanation: SETTING_EXPLANATIONS.tooltips },
  {
    key: "tooltipDelayMs",
    kind: "cycle",
    label: "Tooltip delay",
    explanation: SETTING_EXPLANATIONS.tooltipDelay,
    options: () => Object.keys(TOOLTIP_DELAY_MS),
    show: tooltipDelayLabel,
    parse: label => TOOLTIP_DELAY_MS[label] ?? DEFAULT_TOOLTIP_DELAY_MS,
  },
];

/** A preference's value as its row shows it: the theme's or the view's name, `on`/`off`, `200`, `30s`. */
export function showValue(definition: PreferenceDefinition, value: unknown, choices: PreferenceChoices): string {
  if (definition.kind === "theme") return nameOf(choices.themes, String(value)) ?? String(value);
  if (definition.kind === "toggle") return value ? "on" : "off";
  // Each definition reads its own key: the union can't say which one.
  return definition.show(value as never, choices);
}

/** The value of this preference in these, as its row shows it. */
export const showPreference = (
  definition: PreferenceDefinition,
  preferences: RepositoryPreferences,
  choices: PreferenceChoices,
): string => showValue(definition, preferences[definition.key], choices);

/** This preference's value in the store, as its row shows it: only its own is read. */
export const showStored = (definition: PreferenceDefinition, store: PreferenceStore, choices: PreferenceChoices) =>
  showValue(definition, store[definition.key].get(), choices);

/** Sets a cycled preference from the option picked, by its label. */
export function setCycled(
  definition: Extract<PreferenceDefinition, { kind: "cycle" }>,
  store: PreferenceStore,
  label: string,
  choices: PreferenceChoices,
): void {
  (store[definition.key].set as (value: unknown) => void)(definition.parse(label, choices));
}

/** Every preference's value now. */
/** A repository's preferences as its settings have them, a default where it has none. */
export function preferencesIn(config: CodepulseConfig): RepositoryPreferences {
  const all = { ...defaultConfig(), ...config };
  return {
    theme: all.theme,
    startView: all.startView,
    pageSize: all.pageSize,
    showAllBranches: all.showAllBranches,
    tallCommitBlocks: all.tallCommitBlocks,
    autoRefreshSeconds: all.autoRefreshSeconds,
    autoFetchSeconds: all.autoFetchSeconds,
    autoFastForward: all.autoFastForward,
    tooltips: all.tooltips,
    tooltipDelayMs: all.tooltipDelayMs,
  };
}

export function readPreferences(store: PreferenceStore): RepositoryPreferences {
  return Object.fromEntries(
    REPOSITORY_PREFERENCES.map(definition => [definition.key, store[definition.key].get()]),
  ) as unknown as RepositoryPreferences;
}

/** Sets each of these: what a Save changed. */
export function applyPreferences(store: PreferenceStore, changed: Partial<RepositoryPreferences>): void {
  for (const definition of REPOSITORY_PREFERENCES) {
    if (!Object.hasOwn(changed, definition.key)) continue;
    (store[definition.key].set as (value: unknown) => void)(changed[definition.key]);
  }
}

/** Whether these changes need the graph read again (Page size, Show all branches). */
export const changesNeedReload = (changed: Partial<RepositoryPreferences>): boolean =>
  REPOSITORY_PREFERENCES.some(definition => definition.needsReload && Object.hasOwn(changed, definition.key));

/** What the app holds each preference in: its state for the graph's, the repository's settings for the rest. */
export interface LivePreferenceSources {
  themeName: () => string;
  setTheme: (id: string) => void;
  startView: () => string;
  setStartView: (view: string) => void;
  maxCount: () => number;
  setMaxCount: (count: number) => void;
  showAllBranches: () => boolean;
  setShowAllBranches: (all: boolean) => void;
  tallCommitBlocks: () => boolean;
  setTallCommitBlocks: (enabled: boolean) => void;
  /** Milliseconds, as the app's state keeps them. */
  autoRefreshInterval: () => number;
  setAutoRefreshInterval: (ms: number) => void;
  autoFetchInterval: () => number;
  setAutoFetchInterval: (ms: number) => void;
  autoFastForward: () => boolean;
  setAutoFastForward: (enabled: boolean) => void;
  tooltips: () => boolean;
  setTooltips: (enabled: boolean) => void;
  tooltipDelay: () => number;
  setTooltipDelay: (ms: number) => void;
}

/** The app's preferences in the settings file's units: what the Menu changes at once and the setup's Save applies. */
export function livePreferenceStore(app: LivePreferenceSources): PreferenceStore {
  return {
    theme: { get: app.themeName, set: app.setTheme },
    startView: { get: app.startView, set: app.setStartView },
    pageSize: { get: app.maxCount, set: app.setMaxCount },
    showAllBranches: { get: app.showAllBranches, set: app.setShowAllBranches },
    tallCommitBlocks: { get: app.tallCommitBlocks, set: app.setTallCommitBlocks },
    autoRefreshSeconds: {
      get: () => app.autoRefreshInterval() / 1000,
      set: seconds => app.setAutoRefreshInterval(seconds * 1000),
    },
    autoFetchSeconds: {
      get: () => app.autoFetchInterval() / 1000,
      set: seconds => app.setAutoFetchInterval(seconds * 1000),
    },
    autoFastForward: { get: app.autoFastForward, set: app.setAutoFastForward },
    tooltips: { get: app.tooltips, set: app.setTooltips },
    tooltipDelayMs: { get: app.tooltipDelay, set: app.setTooltipDelay },
  };
}

/** A draft of the preferences (the setup's, until Save): each read from it and changed in it. */
export function draftPreferenceStore(
  read: () => RepositoryPreferences,
  change: <K extends PreferenceKey>(key: K, value: RepositoryPreferences[K]) => void,
): PreferenceStore {
  return Object.fromEntries(
    REPOSITORY_PREFERENCES.map(({ key }) => [
      key,
      { get: () => read()[key], set: (value: RepositoryPreferences[typeof key]) => change(key, value) },
    ]),
  ) as unknown as PreferenceStore;
}
