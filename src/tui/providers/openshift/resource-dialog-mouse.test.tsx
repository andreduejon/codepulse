import { expect, mock, spyOn, test } from "bun:test";
import { type Renderable, RGBA, ScrollBoxRenderable, TextRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { createSignal, Show } from "solid-js";
import * as browser from "../../../adapters/system/open-url";
import { OPENSHIFT_BANNER } from "../../../core/openshift/banner";
import type { OpenShiftEvent, OpenShiftResource } from "../../../core/openshift/types";
import type { OpenShiftWarning } from "../../../core/openshift/warnings";
import { settle } from "../../../testing/wait";
import { createThemeState, ThemeContext } from "../../context/theme";
import OpenShiftResourceDialog, { OPENSHIFT_NO_SAVED_LOG } from "./resource-dialog";

const descendants = (node: Renderable): Renderable[] =>
  node.getChildren().flatMap(child => [child, ...descendants(child)]);
const logRows = (count: number) =>
  Array.from({ length: count }, (_, i) => `row-${String(i + 1).padStart(3, "0")}`).join("\n");

async function renderResource(
  kind: OpenShiftResource["kind"],
  follow = false,
  hasLoader = true,
  consoleUrl?: string,
  loadEvents?: (resource: OpenShiftResource) => Promise<OpenShiftEvent[]>,
  object: unknown = { objectMarker: "fake-object" },
  initialView?: "events",
  savedWarnings: OpenShiftWarning[] = [],
  eventsOnly = false,
) {
  const resource: OpenShiftResource = {
    id: `${kind}/resource`,
    kind,
    namespace: "test-ns",
    name: "test-resource",
    status: follow ? "running" : "pass",
    imageRefs: [],
  };
  const raw = `normal ${"x".repeat(180)} WRAP-END`;
  const loadLog = mock(async (_resource: OpenShiftResource, _force?: boolean) => raw);
  const loadObject = mock(async (_resource: OpenShiftResource, _force?: boolean) => object);
  const streams: { signal: AbortSignal; emit: (text: string) => void; end: () => void }[] = [];
  const followLog = mock(
    (_resource: OpenShiftResource, signal: AbortSignal, emit: (text: string) => void) =>
      new Promise<void>(end => streams.push({ signal, emit, end })),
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
            loadLog={hasLoader ? loadLog : undefined}
            loadObject={loadObject}
            followLog={follow ? followLog : undefined}
            consoleUrl={consoleUrl}
            loadEvents={loadEvents}
            initialView={initialView}
            savedWarnings={() => savedWarnings}
            eventsOnly={eventsOnly}
            onClose={close}
          />
        </Show>
      </ThemeContext.Provider>
    ),
    { width: 110, height: 30, useMouse: true, enableMouseMovement: true, kittyKeyboard: true },
  );
  await setup.flush();
  const frame = () => setup.captureCharFrame();
  const point = (label: string) => {
    const rows = frame().split("\n");
    const y = rows.findIndex(row => row.includes(label));
    expect(y).toBeGreaterThanOrEqual(0);
    return { x: rows[y].indexOf(label) + 1, y };
  };
  const cell = (label: string) => {
    const { x, y } = point(label);
    let column = 0;
    return setup.captureSpans().lines[y]?.spans.find(span => {
      column += span.text.length;
      return column > x;
    });
  };
  const click = async (
    label: string,
    button: typeof MouseButtons.LEFT | typeof MouseButtons.RIGHT = MouseButtons.LEFT,
  ) => {
    const { x, y } = point(label);
    await setup.mockMouse.click(x, y, button);
    await setup.flush();
  };
  const move = async (label?: string) => {
    const { x, y } = label ? point(label) : { x: 0, y: 0 };
    await setup.mockMouse.moveTo(x, y);
    await setup.flush();
  };
  const key = async (
    name: Parameters<typeof setup.mockInput.pressKey>[0],
    modifiers?: Parameters<typeof setup.mockInput.pressKey>[1],
  ) => {
    setup.mockInput.pressKey(name, modifiers);
    await setup.flush();
  };
  const scrollbox = () => {
    const node = descendants(setup.renderer.root).find(node => node instanceof ScrollBoxRenderable);
    if (!(node instanceof ScrollBoxRenderable)) throw new Error("Expected resource scrollbox");
    return node;
  };
  return {
    ...setup,
    resource,
    frame,
    cell,
    click,
    move,
    key,
    scrollbox,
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
    const d = await renderResource(kind);
    try {
      expect(d.frame()).toContain("normal");
      expect(d.frame()).not.toContain("WRAP-END");
      expect(d.loadLog.mock.calls).toEqual([[d.resource, false]]);
      const hints = descendants(d.renderer.root).filter(
        node =>
          node instanceof TextRenderable &&
          (/wrap|view|refresh|esc close|scroll/.test(node.plainText) || node.plainText === " · "),
      ) as TextRenderable[];
      expect(hints.length).toBeGreaterThanOrEqual(5);
      expect(hints.filter(node => node.selectable).map(node => node.plainText)).toEqual([]);
      for (const label of ["w wrap", "c view", "r refresh", "close"]) {
        await d.move();
        const bg = d.cell(label)?.bg;
        const before = d.frame();
        await d.move(label);
        expect(d.frame()).toBe(before);
        expect(d.cell(label)?.fg).toEqual(RGBA.fromHex(d.theme.foreground));
        expect(d.cell(label)?.bg).toEqual(bg);
        await d.move();
        expect(d.cell(label)?.fg).toEqual(RGBA.fromHex(d.theme.foregroundMuted));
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
      // Refresh acts on what is shown: in object view it reloads the object from the API, not the hidden log.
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
    } finally {
      await d.dispose();
    }
  });
}

