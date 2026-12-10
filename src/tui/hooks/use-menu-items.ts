import type { Accessor } from "solid-js";
import { createEffect, createMemo, createSignal, on, onCleanup } from "solid-js";
import { type DashboardSettings, DEFAULT_DASHBOARD_SETTINGS } from "../../core/dashboard-settings";
import type { ProviderDetailView, ProviderView } from "../../core/provider-model";
import type { Requirement, ToolCheck } from "../../core/requirements";
import type { CodepulseConfig, ConfigInfo, ProviderSection } from "../../core/settings/config";
import { DEFAULT_TOOLTIP_DELAY_MS } from "../../core/settings/config";
import { settingsChanges } from "../../core/settings/provider-section";
import { type TokenSettings, tokenCommandOf, tokenCommandRequirements } from "../../core/token";
import type { RepoSettings } from "../app/repo-settings";
import { useGit } from "../context/git";
import { useProviderModules } from "../context/provider-modules";
import { useProviderSet } from "../context/providers";
import { useSettings } from "../context/settings";
import { useAppState } from "../context/state";
import { useSystem } from "../context/system";
import type { Theme } from "../context/theme";
import type { TokenChecks } from "../providers/shared/menu-rows";
import { providerExplanation, SETTING_EXPLANATIONS } from "../setting-explanations";
import {
  livePreferenceStore,
  type PreferenceChoices,
  type PreferenceDefinition,
  type PreferenceStore,
  REPOSITORY_PREFERENCES,
  setCycled,
  showStored,
} from "../settings/repository-preferences";
import { buildDashboardItems } from "./menu-dashboard-items";
import { COPYABLE_VISIBLE_WIDTH, isSelectable, type MenuTab, type SettingItem } from "./menu-items-types";

