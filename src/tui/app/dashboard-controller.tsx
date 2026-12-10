import { KeyEvent, parseKeypress, type ScrollBoxRenderable } from "@opentui/core";
import { type Accessor, batch, createEffect, createMemo, createSignal, Show, untrack } from "solid-js";
import type { DashboardEvent } from "../../core/dashboard/events";
import type { CommitInfo, ReadOptions } from "../../core/dashboard/load";
import type { EventSource, ProviderView } from "../../core/provider-model";
import { DashboardCommitFields, type DashboardDetailTab } from "../components/dashboard-detail";
import CommitDetailView from "../components/detail";
import type { createDetailMemory } from "../components/detail-memory";
import { ProviderTab } from "../components/detail-provider-tabs";
import { createDetailNavRef, type DetailNavRef } from "../components/detail-types";
import type { UIMessage } from "../components/message-box";
import type { AppActions, AppState, DetailTab } from "../context/state";
import type { Theme } from "../context/theme";
import { markLegend } from "../dashboard/legend";
import { type DashboardApp, useDashboard } from "../dashboard/use-dashboard";
import { handleDetailKey } from "../hooks/handle-detail-keys";
import { openGraphDetails } from "../hooks/handle-graph-keys";
import { providerColors } from "../providers/colors";
import type { AnyProviderModule } from "../providers/module";
import { repoDisplayName } from "../utils/group-repos";
import { scheduleScrollIntoView, scrollElementIntoView } from "../utils/scroll";
import type { DialogHost, LayoutMode } from "./dialogs";
import type { ProviderHost } from "./providers";
import type { RepoSettings } from "./repo-settings";