test("non-log resources and missing log loader expose no log controls; object views can still refresh", async () => {
  for (const [kind, hasLoader] of [
    ["Deployment", true],
    ["Pod", false],
    ["Build", false],
  ] as const) {
    const d = await renderResource(kind, false, hasLoader);
    try {
      expect(d.frame()).not.toContain("c view");
      if (kind === "Deployment") expect(d.frame()).toContain("r refresh");
      else expect(d.frame()).not.toContain("r refresh");
      const before = d.frame();
      await d.key("c");
      await d.key("r");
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
    } finally {
      await d.dispose();
    }
  }
});

for (const kind of ["Pod", "Build"] as const) {
  test(`${kind}: follow restart, view abort, completion and close cleanup preserve lifecycle`, async () => {
    const d = await renderResource(kind, true);
    try {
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
      // Existing follow refresh in object view reruns the object effect.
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
    } finally {
      await d.dispose();
    }
  });
}

test("native wheel and keyboard share scroll position and suspend/resume sticky log following", async () => {
  const d = await renderResource("Pod", true);
  try {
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
  } finally {
    await d.dispose();
  }
});

test("a failed log shows its reason in an error box, and an empty log says so, neither as numbered lines", async () => {
  const d = await renderResource("Build");
  try {
    d.loadLog.mockRejectedValueOnce(new Error(OPENSHIFT_BANNER.tokenExpired));
    await d.key("r");
    await d.flush();
    expect(d.frame()).toContain("Failed to load log");
    expect(d.frame()).toContain("OpenShift token expired.");
    // The box sits 1+4 from the dialog's border, as the title does: its own border in the title's column.
    const rows = d.frame().split("\n");
    const titleColumn = rows.find(row => row.includes("OpenShift · Build"))?.indexOf("OpenShift") ?? -1;
    const boxRow = rows.find(row => row.includes("Failed to load log")) ?? "";
    expect(boxRow.indexOf("│")).toBe(titleColumn);
    expect(d.frame()).not.toMatch(/\b1 {2}OpenShift token expired/);
    d.loadLog.mockResolvedValueOnce("");
    await d.key("r");
    await d.flush();
    expect(d.frame()).toContain("No log output.");
    expect(d.frame()).not.toMatch(/^\s+1 {2}\s*$/m);
  } finally {
    await d.dispose();
  }
});

test("the line number column fits the largest number on screen, like the CI log", async () => {
  const d = await renderResource("Pod", true);
  try {
    d.streams[0].emit(logRows(120));
    await d.flush();
    const rows = () => d.frame().split("\n");
    const row = (label: string) => rows().find(line => line.includes(label)) ?? "";
    const insetX = row("OpenShift").indexOf("OpenShift");
    const numberOf = (label: string) => row(label).slice(insetX, row(label).indexOf(label)).trimEnd();
    // Following the end: three digits, starting at the text inset like the title.
    expect(numberOf("row-120")).toBe("120");
    await d.key("g");
    await d.flush();
    // At the top only one- and two-digit numbers are on screen.
    expect(numberOf("row-010")).toBe("10");
    expect(numberOf("row-001")).toBe(" 1");
  } finally {
    await d.dispose();
  }
});

