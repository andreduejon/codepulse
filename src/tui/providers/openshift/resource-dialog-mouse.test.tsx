import { expect, mock, spyOn, test } from "bun:test";
import { ScrollBoxRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { createSignal, Show } from "solid-js";
import * as browser from "../../../adapters/system/open-url";
import { OPENSHIFT_BANNER } from "../../../core/openshift/banner";
import type { OpenShiftEvent, OpenShiftResource } from "../../../core/openshift/types";
import type { OpenShiftWarning } from "../../../core/openshift/warnings";
import { makeOpenShiftResource } from "../../../testing/fixtures";
import { testRender } from "../../../testing/render";
import { MOUSE_RENDER_OPTS, rgba, screenHelpers, withSetup } from "../../../testing/ui-harness";
import { eventually, settle, waitForFrame } from "../../../testing/wait";
import { createThemeState, ThemeContext } from "../../context/theme";
import OpenShiftResourceDialog, { OPENSHIFT_NO_SAVED_LOG } from "./resource-dialog";

const logRows = (count: number) =>
  Array.from({ length: count }, (_, i) => `row-${String(i + 1).padStart(3, "0")}`).join("\n");

interface RenderResourceOpts {
  follow?: boolean;
  hasLoader?: boolean;
  consoleUrl?: string;
  loadEvents?: (resource: OpenShiftResource) => Promise<OpenShiftEvent[]>;
  object?: unknown;
  initialView?: "events";
  savedWarnings?: OpenShiftWarning[];
  eventsOnly?: boolean;
  resource?: Partial<OpenShiftResource>;
  loadLog?: (resource: OpenShiftResource, force?: boolean) => Promise<string>;
  loadObject?: (resource: OpenShiftResource, force?: boolean) => Promise<unknown>;
}

async function renderResource(kind: OpenShiftResource["kind"], opts: RenderResourceOpts = {}) {
  const resource = makeOpenShiftResource({
    id: `${kind}/resource`,
    kind,
    namespace: "test-ns",
    name: "test-resource",
    status: opts.follow ? "running" : "pass",
    ...opts.resource,
  });
  const raw = `normal ${"x".repeat(180)} WRAP-END`;
  const loadLog = mock(opts.loadLog ?? (async () => raw));
  const loadObject = mock(
    opts.loadObject ?? (async () => (opts.object !== undefined ? opts.object : { objectMarker: "fake-object" })),
  );
  const streams: {
    signal: AbortSignal;
    emit: (text: string) => void;
    end: () => void;
    fail: (error: Error) => void;
  }[] = [];
  const followLog = mock(
    (_resource: OpenShiftResource, signal: AbortSignal, emit: (text: string) => void) =>
      new Promise<void>((end, fail) => streams.push({ signal, emit, end, fail })),
  );
  const theme = createThemeState();
  const [open, setOpen] = createSignal(true);
  const close = mock(() => setOpen(false));
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <Show when={open()}>
          <OpenShiftResourceDialog
            resource={resource}
            loadLog={(opts.hasLoader ?? true) ? loadLog : undefined}
            loadObject={loadObject}
            followLog={opts.follow ? followLog : undefined}
            consoleUrl={opts.consoleUrl}
            loadEvents={opts.loadEvents}
            initialView={opts.initialView}
            savedWarnings={() => opts.savedWarnings ?? []}
            eventsOnly={opts.eventsOnly ?? false}
            onClose={close}
          />
        </Show>
      </ThemeContext.Provider>
    ),
    { ...MOUSE_RENDER_OPTS, width: 110 },
  );
  const screen = screenHelpers(setup);
  await screen.flush();
  return {
    ...setup,
    ...screen,
    resource,
    scrollbox: () => screen.findNode(ScrollBoxRenderable),
    loadLog,
    loadObject,
    followLog,
    streams,
    close,
    open,
    setOpen,
    theme: theme.theme(),
  };
}

