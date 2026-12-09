import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import { createComputed, createEffect, createMemo, createSignal, onCleanup, onMount, untrack } from "solid-js";
import { dashboardSettings } from "../../core/dashboard-settings";
import type { ProviderView } from "../../core/provider-model";
import type { CodepulseConfig, ProviderSection } from "../../core/settings/config";
import { DEFAULT_MAX_COUNT, providerSettings } from "../../core/settings/config";
import { type SettingsSection, settingsChanges } from "../../core/settings/provider-section";
import { copySources, sharedValueSuggestions } from "../../core/settings/suggestions";
import { type TokenSettings, tokenCommandOf, tokenCommandRequirements } from "../../core/token";
import { createDetailMemory } from "../components/detail-memory";
import type { DetailNavRef } from "../components/detail-types";
import type { CopySource, GuidedSetupValues, SetupProvider } from "../components/guided-setup";
import { HoverTipHost } from "../components/hover-tip";
import { COMPACT_THRESHOLD_WIDTH, MIN_TERMINAL_HEIGHT, MIN_TERMINAL_WIDTH } from "../constants";
import { resolvePorts } from "../context/ports";
import { PortsProvider } from "../context/ports-provider";
import { defaultProviderModules, ProviderModulesContext } from "../context/provider-modules";
import { AppStateContext, createAppState } from "../context/state";
import { ThemeContext, themeNames } from "../context/theme";
import { TooltipSettingsContext } from "../context/tooltips";
import { graphLaneLimit } from "../graph/viewport";
import { useAncestry } from "../hooks/use-ancestry";
import { useKeyboardNavigation } from "../hooks/use-keyboard-navigation";
import { useKeyWatch } from "../keyboard/dispatcher";
import { providerAccent } from "../providers/colors";
import { GraphColumnsContext } from "../providers/graph-columns-context";
import type { ProviderSetup } from "../providers/module";
import type { TokenChecks } from "../providers/shared/menu-rows";
import {
  applyPreferences,
  changesNeedReload,
  livePreferenceStore,
  type PreferenceChoices,
  preferencesIn,
  type RepositoryPreferences,
  readPreferences,
} from "../settings/repository-preferences";
import { CLOCK_TICK_MS, tickClock } from "../utils/clock";
import { runAppCommand } from "./app-commands";
import type { AppContentProps } from "./app-types";
import { useCommandBar } from "./command-bar";
import { useDashboardController } from "./dashboard-controller";
import { deferredCleanup } from "./deferred-cleanup";
import { useDialogHost } from "./dialogs";
import { useGraphController } from "./graph-controller";
import { AppLayout } from "./layout";
import { useMessageCenter } from "./messages";
import { useProviderHost } from "./providers";
import { useRepoSession } from "./repo-session";
import { resolvedSettings, useRepoSettings } from "./repo-settings";

/** How long after mounting the cache cleanup runs: once the first frame is drawn. */
export const CACHE_CLEANUP_DELAY_MS = 2_000;