export const relativeAgeLabel = (time: Date): string => {
  const mins = Math.floor((Date.now() - time.getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
};

export const REPO_METADATA_MAX_LENGTH = 64;
export const isOptionalRepoMetadataValid = (value: string): boolean => value.trim().length <= REPO_METADATA_MAX_LENGTH;
export const optionalRepoMetadataValue = (value: string): string | undefined => value.trim() || undefined;

export interface MenuItemsOptions {
  activeTab: Accessor<MenuTab>;
  themeName: Accessor<string>;
  themes: Record<string, Theme>;
  setTheme: (name: string) => void;
  copyToClipboard: (text: string, id: string) => void;
  onFetch: () => void;
  onPull?: () => void;
  onReload: () => void;
  onOpenDialog?: (dialogId: "theme") => void;
  onViewBranch: (branch: string | null) => void;
  onClose: () => void;
  configInfo?: ConfigInfo;
  onSwitchRepo?: () => void;
  onOpenCache?: () => void;
  onGuidedSetup?: () => void;
  providerSettings?: Accessor<RepoSettings | undefined>;
  dashboardConfig?: Accessor<DashboardSettings | undefined>;
  onDashboardConfigChange?: (cfg: DashboardSettings) => void;
  startView?: Accessor<ProviderView | undefined>;
  onStartViewChange?: (view: ProviderView) => void;
  autoFastForward?: Accessor<boolean | undefined>;
  onAutoFastForwardChange?: (enabled: boolean) => void;
  tooltips?: Accessor<boolean | undefined>;
  onTooltipsChange?: (enabled: boolean) => void;
  tooltipDelay?: Accessor<number | undefined>;
  onTooltipDelayChange?: (ms: number) => void;
  onRepoDisplayConfigChange?: (cfg: { group?: string; appName?: string }) => void;
}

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
  bannerOverflow: Accessor<number>;
  moveCursor: (delta: number) => void;
  selectItem: (itemIndex: number) => boolean;
  activateItem: () => void;
  valueDisplay: (item: SettingItem) => string;
  footerVerb: () => string;
}

const FOOTER_VERBS: Partial<Record<SettingItem["kind"], string>> = {
  copyable: "copy",
  toggle: "toggle",
  cycle: "cycle",
  dialog: "open",
  action: "confirm",
  branch: "view",
  editable: "edit",
  requirement: "check again",
};

export function useMenuItems(opts: MenuItemsOptions): MenuItemsResult {
  const system = useSystem();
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
  const git = useGit();
  const providers = useProviderSet();
  const savedSettings = useSettings();
  const { state, actions } = useAppState();
  const providerModules = useProviderModules();
  const [repoDisplayConfig, setRepoDisplayConfig] = createSignal(savedSettings.display(state.repoPath()));
  createEffect(() => setRepoDisplayConfig(savedSettings.display(state.repoPath())));

  const persistFullConfig = (overrides?: Partial<CodepulseConfig>) => {
    savedSettings.write(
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
    if (overrides && (Object.hasOwn(overrides, "group") || Object.hasOwn(overrides, "appName"))) {
      const next = {
        group: Object.hasOwn(overrides, "group") ? overrides.group || undefined : repoDisplayConfig().group,
        appName: Object.hasOwn(overrides, "appName") ? overrides.appName || undefined : repoDisplayConfig().appName,
      };
      setRepoDisplayConfig(next);
      opts.onRepoDisplayConfigChange?.(next);
    }
  };

  const preferenceStore = livePreferenceStore({
    themeName: opts.themeName,
    setTheme: opts.setTheme,
    startView: () => opts.startView?.() ?? "git",
    setStartView: view => opts.onStartViewChange?.(view as ProviderView),
    maxCount: state.maxCount,
    setMaxCount: actions.setMaxCount,
    showAllBranches: state.showAllBranches,
    setShowAllBranches: actions.setShowAllBranches,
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
  const preferenceChoices = (): PreferenceChoices => ({
    themes: Object.entries(opts.themes).map(([id, theme]) => ({ id, name: theme.name })),
    startViews: state.providers
      .getEnabledViews()
      .map(view => ({ id: view, name: state.providers.set.displayName(view) })),
  });

  const [localCollapsed, setLocalCollapsed] = createSignal(false);
  const [remoteCollapsed, setRemoteCollapsed] = createSignal(false);

  const lastFetchLabel = (): string => {
    if (state.fetching() && !state.fetchingHistory()) return "fetching…";
    const time = state.lastFetchTime();
    return time ? relativeAgeLabel(time) : "never";
  };
  const providerRefreshLabel = (view: ProviderDetailView): string => {
    const time = state.providerLastSuccessfulRefresh().get(view);
    return time ? relativeAgeLabel(time) : "never";
  };

  const repoItems = createMemo<SettingItem[]>(() => {
    state.providers.getVersion();
    const metadataRow = (key: "group" | "appName", label: string, placeholder: string): SettingItem => ({
      kind: "editable",
      label,
      explanation: SETTING_EXPLANATIONS[key],
      placeholder,
      get: () => repoDisplayConfig()[key] ?? "",
      set: v => persistFullConfig({ [key]: optionalRepoMetadataValue(v) ?? "" }),
      isDraftValid: isOptionalRepoMetadataValid,
      showValidity: false,
      staySelectedOnSave: true,
    });
    const optionalActions: SettingItem[] = (
      [
        ["Fast-forward", "ctrl+f", opts.onPull],
        ["Switch repository", undefined, opts.onSwitchRepo],
        ["Inspect cache", undefined, opts.onOpenCache],
        ["Guided setup", undefined, opts.onGuidedSetup],
      ] as const
    ).flatMap(([label, hotkey, fn]) =>
      fn ? [{ kind: "action" as const, label, ...(hotkey ? { hotkey } : {}), run: () => fn() }] : [],
    );

    const items: SettingItem[] = [
      { kind: "header", label: "Origin" },
      {
        kind: "copyable",
        label: "URL",
        get: () => state.remoteUrl() || "(none)",
        explanation: SETTING_EXPLANATIONS.origin,
      },
      { kind: "header", label: "Path" },
      {
        kind: "copyable",
        label: "Directory",
        get: () => state.repoPath() || "(unknown)",
        explanation: SETTING_EXPLANATIONS.path,
      },
      { kind: "header", label: "Labels" },
      metadataRow("group", "Group", "Enter group…"),
      metadataRow("appName", "App name", "Enter name…"),
      { kind: "header", label: "Actions" },
      { kind: "action", label: "Fetch remote", hotkey: "f", get: lastFetchLabel, run: () => opts.onFetch() },
      ...optionalActions,
      { kind: "header", label: "Preferences" },
      ...REPOSITORY_PREFERENCES.map(def =>
        preferenceItem(def, preferenceStore, preferenceChoices(), persistFullConfig),
      ),
    ];
    if (opts.configInfo) {
      const path = opts.configInfo.globalPath;
      items.push(
        { kind: "header", label: "Configuration" },
        { kind: "copyable", label: "Config file", get: () => path },
      );
    }
    return items;
  });

  const localBranches = createMemo(() => state.branches().filter(b => !b.isRemote));
  const remoteBranches = createMemo(() => state.branches().filter(b => b.isRemote));
  const makeBranchItem = (b: { name: string; upstream?: string; ahead?: number; behind?: number }): SettingItem => ({
    kind: "branch",
    ...b,
    run: () => {
      opts.onViewBranch(b.name);
      opts.onClose();
    },
  });
  const branchColorMap = createMemo(() => {
    const map = new Map<string, number>();
    for (const r of state.graphRows()) if (r.branchName && !map.has(r.branchName)) map.set(r.branchName, r.nodeColor);
    return map;
  });
  const branchColorIndex = (name: string) => branchColorMap().get(name) ?? 0;

  const branchItems = createMemo<SettingItem[]>(() => {
    const locals = localBranches();
    const remotes = remoteBranches();
    const currentBranch = state.currentBranch();
    const shown = state.viewingBranch() ?? (state.showAllBranches() ? null : currentBranch || null);
    const result: SettingItem[] = [
      { kind: "header", label: "Checked out" },
      {
        kind: "badge",
        name: currentBranch || "(unknown)",
        colorIndex: currentBranch ? branchColorIndex(currentBranch) : 0,
        dimmed: !currentBranch,
      },
      { kind: "header", label: "Showing" },
      shown
        ? { kind: "badge", name: shown, colorIndex: branchColorIndex(shown) }
        : { kind: "badge", name: "(all branches)", colorIndex: 0, dimmed: true },
      { kind: "header", label: "Actions" },
      {
        kind: "action",
        label: "Clear filter",
        disabled: () => !state.viewingBranch(),
        run: () => {
          opts.onViewBranch(null);
          opts.onClose();
        },
      },
      {
        kind: "section",
        label: "Local",
        count: locals.length,
        collapsed: localCollapsed,
        toggle: () => setLocalCollapsed(v => !v),
      },
    ];
    if (!localCollapsed()) {
      if (locals.length === 0) result.push({ kind: "info", label: "", get: () => "(no local branches)" });
      else {
        const sorted = [...locals].sort((a, b) => (a.isCurrent ? -1 : b.isCurrent ? 1 : a.name.localeCompare(b.name)));
        for (const b of sorted) result.push(makeBranchItem(b));
      }
    }
    if (remotes.length > 0) {
      result.push({
        kind: "section",
        label: "Remote",
        count: remotes.length,
        collapsed: remoteCollapsed,
        toggle: () => setRemoteCollapsed(v => !v),
      });
      if (!remoteCollapsed()) {
        for (const b of [...remotes].sort((a, b) => a.name.localeCompare(b.name)))
          result.push(makeBranchItem({ name: b.name }));
      }
    }
    return result;
  });

  const branchTrackWidths = createMemo(() => {
    let addColWidth = 0;
    let delColWidth = 0;
    for (const item of branchItems()) {
      if (item.kind !== "branch" || item.upstream == null) continue;
      addColWidth = Math.max(addColWidth, `↑${item.ahead ?? 0}`.length);
      delColWidth = Math.max(delColWidth, `↓${item.behind ?? 0}`.length);
    }
    return { addColWidth, delColWidth };
  });

  const providerItems = createMemo<SettingItem[]>(() => {
    const repoSettings = opts.providerSettings?.();
    const dashboard = buildDashboardItems(opts.dashboardConfig?.() ?? DEFAULT_DASHBOARD_SETTINGS, next => {
      opts.onDashboardConfigChange?.(next);
      persistFullConfig({ dashboard: next });
    });
    if (!repoSettings) return dashboard;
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
        const setup = module.setup;
        const explanations: Readonly<Record<string, string>> = setup
          ? { Enabled: providerExplanation(def.displayName, setup.shows), ...setup.explanations }
          : {};
        return own.map(item => {
          if (!("label" in item) || item.kind === "header" || "explanation" in item) return item;
          const key = Object.keys(explanations).find(l =>
            l.endsWith("#") ? item.label.startsWith(l) : item.label === l,
          );
          return key && item.kind !== "section" && item.kind !== "requirement"
            ? { ...item, explanation: explanations[key] }
            : item;
        });
      }),
    ];
  });

  const [trackedFiles, setTrackedFiles] = createSignal<readonly string[] | null>(null);
  const readTrackedFiles = () => git.trackedFiles(state.repoPath()).then(files => files ?? []);
  let filesRequested = false;
  createEffect(() => {
    if (filesRequested || opts.activeTab() !== "providers") return;
    filesRequested = true;
    void readTrackedFiles().then(setTrackedFiles);
  });

  const needs = createMemo<Requirement[]>(() => {
    const repoSettings = opts.providerSettings?.();
    const files = trackedFiles();
    if (!repoSettings || files === null) return [];
    const all = providerModules.flatMap(m =>
      m.requirements && repoSettings.of(m.definition)().enabled
        ? m.requirements(files, providers.adapters(m.definition))
        : [],
    );
    const commands = providerModules.flatMap(m => {
      const s = repoSettings.of(m.definition)() as Partial<TokenSettings> & { enabled?: boolean };
      const command = s.enabled && s.tokenEnvVar !== undefined ? tokenCommandOf(s as TokenSettings) : null;
      return command ? [{ provider: m.definition.displayName, command }] : [];
    });
    all.push(...tokenCommandRequirements(commands, program => system.tokens.checkProgram(program)));
    return all.filter((need, idx) => all.findIndex(other => other.id === need.id) === idx);
  });

  const [toolChecks, setToolChecks] = createSignal<ReadonlyMap<string, ToolCheck>>(new Map());
  const [checking, setChecking] = createSignal<ReadonlySet<string>>(new Set());
  const doneChecking = (id: string) =>
    setChecking(prev => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  const checkRuns = new Map<string, number>();
  const runCheck = (need: Requirement) => {
    const run = (checkRuns.get(need.id) ?? 0) + 1;
    checkRuns.set(need.id, run);
    setChecking(prev => new Set(prev).add(need.id));
    void need
      .check()
      .catch((): ToolCheck => ({ found: false, version: null, broken: true }))
      .then(result => {
        if (checkRuns.get(need.id) !== run) return;
        setToolChecks(prev => new Map(prev).set(need.id, result));
        doneChecking(need.id);
      });
  };
  createEffect(
    on(needs, list => {
      for (const need of list) if (!checkRuns.has(need.id)) runCheck(need);
    }),
  );
  const checkAgain = (id: string) => {
    setChecking(prev => new Set(prev).add(id));
    void readTrackedFiles().then(files => {
      setTrackedFiles(files);
      const need = needs().find(other => other.id === id);
      if (need) runCheck(need);
      else doneChecking(id);
    });
  };

  const requirementRows = new Map<string, Extract<SettingItem, { kind: "requirement" }>>();
  const requirementRow = (need: Requirement): SettingItem => {
    const row = requirementRows.get(need.id) ?? {
      kind: "requirement",
      label: need.label,
      check: () => (checking().has(need.id) ? null : (toolChecks().get(need.id) ?? null)),
      neededFor: need.neededFor,
      missing: need.missing,
      recheck: () => checkAgain(need.id),
    };
    row.neededFor = need.neededFor;
    row.missing = need.missing;
    requirementRows.set(need.id, row);
    return row;
  };

  const requirementItems = createMemo<SettingItem[]>(() => {
    const list = needs();
    const checks = toolChecks();
    const covered = new Set(list.filter(n => n.oneOf && checks.get(n.id)?.found).map(n => n.oneOf));
    const own = list.filter(n => !(n.oneOf && covered.has(n.oneOf) && checks.get(n.id)?.found === false));
    return own.length === 0 ? [] : [{ kind: "header", label: "Requirements" }, ...own.map(requirementRow)];
  });

  const activeItems = createMemo<SettingItem[]>(() => {
    const tab = opts.activeTab();
    if (tab === "repository") return repoItems();
    if (tab === "branch") return branchItems();
    return [...providerItems(), ...requirementItems()];
  });

  const cursors: Record<MenuTab, ReturnType<typeof createSignal<number>>> = {
    repository: createSignal(0),
    branch: createSignal(0),
    providers: createSignal(0),
  };
  const currentCursor = () => cursors[opts.activeTab()][0]();
  const rowKey = (item: SettingItem) =>
    `${item.kind}:${"label" in item ? item.label : "name" in item ? item.name : ""}`;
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
  const setCurrentCursor = (v: number | ((prev: number) => number), note = true) => {
    cursors[opts.activeTab()][1](v);
    if (note) noteCursorRow();
  };

  const selectedItemIndex = createMemo(() => selectableIndices()[currentCursor()]);

  createEffect(
    on(activeItems, items => {
      const row = cursorRows[opts.activeTab()];
      const target = row
        ? items.map((item, i) => (rowKey(item) === row.key ? i : -1)).filter(i => i >= 0)[row.occurrence]
        : undefined;
      const selectable = selectableIndices();
      if (target !== undefined) {
        const cursor = selectable.indexOf(target);
        if (cursor >= 0 && cursor !== currentCursor()) setCurrentCursor(cursor);
        return;
      }
      const clamped = Math.max(0, Math.min(currentCursor(), selectable.length - 1));
      if (clamped !== currentCursor()) setCurrentCursor(clamped, false);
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
  const footerVerb = (): string => {
    const item = activeItems()[selectedItemIndex()];
    if (!item) return "select";
    if (item.kind === "section") return item.collapsed() ? "expand" : "collapse";
    return FOOTER_VERBS[item.kind] ?? "select";
  };

  return {
    activeItems,
    selectedItemIndex,
    branchTrackWidths,
    bannerOverflow,
    moveCursor,
    selectItem,
    activateItem,
    valueDisplay,
    footerVerb,
  };
}
