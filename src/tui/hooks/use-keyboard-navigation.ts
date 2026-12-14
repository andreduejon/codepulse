import { KeyEvent, parseKeypress, type ScrollBoxRenderable } from "@opentui/core";
import type { Accessor } from "solid-js";
import type { AppActions, AppState } from "../context/state";
import { useKeys } from "../keyboard/dispatcher";
import { appKeysDrive } from "../keyboard/scope";
import type { DetailNavRef } from "../types/detail-nav-ref";
import type { CommandBarMode, DialogId } from "../types/ui-state";
import { createCloseOneCascadeStep } from "./handle-cascade-close";
import { createCommandBarHelpers, handleCommandOrPathKey, handleSearchKey } from "./handle-command-bar-keys";
import { handleDetailKey } from "./handle-detail-keys";
import { handleGraphKey } from "./handle-graph-keys";

type LayoutMode = "too-small" | "compact" | "normal";

interface KeyboardNavigationOptions {
  state: AppState;
  actions: AppActions;
  dialog: Accessor<DialogId>;
  setDialog: (d: DialogId) => void;
  /** Current adaptive layout mode — controls arrow key behavior and Enter in graph. */
  layoutMode: Accessor<LayoutMode>;
  searchFocused: Accessor<boolean>;
  setSearchFocused: (v: boolean) => void;
  /** Current search input value (the raw text in the input, before debounce). */
  searchInputValue: Accessor<string>;
  /** Set the local search input value (independent of the active filter). */
  setSearchInputValue: (v: string) => void;
  /** Cancel the pending search debounce timer (for immediate clear on Esc). */
  clearSearchDebounce: () => void;
  /** Returns the current scrollbox ref (may be undefined before mount). */
  getDetailScrollboxRef: () => ScrollBoxRenderable | undefined;
  detailNavRef: DetailNavRef;
  /** Reload git data, optionally preserving scroll position via stickyHash. */
  loadData: (branch?: string, stickyHash?: string, silent?: boolean, preserveLoaded?: boolean) => void;
  /** Load more commits (pagination) — triggered when highlight navigation reaches the end of loaded data. */
  loadMoreData: () => void;
  /** Fetch from all remotes and reload data. */
  handleFetch: () => void;
  /** Current command bar mode. */
  commandBarMode: Accessor<CommandBarMode>;
  setCommandBarMode: (m: CommandBarMode) => void;
  /** Raw text typed into the command bar. */
  commandBarValue: Accessor<string>;
  setCommandBarValue: (v: string) => void;
  /** Callback to execute a command (dispatched from the keyboard handler). */
  onCommandExecute: (cmd: string) => void;
  /** Callback to apply a path filter (dispatched when Enter is pressed in path mode). */
  onPathExecute: (pathValue: string) => void;
  onSearchExecute: (query: string) => void;
  /** Callback to clear ancestry highlighting (called when search opens or on Esc). */
  onClearAncestry: () => void;
  /** CI data getter — forwarded to handleDetailKey for tab availability checks. */
  getCommitData?: (sha: string) => unknown;
  /** A provider tab's label for a commit: null hides a tab only some commits have (GitHub's Pull requests). */
  tabLabel?: (tab: string, sha: string) => string | null | undefined;
  /** Returns true while the initial CI fetch is in-flight. */
  getProviderLoading?: () => boolean;
  onSwitchGroupRepo?: (direction: 1 | -1) => void;
  /** The dashboard's keys while it shows, instead of the graph's and the details'. */
  onDashboardKey?: (event: KeyEvent) => void;
  /** `b`: the basic layout's command bar opened or closed. False outside it: `b` is no key there. */
  onToggleBar?: () => boolean;
  /** The Dashboard's event filter (`/`): Esc clears it once nothing else is open. */
  dashboardFilter?: { value: Accessor<string>; clear: () => void };
  /** The Dashboard's details: a filter typed in them has the keys while the Dashboard shows. */
  dashboardNavRef?: DetailNavRef;
}

/**
 * Global keyboard handler for the main app.
 *
 * ## Command Bar
 *
 * `:` opens COMMAND mode. User types a command and presses Enter to execute.
 * `/` opens SEARCH mode directly (bypasses command bar). `:search` also opens SEARCH.
 * `:path` (or `:p`) opens PATH mode — type a path, Enter applies.
 *
 * ## Navigation (bare keys)
 *
 * `↑/↓`, `j/k` — navigate 1 row (Shift = 10 rows)
 * `←/→`, `h/l` — switch focus / navigate tabs
 * `g/G` — jump to top/bottom (when highlight is active: first/last highlighted)
 * `Enter` — open/confirm/activate
 * `Esc` — close/back/cancel cascade
 *
 * ## Unified Highlighting
 *
 * Search, ancestry, and path are mutually exclusive highlighting modes.
 * When any is active, j/k skip dimmed rows (jump to next/prev highlighted).
 * Esc clears the active highlight mode.
 */
