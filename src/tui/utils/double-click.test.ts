import { expect, test } from "bun:test";
import { DOUBLE_CLICK_MS, doubleClicks, dropRepeatSelection } from "./double-click";

test("a second click on the same thing soon after the first is a double click; a third starts over", () => {
  let now = 1000;
  const isDouble = doubleClicks(() => now);
  expect(isDouble("a")).toBe(false);
  now += 100;
  expect(isDouble("a")).toBe(true);
  now += 100;
  expect(isDouble("a")).toBe(false); // A third click is a first again.
  now += 100;
  expect(isDouble("b")).toBe(false); // Another thing: a first click.
  now += DOUBLE_CLICK_MS + 1;
  expect(isDouble("b")).toBe(false); // Too late: a first click again.
  now += 50;
  expect(isDouble("b")).toBe(true);
});

test("a repeated click's word or line selection goes; a single click's, which a drag extends, stays", () => {
  const renderer = (behavior: string | null) => {
    let selection = behavior ? { behavior } : null;
    return {
      getSelection: () => selection,
      clearSelection: () => {
        selection = null;
      },
    };
  };
  for (const [behavior, kept] of [
    ["word", false],
    ["line", false],
    ["cell", true],
  ] as const) {
    const r = renderer(behavior);
    dropRepeatSelection(r);
    expect(r.getSelection() !== null).toBe(kept);
  }
});
