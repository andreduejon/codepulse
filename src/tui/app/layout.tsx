/**
 * The app's screens as the terminal draws them: too small, setup, the project selector, the cache screen, and the main
 * screen (graph or Dashboard, command bar and footer on the left, their details on the right, dialogs over it). It only
 * draws: the root (app-content.tsx) builds the controllers it shows and hands them over.
 */

import { useRenderer } from "@opentui/solid";
import { type Accessor, type JSX, onCleanup, Show } from "solid-js";
import type { ConfigInfo } from "../../core/settings/config";
import CacheScreen from "../components/cache-screen";
import CommandBar from "../components/command-bar";
import { DashboardDetail } from "../components/dashboard-detail";
import { DashboardView } from "../components/dashboard-view";
import DetailPanel, { type DetailPanelProps } from "../components/detail-panel";
import ErrorScreen from "../components/error-screen";
import Footer from "../components/footer";
import GraphView from "../components/graph";
import { ColumnHeader } from "../components/graph-header";
import GuidedSetup from "../components/guided-setup/guided-setup";
import type { CopySource, GuidedSetupValues, SetupProvider } from "../components/guided-setup/model";
import MessageBox from "../components/message-box";
import ProjectSelector from "../components/project-selector";
import {
  DETAIL_PANEL_MIN_WIDTH,
  DETAIL_PANEL_WIDTH_FRACTION,
  isBasicLayout,
  MIN_TERMINAL_HEIGHT,
  MIN_TERMINAL_WIDTH,
  PANEL_PADDING_X,
} from "../constants";
import { useAppState } from "../context/state";
import type { Theme } from "../context/theme";
import { openGraphDetails } from "../hooks/handle-graph-keys";
import { useTerminalDimensions } from "../hooks/use-terminal-dimensions";
import type { RefOpens } from "../providers/module";
import type { PreferenceChoices, RepositoryPreferences } from "../settings/repository-preferences";
import type { DetailNavRef } from "../types/detail-nav-ref";
import type { RepoSettings } from "../types/repo-settings";
import type { useCommandBar } from "./command-bar";
import type { useDashboardController } from "./dashboard-controller";
import { DialogLayer } from "./dialog-layer";
import type { DialogHost, LayoutMode } from "./dialogs";
import type { useGraphController } from "./graph-controller";
import type { useMessageCenter } from "./messages";
import type { ProviderHost } from "./providers";
import type { RepoSession } from "./repo-session";

/** The side panel's width as the layout takes it: the fraction the graph's width budget counts with. */
const DETAIL_PANEL_WIDTH = `${DETAIL_PANEL_WIDTH_FRACTION * 100}%` as const;

export interface AppLayoutProps {
  /** The theme without the provider view's accent, for the screen's backgrounds. */
  baseTheme: Accessor<Theme>;
  layoutMode: Accessor<LayoutMode>;
  repoPath: Accessor<string>;
  configInfo?: ConfigInfo;
  /** The guided setup: open (and whether by itself, on a repository without settings), or null. */
  setup: {
    open: Accessor<{ firstRun: boolean } | null>;
    /** Menu → Repository → Preferences as they are now. */
    preferences: () => RepositoryPreferences;
    /** The themes, and every view by name. */
    choices: () => PreferenceChoices;
    /** The providers, as the setup offers them. */
    providers: () => readonly SetupProvider[];
    /** The other repositories, as Copy from offers them. */
    sources: () => readonly CopySource[];
    openFromApp: () => void;
    /** Shows a theme while the cursor is on it, without saving it. */
    previewTheme: (id: string) => void;
    onSave: (values: GuidedSetupValues) => boolean;
    onClose: () => void;
  };
  session: RepoSession;
  cacheScreenVisible: Accessor<boolean>;
  settings: RepoSettings;
  providers: ProviderHost;
  dialogs: DialogHost;
  messages: ReturnType<typeof useMessageCenter>;
  commandBar: ReturnType<typeof useCommandBar>;
  graph: ReturnType<typeof useGraphController>;
  dashboard: ReturnType<typeof useDashboardController>;
  /** The footer's Enter and Esc: the same as the keys. */
  keys: { onEnter: () => void; onEscape: () => void };
  /** For the Menu: the graph read again (a changed Page size or Show all branches), fetch and pull. */
  run: { reloadGraph: () => Promise<void>; fetchAll: () => Promise<void>; pullAll: () => Promise<void> };
  detail: {
    navRef: DetailNavRef;
    /** Provider data and dialogs for the detail panel and the compact detail dialog. */
    providerProps: Pick<DetailPanelProps, "memory" | "providers" | "tabNotice" | "onDismissTabNotice">;
  };
}

