import type { Accessor } from "solid-js";
import { createEffect, createMemo, createSignal, on, onCleanup } from "solid-js";
import { type DashboardSettings, DEFAULT_DASHBOARD_SETTINGS } from "../../core/dashboard-settings";
import { branchLabel } from "../../core/git/log";
import type { ProviderDetailView, ProviderView } from "../../core/provider-model";
import type { CodepulseConfig, ConfigInfo, ProviderSection } from "../../core/settings/config";
import { DEFAULT_TOOLTIP_DELAY_MS } from "../../core/settings/config";
import { settingsChanges } from "../../core/settings/provider-section";
import { repositoryName } from "../../core/settings/suggestions";
import type { TokenSettings } from "../../core/token";
import { useGit, useProviderSet, useSettings, useSystem } from "../context/ports";
import { useProviderModules } from "../context/provider-modules";
import { useAppState } from "../context/state";
import type { Theme } from "../context/theme";
import type { TokenChecks } from "../providers/shared/menu-rows";
import { lookupOf, sharedSuggestions } from "../settings/provider-suggestions";
import {
  livePreferenceStore,
  type PreferenceChoices,
  type PreferenceDefinition,
  type PreferenceStore,
  REPOSITORY_PREFERENCES,
  setCycled,
  showStored,
} from "../settings/repository-preferences";
import type { RepoSettings } from "../types/repo-settings";
import { branchColors, branchItems, branchTrackWidths } from "./menu-branch-items";
import { cursorAfterRowsChange } from "./menu-cursor";
import { buildDashboardItems } from "./menu-dashboard-items";
import { COPYABLE_VISIBLE_WIDTH, isSelectable, type MenuTab, type SettingItem } from "./menu-items-types";
import { copySubject, promptItems } from "./menu-prompt-items";
import { explainedItems } from "./menu-provider-items";
import { relativeAgeLabel, repositoryItems } from "./menu-repository-items";
import { useMenuRequirements } from "./use-menu-requirements";

