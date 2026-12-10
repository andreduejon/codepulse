import type { AppActions, AppState } from "./app-state";

export interface HighlightPorts {
  state: Pick<AppState, "ancestrySet" | "selectedCommit">;
  actions: Pick<AppActions, "setSearchQuery" | "setPathFilter" | "setPathMatchSet">;
  setAnchor: (hash: string) => void;
  clearAnchor: () => void;
}

export function toggleAncestry(ports: HighlightPorts): void {
  if (ports.state.ancestrySet() !== null) {
    ports.clearAnchor();
    return;
  }
  ports.actions.setSearchQuery("");
  ports.actions.setPathFilter(null);
  ports.actions.setPathMatchSet(null);
  const anchor = ports.state.selectedCommit()?.hash;
  if (anchor) ports.setAnchor(anchor);
}
