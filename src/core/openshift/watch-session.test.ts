import { expect, test } from "bun:test";
import { eventually, pause, waitFor } from "../../testing/wait";
import { OPENSHIFT_BANNER } from "./banner";
import { applyOpenShiftWatchEvent } from "./resources";
import type {
  OpenShiftClusterConfig,
  OpenShiftListedInventory,
  OpenShiftLiveState,
  OpenShiftWatchResult,
} from "./types";
import type { OpenShiftWatchEvent } from "./watch";
import { createWatchSessions, type WatchApi } from "./watch-session";

const SHA = "a".repeat(40);
const config = {
  serverUrl: "https://cluster.example",
  namespaces: ["ns"],
  commitShaAnnotation: "dev/commit-sha",
} as OpenShiftClusterConfig;

const list = (extra: Partial<OpenShiftListedInventory> = {}): OpenShiftListedInventory => ({
  resources: [],
  controllers: [],
  failures: [],
  successfulRequests: 1,
  error: null,
  resourceVersions: new Map([["ns:Pod", "7"]]),
  ...extra,
});

const podAdded: OpenShiftWatchEvent = {
  type: "ADDED",
  object: {
    kind: "Pod",
    metadata: { name: "app-1-a", namespace: "ns", uid: "pod-a", annotations: { "dev/commit-sha": SHA } },
    status: { phase: "Running" },
  },
};

/** A watch held open until the test ends it, with the event sender of each one started. */
function harness(lists: OpenShiftListedInventory[], token: string | null = "secret") {
  const watches: {
    path: string;
    version: string;
    send: (event: OpenShiftWatchEvent) => void;
    end: (result: OpenShiftWatchResult) => void;
  }[] = [];
  const states: OpenShiftLiveState[] = [];
  const statuses: string[] = [];
  const applied: OpenShiftListedInventory[] = [];
  let held: OpenShiftListedInventory | null = null;
  let frozen = false;
  let listCalls = 0;
  /** What it said while it waited to read the list again: the state before each later read's own `loading`. */
  const waited: (OpenShiftLiveState | undefined)[] = [];
  const api: WatchApi = {
    fetchOpenShiftResources: async () => {
      if (listCalls > 0) waited.push(states.at(-2));
      const next = lists[Math.min(listCalls, lists.length - 1)];
      listCalls++;
      return { ...next, resources: [...next.resources] };
    },
    watchOpenShiftStream: (_server, _token, path, version, signal, onEvent) =>
      new Promise(resolve => {
        watches.push({ path, version, send: onEvent, end: resolve });
        signal.addEventListener("abort", () => resolve("end"), { once: true });
      }),
  };
  const sessions = createWatchSessions({
    api,
    config: () => config,
    token: async () => token,
    retryDelayMs: 5,
    onLiveState: state => states.push(state),
    listed: () => held,
    setListed: next => {
      held = next;
    },
    applyEvent: event => (held ? applyOpenShiftWatchEvent(held, event, config.commitShaAnnotation) : "ignored"),
    apply: next => applied.push(next),
    setStatus: (kind, message) => statuses.push(`${kind}: ${message}`),
    clearStatus: () => statuses.push("clear"),
    freeze: () => {
      frozen = true;
    },
  });
  return {
    sessions,
    watches,
    states,
    waited,
    statuses,
    applied,
    held: () => held,
    frozen: () => frozen,
    listCalls: () => listCalls,
  };
}

test("no token: no session", async () => {
  const h = harness([list()], null);
  await h.sessions.run(new AbortController().signal, () => true);
  expect(h.listCalls()).toBe(0);
  expect(h.states).toEqual([]);
});

