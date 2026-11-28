import { expect, test } from "bun:test";
import { DOUBLE_CLICK_MS, doubleClicks } from "./double-click";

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
