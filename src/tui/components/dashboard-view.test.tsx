import { expect, spyOn, test } from "bun:test";
import { RGBA, TextAttributes } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { createRoot, createSignal } from "solid-js";
import type { DashboardEvent } from "../../core/dashboard/events";
import { createThemeState, ThemeContext } from "../context/theme";
import { useDashboard } from "../dashboard/use-dashboard";
import * as dates from "../utils/date";
import { DashboardView } from "./dashboard-view";
import { HoverTipHost } from "./hover-tip";

const NOW = new Date(2026, 2, 2, 11, 0).getTime();

/**
 * The Dashboard's events loaded and drawn as the app draws them: the frame they arrive in measures the text's room,
 * the next draws the text cut to it. A slow machine (Windows ARM64) loads them after the first frame.
 */
async function loaded(setup: { renderOnce: () => Promise<void> }) {
  await new Promise(resolve => setTimeout(resolve, 0));
  await setup.renderOnce();
  await setup.renderOnce();
}
const SHA = "e6209dd7a1b2c3d4e5f60718293a4b5c6d7e8f90";

test("the open app's rope, each event a knot on it, with Commit, Branch, Time and Event; a click selects, like the graph's", async () => {
  const events: DashboardEvent[] = [
    {
      id: "a",
      app: "/shop",
      source: "github-actions",
      time: new Date(2026, 2, 2, 10, 52).getTime(),
      status: "fail",
      text: "CI #812 failed",
      sha: SHA,
      branch: "feature/payments-retry-with-a-really-long-branch-name",
    },
    {
      id: "b",
      app: "/shop",
      source: "git",
      time: new Date(2026, 2, 2, 10, 12).getTime(),
      status: null,
      text: "fix(cart): round totals",
      sha: SHA,
      branch: "main",
    },
    {
      id: "c",
      app: "/shop",
      source: "snyk",
      time: new Date(2026, 2, 2, 10, 5).getTime(),
      status: "pass",
      text: "scan · 0 vulnerabilities · 0 critical · 0 high · 0 medium · 0 low",
      counts: { critical: 0, high: 0, medium: 0, low: 0 },
      sha: SHA,
    },
  ];
  const [active] = createSignal(true);
  const opened: number[] = [];
  const dashboard = createRoot(() =>
    useDashboard({
      app: () => ({ path: "/shop", name: "shop" }),
      active,
      now: () => NOW,
      load: async app => events.filter(event => event.app === app),
    }),
  );
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <DashboardView dashboard={dashboard} now={() => NOW} onRowOpen={() => opened.push(dashboard.cursor())} />
      </ThemeContext.Provider>
    ),
    { width: 100, height: 16, useMouse: true },
  );
  try {
    await loaded(setup);
    const lines = setup.captureCharFrame().split("\n");
    expect(lines.some(line => /Graph\s+Commit\s+Branch\s+Time\s+Event/.test(line))).toBe(true);
    expect(lines.some(line => /\bApp\b/.test(line))).toBe(false);
    // A new day: the rope goes on, and a line runs from the Commit column to the end, the day where the times start.
    const day = lines.find(line => line.includes("Today")) ?? "";
    const event = lines.find(line => line.includes("CI #812")) ?? "";
    expect(day).toMatch(/^\s*│\s+─+ Today · Mon, Mar 2 ─{20,}$/);
    expect(day.indexOf("│")).toBe(event.indexOf("█"));
    expect(day.indexOf("─")).toBe(event.indexOf("e6209dd"));
    expect(day.indexOf("Today")).toBe(event.indexOf("10:52"));
    // The commit and its branch have their own columns: the event's text is only what happened. A long branch is cut.
    expect(lines.find(line => line.includes("CI #812"))).toMatch(
      /^\s*█\s+e6209dd\s+feature\/payments-re…\s+10:52\s+✗ CI #812 failed\s*$/,
    );
    const commit = lines.find(line => line.includes("round totals")) ?? "";
    expect(commit).toMatch(/^\s*█\s+e6209dd\s+main\s+10:12\s+fix\(cart\): round totals\s*$/);
    expect(commit.indexOf("main")).toBe(event.indexOf("feature/"));
    // A commit no branch holds leaves the column empty; the times still line up.
    const scan = lines.find(line => line.includes("scan ·")) ?? "";
    expect(scan).toMatch(
      /^\s*█\s+e6209dd\s+10:05\s+scan · 0 vulnerabilities · 0 critical.*…\s*$/, // cut at its end at this width, as the graph cuts
    );
    expect(scan.indexOf("10:05")).toBe(event.indexOf("10:52"));
    const y = lines.findIndex(line => line.includes("round totals"));
    await setup.mockMouse.click(
      30,
      lines.findIndex(line => line.includes("CI #812")),
      MouseButtons.LEFT,
    );
    await setup.mockMouse.click(30, y, MouseButtons.LEFT);
    expect(dashboard.rows()[dashboard.cursor()]).toMatchObject({ kind: "event", event: { id: "b" } });
    // A click on another event than the one before only selects: the details' first row shows the event in the graph.
    expect(opened).toEqual([]);
    // A double click opens it, as Enter: its details in the compact layout, the event in the graph beside the panel.
    await setup.mockMouse.click(30, y, MouseButtons.LEFT);
    expect(dashboard.rows()[dashboard.cursor()]).toMatchObject({ kind: "event", event: { id: "b" } });
    expect(opened).toEqual([dashboard.cursor()]);
    // It selects no word in the event's text, as OpenTUI does under a repeated click on text.
    expect(setup.renderer.getSelection()).toBeNull();
  } finally {
    setup.renderer.destroy();
  }
});

