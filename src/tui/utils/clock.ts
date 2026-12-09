/**
 * The wall clock as the screen reads it: what shows an age ("5m ago", a stale scan's warning colour) reads `clockNow`,
 * so it draws again each time the clock ticks, without waiting for something else to change.
 */
import { createSignal } from "solid-js";

const [ticks, setTicks] = createSignal(0);

/** The time now (ms), read so that the caller draws again on the next tick. */
export function clockNow(): number {
  ticks();
  return Date.now();
}

/** Every age on screen reads the clock again: once a minute while the app runs, and when the demo moves its clock on. */
export function tickClock(): void {
  setTicks(count => count + 1);
}

/** How often the app ticks: the shortest age on screen counts minutes. */
export const CLOCK_TICK_MS = 60_000;
