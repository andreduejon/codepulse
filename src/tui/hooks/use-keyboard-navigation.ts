import { KeyEvent, parseKeypress, type ScrollBoxRenderable } from "@opentui/core";
import type { Accessor } from "solid-js";
import type { CommandBarMode, DialogId } from "../app/ui-state";
import type { DetailNavRef } from "../components/detail-types";
import type { AppActions, AppState } from "../context/state";
import { useKeys } from "../keyboard/dispatcher";
import { appKeysDrive } from "../keyboard/scope";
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
  layoutMode: Accessor<LayoutMode>;
  searchFocused: Accessor<boolean>;
  setSearchFocused: (v: boolean) => void;
  searchInputValue: Accessor<string>;
  setSearchInputValue: (v: string) => void;
  clearSearchDebounce: () => void;
  getDetailScrollboxRef: () => ScrollBoxRenderable | undefined;
  detailNavRef: DetailNavRef;
  loadData: (branch?: string, stickyHash?: string, silent?: boolean, preserveLoaded?: boolean) => void;
  loadMoreData: () => void;
  handleFetch: () => void;
  commandBarMode: Accessor<CommandBarMode>;
  setCommandBarMode: (m: CommandBarMode) => void;
  commandBarValue: Accessor<string>;
  setCommandBarValue: (v: string) => void;
  onCommandExecute: (cmd: string) => void;
  onPathExecute: (pathValue: string) => void;
  onSearchExecute: (query: string) => void;
  onClearAncestry: () => void;
  getCommitData?: (sha: string) => unknown;
  tabLabel?: (tab: string, sha: string) => string | null | undefined;
  getProviderLoading?: () => boolean;
  onSwitchGroupRepo?: (direction: 1 | -1) => void;
  onDashboardKey?: (event: KeyEvent) => void;
  dashboardFilter?: { value: Accessor<string>; clear: () => void };
  dashboardNavRef?: DetailNavRef;
}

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
    if (e.shift && (e.name === "left" || e.name === "right")) {
      e.preventDefault();
      onSwitchGroupRepo?.(e.name === "right" ? 1 : -1);
      return;
    }

    // ── COMMAND / PATH mode ───────────────────────────────────────────────────
    if (handleCommandOrPathKey(e, cbOpts, helpers)) return;

    // ── SEARCH mode ───────────────────────────────────────────────────────────
    if (handleSearchKey(e, cbOpts, helpers)) return;

    // ── IDLE mode (no dialog, no search bar open) ───────────────────────────

    // `:` opens COMMAND mode
    if (e.sequence === ":" && !searchFocused()) {
      e.preventDefault();
      setCommandBarMode("command");
      setCommandBarValue("");
      return;
    }

    // `/` opens SEARCH mode directly
    if (e.name === "/" && !searchFocused()) {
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
    if (e.name === "tab") {
      e.preventDefault();
      actions.cycleProviderView(e.shift ? -1 : 1);
      return;
    }
    if (e.name === "q") {
      e.preventDefault();
      onCommandExecute("quit");
      return;
    }
    if (e.name === "m") {
      e.preventDefault();
      onCommandExecute("menu");
      return;
    }
    if (e.name === "f" && e.ctrl && !e.shift && !e.meta) {
      e.preventDefault();
      onCommandExecute("pull");
      return;
    }
    if (e.name === "f" && !e.shift && !e.ctrl && !e.meta) {
      e.preventDefault();
      onCommandExecute("fetch");
      return;
    }
    if (e.sequence === "?") {
      e.preventDefault();
      onCommandExecute("help");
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
