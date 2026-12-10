import type { BoxRenderable, Renderable, ScrollBoxRenderable } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js";
import packageJson from "../../../../package.json";
import type { Requirement, ToolCheck } from "../../../core/requirements";
import { REPO_METADATA_MAX_LENGTH } from "../../../core/settings/config";
import type { SettingsSection } from "../../../core/settings/provider-section";
import { appNameSuggestions, groupSuggestions, type Suggestion } from "../../../core/settings/suggestions";
import { BASIC_LAYOUT_HEIGHT, isBasicLayout } from "../../constants";
import { buildDashboardItems } from "../../hooks/menu-dashboard-items";
import { useClipboard } from "../../hooks/use-clipboard";
import { useQuit } from "../../hooks/use-quit";
import { moreLabel } from "../../hooks/use-scroll-more";
import { useT } from "../../hooks/use-t";
import { useModalKeys } from "../../keyboard/dispatcher";
import { providerExplanation, SETTING_EXPLANATIONS } from "../../setting-explanations";
import {
  draftPreferenceStore,
  type PreferenceChoice,
  type PreferenceChoices,
  REPOSITORY_PREFERENCES,
  type RepositoryPreferences,
  setCycled,
  showStored,
} from "../../settings/repository-preferences";
import { scheduleScrollIntoView, scrollElementIntoView, useScrollSchedule } from "../../utils/scroll";
import { wrapWords } from "../../utils/wrap-words";
import { KeyHint, KeyHintSeparator } from "../key-hint";
import { LOGO_WIDTH } from "../logo-art";
import LogoBanner from "../logo-banner";
import MessageBox from "../message-box";
import MoreMarker from "../more-marker";
import { bannerLineCount, setupBanner } from "./banner";
import { setupChanges, setupNeeds } from "./changes";
import { footerLines, setupFooter } from "./footer";
import {
  COPY_EXPLANATION,
  FIXED_STEPS,
  FOOTER_LINES,
  type GuidedSetupProps,
  introduction,
  isFixed,
  LOGO_MIN_HEIGHT,
  MIN_STEP_HEIGHT,
  nextOption,
  ROW_WIDTH,
  type SelectableRow,
  type SetupProvider,
  type SetupRow,
  STEP_HEIGHT,
  type StepInfo,
  startViewIn,
} from "./model";
import { copiedSettings, copyChoices, providerItems, settingItemToRow } from "./provider-rows";
import { type SetupRowContext, SetupRowView } from "./setup-row";
import { StepBand } from "./step-band";
import { SetupSummary } from "./summary";

