import { type Accessor, batch, createSignal } from "solid-js";
import type { GitPort } from "../../core/git/port";
import { computeDisplacedIndex } from "../../core/navigation";
import type { AppActions, AppState } from "../context/state";
import { usePathFilter } from "../hooks/use-path-filter";
import type { CommandBarMode } from "./ui-state";

export type GraphMode = "normal" | "search" | "path" | "ancestry";

export function useCommandBar(opts: {
  state: AppState;
  actions: AppActions;
  repoPath: Accessor<string>;
  git: GitPort;
  clearAnchor: () => void;
  runCommand: (command: string) => void;
}) {
  const { state, actions, clearAnchor } = opts;
  const [searchFocused, setSearchFocused] = createSignal(false);
  const [searchInputValue, setSearchInputValue] = createSignal("");
  const [commandBarMode, setCommandBarMode] = createSignal<CommandBarMode>("idle");
  const [commandBarValue, setCommandBarValue] = createSignal("");

  // Path mode: applies on Enter, and is worked out again as the graph changes.
  const { handlePathExecute } = usePathFilter({
    repoPath: opts.repoPath,
    git: opts.git,
    state,
    actions,
    clearAnchor,
    setSearchInputValue,
    clearSearchDebounce: () => {},
  });

  const leave = () => {
    setSearchFocused(false);
    setCommandBarMode("idle");
    setCommandBarValue("");
  };

  return {
    searchFocused,
    setSearchFocused,
    searchInputValue,
    setSearchInputValue,
    commandBarMode,
    setCommandBarMode,
    commandBarValue,
    setCommandBarValue,
    leave,
    closeSearch: () => {
      const mode = commandBarMode();
      if (mode === "search" || mode === "path") leave();
    },
    onInput: (value: string) => {
      const mode = commandBarMode();
      if (mode === "command" || mode === "path") setCommandBarValue(value);
      else setSearchInputValue(value);
    },
    handlePathExecute,
    selectMode: (mode: GraphMode) => {
      if (mode === "search" || mode === "path") {
        opts.runCommand(mode);
        return;
      }
      batch(() => {
        leave();
        setSearchInputValue("");
        actions.setSearchQuery("");
        actions.setPathFilter(null);
        actions.setPathMatchSet(null);
        if (mode === "normal") clearAnchor();
        else opts.runCommand("ancestry");
      });
    },
    applySearch: (value: string) => {
      batch(() => {
        clearAnchor();
        actions.setPathFilter(null);
        actions.setPathMatchSet(null);
        setSearchInputValue(value);
        actions.setSearchQuery(value);
      });
      const target = computeDisplacedIndex(state.graphRows(), state.highlightSet(), state.cursorIndex());
      actions.setCursorIndex(target);
      actions.setScrollTargetIndex(target);
    },
  };
}