for (const kind of ["Pod", "Build"] as const) {
  test(`${kind}: clickable wrap/view/forced refresh match keyboard, text-only hover and close`, async () => {
    await withSetup(await renderResource(kind), async d => {
      expect(d.frame()).toContain("normal");
      expect(d.frame()).not.toContain("WRAP-END");
      expect(d.loadLog.mock.calls).toEqual([[d.resource, false]]);
      const hints = d
        .textNodes()
        .filter(n => /wrap|view|refresh|esc close|scroll/.test(n.plainText) || n.plainText === " · ");
      expect(hints.length).toBeGreaterThanOrEqual(5);
      expect(hints.filter(n => n.selectable).map(n => n.plainText)).toEqual([]);
      for (const label of ["w wrap", "c view", "r refresh", "close"]) {
        await d.move();
        const bg = d.cellOf(label)?.bg;
        const before = d.frame();
        await d.move(label);
        expect(d.frame()).toBe(before);
        // The hover shows, and clears once the mouse is gone: on a slow runner a frame later.
        await eventually(async () => {
          await d.flush();
          expect(d.cellOf(label)?.fg).toEqual(rgba(d.theme.foreground));
        });
        expect(d.cellOf(label)?.bg).toEqual(bg);
        await d.move();
        await eventually(async () => {
          await d.flush();
          expect(d.cellOf(label)?.fg).toEqual(rgba(d.theme.foregroundMuted));
        });
        await d.click(label, MouseButtons.RIGHT);
        expect(d.frame()).toBe(before);
      }
      expect(d.close).not.toHaveBeenCalled();
      expect(d.loadLog).toHaveBeenCalledTimes(1);
      expect(d.loadObject).not.toHaveBeenCalled();
      await d.click("w wrap");
      expect(d.frame()).toContain("WRAP-END");
      expect(d.frame()).toContain("w nowrap");
      await d.key("w");
      expect(d.frame()).not.toContain("WRAP-END");
      await d.click("r refresh");
      await d.key("r");
      expect(d.loadLog.mock.calls).toEqual([
        [d.resource, false],
        [d.resource, true],
        [d.resource, true],
      ]);
      await d.click("c view");
      expect(d.frame()).toContain("fake-object");
      expect(d.scrollbox().stickyScroll).toBe(false);
      expect(d.loadObject.mock.calls).toEqual([[d.resource, false]]);
      const logCalls = d.loadLog.mock.calls.length;
      await d.click("r refresh");
      await d.key("r");
      expect(d.loadObject.mock.calls.slice(1)).toEqual([
        [d.resource, true],
        [d.resource, true],
      ]);
      expect(d.loadLog.mock.calls.length).toBe(logCalls);
      expect(d.frame()).toContain("fake-object");
      await d.key("c");
      expect(d.frame()).toContain("normal");
      expect(d.scrollbox().stickyScroll).toBe(true);
      expect(d.loadLog.mock.calls.at(-1)).toEqual([d.resource, false]);
      await d.click("esc close");
      expect(d.open()).toBe(false);
      d.setOpen(true);
      await d.flush();
      await d.key("ESCAPE");
      expect(d.open()).toBe(false);
      expect(d.close).toHaveBeenCalledTimes(2);
    });
  });

  test(`${kind}: follow restart, view abort, completion and close cleanup preserve lifecycle`, async () => {
    await withSetup(await renderResource(kind, { follow: true }), async d => {
      expect(d.followLog).toHaveBeenCalledTimes(1);
      expect(d.loadLog).not.toHaveBeenCalled();
      d.streams[0].emit("live-output");
      await d.flush();
      expect(d.frame()).toContain("live-output");
      await d.click("r refresh", MouseButtons.RIGHT);
      expect(d.streams[0].signal.aborted).toBe(false);
      await d.click("r refresh");
      expect(d.streams[0].signal.aborted).toBe(true);
      expect(d.followLog).toHaveBeenCalledTimes(2);
      d.streams[0].end();
      await d.flush();
      expect(d.frame()).not.toContain("log ended");
      expect(d.loadLog).not.toHaveBeenCalled();
      await d.key("r");
      expect(d.streams[1].signal.aborted).toBe(true);
      expect(d.followLog).toHaveBeenCalledTimes(3);
      await d.click("c view");
      expect(d.streams[2].signal.aborted).toBe(true);
      expect(d.frame()).toContain("fake-object");
      await d.click("r refresh");
      await d.key("r");
      expect(d.loadObject).toHaveBeenCalledTimes(3);
      expect(d.followLog).toHaveBeenCalledTimes(3);
      await d.key("c");
      expect(d.followLog).toHaveBeenCalledTimes(4);
      d.streams[3].emit("final-live-output");
      d.streams[3].end();
      await d.flush();
      expect(d.frame()).toContain("log ended");
      expect(d.loadLog.mock.calls).toEqual(kind === "Build" ? [[d.resource, false]] : []);
      await d.click("r refresh");
      expect(d.frame()).not.toContain("log ended");
      expect(d.streams[4].signal.aborted).toBe(false);
      await d.click("esc close");
      expect(d.streams[4].signal.aborted).toBe(true);
      d.setOpen(true);
      await d.flush();
      await d.key("ESCAPE");
      expect(d.streams[5].signal.aborted).toBe(true);
      expect(d.close).toHaveBeenCalledTimes(2);
    });
  });
}

