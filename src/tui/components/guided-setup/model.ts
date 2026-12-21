/**
 * The guided setup's model: what it takes and writes, its steps and rows, and the sizes its card is drawn in. Nothing
 * here draws or holds state.
 */
import type { DashboardSettings } from "../../../core/dashboard-settings";
import type { Requirement } from "../../../core/requirements";
import type { KnownRepoInfo } from "../../../core/settings/config";
import type { SettingsSection } from "../../../core/settings/provider-section";
import type { Suggestion, SuggestionLookup } from "../../../core/settings/suggestions";
import type { SettingItem } from "../../hooks/menu-items-types";
import type { ProviderSetup } from "../../providers/module";
import type { PreferenceChoice, PreferenceChoices, RepositoryPreferences } from "../../settings/repository-preferences";
import { LOGO_WIDTH } from "../logo-art";

/** What the setup writes: an empty group or app name removes it. */
export interface GuidedSetupValues {
  group: string;
  appName: string;
  preferences: RepositoryPreferences;
  /** Those that differ from what the setup opened with: the app's own show the theme under the cursor meanwhile. */
  changed: Partial<RepositoryPreferences>;
  /** Each provider whose settings changed, by its id: its settings whole. */
  providers: Readonly<Record<string, SettingsSection>>;
  /** The Dashboard's settings whole when its step changed them; undefined when they stay as they were. */
  dashboard?: DashboardSettings;
}

/** A provider as the setup offers it: a step of its own, Enabled first and its other rows while it is on. */
export interface SetupProvider {
  /** Its id, its view's. */
  id: string;
  name: string;
  /** What this repository has now. */
  settings: SettingsSection;
  /** Its Menu rows on these settings, a change handed to `update`: nothing runs and nothing is fetched. */
  rows: (settings: SettingsSection, update: (next: SettingsSection) => void) => SettingItem[];
  /** Which of its rows its step shows, and what they are for. */
  setup: ProviderSetup<SettingsSection>;
  /** What other repositories have for a row, by its label in `setup`: those of `group` (this one's) first. */
  suggestions: (label: string, group: string) => Suggestion[];
  /** What a row's list reads from the server on these settings, for the repository as the setup names it now. */
  lookup?: (
    label: string,
    settings: SettingsSection,
    repo: { group: string; appName: string },
  ) => SuggestionLookup | undefined;
  /** What it needs on this machine on these settings (its tools, its token command's program): none while it is off. */
  requirements?: (settings: SettingsSection) => Requirement[];
}

/** Another repository's settings as Copy from takes them, by its name as the project list shows it. */
export interface CopySource {
  name: string;
  /** Its group: the list's header it is under. */
  group?: string;
  preferences: RepositoryPreferences;
  dashboard: DashboardSettings;
  /** Each provider's settings, by its id. */
  providers: Readonly<Record<string, SettingsSection>>;
}

export interface GuidedSetupProps {
  repoPath: string;
  remoteUrl: string;
  /** Every repository with settings: their groups are offered. */
  knownRepos: readonly KnownRepoInfo[];
  /** What this repository has now. */
  saved: { group?: string; appName?: string };
  preferences: RepositoryPreferences;
  themes: readonly PreferenceChoice[];
  /** Draws the app in a theme, for a look before it is picked: the setup puts back the one it started with as it closes. */
  previewTheme?: (id: string) => void;
  /** Every view by name: Git, the Dashboard, each provider's. Start in offers those turned on. */
  views: readonly PreferenceChoice[];
  /** The providers, in the Menu's order. */
  providers: readonly SetupProvider[];
  /** The Dashboard's settings now. */
  dashboard: DashboardSettings;
  /** The other repositories with settings, to copy from: all but their app name and their lists. */
  sources: readonly CopySource[];
  /** Opened by itself, on a repository codepulse has no settings for. */
  firstRun: boolean;
  /** False when the settings couldn't be written: the setup stays open and says so. */
  onSave: (values: GuidedSetupValues) => boolean;
  /** Back to the app, nothing written. */
  onClose: () => void;
}

