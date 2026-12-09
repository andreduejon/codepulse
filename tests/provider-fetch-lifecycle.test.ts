import { afterEach, describe, expect, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import { buildGraph } from "../src/core/git/graph";
import { makeCommit } from "../src/testing/fixtures";
import { pause, settle, waitFor } from "../src/testing/wait";
import { createAppState } from "../src/tui/context/state";
import { useProviderFetchLifecycle } from "../src/tui/providers/shared/use-provider-fetch-lifecycle";

const disposers: Array<() => void> = [];
const rows = (shas: string[]) => buildGraph(shas.map(hash => makeCommit({ hash, subject: hash })));

type LifecycleOpts = Parameters<typeof useProviderFetchLifecycle>[0];

function mountLifecycle(
  overrides:
    | Partial<Omit<LifecycleOpts, "state">>
    | ((
        getLifecycle: () => ReturnType<typeof useProviderFetchLifecycle>,
      ) => Partial<Omit<LifecycleOpts, "state">>) = {},
  init?: (app: ReturnType<typeof createAppState>) => void,
) {
  let app!: ReturnType<typeof createAppState>;
  let lifecycle!: ReturnType<typeof useProviderFetchLifecycle>;
  createRoot(dispose => {
    disposers.push(dispose);
    app = createAppState(100, 0, 0);
    app.actions.setAutoRefreshInterval(0);
    init?.(app);
    const extra = typeof overrides === "function" ? overrides(() => lifecycle) : overrides;
    lifecycle = useProviderFetchLifecycle({
      state: app.state,
      providerId: "jenkins",
      identity: () => "id",
      isAvailable: () => true,
      isBackgroundReady: () => false,
      skipShaBackground: true,
      queriedSHAs: new Set(),
      reportUnavailable: () => {},
      runInitialFetch: async () => {},
      runRefresh: async () => {},
      onResetCaches: () => {},
      ...extra,
    });
  });
  return { ...app, lifecycle };
}

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});