test("non-log resources and missing log loader expose no log controls; object views can still refresh", async () => {
  for (const [kind, hasLoader] of [
    ["Deployment", true],
    ["Pod", false],
    ["Build", false],
  ] as const) {
    await withSetup(await renderResource(kind, { hasLoader }), async d => {
      expect(d.frame()).not.toContain("c view");
      if (kind === "Deployment") expect(d.frame()).toContain("r refresh");
      else expect(d.frame()).not.toContain("r refresh");
      const before = d.frame();
      await d.keys("c", "r");
      expect(d.frame()).toBe(before);
      expect(d.loadLog).not.toHaveBeenCalled();
      expect(d.followLog).not.toHaveBeenCalled();
      if (kind === "Deployment") {
        expect(d.frame()).toContain("fake-object");
        expect(d.loadObject.mock.calls).toEqual([
          [d.resource, false],
          [d.resource, true],
        ]);
      }
      await d.click("w wrap");
      expect(d.frame()).toContain("w nowrap");
      await d.click("esc close");
      expect(d.open()).toBe(false);
    });
  }
});

test("native wheel and keyboard share scroll position and suspend/resume sticky log following", async () => {
  await withSetup(await renderResource("Pod", { follow: true }), async d => {
    const sb = d.scrollbox();
    d.streams[0].emit(logRows(100));
    await d.flush();
    expect(d.frame()).toContain("row-100");
    const bottom = sb.scrollTop;
    await d.mockMouse.scroll(sb.x + 8, sb.y + 2, "up");
    await d.flush();
    expect(sb.scrollTop).toBeLessThan(bottom);
    const wheelTop = sb.scrollTop;
    d.streams[0].emit(logRows(110));
    await d.flush();
    expect(sb.scrollTop).toBe(wheelTop);
    await d.key("k");
    expect(sb.scrollTop).toBe(wheelTop - 1);
    await d.key("j");
    expect(sb.scrollTop).toBe(wheelTop);
    await d.key("ARROW_UP", { shift: true });
    expect(sb.scrollTop).toBe(wheelTop - 10);
    await d.key("ARROW_DOWN", { shift: true });
    expect(sb.scrollTop).toBe(wheelTop);
    await d.key("g");
    expect(sb.scrollTop).toBe(0);
    await d.mockMouse.scroll(sb.x + 8, sb.y + 2, "down");
    await d.flush();
    expect(sb.scrollTop).toBeGreaterThan(0);
    await d.key("g");
    expect(sb.scrollTop).toBe(0);
    d.streams[0].emit(logRows(120));
    await d.flush();
    expect(sb.scrollTop).toBe(0);
    await d.key("g", { shift: true });
    expect(d.frame()).toContain("row-120");
    d.streams[0].emit(logRows(130));
    await d.flush();
    expect(d.frame()).toContain("row-130");
    await d.click("c view");
    expect(sb.stickyScroll).toBe(false);
    await d.key("c");
    d.streams[1].emit(logRows(140));
    await d.flush();
    expect(sb.stickyScroll).toBe(true);
    expect(d.frame()).toContain("row-140");
  });
});

test("an object read that answers nothing says so, not as a numbered null", async () => {
  await withSetup(await renderResource("Pod", { object: null }), async d => {
    await d.key("c");
    await waitForFrame(d, "No object.");
    expect(d.frame()).not.toMatch(/\b1 {2}null/);
  });
});

test("a failed log shows its reason in an error box, and an empty log says so, neither as numbered lines", async () => {
  await withSetup(
    await renderResource("Build", {
      loadLog: async () => {
        throw new Error(OPENSHIFT_BANNER.tokenExpired);
      },
    }),
    async d => {
      await settle();
      await d.flush();
      expect(d.frame()).toContain("Failed to load log");
      expect(d.frame()).toContain("OpenShift refused the token.");
      expect(d.line("Failed to load log").indexOf("│")).toBe(d.line("OpenShift · Build").indexOf("OpenShift"));
      expect(d.frame()).not.toMatch(/\b1 {2}OpenShift refused the token/);
      d.loadLog.mockResolvedValueOnce("");
      await d.key("r");
      await d.flush();
      expect(d.frame()).toContain("No log output.");
      expect(d.frame()).not.toMatch(/^\s+1 {2}\s*$/m);
    },
  );
});

