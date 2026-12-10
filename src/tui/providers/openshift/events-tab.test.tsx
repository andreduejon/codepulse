import { expect, mock, test } from "bun:test";
import { createSignal } from "solid-js";
import type { OpenShiftFailure } from "../../../core/openshift/failures";
import type { OpenShiftCommitData, OpenShiftResource } from "../../../core/openshift/types";
import { type OpenShiftWarning, warningTarget } from "../../../core/openshift/warnings";
import { makeNavRef, makeOpenShiftData, makeOpenShiftResource } from "../../../testing/fixtures";
import { testRender } from "../../../testing/render";
import { rgba, screenHelpers, withSetup } from "../../../testing/ui-harness";
import { settle } from "../../../testing/wait";
import { createDetailMemory } from "../../components/detail-memory";
import { createThemeState, ThemeContext } from "../../context/theme";
import { type OpenShiftDetailSource, openshiftEventsDetail } from "./detail-entry";
import { OpenShiftEventsTab } from "./events-tab";
import { namespaceKey, reasonKey } from "./events-tree";

const SHA = "a".repeat(40);
const NOW = Date.now();
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const warning = (overrides: Partial<OpenShiftWarning> = {}): OpenShiftWarning => ({
  id: "event-1",
  namespace: "shop-test",
  kind: "Pod",
  name: "shop-api-7d9f8-x2k4q",
  reason: "BackOff",
  message: "Back-off restarting failed container api in pod shop-api-7d9f8-x2k4q",
  count: 61,
  firstSeen: minutesAgo(40),
  lastSeen: minutesAgo(2),
  ...overrides,
});

async function renderEventsTab(
  warnings: OpenShiftWarning[],
  options: {
    cached?: readonly string[];
    removed?: readonly string[];
    pruned?: readonly string[];
    normal?: OpenShiftWarning[];
    failures?: OpenShiftFailure[];
    target?: string;
    collapsed?: readonly string[];
  } = {},
) {
  const resources = warnings
    .filter(e => !options.removed?.includes(e.id))
    .map(e =>
      makeOpenShiftResource({
        id: `${e.kind}:${e.namespace}:${e.name}`,
        kind: e.kind as OpenShiftResource["kind"],
        namespace: e.namespace,
        name: e.name,
        status: "pass",
        ...(options.pruned?.includes(e.id) ? { cacheOnly: true } : {}),
      }),
    );
  const data: OpenShiftCommitData = {
    ...makeOpenShiftData(SHA, resources),
    warnings,
    ...(options.normal ? { normalEvents: options.normal } : {}),
    ...(options.failures ? { failures: options.failures } : {}),
  };
  const [cursor, setCursor] = createSignal(0);
  const action = mock((_action: string | null) => {});
  const opened = mock((_resource: OpenShiftResource, _options?: { eventsOnly: boolean }) => {});
  const fetchCommitData = mock(async (_sha: string, _force?: boolean) => {});
  const navRef = makeNavRef();
  const theme = createThemeState();
  const memory = createDetailMemory();
  if (options.collapsed) memory("events", () => ({ sha: SHA, collapsed: new Set(options.collapsed) }));
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <box width={60} flexDirection="column">
          <OpenShiftEventsTab
            sha={SHA}
            getCommitData={() => data}
            fetchCommitData={fetchCommitData}
            liveAge={() => "live"}
            navRef={navRef}
            detailCursorIndex={cursor}
            detailFocused={() => true}
            setDetailCursorAction={action}
            setDetailCursorIndex={setCursor}
            onOpenResource={opened}
            isCached={e => options.cached?.includes(e.id) ?? false}
            isPresent={e => !options.removed?.includes(e.id) && !options.pruned?.includes(e.id)}
            target={options.target}
            memory={memory}
            targetColor="#ff00ff"
          />
        </box>
      </ThemeContext.Provider>
    ),
    { width: 64, height: 24 },
  );
  const s = screenHelpers(setup);
  await settle(setup);
  const enterOn = async (text: string) => {
    const line = s.normLines().findIndex(entry => entry.includes(text));
    setCursor(line === 0 ? 0 : line - 1);
    await settle(setup);
    navRef.activateCurrentItem();
    await settle(setup);
  };
  return {
    ...setup,
    ...s,
    setCursor,
    settle: () => settle(setup),
    enterOn,
    action,
    opened,
    fetchCommitData,
    theme: theme.theme(),
  };
}

