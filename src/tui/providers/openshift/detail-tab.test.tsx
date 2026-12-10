import { expect, mock, spyOn, test } from "bun:test";
import type { KeyEvent } from "@opentui/core";
import { createSignal, Show } from "solid-js";
import * as browser from "../../../adapters/system/open-url";
import { resourceFromWatchObject } from "../../../core/openshift/resources";
import type { OpenShiftCommitData, OpenShiftResource } from "../../../core/openshift/types";
import type { OpenShiftWarning } from "../../../core/openshift/warnings";
import { makeNavRef, makeOpenShiftResource } from "../../../testing/fixtures";
import { testRender } from "../../../testing/render";
import { rgba, screenHelpers, withSetup } from "../../../testing/ui-harness";
import { settle } from "../../../testing/wait";
import { createDetailMemory, type DetailMemory } from "../../components/detail-memory";
import { HoverTipHost } from "../../components/hover-tip";
import { createThemeState, ThemeContext } from "../../context/theme";
import { OpenShiftDetailTab } from "./detail-tab";

const SHA = "a".repeat(40);
const CONSOLE = "https://console.example.com";
const resource = (
  kind: OpenShiftResource["kind"],
  name: string,
  extra: Partial<OpenShiftResource> = {},
): OpenShiftResource =>
  makeOpenShiftResource({ id: `${kind}/${name}`, kind, namespace: "payments-dev", name, status: "pass", ...extra });
const warning: OpenShiftWarning = {
  id: "event-1",
  namespace: "payments-dev",
  kind: "Pod",
  name: "payments-api-6d2b-m9w3",
  reason: "Unhealthy",
  message: "Readiness probe failed",
  count: 4,
  firstSeen: "2026-03-02T09:16:00Z",
  lastSeen: "2026-03-02T09:20:00Z",
};

async function renderOpenShiftTab(
  opts: Readonly<{
    pods?: OpenShiftResource[];
    builds?: OpenShiftResource[];
    deployments?: OpenShiftResource[];
    consoleUrl?: string;
    width?: number;
    memory?: DetailMemory;
    targetResourceId?: string;
    targetColor?: string;
    warnings?: OpenShiftWarning[];
    namespaces?: string[];
    initialData?: OpenShiftCommitData | null;
  }> = {},
) {
  const defaultData: OpenShiftCommitData = {
    sha: SHA,
    liveFetched: true,
    namespaces: (opts.namespaces ?? ["payments-dev"]).map(namespace => ({
      namespace,
      builds: opts.builds ?? [],
      imageStreamTags: [],
      deployments: opts.deployments ?? [],
      deploymentConfigs: [],
      pods: opts.pods ?? [resource("Pod", "payments-api-7f9c-x2k4")],
    })),
    ...(opts.warnings ? { warnings: opts.warnings } : {}),
  };
  const [data, setData] = createSignal<OpenShiftCommitData | null>(
    "initialData" in opts ? (opts.initialData ?? null) : defaultData,
  );
  const [cursor, setCursor] = createSignal(0);
  const [mounted, setMounted] = createSignal(true);
  const [consoleUrl, setConsoleUrl] = createSignal(opts.consoleUrl ?? CONSOLE);
  const shortcut = mock((_shortcut: { key: string; desc: string } | null) => {});
  const navRef = makeNavRef();
  const width = opts.width ?? 70;
  const theme = createThemeState();
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <HoverTipHost>
          <box width={width} flexDirection="column">
            <Show when={mounted()}>
              <OpenShiftDetailTab
                sha={SHA}
                getCommitData={data}
                consoleUrl={consoleUrl}
                navRef={navRef}
                memory={opts.memory}
                detailCursorIndex={cursor}
                detailFocused={() => true}
                setDetailCursorAction={() => {}}
                setDetailCursorIndex={setCursor}
                setDetailCursorShortcut={shortcut}
                targetResourceId={opts.targetResourceId}
                targetColor={opts.targetColor}
              />
            </Show>
          </box>
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: width + 4, height: 24, useMouse: true, enableMouseMovement: true },
  );
  const s = screenHelpers(setup);
  await settle(setup);
  const press = (name: string) => navRef.handleKey?.({ name, ctrl: false, meta: false } as KeyEvent) ?? false;
  return {
    ...setup,
    ...s,
    navRef,
    shortcut,
    cursor,
    setCursor,
    setMounted,
    setConsoleUrl,
    setData,
    settle: () => settle(setup),
    press,
    theme: theme.theme(),
  };
}

