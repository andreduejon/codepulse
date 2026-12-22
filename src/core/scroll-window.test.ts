import { expect, test } from "bun:test";
import { itemOffsets, keepsRange, scrollDeltaFor, visibleRange } from "./scroll-window";

test("offsets are where each item starts, and the last one is the total height", () => {
  expect(itemOffsets([2, 1, 3])).toEqual([0, 2, 3, 6]);
  expect(itemOffsets([])).toEqual([0]);
});

test("the visible range holds the items that overlap the screen, with the overscan around it", () => {
  const offsets = itemOffsets(Array.from({ length: 100 }, () => 2));
  expect(visibleRange(offsets, 0, 10, 0)).toEqual({ start: 0, end: 5 });
  // Line 11 is the second line of item 5: items 5 to 10 overlap lines 11 to 20.
  expect(visibleRange(offsets, 11, 10, 0)).toEqual({ start: 5, end: 11 });
  expect(visibleRange(offsets, 11, 10, 4)).toEqual({ start: 3, end: 13 });
  expect(visibleRange(offsets, 190, 20, 4)).toEqual({ start: 93, end: 100 });
  expect(visibleRange(itemOffsets([]), 0, 10, 4)).toEqual({ start: 0, end: 0 });
});

test("the scroll delta brings an item into view with padding, and is 0 when it shows", () => {
  // The screen shows lines 10 to 19.
  expect(scrollDeltaFor(12, 2, 10, 10, 1)).toBe(0);
  expect(scrollDeltaFor(10, 1, 10, 10, 1)).toBe(-1);
  expect(scrollDeltaFor(18, 2, 10, 10, 1)).toBe(1);
  expect(scrollDeltaFor(40, 2, 10, 10, 1)).toBe(23);
  // Taller than the screen: its top goes to the padding line.
  expect(scrollDeltaFor(40, 30, 10, 10, 1)).toBe(29);
});

test("an item taller than the screen with a focus line shows that line, from above or below", () => {
  // The screen shows lines 10 to 19; the item is lines 30 to 49, its line 15 (45) the one to show.
  expect(scrollDeltaFor(30, 20, 10, 10, 1, 15)).toBe(27);
  expect(scrollDeltaFor(30, 20, 60, 10, 1, 15)).toBe(-16);
  expect(scrollDeltaFor(30, 20, 40, 10, 1, 15)).toBe(0);
});

test("the mounted items stay while the screen keeps half the overscan inside them, and move on by a block near an edge", () => {
  // 1,000 one-line items, a screen of 50, an overscan of 40: from line 100 the items 60 to 190 are mounted.
  const range = { start: 60, end: 190 };
  // Line 120: 60 lines above it mounted, 20 below the screen: the window stays.
  expect(keepsRange(range, null, 1000, 120, 50, 40)).toBe(true);
  // Line 121: 19 below, less than half the overscan: the window moves on.
  expect(keepsRange(range, null, 1000, 121, 50, 40)).toBe(false);
  // Up to line 80, 20 above: it stays. Line 79: it moves.
  expect(keepsRange(range, null, 1000, 80, 50, 40)).toBe(true);
  expect(keepsRange(range, null, 1000, 79, 50, 40)).toBe(false);
  // At the list's ends nothing more can be mounted: the start and the end hold whatever the room.
  expect(keepsRange({ start: 0, end: 90 }, null, 1000, 0, 50, 40)).toBe(true);
  expect(keepsRange({ start: 910, end: 1000 }, null, 1000, 950, 50, 40)).toBe(true);
  // A list now shorter than what was mounted, or nothing mounted, works the range out afresh.
  expect(keepsRange(range, null, 150, 100, 50, 40)).toBe(false);
  expect(keepsRange({ start: 0, end: 0 }, null, 1000, 0, 50, 40)).toBe(false);
});

test("with heights, the room is counted in lines, not items", () => {
  // Two lines each: items 30 to 95 cover lines 60 to 190.
  const offsets = itemOffsets(Array.from({ length: 500 }, () => 2));
  expect(keepsRange({ start: 30, end: 95 }, offsets, 500, 120, 50, 40)).toBe(true);
  expect(keepsRange({ start: 30, end: 95 }, offsets, 500, 121, 50, 40)).toBe(false);
});