test("/ searches the resource log and object like the CI log", async () => {
  const d = await renderResource("Build");
  try {
    await d.key("/");
    await d.mockInput.typeText("wrap-end");
    await d.flush();
    expect(d.frame()).toContain("1/1");
    // One input bar between empty rows; the current hit's number is inverted like the CI log.
    const rows = d.frame().split("\n");
    const barY = rows.findIndex(row => row.includes("/ wrap-end"));
    expect(rows[barY - 1].trim()).toBe("");
    expect(d.cell("1/1")?.bg).toEqual(RGBA.fromHex(d.theme.backgroundElement));
    const hitY = rows.findIndex(row => /^\s+1 {2}/.test(row));
    const number = d.captureSpans().lines[hitY]?.spans.find(span => span.text.trim() === "1");
    expect(number?.bg).toEqual(RGBA.fromHex(d.theme.accent));
    await d.key("RETURN");
    expect(d.frame()).toContain("n/N next/previous");
    await d.key("ESCAPE");
    expect(d.frame()).not.toContain("1/1");
    expect(d.open()).toBe(true);
  } finally {
    await d.dispose();
  }
});

test("o opens the resource in the web console when its URL is set, and the footer says so", async () => {
  const openUrl = spyOn(browser, "openUrl").mockImplementation(() => {});
  const without = await renderResource("Pod");
  try {
    expect(without.frame()).not.toContain("o open");
    await without.key("o");
    expect(openUrl).not.toHaveBeenCalled();
  } finally {
    without.renderer.destroy();
  }
  const d = await renderResource("Pod", false, true, "https://console.example.com");
  try {
    expect(d.frame()).toContain("o open");
    await d.key("o");
    expect(openUrl).toHaveBeenLastCalledWith("https://console.example.com/k8s/ns/test-ns/pods/test-resource");
    await d.click("o open");
    expect(openUrl).toHaveBeenCalledTimes(2);
  } finally {
    openUrl.mockRestore();
    d.renderer.destroy();
  }
});

// One now for the file: rows made a millisecond apart would otherwise sort by that millisecond.
const NOW = Date.now();
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