type TextRow = Extract<SelectableRow, { kind: "text" }>;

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
  /** The steps' height: STEP_HEIGHT from 30 rows, less below, so the card fits the terminal. */
  const stepHeight = () =>
    Math.max(MIN_STEP_HEIGHT, STEP_HEIGHT - Math.max(0, BASIC_LAYOUT_HEIGHT - dimensions().height));
  const quit = useQuit();
  const scrollSchedule = useScrollSchedule();
  const { copiedId: copiedLabel, copyToClipboard } = useClipboard();

  const [step, setStep] = createSignal<string>(FIXED_STEPS.welcome.id);
  const [cursor, setCursor] = createSignal(0);
  const [editing, setEditing] = createSignal(false);
  /** The edited field's list is open: ↑/↓ choose in it and Esc closes it, the footer says. */
  const [listOpen, setListOpen] = createSignal(false);
  /** The value chosen in an open list: the banner says what it is instead of the field. */
  const [chosen, setChosen] = createSignal<Suggestion | null>(null);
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
  const [group, setGroup] = createSignal(props.saved.group ?? "");
  const [appName, setAppName] = createSignal(props.saved.appName ?? "");
  // Snapshot initial settings untracked because live theme previews mutate props.preferences.
  const opened: RepositoryPreferences = untrack(() => ({ ...props.preferences }));
  const [preferences, setPreferences] = createSignal<RepositoryPreferences>({ ...opened });
  const prefer = <Key extends keyof RepositoryPreferences>(key: Key, value: RepositoryPreferences[Key]) =>
    setPreferences(current => ({ ...current, [key]: value }));
  /** Each provider's settings as the setup opened, by its id: Save compares with these. */
  const original: Readonly<Record<string, SettingsSection>> = untrack(() =>
    Object.fromEntries(props.providers.map(p => [p.id, p.settings])),
  );
  /** Each provider's draft, by its id: written by Save. */
  const [drafts, setDrafts] = createSignal<Record<string, SettingsSection>>({ ...original });
  const draftOf = (p: SetupProvider) => drafts()[p.id] ?? p.settings;
  const setDraft = (p: SetupProvider, next: SettingsSection) => setDrafts(cur => ({ ...cur, [p.id]: next }));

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
        setLocated(prev => new Map(prev).set(need.id, result));
      });
  };
  /**
   * What a provider on its draft needs on this machine, as Menu → Providers lists it: of tools doing the same job (pnpm
   * and npm), one found is enough, the others missing left out.
   */
  const requirementsOf = (provider: SetupProvider): Requirement[] => {
    const list = provider.requirements?.(draftOf(provider)) ?? [];
    const checks = located();
    const covered = new Set(list.filter(n => n.oneOf && checks.get(n.id)?.found).map(n => n.oneOf));
    return list.filter(n => !(n.oneOf && covered.has(n.oneOf) && checks.get(n.id)?.found === false));
  };
  // Each tool looked up once it is needed: a provider turned on, the repository's paths read.
  createEffect(() => {
    for (const provider of props.providers)
      for (const need of provider.requirements?.(draftOf(provider)) ?? []) locate(need);
  });
  /** The tools a provider on lacks, by the name Still needed gives them: those of a job another does too (npm) only add hints. */
  const missingTools = (provider: SetupProvider): string[] =>
    requirementsOf(provider)
      .filter(n => !n.oneOf && located().get(n.id)?.found === false)
      .map(n => n.noun ?? n.label);
  const openedDashboard = untrack(() => props.dashboard);
  const [dashboard, setDashboard] = createSignal(openedDashboard);

  /** The other repositories by name: Copy from takes one of them. */
  const sources = new Map(props.sources.map(s => [s.name, s]));
  /** The one copied from, by name: Copy from shows it. */
  const [copied, setCopied] = createSignal("");
  /** Another repository's settings taken over: its group, theme, preferences and providers, never its name or lists. */
  const copyFrom = (name: string) => {
    const source = sources.get(name.trim());
    // The one already copied, left again: the changes since stay.
    if (!source || source.name === copied()) return;
    // A copy is the source's: without a group, none.
    setGroup(source.group ?? "");
    const known = props.themes.some(th => th.id === source.preferences.theme);
    setPreferences(cur => ({ ...source.preferences, theme: known ? source.preferences.theme : cur.theme }));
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
            suggestions: () => copyChoices(props.sources, group(), props.providers),
            explanation: COPY_EXPLANATION,
            accepts: (name: string) => sources.has(name.trim()),
            listFirst: true,
          },
        ]
      : []),
  ];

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
    buildDashboardItems(dashboard(), setDashboard).flatMap(item =>
      item.kind === "toggle" || item.kind === "cycle" ? settingItemToRow(item, { toggleTitle: "Dashboard" }) : [],
    );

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

  /** The themes and the views on in the draft, by name: what the rows offer and the changes show. */
  const choices = createMemo<PreferenceChoices>(() => ({
    themes: props.themes,
    startViews: props.views.filter(
      v => v.id === "git" || (v.id === "dashboard" ? dashboard().enabled : drafts()[v.id]?.enabled === true),
    ),
  }));
  /** As the setup opened: what Save's list shows before each change. */
  const openedChoices: PreferenceChoices = untrack(choices);
  /** The draft the rows change: written by Save, as the Menu's are at once. */
  const draft = draftPreferenceStore(preferences, prefer);
  /** Menu → Repository → Preferences, from the same definitions: the theme has its own step. The badge names them. */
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
  const selectable = () => rows().filter((r): r is SelectableRow => r.kind !== "header" && r.kind !== "note");
  const selected = () => {
    const all = selectable();
    return all[Math.min(cursor(), all.length - 1)];
  };
  /**
   * What the field being edited offers its list (not what it would refuse: a job already listed), worked out as it
   * opens and read by the list and the footer alike, not again at each key typed.
   */
  const offered = createMemo<readonly Suggestion[]>(() => {
    const row = editing() ? selected() : undefined;
    if (row?.kind !== "text") return [];
    const all = row.suggestions();
    const accepts = row.accepts;
    return accepts ? all.filter(s => accepts(s.value)) : all;
  });

  /** What Save changes, under each step's name in the steps' order. */
  const changes = createMemo(() =>
    setupChanges(
      props.providers,
      {
        group: props.saved.group ?? "",
        appName: props.saved.appName ?? "",
        preferences: opened,
        choices: openedChoices,
        dashboard: openedDashboard,
        providers: original,
      },
      {
        group: group(),
        appName: appName(),
        preferences: preferences(),
        choices: choices(),
        dashboard: dashboard(),
        providers: drafts(),
      },
    ),
  );
  /** The steps the changes are under, each counted once: a line of its own above its changes. */
  const changeSections = () => new Set(changes().map(c => c.section)).size;
  /** Each provider turned on and what it still needs: the Summary lists them before Save. */
  const needs = createMemo(() => setupNeeds(props.providers, draftOf, missingTools));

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
  const moreBelow = () => listHeight() - scrolled() > stepHeight() + 0.5;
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
    const picked = selectable().findIndex(r => r.kind === "theme" && r.id === preferences().theme);
    const first = selectable().findIndex(r => r.kind !== "info");
    setCursor(Math.max(0, picked >= 0 ? picked : first));
  };

  // The app in the theme under the cursor while the themes are open, else in the one picked. Closing, the setup puts
  // back the theme it started with: Save's settings bring the picked one back, Esc leaves it as it was.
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
    else if (key === "q") quit();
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

  /** The banner's text lines: as many as the longest explanation takes, so the card under it never moves. */
  const bannerLines = bannerLineCount(
    props.firstRun,
    [...welcomeRows, ...generalRows, ...themeRows, ...untrack(preferenceRows)],
    props.providers,
  );
  /** Worked out once for each change it reads, as the banner reads it three times in a draw. */
  const banner = createMemo(() =>
    setupBanner({
      firstRun: props.firstRun,
      step: step(),
      row: selected(),
      selectable: selectable(),
      editing: editing(),
      typed: typed(),
      refused: refused(),
      chosen: chosen(),
      leaving: leaving(),
      copied: copied(),
      saveFailed: saveFailed(),
      changes: changes().length,
      needs: needs().length,
      lines: bannerLines,
    }),
  );

  /** The footer's lines, worked out once for each change it reads, so a draw doesn't fit its hints again. */
  const footer = createMemo(() => {
    const row = selected();
    return footerLines(
      setupFooter(
        {
          step: step(),
          row,
          selectable: selectable(),
          editing: editing(),
          listOpen: listOpen(),
          offered: offered(),
          typed: typed(),
          done: added() || (row?.kind === "text" && canAdd(row)),
          scrolls: moreAbove() || moreBelow(),
        },
        { activate, forget, leave, save },
      ),
      editing(),
    );
  });

  /** The edited field's Enter: what it takes is set, a list's field opens again for the next entry. */
  const submit = (r: TextRow, value: string) => {
    // Nothing chosen in a list it takes only from (Copy from), or what it holds, or nothing more to add to a list (New
    // job, open again after an entry): closed, as Esc.
    const nothing = !value.trim() || value.trim() === r.value();
    if ((r.listFirst && nothing) || (r.adds && !value.trim())) {
      setEditing(false);
      setRefused(false);
      return;
    }
    // What it can't take (a job already listed) keeps the field open, as the Menu's, and the banner says why.
    if (r.accepts && !r.accepts(value)) {
      setRefused(true);
      return;
    }
    r.set(value.trim());
    setEditing(false);
    // A field adding to a list opens again, empty, for the next one: letters typed next are its.
    if (r.adds && value.trim()) {
      setTyped("");
      setAdded(true);
      setEditing(true);
    }
  };
  const rowContext: SetupRowContext = {
    selected,
    editing,
    hovered,
    setHovered,
    marked: () => current().provider !== undefined,
    copiedLabel,
    theme: () => preferences().theme,
    refused,
    offered,
    listBottom: () => (stepList ? stepList.screenY + stepHeight() + 3 : undefined),
    activate,
    select: row => {
      leaveField();
      setCursor(selectable().indexOf(row));
    },
    submit,
    cancel: r => {
      if (r.adds && canAdd(r)) r.set(typed().trim());
      setEditing(false);
      setRefused(false);
    },
    input: value => {
      setTyped(value);
      setRefused(false);
    },
    setListOpen,
    setChosen,
    rowRefs,
  };

  /** The card, so the band's tooltips stay on it: they end by its right edge. */
  let card: BoxRenderable | undefined;

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={t().backgroundPanel}>
      <box flexGrow={1} flexDirection="column" justifyContent="center" alignItems="center">
        <Show when={dimensions().height >= LOGO_MIN_HEIGHT && !isBasicLayout(dimensions())}>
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
          <StepBand
            steps={allSteps}
            step={step()}
            missing={(info: StepInfo) =>
              info.provider !== undefined && needs().some(n => n.name === info.provider?.name)
            }
            onMove={moveStep}
            onGo={goTo}
            cardEnd={() => (card ? card.screenX + card.width : undefined)}
          />
          <box height={1} />

          {/* Every step as tall: the card and the banner above it never move. What is longer scrolls. */}
          <scrollbox
            ref={attachStepList}
            height={stepHeight()}
            flexShrink={0}
            scrollY
            scrollX={false}
            verticalScrollbarOptions={{ visible: false }}
          >
            <box flexDirection="column">
              <For each={rows()}>
                {(row, at) => <SetupRowView row={row} first={at() === 0} next={rows()[at() + 1]} ctx={rowContext} />}
              </For>
              <Show when={step() === FIXED_STEPS.save.id}>
                <SetupSummary needs={needs()} changes={changes()} />
              </Show>
            </box>
          </scrollbox>

          <box height={1} />
          <box flexDirection="row" paddingX={4}>
            {/* Always there, its width fixed: one arrow first, the second only both ways, so `more` never moves. */}
            <MoreMarker text={moreLabel(moreAbove(), moreBelow())} />
            <box flexGrow={1} />
            <text wrapMode="none" fg={t().foregroundMuted}>
              {`v${packageJson.version}`}
            </text>
          </box>
        </box>

        <box height={1} />
        {/* As wide as the card, its right edge the card's: a second line when one doesn't hold it, room for it always. */}
        <box flexDirection="column" width={LOGO_WIDTH} height={FOOTER_LINES}>
          <For each={footer()}>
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
