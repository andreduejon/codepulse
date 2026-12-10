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
import { clipLeft, clipRight, truncateCells } from "../utils/terminal-text";
import { wrapWords } from "../utils/wrap-words";
import { ThemeSwatch } from "./dialogs/theme-dialog";
import { cutValue, DropdownField } from "./dropdown-field";
import { useBadgeTip, useHintTip, useHoverTip } from "./hover-tip";
import { fitHints, KeyHint, KeyHintSeparator } from "./key-hint";
import LogoBanner, { LOGO_WIDTH } from "./logo-banner";
import MessageBox from "./message-box";

export interface GuidedSetupValues {
  group: string;
  appName: string;
  preferences: RepositoryPreferences;
  changed: Partial<RepositoryPreferences>;
  providers: Readonly<Record<string, SettingsSection>>;
  dashboard?: DashboardSettings;
}

export interface SetupProvider {
  id: string;
  name: string;
  settings: SettingsSection;
  rows: (settings: SettingsSection, update: (next: SettingsSection) => void) => SettingItem[];
  setup: ProviderSetup<SettingsSection>;
  suggestions: (label: string, group: string) => Suggestion[];
  requirements?: (settings: SettingsSection) => Requirement[];
}

export interface CopySource {
  name: string;
  group?: string;
  preferences: RepositoryPreferences;
  dashboard: DashboardSettings;
  providers: Readonly<Record<string, SettingsSection>>;
}

export interface GuidedSetupProps {
  repoPath: string;
  remoteUrl: string;
  knownRepos: readonly KnownRepoInfo[];
  saved: { group?: string; appName?: string };
  preferences: RepositoryPreferences;
  themes: readonly PreferenceChoice[];
  previewTheme?: (id: string) => void;
  views: readonly PreferenceChoice[];
  providers: readonly SetupProvider[];
  dashboard: DashboardSettings;
  sources: readonly CopySource[];
  firstRun: boolean;
  onSave: (values: GuidedSetupValues) => boolean;
  onClose: () => void;
}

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

type SetupRow =
  | { kind: "header"; label: string }
  | { kind: "note"; text: string }
  | {
      kind: "info";
      label: string;
      value: () => string;
      explanation: string;
      labelled?: boolean;
      mark?: () => boolean | null;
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
      accepts?: (value: string) => boolean;
      mark?: () => boolean | null;
      keepStart?: boolean;
      listFirst?: boolean;
      adds?: boolean;
    }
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
      title?: string;
      value: () => boolean;
      set: (value: boolean) => void;
      explanation: string;
      disabled?: () => boolean;
      mark?: () => boolean | null;
    }
  | { kind: "entry"; label: string; value: () => string; forget: () => void; explanation: string };

type FooterHint = { key: string; desc: string; rank: number; run?: () => void };
type SelectableRow = Exclude<SetupRow, { kind: "header" } | { kind: "note" }>;
type SetupSection = ProviderSetup<SettingsSection>["sections"][number];
interface Change {
  section: string;
  note?: string;
  label: string;
  before: string;
  after: string;
  entry?: boolean;
}

const VALUE_WIDTH = 35;
const MARK_WIDTH = 2;
const ROW_WIDTH = LOGO_WIDTH - 1 - 2 - 8;
const STEP_HEIGHT = 14;
const CARD_TIP_ROOM = LOGO_WIDTH - 1 - 4;
const ARROW_WIDTH = 3;
const FOOTER_LINES = 2;
const MORE_WIDTH = 7;
const LOGO_MIN_HEIGHT = 38;
const NO_GROUP = "No group";
const ARROW = "  →  ";
const SUMMARY_INDENT = 2;
const SUMMARY_LABEL = 20;
const MIN_BEFORE = 8;
const COPIED = " ✓ copied ";
const COPY_EXPLANATION =
  "Copies another repository's settings, but not its app name, jobs, namespaces, projects or branches.";

const hintsWidth = (hints: readonly FooterHint[]) =>
  hints.reduce((sum, h) => sum + h.key.length + h.desc.length, 0) + Math.max(0, hints.length - 1) * 3;
const introduction = (providers: readonly string[]) => [
  `codepulse shows the builds, deployments, scans and analyses of each commit next to the commit graph. ${providers.length > 0 ? `Each provider (${providers.join(", ")}) has` : "Each provider has"} a step of its own.`,
  "Each step can be skipped. Nothing is saved before Enter on the Summary.",
];
const onOff = (v: boolean) => (v ? "on" : "off");
const startViewIn = (preferences: RepositoryPreferences, choices: PreferenceChoices) =>
  choices.startViews.some(v => v.id === preferences.startView) ? preferences.startView : "git";
const isFixed = (row: { options: readonly string[] }) => row.options.length < 2;
const nextOption = (options: readonly string[], value: string) =>
  options[(options.indexOf(value) + 1) % options.length] ?? options[0];
const named = (item: SettingItem, label: string) =>
  "label" in item && (label.endsWith("#") ? item.label.startsWith(label) : item.label === label);
const adds = (item: SettingItem) => item.kind === "editable" && item.staySelectedOnSave === true;

