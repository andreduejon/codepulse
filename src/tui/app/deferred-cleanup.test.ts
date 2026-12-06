import { expect, test } from "bun:test";
import { deferredCleanup } from "./deferred-cleanup";

test("the cache cleanup runs once when due, and waits while the cache screen holds it", () => {
  let runs = 0;
  let held = false;
  const cleanup = deferredCleanup(
    () => runs++,
    () => held,
  );
  // Nothing before it is due.
  cleanup.check();
  expect(runs).toBe(0);
  // Due while the screen is open: it waits.
  held = true;
  cleanup.due();
  expect(runs).toBe(0);
  // The screen closes: it runs, once.
  held = false;
  cleanup.check();
  cleanup.check();
  expect(runs).toBe(1);
});
