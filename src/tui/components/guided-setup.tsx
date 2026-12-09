import {
  type BoxRenderable,
  MouseButton,
  type MouseEvent,
  type Renderable,
  type ScrollBoxRenderable,
} from "@opentui/core";
import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  Match,
  onCleanup,
  Show,
  Switch,
  untrack,
} from "solid-js";
import packageJson from "../../../package.json";
import { type DashboardSettings, windowDaysLabel } from "../../core/dashboard-settings";
import type { Requirement, ToolCheck } from "../../core/requirements";
import { type KnownRepoInfo, REPO_METADATA_MAX_LENGTH } from "../../core/settings/config";
import type { SettingsSection } from "../../core/settings/provider-section";
import {
  appNameSuggestions,
  groupSuggestions,
  matchingSuggestions,
  type Suggestion,
} from "../../core/settings/suggestions";
import { buildDashboardItems } from "../hooks/menu-dashboard-items";
import type { SettingItem } from "../hooks/menu-items-types";
import { useClipboard } from "../hooks/use-clipboard";
import { useT } from "../hooks/use-t";
import { useModalKeys } from "../keyboard/dispatcher";
import type { ProviderSetup } from "../providers/module";
import { providerExplanation, SETTING_EXPLANATIONS } from "../setting-explanations";
import {
  draftPreferenceStore,
  type PreferenceChoice,
  type PreferenceChoices,
  REPOSITORY_PREFERENCES,
  type RepositoryPreferences,
  setCycled,
  showPreference,
  showStored,
} from "../settings/repository-preferences";
import { scheduleScrollIntoView, scrollElementIntoView, useScrollSchedule } from "../utils/scroll";
import { truncateCells } from "../utils/terminal-text";
import { wrapWords } from "../utils/wrap-words";
import { cutValue, DropdownField } from "./dropdown-field";
import { useBadgeTip, useHintTip, useHoverTip } from "./hover-tip";
import { fitHints, KeyHint, KeyHintSeparator } from "./key-hint";
import LogoBanner, { LOGO_WIDTH } from "./logo-banner";
import MessageBox from "./message-box";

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
interface StepInfo {
  id: string;
  label: string;
  provider?: SetupProvider;
}
const FIXED_STEPS = {
  welcome: { id: "welcome", label: "Welcome" },
  general: { id: "general", label: "Repository" },
  theme: { id: "theme", label: "Theme" },
  dashboard: { id: "dashboard", label: "Dashboard" },
  preferences: { id: "preferences", label: "Preferences" },
  save: { id: "save", label: "Summary" },
} as const satisfies Record<string, StepInfo>;

/** A row of a step, as the Menu's: what the banner says of it, and how Enter changes it. */
type SetupRow =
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
type FooterHint = { key: string; desc: string; rank: number; run?: () => void };
/** The hints' width as the footer draws them, ` · ` between. */
const hintsWidth = (hints: readonly FooterHint[]) =>
  hints.reduce((sum, hint) => sum + hint.key.length + hint.desc.length, 0) + Math.max(0, hints.length - 1) * 3;
/** The footer's lines: room for two always, so a step whose hints take two moves nothing. */
const FOOTER_LINES = 2;
type SelectableRow = Exclude<SetupRow, { kind: "header" } | { kind: "note" }>;

/** The value column, right-aligned at the row's end. */
const VALUE_WIDTH = 35;
/** The ✓ or ✗ after a provider's value, as the Menu's: a space and the mark. */
const MARK_WIDTH = 2;
/** A row's room: the card less its frame and padding, and the row's. */
const ROW_WIDTH = LOGO_WIDTH - 1 - 2 - 8;
/** The banner's text: the banner less its frame, padding and indent, as the card's rows. */
const BANNER_TEXT_WIDTH = LOGO_WIDTH - 1 - 2 - 8;
/**
 * Every step this tall, each provider's rows and Save's usual list: the card and the banner above it never move, and
 * with the steps' band it fits 30 rows. What is longer (the themes, many changes) scrolls.
 */
const STEP_HEIGHT = 14;
/** The steps' band's room, the rows': the badges, and an arrow at each end when they need more. */
const BADGE_ROOM = LOGO_WIDTH - 1 - 2 - 8;
/** A tooltip's lines of badges on the card: the card less its frame, and the tooltip's own frame and padding. */
const CARD_TIP_ROOM = LOGO_WIDTH - 1 - 4;
/** An arrow at an end of the steps' band: ` ◂ `. */
const ARROW_WIDTH = 3;
/** The fewest letters of a name a badge cut at the band's edge shows before its `…`: none, and it shows `…` alone. */
const MIN_BADGE_LETTERS = 1;
/**
 * Welcome's opening: what codepulse does and its providers, by name, each set up in a step of its own, then that nothing
 * is saved before the Summary.
 */
const introduction = (providers: readonly string[]) => [
  `codepulse shows the builds, deployments, scans and analyses of each commit next to the commit graph. ${providers.length > 0 ? `Each provider (${providers.join(", ")}) has` : "Each provider has"} a step of its own.`,
  "Each step can be skipped. Nothing is saved before Enter on the Summary.",
];
/** The Welcome step's header, over the introduction. */
const WELCOME_TITLE = "Welcome";
const COPY_EXPLANATION =
  "Copies another repository's settings, but not its app name, jobs, namespaces, projects or branches.";
/** After an entry Enter copied, a moment, as the Menu's. */
const COPIED = " ✓ copied ";
/** `↑↓ more`, the longest the marker under a step's list says. */
const MORE_WIDTH = 7;
/** The rows the logo needs above the banner: hidden below, as the cache screen's is. */
const LOGO_MIN_HEIGHT = 38;

const clipLeft = (value: string, width: number) => (value.length <= width ? value : `…${value.slice(-(width - 1))}`);
const clipRight = (value: string, width: number) => (value.length <= width ? value : `${value.slice(0, width - 1)}…`);
const onOff = (value: boolean) => (value ? "on" : "off");
/** Start in as the app opens it: a view not turned on opens Git. */
const startViewIn = (preferences: RepositoryPreferences, choices: PreferenceChoices) =>
  choices.startViews.some(view => view.id === preferences.startView) ? preferences.startView : "git";
/** A value with nothing else to take (Start in with Git the only view): shown, not changed. */
const isFixed = (row: { options: readonly string[] }) => row.options.length < 2;
/** The next option after this one, round. */
const nextOption = (options: readonly string[], value: string) =>
  options[(options.indexOf(value) + 1) % options.length] ?? options[0];
/** Whether a Menu row is the one a setup label names: itself, or an entry of the list a `Job #` names. */
const named = (item: SettingItem, label: string) =>
  "label" in item && (label.endsWith("#") ? item.label.startsWith(label) : item.label === label);
/** A row that adds to a list (New job): it holds nothing itself. */
const adds = (item: SettingItem) => item.kind === "editable" && item.staySelectedOnSave === true;

/**
 * A provider's rows its step shows: its Menu rows its setup names, a section at a time in the setup's order (signing in,
 * its server and its list before what it keeps and fetches), each section's in the Menu's order, each with the label
 * naming it, and whether its list is needed and empty.
 */
function providerItems(provider: SetupProvider, items: readonly SettingItem[]) {
  return provider.setup.sections.flatMap(section => {
    const empty = emptyList(section, items);
    return items.flatMap(item => {
      const key = section.rows.find(label => named(item, label));
      return key ? [{ item, key, empty }] : [];
    });
  });
}

/** The text of `parts` from column `from` to `to`, each part keeping what it is. */
function sliceParts<Part extends { text: string }>(parts: readonly Part[], from: number, to: number): Part[] {
  let at = 0;
  return parts.flatMap(part => {
    const start = at;
    at += part.text.length;
    const text = part.text.slice(Math.max(0, from - start), Math.max(0, to - start));
    return text ? [{ ...part, text }] : [];
  });
}

/** What an entry of a section's list is, as its row to add one names it: `New job` is `Job`. */
const entryNoun = (section: SetupSection) => {
  const noun = section.rows.find(label => label.startsWith("New "))?.replace(/^New /, "");
  return noun ? noun.charAt(0).toUpperCase() + noun.slice(1) : section.header;
};
/** A provider's values as Save compares them, by label, and each list's entries, by what an entry is (`Job`). */
function providerValues(provider: SetupProvider, settings: SettingsSection) {
  // Built on: a provider off has only its switch in the Menu.
  const items = provider.rows({ ...settings, enabled: true }, () => {});
  const values = new Map<string, string>();
  const lists = new Map<string, string[]>();
  for (const section of provider.setup.sections)
    for (const label of section.rows) {
      const matching = items.filter(item => named(item, label));
      if (label.endsWith("#"))
        lists.set(
          entryNoun(section),
          matching.flatMap(item => ("get" in item && item.get ? [String(item.get())] : [])),
        );
      else
        for (const item of matching) {
          if (adds(item)) continue;
          if (item.kind === "toggle") values.set(item.label, onOff(item.get()));
          else if ("get" in item && item.get) values.set(item.label, item.get() || "none");
        }
    }
  return { values, lists };
}

type SetupSection = ProviderSetup<SettingsSection>["sections"][number];
/** A list a provider needs that has nothing in it yet (no job): its row to add one shows ✗. */
function emptyList(section: SetupSection, items: readonly SettingItem[]): boolean {
  const list = section.rows.find(label => label.endsWith("#"));
  return !!list && !section.optional && !items.some(item => named(item, list));
}
/** What a needed list lacks, as its row to add one names it: `New job`, `a job`. */
const aNew = (section: SetupSection) =>
  (section.rows.find(label => label.startsWith("New ")) ?? section.header).replace(/^New /, "a ");
/** A row a provider still needs, as a thing it lacks: `Username` is `a username`, `a job` stays. */
const aNeed = (need: string) =>
  /^an? /.test(need) ? need : `${/^[aeio]/i.test(need) ? "an" : "a"} ${need.toLowerCase()}`;
/**
 * What a provider still needs, as one phrase: `A username and a job`, its settings first, then the tools it lacks by
 * their names (`A token, Java and Maven`), a program's as it is typed (`gh`).
 */
