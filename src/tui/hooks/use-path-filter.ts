import { type Accessor, createEffect, untrack } from "solid-js";
import { createPathFilter } from "../../core/git/path-filter";
import type { GitPort } from "../../core/git/port";
import type { createAppState } from "../context/state";

type AppState = ReturnType<typeof createAppState>["state"];
type AppActions = ReturnType<typeof createAppState>["actions"];

interface UsePathFilterOptions {
  git: GitPort;
  repoPath: Accessor<string>;
  state: AppState;
  actions: AppActions;
  clearAnchor: () => void;
  setSearchInputValue: (value: string) => void;
  clearSearchDebounce: () => void;
}

export function usePathFilter({
  repoPath,
  git,
  state,
  actions,
  clearAnchor,
  setSearchInputValue,
  clearSearchDebounce,
}: UsePathFilterOptions) {
  const pathFilter = createPathFilter({ git, repoPath, state, actions });

  // The graph changed (pages, a refresh, another scope) while path mode is on: its matches are worked out again. The
  // path's first matches come from handlePathExecute; this only runs for what changes after.
  let previousIdentity = "";
  createEffect(() => {
    const rows = state.graphRows();
    const pf = state.pathFilter();
    const path = repoPath();
    const viewBranch = state.viewingBranch();
    const effectiveAll = viewBranch ? false : state.showAllBranches();
    const identity = JSON.stringify({ rows: rows.map(row => row.commit.hash), pf, path, viewBranch, effectiveAll });
    if (identity === previousIdentity) return;
    previousIdentity = identity;
    untrack(() => void pathFilter.refresh());
  });

  const handlePathExecute = (pathValue: string) =>
    pathFilter.apply(pathValue, () => {
      actions.setSearchQuery("");
      setSearchInputValue("");
      clearSearchDebounce();
      clearAnchor();
    });

  return { handlePathExecute };
}