test("Reload commit, the count, then namespace, reason newest first, and the resources it happened to", async () => {
  await withSetup(
    await renderEventsTab([
      warning({ id: "event-1" }),
      warning({ id: "event-2", reason: "Unhealthy", message: "Readiness probe failed", lastSeen: minutesAgo(1) }),
      warning({ id: "event-3", namespace: "shop-dev", kind: "Build", name: "shop-api-41", reason: "BuildFailed" }),
    ]),
    async t => {
      expect(t.normLines()).toEqual([
        "Reload commit live",
        "total events 3",
        "├─ ▾ shop-dev 1",
        "│ └─ ▾ BuildFailed 1",
        "│ └─ shop-api-41 2m ago",
        "└─ ▾ shop-test 2",
        "├─ ▾ Unhealthy 1",
        "│ └─ shop-api-7d9f8-x2k4q 1m ago",
        "└─ ▾ BackOff 1",
        "└─ shop-api-7d9f8-x2k4q 2m ago",
      ]);
      expect(t.spanOf("BuildFailed")?.fg).toEqual(rgba(t.theme.warning));
      await t.enterOn("Reload commit");
      expect(t.fetchCommitData).toHaveBeenLastCalledWith(SHA, true);
    },
  );
});

test("a selected row adds no lines; Enter opens resources or toggles reasons and namespaces", async () => {
  await withSetup(await renderEventsTab([warning()]), async t => {
    const before = t.normLines();
    for (const index of [2, 3]) {
      t.setCursor(index);
      await t.settle();
      expect(t.normLines()).toEqual(before);
    }
    expect(t.frame()).not.toMatch(/Back-off restarting|times/);
    await t.enterOn("shop-api-7d9f8-x2k4q");
    expect(t.action).toHaveBeenLastCalledWith("events");
    expect(t.opened).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "Pod", namespace: "shop-test", name: "shop-api-7d9f8-x2k4q" }),
      { eventsOnly: false },
    );
    await t.enterOn("BackOff");
    expect(t.frame()).toContain("▸ BackOff");
    expect(t.frame()).not.toContain("shop-api-7d9f8");
    await t.enterOn("shop-test");
    expect(t.frame()).toContain("▸ shop-test");
    expect(t.frame()).not.toContain("BackOff");
  });
});

