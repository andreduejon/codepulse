import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRoot, createSignal } from "solid-js";
import { closeProviderCaches, onProviderCacheWrite } from "../../adapters/cache/sha-sqlite-cache";
import { GitHubCache } from "../../adapters/github/cache";
import type { DashboardEvent } from "../../core/dashboard/events";
import type { DashboardSettings } from "../../core/dashboard-settings";
import { RECENT_APPS } from "../../core/recent";
import { removeFolder } from "../../testing/remove-folder";
import { pause, settle, waitFor } from "../../testing/wait";
import { tickClock } from "../utils/clock";
import { type DashboardApp, useDashboard } from "./use-dashboard";

const NOW = Date.parse("2026-03-02T11:00:00Z");
const event = (app: string, minutesAgo: number): DashboardEvent => ({
  id: `${app}:${minutesAgo}`,
  app,
  source: "git",
  time: NOW - minutesAgo * 60_000,
  status: null,
  text: `${app} ${minutesAgo}`,
  sha: "a".repeat(40),
});
/** Past the dashboard's wait after a cache write or a graph change (300 ms), when nothing should load. */
const afterReloadDelay = () => pause(400);

const SHOP: DashboardApp = { path: "/shop", name: "shop" };
const WEB: DashboardApp = { path: "/web", name: "web" };

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const finish of cleanup.splice(0).reverse()) await finish();
});

function dashboard(
  events: DashboardEvent[],
  settings: DashboardSettings = { enabled: true, windowDays: 7, mode: "most recent" },
  /** Off, it reads the app's clock, as it runs. */
  ownClock = true,
) {
  const [active, setActive] = createSignal(false);
  const [app, setApp] = createSignal(SHOP);
  const [config, setConfig] = createSignal(settings);
  const [graph, setGraph] = createSignal(0);
  const [now, setNow] = createSignal(NOW);
  const loads: { app: string; since: number }[] = [];
  const state = createRoot(dispose => {
    cleanup.push(dispose);
    return useDashboard({
      onCacheWrite: onProviderCacheWrite,
      app,
      active,
      settings: config,
      onSettingsChange: setConfig,
      changes: graph,
      ...(ownClock ? { now } : {}),
      load: async (path, options) => {
        loads.push({ app: path, since: options.since });
        return events.filter(item => item.app === path && item.time >= options.since);
      },
    });
  });
  return { state, setActive, setApp, setConfig, setGraph, setNow, loads };
}

test("an open Dashboard drops what grows older than its window as time passes, without reading again", async () => {
  const scan = (id: string, onBranchTip: boolean) => ({
    ...event("/shop", 6 * 24 * 60),
    id,
    staleAt: NOW - 24 * 60 * 60_000,
    onBranchTip,
  });
  const d = dashboard([event("/shop", 5), event("/shop", 3 * 24 * 60), scan("stale tip", true), scan("older", false)]);
  d.setActive(true);
  await settle();
  expect(d.state.allEvents().map(item => item.id)).toEqual(["/shop:5", "/shop:4320", "stale tip", "older"]);
  // Five days on: the three-day-old event is past the 7-day window, and the scan of a commit since built on. The
  // stale tip scan stays (what the branch has).
  d.setNow(NOW + 5 * 24 * 60 * 60_000);
  expect(d.state.allEvents().map(item => item.id)).toEqual(["/shop:5", "stale tip"]);
  expect(d.loads).toHaveLength(1);
});