test("o opens the selected namespace or resource in the web console, only when its URL is set", async () => {
  const openUrl = spyOn(browser, "openUrl").mockImplementation(() => {});
  try {
    await withSetup(await renderOpenShiftTab(), async t => {
      expect(t.press("o")).toBe(false);
      t.setCursor(1);
      await t.settle();
      expect(t.shortcut).toHaveBeenLastCalledWith({ key: "o", desc: "open" });
      expect(t.press("o")).toBe(true);
      expect(openUrl).toHaveBeenLastCalledWith(`${CONSOLE}/k8s/cluster/projects/payments-dev`);
      t.setCursor(2);
      await t.settle();
      expect(t.press("o")).toBe(true);
      expect(openUrl).toHaveBeenLastCalledWith(`${CONSOLE}/k8s/ns/payments-dev/pods/payments-api-7f9c-x2k4`);
      t.setConsoleUrl("");
      await t.settle();
      expect(t.shortcut).toHaveBeenLastCalledWith(null);
      expect(t.press("o")).toBe(false);
      expect(openUrl).toHaveBeenCalledTimes(2);
    });
  } finally {
    openUrl.mockRestore();
  }
});

test("failing, healthy, cached, cancelled, and 0-replica rows render their marks, notes, and colors", async () => {
  const crashing = resourceFromWatchObject(
    {
      kind: "Pod",
      metadata: { name: "payments-api-7f9c-x2k4", namespace: "payments-dev" },
      status: {
        phase: "Running",
        containerStatuses: [
          {
            name: "api",
            restartCount: 14,
            state: { waiting: { reason: "CrashLoopBackOff" } },
            lastState: { terminated: { reason: "Error", exitCode: 1 } },
          },
        ],
      },
    },
    "payments-dev/commit-sha",
  ) as OpenShiftResource;
  expect(crashing.status).toBe("fail");
  await withSetup(
    await renderOpenShiftTab({ pods: [crashing, resource("Pod", "payments-api-6d2b-m9w3")], width: 70 }),
    async t => {
      expect(t.line("payments-api-7f9c").replace(/\s+/g, " ")).toMatch(/payments-api-7f9c-x2k4 ✗/);
      expect(t.line("payments-api-6d2b").replace(/\s+/g, " ")).toMatch(/payments-api-6d2b-m9w3 ✓/);
      expect(t.frame()).not.toMatch(/CrashLoop|exit 1|restart/);
    },
  );

  const batch = resource("Deployment", "payments-api-batch-worker", { scaledToZero: true });
  await withSetup(await renderOpenShiftTab({ pods: [], deployments: [batch], width: 70 }), async wide => {
    expect(wide.line("payments-api-batch")).toContain("payments-api-batch-worker  0 replicas");
    expect(wide.spanOf("0 replicas")?.fg).toEqual(rgba(wide.theme.foregroundMuted));
  });
  await withSetup(await renderOpenShiftTab({ pods: [], deployments: [batch], width: 44 }), async narrow => {
    expect(narrow.line("payments-api-batch")).toContain("payments-api-batch-worker  0");
    expect(narrow.line("payments-api-batch")).toContain("…");
  });

  await withSetup(
    await renderOpenShiftTab({
      pods: [],
      builds: [
        resource("Build", "payments-api-41", { status: "fail" }),
        resource("Build", "payments-api-40", { cacheOnly: true }),
        resource("Build", "payments-api-13", { status: "cancelled" }),
        resource("Build", "payments-api-42"),
      ],
      deployments: [resource("Deployment", "payments-batch", { scaledToZero: true })],
    }),
    async t => {
      expect(t.line("payments-api-41").replace(/\s+/g, " ")).toMatch(/payments-api-41 ✗/);
      expect(t.line("payments-api-40")).toContain("payments-api-40 (cached)");
      expect(t.line("payments-batch")).toContain("payments-batch  0 replicas");
      expect(t.line("payments-api-13").replace(/\s+/g, " ").trim()).toMatch(/payments-api-13 ○$/);
      expect(t.spanOf("payments-api-40")?.fg).toEqual(rgba(t.theme.foregroundMuted));
      expect(t.spanOf("payments-api-42")?.fg).toEqual(rgba(t.theme.foreground));
      expect(t.spanOf("payments-api-40", "✓")?.fg).toEqual(rgba(t.theme.success));
    },
  );
});

