import type { ScrollBoxRenderable } from "@opentui/core";
import { createSignal, onCleanup } from "solid-js";

/** `↑↓ more`, the longest the marker says: its width, fixed, so `more` never moves. */
export const MORE_WIDTH = 7;

/** The marker under a list that scrolls: one arrow for each way there is more, `more` always in the same column. */
export function moreLabel(above: boolean, below: boolean): string {
  if (above && below) return "↑↓ more";
  if (above) return "↑  more";
  return below ? "↓  more" : "";
}

/**
 * Which way a scrollbox has more than it shows, told as it scrolls, its content grows or its viewport resizes: the
 * marker under a list whose rows are measured as they draw (wrapped lines), not counted.
 */
export function useScrollMore() {
  const [more, setMore] = createSignal("");
  let box: ScrollBoxRenderable | undefined;
  const follow = () => {
    if (!box) return;
    const top = box.scrollTop;
    setMore(moreLabel(top > 0.5, box.scrollHeight - top - box.viewport.height > 0.5));
  };
  const release = () => {
    box?.verticalScrollBar.off("change", follow);
    box?.content.off("resize", follow);
    box?.viewport.off("resize", follow);
    box = undefined;
  };
  onCleanup(release);
  return {
    /** The scrollbox to follow (its ref). */
    attach: (scrollbox: ScrollBoxRenderable) => {
      if (scrollbox === box) return;
      release();
      box = scrollbox;
      scrollbox.verticalScrollBar.on("change", follow);
      scrollbox.content.on("resize", follow);
      scrollbox.viewport.on("resize", follow);
      follow();
    },
    /** `↑  more`, `↓  more`, `↑↓ more`, or empty when it all shows. */
    more,
  };
}
