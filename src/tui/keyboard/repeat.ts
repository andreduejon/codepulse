import { monotonicNow, NEVER } from "../../core/monotonic";
import { NAV_REPEAT_MIN_MS } from "../constants";

let lastRepeatNavAt = NEVER;
let thinning = true;

export function allowRepeatNav(now = monotonicNow()): boolean {
  if (!thinning) return true;
  if (now - lastRepeatNavAt < NAV_REPEAT_MIN_MS) return false;
  lastRepeatNavAt = now;
  return true;
}

export function thinRepeatNav(on: boolean): void {
  thinning = on;
  lastRepeatNavAt = NEVER;
}