test("with every provider that has events hidden, it says how to show them again", async () => {
  const events: DashboardEvent[] = [
    {
      id: "a",
      app: "/shop",
      source: "jenkins",
      time: new Date(2026, 2, 2, 10, 52).getTime(),
      status: "pass",
      text: "main #42 passed",
      sha: SHA,
    },
  ];
  const [active] = createSignal(true);
  const dashboard = createRoot(() =>
    useDashboard({
      app: () => ({ path: "/shop", name: "shop" }),
      active,
      now: () => NOW,
      load: async () => events,
    }),
  );
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <DashboardView dashboard={dashboard} now={() => NOW} />
      </ThemeContext.Provider>
    ),
    { width: 100, height: 12 },
  );
  try {
    await new Promise(resolve => setTimeout(resolve, 0));
    dashboard.toggleSource("jenkins");
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("Every event is hidden. Click a provider's badge to show its events.");
    expect(frame).not.toContain("Nothing happened");
  } finally {
    setup.renderer.destroy();
  }
});

test("a scan's counts each take their severity's color, and a severity without findings is muted", async () => {
  const counts = { critical: 1, high: 3, medium: 0, low: 2 };
  const scan: DashboardEvent = {
    id: "scan",
    app: "/shop",
    source: "snyk",
    time: new Date(2026, 2, 2, 10, 5).getTime(),
    status: "fail",
    severity: "critical",
    counts,
    text: "scan · 6 vulnerabilities · 1 critical · 3 high · 0 medium · 2 low",
    sha: SHA,
    branch: "main",
  };
  const [active] = createSignal(true);
  const dashboard = createRoot(() =>
    useDashboard({
      app: () => ({ path: "/shop", name: "shop" }),
      active,
      now: () => NOW,
      load: async () => [
        scan,
        {
          ...scan,
          id: "partial",
          time: scan.time - 60_000,
          severity: "medium",
          counts: { critical: 0, high: 0, medium: 1, low: 0 },
          partial: true,
          text: "scan · 1 vulnerability · 0 critical · 0 high · 1 medium · 0 low",
        },
      ],
    }),
  );
  const themeState = createThemeState();
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={themeState}>
        <DashboardView dashboard={dashboard} now={() => NOW} />
      </ThemeContext.Provider>
    ),
    { width: 120, height: 10 },
  );
  try {
    await Bun.sleep(0);
    await setup.flush();
    const lines = setup.captureCharFrame().split("\n");
    const row = lines.findIndex(line => line.includes("6 vulnerabilities"));
    expect(lines[row]).toContain("▲ scan · 6 vulnerabilities · 1 critical · 3 high · 0 medium · 2 low");
    const theme = themeState.theme();
    const fg = (label: string) => setup.captureSpans().lines[row]?.spans.find(span => span.text.includes(label))?.fg;
    expect(fg("1 critical")).toEqual(RGBA.fromHex(theme.severityCritical));
    expect(fg("3 high")).toEqual(RGBA.fromHex(theme.severityHigh));
    expect(fg("0 medium")).toEqual(RGBA.fromHex(theme.foregroundMuted));
    expect(fg("2 low")).toEqual(RGBA.fromHex(theme.severityLow));
    // The selected row is in the dashboard's color, like a provider view's in its own; marks keep theirs.
    expect(fg("e6209dd")).toEqual(RGBA.fromHex(theme.dashboardBg));
    expect(fg("main")).toEqual(RGBA.fromHex(theme.dashboardBg));
    expect(fg("10:05")).toEqual(RGBA.fromHex(theme.dashboardBg));
    expect(fg("6 vulnerabilities")).toEqual(RGBA.fromHex(theme.dashboardBg));
    expect(fg("▲")).toEqual(RGBA.fromHex(theme.severityCritical));
    // And bold, as a selected row is in the graph and the provider views.
    const bold = (label: string, row: number) =>
      ((setup.captureSpans().lines[row]?.spans.find(span => span.text.includes(label))?.attributes ?? 0) &
        TextAttributes.BOLD) !==
      0;
    for (const label of ["e6209dd", "main", "10:05", "6 vulnerabilities", "1 critical"])
      expect(bold(label, row)).toBe(true);
    // A partial scan ends in Snyk's warning `?`.
    const partial =
      setup
        .captureCharFrame()
        .split("\n")
        .find(line => line.includes("1 vulnerability")) ?? "";
    expect(partial).toMatch(/scan · 1 vulnerability · 0 critical · 0 high · 1 medium · 0 low \?\s*$/);
    const partialRow = setup.captureCharFrame().split("\n").indexOf(partial);
    // Another row keeps its muted columns and plain text.
    const partialFg = (label: string) =>
      setup.captureSpans().lines[partialRow]?.spans.find(span => span.text.includes(label))?.fg;
    expect(partialFg("e6209dd")).toEqual(RGBA.fromHex(theme.foregroundMuted));
    expect(partialFg("1 vulnerability")).toEqual(RGBA.fromHex(theme.foreground));
    expect(bold("e6209dd", partialRow)).toBe(false);
    expect(bold("1 vulnerability", partialRow)).toBe(false);
    expect(setup.captureSpans().lines[partialRow]?.spans.find(span => span.text.trim() === "?")?.fg).toEqual(
      RGBA.fromHex(theme.warning),
    );
    // The cursor moves on: the bold goes with it, the event's text too, not only its columns.
    dashboard.move(1);
    await setup.flush();
    expect(bold("1 vulnerability", partialRow)).toBe(true);
    expect(bold("6 vulnerabilities", row)).toBe(false);
  } finally {
    setup.renderer.destroy();
  }
});

