import { afterEach, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRoot, createSignal } from "solid-js";
import { closeProviderCaches, onProviderCacheWrite } from "../../adapters/cache/sha-sqlite-cache";
import { GitHubCache } from "../../adapters/github/cache";
import type { DashboardEvent } from "../../core/dashboard/events";
import type { DashboardSettings } from "../../core/dashboard-settings";
import { deferred } from "../../testing/fixtures";
import { removeFolder } from "../../testing/remove-folder";
import { pause, settle, waitFor } from "../../testing/wait";
import { RECENT_APPS } from "../constants";
import { type DashboardApp, useDashboard } from "./use-dashboard";

const NOW = Date.parse("2026-03-02T11:00:00Z");
const SHOP: DashboardApp = { path: "/shop", name: "shop" };
const WEB: DashboardApp = { path: "/web", name: "web" };
const event = (app: string, minutesAgo: number, extra: Partial<DashboardEvent> = {}): DashboardEvent => ({
  id: `${app}:${minutesAgo}`,
  app,
  source: "git",
  time: NOW - minutesAgo * 60_000,
  status: null,
  text: `${app} ${minutesAgo}`,
  sha: "a".repeat(40),
  ...extra,
});
const eventRows = (state: ReturnType<typeof useDashboard>) =>
  state.rows().flatMap(row => (row.kind === "event" ? [row.event] : []));

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const finish of cleanup.splice(0).reverse()) await finish();
});

function mountDashboard(
  opts: {
    events?: DashboardEvent[];
    settings?: DashboardSettings;
    active?: boolean;
    live?: DashboardEvent[];
    shownSources?: ReadonlySet<string>;
    load?: Parameters<typeof useDashboard>[0]["load"];
    onCacheWrite?: typeof onProviderCacheWrite;
  } = {},
) {
  const [active, setActive] = createSignal(opts.active ?? false);
  const [app, setApp] = createSignal(SHOP);
  const [config, setConfig] = createSignal<DashboardSettings>(
    opts.settings ?? { enabled: true, windowDays: 7, mode: "most recent" },
  );
  const [graph, setGraph] = createSignal(0);
  const [now, setNow] = createSignal(NOW);
  const [live, setLive] = createSignal<DashboardEvent[]>(opts.live ?? []);
  const [sources, setSources] = createSignal<ReadonlySet<string> | undefined>(opts.shownSources);
  const loads: { app: string; since: number }[] = [];
  const state = createRoot(dispose => {
    cleanup.push(dispose);
    return useDashboard({
      onCacheWrite: opts.onCacheWrite,
      reloadDelayMs: 30,
      app,
      active,
      settings: config,
      onSettingsChange: setConfig,
      changes: graph,
      now,
      ...(opts.live !== undefined ? { live } : {}),
      ...(opts.shownSources !== undefined ? { shownSources: sources as () => ReadonlySet<"git" | "jenkins"> } : {}),
      load:
        opts.load ??
        (async (path, options) => {
          loads.push({ app: path, since: options.since });
          return (opts.events ?? []).filter(item => item.app === path && item.time >= options.since);
        }),
    });
  });
  return { state, setActive, setApp, setConfig, setGraph, setNow, setLive, setSources, loads };
}

test("an open Dashboard drops what grows older than its window as time passes, without reading again", async () => {
  const stale = event("/shop", 6 * 24 * 60, { id: "stale tip", staleAt: NOW - 24 * 60 * 60_000 });
  const d = mountDashboard({ events: [event("/shop", 5), event("/shop", 3 * 24 * 60), stale] });
  d.setActive(true);
  await settle();
  expect(d.state.allEvents().map(i => i.id)).toEqual(["/shop:5", "/shop:4320", "stale tip"]);
  d.setNow(NOW + 5 * 24 * 60 * 60_000);
  expect(d.state.allEvents().map(i => i.id)).toEqual(["/shop:5", "stale tip"]);
  expect(d.loads).toHaveLength(1);
});