test("removed pods, cached reasons, ReplicaSets, empty commits, and pruned builds render and open properly", async () => {
  await withSetup(
    await renderEventsTab(
      [
        warning({ id: "event-1" }),
        warning({ id: "event-2", name: "shop-api-7d9f8-oom7k", reason: "OOMKilling", lastSeen: minutesAgo(18) }),
      ],
      { removed: ["event-2"] },
    ),
    async t => {
      expect(t.normLines().slice(2)).toEqual([
        "└─ ▾ shop-test 2",
        "├─ ▾ BackOff 1",
        "│ └─ shop-api-7d9f8-x2k4q 2m ago",
        "└─ ▾ OOMKilling 1",
        "└─ shop-api-7d9f8-oom7k (cached) 18m ago",
      ]);
      expect(t.spanOf("shop-api-7d9f8-oom7k")?.fg).toEqual(rgba(t.theme.foregroundMuted));
      expect(t.spanOf("shop-api-7d9f8-x2k4q")?.fg).toEqual(rgba(t.theme.foreground));
      await t.enterOn("oom7k");
      expect(t.opened).toHaveBeenLastCalledWith(expect.objectContaining({ name: "shop-api-7d9f8-oom7k" }), {
        eventsOnly: true,
      });
    },
  );

  await withSetup(
    await renderEventsTab(
      [warning({ id: "event-1" }), warning({ id: "event-2", reason: "OOMKilling", lastSeen: minutesAgo(300) })],
      { cached: ["event-2"] },
    ),
    async t => {
      const rows = t.normLines();
      expect(rows[rows.findIndex(l => l.includes("OOMKilling")) + 1]).toContain("x2k4q (cached)");
      expect(rows[rows.findIndex(l => l.includes("BackOff")) + 1]).not.toContain("(cached)");
    },
  );

  await withSetup(
    await renderEventsTab([
      warning({ kind: "ReplicaSet", name: "shop-api-7d9f8", uid: "rs-uid", reason: "FailedCreate" }),
    ]),
    async t => {
      await t.enterOn("─ shop-api-7d9f8");
      expect(t.action).toHaveBeenLastCalledWith("events");
      expect(t.opened).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "ReplicaSet", name: "shop-api-7d9f8", uid: "rs-uid" }),
        { eventsOnly: false },
      );
    },
  );

  await withSetup(await renderEventsTab([]), async t => {
    expect(t.normLines()).toEqual(["Reload commit live", "total events 0"]);
  });

  await withSetup(
    await renderEventsTab(
      [warning({ id: "event-1", namespace: "shop-dev", kind: "Build", name: "shop-api-39", reason: "BuildFailed" })],
      { pruned: ["event-1"] },
    ),
    async t => {
      expect(t.normLines()).toContain("└─ shop-api-39 (cached) 2m ago");
      expect(t.spanOf("shop-api-39")?.fg).toEqual(rgba(t.theme.foregroundMuted));
      await t.enterOn("shop-api-39");
      expect(t.opened).toHaveBeenLastCalledWith(expect.objectContaining({ name: "shop-api-39", cacheOnly: true }), {
        eventsOnly: false,
      });
    },
  );
});

test("Normal events follow warnings in pass color; failing resource statuses lead in red", async () => {
  await withSetup(
    await renderEventsTab([warning({ id: "event-1" })], {
      normal: [
        warning({
          id: "pulled",
          reason: "Pulled",
          message: "Container image already present",
          lastSeen: minutesAgo(1),
        }),
      ],
    }),
    async t => {
      expect(t.normLines()).toEqual([
        "Reload commit live",
        "total events 2",
        "└─ ▾ shop-test 2",
        "├─ ▾ BackOff 1",
        "│ └─ shop-api-7d9f8-x2k4q 2m ago",
        "└─ ▾ Pulled 1",
        "└─ shop-api-7d9f8-x2k4q 1m ago",
      ]);
      expect(t.spanOf("BackOff")?.fg).toEqual(rgba(t.theme.warning));
      expect(t.spanOf("Pulled")?.fg).toEqual(rgba(t.theme.success));
      expect(t.frame()).not.toContain("(cached)");
    },
  );

  const crash: OpenShiftFailure = {
    ...warning({ id: "status:crash", reason: "CrashLoopBackOff", message: "back-off 5m0s", lastSeen: null }),
    status: "waiting",
  };
  await withSetup(await renderEventsTab([warning({ id: "event-1" })], { failures: [crash] }), async t => {
    expect(t.normLines()).toEqual([
      "Reload commit live",
      "total events 2",
      "└─ ▾ shop-test 2",
      "├─ ▾ CrashLoopBackOff 1",
      "│ └─ shop-api-7d9f8-x2k4q waiting",
      "└─ ▾ BackOff 1",
      "└─ shop-api-7d9f8-x2k4q 2m ago",
    ]);
    expect(t.spanOf("CrashLoopBackOff")?.fg).toEqual(rgba(t.theme.error));
    await t.enterOn("waiting");
    expect(t.opened).toHaveBeenLastCalledWith(expect.objectContaining({ name: "shop-api-7d9f8-x2k4q" }), {
      eventsOnly: false,
    });
  });
});