test("a failed r keeps the log, object or events on screen and says why above them", async () => {
  const timeout = new Error(OPENSHIFT_BANNER.timeout);
  const note = `Not read again. ${OPENSHIFT_BANNER.timeout}`;
  const loadEvents = mock(
    async (): Promise<OpenShiftEvent[]> => [
      { type: "Warning", reason: "BackOff", message: "Back-off restarting", count: 3, lastSeen: minutesAgo(2) },
    ],
  );
  await withSetup(await renderResource("Build", { loadEvents }), async d => {
    expect(d.frame()).toContain("normal");
    d.loadLog.mockRejectedValueOnce(timeout);
    await d.key("r");
    await waitForFrame(d, note);
    expect(d.frame()).toContain("normal");
    expect(d.frame()).not.toContain("Failed to load log");
    // Read again: the note goes.
    await d.key("r");
    await settle();
    await d.flush();
    expect(d.frame()).not.toContain(note);
    expect(d.frame()).toContain("normal");

    await d.key("c");
    await waitForFrame(d, "fake-object");
    d.loadObject.mockRejectedValueOnce(timeout);
    await d.key("r");
    await waitForFrame(d, note);
    expect(d.frame()).toContain("fake-object");
    expect(d.frame()).not.toContain("Failed to load object");

    await d.key("c");
    await waitForFrame(d, "Back-off restarting");
    loadEvents.mockRejectedValueOnce(timeout);
    await d.key("r");
    await waitForFrame(d, note);
    expect(d.frame()).toContain("Back-off restarting");
  });
  await withSetup(await renderResource("Pod", { follow: true }), async d => {
    d.streams[0]?.emit("live-output");
    await waitForFrame(d, "live-output");
    await d.key("r");
    d.streams[1]?.fail(timeout);
    await waitForFrame(d, note);
    expect(d.frame()).toContain("live-output");
    expect(d.frame()).not.toContain("Failed to load log");
  });
});

test("the line number column fits the largest number on screen, like the CI log", async () => {
  await withSetup(await renderResource("Pod", { follow: true }), async d => {
    d.streams[0].emit(logRows(120));
    await d.flush();
    const insetX = d.line("OpenShift").indexOf("OpenShift");
    const numberOf = (label: string) => d.line(label).slice(insetX, d.line(label).indexOf(label)).trimEnd();
    expect(numberOf("row-120")).toBe("120");
    await d.key("g");
    await d.flush();
    expect(numberOf("row-010")).toBe("10");
    expect(numberOf("row-001")).toBe(" 1");
  });
});

test("/ searches the resource log and object like the CI log", async () => {
  await withSetup(await renderResource("Build"), async d => {
    await d.key("/");
    await d.type("wrap-end");
    expect(d.frame()).toContain("1/1");
    const barY = d.lineIndex("/ wrap-end");
    expect(d.rows()[barY - 1].trim()).toBe("");
    expect(d.cellOf("1/1")?.bg).toEqual(rgba(d.theme.backgroundElement));
    const hitY = d.rows().findIndex(row => /^\s+1 {2}/.test(row));
    expect(d.captureSpans().lines[hitY]?.spans.find(span => span.text.trim() === "1")?.bg).toEqual(
      rgba(d.theme.accent),
    );
    await d.key("RETURN");
    expect(d.frame()).toContain("n/N next/previous");
    await d.key("ESCAPE");
    expect(d.frame()).not.toContain("1/1");
    expect(d.open()).toBe(true);
  });
});

test("o opens the resource in the web console when its URL is set, and the footer says so", async () => {
  const openUrl = spyOn(browser, "openUrl").mockImplementation(async () => true);
  try {
    await withSetup(await renderResource("Pod"), async without => {
      expect(without.frame()).not.toContain("o open");
      await without.key("o");
      expect(openUrl).not.toHaveBeenCalled();
    });
    await withSetup(await renderResource("Pod", { consoleUrl: "https://console.example.com" }), async d => {
      expect(d.frame()).toContain("o open");
      await d.key("o");
      expect(openUrl).toHaveBeenLastCalledWith("https://console.example.com/k8s/ns/test-ns/pods/test-resource");
      await d.click("o open");
      expect(openUrl).toHaveBeenCalledTimes(2);
    });
  } finally {
    openUrl.mockRestore();
  }
});