export function useKeyboardNavigation(opts: KeyboardNavigationOptions) {
  const {
    state,
    actions,
    dialog,
    setDialog,
    layoutMode,
    searchFocused,
    setSearchFocused,
    searchInputValue,
    setSearchInputValue,
    clearSearchDebounce,
    getDetailScrollboxRef,
    detailNavRef,
    loadData,
    loadMoreData,
    commandBarMode,
    setCommandBarMode,
    commandBarValue,
    setCommandBarValue,
    onCommandExecute,
    onPathExecute,
    onSearchExecute,
    onClearAncestry,
    getCommitData,
    tabLabel,
    getProviderLoading,
    onSwitchGroupRepo,
    onDashboardKey,
    dashboardNavRef,
    dashboardFilter,
  } = opts;

  // Build shared input exit and applied-search clear helpers.
  const cbOpts = {
    state,
    actions,
    commandBarMode,
    setCommandBarMode,
    commandBarValue,
    setCommandBarValue,
    searchFocused,
    setSearchFocused,
    searchInputValue,
    setSearchInputValue,
    clearSearchDebounce,
    onCommandExecute,
    onPathExecute,
    onSearchExecute,
    onClearAncestry,
  };
  const helpers = createCommandBarHelpers(cbOpts);
  const { clearSearch, exitCommandBar } = helpers;

  // Build cascade-close step
  const closeOneCascadeStep = createCloseOneCascadeStep({
    state,
    actions,
    dialog,
    setDialog,
    layoutMode,
    commandBarMode,
    searchFocused,
    setSearchFocused,
    clearSearch,
    exitCommandBar,
    onClearAncestry,
    loadData,
    dashboardFilter,
  });

  const handleKey = (e: KeyEvent) => {
    if (e.eventType === "release") return;

    // A dialog with its own keys keeps every key from here while it shows. One that has nothing to show yet still
    // closes with Esc.
    if (!appKeysDrive(dialog())) {
      if (e.name === "escape") closeOneCascadeStep();
      return;
    }

    // A filter being typed in the details has every key, before the app's own (`q`, `m`, `f`...).
    const onDashboard = state.activeProviderView() === "dashboard";
    const filterFocused = onDashboard
      ? state.detailFor("dashboard").detailFocused() || dialog() === "dashboard-event"
      : state.detailFocused() || dialog() === "detail";
    if (
      commandBarMode() === "idle" &&
      !searchFocused() &&
      filterFocused &&
      (onDashboard ? dashboardNavRef : detailNavRef)?.handleFilterKey?.(e)
    )
      return;

    // ── Group repo switching ─────────────────────────────────────────────────
    // Not while something is typed (a command, a search, a path): there shift+←/→ is the input's.
    if (e.shift && (e.name === "left" || e.name === "right") && commandBarMode() === "idle" && !searchFocused()) {
      e.preventDefault();
      onSwitchGroupRepo?.(e.name === "right" ? 1 : -1);
      return;
    }

    /**
     * The compact layout's Details dialog covers the screen: the screen's own keys (its command bar, search, views,
     * Menu, Help) would act behind it, unseen. Esc, q and Tab (another view) still work, and the dialog's own keys go
     * on below.
     */
    const overDetails = dialog() === "detail" || dialog() === "dashboard-event";

    // ── COMMAND / PATH mode ───────────────────────────────────────────────────
    if (!overDetails && handleCommandOrPathKey(e, cbOpts, helpers)) return;

    // ── SEARCH mode ───────────────────────────────────────────────────────────
    if (!overDetails && handleSearchKey(e, cbOpts, helpers)) return;

    // ── IDLE mode (no dialog, no search bar open) ───────────────────────────

    // `:` opens COMMAND mode
    if (!overDetails && e.sequence === ":" && !searchFocused()) {
      e.preventDefault();
      setCommandBarMode("command");
      setCommandBarValue("");
      return;
    }

    // `/` opens SEARCH mode directly
    if (!overDetails && e.name === "/" && !searchFocused()) {
      e.preventDefault();
      onCommandExecute("search");
      return;
    }

    // Escape cascade
    if (e.name === "escape") {
      closeOneCascadeStep();
      return;
    }

    // All other keys while search bar is focused: let the input handle them.
    if (searchFocused()) return;

    // ── Global single-key shortcuts ─────────────────────────────────────────
    if (e.name === "q") {
      e.preventDefault();
      onCommandExecute("quit");
      return;
    }
    // Tab changes the view under the dialog too: each view keeps its own details.
    if (e.name === "tab") {
      e.preventDefault();
      actions.cycleProviderView(e.shift ? -1 : 1);
      return;
    }
    if (overDetails) {
      // Nothing else below the dialog: its own keys only.
    } else if (e.name === "m") {
      e.preventDefault();
      onCommandExecute("menu");
      return;
    } else if (e.name === "f" && e.ctrl && !e.shift && !e.meta) {
      e.preventDefault();
      onCommandExecute("pull");
      return;
    } else if (e.name === "f" && !e.shift && !e.ctrl && !e.meta) {
      e.preventDefault();
      onCommandExecute("fetch");
      return;
    } else if (e.sequence === "?") {
      e.preventDefault();
      onCommandExecute("help");
      return;
    } else if (e.name === "b" && !e.shift && !e.ctrl && !e.meta && opts.onToggleBar?.()) {
      // The basic layout's command bar: its rows below the views, shown or not, as ▴ does.
      e.preventDefault();
      return;
    }

    // ── Dashboard: no graph and no details behind it ─────────────────────────
    if (state.activeProviderView() === "dashboard") {
      onDashboardKey?.(e);
      return;
    }

    // ── Detail panel focused (or detail dialog open in compact mode) ─────────
    if (
      handleDetailKey(e, {
        state,
        actions,
        dialog,
        getDetailScrollboxRef,
        detailNavRef,
        getCommitData,
        tabLabel,
        getProviderLoading,
      })
    )
      return;

    // ── Graph navigation ─────────────────────────────────────────────────────
    handleGraphKey(e, {
      state,
      actions,
      layoutMode,
      setDialog,
      getDetailScrollboxRef,
      detailNavRef,
      loadMoreData,
      onCommandExecute,
      setCommandBarMode,
      setCommandBarValue,
    });
  };

  useKeys(handleKey);

  const dispatch = (sequence: string) => {
    const key = parseKeypress(sequence);
    if (key) handleKey(new KeyEvent(key));
  };
  return {
    onFooterEnter: () => dispatch("\r"),
    onFooterEscape: () => dispatch("\x1b"),
  };
}
