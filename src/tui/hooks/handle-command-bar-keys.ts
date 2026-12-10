import type { KeyEvent } from "@opentui/core";
import type { CommandBarMode } from "../app/ui-state";
import type { AppActions, AppState } from "../context/state";

export interface CommandBarKeyOptions {
  state: AppState;
  actions: AppActions;
  commandBarMode: () => CommandBarMode;
  setCommandBarMode: (m: CommandBarMode) => void;
  commandBarValue: () => string;
  setCommandBarValue: (v: string) => void;
  searchFocused: () => boolean;
  setSearchFocused: (v: boolean) => void;
  searchInputValue: () => string;
  setSearchInputValue: (v: string) => void;
  clearSearchDebounce: () => void;
  onCommandExecute: (cmd: string) => void;
  onPathExecute: (pathValue: string) => void;
  onSearchExecute: (query: string) => void;
  onClearAncestry: () => void;
}

export function createCommandBarHelpers(opts: CommandBarKeyOptions) {
  const { actions, setCommandBarMode, setCommandBarValue, setSearchFocused, setSearchInputValue, clearSearchDebounce } =
    opts;

  const clearSearch = () => {
    clearSearchDebounce();
    setSearchInputValue("");
    actions.setSearchQuery("");
  };

  const exitCommandBar = () => {
    setSearchFocused(false);
    setCommandBarMode("idle");
    setCommandBarValue("");
  };

  return { clearSearch, exitCommandBar };
}

export type CommandBarHelpers = ReturnType<typeof createCommandBarHelpers>;

export function handleCommandOrPathKey(
  e: KeyEvent,
  opts: Pick<CommandBarKeyOptions, "commandBarMode" | "commandBarValue" | "onCommandExecute" | "onPathExecute">,
  helpers: Pick<CommandBarHelpers, "exitCommandBar">,
): boolean {
  const { commandBarMode, commandBarValue, onCommandExecute, onPathExecute } = opts;
  const { exitCommandBar } = helpers;

  if (commandBarMode() !== "command" && commandBarMode() !== "path") return false;

  if (e.name === "escape") {
    exitCommandBar();
    return true;
  }
  if (e.name === "return") {
    e.preventDefault();
    const value = commandBarValue().trim();
    if (commandBarMode() === "path") {
      onPathExecute(value);
      exitCommandBar();
    } else {
      // Execute BEFORE exitCommandBar so setDialog() fires before blur's requestRender.
      if (value) onCommandExecute(value);
      // Only exit if the command didn't transition to another mode itself
      if (commandBarMode() === "command") exitCommandBar();
    }
    return true;
  }
  // All other keys pass through to the native <input> widget
  return true;
}

export function handleSearchKey(
  e: KeyEvent,
  opts: Pick<CommandBarKeyOptions, "commandBarMode" | "searchInputValue" | "onSearchExecute">,
  helpers: Pick<CommandBarHelpers, "exitCommandBar">,
): boolean {
  const { commandBarMode, searchInputValue, onSearchExecute } = opts;

  if (commandBarMode() !== "search") return false;

  if (e.name === "escape") {
    helpers.exitCommandBar();
    return true;
  }
  if (e.name === "return") {
    e.preventDefault();
    onSearchExecute(searchInputValue().trim());
    helpers.exitCommandBar();
    return true;
  }
  // All other keys pass to the native <input> while focused
  return true;
}
