import type { Accessor } from "solid-js";
import { createEffect, createMemo, createSignal, on, onCleanup } from "solid-js";
import { type DashboardSettings, DEFAULT_DASHBOARD_SETTINGS } from "../../core/dashboard-settings";
import type { ProviderDetailView, ProviderView } from "../../core/provider-model";
import type { Requirement, ToolCheck } from "../../core/requirements";
import type { CodepulseConfig, ConfigInfo, ProviderSection } from "../../core/settings/config";
import {
  DEFAULT_AUTO_FETCH_INTERVAL,
  DEFAULT_AUTO_REFRESH_INTERVAL,
  DEFAULT_TOOLTIP_DELAY_MS,
} from "../../core/settings/config";
import { settingsChanges } from "../../core/settings/provider-section";
import { type TokenSettings, tokenCommandOf, tokenCommandRequirements } from "../../core/token";
import type { RepoSettings } from "../app/repo-settings";
import {
  AUTO_REFRESH_MS,
  INTERVAL_OPTIONS,
  MAX_COUNT_OPTIONS,
  MS_TO_LABEL,
  TOOLTIP_DELAY_MS,
  tooltipDelayLabel,
} from "../constants";
import { useGit } from "../context/git";
import { useProviderModules } from "../context/provider-modules";
import { useProviderSet } from "../context/providers";
import { useSettings } from "../context/settings";
import { useAppState } from "../context/state";
import { useSystem } from "../context/system";
import type { Theme } from "../context/theme";
import type { TokenChecks } from "../providers/shared/menu-rows";
import { SETTING_EXPLANATIONS, startViewExplanation } from "../setting-explanations";
import { buildDashboardItems } from "./menu-dashboard-items";
import { COPYABLE_VISIBLE_WIDTH, isSelectable, type MenuTab, type SettingItem } from "./menu-items-types";

/** `5s ago`, `3h ago`; a time the clock puts ahead of now (a clock that is off) is `just now`. */
export const relativeAgeLabel = (time: Date): string => {
  const secs = Math.round((Date.now() - time.getTime()) / 1000);
  if (secs < 0) return "just now";
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
};

export const REPO_METADATA_MAX_LENGTH = 64;

export function isOptionalRepoMetadataValid(value: string): boolean {
  return value.trim().length <= REPO_METADATA_MAX_LENGTH;
}

export function optionalRepoMetadataValue(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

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
  tooltips?: Accessor<boolean | undefined>;
  onTooltipsChange?: (enabled: boolean) => void;
  /** How long (ms) the mouse rests before a tooltip opens. */
  tooltipDelay?: Accessor<number | undefined>;
  onTooltipDelayChange?: (ms: number) => void;
  onRepoDisplayConfigChange?: (cfg: { group?: string; appName?: string }) => void;
}