test("Dashboard warning targets exact pod by uid, ignores same-reason status row, and expands collapsed ancestors", async () => {
  const gone = warning({ id: "event-old", uid: "pod-1", lastSeen: minutesAgo(30) });
  await withSetup(
    await renderEventsTab([warning({ id: "event-new", uid: "pod-2" }), gone], {
      removed: ["event-old"],
      target: warningTarget(gone),
    }),
    async t => {
      expect(t.normLines().slice(2)).toEqual([
        "└─ ▾ shop-test 2",
        "└─ ▾ BackOff 2",
        "├─ shop-api-7d9f8-x2k4q 2m ago",
        "└─ shop-api-7d9f8-x2k4q (cached) 30m ago",
      ]);
      await t.settle();
      expect(t.spanOf("(cached)", "x2k4q")?.bg).toEqual(rgba(t.theme.backgroundElementActive));
    },
  );

  const backOff = warning({ id: "event-1", uid: "pod-1" });
  const status: OpenShiftFailure = { ...backOff, id: "status:backoff", lastSeen: null, status: "waiting" };
  await withSetup(await renderEventsTab([backOff], { failures: [status], target: warningTarget(backOff) }), async t => {
    expect(t.normLines().slice(2)).toEqual([
      "└─ ▾ shop-test 2",
      "├─ ▾ BackOff 1",
      "│ └─ shop-api-7d9f8-x2k4q waiting",
      "└─ ▾ BackOff 1",
      "└─ shop-api-7d9f8-x2k4q 2m ago",
    ]);
    expect(t.spanOf("2m ago", "x2k4q")?.bg).toEqual(rgba(t.theme.backgroundElementActive));
    expect(t.spanOf("waiting", "x2k4q")?.bg).not.toEqual(rgba(t.theme.backgroundElementActive));
  });

  await withSetup(
    await renderEventsTab([backOff, warning({ id: "event-2", reason: "Unhealthy" })], {
      target: warningTarget(backOff),
      collapsed: [namespaceKey("shop-test"), reasonKey("shop-test", "BackOff")],
    }),
    async t => {
      expect(t.normLines().slice(2)).toEqual([
        "└─ ▾ shop-test 2",
        "├─ ▾ BackOff 1",
        "│ └─ shop-api-7d9f8-x2k4q 2m ago",
        "└─ ▾ Unhealthy 1",
        "└─ shop-api-7d9f8-x2k4q 2m ago",
      ]);
    },
  );
});

test("the legend names the colors of the reasons the tab shows: failure, warning, normal, and over (only in the cache)", () => {
  const crash: OpenShiftFailure = {
    ...warning({ id: "status:crash", reason: "CrashLoopBackOff", lastSeen: null }),
    status: "waiting",
  };
  const legend = (data: Partial<OpenShiftCommitData> | null, cached: readonly string[] = []) =>
    openshiftEventsDetail
      .legend(
        {
          getCommitData: () => (data ? { sha: SHA, namespaces: [], warnings: [], ...data } : null),
          warningIsCached: e => cached.includes(e.id),
        } as OpenShiftDetailSource,
        SHA,
      )
      ?.map(([markers, label]) => `${markers.map(([m]) => m).join("")} ${label}`) ?? null;
  expect(
    legend(
      {
        failures: [crash],
        warnings: [warning({ id: "event-1" }), warning({ id: "old", reason: "Unhealthy" })],
        normalEvents: [warning({ id: "pulled", reason: "Pulled" })],
      },
      ["old"],
    ),
  ).toEqual(["■ failure", "■ warning", "■ normal", "■ only in the cache"]);
  expect(legend({ warnings: [warning({ id: "event-1" })] })).toEqual(["■ warning"]);
  expect(legend({ warnings: [] })).toBeNull();
  expect(legend(null)).toBeNull();
});