test("moving the cursor redraws the two rows it leaves and reaches, not every row", async () => {
  const time = new Date(2026, 2, 2, 10, 0).getTime();
  const events: DashboardEvent[] = Array.from({ length: 200 }, (_, index) => ({
    id: `e${index}`,
    app: "/shop",
    source: "git",
    time: time - index * 1_000,
    status: null,
    text: `commit ${index}`,
    sha: SHA,
    branch: "main",
  }));
  const [active] = createSignal(true);
  const dashboard = createRoot(() =>
    useDashboard({
      app: () => ({ path: "/shop", name: "shop" }),
      active,
      now: () => NOW,
      load: async () => events,
    }),
  );
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <DashboardView dashboard={dashboard} now={() => NOW} />
      </ThemeContext.Provider>
    ),
    { width: 100, height: 30 },
  );
  try {
    await loaded(setup);
    // Each event row that redraws writes its time again.
    const redrawn = spyOn(dates, "formatClock");
    dashboard.select(5);
    await setup.renderOnce();
    expect(redrawn.mock.calls.length).toBeLessThan(10);
    redrawn.mockRestore();
  } finally {
    setup.renderer.destroy();
  }
});

/** A thousand commits, a second apart: a long Dashboard. */
async function longDashboard(height: number) {
  const time = new Date(2026, 2, 2, 10, 0).getTime();
  let events: DashboardEvent[] = Array.from({ length: 1000 }, (_, index) => ({
    id: `e${index}`,
    app: "/shop",
    source: "git",
    time: time - index * 1_000,
    status: null,
    text: `commit ${index}`,
    sha: SHA,
    branch: "main",
  }));
  const [active] = createSignal(true);
  let clock = NOW;
  const dashboard = createRoot(() =>
    useDashboard({
      app: () => ({ path: "/shop", name: "shop" }),
      active,
      now: () => clock,
      load: async () => events.map(event => ({ ...event })),
    }),
  );
  const drawn = spyOn(dates, "formatClock");
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <DashboardView dashboard={dashboard} now={() => clock} />
      </ThemeContext.Provider>
    ),
    { width: 100, height },
  );
  await loaded(setup);
  return {
    dashboard,
    setup,
    drawn,
    setClock: (time: number) => {
      clock = time;
    },
    change: (next: DashboardEvent[]) => {
      events = next;
    },
    events: () => events,
    finish: () => {
      drawn.mockRestore();
      setup.renderer.destroy();
    },
  };
}