export function neededPhrase(needs: readonly string[], tools: readonly string[] = []): string {
  const phrases = [...needs.map(aNeed), ...tools];
  const text = phrases.length > 1 ? `${phrases.slice(0, -1).join(", ")} and ${phrases.at(-1)}` : (phrases[0] ?? "");
  return /^(an? |the )/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/**
 * What a provider turned on still needs before it can show anything, by the names its step shows: a value its row marks
 * ✗ (no server, a token's variable not set), a list with nothing in it. Nothing runs to know it.
 */
function providerNeeds(provider: SetupProvider, settings: SettingsSection): string[] {
  const items = provider.rows(settings, () => {});
  const needs: string[] = [];
  for (const section of provider.setup.sections) {
    for (const label of section.rows) {
      if (label.endsWith("#")) continue;
      for (const item of items.filter(item => named(item, label))) {
        if (adds(item)) continue;
        const marked = item.kind === "editable" ? item.showValidity !== false && item.valid?.() === false : false;
        const fact = item.kind === "info" && "valid" in item && item.valid?.() === false;
        if ((marked || fact) && "label" in item) needs.push(item.label);
      }
    }
    if (emptyList(section, items)) needs.push(aNew(section));
  }
  return needs;
}

/**
 * A provider's settings with another repository's taken over, row by row as its step shows them (its switch, signing
 * in, its server, a username): its lists (jobs, namespaces, projects) stay this repository's. Each row is set through
 * the Menu's own, so what one implies (GitHub's Allow host, only for the same host) follows.
 */
function copiedSettings(provider: SetupProvider, from: SettingsSection, into: SettingsSection): SettingsSection {
  let next: SettingsSection = { ...into, enabled: true };
  for (const section of provider.setup.sections)
    for (const label of section.rows) {
      if (label.endsWith("#")) continue;
      const source = provider
        .rows({ ...from, enabled: true }, () => {})
        .find(item => named(item, label) && !adds(item));
      const target = provider
        .rows(next, updated => {
          next = updated;
        })
        .find(item => named(item, label) && !adds(item));
      if (!source || !target) continue;
      if (source.kind === "toggle" && target.kind === "toggle" && !target.disabled?.()) target.set(source.get());
      else if (source.kind === "cycle" && target.kind === "cycle") target.set(source.get());
      else if (source.kind === "editable" && target.kind === "editable" && source.get() !== target.get())
        target.set(source.get());
    }
  return { ...next, enabled: from.enabled === true };
}

/** The repositories under their groups' names, this one's first, those without one last. No group anywhere: no headers. */
function copyChoices(sources: readonly CopySource[], group: string): Suggestion[] {
  const own = group.trim();
  const groupOf = (source: CopySource) => source.group?.trim() || NO_GROUP;
  // One group (or none): nothing to tell apart, no headers.
  if (new Set(sources.map(groupOf)).size < 2) return sources.map(source => ({ value: source.name }));
  const rank = (name: string) => (name === own ? 0 : name === NO_GROUP ? 2 : 1);
  return [...sources]
    .sort(
      (a, b) =>
        rank(groupOf(a)) - rank(groupOf(b)) || groupOf(a).localeCompare(groupOf(b)) || a.name.localeCompare(b.name),
    )
    .map(source => ({ value: source.name, group: groupOf(source) }));
}
/** The header of the repositories without a group, in Copy from's list. */
const NO_GROUP = "No group";

const ARROW = "  →  ";
/** A Summary row's indent under its step's name. */
const SUMMARY_INDENT = 2;
/** The widest a Summary label's column gets: a longer label is cut. */
const SUMMARY_LABEL = 20;
/** The fewest columns the value before a change keeps when the new one needs the rest. */
const MIN_BEFORE = 8;

/**
 * A value Save changes, under its step's name in the Summary: before → after, or an entry added to or removed from a
 * list (`Job added`), shown alone. `note` follows the step's name (a provider that stays off).
 */
interface Change {
  section: string;
  note?: string;
  label: string;
  before: string;
  after: string;
  entry?: boolean;
}

/**
 * The Summary's columns for these changes, the same on each row so the arrows line up: the labels', then before and
 * after in the room left. The new value whole first, the one before cut first.
 */
function changeColumns(changes: readonly Change[]) {
  const label = Math.min(SUMMARY_LABEL, Math.max(0, ...changes.map(change => change.label.length)));
  const room = ROW_WIDTH - SUMMARY_INDENT - label - 2 - ARROW.length;
  const pairs = changes.filter(change => !change.entry);
  const longestBefore = Math.max(0, ...pairs.map(change => change.before.length));
  const longestAfter = Math.max(0, ...pairs.map(change => change.after.length));
  const before = Math.min(longestBefore, Math.max(room - longestAfter, MIN_BEFORE));
  return { label, before, after: room - before };
}

/**
 * A guided setup of the repository, a step at a time as the Menu's tabs: Repository (its remote and folder, and its
 * labels), Theme, Providers (which are on), a step for each provider on (signing in, its server, its lists),
 * Preferences, then Save, which lists what it writes. Nothing is written, run or fetched before Save, and Esc goes back
 * to the app without writing anything. It opens by itself on a repository codepulse has no settings for, and again from
 * Menu → Repository → Guided setup or `:setup`. Drawn as the project list and the cache screen are, its rows as the
 * Menu's: Enter edits a value (with a ▾ list of what other repositories use), picks a theme, cycles a value or flips a
 * switch. The banner above the card explains the row with the keyboard.
 */
export default function GuidedSetup(props: Readonly<GuidedSetupProps>) {
  const t = useT();
  const dimensions = useTerminalDimensions();
  const renderer = useRenderer();
  const hoverTip = useHoverTip();
  const badgeTip = useBadgeTip();
  const hintTip = useHintTip();
  const scrollSchedule = useScrollSchedule();
  const { copiedId: copiedLabel, copyToClipboard } = useClipboard();

  const [step, setStep] = createSignal<string>(FIXED_STEPS.welcome.id);
  const [cursor, setCursor] = createSignal(0);
  const [editing, setEditing] = createSignal(false);
  /** The edited field's list is open: ↑/↓ choose in it and Esc closes it, the footer says. */
  const [listOpen, setListOpen] = createSignal(false);
  /** What the field being edited holds now: taken when it is left for another row or step, as the Menu's. */
  const [typed, setTyped] = createSignal("");
  /** A list's field (New job) added an entry since it opened: Esc ends it, done, not cancelling. */
  const [added, setAdded] = createSignal(false);
  /** Enter refused what the field holds: the banner says so until it changes. */
  const [refused, setRefused] = createSignal(false);
  /** Save couldn't write the settings: the Summary says so until Enter tries again. */
  const [saveFailed, setSaveFailed] = createSignal(false);
  /** Esc or q pressed once with changes made: the banner asks for it again, any other key forgets it. */
  const [leaving, setLeaving] = createSignal<"escape" | "q" | null>(null);
  /** The row under the mouse, lit as the selected one. */
  const [hovered, setHovered] = createSignal<SetupRow | null>(null);
  const [hoveredStep, setHoveredStep] = createSignal<string | null>(null);
  const [group, setGroup] = createSignal(props.saved.group ?? "");
  const [appName, setAppName] = createSignal(props.saved.appName ?? "");
  /** The preferences as the setup opened: the app's own change with a theme shown, and Save compares with these. */
  const opened: RepositoryPreferences = untrack(() => ({ ...props.preferences }));
  const [preferences, setPreferences] = createSignal<RepositoryPreferences>({ ...opened });
  const prefer = <Key extends keyof RepositoryPreferences>(key: Key, value: RepositoryPreferences[Key]) =>
    setPreferences(current => ({ ...current, [key]: value }));
  /** Each provider's settings as the setup opened, by its id: Save compares with these. */
  const original: Readonly<Record<string, SettingsSection>> = untrack(() =>
    Object.fromEntries(props.providers.map(provider => [provider.id, provider.settings])),
  );
  /** Each provider's draft, by its id: written by Save. */
  const [drafts, setDrafts] = createSignal<Record<string, SettingsSection>>({ ...original });
  const draftOf = (provider: SetupProvider) => drafts()[provider.id] ?? provider.settings;
  const setDraft = (provider: SetupProvider, next: SettingsSection) =>
    setDrafts(current => ({ ...current, [provider.id]: next }));
  /**
   * Each tool a provider on needs, by its id, as looked up (on PATH, a wrapper committed): one two providers need looked
   * up once. Nothing runs: a broken install shows here as found, and in Menu → Providers as it is.
   */
  const [located, setLocated] = createSignal<ReadonlyMap<string, ToolCheck>>(new Map());
  const locating = new Set<string>();
  /** Looks a tool up, unless it was (`again`: once more, as its provider's step opens, after an install). */
  const locate = (need: Requirement, again = false) => {
    if (!need.locate || locating.has(need.id) || (!again && untrack(located).has(need.id))) return;
    locating.add(need.id);
    void need
      .locate()
      .catch((): ToolCheck => ({ found: false, version: null }))
      .then(result => {
        locating.delete(need.id);
        setLocated(previous => new Map(previous).set(need.id, result));
      });
  };
  /**
   * What a provider on its draft needs on this machine, as Menu → Providers lists it: of tools doing the same job (pnpm
   * and npm), one found is enough, the others missing left out.
   */
  const requirementsOf = (provider: SetupProvider): Requirement[] => {
    const list = provider.requirements?.(draftOf(provider)) ?? [];
    const checks = located();
    const covered = new Set(list.filter(need => need.oneOf && checks.get(need.id)?.found).map(need => need.oneOf));
    return list.filter(need => !(need.oneOf && covered.has(need.oneOf) && checks.get(need.id)?.found === false));
  };
  // Each tool looked up once it is needed: a provider turned on, the repository's paths read.
  createEffect(() => {
    for (const provider of props.providers)
      for (const need of provider.requirements?.(draftOf(provider)) ?? []) locate(need);
  });
  /** The tools a provider on lacks, by the name Still needed gives them: those of a job another does too (npm) only add hints. */
  const missingTools = (provider: SetupProvider): string[] =>
    requirementsOf(provider)
      .filter(need => !need.oneOf && located().get(need.id)?.found === false)
      .map(need => need.noun ?? need.label);
  const openedDashboard = untrack(() => props.dashboard);
  const [dashboard, setDashboard] = createSignal(openedDashboard);

  /** The other repositories by name: Copy from takes one of them. */
  const sources = new Map(props.sources.map(source => [source.name, source]));
  /** The one copied from, by name: Copy from shows it. */
  const [copied, setCopied] = createSignal("");
  /** Another repository's settings taken over: its group, theme, preferences and providers, never its name or lists. */
  const copyFrom = (name: string) => {
    const source = sources.get(name.trim());
    // The one already copied, left again: the changes since stay.
    if (!source || source.name === copied()) return;
    // A copy is the source's: without a group, none.
    setGroup(source.group ?? "");
    const known = props.themes.some(theme => theme.id === source.preferences.theme);
    setPreferences(current => ({ ...source.preferences, theme: known ? source.preferences.theme : current.theme }));
    // Its switch and time window: the Dashboard's mode is the footer's, as the Git view's are.
    setDashboard({ ...dashboard(), enabled: source.dashboard.enabled, windowDays: source.dashboard.windowDays });
    for (const provider of props.providers) {
      const from = source.providers[provider.id];
      if (from) setDraft(provider, copiedSettings(provider, from, draftOf(provider)));
    }
    setCopied(source.name);
  };

  /** Welcome: a word on what codepulse does, Copy from under it when another repository has settings. */
  const welcomeRows: SetupRow[] = [
    { kind: "header", label: WELCOME_TITLE },
    ...introduction(props.providers.map(provider => provider.name)).map(text => ({ kind: "note" as const, text })),
    ...(props.sources.length > 0
      ? [
          {
            kind: "text" as const,
            label: "Copy from",
            placeholder: "Select repository…",
            value: copied,
            set: copyFrom,
            suggestions: () => copyChoices(props.sources, group()),
            explanation: COPY_EXPLANATION,
            accepts: (name: string) => sources.has(name.trim()),
            listFirst: true,
          },
        ]
      : []),
  ];
  /** Welcome's banner after a pick from Copy from. */
  const copiedExplanation = "The next steps are filled in with its settings. You can still change them.";
  /** Welcome's banner, until Copy from opens: a greeting, the first time, or what the steps hold. */
  const welcomeExplanation = props.firstRun
    ? "This repository is new to codepulse. Its settings follow, a step at a time."
    : "Change this repository's settings one step at a time. You can also change them in the Menu.";

  /** General: the repository, its group and its app name. */
  const generalRows: SetupRow[] = [
    {
      kind: "info",
      label: "Origin",
      value: () => props.remoteUrl || "none",
      explanation: SETTING_EXPLANATIONS.origin,
      labelled: true,
      copyable: () => !!props.remoteUrl,
    },
    {
      kind: "info",
      label: "Path",
      value: () => props.repoPath,
      explanation: SETTING_EXPLANATIONS.path,
      labelled: true,
      copyable: () => true,
    },
    {
      kind: "text",
      label: "Group",
      placeholder: "Enter group…",
      value: group,
      set: setGroup,
      suggestions: () => groupSuggestions(props.knownRepos, props.repoPath),
      explanation: SETTING_EXPLANATIONS.group,
      maxLength: REPO_METADATA_MAX_LENGTH,
    },
    {
      kind: "text",
      label: "App name",
      placeholder: "Enter name…",
      value: appName,
      set: setAppName,
      suggestions: () => appNameSuggestions(props.repoPath, props.remoteUrl),
      explanation: SETTING_EXPLANATIONS.appName,
      maxLength: REPO_METADATA_MAX_LENGTH,
    },
  ];

  /** The Dashboard's step, its part of the Menu's Providers tab on a draft: Enabled, then its time window while on. */
  const dashboardRows = (): SetupRow[] =>
    buildDashboardItems(dashboard(), setDashboard).flatMap((item): SetupRow[] =>
      item.kind === "toggle"
        ? [
            {
              kind: "toggle",
              label: item.label,
              title: "Dashboard",
              value: item.get,
              set: item.set,
              explanation: item.explanation ?? "",
            },
          ]
        : item.kind === "cycle"
          ? [
              {
                kind: "cycle",
                label: item.label,
                options: item.options,
                value: item.get,
                set: item.set,
                explanation: item.explanation ?? "",
              },
            ]
          : [],
    );

  /** A provider's Menu row as the setup's: its explanation, and what other repositories have for it. */
  const providerRow = (provider: SetupProvider, item: SettingItem, key: string, emptyNeeded: boolean): SetupRow[] => {
    const explanation = provider.setup.explanations[key] ?? "";
    switch (item.kind) {
      case "editable":
        return [
          {
            kind: "text",
            label: item.label,
            placeholder: item.placeholder ?? "",
            value: item.get,
            set: item.set,
            suggestions: () => provider.suggestions(key, group().trim()),
            explanation,
            accepts: item.isDraftValid,
            // The row adding to a list the provider needs shows ✗ while that list is empty, as the badge does.
            mark: adds(item) && emptyNeeded ? () => false : item.showValidity === false ? undefined : item.valid,
            adds: adds(item),
            keepStart: item.keepStart,
          },
        ];
      case "toggle":
        // A switch that can't change here (GitHub's Allow host on github.com) has nothing to set up.
        return item.disabled?.()
          ? []
          : [
              {
                kind: "toggle",
                label: item.label,
                value: item.get,
                set: item.set,
                explanation,
                disabled: item.disabled,
              },
            ];
      case "cycle":
        return [
          { kind: "cycle", label: item.label, options: item.options, value: item.get, set: item.set, explanation },
        ];
      case "info":
        return [{ kind: "info", label: item.label, value: item.get, explanation, labelled: true, mark: item.valid }];
      case "copyable":
        return item.onForget
          ? [{ kind: "entry", label: item.label, value: item.get, forget: item.onForget, explanation }]
          : [];
      default:
        return [];
    }
  };
  /**
   * A provider's step, as its part of the Menu's Providers tab: Enabled, then while it is on its Menu rows on its
   * draft, those its setup names, a section at a time, what it needs first.
   */
  const providerRows = (provider: SetupProvider): SetupRow[] => [
    {
      kind: "toggle",
      label: "Enabled",
      title: provider.name,
      value: () => draftOf(provider).enabled === true,
      set: enabled => setDraft(provider, { ...draftOf(provider), enabled }),
      explanation: providerExplanation(provider.name, provider.setup.shows),
    },
    ...(draftOf(provider).enabled === true
      ? [
          ...providerItems(
            provider,
            provider.rows(draftOf(provider), next => setDraft(provider, next)),
          ).flatMap(({ item, key, empty }) => providerRow(provider, item, key, empty)),
          ...requirementRows(provider),
        ]
      : // Off: what it would need, before it is turned on.
        provider.setup.needs
        ? [{ kind: "note" as const, text: `It needs ${provider.setup.needs}.` }]
        : []),
  ];
  /**
   * What it needs on this machine, last, as on Menu → Providers: each tool ✓ where it was found, ✗ where not, the
   * banner saying what it is for, or what is missing without it and how to get it.
   */
  const requirementRows = (provider: SetupProvider): SetupRow[] => {
    const list = requirementsOf(provider);
    if (list.length === 0) return [];
    return [
      { kind: "header", label: "Requirements" },
      ...list.map((need): SetupRow => {
        const check = () => located().get(need.id);
        return {
          kind: "info",
          label: need.label,
          value: () => {
            const found = check();
            return found === undefined ? "" : found.found ? (found.version ?? "found") : "not found";
          },
          explanation: check()?.found === false ? need.missing : need.neededFor,
          labelled: true,
          mark: () => check()?.found ?? null,
        };
      }),
    ];
  };

  /** The themes and the views on in the draft, by name: what the rows offer and the changes show. */
  const choices = createMemo<PreferenceChoices>(() => ({
    themes: props.themes,
    startViews: props.views.filter(
      view =>
        view.id === "git" || (view.id === "dashboard" ? dashboard().enabled : drafts()[view.id]?.enabled === true),
    ),
  }));
  /** As the setup opened: what Save's list shows before each change. */
  const openedChoices: PreferenceChoices = untrack(choices);
  /** The draft the rows change: written by Save, as the Menu's are at once. */
  const draft = draftPreferenceStore(preferences, prefer);
  /** Menu → Repository → Preferences, from the same definitions: the theme has its own step. The badge names them. */
  const preferenceRows = createMemo((): SetupRow[] =>
    REPOSITORY_PREFERENCES.flatMap((definition): SetupRow[] => {
      if (definition.kind === "theme") return [];
      const common = { label: definition.label, explanation: definition.explanation };
      if (definition.kind === "toggle") {
        const own = draft[definition.key];
        return [{ ...common, kind: "toggle", value: own.get, set: own.set }];
      }
      return [
        {
          ...common,
          kind: "cycle",
          options: definition.options(choices()),
          value: () => showStored(definition, draft, choices()),
          set: label => setCycled(definition, draft, label, choices()),
        },
      ];
    }),
  );

  const themeExplanation = SETTING_EXPLANATIONS.colorTheme;
  const themeRow = (choice: PreferenceChoice): SetupRow => ({
    kind: "theme",
    id: choice.id,
    label: choice.name,
    accent: choice.accent,
    explanation: themeExplanation,
  });
  const custom = props.themes.filter(choice => choice.custom);
  const themeRows: SetupRow[] = [
    { kind: "header", label: "Predefined" },
    ...props.themes.filter(choice => !choice.custom).map(themeRow),
    ...(custom.length > 0 ? [{ kind: "header" as const, label: "Custom" }, ...custom.map(themeRow)] : []),
  ];

  /** Every step, the same however many providers are on: the badges never move. */
  const allSteps: readonly StepInfo[] = [
    FIXED_STEPS.welcome,
    FIXED_STEPS.general,
    FIXED_STEPS.theme,
    FIXED_STEPS.dashboard,
    ...props.providers.map(provider => ({ id: `provider:${provider.id}`, label: provider.name, provider })),
    FIXED_STEPS.preferences,
    FIXED_STEPS.save,
  ];
  const current = (): StepInfo => allSteps.find(info => info.id === step()) ?? FIXED_STEPS.welcome;

  const rows = createMemo((): SetupRow[] => {
    const info = current();
    if (info.provider) return providerRows(info.provider);
    switch (info.id) {
      case FIXED_STEPS.welcome.id:
        return welcomeRows;
      case FIXED_STEPS.general.id:
        return generalRows;
      case FIXED_STEPS.theme.id:
        return themeRows;
      case FIXED_STEPS.dashboard.id:
        return dashboardRows();
      case FIXED_STEPS.preferences.id:
        return preferenceRows();
      default:
        return [];
    }
  });
  const selectable = () => rows().filter((row): row is SelectableRow => row.kind !== "header" && row.kind !== "note");
  const selected = () => {
    const all = selectable();
    return all[Math.min(cursor(), all.length - 1)];
  };

  /**
   * What Save changes: each value that differs from what this repository has, as before → after, under its step's name
   * in the steps' order (Repository, Theme, Dashboard, each provider, Preferences).
   */
  const changes = createMemo((): Change[] => {
    const after = preferences();
    const preference =
      (section: string) =>
      (definition: (typeof REPOSITORY_PREFERENCES)[number]): Change => ({
        section,
        label: definition.label,
        before: showPreference(definition, opened, openedChoices),
        after: showPreference(definition, after, choices()),
      });
    const isTheme = (definition: (typeof REPOSITORY_PREFERENCES)[number]) => definition.kind === "theme";
    const repository = FIXED_STEPS.general.label;
    const board = FIXED_STEPS.dashboard.label;
    const all: Change[] = [
      {
        section: repository,
        label: "Group",
        before: props.saved.group?.trim() || "none",
        after: group().trim() || "none",
      },
      {
        section: repository,
        label: "App name",
        before: props.saved.appName?.trim() || "none",
        after: appName().trim() || "none",
      },
      ...REPOSITORY_PREFERENCES.filter(isTheme).map(preference(FIXED_STEPS.theme.label)),
      { section: board, label: "Enabled", before: onOff(openedDashboard.enabled), after: onOff(dashboard().enabled) },
      {
        section: board,
        label: "Time window",
        before: windowDaysLabel(openedDashboard.windowDays),
        after: windowDaysLabel(dashboard().windowDays),
      },
      ...props.providers.flatMap(provider => {
        const before = original[provider.id] ?? provider.settings;
        const now = draftOf(provider);
        // Off too: Save writes its settings whole, as the Menu keeps them. Its name says it stays off (copied from
        // another repository), so none reads as if it is used.
        const section = provider.name;
        const note = before.enabled !== true && now.enabled !== true ? "stays off" : undefined;
        const own: Change[] = [
          {
            section,
            note,
            label: "Enabled",
            before: onOff(before.enabled === true),
            after: onOff(now.enabled === true),
          },
        ];
        const was = providerValues(provider, before);
        const is = providerValues(provider, now);
        for (const [label, value] of is.values)
          own.push({ section, note, label, before: was.values.get(label) ?? "none", after: value });
        for (const [noun, entries] of is.lists) {
          const earlier = was.lists.get(noun) ?? [];
          for (const entry of earlier)
            if (!entries.includes(entry))
              own.push({ section, note, label: `${noun} removed`, before: "", after: entry, entry: true });
          for (const entry of entries)
            if (!earlier.includes(entry))
              own.push({ section, note, label: `${noun} added`, before: "", after: entry, entry: true });
        }
        return own;
      }),
      ...REPOSITORY_PREFERENCES.filter(definition => !isTheme(definition)).map(
        preference(FIXED_STEPS.preferences.label),
      ),
    ];
    return all.filter(change => change.before !== change.after);
  });
  /** The steps the changes are under, each counted once: a line of its own above its changes. */
  const changeSections = () => new Set(changes().map(change => change.section)).size;
  /** Each provider turned on and what it still needs: the Summary lists them before Save. */
  const needs = createMemo(() =>
    props.providers.flatMap(provider => {
      const settings = draftOf(provider);
      if (settings.enabled !== true) return [];
      const missing = providerNeeds(provider, settings);
      const tools = missingTools(provider);
      return missing.length + tools.length > 0 ? [{ name: provider.name, missing, tools }] : [];
    }),
  );

  let stepList: ScrollBoxRenderable | undefined;
  /** How far the list is scrolled: told at once as it scrolls. */
  const [scrolled, setScrolled] = createSignal(0);
  const attachStepList = (box: ScrollBoxRenderable) => {
    stepList = box;
    const follow = () => setScrolled(box.scrollTop);
    box.verticalScrollBar.on("change", follow);
    // A list grown shorter takes the scroll back with it.
    box.content.on("resize", follow);
  };
  /**
   * The lines the step's list takes, counted from its rows as they draw (a header with a line above it, a note's
   * wrapped lines): the more marker knows in the frame a step changes in, without waiting for a layout.
   */
  const listHeight = createMemo(() => {
    const all = rows();
    let lines = all.reduce((sum, row, at) => {
      if (row.kind === "header") return sum + (at === 0 ? 1 : 2);
      if (row.kind !== "note") return sum + 1;
      const next = all[at + 1];
      return sum + wrapWords(row.text, ROW_WIDTH).length + (next && next.kind !== "header" ? 1 : 0);
    }, 0);
    if (step() === FIXED_STEPS.save.id) {
      const needed = needs().length;
      lines += (needed > 0 ? 1 + needed + 2 : 1) + Math.max(1, changes().length + changeSections());
    }
    return lines;
  });
  const moreAbove = () => scrolled() > 0.5;
  const moreBelow = () => listHeight() - scrolled() > STEP_HEIGHT + 0.5;
  const rowRefs = new WeakMap<SetupRow, Renderable>();
  /** A list's field holding an entry it takes: Esc or leaving the field adds it. */
  const canAdd = (row: Extract<SelectableRow, { kind: "text" }>) =>
    typed().trim() !== "" && (!row.accepts || row.accepts(typed()));
  /** A field being left for another row or step: what it holds is taken, as the Menu's tab does, when it can be. */
  const leaveField = () => {
    const row = selected();
    if (editing() && row?.kind === "text" && (!row.accepts || row.accepts(typed()))) row.set(typed().trim());
    setEditing(false);
    setRefused(false);
  };
  const goTo = (next: string) => {
    leaveField();
    // A provider's tools looked up again as its step opens: one installed since shows ✓.
    const provider = allSteps.find(info => info.id === next)?.provider;
    if (provider) for (const need of requirementsOf(provider)) locate(need, true);
    setLeaving(null);
    setSaveFailed(false);
    setStep(next);
    if (stepList) stepList.scrollTop = 0;
    setScrolled(0);
    // The themes open on the one picked, any other step on its first row that changes something (General's Group,
    // not its Origin, which only copies).
    const picked = selectable().findIndex(row => row.kind === "theme" && row.id === preferences().theme);
    const first = selectable().findIndex(row => row.kind !== "info");
    setCursor(Math.max(0, picked >= 0 ? picked : first));
  };

  // The app in the theme under the cursor while the themes are open, else in the one picked. Closing, the setup puts
  // back the theme it started with: Save's settings bring the picked one back, Esc leaves it as it was.
  createEffect(() => {
    const row = selected();
    props.previewTheme?.(row?.kind === "theme" ? row.id : preferences().theme);
  });
  onCleanup(() => props.previewTheme?.(opened.theme));

  // The row with the keyboard in view: the themes, a provider's long list. Only as the cursor or the step moves: rows
  // built again for a changed value are new, not laid out yet, and would read as at the top.
  let scrolledTo = "";
  createEffect(() => {
    const row = selected();
    if (!row) return;
    const where = `${step()} ${cursor()}`;
    if (where === scrolledTo) return;
    scrolledTo = where;
    scheduleScrollIntoView(scrollSchedule, () => {
      const el = rowRefs.get(row);
      return !!stepList && !!el && scrollElementIntoView(stepList, el);
    });
  });
  const moveStep = (by: number) => {
    const next = allSteps[allSteps.findIndex(info => info.id === step()) + by];
    if (next) goTo(next.id);
  };
  const save = () => {
    // Start in on a view turned off opens Git, as the app does: Save writes what the Summary shows.
    const after = { ...preferences(), startView: startViewIn(preferences(), choices()) };
    const was = { ...opened, startView: startViewIn(opened, openedChoices) };
    const changed = Object.fromEntries(
      Object.entries(after).filter(([key, value]) => was[key as keyof RepositoryPreferences] !== value),
    ) as Partial<RepositoryPreferences>;
    const providers = Object.fromEntries(
      props.providers.flatMap(provider => {
        const now = draftOf(provider);
        return JSON.stringify(now) === JSON.stringify(original[provider.id]) ? [] : [[provider.id, now]];
      }),
    );
    const written = props.onSave({
      group: group().trim(),
      appName: appName().trim(),
      preferences: after,
      changed,
      providers,
      dashboard: dashboard() === openedDashboard ? undefined : dashboard(),
    });
    setSaveFailed(!written);
  };

  /**
   * Enter on a row: a value opens its field, a theme is picked, a value cycles, a switch flips, a list's entry is copied
   * (to add again changed, as New job takes it). Information stays.
   */
  const activate = (row: SelectableRow | undefined) => {
    if (!row) return;
    if (row.kind === "text") {
      setTyped(row.value());
      setRefused(false);
      setAdded(false);
      setEditing(true);
    } else if (row.kind === "theme") prefer("theme", row.id);
    else if (row.kind === "cycle" && !isFixed(row)) row.set(nextOption(row.options, row.value()));
    else if (row.kind === "toggle" && !row.disabled?.()) row.set(!row.value());
    else if (row.kind === "entry" || (row.kind === "info" && row.copyable?.())) copyToClipboard(row.value(), row.label);
  };
  /** `f` on a list's entry: it leaves the list, the next entry takes its place, after the last the row before it. */
  const forget = (row: SelectableRow | undefined) => {
    if (row?.kind !== "entry") return;
    const at = cursor();
    row.forget();
    setCursor(selectable()[at]?.kind === "entry" ? at : Math.max(0, at - 1));
  };

  /** Esc or q, pressed or clicked: with changes made, the first asks for a second, so nothing typed in is lost by habit. */
  const leave = (key: "escape" | "q") => {
    if (changes().length > 0 && leaving() !== key) setLeaving(key);
    else if (key === "q") renderer.destroy();
    else props.onClose();
  };

  // While a value is edited, its field has the keys (it is newer, and modal).
  useModalKeys(event => {
    if (event.eventType === "release") return;
    const own = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const name = event.name;
    // j and k as ↓ and ↑, as on the project list: a field being edited types them.
    const down = name === "down" || (name === "j" && !editing());
    const up = name === "up" || (name === "k" && !editing());
    const isLeave = name === "escape" || (name === "q" && !editing());
    if (!isLeave) setLeaving(null);
    if (isLeave) {
      own();
      leave(name === "q" ? "q" : "escape");
    } else if (name === "f" && !editing() && selected()?.kind === "entry") {
      own();
      forget(selected());
    } else if (name === "tab") {
      own();
      moveStep(event.shift ? -1 : 1);
    } else if (!editing() && (name === "left" || name === "h" || name === "right" || name === "l")) {
      // As the Menu's tabs: a field being edited has its own.
      own();
      moveStep(name === "left" || name === "h" ? -1 : 1);
    } else if ((down || up) && step() === FIXED_STEPS.save.id) {
      // The Summary's list scrolls when it is longer than the step.
      own();
      stepList?.scrollBy({ x: 0, y: down ? 1 : -1 });
    } else if ((down || up) && selectable().length > 0) {
      own();
      const count = selectable().length;
      setCursor(at => (Math.min(at, count - 1) + (down ? 1 : count - 1)) % count);
    } else if (name === "return") {
      own();
      if (step() === FIXED_STEPS.save.id) save();
      else activate(selected());
    }
  });

  /** The banner above the card: what the row with the keyboard is for, or what Save does. */
  const saveExplanation = props.firstRun
    ? "Enter saves these changes. Esc keeps the defaults instead, and this setup doesn't open again."
    : "Enter saves these changes. Esc closes the setup without them.";
  /** Something still needed: what saving it as it is means. */
  const neededExplanation =
    "Enter saves anyway. A provider under Still needed shows less, or nothing, until it has it.";
  /** Nothing changed: the first time, Save still writes the defaults, and the setup doesn't open again. */
  const unchangedExplanation = props.firstRun
    ? "Nothing changed. Enter or Esc keeps the defaults, and this setup doesn't open again."
    : "Nothing changed. Enter or Esc closes the setup.";
  const failedExplanation = "The settings file couldn't be written. Nothing is saved yet. Enter tries again.";
  /** On the Summary, Enter is beside it: it says so without naming the step. */
  const leaveExplanation = (key: "Esc" | "q", onSummary = false) =>
    `${key} again ${key === "q" ? "quits codepulse" : props.firstRun ? "keeps the defaults" : "closes the setup"} without these changes. Enter${onSummary ? "" : " on the Summary"} saves them.`;
  /** The banner's text lines: as many as the longest explanation takes, so the card under it never moves. */
  const bannerLines = Math.max(
    ...[
      ...[...welcomeRows, ...generalRows, ...themeRows, ...untrack(preferenceRows)].map(row =>
        row.kind === "header" || row.kind === "note" ? "" : row.explanation,
      ),
      SETTING_EXPLANATIONS.dashboard,
      SETTING_EXPLANATIONS.dashboardWindow,
      ...props.providers.flatMap(provider => [
        providerExplanation(provider.name, provider.setup.shows),
        ...Object.values(provider.setup.explanations),
      ]),
      welcomeExplanation,
      copiedExplanation,
      saveExplanation,
      neededExplanation,
      unchangedExplanation,
      failedExplanation,
      leaveExplanation("Esc"),
      COPY_EXPLANATION,
    ].map(text => wrapWords(text, BANNER_TEXT_WIDTH).length),
  );
  /**
   * What a refused value is in the field's words: what its placeholder asks for (`Enter console address…`: console
   * address), else its list's noun (`job`, which says a duplicate is listed) or its label.
   */
  const listNoun = (row: SelectableRow) =>
    (row.label.startsWith("New ") ? row.label.slice(4) : row.label).toLowerCase();
  const refusedNoun = (row: SelectableRow) =>
    (row.kind === "text" ? /^Enter (.+?)…$/.exec(row.placeholder)?.[1] : undefined) ?? listNoun(row);
  /** The same entry, as the lists compare them: an address with or without its trailing slash. */
  const sameEntry = (value: string) => value.trim().replace(/\/+$/, "");
  /** The typed value is one the list has already. */
  const listedAlready = () => {
    const value = sameEntry(typed());
    return value !== "" && selectable().some(other => other.kind === "entry" && sameEntry(other.value()) === value);
  };
  /** The banner's title for a refused value: what is wrong with it. */
  const refusalTitle = (row: SelectableRow): string => {
    if (row.kind === "text" && row.listFirst) return "No repository with settings has this name";
    return listedAlready() ? "Already listed" : `Not a valid ${refusedNoun(row)}`;
  };
  const refusal = (row: SelectableRow): string => {
    if (row.kind !== "text") return row.explanation;
    if (row.listFirst) return "Only a repository with settings can be copied. The list names each one.";
    return listedAlready() ? `The list has this ${listNoun(row)} already.` : row.explanation;
  };
  const banner = (): { kind: "info" | "error" | "warning"; title: string; message: string } => {
    const row = selected();
    const away = leaving();
    const [kind, title, explanation]: ["info" | "error" | "warning", string, string] = away
      ? [
          "warning",
          away === "q" ? "Quit without saving?" : props.firstRun ? "Keep the defaults?" : "Close without saving?",
          leaveExplanation(away === "q" ? "q" : "Esc", step() === FIXED_STEPS.save.id),
        ]
      : row && editing() && refused()
        ? // Why Enter did nothing: the reason where it is known, else what the field is for says what it takes.
          ["error", refusalTitle(row), refusal(row)]
        : step() === FIXED_STEPS.welcome.id && !editing()
          ? // A welcome, until Copy from opens: then what it takes.
            copied()
            ? // After a pick, what it did.
              ["info", `Copied from ${copied()}`, copiedExplanation]
            : ["info", props.firstRun ? "New repository" : "Guided setup", welcomeExplanation]
          : step() !== FIXED_STEPS.save.id && row
            ? [
                "info",
                row.kind === "theme" ? "Colour theme" : row.kind === "toggle" && row.title ? row.title : row.label,
                row.explanation,
              ]
            : saveFailed()
              ? ["error", FIXED_STEPS.save.label, failedExplanation]
              : [
                  "info",
                  FIXED_STEPS.save.label,
                  changes().length === 0
                    ? unchangedExplanation
                    : needs().length > 0
                      ? neededExplanation
                      : saveExplanation,
                ];
    const lines = wrapWords(explanation, BANNER_TEXT_WIDTH);
    // A blank line is a space: an empty one takes no room.
    return {
      kind,
      title,
      message: [...lines, ...Array(Math.max(0, bannerLines - lines.length)).fill(" ")].join("\n"),
    };
  };

  /** As the Menu's: what Enter does first, then switching steps and moving, then leaving. The least needed go first. */
  const footer = (): { action: FooterHint[]; rest: FooterHint[]; widest: FooterHint[] } => {
    if (editing()) {
      const row = selected();
      // What its list offers: not what it would refuse (a job already listed), as the list leaves it out, and only what
      // holds the text typed since it opened, as the list narrows.
      const listed =
        row?.kind === "text" &&
        matchingSuggestions(
          row.suggestions().filter(suggestion => !row.accepts || row.accepts(suggestion.value)),
          typed() === row.value() ? "" : typed(),
        ).length > 0;
      // As the list is: open, ↑/↓ choose in it and Esc closes it; closed, ↓ opens it and Esc leaves the field.
      return {
        action: [],
        widest: [],
        rest: listOpen()
          ? [
              { key: "enter", desc: " confirm", rank: 1 },
              { key: "↑/↓", desc: " navigate", rank: 1 },
              { key: "esc", desc: " close list", rank: 1 },
            ]
          : [
              { key: "enter", desc: " confirm", rank: 1 },
              ...(listed ? [{ key: "↓", desc: " open list", rank: 2 }] : []),
              // A list's field after an entry, or holding one it takes: Esc keeps it, so it is done, not cancelling.
              {
                key: "esc",
                desc: row?.kind === "text" && row.adds && (added() || canAdd(row)) ? " done" : " cancel",
                rank: 1,
              },
            ],
      };
    }
    const switching = { key: "←/→", desc: " switch step", rank: 2 };
    const navigate = { key: "↑/↓", desc: " navigate", rank: 1 };
    // As the Menu's: Esc closes. Pressed or clicked, the same question with changes made.
    const close = { key: "esc", desc: " close", rank: 1, run: () => leave("escape") };
    // As the project list and the cache screen: the app can always be left.
    const quit = { key: "q", desc: " quit", rank: 1, run: () => leave("q") };
    if (step() === FIXED_STEPS.save.id) {
      // ↑/↓ scroll the Summary when it is longer than the step.
      const scroll = moreAbove() || moreBelow() ? [{ key: "↑/↓", desc: " scroll", rank: 1 }] : [];
      const action = [{ key: "enter", desc: " save", rank: 1, run: save }];
      return { action, widest: action, rest: [switching, ...scroll, close, quit] };
    }
    const enterOf = (row: SelectableRow | undefined): FooterHint[] =>
      row?.kind === "text"
        ? // A field that takes only what its list has (Copy from) selects, as the theme dialog does.
          [{ key: "enter", desc: row.listFirst ? " select" : " edit", rank: 1, run: () => activate(row) }]
        : // As the Menu's footer says them.
          row?.kind === "cycle" && !isFixed(row)
          ? [{ key: "enter", desc: " cycle", rank: 1, run: () => activate(row) }]
          : row?.kind === "toggle" && !row.disabled?.()
            ? [{ key: "enter", desc: " toggle", rank: 1, run: () => activate(row) }]
            : row?.kind === "theme"
              ? [{ key: "enter", desc: " select", rank: 1, run: () => activate(row) }]
              : row?.kind === "info" && row.copyable?.()
                ? [{ key: "enter", desc: " copy", rank: 1, run: () => activate(row) }]
                : row?.kind === "entry"
                  ? [
                      { key: "enter", desc: " copy", rank: 1, run: () => activate(row) },
                      { key: "f", desc: " remove", rank: 1, run: () => forget(row) },
                    ]
                  : [];
    // The same on every row and step: only the action before them changes, on its left.
    const widest = selectable()
      .map(enterOf)
      .reduce((most, hints) => (hintsWidth(hints) > hintsWidth(most) ? hints : most), []);
    // ↑/↓ only where there is another row to move to (not on Welcome with Copy from alone, or a provider turned off).
    const moves = selectable().length > 1 || moreAbove() || moreBelow() ? [navigate] : [];
    return { action: enterOf(selected()), widest, rest: [switching, ...moves, close, quit] };
  };
  /**
   * The footer's lines, never wider than the card: one when the step's widest action and the rest fit it, else what
   * Enter does with switching steps and moving, then leaving under them. Decided for the step, so moving between its
   * rows changes only the action.
   */
  const footerLines = (): FooterHint[][] => {
    const { action, rest, widest } = footer();
    const fit = (hints: FooterHint[]) => {
      const kept = new Set(fitHints(hints, LOGO_WIDTH));
      return hints.filter(hint => kept.has(hint));
    };
    // A field's hints are its own, on one line while they fit. A step's leave on the second line on every step (the
    // Summary's too), so esc and q stay where they were.
    if (editing() && hintsWidth([...widest, ...rest]) <= LOGO_WIDTH) return [fit([...action, ...rest])];
    const leaving = rest.filter(hint => hint.key === "esc" || hint.key === "q");
    return [fit([...action, ...rest.filter(hint => !leaving.includes(hint))]), fit(leaving)];
  };

  /** Whether a step's rows have a ✓ or ✗ column, as the Menu's provider rows have. */
  const marked = () => current().provider !== undefined;

  /** A provider's ✓ or ✗, as the Menu's: none before it is known. */
  const markText = (mark: (() => boolean | null) | undefined) => {
    const valid = mark?.();
    return (
      <text selectable={false} flexShrink={0} width={MARK_WIDTH} wrapMode="none" fg={valid ? t().success : t().error}>
        {valid === true ? " ✓" : valid === false ? " ✗" : "  "}
      </text>
    );
  };

  /** A row's columns as the Menu draws them: the label, then the value right-aligned, then its mark on a provider's. */
  const columns = (label: string, labelColor: () => string, value: JSX.Element, mark?: () => boolean | null) => (
    <>
      <text selectable={false} flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={labelColor()}>
        {label}
      </text>
      <box
        width={VALUE_WIDTH - (marked() ? MARK_WIDTH : 0)}
        flexShrink={0}
        flexDirection="row"
        justifyContent="flex-end"
      >
        {value}
      </box>
      <Show when={marked()}>{markText(mark)}</Show>
    </>
  );
  /** The room a value has: less its mark's on a provider's step. */
  const valueRoom = () => VALUE_WIDTH - (marked() ? MARK_WIDTH : 0);

  /** A value, read as it changes: Enter cycles it in place. */
  const valueText = (text: () => string, color: () => string = () => t().foreground, keepStart = false) => (
    <text selectable={false} wrapMode="none" fg={color()}>
      {keepStart ? clipRight(text(), valueRoom()) : clipLeft(text(), valueRoom())}
    </text>
  );

  const renderRow = (row: SetupRow, first: boolean, next: SetupRow | undefined) => {
    if (row.kind === "note")
      return (
        <box flexDirection="column" paddingX={4}>
          <For each={wrapWords(row.text, ROW_WIDTH)}>
            {line => (
              <text wrapMode="none" fg={t().foreground}>
                {line}
              </text>
            )}
          </For>
          {/* A line between it and a row: a header brings its own. */}
          <Show when={next && next.kind !== "header"}>
            <box height={1} />
          </Show>
        </box>
      );
    if (row.kind === "header")
      return (
        <box flexDirection="column" paddingX={4}>
          <Show when={!first}>
            <box height={1} />
          </Show>
          <text wrapMode="none" fg={t().accent}>
            <strong>{row.label}</strong>
          </text>
        </box>
      );
    const isSelected = () => selected() === row;
    const edited = () => isSelected() && editing();
    /** A value cut to its column, whole: under the mouse in a tooltip. */
    const whole = (): string | null => {
      const [value, room] =
        row.kind === "info"
          ? [row.value(), row.labelled ? valueRoom() : ROW_WIDTH]
          : row.kind === "text"
            ? [row.value(), valueRoom()]
            : row.kind === "entry"
              ? [row.value(), ROW_WIDTH - 2]
              : ["", VALUE_WIDTH];
      return !edited() && value.length > room ? value : null;
    };
    const labelColor = () => (isSelected() ? t().accent : t().foreground);
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: ↑/↓ and Enter do the same from the keyboard.
      // biome-ignore lint/a11y/useKeyWithMouseEvents: ↑/↓ and Enter do the same from the keyboard.
      <box
        ref={(el: Renderable) => rowRefs.set(row, el)}
        flexDirection="row"
        height={1}
        flexShrink={0}
        paddingX={4}
        // As the Menu's: an edited row in the active colour, its input the same.
        backgroundColor={
          edited() ? t().backgroundElementActive : isSelected() || hovered() === row ? t().backgroundElement : undefined
        }
        onMouseOver={(event: MouseEvent) => {
          setHovered(row);
          const text = whole();
          hoverTip(event.target, text ? { text } : null);
        }}
        onMouseOut={() => {
          setHovered(null);
          hoverTip(null);
        }}
        onMouseDown={(event: MouseEvent) => {
          if (event.button !== MouseButton.LEFT || edited()) return;
          // Kept here, as the Menu's rows keep theirs: a click changes the row, it selects no text.
          event.stopPropagation();
          event.preventDefault();
          // A click on the selected row changes it, as Enter does. Another's selects it.
          if (isSelected()) activate(row);
          else {
            leaveField();
            setCursor(selectable().indexOf(row));
          }
        }}
      >
        <Switch>
          <Match when={row.kind === "info" && !row.labelled && row}>
            {info => (
              <text
                selectable={false}
                flexGrow={1}
                wrapMode="none"
                fg={isSelected() ? t().foreground : t().foregroundMuted}
              >
                {clipLeft(info().value(), ROW_WIDTH)}
              </text>
            )}
          </Match>
          <Match when={row.kind === "info" && row}>
            {info =>
              columns(
                info().label,
                labelColor,
                // As the Menu's: ✓ copied in its place a moment after Enter.
                <Show
                  when={copiedLabel() === info().label}
                  fallback={valueText(info().value, () => t().foregroundMuted)}
                >
                  <text selectable={false} wrapMode="none" bg={t().primary} fg={t().background}>
                    {COPIED}
                  </text>
                </Show>,
                info().mark,
              )
            }
          </Match>
          <Match when={row.kind === "entry" && row}>
            {entry => {
              // As the Menu's: ✓ copied at its end a moment, the value cut to make room.
              const copied = () => copiedLabel() === entry().label;
              return (
                <>
                  <text
                    selectable={false}
                    flexGrow={1}
                    flexShrink={1}
                    wrapMode="none"
                    fg={isSelected() ? t().accent : t().foreground}
                  >
                    {`· ${clipLeft(entry().value(), ROW_WIDTH - 2 - (copied() ? COPIED.length : 0))}`}
                  </text>
                  <Show when={copied()}>
                    <text selectable={false} flexShrink={0} wrapMode="none" bg={t().primary} fg={t().background}>
                      {COPIED}
                    </text>
                  </Show>
                </>
              );
            }}
          </Match>
          <Match when={edited() && row.kind === "text" && row}>
            {field => {
              // Worked out once as the field opens, not at each key typed.
              // What it would refuse (a job already listed) isn't offered.
              const offered = createMemo(() => {
                const { accepts } = field();
                const all = field().suggestions();
                return accepts ? all.filter(suggestion => accepts(suggestion.value)) : all;
              });
              return (
                <>
                  <text selectable={false} flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={t().accent}>
                    {field().label}
                  </text>
                  <DropdownField
                    initial={field().value()}
                    placeholder={field().placeholder}
                    maxLength={field().maxLength}
                    width={valueRoom()}
                    // Wider than the field only as a value needs, at most to the label's column: a job's address.
                    listRoom={ROW_WIDTH - (marked() ? MARK_WIDTH : 0) - 2}
                    suggestions={offered()}
                    listFirst={field().listFirst}
                    // Over the ✓ or ✗ column too, and above the field when it would run past the step.
                    listOverhang={marked() ? MARK_WIDTH : 0}
                    // Inside the card, its version line covered whole: past the card, the list opens above.
                    listBottom={() => (stepList ? stepList.screenY + STEP_HEIGHT + 3 : undefined)}
                    onListChange={setListOpen}
                    onSubmit={value => {
                      // The row, read once: closing the field ends this branch, and reading `field` after it is stale.
                      const row = field();
                      // Nothing chosen in a list it takes only from (Copy from), or what it holds, or nothing more to
                      // add to a list (New job, open again after an entry): closed, as Esc.
                      const nothing = !value.trim() || value.trim() === row.value();
                      if ((row.listFirst && nothing) || (row.adds && !value.trim())) {
                        setEditing(false);
                        setRefused(false);
                        return;
                      }
                      // What it can't take (a job already listed) keeps the field open, as the Menu's, and the banner
                      // says why.
                      if (row.accepts && !row.accepts(value)) {
                        setRefused(true);
                        return;
                      }
                      row.set(value.trim());
                      setEditing(false);
                      // A field adding to a list opens again, empty, for the next one: letters typed next are its.
                      if (row.adds && value.trim()) {
                        setTyped("");
                        setAdded(true);
                        setEditing(true);
                      }
                    }}
                    onCancel={() => {
                      // A list's field: what it holds is added, as leaving it for another row does. Elsewhere Esc
                      // cancels, as the Menu's.
                      const row = field();
                      if (row.adds && canAdd(row)) row.set(typed().trim());
                      setEditing(false);
                      setRefused(false);
                    }}
                    onInput={value => {
                      setTyped(value);
                      setRefused(false);
                    }}
                  />
                  <Show when={marked()}>{markText(() => (refused() ? false : null))}</Show>
                </>
              );
            }}
          </Match>
          <Match when={row.kind === "text" && row}>
            {text =>
              columns(
                text().label,
                labelColor,
                valueText(
                  () => text().value() || text().placeholder,
                  () => (text().value() ? t().foreground : t().foregroundMuted),
                  text().keepStart,
                ),
                text().mark,
              )
            }
          </Match>
          <Match when={row.kind === "theme" && row}>
            {theme => {
              const picked = () => preferences().theme === theme().id;
              const lit = () => isSelected() || hovered() === row;
              return (
                <>
                  <text selectable={false} flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={labelColor()}>
                    {theme().label}
                  </text>
                  {/* As the theme dialog's: the picked one ✓ in its accent, the one under the cursor a swatch of it. */}
                  <text selectable={false} flexShrink={0} wrapMode="none" fg={theme().accent ?? t().accent}>
                    {"  "}
                    <span
                      style={{
                        fg: picked() ? t().background : undefined,
                        bg: picked() ? (theme().accent ?? t().accent) : undefined,
                      }}
                    >
                      {picked() ? "✓" : lit() ? "█" : " "}
                    </span>
                  </text>
                </>
              );
            }}
          </Match>
          <Match when={row.kind === "cycle" && row}>
            {cycle =>
              columns(
                cycle().label,
                labelColor,
                isFixed(cycle())
                  ? valueText(cycle().value, () => t().foregroundMuted)
                  : valueText(() => `[${cycle().value()}]`),
              )
            }
          </Match>
          <Match when={row.kind === "toggle" && row}>
            {toggle =>
              columns(
                toggle().label,
                labelColor,
                valueText(
                  () => `[${onOff(toggle().value())}]`,
                  () => (toggle().disabled?.() ? t().foregroundMuted : t().foreground),
                ),
                toggle().mark,
              )
            }
          </Match>
        </Switch>
      </box>
    );
  };

  /** A header of the Summary's, as a step's: a blank line above it unless it is the first. */
  const summaryHeader = (label: string, spaced: boolean) => (
    <box flexDirection="column" paddingX={4}>
      <Show when={spaced}>
        <box height={1} />
      </Show>
      <text wrapMode="none" fg={t().accent}>
        <strong>{label}</strong>
      </text>
    </box>
  );
  /** A row of the Summary's: a name, then what it says right-aligned. */
  const summaryRow = (label: string, value: string, color: () => string) => (
    <box flexDirection="row" height={1} flexShrink={0} paddingX={4}>
      <text wrapMode="none" fg={t().foreground}>
        {truncateCells(label, 24)}
      </text>
      <box flexGrow={1} />
      <text wrapMode="none" fg={color()}>
        {cutValue(value, ROW_WIDTH - Math.min(label.length, 24) - 2)}
      </text>
    </box>
  );
  /**
   * The Summary's columns for what changes now: one for every step, so the arrows line up, but a step whose values the
   * shared columns would cut (a long label elsewhere) gets its own.
   */
  const summaryColumns = createMemo(() => {
    const shared = changeColumns(changes());
    const fits = (change: Change) =>
      change.label.length <= shared.label &&
      (change.entry
        ? change.after.length <= shared.before + ARROW.length + shared.after
        : change.before.length <= shared.before && change.after.length <= shared.after);
    const bySection = new Map<string, Change[]>();
    for (const change of changes()) bySection.set(change.section, [...(bySection.get(change.section) ?? []), change]);
    return new Map([...bySection].map(([section, rows]) => [section, rows.every(fits) ? shared : changeColumns(rows)]));
  });
  /** A step's name over its changes in the Summary, what it notes muted after it (`stays off`). */
  const changeSection = (change: Change) => (
    <box flexDirection="row" height={1} flexShrink={0} paddingX={4}>
      <text wrapMode="none" fg={t().foreground}>
        <strong>{change.section}</strong>
        <Show when={change.note}>
          <span style={{ fg: t().foregroundMuted }}>{`  ${change.note}`}</span>
        </Show>
      </text>
    </box>
  );
  /**
   * A change, under its step's name: its label, then before → after in the columns every row shares, or a list's entry
   * alone. Each cut only as far as its column needs, whole under the mouse.
   */
  const changeRow = (change: Change) => {
    const columns = summaryColumns().get(change.section) ?? changeColumns([change]);
    const label = truncateCells(change.label, columns.label);
    // An entry takes the room of both values and the arrow.
    const entryRoom = columns.before + ARROW.length + columns.after;
    const before = change.entry ? "" : cutValue(change.before, columns.before);
    const after = cutValue(change.after, change.entry ? entryRoom : columns.after);
    const isCut = label !== change.label || (!change.entry && before !== change.before) || after !== change.after;
    const whole = change.entry
      ? `${change.section} ${change.label}: ${change.after}`
      : `${change.section} ${change.label}: ${change.before} → ${change.after}`;
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: the tooltip only shows what is cut.
      // biome-ignore lint/a11y/useKeyWithMouseEvents: the tooltip only shows what is cut.
      <box
        flexDirection="row"
        height={1}
        flexShrink={0}
        paddingLeft={4 + SUMMARY_INDENT}
        paddingRight={4}
        onMouseOver={(event: MouseEvent) => hoverTip(event.target, isCut ? { text: whole } : null)}
        onMouseOut={() => hoverTip(null)}
      >
        <text wrapMode="none" width={columns.label + 2} flexShrink={0} fg={t().foreground}>
          {label}
        </text>
        <Show
          when={!change.entry}
          fallback={
            <text wrapMode="none" fg={t().foreground}>
              {after}
            </text>
          }
        >
          {/* The value before right-aligned in its column, so the arrows line up. */}
          <text wrapMode="none" fg={t().foregroundMuted}>
            {`${before.padStart(columns.before)}${ARROW}`}
            <span style={{ fg: t().foreground }}>{after}</span>
          </text>
        </Show>
      </box>
    );
  };

  /** Whether a step's badge shows ✗: a provider turned on that still needs something (the Summary says what). */
  const missing = (info: StepInfo) =>
    info.provider !== undefined && needs().some(need => need.name === info.provider?.name);
  /** A step's badge: its name, a provider's ✗ while it still needs something, a column of padding either side. */
  const badgeParts = (info: StepInfo) => [
    { text: ` ${info.label}`, mark: false },
    ...(missing(info) ? [{ text: " ✗", mark: true }] : []),
    { text: " ", mark: false },
  ];
  /** Each badge's column in the band's whole line, one column between them. */
  const bandLayout = createMemo(() => {
    let x = 0;
    return allSteps.map(info => {
      const width = badgeParts(info).reduce((sum, part) => sum + part.text.length, 0);
      const at = { info, x, width };
      x += width + 1;
      return at;
    });
  });
  /** Whether the badges need more than the room: then an arrow at each end, the band between them. */
  const overflows = createMemo(() => {
    const last = bandLayout().at(-1);
    return last !== undefined && last.x + last.width > BADGE_ROOM;
  });
  /** The band: the room, less the arrows (` ◂ `) and a column beside each when they are there. */
  const bandWidth = () => (overflows() ? BADGE_ROOM - 2 * (ARROW_WIDTH + 1) : BADGE_ROOM);
  /**
   * The band's first column, always a badge's start, so its left edge never cuts one: where it was, moved a badge at a
   * time as little as shows the current step's badge whole with its neighbours on both sides (a click on an arrow or a
   * badge, ←/→, a ✗ appearing), so the step a move goes to next is in view. A badge cut at the right edge sits beside ▸.
   */
  const bandPosition = createMemo<{ at: number; index: number }>(
    previous => {
      const all = bandLayout();
      const index = all.findIndex(badge => badge.info.id === step());
      if (index < 0) return { at: 0, index: 0 };
      const starts = all.map(badge => badge.x);
      // The first badge start from which `end` shows: the band's end at or past it.
      const showing = (end: number) => starts.find(start => start + bandWidth() >= end) ?? 0;
      // Where it was, on a badge's start (a ✗ appearing moves the badges).
      let at = [...starts].reverse().find(start => start <= previous.at) ?? 0;
      const before = all[Math.max(0, index - 1)];
      const after = all[Math.min(all.length - 1, index + 1)];
      const showBefore = () => {
        if (before.x < at) at = before.x;
      };
      const showAfter = () => {
        if (after.x + after.width > at + bandWidth()) at = showing(after.x + after.width);
      };
      // Where both neighbours don't fit, the one the move goes on to wins: the later the one that stays.
      if (index < previous.index) {
        showAfter();
        showBefore();
      } else {
        showBefore();
        showAfter();
      }
      // Never past the current badge's start: it shows whole even where its neighbours don't fit beside it.
      if (all[index].x < at) at = all[index].x;
      return { at, index };
    },
    { at: 0, index: 0 },
  );
  const bandScroll = () => bandPosition().at;
  /** The badges not shown whole before the band (`-1`) or after it (`1`), in the steps' order. */
  const hiddenSteps = (direction: -1 | 1) =>
    bandLayout()
      // Its name and ✗, not the padding around them: a badge missing only a column of padding shows whole.
      .filter(badge =>
        direction < 0 ? badge.x + 1 < bandScroll() : badge.x + badge.width - 1 > bandScroll() + bandWidth(),
      )
      .map(badge => badge.info);
  /**
   * What of each badge the band shows. A badge at its edge is cut there, with `…` where its name or ✗ is cut, as every
   * cut value in the app (`S…`), so a scrap never reads as a word (`Git` of GitHub) or a lone ✗. Too little of it for a
   * letter, it is drawn without (`stub`): `…` alone where it has the room, empty in a column, so the band never ends in
   * a gap before ▸.
   */
  const bandPieces = createMemo(() => {
    const from = bandScroll();
    return bandLayout().flatMap(badge => {
      const start = Math.max(badge.x, from);
      let end = Math.min(badge.x + badge.width, from + bandWidth());
      const nameStart = badge.x + 1;
      const nameEnd = nameStart + badge.info.label.length;
      const cutStart = start > badge.x + 1;
      // Only its ✗ past the edge: the name shows whole, without the ✗ (the arrow's tooltip names it), never `Jenkin…`.
      const markOnly = end < badge.x + badge.width - 1 && end >= nameEnd;
      if (markOnly) end = nameEnd;
      const cutEnd = !markOnly && end < badge.x + badge.width - 1;
      // The letters left once a cut edge's is `…`.
      const letters =
        Math.min(end, nameEnd) - Math.max(start, nameStart) - (cutStart ? 1 : 0) - (cutEnd && end <= nameEnd ? 1 : 0);
      const stub = letters < MIN_BADGE_LETTERS;
      if (stub && end <= start) return [];
      return [
        {
          info: badge.info,
          left: start - from,
          from: start - badge.x,
          to: end - badge.x,
          cutStart,
          cutEnd,
          markOnly,
          stub,
        },
      ];
    });
  });
  const stepIndex = () => allSteps.findIndex(info => info.id === step());
  /**
   * After a click on the band its tooltips wait for the mouse to move: the band scrolls under a still pointer, and what
   * lands there was never pointed at (a ref, not a signal: nothing redraws for it).
   */
  const bandTips = { quiet: false };
  /** The card, so the band's tooltips stay on it: they end by its right edge. */
  let card: BoxRenderable | undefined;
  const cardEnd = () => (card ? card.screenX + card.width : undefined);
  /**
   * An arrow at an end of the band, there while the badges overflow: the previous or next step, as ←/→, in the
   * foreground while there is one, muted when not. Under the mouse, the badges not shown whole on its side, as the
   * project bar's, again once the mouse moves after a click.
   */
  const stepArrow = (direction: -1 | 1) => {
    const id = direction < 0 ? "◂" : "▸";
    const enabled = () => (direction < 0 ? stepIndex() > 0 : stepIndex() < allSteps.length - 1);
    const lit = () => enabled() && hoveredStep() === id;
    const hint = () => (direction < 0 ? "click for the previous step" : "click for the next step");
    const tip = badgeTip(
      () => hiddenSteps(direction).map(info => ({ name: `${info.label}${missing(info) ? " ✗" : ""}`, dimmed: true })),
      () => CARD_TIP_ROOM,
      hint,
      // Over the banner on the Summary, not over what it still needs.
      () => step() === FIXED_STEPS.save.id,
      cardEnd,
    );
    const showTip = (target: Renderable | null) => {
      if (!enabled()) tip(null);
      else if (hiddenSteps(direction).length > 0) tip(target);
      else hintTip(hint, cardEnd)(target);
    };
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: ←/→ move between steps.
      // biome-ignore lint/a11y/useKeyWithMouseEvents: ←/→ move between steps.
      <box
        flexShrink={0}
        width={ARROW_WIDTH}
        backgroundColor={lit() ? t().backgroundElementActive : t().backgroundElement}
        onMouseOver={(event: MouseEvent) => {
          if (!enabled()) return;
          setHoveredStep(id);
          if (!bandTips.quiet) showTip(event.target);
        }}
        onMouseMove={(event: MouseEvent) => {
          if (!bandTips.quiet || !enabled()) return;
          bandTips.quiet = false;
          showTip(event.target);
        }}
        onMouseOut={() => {
          setHoveredStep(null);
          tip(null);
        }}
        onMouseDown={(event: MouseEvent) => {
          if (event.button !== MouseButton.LEFT || !enabled()) return;
          event.stopPropagation();
          moveStep(direction);
          // Over the step it opened: closed until the mouse moves, then naming what it hides now.
          bandTips.quiet = true;
          tip(null);
        }}
      >
        <text selectable={false} wrapMode="none" fg={enabled() ? t().foreground : t().foregroundMuted}>
          {` ${id} `}
        </text>
      </box>
    );
  };
  /**
   * A step's badge in the band, or what of it shows at an edge: as the Menu's tabs, muted, lighter under the mouse, the
   * current one in the accent, a provider's ✗ in red.
   */
  const stepBadge = (piece: {
    info: StepInfo;
    left: number;
    from: number;
    to: number;
    cutStart: boolean;
    cutEnd: boolean;
    /** Its name whole, its ✗ past the edge. */
    markOnly: boolean;
    /** Too little of it to show letters: drawn empty. */
    stub: boolean;
  }) => {
    const info = piece.info;
    const isCurrent = () => step() === info.id;
    const lit = () => !isCurrent() && hoveredStep() === info.id;
    /** What shows of it, `…` where it is cut. */
    const parts = () => {
      const sliced = sliceParts(badgeParts(info), piece.from, piece.to);
      // No letter shows: blank, its `…` where it has more than its padding's column.
      const shown = piece.stub
        ? sliced.map(part => ({ ...part, text: " ".repeat(part.text.length), mark: false }))
        : sliced;
      if (piece.stub && piece.to - piece.from < 2) return shown;
      const first = shown[0];
      const last = shown[shown.length - 1];
      if (piece.cutStart && first) shown[0] = { ...first, text: `…${first.text.slice(1)}`, mark: false };
      if (piece.cutEnd && last) shown[shown.length - 1] = { ...last, text: `${last.text.slice(0, -1)}…`, mark: false };
      return shown;
    };
    /** A cut badge under the mouse, or one whose ✗ is past the edge: its whole name in the tooltip, as a cut value's. */
    const tip = badgeTip(
      () => [{ name: `${info.label}${missing(info) ? " ✗" : ""}`, dimmed: true }],
      () => CARD_TIP_ROOM,
      undefined,
      undefined,
      cardEnd,
    );
    const tipped = piece.cutStart || piece.cutEnd || piece.markOnly || piece.stub;
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: ←/→, tab and shift tab move between steps.
      // biome-ignore lint/a11y/useKeyWithMouseEvents: ←/→, tab and shift tab move between steps.
      <box
        position="absolute"
        left={piece.left}
        flexShrink={0}
        backgroundColor={isCurrent() ? t().accent : lit() ? t().backgroundElementActive : t().backgroundElement}
        onMouseOver={(event: MouseEvent) => {
          setHoveredStep(info.id);
          if (!bandTips.quiet && tipped) tip(event.target);
        }}
        onMouseMove={(event: MouseEvent) => {
          if (!bandTips.quiet) return;
          bandTips.quiet = false;
          if (tipped) tip(event.target);
        }}
        onMouseOut={() => {
          setHoveredStep(null);
          tip(null);
        }}
        onMouseDown={(event: MouseEvent) => {
          if (event.button !== MouseButton.LEFT) return;
          event.stopPropagation();
          bandTips.quiet = true;
          tip(null);
          goTo(info.id);
        }}
      >
        <text
          selectable={false}
          wrapMode="none"
          fg={isCurrent() ? t().background : lit() ? t().foreground : t().foregroundMuted}
        >
          <For each={parts()}>
            {part =>
              part.mark ? (
                <span style={{ fg: isCurrent() ? t().background : t().error }}>{part.text}</span>
              ) : isCurrent() ? (
                <strong>{part.text}</strong>
              ) : (
                part.text
              )
            }
          </For>
        </text>
      </box>
    );
  };

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={t().backgroundPanel}>
      <box flexGrow={1} flexDirection="column" justifyContent="center" alignItems="center">
        <Show when={dimensions().height >= LOGO_MIN_HEIGHT}>
          <LogoBanner />
          <box height={2} />
        </Show>

        <box width={LOGO_WIDTH}>
          <MessageBox kind={banner().kind} title={banner().title} message={banner().message} />
        </box>
        <box height={1} />

        <box
          ref={box => {
            card = box;
          }}
          width={LOGO_WIDTH}
          flexDirection="column"
          backgroundColor={t().background}
          paddingX={1}
          paddingY={1}
          border={["left"]}
          borderStyle="single"
          borderColor={t().accent}
        >
          {/* The steps in one line: when they need more room, an arrow at each end, the badges between them cut at the edges. */}
          <box flexDirection="row" height={1} flexShrink={0} paddingX={4}>
            <Show when={overflows()}>
              {stepArrow(-1)}
              <box width={1} />
            </Show>
            <box width={bandWidth()} height={1} flexShrink={0}>
              <For each={bandPieces()}>{piece => stepBadge(piece)}</For>
            </box>
            <Show when={overflows()}>
              <box width={1} />
              {stepArrow(1)}
            </Show>
          </box>
          <box height={1} />

          {/* Every step as tall: the card and the banner above it never move. What is longer scrolls. */}
          <scrollbox
            ref={attachStepList}
            height={STEP_HEIGHT}
            flexShrink={0}
            scrollY
            scrollX={false}
            verticalScrollbarOptions={{ visible: false }}
          >
            <box flexDirection="column">
              <For each={rows()}>{(row, at) => renderRow(row, at() === 0, rows()[at() + 1])}</For>
              <Show when={step() === FIXED_STEPS.save.id}>
                {/* What a provider on still needs, first: Enter saves anyway, it shows once it has them. */}
                <Show when={needs().length > 0}>
                  {summaryHeader("Still needed", false)}
                  <For each={needs()}>
                    {need => summaryRow(need.name, neededPhrase(need.missing, need.tools), () => t().warning)}
                  </For>
                </Show>
                {summaryHeader("Changes", needs().length > 0)}
                <Show
                  when={changes().length > 0}
                  fallback={
                    <box paddingX={4}>
                      <text wrapMode="none" fg={t().foregroundMuted}>
                        None
                      </text>
                    </box>
                  }
                >
                  {/* Each step's name above its first change. */}
                  <For each={changes()}>
                    {(change, at) => (
                      <>
                        <Show when={changes()[at() - 1]?.section !== change.section}>{changeSection(change)}</Show>
                        {changeRow(change)}
                      </>
                    )}
                  </For>
                </Show>
              </Show>
            </box>
          </scrollbox>

          <box height={1} />
          <box flexDirection="row" paddingX={4}>
            {/* Always there, its width fixed: one arrow first, the second only both ways, so `more` never moves. */}
            <text wrapMode="none" width={MORE_WIDTH} fg={t().foregroundMuted}>
              {moreAbove() && moreBelow() ? "↑↓ more" : moreAbove() ? "↑  more" : moreBelow() ? "↓  more" : ""}
            </text>
            <box flexGrow={1} />
            <text wrapMode="none" fg={t().foregroundMuted}>
              {`v${packageJson.version}`}
            </text>
          </box>
        </box>

        <box height={1} />
        {/* As wide as the card, its right edge the card's: a second line when one doesn't hold it, room for it always. */}
        <box flexDirection="column" width={LOGO_WIDTH} height={FOOTER_LINES}>
          <For each={footerLines()}>
            {line => (
              <box flexDirection="row" height={1}>
                <box flexGrow={1} />
                <For each={line}>
                  {(hint, at) => (
                    <>
                      <Show when={at() > 0}>
                        <KeyHintSeparator />
                      </Show>
                      <KeyHint key={hint.key} desc={hint.desc} onClick={hint.run} />
                    </>
                  )}
                </For>
              </box>
            )}
          </For>
        </box>
      </box>
    </box>
  );
}
