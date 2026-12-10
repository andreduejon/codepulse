import type { AppState } from "../context/state";
import type { Theme } from "../context/theme";

export const itemHighlightBg = (state: AppState, t: Theme, itemIndex: number): string | undefined => {
  if (state.detailFocused() && state.detailCursorIndex() === itemIndex) {
    return t.backgroundElementActive;
  }
  return undefined;
};

export const isCursored = (state: AppState, itemIndex: number): boolean =>
  state.detailFocused() && state.detailCursorIndex() === itemIndex;