test("a long list mounts only the rows near the screen; the cursor scrolls the others in", async () => {
  const d = await longDashboard(30);
  try {
    // Each event row drawn writes its time once.
    expect(d.drawn.mock.calls.length).toBeGreaterThan(0);
    expect(d.drawn.mock.calls.length).toBeLessThan(200);
    const target = d.dashboard.rows().findIndex(row => row.kind === "event" && row.event.text === "commit 900");
    d.dashboard.select(target);
    for (let frame = 0; frame < 5; frame++) await d.setup.renderOnce();
    expect(d.setup.captureCharFrame()).toContain("commit 900");
    expect(d.setup.captureCharFrame()).not.toContain("commit 10 ");
  } finally {
    d.finish();
  }
});

test("a reload with the same events keeps every row; a changed event redraws its own row only", async () => {
  const d = await longDashboard(30);
  try {
    d.drawn.mockClear();
    await d.dashboard.reload();
    await d.setup.renderOnce();
    expect(d.drawn.mock.calls.length).toBe(0);
    d.change(d.events().map(event => (event.id === "e3" ? { ...event, text: "commit 3, amended" } : event)));
    await d.dashboard.reload();
    await d.setup.renderOnce();
    expect(d.drawn.mock.calls.length).toBe(1);
    expect(d.setup.captureCharFrame()).toContain("commit 3, amended");
  } finally {
    d.finish();
  }
});

test("a reload after midnight names the days again: yesterday's events are no longer under Today", async () => {
  const d = await longDashboard(30);
  try {
    expect(d.setup.captureCharFrame()).toContain("Today");
    d.setClock(new Date(2026, 2, 3, 0, 5).getTime());
    await d.dashboard.reload();
    await d.setup.renderOnce();
    expect(d.setup.captureCharFrame()).toContain("Yesterday");
    expect(d.setup.captureCharFrame()).not.toContain("Today");
  } finally {
    d.finish();
  }
});