/** Which view the repository opens in. It offers the views that are turned on; a view turned off since starts in Git. */
export function startViewItem(
  views: readonly ProviderView[],
  current: ProviderView,
  save: (view: ProviderView) => void,
  displayName: (view: ProviderView) => string,
): SettingItem {
  return {
    kind: "cycle",
    label: "Start in",
    explanation: startViewExplanation(views.length),
    options: views.map(displayName),
    get: () => displayName(views.includes(current) ? current : "git"),
    set: value => {
      const view = views.find(option => displayName(option) === value);
      if (view) save(view);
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
}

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
  onCleanup(system.tokens.subscribe(() => setTokenAnswers(count => count + 1)));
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

  createEffect(() => {
    setRepoDisplayConfig(savedSettings.display(state.repoPath()));
  });

  /**
   * Persist all current settings to the config file immediately.
   * Called after every individual setting change so no manual "Save" is needed.
   */
  const persistFullConfig = (overrides?: Partial<CodepulseConfig>) => {
    const cfg: CodepulseConfig = {
      theme: opts.themeName(),
      pageSize: state.maxCount(),
      showAllBranches: state.showAllBranches(),
      autoRefreshSeconds: state.autoRefreshInterval() / 1000,
      autoFetchSeconds: state.autoFetchInterval() / 1000,
      ...overrides,
    };
    // A provider's settings are written only when one of them changes (its own rows), and then only what changed.
    savedSettings.write(cfg, state.repoPath());
    if (overrides && (Object.hasOwn(overrides, "group") || Object.hasOwn(overrides, "appName"))) {
      const nextRepoDisplayConfig = {
        group: Object.hasOwn(overrides, "group") ? overrides.group || undefined : repoDisplayConfig().group,
        appName: Object.hasOwn(overrides, "appName") ? overrides.appName || undefined : repoDisplayConfig().appName,
      };
      setRepoDisplayConfig(nextRepoDisplayConfig);
      opts.onRepoDisplayConfigChange?.(nextRepoDisplayConfig);
    }
  };

  // ── Collapsed state for branch sections ───────────────────────────
  const [localCollapsed, setLocalCollapsed] = createSignal(false);
  const [remoteCollapsed, setRemoteCollapsed] = createSignal(false);

  // ── Repository tab items ──────────────────────────────────────────
  const lastFetchLabel = (): string => {
    // Paging in more history also sets `fetching`; only a remote fetch (`f`) counts here.
    if (state.fetching() && !state.fetchingHistory()) return "fetching…";
    const time = state.lastFetchTime();
    if (!time) return "never";
    return relativeAgeLabel(time);
  };

  const providerRefreshLabel = (view: ProviderDetailView): string => {
    const time = state.providerLastSuccessfulRefresh().get(view);
    return time ? relativeAgeLabel(time) : "never";
  };

  const repoItems = createMemo<SettingItem[]>(() => {
    // Start in offers the views turned on: read again when a provider is turned on or off.
    state.providers.getVersion();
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
      {
        kind: "editable",
        label: "Group",
        explanation: SETTING_EXPLANATIONS.group,
        placeholder: "Enter group…",
        get: () => repoDisplayConfig().group ?? "",
        // Empty clears it: saved as removed, not left as it was.
        set: v => persistFullConfig({ group: optionalRepoMetadataValue(v) ?? "" }),
        isDraftValid: isOptionalRepoMetadataValid,
        showValidity: false,
        staySelectedOnSave: true,
      },
      {
        kind: "editable",
        label: "App name",
        explanation: SETTING_EXPLANATIONS.appName,
        placeholder: "Enter name…",
        get: () => repoDisplayConfig().appName ?? "",
        set: v => persistFullConfig({ appName: optionalRepoMetadataValue(v) ?? "" }),
        isDraftValid: isOptionalRepoMetadataValid,
        showValidity: false,
        staySelectedOnSave: true,
      },

      { kind: "header", label: "Actions" },
      { kind: "action", label: "Fetch remote", hotkey: "f", get: lastFetchLabel, run: () => opts.onFetch() },
      ...(opts.onPull
        ? [{ kind: "action" as const, label: "Fast-forward", hotkey: "ctrl+f", run: () => opts.onPull?.() }]
        : []),
      ...(opts.onSwitchRepo
        ? [{ kind: "action" as const, label: "Switch repository", run: () => opts.onSwitchRepo?.() }]
        : []),
      ...(opts.onOpenCache
        ? [{ kind: "action" as const, label: "Inspect cache", run: () => opts.onOpenCache?.() }]
        : []),
      ...(opts.onGuidedSetup
        ? [{ kind: "action" as const, label: "Guided setup", run: () => opts.onGuidedSetup?.() }]
        : []),

      { kind: "header", label: "Preferences" },
      {
        kind: "dialog",
        label: "Color theme",
        explanation: SETTING_EXPLANATIONS.colorTheme,
        dialogId: "theme",
        get: () => opts.themes[opts.themeName()]?.name ?? opts.themeName(),
      },
      startViewItem(
        state.providers.getEnabledViews(),
        opts.startView?.() ?? "git",
        view => {
          opts.onStartViewChange?.(view);
          persistFullConfig({ startView: view });
        },
        state.providers.set.displayName,
      ),
      {
        kind: "cycle",
        label: "Page size",
        explanation: SETTING_EXPLANATIONS.pageSize,
        options: MAX_COUNT_OPTIONS.map(String),
        get: () => String(state.maxCount()),
        set: v => {
          actions.setMaxCount(Number.parseInt(v, 10));
          persistFullConfig({ pageSize: Number.parseInt(v, 10) });
        },
        needsReload: true,
      },
      {
        kind: "toggle",
        label: "Show all branches",
        explanation: SETTING_EXPLANATIONS.showAllBranches,
        get: () => state.showAllBranches(),
        set: v => {
          actions.setShowAllBranches(v);
          persistFullConfig({ showAllBranches: v });
        },
        needsReload: true,
      },
      {
        kind: "cycle",
        label: "Auto refresh",
        explanation: SETTING_EXPLANATIONS.autoRefresh,
        options: INTERVAL_OPTIONS,
        get: () => MS_TO_LABEL[state.autoRefreshInterval()] ?? "off",
        set: v => {
          const ms = AUTO_REFRESH_MS[v] ?? DEFAULT_AUTO_REFRESH_INTERVAL;
          actions.setAutoRefreshInterval(ms);
          persistFullConfig({ autoRefreshSeconds: ms / 1000 });
        },
      },
      {
        kind: "cycle",
        label: "Auto fetch",
        explanation: SETTING_EXPLANATIONS.autoFetch,
        options: INTERVAL_OPTIONS,
        get: () => MS_TO_LABEL[state.autoFetchInterval()] ?? "off",
        set: v => {
          const ms = AUTO_REFRESH_MS[v] ?? DEFAULT_AUTO_FETCH_INTERVAL;
          actions.setAutoFetchInterval(ms);
          persistFullConfig({ autoFetchSeconds: ms / 1000 });
        },
      },
      {
        kind: "toggle",
        label: "Auto fast-forward",
        explanation: SETTING_EXPLANATIONS.autoFastForward,
        get: () => opts.autoFastForward?.() ?? false,
        set: v => {
          opts.onAutoFastForwardChange?.(v);
          persistFullConfig({ autoFastForward: v });
        },
      },
      {
        kind: "toggle",
        label: "Tooltips",
        explanation: SETTING_EXPLANATIONS.tooltips,
        get: () => opts.tooltips?.() ?? true,
        set: v => {
          opts.onTooltipsChange?.(v);
          persistFullConfig({ tooltips: v });
        },
      },
      {
        kind: "cycle",
        label: "Tooltip delay",
        explanation: SETTING_EXPLANATIONS.tooltipDelay,
        options: Object.keys(TOOLTIP_DELAY_MS),
        get: () => tooltipDelayLabel(opts.tooltipDelay?.() ?? DEFAULT_TOOLTIP_DELAY_MS),
        set: v => {
          const ms = TOOLTIP_DELAY_MS[v] ?? DEFAULT_TOOLTIP_DELAY_MS;
          opts.onTooltipDelayChange?.(ms);
          persistFullConfig({ tooltipDelayMs: ms });
        },
      },
    ];

    // ── Configuration section (only when configInfo is available) ──
    const ci = opts.configInfo;
    if (ci) {
      items.push({ kind: "header", label: "Configuration" });
      items.push({
        kind: "copyable",
        label: "Config file",
        get: () => ci.globalPath,
      });
    }

    return items;
  });

  // ── Branch tab items ──────────────────────────────────────────────
  const localBranches = createMemo(() => state.branches().filter(b => !b.isRemote));
  const remoteBranches = createMemo(() => state.branches().filter(b => b.isRemote));

  const makeBranchItem = (b: { name: string; upstream?: string; ahead?: number; behind?: number }): SettingItem => ({
    kind: "branch" as const,
    name: b.name,
    upstream: b.upstream,
    ahead: b.ahead,
    behind: b.behind,
    run: () => {
      opts.onViewBranch(b.name);
      opts.onClose();
    },
  });

  /** Pre-built map from branch name → graph color index (O(1) lookup). */
  const branchColorMap = createMemo(() => {
    const map = new Map<string, number>();
    for (const r of state.graphRows()) {
      if (r.branchName && !map.has(r.branchName)) {
        map.set(r.branchName, r.nodeColor);
      }
    }
    return map;
  });

  /** Look up the graph color index for a branch name (falls back to 0). */
  const branchColorIndex = (name: string): number => branchColorMap().get(name) ?? 0;

  const branchItems = createMemo<SettingItem[]>(() => {
    const locals = localBranches();
    const remotes = remoteBranches();
    const currentBranch = state.currentBranch();

    const result: SettingItem[] = [];

    // ── Checked-out branch (always shown) ──────────────────────────
    result.push({ kind: "header", label: "Checked out" });
    result.push({
      kind: "badge",
      name: currentBranch || "(unknown)",
      colorIndex: currentBranch ? branchColorIndex(currentBranch) : 0,
      dimmed: !currentBranch,
    });

    // ── Showing filter (always shown) ──────────────────────────────
    result.push({ kind: "header", label: "Showing" });
    const viewing = state.viewingBranch();
    // Without an explicit view, the log follows Show all branches: off means the current branch only.
    const shown = viewing ?? (state.showAllBranches() ? null : state.currentBranch() || null);
    if (shown) {
      result.push({
        kind: "badge",
        name: shown,
        colorIndex: branchColorIndex(shown),
      });
    } else {
      result.push({
        kind: "badge",
        name: "(all branches)",
        colorIndex: 0,
        dimmed: true,
      });
    }

    // ── Actions (always shown) ────────────────────────────────────
    result.push({ kind: "header", label: "Actions" });
    result.push({
      kind: "action",
      label: "Clear filter",
      disabled: () => !state.viewingBranch(),
      run: () => {
        opts.onViewBranch(null);
        opts.onClose();
      },
    });

    // ── Local section (collapsible) ───────────────────────────────
    result.push({
      kind: "section",
      label: "Local",
      count: locals.length,
      collapsed: localCollapsed,
      toggle: () => setLocalCollapsed(v => !v),
    });
    if (!localCollapsed()) {
      if (locals.length === 0) {
        result.push({ kind: "info", label: "", get: () => "(no local branches)" });
      } else {
        const sorted = [...locals].sort((a, b) => {
          if (a.isCurrent) return -1;
          if (b.isCurrent) return 1;
          return a.name.localeCompare(b.name);
        });
        for (const b of sorted) {
          result.push(makeBranchItem(b));
        }
      }
    }

    // ── Remote section (collapsible) ──────────────────────────────
    if (remotes.length > 0) {
      result.push({
        kind: "section",
        label: "Remote",
        count: remotes.length,
        collapsed: remoteCollapsed,
        toggle: () => setRemoteCollapsed(v => !v),
      });
      if (!remoteCollapsed()) {
        const sorted = [...remotes].sort((a, b) => a.name.localeCompare(b.name));
        for (const b of sorted) {
          result.push(makeBranchItem({ name: b.name }));
        }
      }
    }

    return result;
  });

  /** Max column widths for ahead/behind counts across all visible branch items. */
  const branchTrackWidths = createMemo(() => {
    let addW = 0;
    let delW = 0;
    for (const item of branchItems()) {
      if (item.kind !== "branch" || item.upstream == null) continue;
      addW = Math.max(addW, `↑${item.ahead ?? 0}`.length);
      delW = Math.max(delW, `↓${item.behind ?? 0}`.length);
    }
    return { addColWidth: addW, delColWidth: delW };
  });

  // ── Provider tab items ────────────────────────────────────────────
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
        const definition = module.definition;
        const own = module.menuItems({
          settings: repoSettings.of(definition)(),
          update: next => {
            const changes = settingsChanges(repoSettings.of(definition)(), next);
            repoSettings.set(definition, next);
            persistFullConfig({ providers: { [definition.key]: changes as ProviderSection } });
          },
          lastRefresh: () => providerRefreshLabel(definition.id),
          tokens,
          state,
        });
        return own;
      }),
    ];
  });

  // ── What this machine has of what the providers need ──────────────
  // Read once the Providers tab is first shown: the repository's tracked paths (what its projects need), then each tool
  // the providers that are on need, through each provider's own check.
  const [trackedFiles, setTrackedFiles] = createSignal<readonly string[] | null>(null);
  const readTrackedFiles = () => git.trackedFiles(state.repoPath()).then(files => files ?? []);
  let filesRequested = false;
  createEffect(() => {
    if (filesRequested || opts.activeTab() !== "providers") return;
    filesRequested = true;
    void readTrackedFiles().then(setTrackedFiles);
  });

  /**
   * What the providers that are on need for the paths read, one of each tool. A provider that is off needs none. The
   * checks' results don't change it: they only decide which rows show.
   */
  const needs = createMemo<Requirement[]>(() => {
    const repoSettings = opts.providerSettings?.();
    const files = trackedFiles();
    if (!repoSettings || files === null) return [];
    const all = providerModules.flatMap(module =>
      module.requirements && repoSettings.of(module.definition)().enabled
        ? module.requirements(files, providers.adapters(module.definition))
        : [],
    );
    // The programs the providers that are on take their tokens from (`gh auth token`): one row each.
    const commands = providerModules.flatMap(module => {
      const settings = repoSettings.of(module.definition)() as Partial<TokenSettings> & { enabled?: boolean };
      const command =
        settings.enabled && settings.tokenEnvVar !== undefined ? tokenCommandOf(settings as TokenSettings) : null;
      return command ? [{ provider: module.definition.displayName, command }] : [];
    });
    all.push(...tokenCommandRequirements(commands, program => system.tokens.checkProgram(program)));
    return all.filter((need, index) => all.findIndex(other => other.id === need.id) === index);
  });

  /** Each tool's last check, kept while it is checked again (its row says `checking…`, and pnpm's stands for npm). */
  const [toolChecks, setToolChecks] = createSignal<ReadonlyMap<string, ToolCheck>>(new Map());
  const [checking, setChecking] = createSignal<ReadonlySet<string>>(new Set());
  const doneChecking = (id: string) =>
    setChecking(previous => {
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
  /** Each tool's latest check: an older one that ends after it is dropped. */
  const checkRuns = new Map<string, number>();
  const runCheck = (need: Requirement) => {
    const run = (checkRuns.get(need.id) ?? 0) + 1;
    checkRuns.set(need.id, run);
    setChecking(previous => new Set(previous).add(need.id));
    void need
      .check()
      // A check that fails says so on its row rather than checking forever.
      .catch((): ToolCheck => ({ found: false, version: null, broken: true }))
      .then(result => {
        if (checkRuns.get(need.id) !== run) return;
        setToolChecks(previous => new Map(previous).set(need.id, result));
        doneChecking(need.id);
      });
  };
  // Each tool is checked once, when it is first needed.
  createEffect(
    on(needs, list => {
      for (const need of list) if (!checkRuns.has(need.id)) runCheck(need);
    }),
  );
  /**
   * Enter on a requirement: the tool checked anew (just installed), with the tracked paths read anew (a wrapper just
   * committed). Tools the new paths need come with their own checks.
   */
  const checkAgain = (id: string) => {
    setChecking(previous => new Set(previous).add(id));
    void readTrackedFiles().then(files => {
      setTrackedFiles(files);
      const need = needs().find(other => other.id === id);
      if (need) runCheck(need);
      else doneChecking(id);
    });
  };

  /** A requirement as a menu row, the same row as its checks come in; its text as the tool is needed now. */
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
    // A build file just committed names itself in Java's text.
    row.neededFor = need.neededFor;
    row.missing = need.missing;
    requirementRows.set(need.id, row);
    return row;
  };

  /**
   * What the providers need on this machine, last on the Providers tab. Of tools that do the same job (pnpm and npm),
   * one found is enough: the others missing aren't listed. With none needed there is no section. Git isn't here:
   * codepulse doesn't start without it.
   */
  const requirementItems = createMemo<SettingItem[]>(() => {
    const list = needs();
    const checks = toolChecks();
    const covered = new Set(list.filter(need => need.oneOf && checks.get(need.id)?.found).map(need => need.oneOf));
    const own = list.filter(need => !(need.oneOf && covered.has(need.oneOf) && checks.get(need.id)?.found === false));
    if (own.length === 0) return [];
    return [{ kind: "header", label: "Requirements" }, ...own.map(requirementRow)];
  });

  // ── Active items depend on tab ────────────────────────────────────
  const activeItems = createMemo<SettingItem[]>(() => {
    const tab = opts.activeTab();
    if (tab === "repository") return repoItems();
    if (tab === "branch") return branchItems();
    return [...providerItems(), ...requirementItems()];
  });

  // ── Cursor per tab ────────────────────────────────────────────────
  const [repoCursor, setRepoCursor] = createSignal(0);
  const [branchCursor, setBranchCursor] = createSignal(0);
  const [providersCursor, setProvidersCursor] = createSignal(0);

  const currentCursor = () => {
    const tab = opts.activeTab();
    if (tab === "repository") return repoCursor();
    if (tab === "branch") return branchCursor();
    return providersCursor();
  };
  /** Moves the cursor; `note: false` keeps the row it keeps to (a clamp while that row is gone for now). */
  const setCurrentCursor = (v: number | ((prev: number) => number), note = true) => {
    const tab = opts.activeTab();
    const setter = tab === "repository" ? setRepoCursor : tab === "branch" ? setBranchCursor : setProvidersCursor;
    if (typeof v === "function") setter(v);
    else setter(v);
    if (note) noteCursorRow();
  };
  const rowKey = (item: SettingItem) =>
    `${item.kind}:${"label" in item ? item.label : "name" in item ? item.name : ""}`;
  /** Each tab's row the cursor is on, as found again after the rows change. */
  const cursorRows: Partial<Record<MenuTab, { key: string; occurrence: number }>> = {};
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

  const selectableIndices = (): number[] =>
    activeItems()
      .map((item, i) => (isSelectable(item) ? i : -1))
      .filter(i => i >= 0);

  const selectedItemIndex = createMemo(() => selectableIndices()[currentCursor()]);

  // Rows coming or going above the cursor (a provider turned on adds its settings) leave it on its row: each time the
  // cursor is set it notes its tab's row (kind, label, and which of the rows alike it is: every provider has an
  // `Enabled`), and once the rows change, or the tab shows again, it finds that row again. Its row gone (npm's, once
  // pnpm is found, maybe while another tab showed), the cursor stays where it was, on the last row at most, and goes
  // back to the row if it comes back.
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

  // Overflow memo for the currently-selected copyable item
  // NOTE: must be placed after selectedItemIndex/activeItems to avoid TDZ with createMemo's eager evaluation
  const bannerOverflow = createMemo(() => {
    const idx = selectedItemIndex();
    const items = activeItems();
    const item = items[idx];
    if (item?.kind !== "copyable") return 0;
    return Math.max(0, item.get().length - COPYABLE_VISIBLE_WIDTH);
  });

  const moveCursor = (delta: number) => {
    const indices = selectableIndices();
    const len = indices.length;
    setCurrentCursor((c: number) => Math.max(0, Math.min(len - 1, c + delta)));
  };

  const selectItem = (itemIndex: number): boolean => {
    const cursor = selectableIndices().indexOf(itemIndex);
    if (cursor < 0) return false;
    setCurrentCursor(cursor);
    return true;
  };

  const activateItemAt = (itemIdx: number) => {
    const items = activeItems();
    const item = items[itemIdx];
    if (!item || item.kind === "header" || item.kind === "info" || item.kind === "badge") return;
    if ((item.kind === "action" || item.kind === "toggle") && item.disabled?.()) return;

    if (item.kind === "copyable") {
      opts.copyToClipboard(item.get(), item.label);
    } else if (item.kind === "toggle") {
      item.set(!item.get());
      if (item.needsReload) opts.onReload();
    } else if (item.kind === "cycle") {
      const currentVal = item.get();
      const currentIdx = item.options.indexOf(currentVal);
      const nextIdx = (currentIdx + 1) % item.options.length;
      item.set(item.options[nextIdx]);
      if (item.needsReload) opts.onReload();
    } else if (item.kind === "dialog") {
      opts.onOpenDialog?.(item.dialogId);
    } else if (item.kind === "action") {
      item.run();
    } else if (item.kind === "section") {
      item.toggle();
    } else if (item.kind === "branch") {
      item.run();
    } else if (item.kind === "requirement") {
      item.recheck();
    }
  };

  const activateItem = () => activateItemAt(selectedItemIndex());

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
    if (item.kind === "action") return item.get ? item.get() : "";
    if (item.kind === "info") return item.get();
    if (item.kind === "copyable") return item.get();
    if (item.kind === "editable") return item.get();
    if (item.kind === "toggle") return item.get() ? "on" : "off";
    return item.get();
  };

  // Context-aware verb for the footer
  const footerVerb = (): string => {
    const items = activeItems();
    const item = items[selectedItemIndex()];
    if (!item) return "select";
    switch (item.kind) {
      case "copyable":
        return "copy";
      case "toggle":
        return "toggle";
      case "cycle":
        return "cycle";
      case "dialog":
        return "open";
      case "action":
        return "confirm";
      case "section":
        return item.collapsed() ? "expand" : "collapse";
      case "branch":
        return "view";
      case "editable":
        return "edit";
      case "requirement":
        return "check again";
      default:
        return "select";
    }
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
