import { MouseButton, type MouseEvent, type Renderable, type ScrollBoxRenderable } from "@opentui/core";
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
import { type KnownRepoInfo, REPO_METADATA_MAX_LENGTH } from "../../core/settings/config";
import type { SettingsSection } from "../../core/settings/provider-section";
import { appNameSuggestions, groupSuggestions, type Suggestion } from "../../core/settings/suggestions";
import type { SettingItem } from "../hooks/menu-items-types";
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
import { DropdownField } from "./dropdown-field";
import { useHoverTip } from "./hover-tip";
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
  /** The Dashboard turned on or off; undefined when it stays as it was. */
  dashboardEnabled?: boolean;
}

/** A provider as the setup offers it: a switch in the Providers step, and a step of its own while it is on. */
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
  /** What other repositories have for a row, by its label in `setup`. */
  suggestions: (label: string) => Suggestion[];
}

/** Another repository's settings as Copy from takes them, by its name as the project list shows it. */
export interface CopySource {
  name: string;
  /** Muted after its name in the list: its group. */
  note: string;
  group?: string;
  preferences: RepositoryPreferences;
  dashboardEnabled: boolean;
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
  /** Whether the Dashboard is on now. */
  dashboardEnabled: boolean;
  /** The other repositories with settings, to copy from: all but their app name and their lists. */
  sources: readonly CopySource[];
  /** Opened by itself, on a repository codepulse has no settings for. */
  firstRun: boolean;
  /** False when the settings couldn't be written: the setup stays open and says so. */
  onSave: (values: GuidedSetupValues) => boolean;
  /** Back to the app, nothing written. */
  onClose: () => void;
}

