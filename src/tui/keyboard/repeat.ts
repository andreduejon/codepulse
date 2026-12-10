/** Key repeat: a held j or k moves at most once per frame. */

import { monotonicNow, NEVER } from "../../core/monotonic";
import { NAV_REPEAT_MIN_MS } from "../constants";

let lastRepeatNavAt = NEVER;
let thinning = true;

/**
 * Accept at most one held j/k move per frame. A terminal without the kitty keyboard protocol sends a held key as presses
 * like any other, so every press closer than a frame to the last is dropped: no hand taps that fast.
 */
export function allowRepeatNav(now = monotonicNow()): boolean {
  if (!thinning) return true;
  if (now - lastRepeatNavAt < NAV_REPEAT_MIN_MS) return false;
  lastRepeatNavAt = now;
  return true;
}

/**
 * Tests press keys faster than any hand, as fast as the machine runs: thinned, a press would count on a slow runner and
 * be dropped on a fast one. Their preload turns thinning off (`tests/key-presses.ts`); a test of thinning turns it on.
 */
export function thinRepeatNav(on: boolean): void {
  thinning = on;
  lastRepeatNavAt = NEVER;
}