export function useDashboardController(opts: {
  state: AppState;
  actions: AppActions;
  repoPath: Accessor<string>;
  loadEvents: (app: string, options: ReadOptions) => Promise<DashboardEvent[]>;
  onCacheWrite: (listener: (repoPath: string) => void) => () => void;
  openUrl: (url: string | undefined) => void;
  settings: RepoSettings;
  providers: ProviderHost;
  modules: readonly AnyProviderModule[];
  dialogs: Pick<DialogHost, "dialog" | "setDialog" | "openDiff">;
  layoutMode: Accessor<LayoutMode>;
  graphNavRef: DetailNavRef;
  detailMemory: ReturnType<typeof createDetailMemory>;
  theme: Accessor<Theme>;
  switchTo: (path: string) => void;
  setGitNotice: (message: UIMessage | null) => void;
  closeSearch: () => void;
}) {
  const { state, actions, layoutMode, providers } = opts;
  const { dialog, setDialog } = opts.dialogs;
  const detail = state.detailFor("dashboard");
  const setDetail = actions.detailFor("dashboard");
  const detailNavRef = createDetailNavRef();

  const dashboardApp = createMemo(
    (): DashboardApp => ({
      path: opts.repoPath(),
      name: repoDisplayName({ path: opts.repoPath(), ...opts.settings.display() }),
    }),
  );
  const dashboardShown = () => state.activeProviderView() === "dashboard";
  const heldDashboardEvents = createMemo(() => (dashboardShown() ? providers.heldEvents(opts.repoPath()) : []));
  const dashboardSources = createMemo(() => {
    state.providers.getVersion();
    return new Set(state.providers.getEnabledViews().filter((v): v is EventSource => v !== "dashboard"));
  });
  const dashboard = useDashboard({
    app: dashboardApp,
    active: dashboardShown,
    live: heldDashboardEvents,
    shownSources: dashboardSources,
    sourceName: source => state.providers.set.displayName(source),
    settings: opts.settings.dashboard,
    onSettingsChange: opts.settings.saveDashboard,
    changes: () => state.graphRows(),
    load: opts.loadEvents,
    onCacheWrite: opts.onCacheWrite,
  });

  createEffect(() => {
    const event = dashboard.selected();
    if (dashboardShown() && event) providers.dashboardSelected(event);
  });
  createEffect(() => {
    if (!dashboardShown() && untrack(dialog) === "dashboard-event") setDialog(null);
    untrack(opts.closeSearch);
  });
  let dashboardDialogScrollbox: ScrollBoxRenderable | undefined;
  let dashboardDetailScrollbox: ScrollBoxRenderable | undefined;

  const [pendingGraphJump, setPendingGraphJump] = createSignal<{
    sha: string;
    view: ProviderView;
    tab?: string;
    entry?: string;
  } | null>(null);

  const showInGraph = (event: DashboardEvent) => {
    if (event.app !== opts.repoPath()) opts.switchTo(event.app);
    const tab = event.tab ?? state.providers.set.detailTab(event.source)?.id;
    setPendingGraphJump({
      sha: event.sha,
      view: event.source,
      ...(tab ? { tab } : {}),
      ...(event.entry ? { entry: event.entry } : {}),
    });
  };

  createEffect(() => {
    const jump = pendingGraphJump();
    if (!jump || state.loading()) return;
    const rows = state.graphRows();
    if (rows.length === 0) return;
    const index = rows.findIndex(row => row.commit.hash === jump.sha);
    if (index < 0) {
      setPendingGraphJump(null);
      opts.setGitNotice({
        kind: "info",
        source: "Dashboard",
        title: `${jump.sha.slice(0, 7)} is not in the graph`,
        message: "It is older than the graph's loaded history, or outside its branch filter.",
      });
      return;
    }
    batch(() => {
      setPendingGraphJump(null);
      opts.graphNavRef.pendingTab = jump.tab;
      actions.setGraphDetailTarget(jump.entry ? { sha: jump.sha, entry: jump.entry } : null);
      actions.setActiveProviderView(state.providers.getEnabledViews().includes(jump.view) ? jump.view : "git");
      actions.setCursorIndex(index);
      actions.setScrollTargetIndex(index);
    });
    untrack(() => openGraphDetails({ state, actions, layoutMode, setDialog, detailNavRef: opts.graphNavRef }));
  });

  const dashboardTabsFor = (event: DashboardEvent | null): DashboardDetailTab[] => {
    if (!event) return [];
    const own = state.providers.set.tabsOf(event.source).flatMap(tab => {
      const label = providers.details.label(tab.id, event.sha);
      return label === null ? [] : [{ ...tab, label: label ?? tab.label }];
    });
    return [...own, { id: "info", label: "Info" }];
  };
  const firstTabOf = (event: DashboardEvent | null): DetailTab | null => {
    const tabs = dashboardTabsFor(event);
    return tabs.find(tab => tab.id === event?.tab)?.id ?? tabs[0]?.id ?? null;
  };
  const dashboardActiveTab = (): DetailTab | null => {
    const tabs = dashboardTabsFor(dashboard.selected());
    const chosen = detail.detailActiveTab();
    return tabs.some(tab => tab.id === chosen) ? chosen : firstTabOf(dashboard.selected());
  };
  const focusDashboardTab = (tab: DetailTab | null = dashboardActiveTab()) => {
    if (!tab) return false;
    batch(() => {
      setDetail.setDetailCursorAction(null);
      setDetail.setDetailActiveTab(tab);
      setDetail.setDetailCursorIndex(0);
      setDetail.setDetailFocused(true);
    });
    return true;
  };

  // Mutable ref preserves current event identity across re-reads and view switches (AGENTS.md rule 3).
  const shownEvent = { key: null as string | null };
  createEffect(() => {
    const id = dashboard.selected()?.id ?? null;
    if (!dashboardShown() || id === null || id === shownEvent.key) return;
    shownEvent.key = id;
    untrack(() => {
      batch(() => {
        setDetail.setDetailCursorAction(null);
        setDetail.setDetailActiveTab(firstTabOf(dashboard.selected()) ?? "info");
        setDetail.setDetailCursorIndex(0);
        if (dialog() !== "dashboard-event") setDetail.setDetailFocused(false);
      });
    });
  });

  const openSelectedInfo = () => {
    const event = dashboard.selected();
    if (!event) return;
    shownEvent.key = event.id;
    if (layoutMode() === "compact") setDialog("dashboard-event");
    focusDashboardTab("info");
  };

  const [dismissedNotices, setDismissedNotices] = createSignal<ReadonlySet<string>>(new Set());
  const dashboardNotice = () => {
    const event = dashboard.selected();
    const tab = dashboardActiveTab();
    const notice = event && tab && tab !== "info" ? providers.tabNotice(event.source, event.sha, tab) : null;
    return notice && !dismissedNotices().has(notice.key) ? notice : null;
  };
  const dismissDashboardNotice = () => {
    const notice = dashboardShown() ? dashboardNotice() : null;
    if (notice) setDismissedNotices(keys => new Set([...keys, notice.key]));
  };

  detailNavRef.scrollToCursor = () =>
    scheduleScrollIntoView(detailNavRef, () => {
      const scrollbox = dialog() === "dashboard-event" ? dashboardDialogScrollbox : dashboardDetailScrollbox;
      const row = detailNavRef.itemRefs[detail.detailCursorIndex()];
      return !!scrollbox && !!row && scrollElementIntoView(scrollbox, row, 1);
    });

  const DashboardInfoTab = (infoProps: { event: DashboardEvent; info: Accessor<CommitInfo | null> }) => {
    const row = () => state.graphRows().find(gr => gr.commit.hash === infoProps.event.sha) ?? null;
    return (
      <Show when={row()} fallback={<DashboardCommitFields event={infoProps.event} commit={infoProps.info()} />}>
        {graphRow => (
          <CommitDetailView
            commit={() => graphRow().commit}
            row={graphRow}
            detail={() => ({ ...graphRow().commit, body: infoProps.info()?.body ?? graphRow().commit.body, files: [] })}
            navRef={detailNavRef}
            memory={opts.detailMemory}
            mouseEnabled={dialog() == null || dialog() === "dashboard-event"}
            onMouseFocus={() => focusDashboardTab("info")}
            onJumpToCommit={hash => setPendingGraphJump({ sha: hash, view: "git" })}
          />
        )}
      </Show>
    );
  };

  const dashboardTabProps = () => ({
    tabs: () => dashboardTabsFor(dashboard.selected()),
    activeTab: dashboardActiveTab,
    focused: () => detail.detailFocused(),
    onSelectTab: (tab: DetailTab) => focusDashboardTab(tab),
    onMouseFocus: () => focusDashboardTab(),
    legend: () => {
      const event = dashboard.selected();
      const tab = dashboardActiveTab();
      return !event || !tab
        ? event
          ? markLegend(event.source, opts.modules)
          : null
        : providers.details.legend(tab, event.sha);
    },
    notice: dashboardNotice,
    onDismissNotice: dismissDashboardNotice,
    renderTab: (event: DashboardEvent, tab: DetailTab, info: Accessor<CommitInfo | null>) =>
      tab === "info" ? (
        <DashboardInfoTab event={event} info={info} />
      ) : (
        <ProviderTab
          tab={tab}
          sha={event.sha}
          providers={providers.details}
          navRef={detailNavRef}
          mouseEnabled={dialog() == null || dialog() === "dashboard-event"}
          onMouseFocus={() => focusDashboardTab(tab)}
          memory={opts.detailMemory}
          target={event.entry}
          targetColor={providerColors(opts.theme(), "dashboard", opts.modules).bg}
          onOpenDiff={opts.dialogs.openDiff}
        />
      ),
  });

  const refreshDashboard = () => {
    void dashboard.reload();
    void providers.refreshActive();
  };
  const handleDashboardTabKey = (event: KeyEvent) =>
    handleDetailKey(event, {
      state,
      actions,
      dialog: () => (dialog() === "dashboard-event" ? "detail" : dialog()),
      getDetailScrollboxRef: () =>
        dialog() === "dashboard-event" ? dashboardDialogScrollbox : dashboardDetailScrollbox,
      detailNavRef,
      tabs: () => dashboardTabsFor(dashboard.selected()).map(tab => tab.id),
    });
  const activateDashboard = () => {
    const event = dashboard.activate();
    if (!event) return;
    if (layoutMode() === "compact") {
      setDialog("dashboard-event");
      focusDashboardTab();
    } else showInGraph(event);
  };
  const showSelectedInGraph = () => {
    const event = dashboard.selected();
    setDetail.setDetailFocused(false);
    setDialog(null);
    if (event) showInGraph(event);
  };
  const openSelectedEvent = () => {
    const url = dashboard.selected()?.url;
    if (url) opts.openUrl(url);
  };
  const dashboardRowOpens = () => detail.detailFocused() && detail.detailCursorShortcut()?.key === "o";
  const openFromDashboardDialog = () => {
    if (!dashboardRowOpens()) return openSelectedEvent();
    const key = parseKeypress("o");
    if (key) handleDashboardTabKey(new KeyEvent(key));
  };

  const handleDashboardDialogKey = (event: KeyEvent) => {
    if (event.name === "o" && !dashboardRowOpens()) {
      event.preventDefault();
      openSelectedEvent();
      return;
    }
    if (event.name === "s" && dashboardActiveTab()) {
      event.preventDefault();
      showSelectedInGraph();
      return;
    }
    if (detail.detailFocused() && dashboardActiveTab()) {
      handleDashboardTabKey(event);
      return;
    }
    switch (event.name) {
      case "return":
      case "enter":
        showSelectedInGraph();
        break;
      case "o":
        openSelectedEvent();
        break;
      case "down":
      case "j":
      case "up":
      case "k":
        dashboardDialogScrollbox?.scrollBy(
          (event.name === "down" || event.name === "j" ? 1 : -1) * (event.shift ? 10 : 1),
          "absolute",
        );
        break;
      case "pagedown":
      case "pageup":
        dashboardDialogScrollbox?.scrollBy(event.name === "pagedown" ? 1 : -1, "viewport");
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const handleDashboardKey = (event: KeyEvent) => {
    if (dialog() === "dashboard-event") {
      handleDashboardDialogKey(event);
      return;
    }
    if (detail.detailFocused() && layoutMode() === "normal") {
      handleDashboardTabKey(event);
      return;
    }
    const step = event.shift ? 10 : 1;
    switch (event.name) {
      case "right":
      case "l":
        if (layoutMode() === "normal") focusDashboardTab();
        break;
      case "down":
      case "j":
        dashboard.move(step);
        break;
      case "up":
      case "k":
        dashboard.move(-step);
        break;
      case "pagedown":
        dashboard.move(10);
        break;
      case "pageup":
        dashboard.move(-10);
        break;
      case "g":
        dashboard.moveToEnd(event.shift ? "last" : "first");
        break;
      case "home":
        dashboard.moveToEnd("first");
        break;
      case "end":
        dashboard.moveToEnd("last");
        break;
      case "return":
      case "enter":
        activateDashboard();
        break;
      case "r":
        refreshDashboard();
        break;
      case "p":
        dashboard.nextMode();
        break;
      case "o":
        if (!dashboard.selected()?.url) return;
        openSelectedEvent();
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  return {
    dashboard,
    dashboardShown,
    dashboardAppName: () => dashboardApp().name,
    showSelectedInGraph,
    openSelectedInfo,
    activateDashboard,
    dashboardTabProps,
    dismissDashboardNotice,
    refreshDashboard,
    handleDashboardKey,
    dashboardNavRef: detailNavRef,
    openFromDashboardDialog,
    dashboardRowOpens,
    setDialogScrollbox: (el: ScrollBoxRenderable) => {
      dashboardDialogScrollbox = el;
    },
    setDetailScrollbox: (el: ScrollBoxRenderable) => {
      dashboardDetailScrollbox = el;
    },
  };
}

export type DashboardController = ReturnType<typeof useDashboardController>;