export interface MenuItemsOptions {
  /** Currently active tab. */
  activeTab: Accessor<MenuTab>;
  /** Theme name accessor (e.g. "catppuccin-mocha"). */
  themeName: Accessor<string>;
  themes: Record<string, Theme>;
  /** Set the active theme by name. */
  setTheme: (name: string) => void;
  /** Clipboard copy callback. */
  copyToClipboard: (text: string, id: string) => void;
  /** Prop callbacks forwarded from the component. */
  onFetch: () => void;
  /** ctrl+f: fetch, then fast-forward the branches that are only behind. */
  onPull?: () => void;
  onReload: () => void;
  onOpenDialog?: (dialogId: "theme") => void;
  onViewBranch: (branch: string | null) => void;
  onClose: () => void;
  configInfo?: ConfigInfo;
  /** Open the project selector to switch repos. */
  onSwitchRepo?: () => void;
  onOpenCache?: () => void;
  /** The guided setup, which closes the Menu. */
  onGuidedSetup?: () => void;
  /** Each provider's settings: its rows read and change them. */
  providerSettings?: Accessor<RepoSettings | undefined>;
  dashboardConfig?: Accessor<DashboardSettings | undefined>;
  onDashboardConfigChange?: (cfg: DashboardSettings) => void;
  startView?: Accessor<ProviderView | undefined>;
  onStartViewChange?: (view: ProviderView) => void;
  autoFastForward?: Accessor<boolean | undefined>;
  onAutoFastForwardChange?: (enabled: boolean) => void;
  tallCommitBlocks?: Accessor<boolean | undefined>;
  onTallCommitBlocksChange?: (enabled: boolean) => void;
  tooltips?: Accessor<boolean | undefined>;
  onTooltipsChange?: (enabled: boolean) => void;
  /** How long (ms) the mouse rests before a tooltip opens. */
  tooltipDelay?: Accessor<number | undefined>;
  onTooltipDelayChange?: (ms: number) => void;
  onRepoDisplayConfigChange?: (cfg: { group?: string; appName?: string }) => void;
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

export interface MenuItemsResult {
  activeItems: Accessor<SettingItem[]>;
  selectedItemIndex: Accessor<number | undefined>;
  branchTrackWidths: Accessor<{ addColWidth: number; delColWidth: number }>;
  /** Overflow chars for the currently-selected copyable item (for banner scroll). */
  bannerOverflow: Accessor<number>;
  moveCursor: (delta: number) => void;
  selectItem: (itemIndex: number) => boolean;
  activateItem: () => void;
  valueDisplay: (item: SettingItem) => string;
  footerVerb: () => string;
  /** The last change couldn't be written to the settings file: it holds for this session only. */
  notSaved: Accessor<boolean>;
}

const FOOTER_VERBS: Partial<Record<SettingItem["kind"], string>> = {
  copyable: "copy",
  toggle: "toggle",
  cycle: "cycle",
  select: "choose",
  dialog: "open",
  action: "confirm",
  branch: "view",
  editable: "edit",
  requirement: "check again",
};

/**
 * Owns all data, logic, and cursor state for the MenuDialog.
 * The dialog keeps tab state, scroll refs and token editing; rows render from menu-rows.tsx and provider rows
 * come from each provider's module (providers/<provider>/menu-items.ts).
 */
export function useMenuItems(opts: MenuItemsOptions): MenuItemsResult {
  /** The browser and the environment, through the app's system port. */
  const system = useSystem();
  /**
   * The tokens as the Menu reads them: a command's mark changes as it runs, while the Menu is open. Each read tracks
   * the store's changes (it isn't reactive itself).
   */
  const [tokenAnswers, setTokenAnswers] = createSignal(0);
  onCleanup(system.tokens.subscribe(() => setTokenAnswers(c => c + 1)));
  const tracked =
    <T>(read: (settings: TokenSettings) => T) =>
    (settings: TokenSettings): T => {
      tokenAnswers();
      return read(settings);
    };
  const tokens: TokenChecks = {
    isSet: tracked(system.tokens.isSet),
    failure: tracked(system.tokens.failure),
    ran: tracked(system.tokens.ran),
    check: settings => void system.tokens.get(settings),
  };
  /** The tracked paths, for what the repository's projects need. */
  const git = useGit();
  /** Each provider's adapters, which check the tools it needs. */
  const providers = useProviderSet();
  /** Where the settings are kept: the menu reads and writes them there. */
  const savedSettings = useSettings();
  const { state, actions } = useAppState();
  /** Each provider's module: its rows in the Providers tab. */
  const providerModules = useProviderModules();
  const [repoDisplayConfig, setRepoDisplayConfig] = createSignal(savedSettings.display(state.repoPath()));
  createEffect(() => setRepoDisplayConfig(savedSettings.display(state.repoPath())));

  /**
   * Persist all current settings to the config file immediately.
   * Called after every individual setting change so no manual "Save" is needed.
   */
  const [notSaved, setNotSaved] = createSignal(false);
  const persistFullConfig = (overrides?: Partial<CodepulseConfig>) => {
    const written = savedSettings.write(
      {
        theme: opts.themeName(),
        pageSize: state.maxCount(),
        showAllBranches: state.showAllBranches(),
        autoRefreshSeconds: state.autoRefreshInterval() / 1000,
        autoFetchSeconds: state.autoFetchInterval() / 1000,
        ...overrides,
      },
      state.repoPath(),
    );
    setNotSaved(!written);
    if (overrides && (Object.hasOwn(overrides, "group") || Object.hasOwn(overrides, "appName"))) {
      const next = {
        group: Object.hasOwn(overrides, "group") ? overrides.group || undefined : repoDisplayConfig().group,
        appName: Object.hasOwn(overrides, "appName") ? overrides.appName || undefined : repoDisplayConfig().appName,
      };
      setRepoDisplayConfig(next);
      opts.onRepoDisplayConfigChange?.(next);
    }
  };

  /** Menu → Repository → Preferences, where the app keeps them: each changes at once. */
  const preferenceStore = livePreferenceStore({
    themeName: opts.themeName,
    setTheme: opts.setTheme,
    startView: () => opts.startView?.() ?? "git",
    setStartView: view => opts.onStartViewChange?.(view as ProviderView),
    maxCount: state.maxCount,
    setMaxCount: actions.setMaxCount,
    showAllBranches: state.showAllBranches,
    setShowAllBranches: actions.setShowAllBranches,
    tallCommitBlocks: () => opts.tallCommitBlocks?.() ?? false,
    setTallCommitBlocks: enabled => opts.onTallCommitBlocksChange?.(enabled),
    autoRefreshInterval: state.autoRefreshInterval,
    setAutoRefreshInterval: actions.setAutoRefreshInterval,
    autoFetchInterval: state.autoFetchInterval,
    setAutoFetchInterval: actions.setAutoFetchInterval,
    autoFastForward: () => opts.autoFastForward?.() ?? false,
    setAutoFastForward: enabled => opts.onAutoFastForwardChange?.(enabled),
    tooltips: () => opts.tooltips?.() ?? true,
    setTooltips: enabled => opts.onTooltipsChange?.(enabled),
    tooltipDelay: () => opts.tooltipDelay?.() ?? DEFAULT_TOOLTIP_DELAY_MS,
    setTooltipDelay: ms => opts.onTooltipDelayChange?.(ms),
  });
  /** The themes, and the views turned on, by name: Start in offers those. */
  const preferenceChoices = (): PreferenceChoices => ({
    themes: Object.entries(opts.themes).map(([id, theme]) => ({ id, name: theme.name })),
    startViews: state.providers
      .getEnabledViews()
      .map(view => ({ id: view, name: state.providers.set.displayName(view) })),
  });

  // ── Collapsed state for branch sections ───────────────────────────
  const [localCollapsed, setLocalCollapsed] = createSignal(false);
  const [remoteCollapsed, setRemoteCollapsed] = createSignal(false);

  // ── Repository tab items ──────────────────────────────────────────
  const lastFetchLabel = (): string => {
    // Paging in more history also sets `fetching`; only a remote fetch (`f`) counts here.
    if (state.fetching() && !state.fetchingHistory()) return "fetching…";
    const time = state.lastFetchTime();
    return time ? relativeAgeLabel(time) : "never";
  };
  const providerRefreshLabel = (view: ProviderDetailView): string => {
    const time = state.providerLastSuccessfulRefresh().get(view);
    return time ? relativeAgeLabel(time) : "never";
  };

  const repoItems = createMemo<SettingItem[]>(() => {
    // Start in offers the views turned on: read again when a provider is turned on or off.
    state.providers.getVersion();
    return repositoryItems({
      remoteUrl: state.remoteUrl,
      repoPath: state.repoPath,
      label: key => repoDisplayConfig()[key] ?? "",
      setLabel: (key, value) => persistFullConfig({ [key]: value ?? "" }),
      lastFetch: lastFetchLabel,
      fetch: opts.onFetch,
      fastForward: opts.onPull,
      switchRepository: opts.onSwitchRepo,
      inspectCache: opts.onOpenCache,
      guidedSetup: opts.onGuidedSetup,
      preferences: REPOSITORY_PREFERENCES.map(def =>
        preferenceItem(def, preferenceStore, preferenceChoices(), persistFullConfig),
      ),
      configPath: opts.configInfo?.globalPath,
    });
  });

  // ── Branch tab items ──────────────────────────────────────────────
  const branchColorMap = createMemo(() => branchColors(state.graphRows()));
  const branchItemList = createMemo<SettingItem[]>(() => {
    const currentBranch = state.currentBranch();
    const viewing = state.viewingBranch();
    return branchItems({
      branches: state.branches(),
      currentBranch,
      // Without an explicit view, the log follows Show all branches: off means the current branch only.
      shown: viewing ? branchLabel(viewing) : state.showAllBranches() ? null : currentBranch || null,
      viewing: !!viewing,
      colorIndex: name => branchColorMap().get(name) ?? 0,
      collapsed: { local: localCollapsed, remote: remoteCollapsed },
      toggle: { local: () => setLocalCollapsed(v => !v), remote: () => setRemoteCollapsed(v => !v) },
      view: branch => {
        opts.onViewBranch(branch);
        opts.onClose();
      },
    });
  });
  /** Max column widths for ahead/behind counts across all visible branch items. */
  const trackWidths = createMemo(() => branchTrackWidths(branchItemList()));

  // ── Provider tab items ────────────────────────────────────────────
  /** The other repositories and their settings, read from the file as a row's list opens: what they use is offered. */
  const others = () => {
    const list = savedSettings.knownRepos().filter(repo => repo.path !== state.repoPath());
    return { list, configs: savedSettings.loadMany(list.map(repo => repo.path)) };
  };
  const repoGroup = () => repoDisplayConfig().group?.trim() ?? "";
  const providerItems = createMemo<SettingItem[]>(() => {
    const repoSettings = opts.providerSettings?.();
    const dashboard = buildDashboardItems(opts.dashboardConfig?.() ?? DEFAULT_DASHBOARD_SETTINGS, next => {
      opts.onDashboardConfigChange?.(next);
      persistFullConfig({ dashboard: next });
    });
    if (!repoSettings) return dashboard;
    // Each provider's own section, in the providers' order.
    return [
      ...dashboard,
      ...providerModules.flatMap(module => {
        const def = module.definition;
        const own = module.menuItems({
          settings: repoSettings.of(def)(),
          update: next => {
            const changes = settingsChanges(repoSettings.of(def)(), next);
            repoSettings.set(def, next);
            persistFullConfig({ providers: { [def.key]: changes as ProviderSection } });
          },
          lastRefresh: () => providerRefreshLabel(def.id),
          tokens,
          state,
        });
        // Its rows explained as its guided setup step explains them: the same text under the mouse. A text row gets the
        // list the setup's has: what the other repositories use, and what its server offers.
        return explainedItems(own, module.setup, def.displayName).map(item =>
          item.kind === "editable" && !item.multiline && !item.fullWidth
            ? {
                ...item,
                suggestions: () => sharedSuggestions(module, item.label, others(), state.repoPath(), repoGroup()),
                lookup: () =>
                  lookupOf(module, providers, item.label, {
                    settings: repoSettings.of(def)(),
                    repo: {
                      path: state.repoPath(),
                      remoteUrl: state.remoteUrl(),
                      group: repoGroup(),
                      name: repositoryName(state.repoPath(), repoDisplayConfig().appName),
                    },
                    known: label =>
                      sharedSuggestions(module, label, others(), state.repoPath(), "").map(found => found.value),
                  }),
              }
            : item,
        );
      }),
    ];
  });

  // ── Prompts tab items: the open repository's, or the set for every repository ──
  const namedCopies = providers.definitions.flatMap(definition =>
    (definition.copies ?? []).map(copy => ({ copy, name: `${definition.displayName} · ${copySubject(copy)}` })),
  );
  // The copy chosen stays chosen as the Menu closes and opens again.
  const chosenCopy = () => state.promptCopy() ?? namedCopies[0]?.copy.id ?? "";
  const setChosenCopy = actions.setPromptCopy;
  const promptTabItems = promptItems({
    copies: namedCopies,
    settings: state.copyPrompts,
    chosen: chosenCopy,
    choose: setChosenCopy,
    save: change => {
      const repoSettings = opts.providerSettings?.();
      if (repoSettings) setNotSaved(!repoSettings.saveCopyPrompts(change));
    },
  });

  // ── What this machine has of what the providers need ──────────────
  const requirementItems = useMenuRequirements({
    shown: () => opts.activeTab() === "providers",
    providerSettings: opts.providerSettings,
    modules: providerModules,
    ports: { git, system, providers },
    repoPath: state.repoPath,
  });

  // ── Active items depend on tab ────────────────────────────────────
  const activeItems = createMemo<SettingItem[]>(() => {
    const tab = opts.activeTab();
    if (tab === "repository") return repoItems();
    if (tab === "branch") return branchItemList();
    if (tab === "prompts") return promptTabItems;
    return [...providerItems(), ...requirementItems()];
  });

  const cursors: Record<MenuTab, ReturnType<typeof createSignal<number>>> = {
    repository: createSignal(0),
    branch: createSignal(0),
    providers: createSignal(0),
    prompts: createSignal(0),
  };
  const currentCursor = () => cursors[opts.activeTab()][0]();
  const rowKey = (item: SettingItem) =>
    `${item.kind}:${"label" in item ? item.label : "name" in item ? item.name : ""}`;
  /** Each tab's row the cursor is on, as found again after the rows change. */
  const cursorRows: Partial<Record<MenuTab, { key: string; occurrence: number }>> = {};
  const selectableIndices = (): number[] =>
    activeItems()
      .map((item, i) => (isSelectable(item) ? i : -1))
      .filter(i => i >= 0);

  const noteCursorRow = () => {
    const items = activeItems();
    const index = selectableIndices()[currentCursor()];
    const item = index === undefined ? undefined : items[index];
    const tab = opts.activeTab();
    if (!item || index === undefined) {
      delete cursorRows[tab];
      return;
    }
    const key = rowKey(item);
    cursorRows[tab] = { key, occurrence: items.slice(0, index).filter(other => rowKey(other) === key).length };
  };
  /** Moves the cursor; `note: false` keeps the row it keeps to (a clamp while that row is gone for now). */
  const setCurrentCursor = (v: number | ((prev: number) => number), note = true) => {
    cursors[opts.activeTab()][1](v);
    if (note) noteCursorRow();
  };

  const selectedItemIndex = createMemo(() => selectableIndices()[currentCursor()]);

  // Rows coming, going or turning on or off above the cursor (a provider turned on adds its settings, Reset to default
  // comes on once the prompt is changed) leave it on its row: each time the cursor is set it notes its tab's row (kind,
  // label, and which of the rows alike it is: every provider has an `Enabled`), and once the rows change, or the tab
  // shows again, it finds that row again (menu-cursor.ts says where it goes when the row is off or gone).
  createEffect(
    on([activeItems, () => selectableIndices().join(",")], ([items]) => {
      const row = cursorRows[opts.activeTab()];
      const target = row
        ? items.map((item, i) => (rowKey(item) === row.key ? i : -1)).filter(i => i >= 0)[row.occurrence]
        : undefined;
      const next = cursorAfterRowsChange({ selectable: selectableIndices(), target, current: currentCursor() });
      if (next.cursor !== currentCursor()) setCurrentCursor(next.cursor, next.note);
      else if (next.note) noteCursorRow();
    }),
  );

  // Placed after selectedItemIndex/activeItems to avoid TDZ with createMemo's eager evaluation.
  const bannerOverflow = createMemo(() => {
    const item = activeItems()[selectedItemIndex()];
    return item?.kind === "copyable" ? Math.max(0, item.get().length - COPYABLE_VISIBLE_WIDTH) : 0;
  });

  const moveCursor = (delta: number) => {
    const len = selectableIndices().length;
    setCurrentCursor(c => Math.max(0, Math.min(len - 1, c + delta)));
  };
  const selectItem = (itemIndex: number): boolean => {
    const cursor = selectableIndices().indexOf(itemIndex);
    if (cursor < 0) return false;
    setCurrentCursor(cursor);
    return true;
  };
  const activateItem = () => {
    const item = activeItems()[selectedItemIndex()];
    if (!item || item.kind === "header" || item.kind === "info" || item.kind === "badge") return;
    if ((item.kind === "action" || item.kind === "toggle") && item.disabled?.()) return;
    if (item.kind === "copyable") opts.copyToClipboard(item.get(), item.label);
    else if (item.kind === "toggle") {
      item.set(!item.get());
      if (item.needsReload) opts.onReload();
    } else if (item.kind === "cycle") {
      item.set(item.options[(item.options.indexOf(item.get()) + 1) % item.options.length]);
      if (item.needsReload) opts.onReload();
    } else if (item.kind === "dialog") opts.onOpenDialog?.(item.dialogId);
    else if (item.kind === "action" || item.kind === "branch") item.run();
    else if (item.kind === "section") item.toggle();
    else if (item.kind === "requirement") item.recheck();
  };

  // Format the value display for an item
  const valueDisplay = (item: SettingItem): string => {
    if (
      item.kind === "header" ||
      item.kind === "branch" ||
      item.kind === "section" ||
      item.kind === "badge" ||
      item.kind === "requirement"
    )
      return "";
    if (item.kind === "action") return item.get?.() ?? "";
    if (item.kind === "toggle") return item.get() ? "on" : "off";
    return item.get();
  };
  // Context-aware verb for the footer
  const footerVerb = (): string => {
    const item = activeItems()[selectedItemIndex()];
    if (!item) return "select";
    if (item.kind === "section") return item.collapsed() ? "expand" : "collapse";
    return FOOTER_VERBS[item.kind] ?? "select";
  };

  return {
    activeItems,
    selectedItemIndex,
    branchTrackWidths: trackWidths,
    bannerOverflow,
    moveCursor,
    selectItem,
    activateItem,
    valueDisplay,
    footerVerb,
    notSaved,
  };
}