test("lists, builds the commits, watches from the list's version, and builds a burst of events once", async () => {
  const h = harness([list()]);
  const stop = new AbortController();
  const session = h.sessions.run(stop.signal, () => true);
  await waitFor(() => h.watches.length === 1);
  expect(h.watches[0]).toMatchObject({ path: "/api/v1/namespaces/ns/pods", version: "7" });
  expect(h.applied).toHaveLength(1);
  expect(h.statuses).toEqual(["clear"]);
  expect(h.states.at(-1)).toBe("live");

  h.watches[0].send(podAdded);
  h.watches[0].send({ ...podAdded, type: "MODIFIED" });
  expect(h.held()?.resources.map(resource => resource.name)).toEqual(["app-1-a"]);
  await eventually(() => expect(h.applied).toHaveLength(2));
  await pause(150);
  expect(h.applied).toHaveLength(2);

  stop.abort();
  await session;
  expect(h.states.at(-1)).toBe("idle");
});

test("a session that ends builds nothing after it, and its burst goes with it", async () => {
  const h = harness([list()]);
  const stop = new AbortController();
  const session = h.sessions.run(stop.signal, () => true);
  await waitFor(() => h.watches.length === 1);
  h.watches[0].send(podAdded);
  stop.abort();
  await session;
  await pause(150);
  expect(h.applied).toHaveLength(1);
});

test("a newer session stops the burst the one before it gathered", async () => {
  const h = harness([list()]);
  const first = new AbortController();
  const older = h.sessions.run(first.signal, () => true);
  await waitFor(() => h.watches.length === 1);
  h.watches[0].send(podAdded);
  const second = new AbortController();
  const newer = h.sessions.run(second.signal, () => true);
  await waitFor(() => h.watches.length === 2);
  const appliedByNewer = h.applied.length;
  await pause(150);
  expect(h.applied).toHaveLength(appliedByNewer);
  first.abort();
  second.abort();
  await Promise.all([older, newer]);
});

test("one watch that ends reads the list again, and every watch starts from it", async () => {
  const h = harness([list(), list({ resourceVersions: new Map([["ns:Pod", "9"]]) })]);
  const stop = new AbortController();
  const session = h.sessions.run(stop.signal, () => true);
  await waitFor(() => h.watches.length === 1);
  h.watches[0].end("end");
  await waitFor(() => h.watches.length === 2);
  expect(h.watches[1].version).toBe("9");
  expect(h.listCalls()).toBe(2);
  // Its watches ended: no longer live, and not fetching until the list is read.
  expect(h.waited).toEqual(["idle"]);
  stop.abort();
  await session;
});

test("a quiet watch watches again from the last version it heard, alone: no list read again, the others go on", async () => {
  const h = harness([
    list({
      resourceVersions: new Map([
        ["ns:Pod", "7"],
        ["ns:Deployment", "7"],
      ]),
    }),
  ]);
  const stop = new AbortController();
  const session = h.sessions.run(stop.signal, () => true);
  await waitFor(() => h.watches.length === 2);
  const pods = h.watches[1];
  expect(pods.path).toBe("/api/v1/namespaces/ns/pods");
  pods.send({ type: "BOOKMARK", object: { metadata: { resourceVersion: "12" } } });
  pods.end("quiet");
  await waitFor(() => h.watches.length === 3);
  expect(h.watches[2]).toMatchObject({ path: pods.path, version: "12" });
  expect(h.listCalls()).toBe(1);
  // Still live, and the other watch still open: nothing started it again.
  expect(h.states.at(-1)).toBe("live");
  expect(h.watches).toHaveLength(3);
  // Quiet again before hearing anything: from the same version.
  h.watches[2].end("quiet");
  await waitFor(() => h.watches.length === 4);
  expect(h.watches[3].version).toBe("12");
  // One that is gone reads the list again, and every watch starts from it.
  h.watches[3].end("gone");
  await waitFor(() => h.listCalls() === 2 && h.watches.length === 6);
  stop.abort();
  await session;
});

test("after a list that partly failed, a quiet watch reads the list again: what failed is asked again", async () => {
  const partial = list({
    failures: [{ namespace: "ns", kind: "Deployment", path: "", error: "500" }],
    error: "partial",
  });
  const h = harness([partial, list()]);
  const stop = new AbortController();
  const session = h.sessions.run(stop.signal, () => true);
  await waitFor(() => h.watches.length === 1);
  h.watches[0].end("quiet");
  await waitFor(() => h.listCalls() === 2 && h.watches.length === 2);
  expect(h.statuses).toEqual(["warning: partial", "clear"]);
  stop.abort();
  await session;
});

