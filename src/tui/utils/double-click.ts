import { monotonicNow } from "../../core/monotonic";

export const DOUBLE_CLICK_MS = 400;

export function doubleClicks(now: () => number = () => monotonicNow()): (target: unknown) => boolean {
  let last: { target: unknown; at: number } | null = null;
  return target => {
    const at = now();
    const double = last !== null && last.target === target && at - last.at <= DOUBLE_CLICK_MS;
    last = double ? null : { target, at };
    return double;
  };
}

export function dropRepeatSelection(renderer: {
  getSelection(): { behavior: string } | null;
  clearSelection(): void;
}): void {
  const selection = renderer.getSelection();
  if (selection && selection.behavior !== "cell") renderer.clearSelection();
}
