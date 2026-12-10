import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import { createComputed, createEffect, createMemo, createSignal, onCleanup, onMount, untrack } from "solid-js";
import { dashboardSettings } from "../../core/dashboard-settings";
import type { ProviderView } from "../../core/provider-model";
import type { CodepulseConfig, ProviderSection } from "../../core/settings/config";
import { DEFAULT_MAX_COUNT, providerSettings } from "../../core/settings/config";
import { type SettingsSection, settingsChanges } from "../../core/settings/provider-section";
import { copySources, sharedValueSuggestions } from "../../core/settings/suggestions";
import type { SystemPort } from "../../core/system";
import { type TokenSettings, tokenCommandOf, tokenCommandRequirements } from "../../core/token";
import { createDetailMemory } from "../components/detail-memory";
import { createDetailNavRef } from "../components/detail-types";
import type { CopySource, GuidedSetupValues, SetupProvider } from "../components/guided-setup/model";
import { HoverTipHost } from "../components/hover-tip";
import { COMPACT_THRESHOLD_WIDTH, isBasicLayout, MIN_TERMINAL_HEIGHT, MIN_TERMINAL_WIDTH } from "../constants";
import { PortsContext, resolvePorts } from "../context/ports";
import { defaultProviderModules, ProviderModulesContext } from "../context/provider-modules";
import { AppStateContext, createAppState } from "../context/state";
import { ThemeContext, themeNames } from "../context/theme";
import { TooltipSettingsContext } from "../context/tooltips";
import { graphLaneLimit } from "../graph/viewport";
import { useAncestry } from "../hooks/use-ancestry";
import { clipboardCopy } from "../hooks/use-clipboard";
import { useKeyboardNavigation } from "../hooks/use-keyboard-navigation";
import { useQuit } from "../hooks/use-quit";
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
  const quit = useQuit();
  // The terminal's focus (when it reports it): the providers poll less while another window has it.
  const onFocus = () => actions.setTerminalFocused(true);
  const onBlur = () => actions.setTerminalFocused(false);
  renderer.on("focus", onFocus);
  renderer.on("blur", onBlur);
  // A key pressed is the user here, whatever the terminal said (a focus report lost, or none sent before it started).
  useKeyWatch(onFocus);
  // Ages on screen ("5m ago", a scan going stale) move on with the clock, not only when something else draws.
  const clock = setInterval(tickClock, CLOCK_TICK_MS);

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
    renderer.off("focus", onFocus);
    renderer.off("blur", onBlur);
    clearInterval(clock);
    clearTimeout(cleanupTimer);
    cacheStore.setSuspended(false);
  });

  const { settings: settingsPort, git: gitPort } = ports;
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

  const providers = useProviderHost({
    state,
    actions,
    providers: ports.providers,
    modules: providerModules,
    settings,
    suspended: cacheScreenVisible,
    onOpenJobLog: target => dialogs.openJobLog(target),
    onOpenDialog: render => dialogs.openProviderDialog(render),
  });
  const messages = useMessageCenter({ state, actions, providers });
  /**
   * The system as the app's screens reach it: a link no browser opened (none on this machine, over SSH) is copied
   * instead, and the message box says so with the address.
   */
  const copyText = clipboardCopy(renderer, ports.system);
  const system: SystemPort = {
    ...ports.system,
    openUrl: async url => {
      const opened = (await ports.system.openUrl(url)) !== false;
      if (!opened && url)
        messages.setGitNotice({
          kind: "warning",
          title: "No browser opened",
          message: copyText(url) ? `The address is copied. ${url}` : url,
        });
      return opened;
    },
  };
  const screenPorts = { ...ports, system };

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
            providerModules.map(m => [m.definition.id, resolvedSettings(m.definition, config)]),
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
      return providerModules.map((module): SetupProvider => {
        const { definition } = module;
        // Without steps of its own, a provider still has its switch.
        const setup: ProviderSetup<SettingsSection> = module.setup ?? {
          shows: "results",
          sections: [],
          explanations: {},
        };
        return {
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
                  repo => suggest(providerSettings(configs.get(repo.path) ?? {}, definition) ?? {}),
                  group,
                )
              : [];
          },
        };
      });
    });
  });

  /**
   * Writes what the setup changed and applies it, as Reload would. The first time, every default too, so the file shows
   * each setting to edit. False when the settings couldn't be written: nothing is applied and the setup stays open.
   */
  const saveGuidedSetup = (values: GuidedSetupValues): boolean => {
    const saved = settings.display();
    const repoPath = activeRepoPath();
    /** Each provider changed: what changed in its section, as the Menu writes it. */
    const changedProviders = providerModules.flatMap(module => {
      const next = values.providers[module.definition.id];
      return next ? [{ module, next, changes: settingsChanges(settings.of(module.definition)(), next) }] : [];
    });
    const written = settingsPort.write(
      {
        ...(values.group === (saved.group ?? "") ? {} : { group: values.group }),
        ...(values.appName === (saved.appName ?? "") ? {} : { appName: values.appName }),
        ...values.changed,
        ...(changedProviders.length > 0
          ? {
              providers: Object.fromEntries(
                changedProviders.map(({ module, changes }) => [module.definition.key, changes as ProviderSection]),
              ),
            }
          : {}),
        ...(values.dashboard ? { dashboard: values.dashboard } : {}),
      } as CodepulseConfig,
      repoPath,
    );
    if (!written) return false;
    for (const { module, next } of changedProviders) settings.set(module.definition, next);
    if (values.dashboard) settings.setDashboard(values.dashboard);
    if (guidedSetup()?.firstRun) settingsPort.backfill(repoPath);
    setGuidedSetup(null);
    // Each changed one as the Menu changes it. The graph reads again for its own (Page size, Show all branches), and
    // the group and app name come back with the settings.
    applyPreferences(livePreferences, values.changed);
    if (changesNeedReload(values.changed)) void handleReloadAll();
    else settings.reload();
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
  // Reactive terminal dimensions for adaptive layout
  const dimensions = useTerminalDimensions();
  /** Derived layout mode based on terminal size. */
  const layoutMode = createMemo((): "too-small" | "compact" | "normal" => {
    const { width, height } = dimensions();
    if (width < MIN_TERMINAL_WIDTH || height < MIN_TERMINAL_HEIGHT) return "too-small";
    return width < COMPACT_THRESHOLD_WIDTH ? "compact" : "normal";
  });
  // Before the first frame (a computation runs at once), so the graph never draws with the wrong number of lanes.
  createComputed(() => actions.setGraphLaneLimit(graphLaneLimit(dimensions().width)));

  const dialogs = useDialogHost({ state, layoutMode });
  const detailNavRef = createDetailNavRef();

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
    clearTransient: () => {
      dialogs.setDialog(null);
      commandBar.leave();
      commandBar.setSearchInputValue("");
      clearAnchor();
      actions.setSearchQuery("");
      actions.setViewingBranch(null);
      actions.setPathFilter(null);
      actions.setPathMatchSet(null);
      actions.setError(null);
      messages.setGitNotice(null);
      messages.forgetFastForward();
      actions.setCommitDetail(null);
      actions.setUncommittedDetail(null);
      actions.setDetailCursorIndex(0);
    },
    graphScroll: { top: () => graph.graphScroll.top(), scrollTo: top => graph.graphScroll.scrollTo(top) },
    closeDialog: () => dialogs.setDialog(null),
    isDisposed: () => disposed,
  });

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
    openUrl: system.openUrl,
    onCacheWrite: cacheStore.onWrite,
    settings,
    providers,
    modules: providerModules,
    dialogs: { dialog: dialogs.dialog, setDialog: dialogs.setDialog, openDiff: dialogs.openDiff },
    layoutMode,
    graphNavRef: detailNavRef,
    detailMemory,
    theme: () => themeState.theme(),
    switchTo: session.switchTo,
    setGitNotice: messages.setGitNotice,
    closeSearch: commandBar.closeSearch,
  });

  const handleReloadAll = async () => {
    settings.reload();
    await graph.loadData(undefined, undefined, false, true);
    await providers.refreshActive();
  };
  const fetchAndRefresh = async (mode?: "pull") => {
    const path = activeRepoPath();
    if (mode === "pull") messages.setGitNotice(null);
    await graph.handleFetch(mode);
    if (activeRepoPath() === path) await providers.refreshActive();
  };
  const handleFetchAll = () => fetchAndRefresh();
  /** ctrl+f and `:pull`: like `f`, and the local branches that are only behind follow their remote branches. */
  const handlePullAll = () => fetchAndRefresh("pull");

  onMount(() => renderer.setTerminalTitle("codepulse"));

  const graph = useGraphController({
    state,
    actions,
    repoPath: activeRepoPath,
    git: gitPort,
    initialBranch: props.branch,
    autoFastForward: settings.autoFastForward,
    onFastForward: messages.showFastForward,
    navRef: detailNavRef,
    commitData: providers.activeCommitData,
    tabLabel: providers.details.label,
    beforeSelect: hash => {
      reanchorIfOutsideChain(hash);
      commandBar.leave();
    },
  });

  const handleCommandExecute = (cmd: string) =>
    runAppCommand(cmd, {
      state,
      actions,
      quit,
      dialog: dialogs.dialog,
      setDialog: dialogs.setDialog,
      openCacheScreen: session.openCacheScreen,
      openGuidedSetup: () => {
        dialogs.setDialog(null);
        setGuidedSetup({ firstRun: false });
      },
      openRepoSelector: () => session.setSelectorVisible(true),
      clearScreenMessage: () => {
        messages.dismissTabNotice();
        dashboardController.dismissDashboardNotice();
        messages.clearScreenMessage();
      },
      setAnchor,
      clearAnchor,
      fetchAll: handleFetchAll,
      pullAll: handlePullAll,
      reloadAll: handleReloadAll,
      toggleDashboardSource: dashboardController.dashboard.toggleSource,
      hiddenDashboardSources: dashboardController.dashboard.hidden,
      dashboardFilter: dashboardController.dashboard.filter,
      setSearchFocused: commandBar.setSearchFocused,
      setSearchInputValue: commandBar.setSearchInputValue,
      setCommandBarMode: commandBar.setCommandBarMode,
      setCommandBarValue: commandBar.setCommandBarValue,
    });

  // Keyboard handling
  const { onFooterEnter, onFooterEscape } = useKeyboardNavigation({
    state,
    actions,
    dialog: dialogs.dialog,
    setDialog: dialogs.setDialog,
    layoutMode,
    searchFocused: commandBar.searchFocused,
    setSearchFocused: commandBar.setSearchFocused,
    searchInputValue: commandBar.searchInputValue,
    setSearchInputValue: commandBar.setSearchInputValue,
    clearSearchDebounce: () => {},
    getDetailScrollboxRef: graph.detailScrollbox,
    detailNavRef,
    loadData: graph.loadData,
    loadMoreData: graph.loadMoreData,
    handleFetch: graph.handleFetch,
    commandBarMode: commandBar.commandBarMode,
    setCommandBarMode: commandBar.setCommandBarMode,
    commandBarValue: commandBar.commandBarValue,
    setCommandBarValue: commandBar.setCommandBarValue,
    onCommandExecute: handleCommandExecute,
    onToggleBar: () => {
      if (!isBasicLayout(dimensions())) return false;
      commandBar.toggleBar();
      return true;
    },
    onPathExecute: commandBar.handlePathExecute,
    // On the Dashboard, the search bar filters its events: the graph behind it keeps its search.
    onSearchExecute: value =>
      state.activeProviderView() === "dashboard"
        ? dashboardController.dashboard.setFilter(value)
        : commandBar.applySearch(value),
    dashboardFilter: {
      value: dashboardController.dashboard.filter,
      clear: () => dashboardController.dashboard.setFilter(""),
    },
    onClearAncestry: clearAnchor,
    getCommitData: providers.activeCommitData,
    tabLabel: providers.details.label,
    getProviderLoading: () => state.providerStatus().kind === "loading",
    onSwitchGroupRepo: session.switchInGroup,
    onDashboardKey: dashboardController.handleDashboardKey,
    dashboardNavRef: dashboardController.dashboardNavRef,
  });

  /** Provider data and dialogs for the detail panel and the compact detail dialog. */
  const providerDetailProps = {
    get memory() {
      return graphDetailMemory();
    },
    providers: providers.details,
    get tabNotice() {
      return messages.tabNotice();
    },
    onDismissTabNotice: messages.dismissTabNotice,
  };

  // Placed after all consts to avoid Solid createMemo TDZ (AGENTS.md rule 1).
  const providerTheme = createMemo(() => {
    const base = themeState.theme();
    const view = state.activeProviderView();
    // Git view keeps the theme's own accent (built-in themes set it equal to gitBg), so a custom accent applies.
    return view === "git" ? base : { ...base, accent: providerAccent(base, view, providerModules) };
  });

  return (
    <PortsContext.Provider value={screenPorts}>
      <ProviderModulesContext.Provider value={providerModules}>
        <GraphColumnsContext.Provider value={providers.graphColumns}>
          <ThemeContext.Provider value={{ ...themeState, theme: providerTheme }}>
            <AppStateContext.Provider value={{ state, actions }}>
              <TooltipSettingsContext.Provider value={{ enabled: settings.tooltips, delay: settings.tooltipDelay }}>
                <HoverTipHost layer={dialogs.dialog}>
                  <AppLayout
                    baseTheme={themeState.theme}
                    layoutMode={layoutMode}
                    repoPath={activeRepoPath}
                    configInfo={props.configInfo}
                    setup={{
                      open: guidedSetup,
                      preferences: () => readPreferences(livePreferences),
                      choices: setupChoices,
                      providers: setupProviders,
                      sources: setupSources,
                      openFromApp: () => {
                        dialogs.setDialog(null);
                        setGuidedSetup({ firstRun: false });
                      },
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
    </PortsContext.Provider>
  );
}