/**
 * A step: General (a word on codepulse, Copy from, the Menu's Repository tab), the themes, the Dashboard and each
 * provider as the Menu's Providers tab has them (Enabled first, the rest while on), the preferences, then the Summary.
 */
export interface StepInfo {
  id: string;
  label: string;
  provider?: SetupProvider;
}
export const FIXED_STEPS = {
  welcome: { id: "welcome", label: "Welcome" },
  general: { id: "general", label: "Repository" },
  theme: { id: "theme", label: "Theme" },
  dashboard: { id: "dashboard", label: "Dashboard" },
  preferences: { id: "preferences", label: "Preferences" },
  save: { id: "save", label: "Summary" },
} as const satisfies Record<string, StepInfo>;

/** A row of a step, as the Menu's: what the banner says of it, and how Enter changes it. */
export type SetupRow =
  | { kind: "header"; label: string }
  /** Words to read, not a row to select: General's opening. */
  | { kind: "note"; text: string }
  /**
   * Nothing to change here: shown whole on its own row (Origin, Path, under their headers), or `labelled` as the
   * Menu's (GitHub's Host), with its ✓ or ✗.
   */
  | {
      kind: "info";
      label: string;
      value: () => string;
      explanation: string;
      labelled?: boolean;
      mark?: () => boolean | null;
      /** Enter copies it, as the Menu's (Origin, Path): read as it is now, the remote known after the setup opens. */
      copyable?: () => boolean;
    }
  | {
      kind: "text";
      label: string;
      placeholder: string;
      value: () => string;
      set: (value: string) => void;
      suggestions: () => Suggestion[];
      /** What its list reads from a server as it opens, after `suggestions`' header. */
      lookup?: () => SuggestionLookup | undefined;
      explanation: string;
      maxLength?: number;
      /** What Enter takes: anything else keeps the field open. */
      accepts?: (value: string) => boolean;
      /** ✓ or ✗ after the value; null, none yet. */
      mark?: () => boolean | null;
      /** Cut at its end (a command), not its start (an address). */
      keepStart?: boolean;
      /** Opens on its list: it takes only what the list has (Copy from). */
      listFirst?: boolean;
      /** Adds to a list (New job): the field stays open for the next one, as the Menu's. */
      adds?: boolean;
      /** What one entry of the list it adds to is (`job`): a refused one is named so. */
      noun?: string;
    }
  /** A colour theme, shown as the cursor reaches it, picked with Enter. */
  | { kind: "theme"; id: string; label: string; accent?: string; explanation: string }
  | {
      kind: "cycle";
      label: string;
      options: readonly string[];
      value: () => string;
      set: (value: string) => void;
      explanation: string;
    }
  | {
      kind: "toggle";
      label: string;
      /** The banner's title, where the label alone says too little (the Dashboard's Enabled). */
      title?: string;
      value: () => boolean;
      set: (value: boolean) => void;
      explanation: string;
      /** Shown, not changed (GitHub's Allow host on github.com). */
      disabled?: () => boolean;
      mark?: () => boolean | null;
    }
  /** An entry of a list (a Jenkins job): `f` forgets it. */
  | { kind: "entry"; label: string; value: () => string; forget: () => void; explanation: string };

export type FooterHint = { key: string; desc: string; rank: number; run?: () => void };
export type SelectableRow = Exclude<SetupRow, { kind: "header" } | { kind: "note" }>;
export type SetupSection = ProviderSetup<SettingsSection>["sections"][number];
/**
 * A value Save changes, under its step's name in the Summary: before → after, or an entry added to or removed from a
 * list (`Job added`), shown alone. `note` follows the step's name (a provider that stays off).
 */
export interface Change {
  section: string;
  note?: string;
  label: string;
  before: string;
  after: string;
  entry?: boolean;
}

/** The value column, right-aligned at the row's end. */
export const VALUE_WIDTH = 35;
/** The ✓ or ✗ after a provider's value, as the Menu's: a space and the mark. */
export const MARK_WIDTH = 2;
/** A row's room: the card less its frame and padding, and the row's. */
export const ROW_WIDTH = LOGO_WIDTH - 1 - 2 - 8;
/**
 * Every step this tall, each provider's rows and Save's usual list: the card and the banner above it never move, and
 * with the steps' band it fits 30 rows. What is longer (the themes, many changes) scrolls. Lower than 30 rows, a row
 * less for each row the terminal lacks, down to MIN_STEP_HEIGHT at 20.
 */
