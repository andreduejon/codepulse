/** A label too long for its room scrolls out and back, then rests: an idle screen draws nothing. */
import { expect, test } from "bun:test";
import { createComputed, createRoot, createSignal } from "solid-js";
import { pause, waitFor } from "../../testing/wait";
import { BANNER_PASSES, useBannerScroll } from "./use-banner-scroll";

test("a long label scrolls out and back twice, then rests at its start until its overflow changes", async () => {
  const offsets: number[] = [];
  const [overflow, setOverflow] = createSignal(2);
  const [selected, setSelected] = createSignal("first");
  const dispose = createRoot(dispose => {
    const offset = useBannerScroll(overflow, { key: selected, timing: { tickMs: 1, pauseMs: 1 } });
    // Every offset the label is drawn at, in order: each change, as it happens.
    createComputed(() => offsets.push(offset()));
    return dispose;
  });
  const changes = () => offsets.filter((value, index) => index === 0 || value !== offsets[index - 1]);
  try {
    // Out to the end (2) and back to the start, twice.
    await waitFor(() => changes().filter(value => value === 2).length === BANNER_PASSES && changes().at(-1) === 0);
    const settled = offsets.length;
    // Before checking that nothing more happens: it rests at 0.
    await pause(50);
    expect(offsets.slice(settled).every(value => value === 0)).toBe(true);
    expect(changes().filter(value => value === 2)).toHaveLength(BANNER_PASSES);
    // Another row: it scrolls again.
    const before = offsets.length;
    setOverflow(3);
    // It reaches the new end (recorded as it happens: the end lasts only a moment).
    await waitFor(() => offsets.slice(before).includes(3));
    // Another row overflowing by as much: it scrolls too.
    await waitFor(() => changes().at(-1) === 0 && changes().filter(value => value === 3).length === 2);
    const again = offsets.length;
    setSelected("second");
    await waitFor(() => offsets.slice(again).includes(3));
  } finally {
    dispose();
  }
});
