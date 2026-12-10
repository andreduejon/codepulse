import { afterEach, describe, expect, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import { buildGraph } from "../src/core/git/graph";
import { pause, settle, waitFor } from "../src/testing/wait";
import { createAppState } from "../src/tui/context/state";
import { useProviderFetchLifecycle } from "../src/tui/providers/shared/use-provider-fetch-lifecycle";

const disposers: Array<() => void> = [];

/** Graph rows for commits `shas`, newest first. */
const rows = (shas: string[]) =>
  buildGraph(
    shas.map(hash => ({
      hash,
      shortHash: hash.slice(0, 7),
      parents: [],
      subject: hash,
      body: "",
      author: "A",
      authorEmail: "a@example.test",
      authorDate: "2026-01-01T00:00:00Z",
      committer: "A",
      committerEmail: "a@example.test",
      commitDate: "2026-01-01T00:00:00Z",
      refs: [],
    })),
  );

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});

describe("useProviderFetchLifecycle", () => {
  test("suspension aborts and invalidates work without resetting memory, including after resume", async () => {
    const [suspended, setSuspended] = createSignal(false);
    let lifecycle!: ReturnType<typeof useProviderFetchLifecycle>;
    let memory = "cached";
    let resets = 0;
    const requests: Array<{ signal?: AbortSignal; resolve: () => void }> = [];
    createRoot(dispose => {
      disposers.push(dispose);
      const { state, actions } = createAppState(100, 0, 0);
      actions.setRepoPath("/repo");
      actions.setActiveProviderView("jenkins");
      lifecycle = useProviderFetchLifecycle({
        state,
        providerId: "jenkins",
        suspended,
        identity: () => "id",
        isAvailable: () => true,
        isBackgroundReady: () => false,
        skipShaBackground: true,
        queriedSHAs: new Set(),
        reportUnavailable: () => {},
        runInitialFetch: async ({ signal, epoch }) => {
          await new Promise<void>(resolve => requests.push({ signal, resolve }));
          if (lifecycle.isCurrent(epoch, "/repo")) memory = "fresh";
        },
        runRefresh: async () => {},
        onResetCaches: () => {
          resets++;
          memory = "";
        },
      });
    });
    const oldEpoch = lifecycle.getEpoch();
    // Queue catch-up behind the active request: awaiting it waits until it has run, or a cancel drops it.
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
    let lifecycle!: ReturnType<typeof useProviderFetchLifecycle>;
    let setInterval!: (value: number) => void;
    let fetches = 0;
    let refreshes = 0;
    let probes = 0;
    createRoot(dispose => {
      disposers.push(dispose);
      const { state, actions } = createAppState(100, 0, 0);
      actions.setActiveProviderView("jenkins");
      actions.setAutoRefreshInterval(5);
      setInterval = actions.setAutoRefreshInterval;
      lifecycle = useProviderFetchLifecycle({
        state,
        providerId: "jenkins",
        suspended,
        identity: () => "id",
        isAvailable: () => {
          probes++;
          return true;
        },
        isBackgroundReady: () => false,
        skipShaBackground: true,
        queriedSHAs: new Set(),
        reportUnavailable: () => {},
        runInitialFetch: async () => {
          fetches++;
          lifecycle.noteFetchStarted();
        },
        runRefresh: async () => {
          refreshes++;
        },
        onResetCaches: () => {},
      });
    });
    lifecycle.resetCaches();
    lifecycle.startAutoRefresh();
    setInterval(3);
    await lifecycle.fetchInitial();
    await lifecycle.fetchRefresh();
    await pause(15);
    expect(probes).toBe(0);
    expect(fetches).toBe(0);
    expect(refreshes).toBe(0);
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
    createRoot(dispose => {
      disposers.push(dispose);
      const { state, actions } = createAppState(100, 0, 0);
      actions.setAutoRefreshInterval(0);
      const lifecycle = useProviderFetchLifecycle({
        state,
        providerId: "jenkins",
        identity: () => "id",
        isAvailable: () => true,
        isBackgroundReady: () => false,
        skipShaBackground: true,
        queriedSHAs: new Set(),
        reportUnavailable: () => {},
        runInitialFetch: async () => {
          initialCalls++;
          if (initialCalls === 1) {
            await new Promise<void>(r => {
              resolveFirst = r;
            });
          }
        },
        runRefresh: async () => {},
        onResetCaches: () => {},
      });
      void lifecycle.fetchInitial();
      void lifecycle.fetchInitial();
    });
    expect(initialCalls).toBe(1);
    resolveFirst();
    await waitFor(() => initialCalls > 1);
    expect(initialCalls).toBe(2);
  });

  test("resetCaches bumps epoch and notifies owner", () => {
    let resets = 0;
    createRoot(dispose => {
      disposers.push(dispose);
      const { state, actions } = createAppState(100, 0, 0);
      actions.setAutoRefreshInterval(0);
      const lifecycle = useProviderFetchLifecycle({
        state,
        providerId: "jenkins",
        identity: () => "id",
        isAvailable: () => true,
        isBackgroundReady: () => false,
        skipShaBackground: true,
        queriedSHAs: new Set(),
        reportUnavailable: () => {},
        runInitialFetch: async () => {},
        runRefresh: async () => {},
        onResetCaches: () => {
          resets++;
        },
      });
      expect(lifecycle.getEpoch()).toBe(0);
      lifecycle.resetCaches();
      expect(lifecycle.getEpoch()).toBe(1);
    });
    expect(resets).toBe(1);
  });

  test("resetCaches aborts active work and invalidates captured repository context", async () => {
    let signal: AbortSignal | undefined;
    let lifecycle!: ReturnType<typeof useProviderFetchLifecycle>;
    createRoot(dispose => {
      disposers.push(dispose);
      const { state, actions } = createAppState(100, 0, 0);
      actions.setRepoPath("/repo-a");
      actions.setAutoRefreshInterval(0);
      lifecycle = useProviderFetchLifecycle({
        state,
        providerId: "jenkins",
        identity: () => state.repoPath(),
        isAvailable: () => true,
        isBackgroundReady: () => false,
        skipShaBackground: true,
        queriedSHAs: new Set(),
        reportUnavailable: () => {},
        runInitialFetch: async args => {
          signal = args.signal;
          await new Promise<void>(() => {});
        },
        runRefresh: async () => {},
        onResetCaches: () => {},
      });
      void lifecycle.fetchInitial(new AbortController().signal);
      const epoch = lifecycle.getEpoch();
      expect(lifecycle.isCurrent(epoch, "/repo-a")).toBe(true);
      lifecycle.resetCaches();
      expect(lifecycle.isCurrent(epoch, "/repo-a")).toBe(false);
    });
    expect(signal?.aborted).toBe(true);
  });

  test("repository path mismatch invalidates captured work before reactive reset", () => {
    createRoot(dispose => {
      disposers.push(dispose);
      const { state, actions } = createAppState(100, 0, 0);
      actions.setRepoPath("/repo-a");
      const lifecycle = useProviderFetchLifecycle({
        state,
        providerId: "jenkins",
        identity: () => state.repoPath(),
        isAvailable: () => true,
        isBackgroundReady: () => false,
        skipShaBackground: true,
        queriedSHAs: new Set(),
        reportUnavailable: () => {},
        runInitialFetch: async () => {},
        runRefresh: async () => {},
        onResetCaches: () => {},
      });
      const epoch = lifecycle.getEpoch();
      actions.setRepoPath("/repo-b");
      expect(lifecycle.isCurrent(epoch, "/repo-a")).toBe(false);
    });
  });

  test("repo switches settle cancelled initial fetches and refreshes without rejecting", async () => {
    let lifecycle!: ReturnType<typeof useProviderFetchLifecycle>;
    const waitForAbort = ({ signal }: { signal?: AbortSignal }) =>
      new Promise<void>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    createRoot(dispose => {
      disposers.push(dispose);
      const { state } = createAppState(100, 0, 0);
      lifecycle = useProviderFetchLifecycle({
        state,
        providerId: "jenkins",
        identity: () => "id",
        isAvailable: () => true,
        isBackgroundReady: () => false,
        skipShaBackground: true,
        queriedSHAs: new Set(),
        reportUnavailable: () => {},
        runInitialFetch: waitForAbort,
        runRefresh: waitForAbort,
        onResetCaches: () => {},
      });
    });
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

  test("reports unavailable instead of fetching", () => {
    let reported = false;
    let fetched = false;
    createRoot(dispose => {
      disposers.push(dispose);
      const { state, actions } = createAppState(100, 0, 0);
      actions.setAutoRefreshInterval(0);
      const lifecycle = useProviderFetchLifecycle({
        state,
        providerId: "jenkins",
        identity: () => "id",
        isAvailable: () => false,
        isBackgroundReady: () => false,
        skipShaBackground: true,
        queriedSHAs: new Set(),
        reportUnavailable: showStatus => {
          reported = showStatus;
        },
        runInitialFetch: async () => {
          fetched = true;
        },
        runRefresh: async () => {},
        onResetCaches: () => {},
      });
      void lifecycle.fetchInitial(undefined, undefined, true);
    });
    expect(reported).toBe(true);
    expect(fetched).toBe(false);
  });

  test("skips auto refresh during backoff and allows a manual refresh", async () => {
    let refreshes = 0;
    await new Promise<void>(resolve => {
      createRoot(dispose => {
        disposers.push(dispose);
        const { state, actions } = createAppState(100, 0, 0);
        actions.setAutoRefreshInterval(0);
        const lifecycle = useProviderFetchLifecycle({
          state,
          providerId: "jenkins",
          identity: () => "id",
          isAvailable: () => true,
          isBackgroundReady: () => false,
          skipShaBackground: true,
          queriedSHAs: new Set(),
          reportUnavailable: () => {},
          runInitialFetch: async () => {},
          runRefresh: async () => {
            refreshes++;
          },
          onResetCaches: () => {},
        });
        lifecycle.noteFetchResult(false);
        void lifecycle.fetchRefresh(undefined, false).then(() => lifecycle.fetchRefresh(undefined, true).then(resolve));
      });
    });
    expect(refreshes).toBe(1);
  });

  test("the dashboard counts as the provider's view: a quiet first fetch, then auto refresh until it leaves", async () => {
    const fetches: Array<{ signal?: AbortSignal; showStatus: boolean; resolve: () => void }> = [];
    let refreshes = 0;
    let setView!: (view: "dashboard" | "git" | "jenkins") => void;
    createRoot(dispose => {
      disposers.push(dispose);
      const { state, actions } = createAppState(100, 0, 0);
      actions.setRepoPath("/repo");
      actions.setActiveProviderView("dashboard");
      setView = view => actions.setActiveProviderView(view);
      const lifecycle = useProviderFetchLifecycle({
        state,
        providerId: "jenkins",
        identity: () => "id",
        isAvailable: () => true,
        isBackgroundReady: () => false,
        skipShaBackground: true,
        queriedSHAs: new Set(),
        refreshInterval: () => 20,
        reportUnavailable: () => {},
        runInitialFetch: async ({ signal, showStatus }) => {
          lifecycle.noteFetchStarted();
          await new Promise<void>(resolve => fetches.push({ signal, showStatus, resolve }));
        },
        runRefresh: async () => {
          refreshes++;
        },
        onResetCaches: () => {},
      });
    });
    await settle();
    // No loading status or banner on the dashboard: its fetches are the provider's own, quietly.
    expect(fetches.map(fetch => fetch.showStatus)).toEqual([false]);

    // Opening the provider's tab keeps the fetch: nothing starts over, nothing is cancelled.
    setView("jenkins");
    await settle();
    expect(fetches).toHaveLength(1);
    expect(fetches[0]?.signal?.aborted).toBe(false);
    setView("dashboard");
    fetches[0]?.resolve();
    await waitFor(() => refreshes > 0);
    expect(refreshes).toBeGreaterThan(0);

    // Another view stops it.
    setView("git");
    const stopped = refreshes;
    await pause(70);
    expect(refreshes).toBe(stopped);
  });

  test("fetchOnLoad: one quiet fetch once the repository's graph is read, on any view, and again for a new one", async () => {
    const fetches: boolean[] = [];
    let actions!: ReturnType<typeof createAppState>["actions"];
    let setIdentity!: (value: string) => void;
    createRoot(dispose => {
      disposers.push(dispose);
      const app = createAppState(100, 0, 0);
      actions = app.actions;
      actions.setRepoPath("/repo");
      const [identity, setId] = createSignal("first");
      setIdentity = setId;
      useProviderFetchLifecycle({
        state: app.state,
        providerId: "openshift",
        identity,
        isAvailable: () => true,
        isBackgroundReady: () => false,
        skipShaBackground: true,
        fetchOnLoad: true,
        queriedSHAs: new Set(),
        reportUnavailable: () => {},
        // Fails without marking a fetch: a failure must not make every graph read try again.
        runInitialFetch: async ({ showStatus }) => {
          fetches.push(showStatus);
        },
        runRefresh: async () => {},
        onResetCaches: () => {},
      });
    });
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

  test("leaving for a view that is neither cancels the dashboard's first fetch", async () => {
    const signals: Array<AbortSignal | undefined> = [];
    let setView!: (view: "dashboard" | "git") => void;
    createRoot(dispose => {
      disposers.push(dispose);
      const { state, actions } = createAppState(100, 0, 0);
      actions.setRepoPath("/repo");
      actions.setActiveProviderView("dashboard");
      setView = view => actions.setActiveProviderView(view);
      useProviderFetchLifecycle({
        state,
        providerId: "jenkins",
        identity: () => "id",
        isAvailable: () => true,
        isBackgroundReady: () => false,
        skipShaBackground: true,
        queriedSHAs: new Set(),
        reportUnavailable: () => {},
        runInitialFetch: ({ signal }) => {
          signals.push(signal);
          return new Promise<void>(() => {});
        },
        runRefresh: async () => {},
        onResetCaches: () => {},
      });
    });
    await settle();
    expect(signals).toHaveLength(1);
    setView("git");
    expect(signals[0]?.aborted).toBe(true);
  });
});
