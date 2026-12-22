/**
 * The fetch lifecycle on its own, without Solid: plain values for the app's state, a clock and timers moved by hand.
 */
import { expect, test } from "bun:test";
import { settle } from "../testing/wait";
import {
  FetchLifecycle,
  FOCUS_STALE_MS,
  type LifecycleProvider,
  type ProviderFetchArgs,
  UNFOCUSED_SLOWDOWN,
} from "./fetch-lifecycle";

function harness(options: { view?: string; interval?: number; fail?: boolean; hold?: Promise<void> } = {}) {
  const app = {
    view: options.view ?? "git",
    repoPath: "/repo",
    rows: [{ commit: { hash: "a".repeat(40) } }],
    interval: options.interval ?? 0,
    suspended: false,
    unfocused: false,
  };
  let time = 1_000;
  const timers = new Map<number, { run: () => void; ms: number }>();
  let nextTimer = 1;
  const calls: { kind: "initial" | "refresh"; args: ProviderFetchArgs }[] = [];
  let fail = options.fail ?? false;
  let lifecycle!: FetchLifecycle;
  const provider: LifecycleProvider = {
    providerId: "ci",
    isAvailable: () => true,
    isBackgroundReady: () => true,
    queriedSHAs: new Set(),
    skipShaBackground: true,
    reportUnavailable: () => {},
    runInitialFetch: async args => {
      calls.push({ kind: "initial", args });
      await options.hold;
      lifecycle.noteFetchStarted();
      lifecycle.noteFetchResult(!fail);
    },
    runRefresh: async args => {
      calls.push({ kind: "refresh", args });
      lifecycle.noteRefreshSettled();
      lifecycle.noteFetchResult(!fail);
    },
    onResetCaches: () => {},
  };
  lifecycle = new FetchLifecycle(
    {
      view: () => app.view,
      repoPath: () => app.repoPath,
      graphRows: () => app.rows,
      autoRefreshInterval: () => app.interval,
      unfocused: () => app.unfocused,
      suspended: () => app.suspended,
      untracked: fn => fn(),
      now: () => time,
      setInterval: (run, ms) => {
        const id = nextTimer++;
        timers.set(id, { run, ms });
        return id;
      },
      clearInterval: id => timers.delete(id as number),
      onReset: () => {},
      onActiveFetches: () => {},
    },
    provider,
  );
  return {
    app,
    lifecycle,
    calls,
    timers,
    setFail: (value: boolean) => {
      fail = value;
    },
    /** Moves the clock on and fires every timer due by then. */
    later: (ms: number) => {
      time += ms;
      for (const timer of [...timers.values()]) if (timer.ms <= ms) timer.run();
    },
    settle,
  };
}

test("its view fetches once, showing status; the Dashboard fetches quietly; another view asks nothing", async () => {
  const h = harness();
  h.lifecycle.onViewChange();
  expect(h.calls).toHaveLength(0);
  h.app.view = "ci";
  h.lifecycle.onViewChange();
  await h.settle();
  expect(h.calls.map(call => [call.kind, call.args.showStatus])).toEqual([["initial", true]]);
  // Back soon: not stale yet, nothing asked.
  h.app.view = "dashboard";
  h.lifecycle.onViewChange();
  expect(h.calls).toHaveLength(1);
});

test("auto refresh runs on its timer while watched, and stops when the view goes", async () => {
  const h = harness({ view: "ci", interval: 60_000 });
  h.lifecycle.onViewChange();
  await h.settle();
  h.later(60_000);
  await h.settle();
  expect(h.calls.map(call => call.kind)).toEqual(["initial", "refresh"]);
  h.app.view = "git";
  h.lifecycle.onViewChange();
  expect(h.timers.size).toBe(0);
});

test("after two failures a quiet refresh waits out the backoff; a Reload asks at once", async () => {
  const h = harness({ view: "dashboard", fail: true });
  h.lifecycle.onViewChange();
  await h.settle();
  await h.lifecycle.fetchRefresh(undefined, true, true);
  expect(h.calls).toHaveLength(2);
  // A minute of backoff: 40 seconds on, a quiet refresh asks nothing.
  h.later(40_000);
  await h.lifecycle.fetchRefresh();
  expect(h.calls).toHaveLength(2);
  // A Reload shows status and asks anyway.
  h.setFail(false);
  await h.lifecycle.fetchRefresh(undefined, true, true);
  expect(h.calls).toHaveLength(3);
});

test("disposed while a Reload runs: what returns late starts no timer, and nothing asks again", async () => {
  let release!: () => void;
  const hold = new Promise<void>(resolve => {
    release = resolve;
  });
  const h = harness({ view: "ci", interval: 60_000, hold });
  // As refreshProviderWindow does: the window again, then auto refresh for its own view.
  const reload = h.lifecycle.fetchInitial(undefined, undefined, true, true).then(h.lifecycle.startAutoRefresh);
  await h.settle();
  h.lifecycle.dispose();
  release();
  await reload;
  expect(h.timers.size).toBe(0);
  await h.lifecycle.fetchRefresh(undefined, true, true);
  h.lifecycle.onViewChange();
  expect(h.calls).toHaveLength(1);
  expect(h.timers.size).toBe(0);
});

