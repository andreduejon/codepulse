import { expect, test } from "bun:test";
import { limiter, mapLimited } from "./limited";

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

test("a limit shared by callers runs at most its size at once, and goes on after a failure", async () => {
  const limit = limiter(2);
  let running = 0;
  let most = 0;
  const work = (value: number) =>
    limit(async () => {
      running++;
      most = Math.max(most, running);
      await new Promise(resolve => queueMicrotask(() => resolve(null)));
      running--;
      return value;
    });
  expect(await Promise.all([1, 2, 3, 4, 5].map(work))).toEqual([1, 2, 3, 4, 5]);
  expect(most).toBe(2);
  expect(running).toBe(0);
  await expect(limit(async () => Promise.reject(new Error("failed")))).rejects.toThrow("failed");
  expect(await limit(async () => "after a failure")).toBe("after a failure");
});