test("an expired token on the list or a watch freezes and says so", async () => {
  const onList = harness([list({ failure: "auth", error: "401", successfulRequests: 0 })]);
  await onList.sessions.run(new AbortController().signal, () => true);
  expect(onList.frozen()).toBe(true);
  expect(onList.statuses).toEqual([`error: ${OPENSHIFT_BANNER.tokenExpired}`]);

  const onWatch = harness([list()]);
  const session = onWatch.sessions.run(new AbortController().signal, () => true);
  await waitFor(() => onWatch.watches.length === 1);
  onWatch.watches[0].end("auth");
  await session;
  expect(onWatch.frozen()).toBe(true);
  expect(onWatch.statuses.at(-1)).toBe(`error: ${OPENSHIFT_BANNER.tokenExpired}`);
});

test("refused watches warn, and a session whose every watch was refused ends", async () => {
  const h = harness([list()]);
  const session = h.sessions.run(new AbortController().signal, () => true);
  await waitFor(() => h.watches.length === 1);
  h.watches[0].end("forbidden");
  await session;
  expect(h.statuses.at(-1)).toBe(`warning: ${OPENSHIFT_BANNER.watchDenied}`);
  expect(h.states.at(-1)).toBe("idle");
});

test("a list that failed whole keeps the last one, says why, and tries again", async () => {
  const h = harness([list({ successfulRequests: 0, error: "cluster unreachable" }), list()]);
  const stop = new AbortController();
  const session = h.sessions.run(stop.signal, () => true);
  await waitFor(() => h.watches.length === 1);
  expect(h.statuses).toEqual(["error: cluster unreachable", "clear"]);
  expect(h.listCalls()).toBe(2);
  stop.abort();
  await session;
});

test("while it waits to ask again after a failed list, nothing is fetching", async () => {
  const h = harness([list({ successfulRequests: 0, error: "cluster unreachable" }), list()]);
  const stop = new AbortController();
  const session = h.sessions.run(stop.signal, () => true);
  await waitFor(() => h.watches.length === 1);
  expect(h.states.slice(0, 4)).toEqual(["loading", "loading", "idle", "loading"]);
  stop.abort();
  await session;
});

test("with nothing to watch (no version to watch from), the list is read again less often each time", async () => {
  const h = harness([list({ resourceVersions: new Map() })]);
  const stop = new AbortController();
  const started = performance.now();
  const session = h.sessions.run(stop.signal, () => true);
  await waitFor(() => h.listCalls() >= 6);
  // Waits of 5, 10, 20, 40 and 80 ms between the six: at 5 ms each it took 25.
  expect(performance.now() - started).toBeGreaterThanOrEqual(150);
  // Reading the list is fetching, the waits between are not (up to 10 s each).
  expect(h.waited.slice(0, 5)).toEqual(["idle", "idle", "idle", "idle", "idle"]);
  stop.abort();
  await session;
});

test("watches that end at once (a proxy closing them) read the list again less often each time, as nothing to watch does", async () => {
  const h = harness([list()]);
  const stop = new AbortController();
  const started = performance.now();
  const session = h.sessions.run(stop.signal, () => true);
  for (let watch = 0; watch < 6; watch++) {
    await waitFor(() => h.watches.length === watch + 1);
    h.watches[watch].end("end");
  }
  await waitFor(() => h.listCalls() >= 7);
  // Waits of 5, 10, 20, 40, 80 and 160 ms between the seven: at 5 ms each it took 30.
  expect(performance.now() - started).toBeGreaterThanOrEqual(300);
  stop.abort();
  await session;
});

test("a session no longer current stops", async () => {
  const h = harness([list()]);
  let current = true;
  const session = h.sessions.run(new AbortController().signal, () => current);
  await waitFor(() => h.watches.length === 1);
  current = false;
  h.watches[0].end("end");
  await session;
  expect(h.listCalls()).toBe(1);
});