test("reads only once shown; cursor skips date rows, switches apps cleanly, and Enter activates selected", async () => {
  const d = mountDashboard({
    events: [event("/shop", 5), event("/shop", 10), event("/shop", 25 * 60), event("/web", 70)],
  });
  await settle();
  expect(d.loads).toEqual([]);
  d.setActive(true);
  await settle();
  expect(d.loads.map(l => l.app)).toEqual(["/shop"]);
  expect(d.state.rows().map(r => r.kind)).toEqual(["date", "event", "event", "date", "event"]);
  expect(d.state.cursor()).toBe(1);
  d.state.move(2);
  expect(d.state.cursor()).toBe(4);
  d.state.move(1);
  expect(d.state.cursor()).toBe(4);
  expect(d.state.activate()).toMatchObject({ id: "/shop:1500" });
  d.state.moveToEnd("first");
  expect(d.state.cursor()).toBe(1);
  expect(d.state.activate()).toMatchObject({ id: "/shop:5" });
  d.setApp(WEB);
  await settle();
  expect(d.state.app().name).toBe("web");
  expect(d.state.eventCount()).toBe(1);
  expect(d.state.rows()[d.state.cursor()]).toMatchObject({ kind: "event", event: { id: "/web:70" } });
});

test("busy hour shows every event, time window scopes reads, and mode cycling preserves selection without re-reading", async () => {
  const busy = mountDashboard({ events: Array.from({ length: 7 }, (_, i) => event("/shop", i + 1)), active: true });
  await settle();
  expect(busy.state.rows().map(r => r.kind)).toEqual(["date", ...Array(7).fill("event")]);
  expect(busy.state.activate()).toMatchObject({ id: "/shop:1" });
  busy.state.moveToEnd("last");
  expect(busy.state.activate()).toMatchObject({ id: "/shop:7" });

  const windowed = mountDashboard({
    events: [event("/shop", 5), event("/shop", 3 * 24 * 60)],
    settings: { enabled: true, windowDays: 1, mode: "most recent" },
    active: true,
  });
  await settle();
  expect(windowed.loads.at(-1)?.since).toBe(NOW - 24 * 3_600_000);
  expect(windowed.state.eventCount()).toBe(1);
  windowed.setConfig({ enabled: true, windowDays: 7, mode: "most recent" });
  await settle();
  expect(windowed.state.eventCount()).toBe(2);

  const failed = event("/shop", 30, { id: "failed", status: "fail" });
  const passed = event("/shop", 5, { id: "passed", status: "pass" });
  const d = mountDashboard({ events: [passed, event("/shop", 10), failed], active: true });
  await settle();
  const ids = () => eventRows(d.state).map(e => e.id);
  const reads = d.loads.length;
  expect(d.state.mode()).toBe("most recent");
  expect(ids()).toEqual(["passed", "/shop:10", "failed"]);
  d.state.move(1);
  expect(d.state.selected()?.id).toBe("/shop:10");
  d.state.nextMode();
  expect(d.state.mode()).toBe("problems first");
  expect(ids()).toEqual(["failed", "passed", "/shop:10"]);
  expect(d.state.selected()?.id).toBe("/shop:10");
  expect([d.state.eventCount(), d.state.totalCount()]).toEqual([3, 3]);
  d.state.nextMode();
  expect(d.state.mode()).toBe("problems only");
  expect(ids()).toEqual(["failed"]);
  expect(d.state.selected()?.id).toBe("failed");
  expect([d.state.eventCount(), d.state.totalCount()]).toEqual([1, 3]);
  d.state.nextMode();
  expect(d.state.mode()).toBe("most recent");
  d.state.setMode("problems only");
  expect(d.state.mode()).toBe("problems only");
  await settle();
  expect(d.loads.length).toBe(reads);
});

test("while shown, a provider's cache write or a new graph reads again once for many; hidden, neither does", async () => {
  const root = await mkdtemp(join(tmpdir(), "codepulse-dashboard-live-"));
  cleanup.push(() => removeFolder(root, () => closeProviderCaches()));
  const cache = new GitHubCache({ root, maxEntries: 200 });
  const write = (sha: string) => cache.write("/shop", { sha, runs: [] });
  const d = mountDashboard({ events: [event("/shop", 5)], onCacheWrite: onProviderCacheWrite, active: true });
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
  await pause(70);
  expect(d.loads.length).toBe(shown + 2);
});