test("on the app's clock, a minute's tick doesn't sort the events again: the window and staleness tick every 5 minutes", async () => {
  // 12:01: a tick a minute later stays in the same 5-minute bucket.
  let time = Date.parse("2026-03-02T12:01:00Z");
  const clock = spyOn(Date, "now").mockImplementation(() => time);
  // The clock's buckets start at the mocked time.
  tickClock();
  try {
    const failed = { ...event("/shop", 30), id: "fail", status: "fail" as const, subject: "ci", branch: "main" };
    const passed = { ...event("/shop", 10), id: "pass", status: "pass" as const, subject: "ci", branch: "main" };
    const d = dashboard(
      [
        { ...failed, time: time - 30 * 60_000 },
        { ...passed, time: time - 10 * 60_000 },
      ],
      undefined,
      false,
    );
    d.setActive(true);
    await settle();
    const before = d.state.allEvents();
    expect(before.find(item => item.id === "fail")?.fixedBy).toBeDefined();
    time += 60_000;
    tickClock();
    expect(d.state.allEvents()).toBe(before);
    time += 5 * 60_000;
    tickClock();
    expect(d.state.allEvents()).not.toBe(before);
  } finally {
    clock.mockRestore();
  }
});

test("reads only once shown; the cursor starts on the newest event and skips date rows", async () => {
  const d = dashboard([event("/shop", 5), event("/shop", 10), event("/shop", 25 * 60)]);
  await settle();
  expect(d.loads).toEqual([]);
  d.setActive(true);
  await settle();
  expect(d.loads.map(load => load.app)).toEqual(["/shop"]);
  expect(d.state.rows().map(row => row.kind)).toEqual(["date", "event", "event", "date", "event"]);
  expect(d.state.cursor()).toBe(1);
  d.state.move(2);
  expect(d.state.cursor()).toBe(4);
  d.state.move(1);
  expect(d.state.cursor()).toBe(4);
  d.state.moveToEnd("first");
  expect(d.state.cursor()).toBe(1);
});

test("only the open app shows; switching the repository shows the other app from its newest event", async () => {
  const d = dashboard([event("/shop", 5), event("/shop", 10), event("/web", 70)]);
  d.setActive(true);
  await settle();
  expect(d.state.eventCount()).toBe(2);
  d.state.move(1);
  d.setApp(WEB);
  await settle();
  expect(d.state.app().name).toBe("web");
  expect(d.state.eventCount()).toBe(1);
  expect(d.state.rows()[d.state.cursor()]).toMatchObject({ kind: "event", event: { id: "/web:70" } });
});

test("a busy hour shows every event, and Enter hands the selected one over", async () => {
  const d = dashboard(Array.from({ length: 7 }, (_, index) => event("/shop", index + 1)));
  d.setActive(true);
  await settle();
  expect(d.state.rows().map(row => row.kind)).toEqual(["date", ...Array(7).fill("event")]);
  expect(d.state.activate()).toMatchObject({ id: "/shop:1" });
  d.state.moveToEnd("last");
  expect(d.state.activate()).toMatchObject({ id: "/shop:7" });
});

test("the newest event is selected until one is chosen: Enter or the details keep it while newer events arrive", async () => {
  const events = [event("/shop", 5)];
  const d = dashboard(events);
  d.setActive(true);
  await settle();
  const readAgain = async (graph: number) => {
    const before = d.loads.length;
    d.setGraph(graph);
    await waitFor(() => d.loads.length > before);
    await settle();
  };
  // Untouched, the cursor follows the newest event.
  events.push(event("/shop", 4));
  await readAgain(1);
  expect(d.state.selected()?.id).toBe("/shop:4");
  // Enter hands it over: a newer event no longer takes its place.
  expect(d.state.activate()?.id).toBe("/shop:4");
  events.push(event("/shop", 3));
  await readAgain(2);
  expect(d.state.selected()?.id).toBe("/shop:4");
});

test("Enter keeps the event it opened while a filter hides the one selected before", async () => {
  const events = [event("/shop", 5), { ...event("/shop", 10), text: "deploy a" }];
  const d = dashboard(events);
  d.setActive(true);
  await settle();
  d.state.moveToEnd("first");
  d.state.setFilter("deploy");
  expect(d.state.activate()?.id).toBe("/shop:10");
  events.push({ ...event("/shop", 1), text: "deploy b" });
  const before = d.loads.length;
  d.setGraph(1);
  await waitFor(() => d.loads.length > before);
  await settle();
  expect(d.state.selected()?.id).toBe("/shop:10");
});

