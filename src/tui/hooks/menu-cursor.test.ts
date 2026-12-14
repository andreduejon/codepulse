import { expect, test } from "bun:test";
import { cursorAfterRowsChange } from "./menu-cursor";

// Menu → Prompts: Enabled 0, Scope 1, Copy 2, Reset to default 3, Edit prompt 4.

test("a row turned on above the cursor leaves it on its row: a prompt saved, Reset comes on above it", () => {
  expect(cursorAfterRowsChange({ selectable: [0, 1, 2, 3, 4], target: 4, current: 3 })).toEqual({
    cursor: 4,
    note: true,
  });
});

test("the cursor's row turned off, it goes to the next row it can stop at: Reset used, the prompt under it", () => {
  expect(cursorAfterRowsChange({ selectable: [0, 1, 2, 4], target: 3, current: 3 })).toEqual({ cursor: 3, note: true });
});

test("the last row turned off, the cursor goes to the one before", () => {
  expect(cursorAfterRowsChange({ selectable: [0, 1], target: 2, current: 2 })).toEqual({ cursor: 1, note: true });
});

test("the cursor's row gone, it stays where it was, on the last row at most, and keeps the row for its return", () => {
  expect(cursorAfterRowsChange({ selectable: [0, 1, 2], target: undefined, current: 1 })).toEqual({
    cursor: 1,
    note: false,
  });
  expect(cursorAfterRowsChange({ selectable: [0, 1], target: undefined, current: 4 })).toEqual({
    cursor: 1,
    note: false,
  });
});

test("no row to stop at: the cursor at the start", () => {
  expect(cursorAfterRowsChange({ selectable: [], target: 2, current: 3 })).toEqual({ cursor: 0, note: false });
});