test("hiding sources, filtering by words, and turning off a provider filter events and update cursor", async () => {
  const run = event("/shop", 20, { id: "run", source: "jenkins", status: "fail", text: "deploy #4 failed" });
  const d = mountDashboard({ events: [event("/shop", 5), run, event("/shop", 40)], active: true });
  await settle();
  d.state.select(d.state.rows().findIndex(r => r.kind === "event" && r.event.id === "run"));
  expect(d.state.selected()?.id).toBe("run");
  d.state.toggleSource("jenkins");
  expect(d.state.hidden().has("jenkins")).toBe(true);
  expect(eventRows(d.state).some(e => e.source === "jenkins")).toBe(false);
  expect([d.state.eventCount(), d.state.totalCount()]).toEqual([2, 3]);
  expect(d.state.selected()?.id).toBe("/shop:5");
  d.state.toggleSource("jenkins");
  expect(d.state.hidden().size).toBe(0);

  d.state.setFilter("  JENKINS failed ");
  expect(d.state.filter()).toBe("JENKINS failed");
  expect(eventRows(d.state).map(e => e.id)).toEqual(["run"]);
  expect([d.state.eventCount(), d.state.totalCount()]).toEqual([1, 3]);
  expect(d.state.selected()?.id).toBe("run");
  d.state.setFilter("jenkins passed");
  expect(d.state.eventCount()).toBe(0);
  expect(d.state.selected()).toBeNull();
  d.state.setFilter("");
  expect([d.state.eventCount(), d.state.totalCount()]).toEqual([3, 3]);

  const toggled = mountDashboard({
    events: [
      event(SHOP.path, 5, { id: "/shop:jenkins:1", source: "jenkins", text: "main #1 passed" }),
      event(SHOP.path, 10),
    ],
    shownSources: new Set(["git", "jenkins"]),
    active: true,
  });
  await settle();
  expect(toggled.state.totalCount()).toBe(2);
  toggled.setSources(new Set(["git"]));
  expect(toggled.state.totalCount()).toBe(1);
  expect(eventRows(toggled.state).some(e => e.source === "jenkins")).toBe(false);
});

test("live events merge with loaded events, inherit commit branches, override stale/moved copies, and respect hidden sources", async () => {
  const SHA = "b".repeat(40);
  const finished = event("/shop", 5, {
    id: "/shop:jenkins:7",
    source: "jenkins",
    status: "pass",
    text: "dev #7 passed",
    sha: SHA,
    branch: "dev",
  });
  const [loaded, setLoaded] = createSignal<DashboardEvent[]>([]);
  const d = mountDashboard({ active: true, live: [], load: async () => loaded() });
  await settle();
  const running: DashboardEvent = { ...finished, status: "running", text: "dev #7 running", time: NOW - 60_000 };
  const { branch: _, ...unbranched } = running;
  setLoaded([event("/shop", 30, { sha: SHA, branch: "dev" })]);
  await d.state.reload();
  d.setLive([unbranched, { ...running, id: "/shop:jenkins:1", time: NOW - 9 * 24 * 3_600_000 }]);
  expect(eventRows(d.state).map(e => e.text)).toEqual(["dev #7 running", "/shop 30"]);
  expect(eventRows(d.state).find(e => e.id === finished.id)?.branch).toBe("dev");
  expect(d.state.totalCount()).toBe(2);
  setLoaded([finished, event("/shop", 30, { sha: SHA, branch: "dev" })]);
  d.setLive([{ ...unbranched, status: "pass", text: "dev #7 passed", time: finished.time }]);
  await d.state.reload();
  expect(eventRows(d.state).map(e => e.text)).toEqual(["dev #7 passed", "/shop 30"]);
  d.state.toggleSource("jenkins");
  expect(eventRows(d.state).map(e => e.text)).toEqual(["/shop 30"]);

  // Re-run with newer time, same-time changed warning, and moved commit SHA + branch re-adoption
  const failed = event("/shop", 30, {
    id: "/shop:github-actions:1",
    source: "github-actions",
    status: "fail",
    text: "CI #9 failed",
    sha: "c".repeat(40),
  });
  const rerun = mountDashboard({
    active: true,
    live: [{ ...failed, time: NOW - 60_000, status: "running", text: "CI #9 running" }],
    load: async () => [failed],
  });
  await settle();
  expect(eventRows(rerun.state).map(e => e.text)).toEqual(["CI #9 running"]);

  const warn = event("/shop", 30, {
    id: "/shop:openshift:warning:shop-test/event-backoff",
    source: "openshift",
    status: "unknown",
    text: "BackOff · pod shop-api in shop-test",
    sha: "c".repeat(40),
    branch: "main",
  });
  const repeated = mountDashboard({
    active: true,
    live: [{ ...warn, text: `${warn.text} · 61 times` }],
    load: async () => [warn],
  });
  await settle();
  expect(eventRows(repeated.state).map(e => e.text)).toEqual([`${warn.text} · 61 times`]);

  const { branch: _b, ...movedBase } = warn;
  const moved = mountDashboard({
    active: true,
    live: [{ ...movedBase, sha: "a".repeat(40) }],
    load: async () => [
      warn,
      event("/shop", 60, {
        id: `/shop:git:${"a".repeat(40)}`,
        text: "commit",
        sha: "a".repeat(40),
        branch: "feature/new",
      }),
    ],
  });
  await settle();
  expect(
    eventRows(moved.state)
      .filter(e => e.source === "openshift")
      .map(e => [e.sha, e.branch]),
  ).toEqual([["a".repeat(40), "feature/new"]]);
});