/** A step: General (a word on codepulse, Copy from, the Menu's Repository tab), the themes, the providers turned on, one per provider on, then the Summary. */
interface StepInfo {
  id: string;
  label: string;
  provider?: SetupProvider;
}
const FIXED_STEPS = {
  general: { id: "general", label: "General" },
  theme: { id: "theme", label: "Theme" },
  providers: { id: "providers", label: "Providers" },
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
 * Every step this tall, the tallest of the Repository's and the Preferences' rows and Save's usual list: the card and
 * the banner above it never move. What is longer (the themes, a provider's jobs, many changes) scrolls.
 */
const STEP_HEIGHT = 12;
/**
 * The steps' badges' room, the rows': the five steps with no provider on take two lines already, as one or more on do,
 * so neither line is ever empty and turning a provider on moves nothing.
 */
const BADGE_ROOM = LOGO_WIDTH - 1 - 2 - 8;
/** General's opening: what codepulse does, and that nothing is written before the Summary. */
const INTRODUCTION =
  "codepulse shows this repository's Git graph with its builds, deployments and scans. These steps set it up, and nothing is written before the Summary.";
const COPY_EXPLANATION =
  "Takes another repository's group, theme, preferences and sign-ins, never its app name or its lists.";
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

/** A provider's rows its step shows, from its Menu rows, under the step's headers. */
function providerItems(provider: SetupProvider, items: readonly SettingItem[]) {
  return provider.setup.sections.flatMap(section => {
    const found = section.rows.flatMap(label =>
      items.filter(item => named(item, label)).map(item => ({ item, key: label })),
    );
    return found.length > 0 ? [{ header: section.header, found }] : [];
  });
}

/** The steps' badges, a line at a time: as many as fit each line, whole, a column between them. */
function badgeLines<Step extends { label: string }>(steps: readonly Step[]): Step[][] {
  const lines: Step[][] = [];
  let width = 0;
  for (const info of steps) {
    const own = info.label.length + 2;
    const last = lines.at(-1);
    if (last && width + 1 + own <= BADGE_ROOM) {
      last.push(info);
      width += 1 + own;
    } else {
      lines.push([info]);
      width = own;
    }
  }
  return lines;
}

/** A provider's values as Save compares them, by label, and each list's entries, by its header. */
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
          section.header,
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
    const list = section.rows.find(label => label.endsWith("#"));
    if (list && !items.some(item => named(item, list))) needs.push(section.header);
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

const ARROW = "  →  ";
/** An address keeps its end (the job, the project), anything else its start. */
const cut = (value: string, width: number) =>
  value.includes("://") ? clipLeft(value, width) : truncateCells(value, width);
/**
 * A change on one row: its label, then before → after, each cut only as far as the row needs, the shorter whole.
 * `cut` says whether anything was.
 */
function changeLine(change: { label: string; before: string; after: string }) {
  const label = truncateCells(change.label, 24);
  const room = ROW_WIDTH - label.length - 2 - ARROW.length;
  const { before, after } = change;
  const half = Math.floor(room / 2);
  const [shownBefore, shownAfter] =
    before.length + after.length <= room
      ? [before, after]
      : before.length <= half
        ? [before, cut(after, room - before.length)]
        : after.length <= room - half
          ? [cut(before, room - after.length), after]
          : [cut(before, half), cut(after, room - half)];
  return {
    label,
    before: shownBefore,
    after: shownAfter,
    cut: label !== change.label || shownBefore !== before || shownAfter !== after,
  };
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
  const scrollSchedule = useScrollSchedule();

  const [step, setStep] = createSignal<string>(FIXED_STEPS.general.id);
  const [cursor, setCursor] = createSignal(0);
  const [editing, setEditing] = createSignal(false);
  /** What the field being edited holds now: taken when it is left for another row or step, as the Menu's. */
  const [typed, setTyped] = createSignal("");
  /** Enter refused what the field holds: the banner says so until it changes. */
  const [refused, setRefused] = createSignal(false);
  /** Save couldn't write the settings: the Summary says so until Enter tries again. */
  const [saveFailed, setSaveFailed] = createSignal(false);
  /** Esc or q pressed once with changes made: the banner asks for it again, any other key forgets it. */
  const [leaving, setLeaving] = createSignal<"escape" | "q" | null>(null);
  /** Whether the step's list goes on below what shows: "↓ more" says so. */
  const [moreBelow, setMoreBelow] = createSignal(false);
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
  const openedDashboard = untrack(() => props.dashboardEnabled);
  const [dashboard, setDashboard] = createSignal(openedDashboard);

  /** The other repositories by name: Copy from takes one of them. */
  const sources = new Map(props.sources.map(source => [source.name, source]));
  /** The one copied from, by name: Copy from shows it. */
  const [copied, setCopied] = createSignal("");
  /** Another repository's settings taken over: its group, theme, preferences and providers, never its name or lists. */
  const copyFrom = (name: string) => {
    const source = sources.get(name.trim());
    if (!source) return;
    if (source.group) setGroup(source.group);
    const known = props.themes.some(theme => theme.id === source.preferences.theme);
    setPreferences(current => ({ ...source.preferences, theme: known ? source.preferences.theme : current.theme }));
    setDashboard(source.dashboardEnabled);
    for (const provider of props.providers) {
      const from = source.providers[provider.id];
      if (from) setDraft(provider, copiedSettings(provider, from, draftOf(provider)));
    }
    setCopied(source.name);
  };

  /** General: a word on what codepulse does, Copy from when another repository has settings, then the repository. */
  const generalRows: SetupRow[] = [
    { kind: "note", text: INTRODUCTION },
    ...(props.sources.length > 0
      ? [
          { kind: "header" as const, label: "Start from" },
          {
            kind: "text" as const,
            label: "Copy from",
            placeholder: "Pick a repository…",
            value: copied,
            set: copyFrom,
            suggestions: () => props.sources.map(source => ({ value: source.name, note: source.note })),
            explanation: COPY_EXPLANATION,
            accepts: (name: string) => sources.has(name.trim()),
            listFirst: true,
          },
        ]
      : []),
    { kind: "header", label: "Repository" },
    {
      kind: "info",
      label: "Origin",
      value: () => props.remoteUrl || "(none)",
      explanation: SETTING_EXPLANATIONS.origin,
      labelled: true,
    },
    {
      kind: "info",
      label: "Path",
      value: () => props.repoPath,
      explanation: SETTING_EXPLANATIONS.path,
      labelled: true,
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

  /** The Menu's Providers tab, its switches: each provider, then the Dashboard. The badge names the providers. */
  const providersRows: SetupRow[] = [
    ...props.providers.map(
      (provider): SetupRow => ({
        kind: "toggle",
        label: provider.name,
        value: () => draftOf(provider).enabled === true,
        set: enabled => setDraft(provider, { ...draftOf(provider), enabled }),
        explanation: providerExplanation(provider.name),
      }),
    ),
    { kind: "header", label: "Dashboard" },
    {
      kind: "toggle",
      label: "Enabled",
      title: "Dashboard",
      value: dashboard,
      set: setDashboard,
      explanation: SETTING_EXPLANATIONS.dashboard,
    },
  ];

  /** A provider's Menu row as the setup's: its explanation, and what other repositories have for it. */
  const providerRow = (provider: SetupProvider, item: SettingItem, key: string): SetupRow[] => {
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
            suggestions: () => provider.suggestions(key),
            explanation,
            accepts: item.isDraftValid,
            mark: item.showValidity === false ? undefined : item.valid,
            keepStart: item.keepStart,
          },
        ];
      case "toggle":
        return [
          { kind: "toggle", label: item.label, value: item.get, set: item.set, explanation, disabled: item.disabled },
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
  /** A provider's step: its Menu rows on its draft, those its setup names, under its headers. */
  const providerRows = (provider: SetupProvider): SetupRow[] =>
    providerItems(
      provider,
      provider.rows(draftOf(provider), next => setDraft(provider, next)),
    ).flatMap(({ header, found }): SetupRow[] => [
      { kind: "header", label: header },
      ...found.flatMap(({ item, key }) => providerRow(provider, item, key)),
    ]);

  /** The themes and the views on in the draft, by name: what the rows offer and the changes show. */
  const choices = createMemo<PreferenceChoices>(() => ({
    themes: props.themes,
    startViews: props.views.filter(
      view => view.id === "git" || (view.id === "dashboard" ? dashboard() : drafts()[view.id]?.enabled === true),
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

  /** Each provider's step, made once: the list shows those on. */
  const providerSteps = new Map(
    props.providers.map(provider => [provider.id, { id: `provider:${provider.id}`, label: provider.name, provider }]),
  );
  const steps = createMemo((): StepInfo[] => [
    FIXED_STEPS.general,
    FIXED_STEPS.theme,
    FIXED_STEPS.providers,
    ...props.providers.flatMap(provider => {
      const own = providerSteps.get(provider.id);
      // A provider with no rows of its own has its switch only.
      return own && draftOf(provider).enabled === true && provider.setup.sections.length > 0 ? [own] : [];
    }),
    FIXED_STEPS.preferences,
    FIXED_STEPS.save,
  ]);
  const current = (): StepInfo => steps().find(info => info.id === step()) ?? FIXED_STEPS.general;

  const rows = createMemo((): SetupRow[] => {
    const info = current();
    if (info.provider) return providerRows(info.provider);
    switch (info.id) {
      case FIXED_STEPS.general.id:
        return generalRows;
      case FIXED_STEPS.theme.id:
        return themeRows;
      case FIXED_STEPS.providers.id:
        return providersRows;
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

  /** What Save changes: each value that differs from what this repository has, as before → after. */
  const changes = createMemo(() => {
    const after = preferences();
    const all = [
      { label: "Group", before: props.saved.group?.trim() || "none", after: group().trim() || "none" },
      { label: "App name", before: props.saved.appName?.trim() || "none", after: appName().trim() || "none" },
      { label: "Dashboard", before: onOff(openedDashboard), after: onOff(dashboard()) },
      ...props.providers.flatMap(provider => {
        const before = original[provider.id] ?? provider.settings;
        const now = draftOf(provider);
        const own = [
          { label: provider.name, before: onOff(before.enabled === true), after: onOff(now.enabled === true) },
        ];
        // Off too: Save writes its settings whole, as the Menu keeps them.
        const was = providerValues(provider, before);
        const is = providerValues(provider, now);
        for (const [label, value] of is.values)
          own.push({ label: `${provider.name} ${label}`, before: was.values.get(label) ?? "none", after: value });
        for (const [header, entries] of is.lists) {
          const earlier = was.lists.get(header) ?? [];
          const label = `${provider.name} ${header}`;
          for (const entry of earlier) if (!entries.includes(entry)) own.push({ label, before: entry, after: "none" });
          for (const entry of entries) if (!earlier.includes(entry)) own.push({ label, before: "none", after: entry });
        }
        return own;
      }),
      ...REPOSITORY_PREFERENCES.map(definition => ({
        label: definition.label,
        before: showPreference(definition, opened, openedChoices),
        after: showPreference(definition, after, choices()),
      })),
    ];
    return all.filter(change => change.before !== change.after);
  });
  /** Each provider turned on and what it still needs: the Summary lists them before Save. */
  const needs = createMemo(() =>
    props.providers.flatMap(provider => {
      const settings = draftOf(provider);
      if (settings.enabled !== true) return [];
      const missing = providerNeeds(provider, settings);
      return missing.length > 0 ? [{ name: provider.name, missing }] : [];
    }),
  );

  let stepList: ScrollBoxRenderable | undefined;
  // Before each paint: whether the step's list goes on below (a scroll has no event of its own to follow).
  const measureMore = async () => {
    if (!stepList || stepList.isDestroyed) return;
    setMoreBelow(stepList.scrollHeight - stepList.scrollTop - stepList.viewport.height > 0.5);
  };
  renderer.setFrameCallback(measureMore);
  onCleanup(() => renderer.removeFrameCallback(measureMore));
  const rowRefs = new WeakMap<SetupRow, Renderable>();
  /** A field being left for another row or step: what it holds is taken, as the Menu's tab does, when it can be. */
  const leaveField = () => {
    const row = selected();
    if (editing() && row?.kind === "text" && (!row.accepts || row.accepts(typed()))) row.set(typed().trim());
    setEditing(false);
    setRefused(false);
  };
  const goTo = (next: string) => {
    leaveField();
    setLeaving(null);
    setSaveFailed(false);
    setStep(next);
    if (stepList) stepList.scrollTop = 0;
    // The themes open on the one picked.
    const picked = selectable().findIndex(row => row.kind === "theme" && row.id === preferences().theme);
    setCursor(Math.max(0, picked));
  };

  // The app in the theme under the cursor while the themes are open, else in the one picked. Closing, the setup puts
  // back the theme it started with: Save's settings bring the picked one back, Esc leaves it as it was.
  createEffect(() => {
    const row = selected();
    props.previewTheme?.(row?.kind === "theme" ? row.id : preferences().theme);
  });
  onCleanup(() => props.previewTheme?.(opened.theme));

  // The row with the keyboard in view: the themes, a provider's long list.
  createEffect(() => {
    const row = selected();
    if (!row) return;
    scheduleScrollIntoView(scrollSchedule, () => {
      const el = rowRefs.get(row);
      return !!stepList && !!el && scrollElementIntoView(stepList, el);
    });
  });
  const moveStep = (by: number) => {
    const all = steps();
    const at = all.findIndex(info => info.id === step()) + by;
    const next = all[at];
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
      dashboardEnabled: dashboard() === openedDashboard ? undefined : dashboard(),
    });
    setSaveFailed(!written);
  };

  /** Enter on a row: a value opens its field, a theme is picked, a value cycles, a switch flips. Information stays. */
  const activate = (row: SelectableRow | undefined) => {
    if (!row) return;
    if (row.kind === "text") {
      setTyped(row.value());
      setRefused(false);
      setEditing(true);
    } else if (row.kind === "theme") prefer("theme", row.id);
    else if (row.kind === "cycle" && !isFixed(row)) row.set(nextOption(row.options, row.value()));
    else if (row.kind === "toggle" && !row.disabled?.()) row.set(!row.value());
  };
  /** `f` on a list's entry: it leaves the list, the cursor stays where it was. */
  const forget = (row: SelectableRow | undefined) => {
    if (row?.kind !== "entry") return;
    row.forget();
    setCursor(at => Math.min(at, Math.max(0, selectable().length - 1)));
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
    const leave = name === "escape" || (name === "q" && !editing());
    if (!leave) setLeaving(null);
    if (leave) {
      own();
      // With changes made, the first Esc or q asks for a second: nothing typed in is lost by habit.
      if (changes().length > 0 && leaving() !== name) setLeaving(name === "q" ? "q" : "escape");
      else if (name === "q") renderer.destroy();
      else props.onClose();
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
    ? "Enter writes these changes. Until then, this setup opens with this repository."
    : "Enter writes these changes. Esc leaves without saving.";
  const failedExplanation = "The settings file couldn't be written. Nothing is saved yet. Enter tries again.";
  const leaveExplanation = (key: "Esc" | "q") =>
    `${key} again ${key === "q" ? "quits" : "leaves"} without these changes. Enter on the Summary writes them.`;
  /** The banner's text lines: as many as the longest explanation takes, so the card under it never moves. */
  const bannerLines = Math.max(
    ...[
      ...[...generalRows, ...themeRows, ...providersRows, ...untrack(preferenceRows)].map(row =>
        row.kind === "header" || row.kind === "note" ? "" : row.explanation,
      ),
      ...props.providers.flatMap(provider => Object.values(provider.setup.explanations)),
      saveExplanation,
      failedExplanation,
      leaveExplanation("Esc"),
      COPY_EXPLANATION,
    ].map(text => wrapWords(text, BANNER_TEXT_WIDTH).length),
  );
  const banner = (): { kind: "info" | "error" | "warning"; title: string; message: string } => {
    const row = selected();
    const away = leaving();
    const [kind, title, explanation]: ["info" | "error" | "warning", string, string] = away
      ? [
          "warning",
          away === "q" ? "Quit without saving?" : "Leave without saving?",
          leaveExplanation(away === "q" ? "q" : "Esc"),
        ]
      : step() !== FIXED_STEPS.save.id && row
        ? editing() && refused()
          ? // Why Enter did nothing: what the field is for says what it takes.
            ["error", `${row.label} can't take this value`, row.explanation]
          : [
              "info",
              row.kind === "theme" ? "Colour theme" : row.kind === "toggle" && row.title ? row.title : row.label,
              row.explanation,
            ]
        : saveFailed()
          ? ["error", FIXED_STEPS.save.label, failedExplanation]
          : ["info", FIXED_STEPS.save.label, saveExplanation];
    const lines = wrapWords(explanation, BANNER_TEXT_WIDTH);
    // A blank line is a space: an empty one takes no room.
    return {
      kind,
      title,
      message: [...lines, ...Array(Math.max(0, bannerLines - lines.length)).fill(" ")].join("\n"),
    };
  };

  /** As the Menu's: what Enter does first, then switching steps and moving, then leaving. The least needed go first. */
  const footer = (): FooterHint[] => {
    if (editing()) {
      const row = selected();
      const listed = row?.kind === "text" && row.suggestions().length > 0;
      return [
        { key: "enter", desc: " confirm", rank: 1 },
        ...(listed ? [{ key: "↓", desc: " suggestions", rank: 2 }] : []),
        { key: "esc", desc: " cancel", rank: 1 },
      ];
    }
    const switching = { key: "←/→", desc: " switch step", rank: 2 };
    const navigate = { key: "↑/↓", desc: " navigate", rank: 2 };
    const back = { key: "esc", desc: " back", rank: 1, run: props.onClose };
    // As the project list and the cache screen: nothing is written. The first to go where the room is short.
    const quit = { key: "q", desc: " quit", rank: 3, run: () => renderer.destroy() };
    if (step() === FIXED_STEPS.save.id)
      return [{ key: "enter", desc: " save", rank: 1, run: save }, switching, back, quit];
    const enterOf = (row: SelectableRow | undefined): FooterHint[] =>
      row?.kind === "text"
        ? [{ key: "enter", desc: " edit", rank: 1, run: () => activate(row) }]
        : (row?.kind === "cycle" && !isFixed(row)) || (row?.kind === "toggle" && !row.disabled?.())
          ? [{ key: "enter", desc: " change", rank: 1, run: () => activate(row) }]
          : row?.kind === "theme"
            ? [{ key: "enter", desc: " pick", rank: 1, run: () => activate(row) }]
            : row?.kind === "entry"
              ? [{ key: "f", desc: " forget", rank: 1, run: () => forget(row) }]
              : [];
    // The rest fits beside the step's widest action, so moving between its rows changes only the action.
    const rest = [switching, navigate, back, quit];
    const width = (hints: FooterHint[]) => hints.reduce((sum, hint) => sum + hint.key.length + hint.desc.length, 0);
    const widest = selectable()
      .map(enterOf)
      .reduce((most, hints) => (width(hints) > width(most) ? hints : most), []);
    const kept = new Set(fitHints([...widest, ...rest], LOGO_WIDTH));
    return [...enterOf(selected()), ...rest.filter(hint => kept.has(hint))];
  };

  /** The steps' badges, wrapped: every step shows. */
  const stepLines = createMemo(() => badgeLines(steps()));
  /** The lines the badges take with every provider on, an empty one between each: kept, so the card doesn't move. */
  const badgeHeight =
    2 *
      badgeLines([
        FIXED_STEPS.general,
        FIXED_STEPS.theme,
        FIXED_STEPS.providers,
        ...props.providers.map(provider => ({ label: provider.name })),
        FIXED_STEPS.preferences,
        FIXED_STEPS.save,
      ]).length -
    1;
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

  const renderRow = (row: SetupRow, first: boolean) => {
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
                valueText(info().value, () => t().foregroundMuted),
                info().mark,
              )
            }
          </Match>
          <Match when={row.kind === "entry" && row}>
            {entry => (
              <text selectable={false} flexGrow={1} wrapMode="none" fg={isSelected() ? t().accent : t().foreground}>
                {`· ${clipLeft(entry().value(), ROW_WIDTH - 2)}`}
              </text>
            )}
          </Match>
          <Match when={edited() && row.kind === "text" && row}>
            {field => {
              // Worked out once as the field opens, not at each key typed.
              const offered = createMemo(() => field().suggestions());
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
                    suggestions={offered()}
                    listFirst={field().listFirst}
                    onSubmit={value => {
                      // What it can't take (a job already listed) keeps the field open, as the Menu's, and the banner
                      // says why.
                      if (field().accepts && !field().accepts?.(value)) {
                        setRefused(true);
                        return;
                      }
                      field().set(value.trim());
                      setEditing(false);
                    }}
                    onCancel={() => {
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
        {cut(value, ROW_WIDTH - Math.min(label.length, 24) - 2)}
      </text>
    </box>
  );
  /** A change: before → after, each cut only as far as the row needs, whole under the mouse. */
  const changeRow = (change: { label: string; before: string; after: string }) => {
    const line = changeLine(change);
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: the tooltip only shows what is cut.
      // biome-ignore lint/a11y/useKeyWithMouseEvents: the tooltip only shows what is cut.
      <box
        flexDirection="row"
        height={1}
        flexShrink={0}
        paddingX={4}
        onMouseOver={(event: MouseEvent) =>
          hoverTip(event.target, line.cut ? { text: `${change.label}: ${change.before} → ${change.after}` } : null)
        }
        onMouseOut={() => hoverTip(null)}
      >
        <text wrapMode="none" fg={t().foreground}>
          {line.label}
        </text>
        <box flexGrow={1} />
        <text wrapMode="none" fg={t().foregroundMuted}>
          {`${line.before}${ARROW}`}
          <span style={{ fg: t().foreground }}>{line.after}</span>
        </text>
      </box>
    );
  };

  /** A step's badge, as the Menu's tabs: muted, lighter under the mouse, the current one in the accent. */
  const stepBadge = (info: StepInfo) => {
    const isCurrent = () => step() === info.id;
    const lit = () => !isCurrent() && hoveredStep() === info.id;
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: ←/→, tab and shift tab move between steps.
      // biome-ignore lint/a11y/useKeyWithMouseEvents: ←/→, tab and shift tab move between steps.
      <box
        flexShrink={0}
        backgroundColor={isCurrent() ? t().accent : lit() ? t().backgroundElementActive : t().backgroundElement}
        onMouseOver={() => setHoveredStep(info.id)}
        onMouseOut={() => setHoveredStep(null)}
        onMouseDown={(event: MouseEvent) => {
          if (event.button !== MouseButton.LEFT) return;
          event.stopPropagation();
          goTo(info.id);
        }}
      >
        <text
          selectable={false}
          wrapMode="none"
          fg={isCurrent() ? t().background : lit() ? t().foreground : t().foregroundMuted}
        >
          {isCurrent() ? <strong>{` ${info.label} `}</strong> : ` ${info.label} `}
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
          width={LOGO_WIDTH}
          flexDirection="column"
          backgroundColor={t().background}
          paddingX={1}
          paddingY={1}
          border={["left"]}
          borderStyle="single"
          borderColor={t().accent}
        >
          {/* Every step's badge, wrapped, an empty line between: as many lines as all take, so turning one on moves nothing. */}
          <box flexDirection="column" height={badgeHeight} flexShrink={0} paddingX={4}>
            <For each={stepLines()}>
              {(line, row) => (
                <box flexDirection="row" height={1} marginTop={row() > 0 ? 1 : 0}>
                  <For each={line}>
                    {(info, at) => (
                      <>
                        <Show when={at() > 0}>
                          <text wrapMode="none"> </text>
                        </Show>
                        {stepBadge(info)}
                      </>
                    )}
                  </For>
                </box>
              )}
            </For>
          </box>
          <box height={1} />

          {/* Every step as tall: the card and the banner above it never move. What is longer scrolls. */}
          <scrollbox
            ref={stepList}
            height={STEP_HEIGHT}
            flexShrink={0}
            scrollY
            scrollX={false}
            verticalScrollbarOptions={{ visible: false }}
          >
            <box flexDirection="column">
              <For each={rows()}>{(row, at) => renderRow(row, at() === 0)}</For>
              <Show when={step() === FIXED_STEPS.save.id}>
                {/* What a provider on still needs, first: Enter saves anyway, it shows once it has them. */}
                <Show when={needs().length > 0}>
                  {summaryHeader("Still needed", false)}
                  <For each={needs()}>{need => summaryRow(need.name, need.missing.join(", "), () => t().warning)}</For>
                </Show>
                {summaryHeader("Changes", needs().length > 0)}
                <Show
                  when={changes().length > 0}
                  fallback={
                    <box paddingX={4}>
                      <text wrapMode="none" fg={t().foregroundMuted}>
                        Nothing to change
                      </text>
                    </box>
                  }
                >
                  <For each={changes()}>{change => changeRow(change)}</For>
                </Show>
              </Show>
            </box>
          </scrollbox>

          <box height={1} />
          <box flexDirection="row" paddingX={4}>
            <Show when={moreBelow()}>
              <text wrapMode="none" fg={t().foregroundMuted}>
                ↓ more
              </text>
            </Show>
            <box flexGrow={1} />
            <text wrapMode="none" fg={t().foregroundMuted}>
              {`v${packageJson.version}`}
            </text>
          </box>
        </box>

        <box height={1} />
        <box flexDirection="row" width={LOGO_WIDTH} height={1}>
          <box flexGrow={1} />
          <For each={footer()}>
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
      </box>
    </box>
  );
}
