import { useRenderer } from "@opentui/solid";
import { createComputed, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { BANNER, bannerOrFallback } from "../../core/banner";
import { clickNodeAncestry } from "../../core/highlights";
import { DEFAULT_MAX_COUNT } from "../../core/settings/config";
import type { SystemPort } from "../../core/system";
import { HoverTipHost } from "../components/hover-tip";
import { SelectionCopy } from "../components/selection-copy";
import { COMPACT_THRESHOLD_WIDTH, isBasicLayout, MIN_TERMINAL_HEIGHT, MIN_TERMINAL_WIDTH } from "../constants";
import { PortsContext, resolvePorts } from "../context/ports";
import { defaultProviderModules, ProviderModulesContext } from "../context/provider-modules";
import { AppStateContext, createAppState } from "../context/state";
import { TallCommitBlocksContext } from "../context/tall-commit-blocks";
import { ThemeContext } from "../context/theme";
import { TooltipSettingsContext } from "../context/tooltips";
import { graphLaneLimit } from "../graph/viewport";
import { createDetailMemory } from "../hooks/detail-memory";
import { useAncestry } from "../hooks/use-ancestry";
import { clipboardCopy } from "../hooks/use-clipboard";
import { useKeyboardNavigation } from "../hooks/use-keyboard-navigation";
import { useQuit } from "../hooks/use-quit";
import { useTerminalDimensions } from "../hooks/use-terminal-dimensions";
import { useKeyWatch } from "../keyboard/dispatcher";
import { providerAccent } from "../providers/colors";
import { GraphColumnsContext } from "../providers/graph-columns-context";
import { createDetailNavRef } from "../types/detail-nav-ref";
import { CLOCK_TICK_MS, tickClock } from "../utils/clock";
import { runAppCommand } from "./app-commands";
import type { AppContentProps } from "./app-types";
import { useCommandBar } from "./command-bar";
import { useDashboardController } from "./dashboard-controller";
import { deferredCleanup } from "./deferred-cleanup";
import { useDialogHost } from "./dialogs";
import { useGraphController } from "./graph-controller";
import { createSetupOpen, useGuidedSetupController } from "./guided-setup-controller";
import { AppLayout } from "./layout";
import { useMessageCenter } from "./messages";
import { useProviderHost } from "./providers";
import { useRepoSession } from "./repo-session";
import { useRepoSettings } from "./repo-settings";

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
  /** Counts the repositories opened: a reload or fetch begun before a switch ends quietly, also back in its repository. */
  let repoVisit = 0;
  createComputed(() => {
    activeRepoPath();
    repoVisit++;
  });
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
  const setupOpen = createSetupOpen(props.startupMode.kind === "setup");
  const settings = useRepoSettings({
    repoPath: activeRepoPath,
    holdBackfill: setupOpen.holdsBackfill,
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
      if (!opened && url) {
        const copied = await copyText(url);
        messages.setGitNotice({
          kind: "warning",
          title: "No browser opened",
          message: copied ? `The address is copied. ${url}` : url,
        });
      }
      return opened;
    },
  };
  const screenPorts = { ...ports, system };

  const guidedSetup = useGuidedSetupController({
    open: setupOpen,
    ports,
    modules: providerModules,
    settings,
    state,
    actions,
    themeState,
    repoPath: activeRepoPath,
    closeDialog: () => dialogs.setDialog(null),
    // Its Save wrote the settings: they are read again, and the graph (Page size, Show all branches, Snyk's tips).
    reloadAll: () => void readAgain(),
  });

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
      // The details of the repository left: their focus would keep the graph's keys, and Enter would act on them.
      actions.detailFor("graph").setDetailFocused(false);
      actions.detailFor("dashboard").setDetailFocused(false);
      detailNavRef.activateCurrentItem = () => false;
      detailNavRef.itemCount = 0;
    },
    onNewRepository: () => setupOpen.showFirstRun(),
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
    readSeen: ports.dashboard.readSeen,
    writeSeen: ports.dashboard.writeSeen,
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

  /**
   * The graph read again, and only the graph: what a changed Page size or Show all branches needs. The selected commit
   * stays selected when the new graph has it. A failure shows as Git's banner, as a failed load does.
   */
  const reloadGraph = () =>
    graph.loadData(undefined, state.selectedCommit()?.hash, false, true).catch(error => {
      actions.setError(bannerOrFallback(error, BANNER.git.logFailed, "Git"));
    });
  /** The settings and the graph read again. */
  const readAgain = () => {
    // Their tips may have moved outside codepulse: Snyk scans none until Git's read replaces them.
    actions.setBranches(state.branches().map(branch => ({ ...branch, restored: true as const })));
    settings.reload();
    return reloadGraph();
  };
  /**
   * `:reload`: the settings and the graph read again, and each provider does what it does on a reload (Snyk rescans
   * stale tips, which spends its quota) and fetches again, also when the graph couldn't be read.
   */
  const handleReloadAll = async () => {
    const visit = repoVisit;
    try {
      await readAgain();
    } finally {
      // Another repository opened, or the app closed, while Git read: its providers are not this reload's.
      if (!disposed && repoVisit === visit) {
        providers.reloaded();
        await providers.refreshActive();
      }
    }
  };
  const fetchAndRefresh = async (mode?: "pull") => {
    const visit = repoVisit;
    if (mode === "pull") messages.setGitNotice(null);
    await graph.handleFetch(mode);
    if (!disposed && repoVisit === visit) await providers.refreshActive();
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
    beforeSelect: (hash, node) => {
      if (!node) reanchorIfOutsideChain(hash);
      commandBar.leave();
    },
    onNodeClick: (hash, anchorBefore) =>
      clickNodeAncestry({ state, actions, setAnchor, clearAnchor }, hash, anchorBefore),
  });

  const handleCommandExecute = (cmd: string) =>
    runAppCommand(cmd, {
      state,
      actions,
      quit,
      dialog: dialogs.dialog,
      setDialog: dialogs.setDialog,
      openCacheScreen: session.openCacheScreen,
      openGuidedSetup: guidedSetup.openFromApp,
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
              <TallCommitBlocksContext.Provider value={settings.tallCommitBlocks}>
                <TooltipSettingsContext.Provider value={{ enabled: settings.tooltips, delay: settings.tooltipDelay }}>
                  <HoverTipHost layer={dialogs.dialog}>
                    <AppLayout
                      baseTheme={themeState.theme}
                      layoutMode={layoutMode}
                      repoPath={activeRepoPath}
                      configInfo={props.configInfo}
                      setup={guidedSetup}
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
                      run={{ reloadGraph, fetchAll: handleFetchAll, pullAll: handlePullAll }}
                      detail={{ navRef: detailNavRef, providerProps: providerDetailProps }}
                    />
                    <SelectionCopy />
                  </HoverTipHost>
                </TooltipSettingsContext.Provider>
              </TallCommitBlocksContext.Provider>
            </AppStateContext.Provider>
          </ThemeContext.Provider>
        </GraphColumnsContext.Provider>
      </ProviderModulesContext.Provider>
    </PortsContext.Provider>
  );
}