test("an event's cut branch and text show whole under the mouse; what fits has no tooltip", async () => {
  const BRANCH = "feature/payments-retry-with-a-really-long-branch-name";
  const TEXT = "deploy of payments-api to the staging cluster finished after a rollout";
  const events: DashboardEvent[] = [
    {
      id: "a",
      app: "/shop",
      source: "github-actions",
      time: NOW - 60_000,
      status: "pass",
      text: TEXT,
      sha: SHA,
      branch: BRANCH,
    },
    {
      id: "b",
      app: "/shop",
      source: "git",
      time: NOW - 120_000,
      status: null,
      text: "short",
      sha: SHA,
      branch: "main",
    },
  ];
  const [active] = createSignal(true);
  const dashboard = createRoot(() =>
    useDashboard({
      app: () => ({ path: "/shop", name: "shop" }),
      active,
      now: () => NOW,
      load: async app => events.filter(event => event.app === app),
    }),
  );
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <HoverTipHost>
          <DashboardView dashboard={dashboard} now={() => NOW} />
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 90, height: 16, useMouse: true, enableMouseMovement: true },
  );
  const hover = async (text: string) => {
    const lines = setup.captureCharFrame().split("\n");
    const row = lines.findIndex(line => line.includes(text));
    await setup.mockMouse.moveTo((lines[row]?.indexOf(text) ?? 0) + 1, row);
    await Bun.sleep(50);
    await setup.renderOnce();
    return setup.captureCharFrame();
  };
  try {
    await loaded(setup);
    expect(setup.captureCharFrame()).not.toContain(TEXT);
    // Cut at its end with `…`, as the graph's subject is, not in its middle.
    const row =
      setup
        .captureCharFrame()
        .split("\n")
        .find(line => line.includes("deploy of")) ?? "";
    expect(row).toMatch(/✓ deploy of payments-api to the[^.]*…/);
    expect(row).not.toContain("...");
    expect(await hover("feature/")).toContain(`│ ${BRANCH} │`);
    // Whole, wrapped at the tooltip's width.
    const shown = await hover("deploy of");
    // Its mark is its own, with its own tooltip: the text's starts with the text.
    expect(shown).toMatch(/│ deploy of payments-api to the staging cluster finished after +│/);
    expect(shown).toMatch(/│ a rollout +│/);
    expect(await hover("short")).not.toContain("│ deploy");
    expect(await hover("short")).not.toContain("│ short │");
  } finally {
    setup.renderer.destroy();
  }
});

test("an event's mark says what it means, its time the date and year, its knot the provider it is from", async () => {
  const events: DashboardEvent[] = [
    { id: "a", app: "/shop", source: "github-actions", time: NOW - 60_000, status: "fail", text: "CI #812", sha: SHA },
    { id: "b", app: "/shop", source: "jenkins", time: NOW - 120_000, status: "cancelled", text: "dev #6", sha: SHA },
  ];
  const [active] = createSignal(true);
  const dashboard = createRoot(() =>
    useDashboard({
      app: () => ({ path: "/shop", name: "shop" }),
      active,
      now: () => NOW,
      load: async app => events.filter(event => event.app === app),
    }),
  );
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <HoverTipHost>
          <DashboardView dashboard={dashboard} now={() => NOW} />
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 90, height: 16, useMouse: true, enableMouseMovement: true },
  );
  /** The screen with the mouse on the cell `dx` into `text`, on the row that shows `row`. */
  const hover = async (row: string, text: string, dx = 0) => {
    // Off the last one first: its tooltip may cover the next.
    await setup.mockMouse.moveTo(0, 15);
    await setup.renderOnce();
    const lines = setup.captureCharFrame().split("\n");
    const y = lines.findIndex(line => line.includes(row));
    await setup.mockMouse.moveTo((lines[y]?.indexOf(text) ?? 0) + dx, y);
    await Bun.sleep(50);
    await setup.renderOnce();
    return setup.captureCharFrame();
  };
  try {
    await loaded(setup);
    expect(await hover("CI #812", "✗")).toContain("│ failed │");
    // Jenkins names a cancelled build as its legend does.
    expect(await hover("dev #6", "○")).toContain("│ aborted │");
    expect(await hover("CI #812", "10:59", 1)).toContain("│ 02. Mar 2026 10:59 │");
    expect(await hover("CI #812", "█")).toMatch(/│ GitHub[^│]*│/);
    expect(await hover("dev #6", "█")).toContain("│ Jenkins │");
    // A double click opens the event: the tooltip over it goes.
    const lines = setup.captureCharFrame().split("\n");
    const y = lines.findIndex(line => line.includes("CI #812"));
    await hover("CI #812", "10:59", 1);
    expect(setup.captureCharFrame()).toContain("02. Mar 2026 10:59");
    await setup.mockMouse.click((lines[y]?.indexOf("10:59") ?? 0) + 1, y);
    await setup.mockMouse.click((lines[y]?.indexOf("10:59") ?? 0) + 1, y);
    await setup.renderOnce();
    expect(setup.captureCharFrame()).not.toContain("02. Mar 2026 10:59");
  } finally {
    setup.renderer.destroy();
  }
});