test("the details taken (→, a click) keep their event while newer events arrive", async () => {
  const events = [event("/shop", 5)];
  const d = dashboard(events);
  d.setActive(true);
  await settle();
  d.state.pin();
  events.push(event("/shop", 4));
  const before = d.loads.length;
  d.setGraph(1);
  await waitFor(() => d.loads.length > before);
  await settle();
  expect(d.state.selected()?.id).toBe("/shop:5");
});

test("the time window decides how far back it reads, and a new window reads again", async () => {
  const d = dashboard([event("/shop", 5), event("/shop", 3 * 24 * 60)], {
    enabled: true,
    windowDays: 1,
    mode: "most recent",
  });
  d.setActive(true);
  await settle();
  expect(d.loads.at(-1)?.since).toBe(NOW - 24 * 3_600_000);
  expect(d.state.eventCount()).toBe(1);
  d.setConfig({ enabled: true, windowDays: 7, mode: "most recent" });
  await settle();
  expect(d.state.eventCount()).toBe(2);
});

test("p goes through the modes and saves each; the events are laid out again, not read again", async () => {
  const failed = { ...event("/shop", 30), id: "failed", status: "fail" as const };
  const passed = { ...event("/shop", 5), id: "passed", status: "pass" as const };
  const commit = event("/shop", 10);
  const d = dashboard([passed, commit, failed]);
  d.setActive(true);
  await settle();
  const ids = () => d.state.rows().flatMap(row => (row.kind === "event" ? [row.event.id] : []));
  expect(d.state.mode()).toBe("most recent");
  expect(ids()).toEqual(["passed", "/shop:10", "failed"]);
  const reads = d.loads.length;

  d.state.nextMode();
  expect(d.state.mode()).toBe("problems first");
  expect(ids()).toEqual(["failed", "passed", "/shop:10"]);
  expect([d.state.eventCount(), d.state.totalCount()]).toEqual([3, 3]);

  d.state.nextMode();
  expect(d.state.mode()).toBe("problems only");
  expect(ids()).toEqual(["failed"]);
  // The footer's count: "1 / 3 events".
  expect([d.state.eventCount(), d.state.totalCount()]).toEqual([1, 3]);

  d.state.nextMode();
  expect(d.state.mode()).toBe("most recent");
  d.state.setMode("problems only");
  expect(d.state.mode()).toBe("problems only");
  await settle();
  expect(d.loads.length).toBe(reads);
});

test("the cursor stays on its event when the mode lays it elsewhere; one the mode hides gives way to the first", async () => {
  const failed = { ...event("/shop", 30), id: "failed", status: "fail" as const };
  const d = dashboard([event("/shop", 5), event("/shop", 10), failed]);
  d.setActive(true);
  await settle();
  d.state.move(1);
  expect(d.state.selected()?.id).toBe("/shop:10");
  d.state.setMode("problems first");
  expect(d.state.selected()?.id).toBe("/shop:10");
  d.state.setMode("problems only");
  expect(d.state.selected()?.id).toBe("failed");
});

test("while shown, a provider's cache write or a new graph reads the events again, once for many; hidden, neither does", async () => {
  const root = await mkdtemp(join(tmpdir(), "codepulse-dashboard-live-"));
  cleanup.push(async () => {
    await removeFolder(root, () => closeProviderCaches());
  });
  const cache = new GitHubCache({ root, maxEntries: 200 });
  const write = (sha: string) => cache.write("/shop", { sha, runs: [] });
  const d = dashboard([event("/shop", 5)]);
  d.setActive(true);
  await settle();
  const shown = d.loads.length;
  await write("1".repeat(40));
  await write("2".repeat(40));
  await waitFor(() => d.loads.length > shown);
  await settle();
  expect(d.loads.length).toBe(shown + 1);
  d.setGraph(1);
  await waitFor(() => d.loads.length > shown + 1);
  await settle();
  expect(d.loads.length).toBe(shown + 2);

  d.setActive(false);
  await settle();
  await write("3".repeat(40));
  d.setGraph(2);
  await afterReloadDelay();
  expect(d.loads.length).toBe(shown + 2);
});

