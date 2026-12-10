/**
 * The wall clock as the screen reads it: what shows an age ("5m ago", a stale scan's warning colour) reads `clockNow`,
 * so it draws again each time the clock ticks, without waiting for something else to change.
 *
 * Callers pass a coarse tier (`"coarse"` for multi-hour/day ages, `"day"` for calendar-day labels and absolute dates)
 * so older rows stay idle across minute ticks instead of recomputing every minute.
 */
import { batch, createSignal } from "solid-js";

export type ClockTier = "minute" | "coarse" | "day";

/** How often an age in hours or days can change on screen: at most this late. */
export const COARSE_BUCKET_MS = 5 * 60_000;
const dayKeyOf = (now: number) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

const [minuteTicks, setMinuteTicks] = createSignal(0);
const [coarseTicks, setCoarseTicks] = createSignal(0);
const [dayTicks, setDayTicks] = createSignal(0);

let lastCoarseBucket = Math.floor(Date.now() / COARSE_BUCKET_MS);
let lastDayKey = dayKeyOf(Date.now());

/** How many times a tier has ticked, read so that the caller draws again on its next tick. */
export function clockTick(tier: ClockTier): number {
  return tier === "minute" ? minuteTicks() : tier === "coarse" ? coarseTicks() : dayTicks();
}

/** The time now (ms), read so that the caller draws again on the next tick for its tier. */
export function clockNow(tier: ClockTier = "minute"): number {
  clockTick(tier);
  return Date.now();
}

/** Every age on screen reads the clock again: once a minute while the app runs, and when the demo moves its clock on. */
export function tickClock(): void {
  const now = Date.now();
  const coarseBucket = Math.floor(now / COARSE_BUCKET_MS);
  const dayKey = dayKeyOf(now);
  batch(() => {
    setMinuteTicks(count => count + 1);
    if (coarseBucket !== lastCoarseBucket) {
      lastCoarseBucket = coarseBucket;
      setCoarseTicks(count => count + 1);
    }
    if (dayKey !== lastDayKey) {
      lastDayKey = dayKey;
      setDayTicks(count => count + 1);
    }
  });
}

/** How often the app ticks: the shortest age on screen counts minutes. */
export const CLOCK_TICK_MS = 60_000;
