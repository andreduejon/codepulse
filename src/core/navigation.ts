import type { AppActions, AppState } from "./app-state";
import type { GraphRow } from "./git/types";

export function findHighlightedIndex(
  rows: GraphRow[],
  hSet: Set<string> | null,
  from: number,
  direction: 1 | -1,
  count: number,
): number {
  if (!hSet) return from;
  let idx = from;
  let steps = 0;
  let next = from + direction;
  while (next >= 0 && next < rows.length) {
    if (hSet.has(rows[next].commit.hash)) {
      idx = next;
      steps++;
      if (steps >= count) break;
    }
    next += direction;
  }
  return steps > 0 ? idx : from;
}

export function countHighlightedBelow(rows: GraphRow[], hSet: Set<string> | null, from: number, limit: number): number {
  if (!hSet) return 0;
  let count = 0;
  for (let i = from + 1; i < rows.length && count < limit; i++) {
    if (hSet.has(rows[i].commit.hash)) count++;
  }
  return count;
}

export function computeDisplacedIndex(rows: GraphRow[], hSet: Set<string> | null, curIdx: number): number {
  if (!hSet || hSet.size === 0) return curIdx;
  if (curIdx < rows.length && hSet.has(rows[curIdx].commit.hash)) return curIdx;

  let fwd = -1;
  for (let i = curIdx + 1; i < rows.length; i++) {
    if (hSet.has(rows[i].commit.hash)) {
      fwd = i;
      break;
    }
  }
  let bwd = -1;
  for (let i = curIdx - 1; i >= 0; i--) {
    if (hSet.has(rows[i].commit.hash)) {
      bwd = i;
      break;
    }
  }

  if (fwd >= 0 && bwd >= 0) {
    // Pick the closer one; on equal distance prefer backward (original behavior)
    return curIdx - bwd <= fwd - curIdx ? bwd : fwd;
  }
  return fwd >= 0 ? fwd : bwd >= 0 ? bwd : curIdx;
}

export const ANCESTRY_PRELOAD_ROWS = 5;

export interface GraphNavigationPorts {
  state: Pick<AppState, "graphRows" | "highlightSet" | "cursorIndex" | "hasMore">;
  actions: Pick<AppActions, "setCursorIndex" | "setScrollTargetIndex" | "moveCursor">;
  loadMore: () => void;
}

export function createGraphNavigation(ports: GraphNavigationPorts) {
  const { state, actions, loadMore } = ports;
  const select = (index: number) => {
    actions.setCursorIndex(index);
    actions.setScrollTargetIndex(index);
  };
  const highlighted = (from: number, direction: 1 | -1, count: number) =>
    findHighlightedIndex(state.graphRows(), state.highlightSet(), from, direction, count);

  return {
    step(direction: 1 | -1, count: number): void {
      if (!state.highlightSet()) {
        actions.moveCursor(direction * count);
        return;
      }
      const cursor = state.cursorIndex();
      const target = highlighted(cursor, direction, count);
      if (target !== cursor) {
        select(target);
        const few =
          countHighlightedBelow(state.graphRows(), state.highlightSet(), target, ANCESTRY_PRELOAD_ROWS) <
          ANCESTRY_PRELOAD_ROWS;
        if (direction > 0 && state.hasMore() && few) loadMore();
      } else if (direction > 0 && state.hasMore()) {
        loadMore();
      }
    },
    toEnd(end: "first" | "last"): void {
      const on = !!state.highlightSet();
      if (end === "first") {
        select(on ? highlighted(-1, 1, 1) : 0);
        return;
      }
      if (on) {
        select(highlighted(state.graphRows().length, -1, 1));
        if (state.hasMore()) loadMore();
      } else {
        select(state.graphRows().length - 1);
      }
    },
  };
}