const NOW = Date.now();
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const warning = (reason: string, minutes: number): OpenShiftEvent => ({
  type: "Warning",
  reason,
  message: `${reason} message`,
  count: 3,
  lastSeen: minutesAgo(minutes),
});
const CRASHING_POD = {
  kind: "Pod",
  status: {
    phase: "Running",
    containerStatuses: [
      {
        name: "api",
        state: { waiting: { reason: "CrashLoopBackOff", message: "back-off 5m0s restarting failed container" } },
        lastState: { terminated: { reason: "Error", exitCode: 1 } },
      },
    ],
  },
};
const FAILING_DEPLOYMENT = {
  kind: "Deployment",
  status: {
    conditions: [
      {
        type: "Progressing",
        status: "False",
        reason: "ProgressDeadlineExceeded",
        message: 'ReplicaSet "test-resource-7d9f8" has timed out progressing.',
      },
    ],
  },
};

test("c cycles log, object and events; events are newest first, warnings in the warning color, r refetches", async () => {
  const loadEvents = mock(
    async (): Promise<OpenShiftEvent[]> => [
      {
        type: "Warning",
        reason: "BackOff",
        message: "Back-off restarting failed container api",
        count: 31,
        lastSeen: minutesAgo(2),
      },
      {
        type: "Normal",
        reason: "Scheduled",
        message: "Successfully assigned test-ns/test-resource",
        count: 1,
        lastSeen: minutesAgo(16),
      },
    ],
  );
  await withSetup(await renderResource("Pod", { loadEvents }), async d => {
    expect(d.frame()).toContain("c view");
    await d.key("c");
    expect(d.frame()).toContain("objectMarker");
    await d.key("c");
    await d.flush();
    const frame = d.frame();
    expect(frame).toMatch(/test-resource · events/);
    expect(frame).toMatch(/LAST SEEN\s+TYPE\s+REASON\s+COUNT\s+MESSAGE/);
    expect(frame.indexOf("BackOff")).toBeLessThan(frame.indexOf("Scheduled"));
    expect(frame).toMatch(/2m ago\s+Warning\s+BackOff\s+31\s+Back-off restarting failed container api/);
    expect(d.cellOf("Back-off")?.fg).toEqual(rgba(d.theme.warning));
    expect(loadEvents).toHaveBeenCalledTimes(1);
    await d.key("r");
    await d.flush();
    expect(loadEvents).toHaveBeenCalledTimes(2);
    await d.key("c");
    expect(d.frame()).toContain("normal");
  });
});

test("opened from the Events tab, the dialog starts on the events; c still cycles to the log", async () => {
  const loadEvents = mock(
    async (): Promise<OpenShiftEvent[]> => [
      { type: "Warning", reason: "BackOff", message: "Back-off restarting", count: 3, lastSeen: null },
    ],
  );
  await withSetup(await renderResource("Pod", { loadEvents, initialView: "events" }), async d => {
    await settle();
    await d.flush();
    expect(d.frame()).toMatch(/test-resource · events/);
    expect(d.frame()).toContain("BackOff");
    expect(d.loadLog).not.toHaveBeenCalled();
    expect(loadEvents).toHaveBeenCalledTimes(1);
    await d.key("c");
    await settle();
    await d.flush();
    expect(d.frame()).toMatch(/test-resource · log/);
  });
});