describe("useProviderFetchLifecycle", () => {
  test("suspension aborts and invalidates work without resetting memory, including after resume", async () => {
    const [suspended, setSuspended] = createSignal(false);
    let memory = "cached";
    let resets = 0;
    const requests: Array<{ signal?: AbortSignal; resolve: () => void }> = [];
    const { lifecycle } = mountLifecycle(
      {
        suspended,
        runInitialFetch: async ({ signal, epoch }) => {
          await new Promise<void>(resolve => requests.push({ signal, resolve }));
          if (lifecycle.isCurrent(epoch, "/repo")) memory = "fresh";
        },
        onResetCaches: () => {
          resets++;
          memory = "";
        },
      },
      app => {
        app.actions.setRepoPath("/repo");
        app.actions.setActiveProviderView("jenkins");
      },
    );
    const oldEpoch = lifecycle.getEpoch();
    const queued = lifecycle.fetchInitial();
    setSuspended(true);
    await queued;
    expect(requests[0].signal?.aborted).toBe(true);
    expect(lifecycle.isCurrent(oldEpoch, "/repo")).toBe(false);
    expect(memory).toBe("cached");
    expect(resets).toBe(0);
    await lifecycle.fetchInitial(undefined, undefined, true);
    await lifecycle.fetchRefresh(undefined, true);
    expect(requests).toHaveLength(1);
    setSuspended(false);
    expect(requests).toHaveLength(2);
    requests[0].resolve();
    await settle();
    expect(memory).toBe("cached");
    expect(requests).toHaveLength(2);
    requests[1].resolve();
    await settle();
    expect(memory).toBe("fresh");
  });

  test("explicit invalidation and timer changes cannot restart a suspended provider", async () => {
    const [suspended, setSuspended] = createSignal(true);
    let fetches = 0;
    let refreshes = 0;
    let probes = 0;
    const { actions, lifecycle } = mountLifecycle(
      {
        suspended,
        isAvailable: () => {
          probes++;
          return true;
        },
        runInitialFetch: async () => {
          fetches++;
          lifecycle.noteFetchStarted();
        },
        runRefresh: async () => {
          refreshes++;
        },
      },
      app => {
        app.actions.setActiveProviderView("jenkins");
        app.actions.setAutoRefreshInterval(5);
      },
    );
    lifecycle.resetCaches();
    lifecycle.startAutoRefresh();
    actions.setAutoRefreshInterval(3);
    await lifecycle.fetchInitial();
    await lifecycle.fetchRefresh();
    await pause(15);
    expect([probes, fetches, refreshes]).toEqual([0, 0, 0]);
    setSuspended(false);
    await waitFor(() => fetches > 0 && refreshes > 0);
    expect(fetches).toBe(1);
    expect(refreshes).toBeGreaterThan(0);
    setSuspended(true);
    const before = refreshes;
    await pause(15);
    expect(refreshes).toBe(before);
  });

  test("queues a second fetch while one is in flight", async () => {
    let resolveFirst!: () => void;
    let initialCalls = 0;
    const { lifecycle } = mountLifecycle({
      runInitialFetch: async () => {
        if (++initialCalls === 1) await new Promise<void>(r => (resolveFirst = r));
      },
    });
    void lifecycle.fetchInitial();
    void lifecycle.fetchInitial();
    expect(initialCalls).toBe(1);
    resolveFirst();
    await waitFor(() => initialCalls > 1);
    expect(initialCalls).toBe(2);
  });

  test("resetCaches bumps epoch, notifies owner, aborts active work, and invalidates repo context", () => {
    let resets = 0;
    let signal: AbortSignal | undefined;
    const { actions, lifecycle } = mountLifecycle(
      {
        runInitialFetch: async args => {
          signal = args.signal;
          await new Promise<void>(() => {});
        },
        onResetCaches: () => resets++,
      },
      app => app.actions.setRepoPath("/repo-a"),
    );
    expect(lifecycle.getEpoch()).toBe(0);
    void lifecycle.fetchInitial(new AbortController().signal);
    const epoch = lifecycle.getEpoch();
    expect(lifecycle.isCurrent(epoch, "/repo-a")).toBe(true);
    lifecycle.resetCaches();
    expect(lifecycle.getEpoch()).toBe(1);
    expect(resets).toBe(1);
    expect(lifecycle.isCurrent(epoch, "/repo-a")).toBe(false);
    expect(signal?.aborted).toBe(true);

    const epoch2 = lifecycle.getEpoch();
    actions.setRepoPath("/repo-b");
    expect(lifecycle.isCurrent(epoch2, "/repo-a")).toBe(false);
  });

  test("repo switches settle cancelled initial fetches and refreshes without rejecting", async () => {
    const waitForAbort = ({ signal }: { signal?: AbortSignal }) =>
      new Promise<void>((_resolve, reject) =>
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true }),
      );
    const { lifecycle } = mountLifecycle({ runInitialFetch: waitForAbort, runRefresh: waitForAbort });
    const initial = lifecycle.fetchInitial();
    lifecycle.resetCaches();
    await expect(initial).resolves.toBeUndefined();
    const refresh = lifecycle.fetchRefresh();
    lifecycle.resetCaches();
    await expect(refresh).resolves.toBeUndefined();
  });

  test("clearProviderState removes badges, statuses, and refresh timestamps", () => {
    createRoot(dispose => {
      disposers.push(dispose);
      const { state, actions } = createAppState();
      actions.setActiveProviderView("jenkins");
      actions.setGraphBadges(
        "jenkins",
        new Map([
          [
            "sha",
            {
              sha: "sha",
              badge: "pass",
              passCount: 1,
              failCount: 0,
              runningCount: 0,
              latestRunAt: "now",
              latestStatus: "pass",
            },
          ],
        ]),
      );
      actions.setProviderStatus("jenkins", { kind: "error", message: "old repo" });
      actions.setProviderLastSuccessfulRefresh("jenkins", new Date());
      actions.clearProviderState();
      expect(state.graphBadges()).toEqual(new Map());
      expect(state.providerStatusFor("jenkins")).toEqual({ kind: "idle" });
      expect(state.providerLastSuccessfulRefresh()).toEqual(new Map());
    });
  });

  test("reports unavailable instead of fetching, and skips auto refresh during backoff while allowing manual refresh", async () => {
    let reported = false;
    let fetched = false;
    const unavail = mountLifecycle({
      isAvailable: () => false,
      reportUnavailable: show => (reported = show),
      runInitialFetch: async () => {
        fetched = true;
      },
    });
    void unavail.lifecycle.fetchInitial(undefined, undefined, true);
    expect(reported).toBe(true);
    expect(fetched).toBe(false);

    let refreshes = 0;
    const backed = mountLifecycle({
      runRefresh: async () => {
        refreshes++;
      },
    });
    backed.lifecycle.noteFetchResult(false);
    await backed.lifecycle.fetchRefresh(undefined, false);
    await backed.lifecycle.fetchRefresh(undefined, true);
    expect(refreshes).toBe(1);
  });

  test("the dashboard counts as the provider's view: quiet first fetch, auto refresh until leave, and cancel on leave", async () => {
    const fetches: Array<{ signal?: AbortSignal; showStatus: boolean; resolve: () => void }> = [];
    let refreshes = 0;
    const { actions } = mountLifecycle(
      getLifecycle => ({
        refreshInterval: () => 20,
        runInitialFetch: async ({ signal, showStatus }) => {
          getLifecycle().noteFetchStarted();
          await new Promise<void>(resolve => fetches.push({ signal, showStatus, resolve }));
        },
        runRefresh: async () => {
          refreshes++;
        },
      }),
      app => {
        app.actions.setRepoPath("/repo");
        app.actions.setActiveProviderView("dashboard");
      },
    );
    await settle();
    expect(fetches.map(f => f.showStatus)).toEqual([false]);
    actions.setActiveProviderView("jenkins");
    await settle();
    expect(fetches).toHaveLength(1);
    expect(fetches[0]?.signal?.aborted).toBe(false);
    actions.setActiveProviderView("dashboard");
    fetches[0]?.resolve();
    await waitFor(() => refreshes > 0);
    expect(refreshes).toBeGreaterThan(0);
    actions.setActiveProviderView("git");
    const stopped = refreshes;
    await pause(70);
    expect(refreshes).toBe(stopped);

    const signals: Array<AbortSignal | undefined> = [];
    const leaving = mountLifecycle(
      {
        runInitialFetch: ({ signal }) => {
          signals.push(signal);
          return new Promise<void>(() => {});
        },
      },
      app => {
        app.actions.setRepoPath("/repo");
        app.actions.setActiveProviderView("dashboard");
      },
    );
    await settle();
    expect(signals).toHaveLength(1);
    leaving.actions.setActiveProviderView("git");
    expect(signals[0]?.aborted).toBe(true);
  });

  test("fetchOnLoad: one quiet fetch once the repository's graph is read, on any view, and again for a new one", async () => {
    const fetches: boolean[] = [];
    const [identity, setIdentity] = createSignal("first");
    const { actions } = mountLifecycle(
      {
        providerId: "openshift",
        identity,
        fetchOnLoad: true,
        runInitialFetch: async ({ showStatus }) => {
          fetches.push(showStatus);
        },
      },
      app => app.actions.setRepoPath("/repo"),
    );
    await settle();
    expect(fetches).toEqual([]);
    actions.setGraphRows(rows(["a"]));
    await settle();
    expect(fetches).toEqual([false]);
    actions.setGraphRows(rows(["b", "a"]));
    await settle();
    expect(fetches).toEqual([false]);
    setIdentity("second");
    await settle();
    expect(fetches).toEqual([false, false]);
  });
});