test("a provider hidden from its badge leaves the list with its events; the count says how many of all show", async () => {
  const run: DashboardEvent = { ...event("/shop", 20), id: "run", source: "jenkins", status: "pass" };
  const d = dashboard([event("/shop", 5), run, event("/shop", 40)]);
  d.setActive(true);
  await settle();
  d.state.select(d.state.rows().findIndex(row => row.kind === "event" && row.event.id === "run"));
  expect(d.state.selected()?.id).toBe("run");

  d.state.toggleSource("jenkins");
  expect(d.state.hidden().has("jenkins")).toBe(true);
  expect(d.state.rows().some(row => row.kind === "event" && row.event.source === "jenkins")).toBe(false);
  expect([d.state.eventCount(), d.state.totalCount()]).toEqual([2, 3]);
  // The selected event is hidden: the cursor goes to the newest one shown.
  expect(d.state.selected()?.id).toBe("/shop:5");

  // Shown again, nothing else changed: the same events as before.
  d.state.toggleSource("jenkins");
  expect(d.state.hidden().size).toBe(0);
  expect([d.state.eventCount(), d.state.totalCount()]).toEqual([3, 3]);
});

test("a filter lists only the events with each of its words; cleared, all show again", async () => {
  const run: DashboardEvent = {
    ...event("/shop", 20),
    id: "run",
    source: "jenkins",
    status: "fail",
    text: "deploy #4 failed",
  };
  const d = dashboard([event("/shop", 5), run, event("/shop", 40)]);
  d.setActive(true);
  await settle();

  // Without a provider's name, its id is matched.
  d.state.setFilter("  JENKINS failed ");
  expect(d.state.filter()).toBe("JENKINS failed");
  expect(d.state.rows().flatMap(row => (row.kind === "event" ? [row.event.id] : []))).toEqual(["run"]);
  expect([d.state.eventCount(), d.state.totalCount()]).toEqual([1, 3]);
  // The selected event is filtered out: the cursor goes to the newest one shown.
  expect(d.state.selected()?.id).toBe("run");

  d.state.setFilter("jenkins passed");
  expect(d.state.eventCount()).toBe(0);
  expect(d.state.selected()).toBeNull();

  d.state.setFilter("");
  expect([d.state.eventCount(), d.state.totalCount()]).toEqual([3, 3]);
});

test("what the providers hold now joins the read events: a running build shows, and the read event wins once it ends", async () => {
  const SHA = "b".repeat(40);
  const finished: DashboardEvent = {
    id: "/shop:jenkins:7",
    app: "/shop",
    source: "jenkins",
    time: NOW - 5 * 60_000,
    status: "pass",
    text: "dev #7 passed",
    sha: SHA,
    branch: "dev",
  };
  const [live, setLive] = createSignal<DashboardEvent[]>([]);
  const [loaded, setLoaded] = createSignal<DashboardEvent[]>([]);
  const [active] = createSignal(true);
  const state = createRoot(dispose => {
    cleanup.push(dispose);
    return useDashboard({
      app: () => SHOP,
      active,
      now: () => NOW,
      live,
      load: async () => loaded(),
    });
  });
  await settle();
  const running: DashboardEvent = { ...finished, status: "running", text: "dev #7 running", time: NOW - 60_000 };
  const { branch: _branch, ...unbranched } = running;
  // The provider names no branch: the one a read event of the same commit has fills in.
  setLoaded([{ ...event("/shop", 30), sha: SHA, branch: "dev" }]);
  await state.reload();
  setLive([unbranched, { ...running, id: "/shop:jenkins:1", time: NOW - 9 * 24 * 3_600_000 }]);
  const texts = () => state.rows().flatMap(row => (row.kind === "event" ? [row.event.text] : []));
  expect(texts()).toEqual(["dev #7 running", "/shop 30"]);
  expect(state.rows().find(row => row.kind === "event" && row.event.id === finished.id)).toMatchObject({
    event: { branch: "dev" },
  });
  expect(state.totalCount()).toBe(2);

  // It ended: its provider holds the end and wrote it, with the same time. The read event, one copy.
  setLoaded([finished, { ...event("/shop", 30), sha: SHA, branch: "dev" }]);
  setLive([{ ...unbranched, status: "pass", text: "dev #7 passed", time: finished.time }]);
  await state.reload();
  expect(texts()).toEqual(["dev #7 passed", "/shop 30"]);

  // A hidden provider hides what it holds too.
  state.toggleSource("jenkins");
  expect(texts()).toEqual(["/shop 30"]);
});