test("the events view ends with the warnings only the cache has, newest first, never one the cluster lists", async () => {
  const saved = (id: string, reason: string, lastSeen: string): OpenShiftWarning => ({
    id,
    namespace: "test-ns",
    kind: "Pod",
    name: "test-resource",
    reason,
    message: `${reason} message`,
    count: 2,
    firstSeen: lastSeen,
    lastSeen,
  });
  const live = mock(
    async (): Promise<OpenShiftEvent[]> => [
      { id: "live-1", type: "Warning", reason: "BackOff", message: "BackOff message", count: 3, lastSeen: null },
    ],
  );
  const warnings = [
    saved("live-1", "BackOff", "2026-01-01T03:00:00Z"),
    saved("old-1", "OOMKilling", "2026-01-01T01:00:00Z"),
    saved("old-2", "Unhealthy", "2026-01-01T02:00:00Z"),
  ];
  await withSetup(
    await renderResource("Pod", { loadEvents: live, initialView: "events", savedWarnings: warnings }),
    async d => {
      await settle();
      await d.flush();
      expect(d.frame()).toMatch(/test-resource · events · 3 warnings/);
      const title = d.lineIndex("Cached (no longer in the cluster)");
      expect(title).toBeGreaterThan(d.lineIndex("BackOff message"));
      expect(d.lineIndex("Unhealthy message")).toBeGreaterThan(title);
      expect(d.lineIndex("OOMKilling message")).toBeGreaterThan(d.lineIndex("Unhealthy message"));
      expect(d.rows().filter(row => row.includes("BackOff message"))).toHaveLength(1);
    },
  );
  await withSetup(
    await renderResource("Pod", {
      loadEvents: async () => [],
      initialView: "events",
      savedWarnings: warnings.slice(1),
    }),
    async gone => {
      await settle();
      await gone.flush();
      for (const s of ["No recent events.", "Cached (no longer in the cluster)", "OOMKilling message"])
        expect(gone.frame()).toContain(s);
    },
  );
});

test("when the events cannot load, the saved warnings show without saying the cluster no longer has them", async () => {
  const failing = async (): Promise<OpenShiftEvent[]> => {
    throw new Error("OpenShift events failed: 500");
  };
  const saved: OpenShiftWarning = {
    id: "old-1",
    namespace: "test-ns",
    kind: "Pod",
    name: "test-resource",
    reason: "OOMKilling",
    message: "OOMKilling message",
    count: 1,
    firstSeen: null,
    lastSeen: "2026-01-01T01:00:00Z",
  };
  await withSetup(
    await renderResource("Pod", { loadEvents: failing, initialView: "events", savedWarnings: [saved] }),
    async d => {
      await settle();
      await d.flush();
      for (const s of ["OpenShift events failed: 500", "Saved warnings", "OOMKilling message"])
        expect(d.frame()).toContain(s);
      expect(d.frame()).not.toContain("Cached (no longer in the cluster)");
    },
  );
});

test("a resource that is gone shows only its events: no log or object to switch to, nothing to open", async () => {
  const loadEvents = mock(
    async (): Promise<OpenShiftEvent[]> => [
      { type: "Warning", reason: "OOMKilling", message: "Memory cgroup out of memory", count: 1, lastSeen: null },
    ],
  );
  await withSetup(
    await renderResource("Pod", {
      consoleUrl: "https://console.example.com",
      loadEvents,
      initialView: "events",
      eventsOnly: true,
    }),
    async d => {
      await settle();
      await d.flush();
      expect(d.frame()).toMatch(/test-resource · events/);
      await d.key("c");
      await d.flush();
      expect(d.frame()).toMatch(/test-resource · events/);
      expect(d.frame()).not.toMatch(/\bview\b|\bopen\b/);
      expect(d.loadLog).not.toHaveBeenCalled();
      expect(d.loadObject).not.toHaveBeenCalled();
    },
  );
});

test("the events view starts with what the status says is wrong; the title counts the warnings", async () => {
  const loadEvents = mock(
    async (): Promise<OpenShiftEvent[]> => [
      warning("BackOff", 2),
      warning("Unhealthy", 3),
      { type: "Normal", reason: "Scheduled", message: "Successfully assigned", count: 1, lastSeen: minutesAgo(16) },
    ],
  );
  await withSetup(await renderResource("Pod", { loadEvents, object: CRASHING_POD }), async d => {
    await d.flush();
    expect(d.frame()).toMatch(/test-resource · log · 2 warnings/);
    await d.keys("c", "c");
    await d.flush();
    const frame = d.frame();
    expect(frame).toMatch(/test-resource · events · 2 warnings/);
    expect(frame).toMatch(/waiting\s+CrashLoopBackOff\s+back-off 5m0s restarting failed container/);
    expect(frame).toMatch(/last run\s+Error · exit 1/);
    expect(frame.indexOf("STATUS")).toBeLessThan(frame.indexOf("LAST SEEN"));
    expect(d.cellOf("CrashLoopBackOff")?.fg).toEqual(rgba(d.theme.error));
    expect(d.cellOf("Unhealthy")?.fg).toEqual(rgba(d.theme.warning));
    expect(loadEvents).toHaveBeenCalledTimes(1);
  });
});