function emptyList(section: SetupSection, items: readonly SettingItem[]): boolean {
  const list = section.rows.find(label => label.endsWith("#"));
  return !!list && !section.optional && !items.some(item => named(item, list));
}

function providerItems(provider: SetupProvider, items: readonly SettingItem[]) {
  return provider.setup.sections.flatMap(section => {
    const empty = emptyList(section, items);
    return items.flatMap(item => {
      const key = section.rows.find(label => named(item, label));
      return key ? [{ item, key, empty }] : [];
    });
  });
}

function sliceParts<Part extends { text: string }>(parts: readonly Part[], from: number, to: number): Part[] {
  let at = 0;
  return parts.flatMap(part => {
    const start = at;
    at += part.text.length;
    const text = part.text.slice(Math.max(0, from - start), Math.max(0, to - start));
    return text ? [{ ...part, text }] : [];
  });
}

const entryNoun = (section: SetupSection) => {
  const noun = section.rows.find(label => label.startsWith("New "))?.replace(/^New /, "");
  return noun ? noun.charAt(0).toUpperCase() + noun.slice(1) : section.header;
};

function providerValues(provider: SetupProvider, settings: SettingsSection) {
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

const aNew = (section: SetupSection) =>
  (section.rows.find(label => label.startsWith("New ")) ?? section.header).replace(/^New /, "a ");
const aNeed = (need: string) =>
  /^an? /.test(need) ? need : `${/^[aeio]/i.test(need) ? "an" : "a"} ${need.toLowerCase()}`;

export function neededPhrase(needs: readonly string[], tools: readonly string[] = []): string {
  const phrases = [...needs.map(aNeed), ...tools];
  const text = phrases.length > 1 ? `${phrases.slice(0, -1).join(", ")} and ${phrases.at(-1)}` : (phrases[0] ?? "");
  return /^(an? |the )/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

function providerNeeds(provider: SetupProvider, settings: SettingsSection): string[] {
  const items = provider.rows(settings, () => {});
  const needs: string[] = [];
  for (const section of provider.setup.sections) {
    for (const label of section.rows) {
      if (label.endsWith("#")) continue;
      for (const item of items.filter(item => named(item, label))) {
        if (adds(item)) continue;
        const marked = item.kind === "editable" && item.showValidity !== false && item.valid?.() === false;
        const fact = item.kind === "info" && "valid" in item && item.valid?.() === false;
        if ((marked || fact) && "label" in item) needs.push(item.label);
      }
    }
    if (emptyList(section, items)) needs.push(aNew(section));
  }
  return needs;
}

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

function copyChoices(sources: readonly CopySource[], group: string): Suggestion[] {
  const own = group.trim();
  const groupOf = (s: CopySource) => s.group?.trim() || NO_GROUP;
  if (new Set(sources.map(groupOf)).size < 2) return sources.map(s => ({ value: s.name }));
  const rank = (name: string) => (name === own ? 0 : name === NO_GROUP ? 2 : 1);
  return [...sources]
    .sort(
      (a, b) =>
        rank(groupOf(a)) - rank(groupOf(b)) || groupOf(a).localeCompare(groupOf(b)) || a.name.localeCompare(b.name),
    )
    .map(s => ({ value: s.name, group: groupOf(s) }));
}

function changeColumns(changes: readonly Change[]) {
  const label = Math.min(SUMMARY_LABEL, Math.max(0, ...changes.map(c => c.label.length)));
  const room = ROW_WIDTH - SUMMARY_INDENT - label - 2 - ARROW.length;
  const pairs = changes.filter(c => !c.entry);
  const longestBefore = Math.max(0, ...pairs.map(c => c.before.length));
  const longestAfter = Math.max(0, ...pairs.map(c => c.after.length));
  const before = Math.min(longestBefore, Math.max(room - longestAfter, MIN_BEFORE));
  return { label, before, after: room - before };
}

function settingItemToRow(
  item: SettingItem,
  opts: {
    explanation?: string;
    toggleTitle?: string;
    skipDisabledToggle?: boolean;
    suggestions?: () => Suggestion[];
    emptyNeeded?: boolean;
  } = {},
): SetupRow[] {
  const explanation = opts.explanation ?? ("explanation" in item ? (item.explanation ?? "") : "");
  switch (item.kind) {
    case "editable":
      return [
        {
          kind: "text",
          label: item.label,
          placeholder: item.placeholder ?? "",
          value: item.get,
          set: item.set,
          suggestions: opts.suggestions ?? (() => []),
          explanation,
          accepts: item.isDraftValid,
          mark: adds(item) && opts.emptyNeeded ? () => false : item.showValidity === false ? undefined : item.valid,
          adds: adds(item),
          keepStart: item.keepStart,
        },
      ];
    case "toggle":
      return opts.skipDisabledToggle && item.disabled?.()
        ? []
        : [
            {
              kind: "toggle",
              label: item.label,
              title: opts.toggleTitle,
              value: item.get,
              set: item.set,
              explanation,
              disabled: item.disabled,
            },
          ];
    case "cycle":
      return [{ kind: "cycle", label: item.label, options: item.options, value: item.get, set: item.set, explanation }];
    case "info":
      return [{ kind: "info", label: item.label, value: item.get, explanation, labelled: true, mark: item.valid }];
    case "copyable":
      return item.onForget
        ? [{ kind: "entry", label: item.label, value: item.get, forget: item.onForget, explanation }]
        : [];
    default:
      return [];
  }
}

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
  const [listOpen, setListOpen] = createSignal(false);
  const [typed, setTyped] = createSignal("");
  const [added, setAdded] = createSignal(false);
  const [refused, setRefused] = createSignal(false);
  const [saveFailed, setSaveFailed] = createSignal(false);
  const [leaving, setLeaving] = createSignal<"escape" | "q" | null>(null);
  const [hovered, setHovered] = createSignal<SetupRow | null>(null);
  const [hoveredStep, setHoveredStep] = createSignal<string | null>(null);
  const [group, setGroup] = createSignal(props.saved.group ?? "");
  const [appName, setAppName] = createSignal(props.saved.appName ?? "");
  // Snapshot initial settings untracked because live theme previews mutate props.preferences.
  const opened: RepositoryPreferences = untrack(() => ({ ...props.preferences }));
  const [preferences, setPreferences] = createSignal<RepositoryPreferences>({ ...opened });
  const prefer = <Key extends keyof RepositoryPreferences>(key: Key, value: RepositoryPreferences[Key]) =>
    setPreferences(current => ({ ...current, [key]: value }));
  const original: Readonly<Record<string, SettingsSection>> = untrack(() =>
    Object.fromEntries(props.providers.map(p => [p.id, p.settings])),
  );
  const [drafts, setDrafts] = createSignal<Record<string, SettingsSection>>({ ...original });
  const draftOf = (p: SetupProvider) => drafts()[p.id] ?? p.settings;
  const setDraft = (p: SetupProvider, next: SettingsSection) => setDrafts(cur => ({ ...cur, [p.id]: next }));

  const [located, setLocated] = createSignal<ReadonlyMap<string, ToolCheck>>(new Map());
  const locating = new Set<string>();
  const locate = (need: Requirement, again = false) => {
    if (!need.locate || locating.has(need.id) || (!again && untrack(located).has(need.id))) return;
    locating.add(need.id);
    void need
      .locate()
      .catch((): ToolCheck => ({ found: false, version: null }))
      .then(result => {
        locating.delete(need.id);
        setLocated(prev => new Map(prev).set(need.id, result));
      });
  };
  const requirementsOf = (provider: SetupProvider): Requirement[] => {
    const list = provider.requirements?.(draftOf(provider)) ?? [];
    const checks = located();
    const covered = new Set(list.filter(n => n.oneOf && checks.get(n.id)?.found).map(n => n.oneOf));
    return list.filter(n => !(n.oneOf && covered.has(n.oneOf) && checks.get(n.id)?.found === false));
  };
  createEffect(() => {
    for (const provider of props.providers)
      for (const need of provider.requirements?.(draftOf(provider)) ?? []) locate(need);
  });
  const missingTools = (provider: SetupProvider): string[] =>
    requirementsOf(provider)
      .filter(n => !n.oneOf && located().get(n.id)?.found === false)
      .map(n => n.noun ?? n.label);
  const openedDashboard = untrack(() => props.dashboard);
  const [dashboard, setDashboard] = createSignal(openedDashboard);

  const sources = new Map(props.sources.map(s => [s.name, s]));
  const [copied, setCopied] = createSignal("");
  const copyFrom = (name: string) => {
    const source = sources.get(name.trim());
    if (!source || source.name === copied()) return;
    setGroup(source.group ?? "");
    const known = props.themes.some(th => th.id === source.preferences.theme);
    setPreferences(cur => ({ ...source.preferences, theme: known ? source.preferences.theme : cur.theme }));
    setDashboard({ ...dashboard(), enabled: source.dashboard.enabled, windowDays: source.dashboard.windowDays });
    for (const provider of props.providers) {
      const from = source.providers[provider.id];
      if (from) setDraft(provider, copiedSettings(provider, from, draftOf(provider)));
    }
    setCopied(source.name);
  };

  const welcomeRows: SetupRow[] = [
    { kind: "header", label: "Welcome" },
    ...introduction(props.providers.map(p => p.name)).map(text => ({ kind: "note" as const, text })),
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
  const copiedExplanation = "The next steps are filled in with its settings. You can still change them.";
  const welcomeExplanation = props.firstRun
    ? "This repository is new to codepulse. Its settings follow, a step at a time."
    : "Change this repository's settings one step at a time. You can also change them in the Menu.";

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

  const dashboardRows = (): SetupRow[] =>
    buildDashboardItems(dashboard(), setDashboard).flatMap(item =>
      item.kind === "toggle" || item.kind === "cycle" ? settingItemToRow(item, { toggleTitle: "Dashboard" }) : [],
    );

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
          ).flatMap(({ item, key, empty }) =>
            settingItemToRow(item, {
              explanation: provider.setup.explanations[key] ?? "",
              skipDisabledToggle: true,
              suggestions: () => provider.suggestions(key, group().trim()),
              emptyNeeded: empty,
            }),
          ),
          ...requirementRows(provider),
        ]
      : provider.setup.needs
        ? [{ kind: "note" as const, text: `It needs ${provider.setup.needs}.` }]
        : []),
  ];

  const choices = createMemo<PreferenceChoices>(() => ({
    themes: props.themes,
    startViews: props.views.filter(
      v => v.id === "git" || (v.id === "dashboard" ? dashboard().enabled : drafts()[v.id]?.enabled === true),
    ),
  }));
  const openedChoices: PreferenceChoices = untrack(choices);
  const draft = draftPreferenceStore(preferences, prefer);
  const preferenceRows = createMemo((): SetupRow[] =>
    REPOSITORY_PREFERENCES.flatMap((def): SetupRow[] => {
      if (def.kind === "theme") return [];
      const common = { label: def.label, explanation: def.explanation };
      if (def.kind === "toggle")
        return [{ ...common, kind: "toggle", value: draft[def.key].get, set: draft[def.key].set }];
      return [
        {
          ...common,
          kind: "cycle",
          options: def.options(choices()),
          value: () => showStored(def, draft, choices()),
          set: label => setCycled(def, draft, label, choices()),
        },
      ];
    }),
  );

  const themeRow = (choice: PreferenceChoice): SetupRow => ({
    kind: "theme",
    id: choice.id,
    label: choice.name,
    accent: choice.accent,
    explanation: SETTING_EXPLANATIONS.colorTheme,
  });
  const custom = props.themes.filter(c => c.custom);
  const themeRows: SetupRow[] = [
    { kind: "header", label: "Predefined" },
    ...props.themes.filter(c => !c.custom).map(themeRow),
    ...(custom.length > 0 ? [{ kind: "header" as const, label: "Custom" }, ...custom.map(themeRow)] : []),
  ];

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
  const selectable = () => rows().filter((r): r is SelectableRow => r.kind !== "header" && r.kind !== "note");
  const selected = () => {
    const all = selectable();
    return all[Math.min(cursor(), all.length - 1)];
  };

  const changes = createMemo((): Change[] => {
    const after = preferences();
    const prefChange =
      (section: string) =>
      (def: (typeof REPOSITORY_PREFERENCES)[number]): Change => ({
        section,
        label: def.label,
        before: showPreference(def, opened, openedChoices),
        after: showPreference(def, after, choices()),
      });
    const isTheme = (def: (typeof REPOSITORY_PREFERENCES)[number]) => def.kind === "theme";
    const all: Change[] = [
      {
        section: FIXED_STEPS.general.label,
        label: "Group",
        before: props.saved.group?.trim() || "none",
        after: group().trim() || "none",
      },
      {
        section: FIXED_STEPS.general.label,
        label: "App name",
        before: props.saved.appName?.trim() || "none",
        after: appName().trim() || "none",
      },
      ...REPOSITORY_PREFERENCES.filter(isTheme).map(prefChange(FIXED_STEPS.theme.label)),
      {
        section: FIXED_STEPS.dashboard.label,
        label: "Enabled",
        before: onOff(openedDashboard.enabled),
        after: onOff(dashboard().enabled),
      },
      {
        section: FIXED_STEPS.dashboard.label,
        label: "Time window",
        before: windowDaysLabel(openedDashboard.windowDays),
        after: windowDaysLabel(dashboard().windowDays),
      },
      ...props.providers.flatMap(provider => {
        const before = original[provider.id] ?? provider.settings;
        const now = draftOf(provider);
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
      ...REPOSITORY_PREFERENCES.filter(d => !isTheme(d)).map(prefChange(FIXED_STEPS.preferences.label)),
    ];
    return all.filter(c => c.before !== c.after);
  });
  const changeSections = () => new Set(changes().map(c => c.section)).size;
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
  const [scrolled, setScrolled] = createSignal(0);
  const attachStepList = (box: ScrollBoxRenderable) => {
    stepList = box;
    const follow = () => setScrolled(box.scrollTop);
    box.verticalScrollBar.on("change", follow);
    box.content.on("resize", follow);
  };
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
  const canAdd = (row: Extract<SelectableRow, { kind: "text" }>) =>
    typed().trim() !== "" && (!row.accepts || row.accepts(typed()));
  const leaveField = () => {
    const row = selected();
    if (editing() && row?.kind === "text" && (!row.accepts || row.accepts(typed()))) row.set(typed().trim());
    setEditing(false);
    setRefused(false);
  };
  const goTo = (next: string) => {
    leaveField();
    const provider = allSteps.find(info => info.id === next)?.provider;
    if (provider) for (const need of requirementsOf(provider)) locate(need, true);
    setLeaving(null);
    setSaveFailed(false);
    setStep(next);
    if (stepList) stepList.scrollTop = 0;
    setScrolled(0);
    const picked = selectable().findIndex(r => r.kind === "theme" && r.id === preferences().theme);
    const first = selectable().findIndex(r => r.kind !== "info");
    setCursor(Math.max(0, picked >= 0 ? picked : first));
  };

  createEffect(() => {
    const row = selected();
    props.previewTheme?.(row?.kind === "theme" ? row.id : preferences().theme);
  });
  onCleanup(() => props.previewTheme?.(opened.theme));

  // Only scroll when step/cursor moves: newly rebuilt rows aren't laid out yet and would read as top=0.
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
    setSaveFailed(
      !props.onSave({
        group: group().trim(),
        appName: appName().trim(),
        preferences: after,
        changed,
        providers,
        dashboard: dashboard() === openedDashboard ? undefined : dashboard(),
      }),
    );
  };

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
  const forget = (row: SelectableRow | undefined) => {
    if (row?.kind !== "entry") return;
    const at = cursor();
    row.forget();
    setCursor(selectable()[at]?.kind === "entry" ? at : Math.max(0, at - 1));
  };
  const leave = (key: "escape" | "q") => {
    if (changes().length > 0 && leaving() !== key) setLeaving(key);
    else if (key === "q") renderer.destroy();
    else props.onClose();
  };

  useModalKeys(event => {
    if (event.eventType === "release") return;
    const own = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const name = event.name;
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
      own();
      moveStep(name === "left" || name === "h" ? -1 : 1);
    } else if ((down || up) && step() === FIXED_STEPS.save.id) {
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

  const saveExplanation = props.firstRun
    ? "Enter saves these changes. Esc keeps the defaults instead, and this setup doesn't open again."
    : "Enter saves these changes. Esc closes the setup without them.";
  const neededExplanation =
    "Enter saves anyway. A provider under Still needed shows less, or nothing, until it has it.";
  const unchangedExplanation = props.firstRun
    ? "Nothing changed. Enter or Esc keeps the defaults, and this setup doesn't open again."
    : "Nothing changed. Enter or Esc closes the setup.";
  const failedExplanation = "The settings file couldn't be written. Nothing is saved yet. Enter tries again.";
  const leaveExplanation = (key: "Esc" | "q", onSummary = false) =>
    `${key} again ${key === "q" ? "quits codepulse" : props.firstRun ? "keeps the defaults" : "closes the setup"} without these changes. Enter${onSummary ? "" : " on the Summary"} saves them.`;

  const bannerLines = Math.max(
    ...[
      ...[...welcomeRows, ...generalRows, ...themeRows, ...untrack(preferenceRows)].map(r =>
        r.kind === "header" || r.kind === "note" ? "" : r.explanation,
      ),
      SETTING_EXPLANATIONS.dashboard,
      SETTING_EXPLANATIONS.dashboardWindow,
      ...props.providers.flatMap(p => [
        providerExplanation(p.name, p.setup.shows),
        ...Object.values(p.setup.explanations),
      ]),
      welcomeExplanation,
      copiedExplanation,
      saveExplanation,
      neededExplanation,
      unchangedExplanation,
      failedExplanation,
      leaveExplanation("Esc"),
      COPY_EXPLANATION,
    ].map(text => wrapWords(text, ROW_WIDTH).length),
  );

  const listNoun = (row: SelectableRow) =>
    (row.label.startsWith("New ") ? row.label.slice(4) : row.label).toLowerCase();
  const refusedNoun = (row: SelectableRow) =>
    (row.kind === "text" ? /^Enter (.+?)…$/.exec(row.placeholder)?.[1] : undefined) ?? listNoun(row);
  const sameEntry = (value: string) => value.trim().replace(/\/+$/, "");
  const listedAlready = () => {
    const value = sameEntry(typed());
    return value !== "" && selectable().some(other => other.kind === "entry" && sameEntry(other.value()) === value);
  };
  const refusalTitle = (row: SelectableRow): string =>
    row.kind === "text" && row.listFirst
      ? "No repository with settings has this name"
      : listedAlready()
        ? "Already listed"
        : `Not a valid ${refusedNoun(row)}`;
  const refusal = (row: SelectableRow): string =>
    row.kind !== "text"
      ? row.explanation
      : row.listFirst
        ? "Only a repository with settings can be copied. The list names each one."
        : listedAlready()
          ? `The list has this ${listNoun(row)} already.`
          : row.explanation;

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
        ? ["error", refusalTitle(row), refusal(row)]
        : step() === FIXED_STEPS.welcome.id && !editing()
          ? copied()
            ? ["info", `Copied from ${copied()}`, copiedExplanation]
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
    const lines = wrapWords(explanation, ROW_WIDTH);
    // Pad with space lines (empty lines collapse) so the card height below the banner never shifts.
    return {
      kind,
      title,
      message: [...lines, ...Array(Math.max(0, bannerLines - lines.length)).fill(" ")].join("\n"),
    };
  };

  const footer = (): { action: FooterHint[]; rest: FooterHint[]; widest: FooterHint[] } => {
    if (editing()) {
      const row = selected();
      const listed =
        row?.kind === "text" &&
        matchingSuggestions(
          row.suggestions().filter(s => !row.accepts || row.accepts(s.value)),
          typed() === row.value() ? "" : typed(),
        ).length > 0;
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
    const close = { key: "esc", desc: " close", rank: 1, run: () => leave("escape") };
    const quit = { key: "q", desc: " quit", rank: 1, run: () => leave("q") };
    if (step() === FIXED_STEPS.save.id) {
      const scroll = moreAbove() || moreBelow() ? [{ key: "↑/↓", desc: " scroll", rank: 1 }] : [];
      const action = [{ key: "enter", desc: " save", rank: 1, run: save }];
      return { action, widest: action, rest: [switching, ...scroll, close, quit] };
    }
    const enterOf = (row: SelectableRow | undefined): FooterHint[] => {
      if (!row) return [];
      const run = () => activate(row);
      switch (row.kind) {
        case "text":
          return [{ key: "enter", desc: row.listFirst ? " select" : " edit", rank: 1, run }];
        case "cycle":
          return isFixed(row) ? [] : [{ key: "enter", desc: " cycle", rank: 1, run }];
        case "toggle":
          return row.disabled?.() ? [] : [{ key: "enter", desc: " toggle", rank: 1, run }];
        case "theme":
          return [{ key: "enter", desc: " select", rank: 1, run }];
        case "info":
          return row.copyable?.() ? [{ key: "enter", desc: " copy", rank: 1, run }] : [];
        case "entry":
          return [
            { key: "enter", desc: " copy", rank: 1, run },
            { key: "f", desc: " remove", rank: 1, run: () => forget(row) },
          ];
      }
    };
    const widest = selectable()
      .map(enterOf)
      .reduce((most, hints) => (hintsWidth(hints) > hintsWidth(most) ? hints : most), []);
    const moves = selectable().length > 1 || moreAbove() || moreBelow() ? [navigate] : [];
    return { action: enterOf(selected()), widest, rest: [switching, ...moves, close, quit] };
  };

  const footerLines = (): FooterHint[][] => {
    const { action, rest, widest } = footer();
    const fit = (hints: FooterHint[]) => {
      const kept = new Set(fitHints(hints, LOGO_WIDTH));
      return hints.filter(h => kept.has(h));
    };
    if (editing() && hintsWidth([...widest, ...rest]) <= LOGO_WIDTH) return [fit([...action, ...rest])];
    const leaveHints = rest.filter(h => h.key === "esc" || h.key === "q");
    return [fit([...action, ...rest.filter(h => !leaveHints.includes(h))]), fit(leaveHints)];
  };

  const marked = () => current().provider !== undefined;
  const valueRoom = () => VALUE_WIDTH - (marked() ? MARK_WIDTH : 0);

  const sectionHeader = (label: string, spaced: boolean) => (
    <box flexDirection="column" paddingX={4}>
      <Show when={spaced}>
        <box height={1} />
      </Show>
      <text wrapMode="none" fg={t().accent}>
        <strong>{label}</strong>
      </text>
    </box>
  );

  const markText = (mark: (() => boolean | null) | undefined) => {
    const valid = mark?.();
    return (
      <text selectable={false} flexShrink={0} width={MARK_WIDTH} wrapMode="none" fg={valid ? t().success : t().error}>
        {valid === true ? " ✓" : valid === false ? " ✗" : "  "}
      </text>
    );
  };

  const columns = (label: string, labelColor: () => string, value: JSX.Element, mark?: () => boolean | null) => (
    <>
      <text selectable={false} flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={labelColor()}>
        {label}
      </text>
      <box width={valueRoom()} flexShrink={0} flexDirection="row" justifyContent="flex-end">
        {value}
      </box>
      <Show when={marked()}>{markText(mark)}</Show>
    </>
  );

  const valueText = (text: () => string, color: () => string = () => t().foreground, keepStart = false) => (
    <text selectable={false} wrapMode="none" fg={color()}>
      {(keepStart ? clipRight : clipLeft)(text(), valueRoom())}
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
          <Show when={next && next.kind !== "header"}>
            <box height={1} />
          </Show>
        </box>
      );
    if (row.kind === "header") return sectionHeader(row.label, !first);
    const isSelected = () => selected() === row;
    const edited = () => isSelected() && editing();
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
      <box
        ref={(el: Renderable) => rowRefs.set(row, el)}
        flexDirection="row"
        height={1}
        flexShrink={0}
        paddingX={4}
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
          event.stopPropagation();
          event.preventDefault();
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
              const isCopied = () => copiedLabel() === entry().label;
              return (
                <>
                  <text selectable={false} flexGrow={1} flexShrink={1} wrapMode="none" fg={labelColor()}>
                    {`· ${clipLeft(entry().value(), ROW_WIDTH - 2 - (isCopied() ? COPIED.length : 0))}`}
                  </text>
                  <Show when={isCopied()}>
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
              const offered = createMemo(() => {
                const { accepts } = field();
                const all = field().suggestions();
                return accepts ? all.filter(s => accepts(s.value)) : all;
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
                    listRoom={ROW_WIDTH - (marked() ? MARK_WIDTH : 0) - 2}
                    suggestions={offered()}
                    listFirst={field().listFirst}
                    listOverhang={marked() ? MARK_WIDTH : 0}
                    listBottom={() => (stepList ? stepList.screenY + STEP_HEIGHT + 3 : undefined)}
                    onListChange={setListOpen}
                    onSubmit={value => {
                      // Read `field()` before closing editing so the Match branch hasn't unmounted.
                      const r = field();
                      const nothing = !value.trim() || value.trim() === r.value();
                      if ((r.listFirst && nothing) || (r.adds && !value.trim())) {
                        setEditing(false);
                        setRefused(false);
                        return;
                      }
                      if (r.accepts && !r.accepts(value)) {
                        setRefused(true);
                        return;
                      }
                      r.set(value.trim());
                      setEditing(false);
                      if (r.adds && value.trim()) {
                        setTyped("");
                        setAdded(true);
                        setEditing(true);
                      }
                    }}
                    onCancel={() => {
                      const r = field();
                      if (r.adds && canAdd(r)) r.set(typed().trim());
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
            {theme => (
              <>
                <text selectable={false} flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={labelColor()}>
                  {theme().label}
                </text>
                <ThemeSwatch
                  selectable={false}
                  picked={preferences().theme === theme().id}
                  lit={isSelected() || hovered() === row}
                  accent={theme().accent ?? t().accent}
                  bg={t().background}
                />
              </>
            )}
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

  const summaryColumns = createMemo(() => {
    const shared = changeColumns(changes());
    const fits = (c: Change) =>
      c.label.length <= shared.label &&
      (c.entry
        ? c.after.length <= shared.before + ARROW.length + shared.after
        : c.before.length <= shared.before && c.after.length <= shared.after);
    const bySection = new Map<string, Change[]>();
    for (const c of changes()) bySection.set(c.section, [...(bySection.get(c.section) ?? []), c]);
    return new Map([...bySection].map(([section, rs]) => [section, rs.every(fits) ? shared : changeColumns(rs)]));
  });

  const changeRow = (change: Change) => {
    const cols = summaryColumns().get(change.section) ?? changeColumns([change]);
    const label = truncateCells(change.label, cols.label);
    const before = change.entry ? "" : cutValue(change.before, cols.before);
    const after = cutValue(change.after, change.entry ? cols.before + ARROW.length + cols.after : cols.after);
    const isCut = label !== change.label || (!change.entry && before !== change.before) || after !== change.after;
    const whole = change.entry
      ? `${change.section} ${change.label}: ${change.after}`
      : `${change.section} ${change.label}: ${change.before} → ${change.after}`;
    return (
      <box
        flexDirection="row"
        height={1}
        flexShrink={0}
        paddingLeft={4 + SUMMARY_INDENT}
        paddingRight={4}
        onMouseOver={(event: MouseEvent) => hoverTip(event.target, isCut ? { text: whole } : null)}
        onMouseOut={() => hoverTip(null)}
      >
        <text wrapMode="none" width={cols.label + 2} flexShrink={0} fg={t().foreground}>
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
          <text wrapMode="none" fg={t().foregroundMuted}>
            {`${before.padStart(cols.before)}${ARROW}`}
            <span style={{ fg: t().foreground }}>{after}</span>
          </text>
        </Show>
      </box>
    );
  };

  const missing = (info: StepInfo) => info.provider !== undefined && needs().some(n => n.name === info.provider?.name);
  const badgeParts = (info: StepInfo) => [
    { text: ` ${info.label}`, mark: false },
    ...(missing(info) ? [{ text: " ✗", mark: true }] : []),
    { text: " ", mark: false },
  ];
  const bandLayout = createMemo(() => {
    let x = 0;
    return allSteps.map(info => {
      const width = badgeParts(info).reduce((sum, part) => sum + part.text.length, 0);
      const at = { info, x, width };
      x += width + 1;
      return at;
    });
  });
  const overflows = createMemo(() => {
    const last = bandLayout().at(-1);
    return last !== undefined && last.x + last.width > ROW_WIDTH;
  });
  const bandWidth = () => (overflows() ? ROW_WIDTH - 2 * (ARROW_WIDTH + 1) : ROW_WIDTH);
  const bandPosition = createMemo<{ at: number; index: number }>(
    previous => {
      const all = bandLayout();
      const index = all.findIndex(b => b.info.id === step());
      if (index < 0) return { at: 0, index: 0 };
      const starts = all.map(b => b.x);
      const showing = (end: number) => starts.find(start => start + bandWidth() >= end) ?? 0;
      let at = [...starts].reverse().find(start => start <= previous.at) ?? 0;
      const before = all[Math.max(0, index - 1)];
      const after = all[Math.min(all.length - 1, index + 1)];
      const showBefore = () => {
        if (before.x < at) at = before.x;
      };
      const showAfter = () => {
        if (after.x + after.width > at + bandWidth()) at = showing(after.x + after.width);
      };
      if (index < previous.index) {
        showAfter();
        showBefore();
      } else {
        showBefore();
        showAfter();
      }
      if (all[index].x < at) at = all[index].x;
      return { at, index };
    },
    { at: 0, index: 0 },
  );
  const bandScroll = () => bandPosition().at;
  const hiddenSteps = (direction: -1 | 1) =>
    bandLayout()
      .filter(b => (direction < 0 ? b.x + 1 < bandScroll() : b.x + b.width - 1 > bandScroll() + bandWidth()))
      .map(b => b.info);
  const bandPieces = createMemo(() => {
    const from = bandScroll();
    return bandLayout().flatMap(badge => {
      const start = Math.max(badge.x, from);
      let end = Math.min(badge.x + badge.width, from + bandWidth());
      const nameStart = badge.x + 1;
      const nameEnd = nameStart + badge.info.label.length;
      const cutStart = start > badge.x + 1;
      const markOnly = end < badge.x + badge.width - 1 && end >= nameEnd;
      if (markOnly) end = nameEnd;
      const cutEnd = !markOnly && end < badge.x + badge.width - 1;
      const letters =
        Math.min(end, nameEnd) - Math.max(start, nameStart) - (cutStart ? 1 : 0) - (cutEnd && end <= nameEnd ? 1 : 0);
      const stub = letters < 1;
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
  // Mutable ref (not a signal): suppress band hover tooltips after a click until the pointer moves.
  const bandTips = { quiet: false };
  let card: BoxRenderable | undefined;
  const cardEnd = () => (card ? card.screenX + card.width : undefined);

  const bandMouse = (opts: {
    id: string;
    enabled?: () => boolean;
    showTip: (target: Renderable | null) => void;
    clearTip: () => void;
    onClick: () => void;
  }) => ({
    onMouseOver: (event: MouseEvent) => {
      if (opts.enabled && !opts.enabled()) return;
      setHoveredStep(opts.id);
      if (!bandTips.quiet) opts.showTip(event.target);
    },
    onMouseMove: (event: MouseEvent) => {
      if (!bandTips.quiet || (opts.enabled && !opts.enabled())) return;
      bandTips.quiet = false;
      opts.showTip(event.target);
    },
    onMouseOut: () => {
      setHoveredStep(null);
      opts.clearTip();
    },
    onMouseDown: (event: MouseEvent) => {
      if (event.button !== MouseButton.LEFT || (opts.enabled && !opts.enabled())) return;
      event.stopPropagation();
      bandTips.quiet = true;
      opts.clearTip();
      opts.onClick();
    },
  });

  const stepArrow = (direction: -1 | 1) => {
    const id = direction < 0 ? "◂" : "▸";
    const enabled = () => (direction < 0 ? stepIndex() > 0 : stepIndex() < allSteps.length - 1);
    const hint = () => (direction < 0 ? "click for the previous step" : "click for the next step");
    const tip = badgeTip(
      () => hiddenSteps(direction).map(info => ({ name: `${info.label}${missing(info) ? " ✗" : ""}`, dimmed: true })),
      () => CARD_TIP_ROOM,
      hint,
      () => step() === FIXED_STEPS.save.id,
      cardEnd,
    );
    return (
      <box
        flexShrink={0}
        width={ARROW_WIDTH}
        backgroundColor={enabled() && hoveredStep() === id ? t().backgroundElementActive : t().backgroundElement}
        {...bandMouse({
          id,
          enabled,
          showTip: target => (hiddenSteps(direction).length > 0 ? tip(target) : hintTip(hint, cardEnd)(target)),
          clearTip: () => tip(null),
          onClick: () => moveStep(direction),
        })}
      >
        <text selectable={false} wrapMode="none" fg={enabled() ? t().foreground : t().foregroundMuted}>
          {` ${id} `}
        </text>
      </box>
    );
  };

  const stepBadge = (piece: ReturnType<typeof bandPieces>[number]) => {
    const info = piece.info;
    const isCurrent = () => step() === info.id;
    const lit = () => !isCurrent() && hoveredStep() === info.id;
    const parts = () => {
      const sliced = sliceParts(badgeParts(info), piece.from, piece.to);
      const shown = piece.stub ? sliced.map(p => ({ ...p, text: " ".repeat(p.text.length), mark: false })) : sliced;
      if (piece.stub && piece.to - piece.from < 2) return shown;
      const first = shown[0];
      const last = shown[shown.length - 1];
      if (piece.cutStart && first) shown[0] = { ...first, text: `…${first.text.slice(1)}`, mark: false };
      if (piece.cutEnd && last) shown[shown.length - 1] = { ...last, text: `${last.text.slice(0, -1)}…`, mark: false };
      return shown;
    };
    const tip = badgeTip(
      () => [{ name: `${info.label}${missing(info) ? " ✗" : ""}`, dimmed: true }],
      () => CARD_TIP_ROOM,
      undefined,
      undefined,
      cardEnd,
    );
    const tipped = piece.cutStart || piece.cutEnd || piece.markOnly || piece.stub;
    return (
      <box
        position="absolute"
        left={piece.left}
        flexShrink={0}
        backgroundColor={isCurrent() ? t().accent : lit() ? t().backgroundElementActive : t().backgroundElement}
        {...bandMouse({
          id: info.id,
          showTip: target => {
            if (tipped) tip(target);
          },
          clearTip: () => tip(null),
          onClick: () => goTo(info.id),
        })}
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
                <Show when={needs().length > 0}>
                  {sectionHeader("Still needed", false)}
                  <For each={needs()}>
                    {need => summaryRow(need.name, neededPhrase(need.missing, need.tools), () => t().warning)}
                  </For>
                </Show>
                {sectionHeader("Changes", needs().length > 0)}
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
                  <For each={changes()}>
                    {(change, at) => (
                      <>
                        <Show when={changes()[at() - 1]?.section !== change.section}>
                          <box flexDirection="row" height={1} flexShrink={0} paddingX={4}>
                            <text wrapMode="none" fg={t().foreground}>
                              <strong>{change.section}</strong>
                              <Show when={change.note}>
                                <span style={{ fg: t().foregroundMuted }}>{`  ${change.note}`}</span>
                              </Show>
                            </text>
                          </box>
                        </Show>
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