test("another app shows none of the previous app's events while its own are read", async () => {
  const [app, setApp] = createSignal(SHOP);
  const [active] = createSignal(true);
  let release: () => void = () => {};
  const state = createRoot(dispose => {
    cleanup.push(dispose);
    return useDashboard({
      app,
      active,
      now: () => NOW,
      load: path =>
        path === SHOP.path
          ? Promise.resolve([event(SHOP.path, 5)])
          : new Promise(resolve => {
              release = () => resolve([event(WEB.path, 7)]);
            }),
    });
  });
  await settle();
  expect(state.selected()?.app).toBe(SHOP.path);
  setApp(WEB);
  // Still reading the web app: nothing of the shop, which an Enter would switch back to.
  expect(state.selected()).toBeNull();
  expect(state.totalCount()).toBe(0);
  release();
  await settle();
  expect(state.selected()?.app).toBe(WEB.path);
});

test("a run going again under the same id (a GitHub re-run) shows as it is now, not as its cached end", async () => {
  const failed: DashboardEvent = {
    id: "/shop:github-actions:1",
    app: "/shop",
    source: "github-actions",
    time: NOW - 30 * 60_000,
    status: "fail",
    text: "CI #9 failed",
    sha: "c".repeat(40),
  };
  const [live] = createSignal<DashboardEvent[]>([
    { ...failed, time: NOW - 60_000, status: "running", text: "CI #9 running" },
  ]);
  const [active] = createSignal(true);
  const state = createRoot(dispose => {
    cleanup.push(dispose);
    return useDashboard({ app: () => SHOP, active, now: () => NOW, live, load: async () => [failed] });
  });
  await settle();
  const texts = state.rows().flatMap(row => (row.kind === "event" ? [row.event.text] : []));
  expect(texts).toEqual(["CI #9 running"]);
});

test("an event read again at the same time but changed (a warning that repeated) shows as the provider has it", async () => {
  const saved: DashboardEvent = {
    id: "/shop:openshift:warning:shop-test/event-backoff",
    app: "/shop",
    source: "openshift",
    time: NOW - 30 * 60_000,
    status: "unknown",
    text: "BackOff · pod shop-api in shop-test",
    sha: "c".repeat(40),
  };
  const [live] = createSignal<DashboardEvent[]>([{ ...saved, text: "BackOff · pod shop-api in shop-test · 61 times" }]);
  const [active] = createSignal(true);
  const state = createRoot(dispose => {
    cleanup.push(dispose);
    return useDashboard({ app: () => SHOP, active, now: () => NOW, live, load: async () => [saved] });
  });
  await settle();
  const texts = state.rows().flatMap(row => (row.kind === "event" ? [row.event.text] : []));
  expect(texts).toEqual(["BackOff · pod shop-api in shop-test · 61 times"]);
});

