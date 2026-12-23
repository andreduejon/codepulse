/**
 * The Dashboard beyond its list: what it reads (cached and held events, the providers turned on), the selected
 * event's details (its provider's tabs and Info, in the side panel or the compact dialog), its keys in both layouts,
 * `r`, and showing an event's commit in its provider's view.
 */
import { KeyEvent, parseKeypress, type ScrollBoxRenderable } from "@opentui/core";
import { type Accessor, batch, createEffect, createMemo, createSignal, onCleanup, Show, untrack } from "solid-js";
import { type DashboardEvent, type DashboardSeen, seenOnLeaving } from "../../core/dashboard/events";
import type { CommitInfo, ReadOptions } from "../../core/dashboard/load";
import { DETAIL_DEBOUNCE_MS } from "../../core/git/commit-detail";
import type { EventSource, ProviderView } from "../../core/provider-model";
import { DashboardCommitFields, type DashboardDetailTab } from "../components/dashboard-detail";
import CommitDetailView from "../components/detail";
import { ProviderTab } from "../components/detail-provider-tabs";
import type { UIMessage } from "../components/message-box";
import type { AppActions, AppState, DetailTab } from "../context/state";
import type { Theme } from "../context/theme";
import { markLegend } from "../dashboard/legend";
import { type DashboardApp, useDashboard } from "../dashboard/use-dashboard";
import type { createDetailMemory } from "../hooks/detail-memory";
import { handleDetailKey } from "../hooks/handle-detail-keys";
import { openGraphDetails } from "../hooks/handle-graph-keys";
import { providerColors } from "../providers/colors";
import type { AnyProviderModule } from "../providers/module";
import { createDetailNavRef, type DetailNavRef } from "../types/detail-nav-ref";
import type { RepoSettings } from "../types/repo-settings";
import { repoDisplayName } from "../utils/group-repos";
import { scheduleScrollIntoView, scrollElementIntoView } from "../utils/scroll";
import type { DialogHost, LayoutMode } from "./dialogs";
import type { ProviderHost } from "./providers";