export const STEP_HEIGHT = 14;
export const MIN_STEP_HEIGHT = 4;
/** A tooltip's lines of badges on the card: the card less its frame, and the tooltip's own frame and padding. */
export const CARD_TIP_ROOM = LOGO_WIDTH - 1 - 4;
/** An arrow at an end of the steps' band: ` ◂ `. */
export const ARROW_WIDTH = 3;
/** The footer's lines: room for two always, so a step whose hints take two moves nothing. */
export const FOOTER_LINES = 2;
/** The rows the logo needs above the banner: hidden below, as the cache screen's is. */
export const LOGO_MIN_HEIGHT = 38;
/** The header of the repositories without a group, in Copy from's list. */
export const NO_GROUP = "Without a group";
export const ARROW = "  →  ";
/** A Summary row's indent under its step's name. */
export const SUMMARY_INDENT = 2;
/** The widest a Summary label's column gets: a longer label is cut. */
export const SUMMARY_LABEL = 20;
/** The fewest columns the value before a change keeps when the new one needs the rest. */
export const MIN_BEFORE = 8;
/** After an entry Enter copied, a moment, as the Menu's. */
export const COPIED = " ✓ copied ";
export const COPY_EXPLANATION =
  "Copies another repository's settings, but not its app name, jobs, namespaces, projects or branches.";

/** The hints' width as the footer draws them, ` · ` between. */
export const hintsWidth = (hints: readonly FooterHint[]) =>
  hints.reduce((sum, h) => sum + h.key.length + h.desc.length, 0) + Math.max(0, hints.length - 1) * 3;

/**
 * Welcome's opening: what codepulse does and its providers, by name, each set up in a step of its own, then that nothing
 * is saved before the Summary.
 */
export const introduction = (providers: readonly string[]) => [
  `codepulse shows the builds, deployments, scans and analyses of each commit next to the commit graph. ${providers.length > 0 ? `Each provider (${providers.join(", ")}) has` : "Each provider has"} a step of its own.`,
  "Each step can be skipped. Nothing is saved before Enter on the Summary.",
];
export const onOff = (v: boolean) => (v ? "on" : "off");
/** Start in as the app opens it: a view not turned on opens Git. */
export const startViewIn = (preferences: RepositoryPreferences, choices: PreferenceChoices) =>
  choices.startViews.some(v => v.id === preferences.startView) ? preferences.startView : "git";
/** A value with nothing else to take (Start in with Git the only view): shown, not changed. */
export const isFixed = (row: { options: readonly string[] }) => row.options.length < 2;
/** The next option after this one, round. */
export const nextOption = (options: readonly string[], value: string) =>
  options[(options.indexOf(value) + 1) % options.length] ?? options[0];

/** The text of `parts` from column `from` to `to`, each part keeping what it is. */
export function sliceParts<Part extends { text: string }>(parts: readonly Part[], from: number, to: number): Part[] {
  let at = 0;
  return parts.flatMap(part => {
    const start = at;
    at += part.text.length;
    const text = part.text.slice(Math.max(0, from - start), Math.max(0, to - start));
    return text ? [{ ...part, text }] : [];
  });
}

/**
 * The Summary's columns for these changes, the same on each row so the arrows line up: the labels', then before and
 * after in the room left. The new value whole first, the one before cut first.
 */
export function changeColumns(changes: readonly Change[]) {
  const label = Math.min(SUMMARY_LABEL, Math.max(0, ...changes.map(c => c.label.length)));
  const room = ROW_WIDTH - SUMMARY_INDENT - label - 2 - ARROW.length;
  const pairs = changes.filter(c => !c.entry);
  const longestBefore = Math.max(0, ...pairs.map(c => c.before.length));
  const longestAfter = Math.max(0, ...pairs.map(c => c.after.length));
  const before = Math.min(longestBefore, Math.max(room - longestAfter, MIN_BEFORE));
  return { label, before, after: room - before };
}
