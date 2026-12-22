import { expect, test } from "bun:test";
import { eventually, pause, settle, waitFor, waitForFrame } from "./wait";

test("waitFor returns once the check returns a value; nothing (undefined) is not yet", async () => {
  let ready = false;
  setTimeout(() => {
    ready = true;
  }, 30);
  expect(await waitFor(() => ready)).toBe(true);
  let count = 0;
  expect(await waitFor(() => (++count >= 3 ? `after ${count}` : null))).toBe("after 3");
  const badges = new Map<string, number>();
  setTimeout(() => badges.set("other", 2), 20);
  expect(await waitFor(() => badges.get("other"))).toBe(2);
});

test("eventually returns once its expect passes", async () => {
  let value = 0;
  setTimeout(() => {
    value = 2;
  }, 20);
  await eventually(() => expect(value).toBe(2));
  expect(value).toBe(2);
});

test("waitFor fails after its time with the check's own error, or names what it waited for", async () => {
  const started = Date.now();
  await expect(eventually(() => expect(1).toBe(2), { timeoutMs: 50 })).rejects.toThrow("toBe");
  expect(Date.now() - started).toBeLessThan(1_000);
  await expect(waitFor(() => false, { timeoutMs: 50, what: "the watch to restart" })).rejects.toThrow(
    "Waited 50 ms for the watch to restart",
  );
});

test("waitFor doesn't count a stalled process against its time: the app couldn't run either", async () => {
  let ready = false;
  // The runner stops the process past the wait's whole time; what the app had under way finishes a turn after, behind
  // the poll that was due during the stall (Windows runs due timers before finished I/O).
  // The stall outlasts the wait (600 ms against 500): a wait counting it would fail. The wait's cap, twice its time,
  // leaves 400 ms for a slow runner after it.
  setTimeout(() => {
    const end = performance.now() + 600;
    while (performance.now() < end) {}
    setTimeout(() => {
      ready = true;
    }, 0);
  }, 10);
  expect(await waitFor(() => ready, { timeoutMs: 500 })).toBe(true);
});

test("waitFor still fails, with what it waited for, when the app keeps blocking itself", async () => {
  const blocking = setInterval(() => {
    const end = performance.now() + 300;
    while (performance.now() < end) {}
  }, 1);
  try {
    const started = performance.now();
    await expect(waitFor(() => false, { timeoutMs: 200, what: "nothing" })).rejects.toThrow("for nothing");
    expect(performance.now() - started).toBeLessThan(2_000);
  } finally {
    clearInterval(blocking);
  }
});

test("settle lets promises that resolve now run their callbacks, however many steps they take", async () => {
  const seen: string[] = [];
  Promise.resolve()
    .then(() => Promise.resolve())
    .then(() => pause(0))
    .then(() => seen.push("done"));
  await settle();
  expect(seen).toEqual(["done"]);
});

test("settle draws frames until the screen stops changing", async () => {
  let frames = 0;
  const setup = {
    renderOnce: async () => {
      frames++;
    },
    // The text needs three frames to reach its last shape, as a measure-then-cut layout does.
    captureCharFrame: () => `frame ${Math.min(frames, 3)}`,
  };
  await settle(setup);
  expect(setup.captureCharFrame()).toBe("frame 3");
});

test("waitForFrame draws until the screen shows what the check wants, and returns that screen", async () => {
  let text = "loading";
  setTimeout(() => {
    text = "CI #812";
  }, 30);
  const setup = { renderOnce: async () => {}, captureCharFrame: () => text };
  expect(await waitForFrame(setup, "CI #812")).toBe("CI #812");
  expect(await waitForFrame(setup, frame => !frame.includes("loading"))).toBe("CI #812");
});

test("pause waits the time it is given", async () => {
  const started = performance.now();
  await pause(20);
  expect(performance.now() - started).toBeGreaterThanOrEqual(15);
});
