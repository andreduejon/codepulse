import { expect, test } from "bun:test";
import { mapLimited } from "./limited";

test("works over every item a few at a time, its results in the items' order", async () => {
  let running = 0;
  let most = 0;
  const results = await mapLimited([30, 10, 20, 0, 5], 2, async ms => {
    running++;
    most = Math.max(most, running);
    await new Promise(resolve => queueMicrotask(() => resolve(ms)));
    running--;
    return ms * 2;
  });
  expect(results).toEqual([60, 20, 40, 0, 10]);
  expect(most).toBe(2);
  expect(await mapLimited([], 3, async () => 1)).toEqual([]);
});