export function AppLayout(props: Readonly<AppLayoutProps>) {
  const { state, actions } = useAppState();
  const dimensions = useTerminalDimensions();
  /** The mouse works on the graph, the dashboard and their panels while no dialog covers them. */
  const mouseEnabled = () => props.dialogs.dialog() == null;
  /** The selected commit's details, as Enter: focused beside the graph, or the dialog in the compact layout. */
  const openDetails = () =>
    openGraphDetails({
      state,
      actions,
      layoutMode: props.layoutMode,
      setDialog: props.dialogs.setDialog,
      detailNavRef: props.detail.navRef,
    });
  /**
   * A double click on a graph row: its details; a click on a badge or column that opens something (a pull request, a
   * namespace, the stashes, a provider's counts), on its tab with the cursor on its entry, as a Dashboard event's jump opens it (a new target each time: it
   * lands on it again after the cursor moved), else on the tab's first row.
   */
  const openRow = (_index: number, opens?: RefOpens) => {
    const sha = state.selectedCommit()?.hash;
    if (opens && sha) {
      if (opens.entry) actions.setGraphDetailTarget({ sha, entry: opens.entry });
      actions.detailFor("graph").setDetailActiveTab(opens.tab);
    }
    openDetails();
  };
  const dashboard = () => props.dashboard.dashboard;
  const display = () => props.settings.display();

  const tooSmall = () => (
    <TakesTheKeys>
      <ErrorScreen
        error={`Terminal too small (${dimensions().width}×${dimensions().height})\nResize to at least ${MIN_TERMINAL_WIDTH} columns and ${MIN_TERMINAL_HEIGHT} rows.`}
      />
    </TakesTheKeys>
  );

  return (
    // The guided setup stays while the terminal is too small, under the screen saying so: what it holds isn't lost.
    <Show
      when={!props.setup.open()}
      fallback={
        <box width="100%" height="100%">
          <GuidedSetup
            repoPath={props.repoPath()}
            remoteUrl={state.remoteUrl()}
            knownRepos={props.session.knownRepos()}
            saved={props.settings.display()}
            preferences={props.setup.preferences()}
            themes={props.setup.choices().themes}
            views={props.setup.choices().startViews}
            providers={props.setup.providers()}
            sources={props.setup.sources()}
            dashboard={props.settings.dashboard()}
            previewTheme={props.setup.previewTheme}
            firstRun={props.setup.open()?.firstRun ?? false}
            onSave={props.setup.onSave}
            onClose={props.setup.onClose}
          />
          <Show when={props.layoutMode() === "too-small"}>
            <box position="absolute" left={0} top={0} width="100%" height="100%" zIndex={10}>
              {tooSmall()}
            </box>
          </Show>
        </box>
      }
    >
      {/* Everything stays while the terminal is too small, under the screen saying so: a dialog's draft, the
          selector's path, the cache screen's cursor aren't lost to a moment's resize. */}
      <box width="100%" height="100%">
        <Show
          when={!props.session.selectorVisible() && !props.cacheScreenVisible()}
          fallback={
            <Show
              when={props.cacheScreenVisible()}
              fallback={
                <ProjectSelector
                  knownRepos={props.session.knownRepos()}
                  currentRepo={props.repoPath()}
                  onSelectRepo={props.session.switchTo}
                  onCancel={() => props.session.setSelectorVisible(false)}
                />
              }
            >
              <CacheScreen
                currentRepo={props.repoPath()}
                onEvict={props.session.evictCache}
                onClose={props.session.closeCacheScreen}
              />
            </Show>
          }
        >
          <box flexDirection="column" width="100%" height="100%" backgroundColor={props.baseTheme().background}>
            {/* Main content area */}
            <box flexDirection="row" flexGrow={1}>
              {/* Left panel - graph + search + footer, all on grey background */}
              <box
                flexDirection="column"
                flexGrow={1}
                flexShrink={1}
                backgroundColor={props.baseTheme().backgroundPanel}
                paddingX={PANEL_PADDING_X}
              >
                <Show when={props.dashboard.dashboardShown()}>
                  <box flexDirection="column" flexGrow={1} paddingBottom={1}>
                    <DashboardView
                      dashboard={dashboard()}
                      mouseEnabled={mouseEnabled}
                      onRowClick={() => actions.setDetailFocused(false)}
                      onRowOpen={props.dashboard.activateDashboard}
                      onShowIn={props.dashboard.showSelectedInGraph}
                      onBranchClick={props.dashboard.openSelectedInfo}
                      branchLane={name => state.graphRows().find(row => row.branchName === name)?.nodeColor ?? null}
                      staleEventTip={props.providers.staleEventTip}
                    />
                  </box>
                </Show>
                {/* Graph area: kept behind the dashboard, so it comes back where it was */}
                <box flexDirection="column" flexGrow={1} paddingBottom={1} visible={!props.dashboard.dashboardShown()}>
                  {/* Sticky column headers - above scrollbox */}
                  <ColumnHeader
                    mouseEnabled={mouseEnabled}
                    onFocus={() => {
                      props.commandBar.leave();
                      actions.setDetailFocused(false);
                    }}
                  />

                  <GraphView
                    mouseEnabled={mouseEnabled}
                    onSelectRow={props.graph.selectRow}
                    onClickNode={props.graph.clickNode}
                    onOpenRow={openRow}
                    onLoadMore={props.graph.loadMoreData}
                    onReadAhead={props.graph.readAhead}
                    scrollboxRef={props.graph.setGraphScrollbox}
                    suppressAutoScroll={() => props.session.pendingGraphScrollTop() != null}
                  />
                </box>

                <box flexDirection="column" flexShrink={0} width="100%">
                  <Show when={props.messages.screenMessage()}>
                    {msg => (
                      <box flexDirection="column" width="100%" flexShrink={0}>
                        <MessageBox
                          kind={msg().kind}
                          source={msg().source}
                          title={msg().title}
                          message={msg().message}
                          detail={msg().detail}
                          onDismiss={props.messages.clearScreenMessage}
                          mouseEnabled={mouseEnabled()}
                        />
                        <box height={1} />
                      </box>
                    )}
                  </Show>

                  {/* Command bar section */}
                  <CommandBar
                    basic={() => isBasicLayout(dimensions())}
                    opened={props.commandBar.barOpened}
                    onToggleOpened={props.commandBar.toggleBar}
                    onSelectMode={props.commandBar.selectMode}
                    onSelectProject={props.session.switchTo}
                    mouseEnabled={mouseEnabled}
                    commandBarMode={props.commandBar.commandBarMode}
                    commandBarValue={props.commandBar.commandBarValue}
                    searchInputValue={props.commandBar.searchInputValue}
                    searchFocused={props.commandBar.searchFocused}
                    onInput={props.commandBar.onInput}
                    detailFocused={state.detailFocused}
                    knownRepos={props.session.knownRepos()}
                    currentRepo={props.repoPath()}
                    currentGroup={display().group}
                    currentAppName={display().appName}
                    dashboard={dashboard()}
                  />

                  {/* Footer - hotkey hints, 1 char gap above, right-aligned. The basic layout has none: its rows go to the
                      graph. */}
                  <Show when={!isBasicLayout(dimensions())}>
                    <box height={1} />
                    <Footer
                      onConfirm={props.keys.onEnter}
                      onClose={props.keys.onEscape}
                      mouseEnabled={mouseEnabled()}
                      onOpenDetails={() => {
                        if (mouseEnabled()) openDetails();
                      }}
                      commandBarMode={props.commandBar.commandBarMode}
                      filterActive={!!state.highlightSet() || !!state.viewingBranch()}
                      compact={props.layoutMode() === "compact"}
                      covered={props.dialogs.dialog() !== null}
                      dashboard={dashboard()}
                      onDashboardRefresh={props.dashboard.refreshDashboard}
                    />
                  </Show>
                </box>
              </box>

              {/* Dashboard details - right, like the commit details beside the graph */}
              <Show when={props.layoutMode() === "normal" && props.dashboard.dashboardShown()}>
                <box
                  flexDirection="column"
                  width={DETAIL_PANEL_WIDTH}
                  minWidth={DETAIL_PANEL_MIN_WIDTH}
                  flexShrink={0}
                  paddingX={PANEL_PADDING_X}
                  paddingBottom={1}
                >
                  <DashboardDetail
                    event={props.dashboard.panelEvent}
                    appName={props.dashboard.dashboardAppName}
                    onShowInGraph={props.dashboard.showSelectedInGraph}
                    mouseEnabled={mouseEnabled}
                    scrollboxRef={element => {
                      props.dashboard.setDetailScrollbox(element);
                    }}
                    {...props.dashboard.dashboardTabProps()}
                  />
                </box>
              </Show>
              {/* Detail panel - right, hidden in compact/too-small mode */}
              <Show when={props.layoutMode() === "normal" && !props.dashboard.dashboardShown()}>
                <box
                  flexDirection="column"
                  width={DETAIL_PANEL_WIDTH}
                  minWidth={DETAIL_PANEL_MIN_WIDTH}
                  flexShrink={0}
                  paddingX={PANEL_PADDING_X}
                  paddingBottom={1}
                >
                  <DetailPanel
                    mouseEnabled={mouseEnabled()}
                    onMouseFocus={() => {
                      props.commandBar.leave();
                      actions.setDetailFocused(true);
                    }}
                    scrollboxRef={props.graph.setDetailScrollbox}
                    navRef={props.detail.navRef}
                    searchFocused={props.commandBar.searchFocused()}
                    onJumpToCommit={props.graph.jumpToCommit}
                    onOpenDiff={props.dialogs.openDiff}
                    {...props.detail.providerProps}
                  />
                </box>
              </Show>
            </box>

            <DialogLayer
              dialogs={props.dialogs}
              settings={props.settings}
              dashboard={props.dashboard}
              repoPath={props.repoPath}
              configInfo={props.configInfo}
              menu={{
                onReload: () => void props.run.reloadGraph(),
                onFetch: () => void props.run.fetchAll(),
                onPull: () => void props.run.pullAll(),
                onOpenCache: props.session.openCacheScreen,
                onGuidedSetup: props.setup.openFromApp,
                onViewBranch: props.graph.viewBranch,
                onSwitchRepo: () => {
                  props.dialogs.setDialog(null);
                  props.session.setSelectorVisible(true);
                },
              }}
              details={{
                navRef: props.detail.navRef,
                setScrollbox: props.graph.setDetailScrollbox,
                searchFocused: props.commandBar.searchFocused,
                onJumpToCommit: props.graph.jumpToCommit,
                providerProps: props.detail.providerProps,
                message: props.messages.screenMessage,
                onDismissMessage: props.messages.clearScreenMessage,
              }}
            />
          </box>
        </Show>
        <Show when={props.layoutMode() === "too-small"}>
          <box position="absolute" left={0} top={0} width="100%" height="100%" zIndex={10}>
            {tooSmall()}
          </box>
        </Show>
      </box>
    </Show>
  );
}

/**
 * A screen over what stays beneath it (the terminal too small): the input focused there (a draft being edited) gets no
 * keys while it shows, and has them again after.
 */
function TakesTheKeys(props: Readonly<{ children: JSX.Element }>) {
  const renderer = useRenderer();
  const beneath = renderer.currentFocusedRenderable;
  beneath?.blur();
  onCleanup(() => {
    if (beneath && !beneath.isDestroyed && !renderer.currentFocusedRenderable) beneath.focus();
  });
  return props.children;
}
