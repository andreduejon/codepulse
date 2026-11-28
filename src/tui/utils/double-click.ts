import { monotonicNow } from "../../core/monotonic";

/** Two clicks on the same thing within this long are a double click. */
export const DOUBLE_CLICK_MS = 400;

/**
 * Tells a double click from single ones: each click names what it is on (a row's commit), and is a double click when
 * the one before was on the same thing within DOUBLE_CLICK_MS. A double click uses both clicks, so a third starts over.
 */
export function doubleClicks(now: () => number = monotonicNow): (target: unknown) => boolean {
  let last: { target: unknown; at: number } | null = null;
  return target => {
    const at = now();
    const double = last !== null && last.target === target && at - last.at <= DOUBLE_CLICK_MS;
    last = double ? null : { target, at };
    return double;
  };
}