export function AppContent(props: Readonly<AppContentProps>) {
  /** The ports the app runs on: given by startupProps, the registered ones otherwise. */
  const ports = resolvePorts(props);
  /** Each provider's terminal module: given by startupProps, the registered ones otherwise. */
  const providerModules = props.providerModules ?? defaultProviderModules();
  const { state, actions } = createAppState(
    props.maxCount ?? DEFAULT_MAX_COUNT,
    props.autoRefreshInterval,
    props.autoFetchInterval,
    props.all,
    ports.providers,
  );
  const themeState = props.themeState;
  const renderer = useRenderer();
  // The terminal's focus (when it reports it): the providers poll less while another window has it.
  const onFocus = () => actions.setTerminalFocused(true);
  const onBlur = () => actions.setTerminalFocused(false);
  renderer.on("focus", onFocus);
  renderer.on("blur", onBlur);
  // A key pressed is the user here, whatever the terminal said (a focus report lost, or none sent before it started).
  useKeyWatch(onFocus);
  onCleanup(() => {
    renderer.off("focus", onFocus);
    renderer.off("blur", onBlur);
  });
  // Ages on screen ("5m ago", a scan going stale) move on with the clock, not only when something else draws.
  const clock = setInterval(tickClock, CLOCK_TICK_MS);
  onCleanup(() => clearInterval(clock));
  const [activeRepoPath, setActiveRepoPath] = createSignal(props.repoPath);
  const [cacheScreenVisible, setCacheScreenVisible] = createSignal(false);
  let disposed = false;
  /** The providers' cache, as the cache screen manages it. */
  const cacheStore = ports.cacheStore;
  createEffect(() => cacheStore.setSuspended(cacheScreenVisible()));
  // After the first frame, not before it: what startup would have waited for. Never under the cache screen, which shows
  // what the cache held when it opened: then once it closes.
  const cleanup = deferredCleanup(() => props.cleanupCache?.(), cacheScreenVisible);
  const cleanupTimer = setTimeout(cleanup.due, props.cleanupDelayMs ?? CACHE_CLEANUP_DELAY_MS);
  createEffect(() => {
    if (!cacheScreenVisible()) cleanup.check();
  });
  onCleanup(() => {
    disposed = true;
    clearTimeout(cleanupTimer);
    cacheStore.setSuspended(false);
  });

  /** Where the settings are kept. */
  const settingsPort = ports.settings;
  /** Git, through the app's port. */
  const gitPort = ports.git;
  /** The guided setup: open by itself on a repository codepulse has no settings for, again from the Menu or `:setup`. */
  const [guidedSetup, setGuidedSetup] = createSignal<{ firstRun: boolean } | null>(
    props.startupMode.kind === "setup" ? { firstRun: true } : null,
  );
  const settings = useRepoSettings({
    repoPath: activeRepoPath,
    // The first run writes nothing before its Save: Esc leaves the repository without settings.
    holdBackfill: () => untrack(guidedSetup)?.firstRun === true,
    initial: props.initialProviderSettings,
    providers: ports.providers,
    themeState,
    state,
    actions,
    port: settingsPort,
  });
  const { autoFastForward, reload: reloadRuntimeConfig } = settings;

  const providers = useProviderHost({
    state,
    actions,
    providers: ports.providers,
    modules: providerModules,
    settings,
    suspended: cacheScreenVisible,
    onOpenJobLog: target => openJobLog(target),
    onOpenDialog: render => openProviderDialog(render),
  });

  const messages = useMessageCenter({ state, actions, providers });
  const { tabNotice, setGitNotice, showFastForward, forgetFastForward, clearScreenMessage, dismissTabNotice } =
    messages;

  const openGuidedSetup = () => {
    setDialog(null);
    setGuidedSetup({ firstRun: false });
  };
  /** Menu → Repository → Preferences where the app keeps them: what the setup starts from and its Save applies. */
  const livePreferences = livePreferenceStore({
    themeName: themeState.themeName,
    setTheme: themeState.setTheme,
    startView: settings.startView,
    setStartView: view => settings.setStartView(view as ProviderView),
    maxCount: state.maxCount,
    setMaxCount: actions.setMaxCount,
    showAllBranches: state.showAllBranches,
    setShowAllBranches: actions.setShowAllBranches,
    autoRefreshInterval: state.autoRefreshInterval,
    setAutoRefreshInterval: actions.setAutoRefreshInterval,
    autoFetchInterval: state.autoFetchInterval,
    setAutoFetchInterval: actions.setAutoFetchInterval,
    autoFastForward: settings.autoFastForward,
    setAutoFastForward: settings.setAutoFastForward,
    tooltips: settings.tooltips,
    setTooltips: settings.setTooltips,
    tooltipDelay: settings.tooltipDelay,
    setTooltipDelay: settings.setTooltipDelay,
  });
  const setupPreferences = (): RepositoryPreferences => readPreferences(livePreferences);
  /** The themes, and every view by name: the setup offers those its draft turns on. */
  const setupChoices = (): PreferenceChoices => ({
    themes: Object.entries(themeState.themes).map(([id, theme]) => ({
      id,
      name: theme.name,
      accent: theme.accent,
      custom: !themeNames.includes(id),
    })),
    startViews: state.providers.set.views().map(view => ({ id: view, name: state.providers.set.displayName(view) })),
  });
  /**
   * The tokens as the setup reads them: whether a variable is set, nothing about a command. It runs after Save, not
   * before: nothing the setup shows asks a server or runs a program.
   */
  const setupTokens: TokenChecks = { isSet: ports.system.tokens.isSet, failure: () => null, ran: () => false };
  /**
   * The repository's tracked paths, read from Git as the setup opens: the tools its providers need for them (Snyk's for
   * its projects). Null until read.
   */
  const [setupFiles, setSetupFiles] = createSignal<readonly string[] | null>(null);
  createEffect(() => {
    if (!guidedSetup()) return setSetupFiles(null);
    const repoPath = untrack(activeRepoPath);
    void gitPort.trackedFiles(repoPath).then(files => {
      if (guidedSetup() && untrack(activeRepoPath) === repoPath) setSetupFiles(files ?? []);
    });
  });
  /**
   * What a provider on these settings needs on this machine, as Menu → Providers lists it: its token command's program,
   * then its tools. The setup only looks each up (`locate`): nothing runs before Save.
   */
  const setupRequirements = (module: (typeof providerModules)[number], draft: SettingsSection) => {
    const files = setupFiles();
    if (files === null || draft.enabled !== true) return [];
    const token = draft as Partial<TokenSettings>;
    const command = token.tokenEnvVar !== undefined ? tokenCommandOf(token as TokenSettings) : null;
    const { tokens } = ports.system;
    return [
      ...(command
        ? tokenCommandRequirements(
            [{ provider: module.definition.displayName, command }],
            tokens.checkProgram,
            tokens.locateProgram,
          )
        : []),
      ...(module.requirements?.(files, ports.providers.adapters(module.definition)) ?? []),
    ];
  };
  /** The other repositories and their settings as the setup opens, read from the file once: Copy from and suggestions. */
  const setupOthers = createMemo(() => {
    if (!guidedSetup()) return { others: [], configs: new Map<string, CodepulseConfig>() };
    return untrack(() => {
      const others = settingsPort.knownRepos().filter(repo => repo.path !== activeRepoPath());
      return { others, configs: settingsPort.loadMany(others.map(repo => repo.path)) };
    });
  });
  /** Each other repository as Copy from offers it: its group, preferences, Dashboard and providers. */
  const setupSources = createMemo((): CopySource[] => {
    const { others, configs } = setupOthers();
    return untrack(() =>
      copySources(others, activeRepoPath()).map(({ path, name }) => {
        const config = configs.get(path) ?? {};
        return {
          name,
          group: config.group,
          preferences: preferencesIn(config),
          dashboard: dashboardSettings(config.dashboard),
          providers: Object.fromEntries(
            providerModules.map(module => [module.definition.id, resolvedSettings(module.definition, config)]),
          ),
        };
      }),
    );
  });
  /**
   * Each provider as the setup offers it, read as it opens: its settings, its Menu rows on a draft, and what the other
   * repositories have for each row it suggests, a list's entries one at a time (Copy from never takes them).
   */
  const setupProviders = createMemo((): SetupProvider[] => {
    const { others, configs } = setupOthers();
    if (!guidedSetup()) return [];
    return untrack(() => {
      const repoPath = activeRepoPath();
      const configOf = (path: string) => configs.get(path) ?? {};
      return providerModules.flatMap((module): SetupProvider[] => {
        const { definition } = module;
        // Without steps of its own, a provider still has its switch.
        const setup: ProviderSetup<SettingsSection> = module.setup ?? {
          shows: "results",
          sections: [],
          explanations: {},
        };
        return [
          {
            id: definition.id,
            name: definition.displayName,
            settings: settings.of(definition)(),
            rows: (draft, update) =>
              module.menuItems({ settings: draft, update, lastRefresh: () => "never", tokens: setupTokens, state }),
            setup,
            requirements: draft => setupRequirements(module, draft),
            suggestions: (label, group) => {
              const suggest = setup.suggest?.[label];
              return suggest
                ? sharedValueSuggestions(
                    others,
                    repoPath,
                    repo => suggest(providerSettings(configOf(repo.path), definition) ?? {}),
                    group,
                  )
                : [];
            },
          },
        ];
      });
    });
  });
  /**
   * Writes what the setup changed and applies it, as Reload would. The first time, every default too, so the file shows
   * each setting to edit. False when the settings couldn't be written: nothing is applied and the setup stays open.
   */
  const saveGuidedSetup = (values: GuidedSetupValues): boolean => {
    const saved = settings.display();
    const { changed } = values;
    const repoPath = activeRepoPath();
    /** Each provider changed: what changed in its section, as the Menu writes it. */
    const changedProviders = providerModules.flatMap(module => {
      const next = values.providers[module.definition.id];
      return next ? [{ module, next, changes: settingsChanges(settings.of(module.definition)(), next) }] : [];
    });
    const { dashboard } = values;
    const written = settingsPort.write(
      {
        ...(values.group === (saved.group ?? "") ? {} : { group: values.group }),
        ...(values.appName === (saved.appName ?? "") ? {} : { appName: values.appName }),
        ...changed,
        ...(changedProviders.length > 0
          ? {
              providers: Object.fromEntries(
                changedProviders.map(({ module, changes }) => [module.definition.key, changes as ProviderSection]),
              ),
            }
          : {}),
        ...(dashboard ? { dashboard } : {}),
      } as CodepulseConfig,
      repoPath,
    );
    if (!written) return false;
    for (const { module, next } of changedProviders) settings.set(module.definition, next);
    if (dashboard) settings.setDashboard(dashboard);
    if (guidedSetup()?.firstRun) settingsPort.backfill(repoPath);
    setGuidedSetup(null);
    // Each changed one as the Menu changes it. The graph reads again for its own (Page size, Show all branches), and the
    // group and app name come back with the settings.
    applyPreferences(livePreferences, changed);
    if (changesNeedReload(changed)) void handleReloadAll();
    else reloadRuntimeConfig();
    return true;
  };

  const { setAnchor, clearAnchor, reanchorIfOutsideChain } = useAncestry(state, actions);
  const commandBar = useCommandBar({
    state,
    actions,
    repoPath: activeRepoPath,
    git: gitPort,
    clearAnchor,
    runCommand: command => handleCommandExecute(command),
  });
  const {
    searchFocused,
    setSearchFocused,
    searchInputValue,
    setSearchInputValue,
    commandBarMode,
    setCommandBarMode,
    commandBarValue,
    setCommandBarValue,
    handlePathExecute,
    applySearch,
  } = commandBar;

  // Reactive terminal dimensions for adaptive layout
  const dimensions = useTerminalDimensions();

  /** Derived layout mode based on terminal size. */
  const layoutMode = createMemo((): "too-small" | "compact" | "normal" => {
    const { width, height } = dimensions();
    if (width < MIN_TERMINAL_WIDTH || height < MIN_TERMINAL_HEIGHT) return "too-small";
    if (width < COMPACT_THRESHOLD_WIDTH) return "compact";
    return "normal";
  });

  // Before the first frame (a computation runs at once), so the graph never draws with the wrong number of lanes.
  createComputed(() => actions.setGraphLaneLimit(graphLaneLimit(dimensions().width)));

  const dialogs = useDialogHost({ state, layoutMode });
  const { dialog, setDialog, openJobLog, openProviderDialog } = dialogs;
  /** The mouse works on the graph, the dashboard and their panels while no dialog covers them. */
  const _mouseEnabled = () => dialog() == null;

  // Navigation ref for interactive detail panel items
  const detailNavRef: DetailNavRef = {
    itemCount: 0,
    activateCurrentItem: () => false,
    lastJumpFrom: null,
    pendingJumpDirection: null,
    scrollToFile: () => {},
    itemRefs: [],
  };

  const refreshActiveProvider = providers.refreshActive;

  const resetTransientRepoState = () => {
    setDialog(null);
    commandBar.leave();
    setSearchInputValue("");
    clearAnchor();
    actions.setSearchQuery("");
    actions.setViewingBranch(null);
    actions.setPathFilter(null);
    actions.setPathMatchSet(null);
    actions.setError(null);
    setGitNotice(null);
    forgetFastForward();
    actions.setCommitDetail(null);
    actions.setUncommittedDetail(null);
    actions.setDetailCursorIndex(0);
  };

  const session = useRepoSession({
    state,
    actions,
    cacheStore,
    repoPath: activeRepoPath,
    setRepoPath: setActiveRepoPath,
    settings,
    providers,
    cacheScreenVisible,
    setCacheScreenVisible,
    clearTransient: resetTransientRepoState,
    // The graph controller comes later (its loaders start after everything they read): reached when used.
    graphScroll: {
      top: () => graph.graphScroll.top(),
      scrollTo: top => graph.graphScroll.scrollTo(top),
    },
    closeDialog: () => setDialog(null),
    isDisposed: () => disposed,
  });
  const {
    switchTo: switchRepoPath,
    switchInGroup: switchGroupRepo,
    setSelectorVisible: setRepoSelectorVisible,
    openCacheScreen,
  } = session;

  // ── Dashboard ─────────────────────────────────────────────────────────────
  /** One for both layouts: a resize keeps open folders, runs and namespaces. */
  const detailMemory = createDetailMemory();
  /**
   * The graph's details have their own, new for each "Show in" from the Dashboard: the jump lands on the event's row
   * again, even when it was shown there before and the cursor moved since.
   */
  const graphDetailMemory = createMemo(() => {
    state.graphDetailTarget();
    return createDetailMemory();
  });
  const dashboardController = useDashboardController({
    state,
    actions,
    repoPath: activeRepoPath,
    loadEvents: ports.dashboard.readEvents,
    openUrl: ports.system.openUrl,
    onCacheWrite: cacheStore.onWrite,
    settings,
    providers,
    modules: providerModules,
    dialogs: { dialog, setDialog, openDiff: dialogs.openDiff },
    layoutMode,
    graphNavRef: detailNavRef,
    detailMemory,
    theme: () => themeState.theme(),
    switchTo: switchRepoPath,
    setGitNotice,
    closeSearch: commandBar.closeSearch,
  });
  const { dashboard, handleDashboardKey, dashboardNavRef } = dashboardController;

  const handleReloadAll = async () => {
    reloadRuntimeConfig();
    await loadData(undefined, undefined, false, true);
    await refreshActiveProvider();
  };

  const handleFetchAll = async () => {
    const path = activeRepoPath();
    await handleFetch();
    if (activeRepoPath() !== path) return;
    await refreshActiveProvider();
  };

  /** ctrl+f and `:pull`: like `f`, and the local branches that are only behind follow their remote branches. */
  const handlePullAll = async () => {
    const path = activeRepoPath();
    setGitNotice(null);
    await handleFetch("pull");
    if (activeRepoPath() !== path) return;
    await refreshActiveProvider();
  };

  onMount(() => {
    renderer.setTerminalTitle("codepulse");
  });

  const graph = useGraphController({
    state,
    actions,
    repoPath: activeRepoPath,
    git: gitPort,
    initialBranch: props.branch,
    autoFastForward,
    onFastForward: showFastForward,
    navRef: detailNavRef,
    commitData: providers.activeCommitData,
    tabLabel: providers.details.label,
    beforeSelect: hash => {
      reanchorIfOutsideChain(hash);
      commandBar.leave();
    },
  });
  const { loadData, loadMoreData, handleFetch } = graph;

  const handleCommandExecute = (cmd: string) =>
    runAppCommand(cmd, {
      state,
      actions,
      quit: () => renderer.destroy(),
      dialog,
      setDialog,
      openCacheScreen,
      openGuidedSetup,
      openRepoSelector: () => setRepoSelectorVisible(true),
      clearScreenMessage: () => {
        dismissTabNotice();
        dashboardController.dismissDashboardNotice();
        clearScreenMessage();
      },
      setAnchor,
      clearAnchor,
      fetchAll: handleFetchAll,
      pullAll: handlePullAll,
      reloadAll: handleReloadAll,
      toggleDashboardSource: dashboard.toggleSource,
      hiddenDashboardSources: dashboard.hidden,
      dashboardFilter: dashboard.filter,
      setSearchFocused,
      setSearchInputValue,
      setCommandBarMode,
      setCommandBarValue,
    });

  // Keyboard handling
  const { onFooterEnter, onFooterEscape } = useKeyboardNavigation({
    state,
    actions,
    dialog,
    setDialog,
    layoutMode,
    searchFocused,
    setSearchFocused,
    searchInputValue,
    setSearchInputValue,
    clearSearchDebounce: () => {},
    getDetailScrollboxRef: graph.detailScrollbox,
    detailNavRef,
    loadData,
    loadMoreData,
    handleFetch,
    commandBarMode,
    setCommandBarMode,
    commandBarValue,
    setCommandBarValue,
    onCommandExecute: handleCommandExecute,
    onPathExecute: handlePathExecute,
    // On the Dashboard, the search bar filters its events: the graph behind it keeps its search.
    onSearchExecute: value =>
      state.activeProviderView() === "dashboard" ? dashboard.setFilter(value) : applySearch(value),
    dashboardFilter: { value: dashboard.filter, clear: () => dashboard.setFilter("") },
    onClearAncestry: clearAnchor,
    getCommitData: providers.activeCommitData,
    tabLabel: providers.details.label,
    getProviderLoading: () => state.providerStatus().kind === "loading",
    onSwitchGroupRepo: switchGroupRepo,
    onDashboardKey: handleDashboardKey,
    dashboardNavRef,
  });

  /** Provider data and dialogs for the detail panel and the compact detail dialog. */
  const providerDetailProps = {
    get memory() {
      return graphDetailMemory();
    },
    providers: providers.details,
    get tabNotice() {
      return tabNotice();
    },
    onDismissTabNotice: dismissTabNotice,
  };

  // ── Provider-aware theme: override accent with githubActionsBg in CI mode ──
  // createMemo is placed here — after all const declarations above — to respect
  // AGENTS.md rule 1 (eager memo must not reference TDZ variables).
  // All components that call useT() read from ThemeContext, so overriding the
  // theme value here propagates the accent change to every component automatically.
  //
  // githubActionsBg is the bright badge color (e.g. #89b4fa) — used as accent.
  // githubActionsFg is the dark badge text color — NOT suitable as a global accent.
  const providerTheme = createMemo(() => {
    const base = themeState.theme();
    const view = state.activeProviderView();
    // Git view keeps the theme's own accent (built-in themes set it equal to gitBg), so a custom accent applies.
    return view === "git" ? base : { ...base, accent: providerAccent(base, view, providerModules) };
  });

  return (
    <PortsProvider ports={ports}>
      <ProviderModulesContext.Provider value={providerModules}>
        <GraphColumnsContext.Provider value={providers.graphColumns}>
          <ThemeContext.Provider value={{ ...themeState, theme: providerTheme }}>
            <AppStateContext.Provider value={{ state, actions }}>
              <TooltipSettingsContext.Provider value={{ enabled: settings.tooltips, delay: settings.tooltipDelay }}>
                <HoverTipHost layer={dialog}>
                  <AppLayout
                    baseTheme={themeState.theme}
                    layoutMode={layoutMode}
                    repoPath={activeRepoPath}
                    configInfo={props.configInfo}
                    setup={{
                      open: guidedSetup,
                      preferences: setupPreferences,
                      choices: setupChoices,
                      providers: setupProviders,
                      sources: setupSources,
                      openFromApp: openGuidedSetup,
                      previewTheme: themeState.setTheme,
                      onSave: saveGuidedSetup,
                      // The first run's Esc keeps the defaults, as a Save without changes does: it doesn't open again.
                      onClose: () => {
                        if (guidedSetup()?.firstRun) settingsPort.backfill(activeRepoPath());
                        setGuidedSetup(null);
                      },
                    }}
                    session={session}
                    cacheScreenVisible={cacheScreenVisible}
                    settings={settings}
                    providers={providers}
                    dialogs={dialogs}
                    messages={messages}
                    commandBar={commandBar}
                    graph={graph}
                    dashboard={dashboardController}
                    keys={{ onEnter: onFooterEnter, onEscape: onFooterEscape }}
                    run={{ reloadAll: handleReloadAll, fetchAll: handleFetchAll, pullAll: handlePullAll }}
                    detail={{ navRef: detailNavRef, providerProps: providerDetailProps }}
                  />
                </HoverTipHost>
              </TooltipSettingsContext.Provider>
            </AppStateContext.Provider>
          </ThemeContext.Provider>
        </GraphColumnsContext.Provider>
      </ProviderModulesContext.Provider>
    </PortsProvider>
  );
}