test(`loading state, switching apps, returning to recent apps, and ${RECENT_APPS}-app memory cap`, async () => {
  const gate1 = deferred<DashboardEvent[]>();
  const firstRead = mountDashboard({ active: true, load: () => gate1.promise });
  await settle();
  expect(firstRead.state.loading()).toBe(true);
  gate1.resolve([event(SHOP.path, 5)]);
  await settle();
  expect(firstRead.state.loading()).toBe(false);
  const gate2 = deferred<DashboardEvent[]>();
  let calls = 0;
  const switching = mountDashboard({
    active: true,
    load: path => {
      if (path === SHOP.path) return ++calls === 1 ? Promise.resolve([event(SHOP.path, 5)]) : gate2.promise;
      return gate2.promise;
    },
  });
  await settle();
  expect(switching.state.selected()?.app).toBe(SHOP.path);
  const reload = switching.state.reload();
  await settle();
  expect(switching.state.loading()).toBe(false);
  expect(switching.state.totalCount()).toBe(1);
  gate2.resolve([event(SHOP.path, 5), event(SHOP.path, 6)]);
  await reload;
  expect(switching.state.totalCount()).toBe(2);

  // Switching to unread WEB hides SHOP immediately; returning to read SHOP shows cached events immediately.
  const webGate = deferred<DashboardEvent[]>();
  const backGate = deferred<DashboardEvent[]>();
  let shopReads = 0;
  const sw = mountDashboard({
    active: true,
    load: path => {
      if (path === SHOP.path) return ++shopReads === 1 ? Promise.resolve([event(SHOP.path, 5)]) : backGate.promise;
      return webGate.promise;
    },
  });
  await settle();
  sw.setApp(WEB);
  expect(sw.state.selected()).toBeNull();
  expect(sw.state.totalCount()).toBe(0);
  webGate.resolve([event(WEB.path, 7)]);
  await settle();
  expect(sw.state.selected()?.app).toBe(WEB.path);
  sw.setApp(SHOP);
  await settle();
  expect(sw.state.loading()).toBe(false);
  expect(sw.state.selected()?.app).toBe(SHOP.path);
  expect(sw.state.totalCount()).toBe(1);
  backGate.resolve([event(SHOP.path, 5), event(SHOP.path, 6)]);
  await settle();
  expect(sw.state.totalCount()).toBe(2);

  const apps = Array.from({ length: RECENT_APPS + 1 }, (_, i) => ({ path: `/app-${i}`, name: `app-${i}` }));
  const read = new Set<string>();
  const capped = mountDashboard({
    active: true,
    load: path => {
      if (read.has(path)) return new Promise(() => {});
      read.add(path);
      return Promise.resolve([event(path, 5)]);
    },
  });
  for (const next of apps) {
    capped.setApp(next);
    await settle();
  }
  capped.setApp(apps[RECENT_APPS - 1] as DashboardApp);
  await settle();
  expect(capped.state.totalCount()).toBe(1);
  capped.setApp(apps[0] as DashboardApp);
  await settle();
  expect(capped.state.totalCount()).toBe(0);
  expect(capped.state.loading()).toBe(true);
});