test("when events cannot load or are gone, the status still says what is wrong", async () => {
  const forbidden = async (): Promise<OpenShiftEvent[]> => {
    throw new Error("No permission to list events in test-ns.");
  };
  await withSetup(
    await renderResource("Deployment", { hasLoader: false, loadEvents: forbidden, object: FAILING_DEPLOYMENT }),
    async d => {
      await d.key("c");
      await d.flush();
      expect(d.frame()).toMatch(/Progressing False\s+ProgressDeadlineExceeded\s+ReplicaSet "test-resource-7d9f8"/);
      expect(d.frame()).toContain("No permission to list events in test-ns.");
      expect(d.frame()).not.toContain("Failed to load events");
      expect(d.frame()).not.toMatch(/· \d+ warnings?/);
    },
  );
  await withSetup(
    await renderResource("Deployment", { hasLoader: false, loadEvents: async () => [], object: FAILING_DEPLOYMENT }),
    async gone => {
      await gone.key("c");
      await gone.flush();
      expect(gone.frame()).toMatch(/Progressing False\s+ProgressDeadlineExceeded/);
      expect(gone.frame()).toContain("No recent events. OpenShift keeps them for 3 hours by default.");
    },
  );
  await withSetup(
    await renderResource("Deployment", { hasLoader: false, loadEvents: async () => [warning("BackOff", 1)] }),
    async one => {
      await one.flush();
      expect(one.frame()).toMatch(/test-resource · object · 1 warning(?!s)/);
    },
  );
});

test("a Deployment cycles object and events; events that cannot load, or none, say so", async () => {
  const failing = mock(async (): Promise<OpenShiftEvent[]> => {
    throw new Error("No permission to list events in test-ns.");
  });
  await withSetup(await renderResource("Deployment", { hasLoader: false, loadEvents: failing }), async d => {
    expect(d.frame()).toContain("c view");
    await d.key("c");
    await d.flush();
    expect(d.frame()).toContain("Failed to load events");
    expect(d.frame()).toContain("No permission to list events in test-ns.");
  });
  await withSetup(await renderResource("Deployment", { hasLoader: false, loadEvents: async () => [] }), async empty => {
    await empty.key("c");
    await empty.flush();
    expect(empty.frame()).toContain("No recent events. OpenShift keeps them for 3 hours by default.");
  });
});

test("a followed log that drops its oldest lines keeps the selected hit", async () => {
  await withSetup(await renderResource("Pod", { follow: true }), async d => {
    const lines = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => {
        const n = from + i;
        return n === 3 || n === 7 ? `line ${n} hit` : `line ${n}`;
      }).join("\n");
    d.streams[0].emit(lines(1, 10));
    await d.flush();
    await d.key("/");
    await d.type("hit");
    await d.keys("RETURN", "n");
    expect(d.frame()).toContain("2/2");
    d.streams[0].emit(lines(2, 11));
    await d.flush();
    await d.flush();
    expect(d.frame()).toContain("2/2");
  });
});

test("a read that answers after the dialog closed shows nothing and raises nothing", async () => {
  let answer!: (object: unknown) => void;
  const errors = spyOn(console, "error").mockImplementation(() => {});
  try {
    await withSetup(
      await renderResource("Deployment", {
        hasLoader: false,
        resource: { name: "web", namespace: "shop", updatedAt: "2026-03-02T09:00:00Z" },
        loadObject: () => new Promise<unknown>(resolve => (answer = resolve)),
      }),
      async d => {
        expect(d.loadObject).toHaveBeenCalled();
        d.setOpen(false);
        await d.flush();
        answer({ kind: "Deployment" });
        await settle();
        await d.flush();
        expect(errors).not.toHaveBeenCalled();
      },
    );
  } finally {
    errors.mockRestore();
  }
});

test("a pruned build without a saved log says so, muted, not as a failure", async () => {
  await withSetup(
    await renderResource("Build", {
      resource: { id: "Build/pruned", name: "test-pruned", cacheOnly: true },
      loadLog: async () => "",
    }),
    async d => {
      await settle();
      await d.flush();
      expect(d.frame()).toContain(OPENSHIFT_NO_SAVED_LOG);
      expect(d.frame()).not.toContain("Failed to load log");
    },
  );
});