export function useDashboardController(opts: {
  state: AppState;
  actions: AppActions;
  repoPath: Accessor<string>;
  /** Reads an app's Dashboard events (the root gives the app's Git and the provider caches). */
  loadEvents: (app: string, options: ReadOptions) => Promise<DashboardEvent[]>;
  /** When an app's Dashboard was last left, and saving it: the "since you last looked" line. */
  readSeen: (app: string) => DashboardSeen | null;
  writeSeen: (app: string, seen: DashboardSeen) => void;
  /** Calls back after each provider write to the caches; returns the function that stops it. */
  onCacheWrite: (listener: (repoPath: string) => void) => () => void;
  /** Opens an event's page in the browser. */
  openUrl: (url: string | undefined) => void;
  settings: RepoSettings;
  providers: ProviderHost;
  /** Each provider's terminal module: its colors and its events' legend. */
  modules: readonly AnyProviderModule[];
  dialogs: Pick<DialogHost, "dialog" | "setDialog" | "openDiff">;
  layoutMode: Accessor<LayoutMode>;
  /** The graph's details: "Show in provider" opens them on the event's commit. */
  graphNavRef: DetailNavRef;
  detailMemory: ReturnType<typeof createDetailMemory>;
  theme: Accessor<Theme>;
  /** Opens another repository (an event of another app). */
  switchTo: (path: string) => void;
  setGitNotice: (message: UIMessage | null) => void;
  /** Closes the search bar and path input as the view changes: on the Dashboard, the search bar filters its events. */
  closeSearch: () => void;
}) {
  const { state, actions, layoutMode, providers } = opts;
  const { dialog, setDialog } = opts.dialogs;
  /** The Dashboard's own details: cursor, tab and focus, apart from the graph's. */
  const detail = state.detailFor("dashboard");
  const setDetail = actions.detailFor("dashboard");
  /** The Dashboard's own rows to activate and scroll to: the graph's details never call into them, nor these into it. */
  const detailNavRef = createDetailNavRef();

  /** The open repository: another app of its group is a click on its badge away. */
  const dashboardApp = createMemo(
    (): DashboardApp => ({
      path: opts.repoPath(),
      name: repoDisplayName({ path: opts.repoPath(), ...opts.settings.display() }),
    }),
  );
  const dashboardShown = () => state.activeProviderView() === "dashboard";
  /** What the open app's providers hold now, as dashboard events: a running build is only here, not in a cache. */
  const heldDashboardEvents = createMemo(() => (dashboardShown() ? providers.heldEvents(opts.repoPath()) : []));
  /** The providers turned on: the dashboard leaves out a turned-off one's cached events. */
  const dashboardSources = createMemo(() => {
    state.providers.getVersion();
    return new Set(state.providers.getEnabledViews().filter((v): v is EventSource => v !== "dashboard"));
  });
  /** Where the line goes: when the shown app's Dashboard was last left, and the newest event it showed then. */
  const [seen, setSeen] = createSignal<DashboardSeen | null>(null);
  const dashboard = useDashboard({
    seen,
    app: dashboardApp,
    active: dashboardShown,
    live: heldDashboardEvents,
    shownSources: dashboardSources,
    sourceName: source => state.providers.set.displayName(source),
    settings: opts.settings.dashboard,
    onSettingsChange: next => {
      if (opts.settings.saveDashboard(next)) return;
      opts.setGitNotice({
        kind: "warning",
        source: "Dashboard",
        message: "Mode changed for this session. Settings could not be saved.",
      });
    },
    // The graph read again (a refresh, a fetch, a new commit): its main branch may have moved.
    changes: () => state.graphRows(),
    load: opts.loadEvents,
    onCacheWrite: opts.onCacheWrite,
  });

  /**
   * Read as the Dashboard shows (or shows another app), and saved as it is left: another view, another app, or quitting
   * while it shows. So the line stays put while it shows, also through `:reload`: it follows the path, not the app's
   * object, which a reload makes anew. The events shown (past the filter, the mode and the provider badges) are kept as
   * they change, not read on leaving: by then they may be another app's. Left before the app's events were read, the
   * time saved stays: nothing was seen.
   */
  createEffect(() => {
    if (!dashboardShown()) return;
    const path = opts.repoPath();
    const previous = untrack(() => opts.readSeen(path));
    setSeen(previous);
    let shown: readonly DashboardEvent[] | null = null;
    createEffect(() => {
      const events = dashboard.shownEvents();
      if (dashboard.read()) shown = events;
    });
    onCleanup(() => {
      const next = shown && seenOnLeaving(shown, Date.now(), previous);
      if (next) opts.writeSeen(path, next);
    });
  });

  /**
   * The event the side panel shows: the selected one, at once after a rest. While a key is held (selections closer than
   * `DETAIL_DEBOUNCE_MS`, as the graph's details), only where the cursor stops: a provider's tab is built once, not at
   * each step.
   */
  const [panelEvent, setPanelEvent] = createSignal<DashboardEvent | null>(null);
  let panelTimer: ReturnType<typeof setTimeout> | undefined;
  /** The selected event's id, and when the cursor last stepped from one event to another. */
  let selectedId: string | null = null;
  let lastStep = Number.NEGATIVE_INFINITY;
  /** The selected event in the side panel now: its tab takes the keyboard, or opens on a click. */
  const showSelectedNow = () => {
    clearTimeout(panelTimer);
    setPanelEvent(() => dashboard.selected());
  };
  onCleanup(() => clearTimeout(panelTimer));
  createEffect(() => {
    const event = dashboard.selected();
    // Only a step counts: the first event read, or the same one read again, shows at once.
    const step = !!event && selectedId !== null && event.id !== selectedId;
    selectedId = event?.id ?? null;
    const at = performance.now();
    const moving = step && at - lastStep < DETAIL_DEBOUNCE_MS;
    if (step) lastStep = at;
    if (moving) {
      clearTimeout(panelTimer);
      panelTimer = setTimeout(showSelectedNow, DETAIL_DEBOUNCE_MS);
    } else untrack(showSelectedNow);
  });

  // An event's provider reads what its tab will show, also for a commit the graph doesn't hold (Snyk: the cached scan).
  createEffect(() => {
    const event = panelEvent();
    if (dashboardShown() && event) providers.dashboardSelected(event);
  });
  // The search bar is the graph's or the Dashboard's filter: one half typed closes as the view changes. The compact
  // details dialog leaves with the Dashboard (its details keep their state).
  createEffect(() => {
    if (!dashboardShown() && untrack(dialog) === "dashboard-event") setDialog(null);
    untrack(opts.closeSearch);
  });
  let dashboardDialogScrollbox: ScrollBoxRenderable | undefined;
  let dashboardDetailScrollbox: ScrollBoxRenderable | undefined;

  /** A commit to select once its repository's graph is there, in the view of the provider that showed it. */
  const [pendingGraphJump, setPendingGraphJump] = createSignal<{
    sha: string;
    view: ProviderView;
    tab?: string;
    entry?: string;
  } | null>(null);

  /**
   * The event's commit in its provider's view, with that provider's details open on it, on the event's own tab: the one
   * it names, else its provider's first (also when the graph was left on that commit with another tab open).
   */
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
    // Not in the graph (older than its loaded pages, or outside its branch filter): stay, and say so, rather than show
    // another commit in the provider's view.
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
    // Written in an effect: what reads them runs after it, once (no batch needed, AGENTS.md rule 2).
    setPendingGraphJump(null);
    // The graph's details open on the event's tab when its commit shows next (use-detail-loader reads it once).
    opts.graphNavRef.pendingTab = jump.tab;
    // And the cursor on the event's own row in it (a run, a build, a warning, a pull request).
    actions.setGraphDetailTarget(jump.entry ? { sha: jump.sha, entry: jump.entry } : null);
    actions.setActiveProviderView(state.providers.getEnabledViews().includes(jump.view) ? jump.view : "git");
    actions.setCursorIndex(index);
    actions.setScrollTargetIndex(index);
    // Its details, as the dashboard showed them and as Enter in the graph opens them: focused beside the graph, the
    // details dialog with the keyboard in the compact layout.
    untrack(() => openGraphDetails({ state, actions, layoutMode, setDialog, detailNavRef: opts.graphNavRef }));
  });

  /** The selected event's tabs: its provider's own (Snyk's two), then Info, its commit as the graph shows it. */
  const dashboardTabsFor = (event: DashboardEvent | null): DashboardDetailTab[] => {
    if (!event) return [];
    // A tab only some commits have (GitHub's Pull requests) when this one has it, with its label for it.
    const own = state.providers.set.tabsOf(event.source).flatMap(tab => {
      const label = providers.details.label(tab.id, event.sha);
      return label === null ? [] : [{ ...tab, label: label ?? tab.label }];
    });
    return [...own, { id: "info", label: "Info" }];
  };
  /** The tab an event opens on: the one it names (an OpenShift warning: Events), else its provider's first. */
  const firstTabOf = (event: DashboardEvent | null): DetailTab | null => {
    const tabs = dashboardTabsFor(event);
    return tabs.find(tab => tab.id === event?.tab)?.id ?? tabs[0]?.id ?? null;
  };
  /** The tab shown: the one chosen for this event's provider, else the one it opens on. */
  const dashboardActiveTab = (): DetailTab | null => {
    const tabs = dashboardTabsFor(panelEvent());
    const chosen = detail.detailActiveTab();
    return tabs.some(tab => tab.id === chosen) ? chosen : firstTabOf(panelEvent());
  };
  /** The provider tab takes the keyboard (→ beside the events, the compact dialog). */
  const focusDashboardTab = (chosen?: DetailTab) => {
    // The tab of the event the cursor is on, also when the panel still waits for a held key to stop.
    showSelectedNow();
    const tab = chosen ?? dashboardActiveTab();
    if (!tab) return false;
    // The event looked at stays while newer ones are read in.
    dashboard.pin();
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
    const id = panelEvent()?.id ?? null;
    if (!dashboardShown() || id === null || id === shownEvent.key) return;
    shownEvent.key = id;
    untrack(() => {
      setDetail.setDetailCursorAction(null);
      setDetail.setDetailActiveTab(firstTabOf(panelEvent()) ?? "info");
      setDetail.setDetailCursorIndex(0);
      if (dialog() !== "dashboard-event") setDetail.setDetailFocused(false);
    });
  });

  /** A click on an event's branch badge: its Info (the commit and its branches), beside the events or in the dialog. */
  const openSelectedInfo = () => {
    const event = dashboard.selected();
    if (!event) return;
    // Shown now: the effect above would put the event's own tab back.
    shownEvent.key = event.id;
    if (layoutMode() === "compact") setDialog("dashboard-event");
    focusDashboardTab("info");
  };

  /** The tab's notices closed with `✕` or `:clear`, by key: a new one (another namespace) shows again. */
  const [dismissedNotices, setDismissedNotices] = createSignal<ReadonlySet<string>>(new Set());
  /** The provider's notice under its tab, as in its view (the namespaces whose events it lacks). */
  const dashboardNotice = () => {
    const event = panelEvent();
    const tab = dashboardActiveTab();
    const notice = event && tab && tab !== "info" ? providers.tabNotice(event.source, event.sha, tab) : null;
    return notice && !dismissedNotices().has(notice.key) ? notice : null;
  };
  /** `✕`, or `:clear` while the Dashboard shows. */
  const dismissDashboardNotice = () => {
    const notice = dashboardShown() ? dashboardNotice() : null;
    if (notice) setDismissedNotices(keys => new Set([...keys, notice.key]));
  };

  // A tab that moves the cursor itself (onto the event's own row) brings it into view, in either layout.
  detailNavRef.scrollToCursor = () =>
    scheduleScrollIntoView(detailNavRef, () => {
      const scrollbox = dialog() === "dashboard-event" ? dashboardDialogScrollbox : dashboardDetailScrollbox;
      const row = detailNavRef.itemRefs[detail.detailCursorIndex()];
      return !!scrollbox && !!row && scrollElementIntoView(scrollbox, row, 1);
    });

  /**
   * The event's commit as the graph's Info tab shows it (refs, hash, author, date, subject, body, children, parents),
   * while the graph holds it; one older than the graph's pages shows what Git reads.
   */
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
            // A child or parent: that commit in the graph.
            onJumpToCommit={hash => setPendingGraphJump({ sha: hash, view: "git" })}
          />
        )}
      </Show>
    );
  };

  /** The provider tab in the dashboard's details (both layouts): the same tab as in that provider's view. */
  const dashboardTabProps = () => ({
    tabs: () => dashboardTabsFor(panelEvent()),
    activeTab: dashboardActiveTab,
    focused: () => detail.detailFocused(),
    onSelectTab: (tab: DetailTab) => focusDashboardTab(tab),
    onMouseFocus: () => focusDashboardTab(),
    legend: () => {
      const event = panelEvent();
      const tab = dashboardActiveTab();
      return !event || !tab
        ? event
          ? markLegend(event.source, opts.modules)
          : null
        : providers.details.legend(tab, event.sha);
    },
    notice: dashboardNotice,
    onDismissNotice: dismissDashboardNotice,
    renderTab: (event: Accessor<DashboardEvent>, tab: DetailTab, info: Accessor<CommitInfo | null>) =>
      tab === "info" ? (
        <DashboardInfoTab event={event()} info={info} />
      ) : (
        <ProviderTab
          tab={tab}
          sha={event().sha}
          providers={providers.details}
          navRef={detailNavRef}
          mouseEnabled={dialog() == null || dialog() === "dashboard-event"}
          onMouseFocus={() => focusDashboardTab(tab)}
          memory={opts.detailMemory}
          // The event's own run, build or resource: open, marked in the dashboard's color like its row.
          target={event().entry}
          targetColor={providerColors(opts.theme(), "dashboard", opts.modules).bg}
          // A file's diff (a pull request's), over the Dashboard; closing it comes back here.
          onOpenDiff={opts.dialogs.openDiff}
        />
      ),
  });

  /** The dashboard's `r` (and its footer hint): what is cached at once, then every provider fetched again. */
  const refreshDashboard = () => {
    void dashboard.reload();
    providers.reloaded();
    void providers.refreshActive();
  };
  /** Keys while the provider tab has the keyboard, as in the graph's details. */
  const handleDashboardTabKey = (event: KeyEvent) =>
    handleDetailKey(event, {
      state,
      actions,
      // The compact dialog holds the tab like the graph's details dialog: ← on the first tab stays.
      dialog: () => (dialog() === "dashboard-event" ? "detail" : dialog()),
      getDetailScrollboxRef: () =>
        dialog() === "dashboard-event" ? dashboardDialogScrollbox : dashboardDetailScrollbox,
      detailNavRef,
      tabs: () => dashboardTabsFor(panelEvent()).map(tab => tab.id),
    });
  /** Enter: beside the side panel, the event in the graph; without it, its details first, like the graph's. */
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
    // The event list has the keyboard until the jump lands: then the provider's details take it (a commit outside
    // the graph only gets a notice).
    setDetail.setDetailFocused(false);
    setDialog(null);
    if (event) showInGraph(event);
  };
  const openSelectedEvent = () => {
    const url = dashboard.selected()?.url;
    if (url) opts.openUrl(url);
  };
  /** The tab's row has its own page (a job, a resource): `o` opens it there rather than the event's. */
  const dashboardRowOpens = () => detail.detailFocused() && detail.detailCursorShortcut()?.key === "o";
  /** The compact dialog's `o open` hint, clicked: what `o` does there. */
  const openFromDashboardDialog = () => {
    if (!dashboardRowOpens()) return openSelectedEvent();
    const key = parseKeypress("o");
    if (key) handleDashboardTabKey(new KeyEvent(key));
  };

  const handleDashboardDialogKey = (event: KeyEvent) => {
    // Its keys are bare, as the graph's: held with ctrl or alt, a letter is another key (ctrl+p is no `p`).
    const modified = event.ctrl || event.meta || event.option;
    // `o`: the tab's row when it has its own page (a job, a resource), as in the wide layout; else the event's.
    if (!modified && event.name === "o" && !dashboardRowOpens()) {
      event.preventDefault();
      openSelectedEvent();
      return;
    }
    if (!modified && event.name === "s" && dashboardActiveTab()) {
      event.preventDefault();
      showSelectedInGraph();
      return;
    }
    if (detail.detailFocused() && dashboardActiveTab()) {
      handleDashboardTabKey(event);
      return;
    }
    if (modified) return;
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
    if (event.ctrl || event.meta || event.option) return;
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
      // The next mode: most recent, problems first, problems only (`m` is the menu's everywhere).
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
    panelEvent,
    dashboardAppName: () => dashboardApp().name,
    showSelectedInGraph,
    openSelectedInfo,
    /** Enter on the event list (and a double click on an event). */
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