test("an event read again the same but under another commit (a warning's newest copy moved) shows that commit", async () => {
  const saved: DashboardEvent = {
    id: "/shop:openshift:warning:shop-test/event-backoff",
    app: "/shop",
    source: "openshift",
    time: NOW - 30 * 60_000,
    status: "unknown",
    text: "BackOff · pod shop-api in shop-test",
    sha: "c".repeat(40),
  };
  const [live] = createSignal<DashboardEvent[]>([{ ...saved, sha: "a".repeat(40) }]);
  const [active] = createSignal(true);
  const state = createRoot(dispose => {
    cleanup.push(dispose);
    return useDashboard({ app: () => SHOP, active, now: () => NOW, live, load: async () => [saved] });
  });
  await settle();
  const shas = state.rows().flatMap(row => (row.kind === "event" ? [row.event.sha] : []));
  expect(shas).toEqual(["a".repeat(40)]);
});

test("an event that moved to another commit takes that commit's branch, not the one it had", async () => {
  const commit = (sha: string, branch: string): DashboardEvent => ({
    id: `/shop:git:${sha}`,
    app: "/shop",
    source: "git",
    time: NOW - 60 * 60_000,
    status: null,
    text: "commit",
    sha,
    branch,
  });
  const saved: DashboardEvent = {
    id: "/shop:openshift:warning:shop-test/event-backoff",
    app: "/shop",
    source: "openshift",
    time: NOW - 30 * 60_000,
    status: "unknown",
    text: "BackOff · pod shop-api in shop-test",
    sha: "c".repeat(40),
    branch: "main",
  };
  const moved = { ...saved, sha: "a".repeat(40) };
  delete (moved as Partial<DashboardEvent>).branch;
  const [live] = createSignal<DashboardEvent[]>([moved]);
  const [active] = createSignal(true);
  const state = createRoot(dispose => {
    cleanup.push(dispose);
    return useDashboard({
      app: () => SHOP,
      active,
      now: () => NOW,
      live,
      load: async () => [saved, commit("a".repeat(40), "feature/new")],
    });
  });
  await settle();
  const warning = state
    .rows()
    .flatMap(row => (row.kind === "event" && row.event.source === "openshift" ? [row.event] : []));
  expect(warning.map(event => [event.sha, event.branch])).toEqual([["a".repeat(40), "feature/new"]]);
});

test("only an app's first read shows as reading: reading it again keeps its events and stays quiet", async () => {
  const [active] = createSignal(true);
  let release: () => void = () => {};
  const state = createRoot(dispose => {
    cleanup.push(dispose);
    return useDashboard({
      app: () => SHOP,
      active,
      now: () => NOW,
      load: () =>
        new Promise(resolve => {
          release = () => resolve([event(SHOP.path, 5)]);
        }),
    });
  });
  await settle();
  expect(state.loading()).toBe(true);
  release();
  await settle();
  expect(state.loading()).toBe(false);
  // Read again (a provider wrote, r, the graph changed): no reading label, the events stay.
  const again = state.reload();
  await settle();
  expect(state.loading()).toBe(false);
  expect(state.totalCount()).toBe(1);
  release();
  await again;
});

test("a provider turned off shows none of its cached events", async () => {
  const [sources, setSources] = createSignal<ReadonlySet<string>>(new Set(["git", "jenkins"]));
  const [active] = createSignal(true);
  const build: DashboardEvent = {
    ...event(SHOP.path, 5),
    id: "/shop:jenkins:1",
    source: "jenkins",
    text: "main #1 passed",
  };
  const state = createRoot(dispose => {
    cleanup.push(dispose);
    return useDashboard({
      app: () => SHOP,
      active,
      now: () => NOW,
      shownSources: sources as () => ReadonlySet<"git" | "jenkins">,
      load: async () => [build, event(SHOP.path, 10)],
    });
  });
  await settle();
  expect(state.totalCount()).toBe(2);
  setSources(new Set(["git"]));
  expect(state.totalCount()).toBe(1);
  expect(state.rows().some(row => row.kind === "event" && row.event.source === "jenkins")).toBe(false);
});

