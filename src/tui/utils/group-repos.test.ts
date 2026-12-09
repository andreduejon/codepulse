import { expect, test } from "bun:test";
import { fitProjectWindow } from "./group-repos";

// Each name is 10 columns: a badge takes 12, one column between badges.
const names = ["project-01", "project-02", "project-03", "project-04", "project-05"];

test("as many projects as fit, at most three, around the current one, with what is hidden counted", () => {
  // Three badges (38) and both arrows (` ◂ ` and ` ▸ `, 3 + 1 each): 46.
  expect(fitProjectWindow(names, 2, 46)).toEqual({ start: 1, size: 3 });
  // One column less: two, from the current one, and the arrows.
  expect(fitProjectWindow(names, 2, 45)).toEqual({ start: 2, size: 2 });
  // Never none: the current one, also when even it does not fit.
  expect(fitProjectWindow(names, 2, 5)).toEqual({ start: 2, size: 1 });
});

test("a short group that fits shows whole without arrows; at an end the window does not run past it", () => {
  expect(fitProjectWindow(names.slice(0, 3), 0, 38)).toEqual({ start: 0, size: 3 });
  // One column less: two, and the arrows (25 + 8).
  expect(fitProjectWindow(names.slice(0, 3), 0, 37)).toEqual({ start: 0, size: 2 });
  expect(fitProjectWindow(names, 4, 100)).toEqual({ start: 2, size: 3 });
});

test("where the arrows moved the window, it stays, kept inside the group", () => {
  expect(fitProjectWindow(names, 0, 100, 2)).toEqual({ start: 2, size: 3 });
  expect(fitProjectWindow(names, 0, 100, 9)).toEqual({ start: 2, size: 3 });
});
