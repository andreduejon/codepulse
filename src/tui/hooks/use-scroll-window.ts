/**
 * A scrollbox that mounts only the items near the screen (core/scroll-window.ts): give it the items' heights, put
 * `before()` lines of space above the shown items and `after()` below them, and render `range()`. It follows the
 * scrollbox's scroll position, so scrolling by key, wheel or `scrollIntoView` brings the next items in.
 */
import type { ScrollBoxRenderable } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { type Accessor, createMemo, createSignal, onCleanup, untrack } from "solid-js";
import { itemOffsets, keepsRange, scrollDeltaFor, visibleRange } from "../../core/scroll-window";

/** Lines mounted beyond the screen on both sides: a page of keys or a wheel turn finds them there. */
const OVERSCAN = 40;

export function useScrollWindow(opts: {
  /** Variable per-item heights; return null (or omit) to use O(1) uniform 1-row math with `count`. */
  heights?: Accessor<readonly number[] | null>;
  count?: Accessor<number>;
  /** At least the scrollbox's height; the terminal's height will do. */
  screenHeight: Accessor<number>;
  overscan?: number;
  /** The line of an item taller than the screen that a scroll to it shows (`scrollDeltaFor`'s `focus`). */
  focusLine?: (index: number) => number;
}) {
  const overscan = opts.overscan ?? OVERSCAN;
  const offsets = createMemo(() => {
    const h = opts.heights?.();
    return h ? itemOffsets(h) : null;
  });
  const totalCount = () => {
    const o = offsets();
    return o ? o.length - 1 : (opts.count?.() ?? 0);
  };
  const [top, setTop] = createSignal(0);
  let box: ScrollBoxRenderable | undefined;
  const follow = ({ position }: { position: number }) => setTop(position);
  const release = () => box?.verticalScrollBar.off("change", follow);
  onCleanup(release);

  // Frame callbacks run before each paint: a scroll requested on a layout change waits one frame so offsets match.
  const renderer = useRenderer();
  let painting: readonly number[] | number | null = null;
  let laidOut: readonly number[] | number | null = null;
  /** A scroll waiting for the layout, and the frames it has left (an item that went never gets there). */
  let pending: { index: number; padding: number; frames: number } | null = null;
  const layoutToken = () => untrack(offsets) ?? untrack(totalCount);
  const onFrame = async () => {
    laidOut = painting;
    painting = layoutToken();
    if (!pending) return;
    if (apply(pending.index, pending.padding) || --pending.frames <= 0) pending = null;
    else renderer.requestRender();
  };
  renderer.setFrameCallback(onFrame);
  onCleanup(() => renderer.removeFrameCallback(onFrame));

  /** Scrolls now when the layout holds the current offsets; false otherwise. */
  function apply(index: number, padding: number): boolean {
    const o = untrack(offsets);
    const n = o ? o.length - 1 : untrack(totalCount);
    const token = o ?? n;
    if (!box || box.isDestroyed || laidOut !== token || index < 0 || index >= n) return false;
    const height = box.viewport.height;
    if (!Number.isFinite(height) || height <= 0) return false;
    const itemTop = o ? o[index] : index;
    const itemHeight = o ? o[index + 1] - o[index] : 1;
    const focus = untrack(() => opts.focusLine?.(index));
    const delta = scrollDeltaFor(itemTop, itemHeight, box.scrollTop, height, padding, focus);
    if (delta !== 0) box.scrollBy({ x: 0, y: delta });
    return true;
  }

  /** The layout the range was worked out for: another (the list, its heights, the screen) works it out afresh. */
  let rangeLayout: { offsets: readonly number[] | null; count: number; height: number } | null = null;
  const range = createMemo<{ start: number; end: number }>(
    previous => {
      const o = offsets();
      const n = totalCount();
      const height = opts.screenHeight();
      const at = top();
      const sameLayout = rangeLayout?.offsets === o && rangeLayout.count === n && rangeLayout.height === height;
      rangeLayout = { offsets: o, count: n, height };
      // Scrolling within the mounted items keeps them: the window moves by a block near its edge, not at each line.
      if (sameLayout && keepsRange(previous, o, n, at, height, overscan)) return previous;
      if (o) return visibleRange(o, at, height, overscan);
      if (n <= 0) return { start: 0, end: 0 };
      const start = Math.min(n - 1, Math.floor(Math.max(0, at - overscan)));
      const end = Math.max(start, Math.min(n, Math.ceil(at + height + overscan)));
      return { start, end };
    },
    { start: 0, end: 0 },
    { equals: (a, b) => a.start === b.start && a.end === b.end },
  );

  return {
    /** The scrollbox to follow (its ref). */
    attach: (scrollbox: ScrollBoxRenderable) => {
      if (scrollbox === box) return;
      release();
      box = scrollbox;
      scrollbox.verticalScrollBar.on("change", follow);
      setTop(scrollbox.scrollTop);
    },
    range,
    /** Lines of space above the shown items. */
    before: () => {
      const o = offsets();
      return o ? (o[range().start] ?? 0) : range().start;
    },
    /** Lines of space below the shown items. */
    after: () => {
      const o = offsets();
      return o ? (o.at(-1) ?? 0) - (o[range().end] ?? 0) : totalCount() - range().end;
    },
    /**
     * Scrolls an item into view with `padding` lines around it, now or once the layout holds the items as they are
     * (they just changed). False for an item that isn't there.
     */
    scrollIntoView: (index: number, padding = 1): boolean => {
      // Untracked: an effect that scrolls to a row must not run again for every change of the list.
      if (index < 0 || index >= untrack(totalCount)) return false;
      pending = null;
      if (apply(index, padding)) return true;
      pending = { index, padding, frames: 10 };
      renderer.requestRender();
      return true;
    },
  };
}
