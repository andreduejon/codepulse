import type { ScrollBoxRenderable } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { type Accessor, createMemo, createSignal, onCleanup, untrack } from "solid-js";
import { itemOffsets, scrollDeltaFor, visibleRange } from "../../core/scroll-window";

const OVERSCAN = 20;

export function useScrollWindow(opts: {
  /** Variable per-item heights; return null (or omit) to use O(1) uniform 1-row math with `count`. */
  heights?: Accessor<readonly number[] | null>;
  count?: Accessor<number>;
  screenHeight: Accessor<number>;
  overscan?: number;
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

  function apply(index: number, padding: number): boolean {
    const o = untrack(offsets);
    const n = o ? o.length - 1 : untrack(totalCount);
    const token = o ?? n;
    if (!box || box.isDestroyed || laidOut !== token || index < 0 || index >= n) return false;
    const height = box.viewport.height;
    if (!Number.isFinite(height) || height <= 0) return false;
    const itemTop = o ? o[index] : index;
    const itemHeight = o ? o[index + 1] - o[index] : 1;
    const delta = scrollDeltaFor(itemTop, itemHeight, box.scrollTop, height, padding);
    if (delta !== 0) box.scrollBy({ x: 0, y: delta });
    return true;
  }

  const range = createMemo(
    () => {
      const o = offsets();
      if (o) return visibleRange(o, top(), opts.screenHeight(), overscan);
      const n = totalCount();
      if (n <= 0) return { start: 0, end: 0 };
      const start = Math.min(n - 1, Math.floor(Math.max(0, top() - overscan)));
      const end = Math.max(start, Math.min(n, Math.ceil(top() + opts.screenHeight() + overscan)));
      return { start, end };
    },
    undefined,
    { equals: (a, b) => a.start === b.start && a.end === b.end },
  );

  return {
    attach: (scrollbox: ScrollBoxRenderable) => {
      if (scrollbox === box) return;
      release();
      box = scrollbox;
      scrollbox.verticalScrollBar.on("change", follow);
      setTop(scrollbox.scrollTop);
    },
    range,
    before: () => {
      const o = offsets();
      return o ? (o[range().start] ?? 0) : range().start;
    },
    after: () => {
      const o = offsets();
      return o ? (o.at(-1) ?? 0) - (o[range().end] ?? 0) : totalCount() - range().end;
    },
    scrollIntoView: (index: number, padding = 1): boolean => {
      if (index < 0 || index >= untrack(totalCount)) return false;
      pending = null;
      if (apply(index, padding)) return true;
      pending = { index, padding, frames: 10 };
      renderer.requestRender();
      return true;
    },
  };
}