test("a Reload during a fetch runs after it, and its promise waits until then", async () => {
  let release!: () => void;
  const hold = new Promise<void>(resolve => {
    release = resolve;
  });
  const h = harness({ view: "ci", hold });
  const first = h.lifecycle.fetchInitial(undefined, undefined, true);
  let reloaded = false;
  const reload = h.lifecycle.fetchRefresh(undefined, true, true).then(() => {
    reloaded = true;
  });
  await h.settle();
  expect(h.calls.map(call => call.kind)).toEqual(["initial"]);
  expect(reloaded).toBe(false);
  release();
  await first;
  await reload;
  expect(reloaded).toBe(true);
  expect(h.calls.map(call => call.kind)).toEqual(["initial", "refresh"]);
});

test("a fetch queued behind another is dropped when its caller stops first: leaving the view asks nothing after", async () => {
  let release!: () => void;
  const hold = new Promise<void>(resolve => {
    release = resolve;
  });
  const h = harness({ hold });
  const background = h.lifecycle.fetchInitial(undefined, ["b".repeat(40)]);
  h.app.view = "ci";
  h.lifecycle.onViewChange();
  // A quiet catch-up queued too: it has no view to leave, so it still runs.
  void h.lifecycle.fetchInitial(undefined, ["c".repeat(40)]);
  h.app.view = "git";
  h.lifecycle.onViewChange();
  release();
  await background;
  await h.settle();
  expect(h.calls.map(call => [call.kind, call.args.showStatus, call.args.shas])).toEqual([
    ["initial", false, ["b".repeat(40)]],
    ["initial", false, ["c".repeat(40)]],
  ]);
});

test("another window in focus: it polls a quarter as often; back in focus, what is stale fetches at once", async () => {
  const h = harness({ view: "ci", interval: 120_000 });
  h.lifecycle.onViewChange();
  await h.settle();
  const refreshes = () => h.calls.filter(call => call.kind === "refresh").length;
  // In focus: every interval.
  h.later(120_000);
  await h.settle();
  expect(refreshes()).toBe(1);
  // Unfocused: only once the slowdown's time has passed since the last fetch.
  h.app.unfocused = true;
  for (let tick = 1; tick < UNFOCUSED_SLOWDOWN; tick++) {
    h.later(120_000);
    await h.settle();
  }
  expect(refreshes()).toBe(1);
  h.later(120_000);
  await h.settle();
  expect(refreshes()).toBe(2);
  // Focus back: older than its interval fetches at once (auto refresh would have); a fresh one doesn't.
  h.later(60_000);
  h.app.unfocused = false;
  h.lifecycle.onFocusChange();
  await h.settle();
  expect(refreshes()).toBe(2);
  h.app.unfocused = true;
  h.lifecycle.onFocusChange();
  h.later(90_000);
  h.app.unfocused = false;
  h.lifecycle.onFocusChange();
  await h.settle();
  expect(refreshes()).toBe(3);
  // Another view: focus back asks nothing.
  h.app.view = "git";
  h.later(FOCUS_STALE_MS * 10);
  h.lifecycle.onFocusChange();
  await h.settle();
  expect(refreshes()).toBe(3);
});

test("focus back during a backoff after failures asks nothing, also on the provider's own tab: it waits as the polling does", async () => {
  const h = harness({ view: "ci", interval: 120_000 });
  h.lifecycle.onViewChange();
  await h.settle();
  // Then two failures in a row: a backoff of a minute.
  h.setFail(true);
  h.later(120_000);
  await h.settle();
  h.later(120_000);
  await h.settle();
  const asked = h.calls.length;
  expect(asked).toBe(3);
  h.later(FOCUS_STALE_MS + 1);
  h.app.unfocused = true;
  h.lifecycle.onFocusChange();
  h.app.unfocused = false;
  h.lifecycle.onFocusChange();
  await h.settle();
  expect(h.calls).toHaveLength(asked);
});

test("focus back fetches only what auto refresh would have by now: never with it off, not before its interval", async () => {
  const off = harness({ view: "ci", interval: 0 });
  off.lifecycle.onViewChange();
  await off.settle();
  off.later(10 * 60_000);
  off.app.unfocused = false;
  off.lifecycle.onFocusChange();
  await off.settle();
  expect(off.calls.filter(call => call.kind === "refresh")).toHaveLength(0);
  const slow = harness({ view: "ci", interval: 10 * 60_000 });
  slow.lifecycle.onViewChange();
  await slow.settle();
  slow.later(FOCUS_STALE_MS * 2);
  slow.lifecycle.onFocusChange();
  await slow.settle();
  expect(slow.calls.filter(call => call.kind === "refresh")).toHaveLength(0);
});
