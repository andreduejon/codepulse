import type { Accessor } from "solid-js";
import { createEffect, createSignal, onCleanup } from "solid-js";

const BANNER_TICK_MS = 200;
const BANNER_PAUSE_MS = 1500;
export const BANNER_PASSES = 2;

let defaultTiming = { tickMs: BANNER_TICK_MS, pauseMs: BANNER_PAUSE_MS };

export function setDefaultBannerTiming(timing?: { tickMs: number; pauseMs: number }): void {
  defaultTiming = timing ?? { tickMs: BANNER_TICK_MS, pauseMs: BANNER_PAUSE_MS };
}

export function useBannerScroll(
  overflow: Accessor<number>,
  options: {
    key?: Accessor<unknown>;
    timing?: { tickMs: number; pauseMs: number };
  } = {},
): Accessor<number> {
  const timing = options.timing ?? defaultTiming;
  const [bannerOffset, setBannerOffset] = createSignal(0);
  const [bannerDirection, setBannerDirection] = createSignal<1 | -1>(1);
  let bannerTimer: ReturnType<typeof setInterval> | undefined;
  let bannerPauseTimer: ReturnType<typeof setTimeout> | undefined;
  let passes = 0;

  const stop = () => {
    if (bannerTimer) {
      clearInterval(bannerTimer);
      bannerTimer = undefined;
    }
    if (bannerPauseTimer) {
      clearTimeout(bannerPauseTimer);
      bannerPauseTimer = undefined;
    }
    setBannerOffset(0);
    setBannerDirection(1);
    passes = 0;
  };

  const start = (maxOverflow: number) => {
    if (maxOverflow <= 0) return;
    bannerTimer = setInterval(() => {
      setBannerOffset(prev => {
        const dir = bannerDirection();
        const next = prev + dir;
        if (next >= maxOverflow) {
          clearInterval(bannerTimer);
          bannerTimer = undefined;
          bannerPauseTimer = setTimeout(() => {
            setBannerDirection(-1);
            start(maxOverflow);
          }, timing.pauseMs);
          return maxOverflow;
        }
        if (next <= 0) {
          clearInterval(bannerTimer);
          bannerTimer = undefined;
          // Back at the start: a pass done. After the last it rests there.
          passes++;
          if (passes >= BANNER_PASSES) return 0;
          bannerPauseTimer = setTimeout(() => {
            setBannerDirection(1);
            start(maxOverflow);
          }, timing.pauseMs);
          return 0;
        }
        return next;
      });
    }, timing.tickMs);
  };

  // Restart when overflow changes (cursor moved, focus changed, etc.)
  createEffect(() => {
    const ov = overflow();
    options.key?.();
    stop();
    if (ov > 0) {
      bannerPauseTimer = setTimeout(() => start(ov), timing.pauseMs);
    }
  });

  onCleanup(() => stop());

  return bannerOffset;
}