test("only the providers turned on are read; one turned on again reads again, one turned off doesn't", async () => {
  const [sources, setSources] = createSignal<ReadonlySet<"git" | "jenkins">>(new Set(["git"]));
  const reads: string[][] = [];
  createRoot(dispose => {
    cleanup.push(dispose);
    return useDashboard({
      app: () => SHOP,
      active: () => true,
      now: () => NOW,
      shownSources: sources,
      load: async (_path, options) => {
        reads.push([...(options.sources ?? [])]);
        return [];
      },
    });
  });
  await settle();
  expect(reads).toEqual([["git"]]);
  setSources(new Set(["git", "jenkins"] as const));
  await settle();
  expect(reads).toEqual([["git"], ["git", "jenkins"]]);
  // The same providers again (another one registered and left), or one fewer: nothing new to read.
  setSources(new Set(["jenkins", "git"] as const));
  setSources(new Set(["git"] as const));
  await settle();
  expect(reads).toEqual([["git"], ["git", "jenkins"]]);
});

test("back to an app read before, its events show at once while they are read again, without a reading label", async () => {
  const [app, setApp] = createSignal(SHOP);
  const [active] = createSignal(true);
  let release: () => void = () => {};
  let first = true;
  const state = createRoot(dispose => {
    cleanup.push(dispose);
    return useDashboard({
      app,
      active,
      now: () => NOW,
      load: path => {
        if (path === WEB.path || first) {
          first = path === WEB.path ? first : false;
          return Promise.resolve([event(path, 5)]);
        }
        return new Promise(resolve => {
          release = () => resolve([event(SHOP.path, 5), event(SHOP.path, 6)]);
        });
      },
    });
  });
  await settle();
  setApp(WEB);
  await settle();
  expect(state.selected()?.app).toBe(WEB.path);
  setApp(SHOP);
  await settle();
  expect(state.loading()).toBe(false);
  expect(state.selected()?.app).toBe(SHOP.path);
  expect(state.totalCount()).toBe(1);
  release();
  await settle();
  expect(state.totalCount()).toBe(2);
});

test(`only the last ${RECENT_APPS} apps keep their events once left: an older one reads again`, async () => {
  const apps = Array.from({ length: RECENT_APPS + 1 }, (_, index) => ({ path: `/app-${index}`, name: `app-${index}` }));
  const [app, setApp] = createSignal(apps[0] as DashboardApp);
  const [active] = createSignal(true);
  const read = new Set<string>();
  const state = createRoot(dispose => {
    cleanup.push(dispose);
    return useDashboard({
      app,
      active,
      now: () => NOW,
      // The first read of each app answers at once; a second one waits, so what shows meanwhile was kept.
      load: path => {
        if (read.has(path)) return new Promise(() => {});
        read.add(path);
        return Promise.resolve([event(path, 5)]);
      },
    });
  });
  for (const next of apps) {
    setApp(next);
    await settle();
  }
  // The newest left one still shows at once.
  setApp(apps[RECENT_APPS - 1] as DashboardApp);
  await settle();
  expect(state.totalCount()).toBe(1);
  // The oldest is gone from memory: it reads again before it shows.
  setApp(apps[0] as DashboardApp);
  await settle();
  expect(state.totalCount()).toBe(0);
  expect(state.loading()).toBe(true);
});

test("another repository starts with every provider shown and no filter", async () => {
  const run: DashboardEvent = { ...event("/web", 20), id: "web-run", source: "jenkins", status: "pass" };
  const d = dashboard([event("/shop", 5), event("/web", 10), run]);
  d.setActive(true);
  await settle();
  d.state.toggleSource("jenkins");
  d.state.setFilter("deploy");

  d.setApp(WEB);
  await settle();
  expect(d.state.hidden().size).toBe(0);
  expect(d.state.filter()).toBe("");
  expect([d.state.eventCount(), d.state.totalCount()]).toEqual([2, 2]);
});