test("a namespace closed by the user stays closed, with the cursor on it, when the tab mounts again", async () => {
  await withSetup(await renderOpenShiftTab({ memory: createDetailMemory() }), async t => {
    t.setCursor(1);
    await t.settle();
    expect(t.line("payments-dev")).toContain("▾");
    t.navRef.activateCurrentItem();
    await t.settle();
    expect(t.frame()).not.toContain("payments-api");
    t.setMounted(false);
    await t.settle();
    t.setMounted(true);
    await t.settle();
    expect(t.line("payments-dev")).toContain("▸");
    expect(t.frame()).not.toContain("payments-api");
    expect(t.cursor()).toBe(1);
  });
});

test("dashboard targets focus builds/namespaces once, survive late data arrival, and keep cursor after remount", async () => {
  await withSetup(
    await renderOpenShiftTab({
      builds: [resource("Build", "shop-api-42"), resource("Build", "shop-api-43")],
      targetResourceId: "Build/shop-api-43",
      targetColor: "#00ff00",
      memory: createDetailMemory(),
    }),
    async t => {
      expect(t.cursor()).toBeGreaterThan(0);
      expect(t.spanOf("shop-api-43")?.fg).toEqual(rgba(t.theme.accent));
      t.setCursor(0);
      await t.flush();
      expect(t.spanOf("shop-api-43")?.fg).toEqual(rgba("#00ff00"));
      expect(t.spanOf("shop-api-42")?.fg).toEqual(rgba(t.theme.foreground));
      t.setMounted(false);
      await t.settle();
      t.setMounted(true);
      await t.settle();
      expect(t.cursor()).toBe(0);
    },
  );

  await withSetup(
    await renderOpenShiftTab({
      namespaces: ["payments-dev", "payments-test"],
      targetResourceId: "namespace:payments-test",
    }),
    async t => {
      expect(t.cursor()).toBe(3);
    },
  );

  await withSetup(await renderOpenShiftTab({ initialData: null, targetResourceId: "Build/shop-api-43" }), async t => {
    expect(t.cursor()).toBe(0);
    t.setData({
      sha: SHA,
      liveFetched: true,
      namespaces: [
        {
          namespace: "payments-dev",
          builds: [resource("Build", "shop-api-43")],
          imageStreamTags: [],
          deployments: [],
          deploymentConfigs: [],
          pods: [],
        },
      ],
    });
    await t.settle();
    expect(t.cursor()).toBeGreaterThan(0);
    expect(t.line("shop-api-43")).toContain("shop-api-43");
  });
});

test("a resource OpenShift warned about shows ! in warning color, and hovering marks explains them", async () => {
  await withSetup(
    await renderOpenShiftTab({
      pods: [resource("Pod", "payments-api-6d2b-m9w3"), resource("Pod", "payments-api-6d2b-q1z8")],
      warnings: [warning],
    }),
    async t => {
      expect(t.line("m9w3").replace(/\s+/g, " ").trim()).toMatch(/payments-api-6d2b-m9w3 ! ✓$/);
      expect(t.line("q1z8").replace(/\s+/g, " ").trim()).toMatch(/payments-api-6d2b-q1z8 ✓$/);
      expect(t.frame()).not.toMatch(/Unhealthy|Readiness/);
      expect(t.spanOf("m9w3", "!")?.fg).toEqual(rgba(t.theme.warning));
      const hover = async (mark: string) => {
        const y = t.lineIndex("m9w3");
        await t.mockMouse.moveTo(t.rows()[y]?.lastIndexOf(mark) ?? 0, y);
        await t.settle();
        return t.frame();
      };
      expect(await hover("✓")).toContain("│ passed │");
      expect(await hover("!")).toContain("│ warning: its events are in the Events tab │");
    },
  );
});
