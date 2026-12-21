import { RendererContext } from "@opentui/solid";
import type { Accessor } from "solid-js";
import { createEffect, createSignal, onCleanup, useContext } from "solid-js";

/** Scrolling speed: shift 1 char every N ms. */
const BANNER_TICK_MS = 200;
/** Pause at each end before reversing (ms). */
const BANNER_PAUSE_MS = 1500;
/**
 * Passes (out to the end and back) before the text rests at its start: enough to read it, and an idle screen then draws
 * nothing (a scrolling label redrew it 5 times a second for as long as it was selected).
 */
export const BANNER_PASSES = 2;

/**
 * Shared hook for cursor-aware banner scrolling.
 *
 * Drives a back-and-forth text scroll when content overflows its visible area.
 * The caller provides a reactive `overflow` accessor that returns:
 *   - A positive number (chars beyond visible width) to scroll
 *   - 0 or negative to stop scrolling (text fits)
 *
 * Returns `bannerOffset()` — the current character offset to apply
 * when rendering (e.g. `text.substring(offset, offset + visibleWidth)`).
 *
 * It holds still while text on the screen is selected (a drag, and its copy's mark after): the mark stays on the
 * columns it was dragged over, so the text under them is what was dragged over, and what is copied.
 *
 * After `BANNER_PASSES` passes it rests at the start. It starts again when the overflow value changes (another row, a
 * resize), and cleans up timers on unmount.
 */
export function useBannerScroll(
  overflow: Accessor<number>,
  options: {
    /**
     * What is scrolled (the selected row): another one starts again, also when it overflows by as much as the last.
     * Without it, a text read in `overflow` itself does the same.
     */
    key?: Accessor<unknown>;
    /** Its timing, for tests: a shift every `tickMs`, a rest of `pauseMs` at each end. */
    timing?: { tickMs: number; pauseMs: number };
  } = {},
): Accessor<number> {
  const timing = options.timing ?? { tickMs: BANNER_TICK_MS, pauseMs: BANNER_PAUSE_MS };
  /** Read at each step, not followed: a selection is OpenTUI's, not a signal. None in a plain test. */
  const renderer = useContext(RendererContext);
  const [bannerOffset, setBannerOffset] = createSignal(0);
  const [bannerDirection, setBannerDirection] = createSignal<1 | -1>(1);
  let bannerTimer: ReturnType<typeof setInterval> | undefined;
  let bannerPauseTimer: ReturnType<typeof setTimeout> | undefined;
  /** Passes done since it last started: a plain variable, as only the timers read it. */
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
        if (renderer?.hasSelection) return prev;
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