test("c cycles log, object and events; events are newest first, warnings in the warning color, r refetches", async () => {
  const loadEvents = mock(
    async (_resource: OpenShiftResource): Promise<OpenShiftEvent[]> => [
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
  const d = await renderResource("Pod", false, true, undefined, loadEvents);
  try {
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
    expect(d.cell("Back-off")?.fg).toEqual(RGBA.fromHex(d.theme.warning));
    expect(loadEvents).toHaveBeenCalledTimes(1);
    await d.key("r");
    await d.flush();
    expect(loadEvents).toHaveBeenCalledTimes(2);
    await d.key("c");
    expect(d.frame()).toContain("normal");
  } finally {
    d.renderer.destroy();
  }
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
const warning = (reason: string, minutes: number): OpenShiftEvent => ({
  type: "Warning",
  reason,
  message: `${reason} message`,
  count: 3,
  lastSeen: minutesAgo(minutes),
});

test("opened from the Events tab, the dialog starts on the events; c still cycles to the log", async () => {
  const loadEvents = mock(
    async (): Promise<OpenShiftEvent[]> => [
      { type: "Warning", reason: "BackOff", message: "Back-off restarting", count: 3, lastSeen: null },
    ],
  );
  const d = await renderResource("Pod", false, true, undefined, loadEvents, undefined, "events");
  try {
    await settle();
    await d.flush();
    expect(d.frame()).toMatch(/test-resource · events/);
    expect(d.frame()).toContain("BackOff");
    expect(d.loadLog).not.toHaveBeenCalled();
    // Asked once: opening on the events view does not ask again.
    expect(loadEvents).toHaveBeenCalledTimes(1);
    await d.key("c");
    await settle();
    await d.flush();
    expect(d.frame()).toMatch(/test-resource · log/);
  } finally {
    d.renderer.destroy();
  }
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
  const d = await renderResource("Pod", false, true, undefined, live, undefined, "events", warnings);
  try {
    await settle();
    await d.flush();
    const rows = d.frame().split("\n");
    // The title counts the warnings the view shows: the one the cluster lists and the two only the cache has.
    expect(d.frame()).toMatch(/test-resource · events · 3 warnings/);
    const title = rows.findIndex(row => row.includes("Cached (no longer in the cluster)"));
    expect(title).toBeGreaterThan(rows.findIndex(row => row.includes("BackOff message")));
    expect(rows.findIndex(row => row.includes("Unhealthy message"))).toBeGreaterThan(title);
    expect(rows.findIndex(row => row.includes("OOMKilling message"))).toBeGreaterThan(
      rows.findIndex(row => row.includes("Unhealthy message")),
    );
    expect(rows.filter(row => row.includes("BackOff message"))).toHaveLength(1);
  } finally {
    d.renderer.destroy();
  }
  // No live events: the cluster says so, and the cached ones still show.
  const none = mock(async (): Promise<OpenShiftEvent[]> => []);
  const gone = await renderResource("Pod", false, true, undefined, none, undefined, "events", warnings.slice(1));
  try {
    await settle();
    await gone.flush();
    expect(gone.frame()).toContain("No recent events.");
    expect(gone.frame()).toContain("Cached (no longer in the cluster)");
    expect(gone.frame()).toContain("OOMKilling message");
  } finally {
    gone.renderer.destroy();
  }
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
  const d = await renderResource("Pod", false, true, undefined, failing, undefined, "events", [saved]);
  try {
    await settle();
    await d.flush();
    expect(d.frame()).toContain("OpenShift events failed: 500");
    expect(d.frame()).toContain("Saved warnings");
    expect(d.frame()).toContain("OOMKilling message");
    expect(d.frame()).not.toContain("Cached (no longer in the cluster)");
  } finally {
    d.renderer.destroy();
  }
});

test("a resource that is gone shows only its events: no log or object to switch to, nothing to open", async () => {
  const loadEvents = mock(
    async (): Promise<OpenShiftEvent[]> => [
      { type: "Warning", reason: "OOMKilling", message: "Memory cgroup out of memory", count: 1, lastSeen: null },
    ],
  );
  const d = await renderResource(
    "Pod",
    false,
    true,
    "https://console.example.com",
    loadEvents,
    undefined,
    "events",
    [],
    true,
  );
  try {
    await settle();
    await d.flush();
    expect(d.frame()).toMatch(/test-resource · events/);
    await d.key("c");
    await d.flush();
    expect(d.frame()).toMatch(/test-resource · events/);
    expect(d.frame()).not.toMatch(/\bview\b|\bopen\b/);
    expect(d.loadLog).not.toHaveBeenCalled();
    // The object isn't asked for: what its status said is gone with it.
    expect(d.loadObject).not.toHaveBeenCalled();
  } finally {
    d.renderer.destroy();
  }
});

test("the events view starts with what the status says is wrong; the title counts the warnings", async () => {
  const loadEvents = mock(
    async (_resource: OpenShiftResource): Promise<OpenShiftEvent[]> => [
      warning("BackOff", 2),
      warning("Unhealthy", 3),
      { type: "Normal", reason: "Scheduled", message: "Successfully assigned", count: 1, lastSeen: minutesAgo(16) },
    ],
  );
  const d = await renderResource("Pod", false, true, undefined, loadEvents, CRASHING_POD);
  try {
    await d.flush();
    // Counted when the dialog opens, so the log view already says there is more to see.
    expect(d.frame()).toMatch(/test-resource · log · 2 warnings/);
    await d.key("c");
    await d.key("c");
    await d.flush();
    const frame = d.frame();
    expect(frame).toMatch(/test-resource · events · 2 warnings/);
    expect(frame).toMatch(/waiting\s+CrashLoopBackOff\s+back-off 5m0s restarting failed container/);
    expect(frame).toMatch(/last run\s+Error · exit 1/);
    expect(frame.indexOf("STATUS")).toBeLessThan(frame.indexOf("LAST SEEN"));
    // What the status says is wrong is why it is ✗: red, as a CI log's error lines. Warning events are yellow.
    expect(d.cell("CrashLoopBackOff")?.fg).toEqual(RGBA.fromHex(d.theme.error));
    expect(d.cell("Unhealthy")?.fg).toEqual(RGBA.fromHex(d.theme.warning));
    // Loaded once when the dialog opened; the events view reuses them (r refetches).
    expect(loadEvents).toHaveBeenCalledTimes(1);
  } finally {
    d.renderer.destroy();
  }
});

test("when events cannot load or are gone, the status still says what is wrong", async () => {
  const forbidden = async (_resource: OpenShiftResource): Promise<OpenShiftEvent[]> => {
    throw new Error("No permission to list events in test-ns.");
  };
  const d = await renderResource("Deployment", false, false, undefined, forbidden, FAILING_DEPLOYMENT);
  try {
    await d.key("c");
    await d.flush();
    expect(d.frame()).toMatch(/Progressing False\s+ProgressDeadlineExceeded\s+ReplicaSet "test-resource-7d9f8"/);
    expect(d.frame()).toContain("No permission to list events in test-ns.");
    expect(d.frame()).not.toContain("Failed to load events");
    expect(d.frame()).not.toMatch(/· \d+ warnings?/);
  } finally {
    d.renderer.destroy();
  }
  const gone = await renderResource("Deployment", false, false, undefined, async () => [], FAILING_DEPLOYMENT);
  try {
    await gone.key("c");
    await gone.flush();
    expect(gone.frame()).toMatch(/Progressing False\s+ProgressDeadlineExceeded/);
    expect(gone.frame()).toContain("No recent events. OpenShift keeps them for 3 hours by default.");
  } finally {
    gone.renderer.destroy();
  }
  const one = await renderResource("Deployment", false, false, undefined, async () => [warning("BackOff", 1)]);
  try {
    await one.flush();
    expect(one.frame()).toMatch(/test-resource · object · 1 warning(?!s)/);
  } finally {
    one.renderer.destroy();
  }
});

test("a Deployment cycles object and events; events that cannot load, or none, say so", async () => {
  const failing = mock(async (_resource: OpenShiftResource): Promise<OpenShiftEvent[]> => {
    throw new Error("No permission to list events in test-ns.");
  });
  const d = await renderResource("Deployment", false, false, undefined, failing);
  try {
    expect(d.frame()).toContain("c view");
    await d.key("c");
    await d.flush();
    expect(d.frame()).toContain("Failed to load events");
    expect(d.frame()).toContain("No permission to list events in test-ns.");
  } finally {
    d.renderer.destroy();
  }
  const empty = await renderResource("Deployment", false, false, undefined, async () => []);
  try {
    await empty.key("c");
    await empty.flush();
    expect(empty.frame()).toContain("No recent events. OpenShift keeps them for 3 hours by default.");
  } finally {
    empty.renderer.destroy();
  }
});

test("a followed log that drops its oldest lines keeps the selected hit", async () => {
  const d = await renderResource("Pod", true);
  const lines = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => {
      const n = from + i;
      return n === 3 || n === 7 ? `line ${n} hit` : `line ${n}`;
    }).join("\n");
  try {
    d.streams[0].emit(lines(1, 10));
    await d.flush();
    await d.key("/");
    await d.mockInput.typeText("hit");
    await d.flush();
    await d.key("RETURN");
    await d.key("n");
    expect(d.frame()).toContain("2/2");
    // The follow keeps the last lines: the oldest one goes, a new one arrives.
    d.streams[0].emit(lines(2, 11));
    await d.flush();
    await d.flush();
    expect(d.frame()).toContain("2/2");
  } finally {
    d.renderer.destroy();
  }
});

test("a read that answers after the dialog closed shows nothing and raises nothing", async () => {
  const resource: OpenShiftResource = {
    kind: "Deployment",
    name: "web",
    namespace: "shop",
    status: "pass",
    updatedAt: "2026-03-02T09:00:00Z",
  } as OpenShiftResource;
  let answer!: (object: unknown) => void;
  const loadObject = mock(() => new Promise<unknown>(resolve => (answer = resolve)));
  const [open, setOpen] = createSignal(true);
  const errors = spyOn(console, "error").mockImplementation(() => {});
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <Show when={open()}>
          <OpenShiftResourceDialog resource={resource} loadObject={loadObject} onClose={() => setOpen(false)} />
        </Show>
      </ThemeContext.Provider>
    ),
    { width: 100, height: 40 },
  );
  try {
    await setup.flush();
    expect(loadObject).toHaveBeenCalled();
    setOpen(false);
    await setup.flush();
    answer({ kind: "Deployment" });
    await settle();
    await setup.flush();
    expect(errors).not.toHaveBeenCalled();
  } finally {
    errors.mockRestore();
    setup.renderer.destroy();
  }
});

test("a pruned build without a saved log says so, muted, not as a failure", async () => {
  const resource: OpenShiftResource = {
    id: "Build/pruned",
    kind: "Build",
    namespace: "test-ns",
    name: "test-pruned",
    status: "pass",
    imageRefs: [],
    cacheOnly: true,
  };
  const theme = createThemeState();
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <OpenShiftResourceDialog resource={resource} loadLog={async () => ""} onClose={() => {}} />
      </ThemeContext.Provider>
    ),
    { width: 110, height: 20 },
  );
  try {
    await settle();
    await setup.flush();
    expect(setup.captureCharFrame()).toContain(OPENSHIFT_NO_SAVED_LOG);
    expect(setup.captureCharFrame()).not.toContain("Failed to load log");
  } finally {
    setup.renderer.destroy();
  }
});
