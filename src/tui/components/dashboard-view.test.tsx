import { expect, spyOn, test } from "bun:test";
import { RGBA, TextAttributes } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { createRoot, createSignal } from "solid-js";
import type { DashboardEvent } from "../../core/dashboard/events";
import { testRender } from "../../testing/render";
import { settle } from "../../testing/wait";
import { createThemeState, ThemeContext } from "../context/theme";
import { useDashboard } from "../dashboard/use-dashboard";
import { getColorForColumn } from "../graph/render";
import * as dates from "../utils/date";
import { hoverFill } from "../utils/hover-fill";
import { DashboardView } from "./dashboard-view";
import { HoverTipHost } from "./hover-tip";

const NOW = new Date(2026, 2, 2, 11, 0).getTime();

const SHA = "e6209dd7a1b2c3d4e5f60718293a4b5c6d7e8f90";

test("a row reads Provider, Branch, Event, Commit and Time; a day starts with its date; a click selects, like the graph's", async () => {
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
        <DashboardView
          dashboard={dashboard}
          now={() => NOW}
          onRowOpen={() => opened.push(dashboard.cursor())}
          branchLane={name => (name === "main" ? 2 : null)}
        />
      </ThemeContext.Provider>
    ),
    { width: 100, height: 16, useMouse: true },
  );
  try {
    await settle(setup);
    const lines = setup.captureCharFrame().split("\n");
    expect(lines.some(line => /Provider\s+Branch\s+Event\s+Commit\s+Time/.test(line))).toBe(true);
    expect(lines.some(line => /\bGraph\b|█/.test(line))).toBe(false);
    // A new day: a line under the Provider column and on to the end, the day where the events start.
    const day = lines.find(line => line.includes("Today")) ?? "";
    const event = lines.find(line => line.includes("CI #812")) ?? "";
    expect(day).toMatch(/^\s*─+ Today · Mon, Mar 2 ─{20,}$/);
    expect(day.indexOf("Today")).toBe(event.indexOf("✗"));
    // The provider and its branch first, then what happened; its commit and time follow. A long branch is cut.
    expect(event).toMatch(/^\s*GitHub\s+feature\/payments-re…\s+✗ CI #812 failed\s+e6209dd\s+10:52\s*$/);
    const commit = lines.find(line => line.includes("round totals")) ?? "";
    expect(commit).toMatch(/^\s*Git\s+main\s+fix\(cart\): round totals\s+e6209dd\s+10:12\s*$/);
    expect(commit.indexOf("main")).toBe(event.indexOf("feature/"));
    // A commit has no mark: its text starts where the marks do.
    expect(commit.indexOf("fix(cart)")).toBe(event.indexOf("✗"));
    // A commit no branch holds leaves the column empty; the times still line up. A long event is cut at its end.
    const scan = lines.find(line => line.includes("scan ·")) ?? "";
    expect(scan).toMatch(/^\s*Snyk\s+scan · 0 vulnerabilities · 0 critical.*…\s+e6209dd\s+10:05\s*$/);
    expect(scan.indexOf("10:05")).toBe(event.indexOf("10:52"));
    // The selected row's provider is its tab's badge, in its color; the others a muted word.
    const theme = createThemeState().theme();
    const span = (line: string, text: string) =>
      setup.captureSpans().lines[lines.indexOf(line)]?.spans.find(each => each.text.includes(text));
    expect(span(event, "GitHub")?.bg).toEqual(RGBA.fromHex(theme.githubActionsBg));
    expect(span(event, "GitHub")?.fg).toEqual(RGBA.fromHex(theme.githubActionsFg));
    // The others are muted words where the badge's text is, without a fill: a busy list stays calm.
    expect(span(commit, "Git ")?.fg).toEqual(RGBA.fromHex(theme.foregroundMuted));
    for (const fill of [theme.gitBg, theme.backgroundElementActive])
      expect(span(commit, "Git ")?.bg).not.toEqual(RGBA.fromHex(fill));
    // Its branch too is a badge, as in the graph: in its lane's color, in the accent when the graph has no lane for it.
    expect(span(event, "feature/")?.bg).toEqual(RGBA.fromHex(theme.accent));
    expect(span(event, "feature/")?.fg).toEqual(RGBA.fromHex(theme.background));
    expect(span(commit, "main")?.fg).toEqual(RGBA.fromHex(theme.foregroundMuted));
    for (const fill of [getColorForColumn(2, theme.graphColors), theme.backgroundElementActive])
      expect(span(commit, "main")?.bg).not.toEqual(RGBA.fromHex(fill));
    const y = lines.findIndex(line => line.includes("round totals"));
    // On the event's text: the provider and branch badges do their own thing on a click.
    const x = event.indexOf("CI #812");
    await setup.mockMouse.click(
      x,
      lines.findIndex(line => line.includes("CI #812")),
      MouseButtons.LEFT,
    );
    await setup.mockMouse.click(x, y, MouseButtons.LEFT);
    expect(dashboard.rows()[dashboard.cursor()]).toMatchObject({ kind: "event", event: { id: "b" } });
    await setup.flush();
    const main = setup.captureSpans().lines[y]?.spans.find(each => each.text.includes("main"));
    expect(main?.bg).toEqual(RGBA.fromHex(getColorForColumn(2, theme.graphColors)));
    // A click on another event than the one before only selects: the details' first row shows the event in the graph.
    expect(opened).toEqual([]);
    // A double click opens it, as Enter: its details in the compact layout, the event in the graph beside the panel.
    await setup.mockMouse.click(x, y, MouseButtons.LEFT);
    expect(dashboard.rows()[dashboard.cursor()]).toMatchObject({ kind: "event", event: { id: "b" } });
    expect(opened).toEqual([dashboard.cursor()]);
    // It selects no word in the event's text, as OpenTUI does under a repeated click on text.
    expect(setup.renderer.getSelection()).toBeNull();
  } finally {
    await setup.dispose();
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
    await settle();
    dashboard.toggleSource("jenkins");
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("Every event is hidden. Click a provider's badge to show its events.");
    expect(frame).not.toContain("Nothing happened");
  } finally {
    await setup.dispose();
  }
});

test("in problems only without a problem, it says there is none and how to list every event", async () => {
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
  const [settings, setSettings] = createSignal({ enabled: true, windowDays: 7, mode: "problems only" } as const);
  const dashboard = createRoot(() =>
    useDashboard({
      app: () => ({ path: "/shop", name: "shop" }),
      active,
      settings,
      onSettingsChange: next => setSettings(next as never),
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
    await settle(setup);
    // No provider is hidden: its badge would hide one more, not show anything.
    expect(setup.captureCharFrame()).toContain("No problems in the last 7 days. p shows every event.");
    // A provider hidden too: the badge is the way back to its events.
    dashboard.toggleSource("jenkins");
    await settle(setup);
    expect(setup.captureCharFrame()).toContain("Every event is hidden. Click a provider's badge to show its events.");
    // A filter that matches nothing: Esc is the way back, whatever else hides them.
    dashboard.setFilter("deploy");
    await settle(setup);
    expect(setup.captureCharFrame()).toContain('No event matches "deploy". Esc clears the filter.');
  } finally {
    await setup.dispose();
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
    await settle();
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
    // Its branch is its badge, as in the graph (the accent: no graph here).
    expect(setup.captureSpans().lines[row]?.spans.find(span => span.text.includes("main"))?.bg).toEqual(
      RGBA.fromHex(theme.accent),
    );
    expect(fg("10:05")).toEqual(RGBA.fromHex(theme.dashboardBg));
    expect(fg("6 vulnerabilities")).toEqual(RGBA.fromHex(theme.dashboardBg));
    expect(fg("▲")).toEqual(RGBA.fromHex(theme.severityCritical));
    // And bold, as a selected row is in the graph and the provider views.
    const bold = (label: string, row: number) =>
      ((setup.captureSpans().lines[row]?.spans.find(span => span.text.includes(label))?.attributes ?? 0) &
        TextAttributes.BOLD) !==
      0;
    for (const label of ["e6209dd", "10:05", "6 vulnerabilities", "1 critical"]) expect(bold(label, row)).toBe(true);
    // A partial scan ends in Snyk's warning `?`.
    const partial =
      setup
        .captureCharFrame()
        .split("\n")
        .find(line => line.includes("1 vulnerability")) ?? "";
    expect(partial).toMatch(/scan · 1 vulnerability · 0 critical · 0 high · 1 medium · 0 low \?\s+e6209dd\b/);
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
    await setup.dispose();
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
    await settle(setup);
    // Each event row that redraws writes its time again.
    const redrawn = spyOn(dates, "formatClock");
    dashboard.select(5);
    await setup.renderOnce();
    expect(redrawn.mock.calls.length).toBeLessThan(10);
    redrawn.mockRestore();
  } finally {
    await setup.dispose();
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
  await settle(setup);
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
    finish: async () => {
      drawn.mockRestore();
      await setup.dispose();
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
    await d.finish();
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
    await d.finish();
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
    await d.finish();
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
    await settle(setup);
    return setup.captureCharFrame();
  };
  try {
    await settle(setup);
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
    await setup.dispose();
  }
});

test("an event's mark says what it means, its time the date and year", async () => {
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
    await settle(setup);
    return setup.captureCharFrame();
  };
  try {
    await settle(setup);
    expect(await hover("CI #812", "✗")).toContain("│ failed │");
    // Jenkins names a cancelled build as its legend does.
    expect(await hover("dev #6", "○")).toContain("│ aborted │");
    expect(await hover("CI #812", "10:59", 1)).toContain("│ 02. Mar 2026 10:59 │");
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
    await setup.dispose();
  }
});

test("what needs no one is calm: a passed, opened or cancelled event and a commit are muted, mark and text, until selected", async () => {
  const at = (minutes: number) => NOW - minutes * 60_000;
  const events: DashboardEvent[] = [
    { id: "f", app: "/shop", source: "github-actions", time: at(1), status: "fail", text: "CI #812 failed", sha: SHA },
    { id: "r", app: "/shop", source: "jenkins", time: at(2), status: "running", text: "dev #7 running", sha: SHA },
    { id: "p", app: "/shop", source: "github-actions", time: at(3), status: "pass", text: "CI #813 passed", sha: SHA },
    { id: "c", app: "/shop", source: "jenkins", time: at(4), status: "cancelled", text: "dev #6 aborted", sha: SHA },
    { id: "g", app: "/shop", source: "git", time: at(5), status: null, text: "fix(cart): round totals", sha: SHA },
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
  const themeState = createThemeState();
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={themeState}>
        <DashboardView dashboard={dashboard} now={() => NOW} />
      </ThemeContext.Provider>
    ),
    { width: 100, height: 12 },
  );
  const theme = themeState.theme();
  const fg = (row: string, text: string) => {
    const y = setup
      .captureCharFrame()
      .split("\n")
      .findIndex(line => line.includes(row));
    return setup.captureSpans().lines[y]?.spans.find(span => span.text.includes(text))?.fg;
  };
  try {
    await settle(setup);
    // A problem keeps its colours: its mark, and its text in the foreground (the failure is selected: the Dashboard's).
    expect(fg("dev #7 running", "●")).toEqual(RGBA.fromHex(theme.info));
    expect(fg("dev #7 running", "dev #7")).toEqual(RGBA.fromHex(theme.foreground));
    // The rest is muted, its mark too: the eye goes to what needs someone.
    expect(fg("CI #813 passed", "✓")).toEqual(RGBA.fromHex(theme.foregroundMuted));
    expect(fg("CI #813 passed", "CI #813")).toEqual(RGBA.fromHex(theme.foregroundMuted));
    expect(fg("dev #6 aborted", "dev #6")).toEqual(RGBA.fromHex(theme.foregroundMuted));
    expect(fg("round totals", "fix(cart)")).toEqual(RGBA.fromHex(theme.foregroundMuted));
    // Selected, a calm event takes its colours back, as its provider and branch take their badges.
    dashboard.move(2);
    await setup.flush();
    expect(fg("CI #813 passed", "✓")).toEqual(RGBA.fromHex(theme.success));
    expect(fg("CI #813 passed", "CI #813")).toEqual(RGBA.fromHex(theme.dashboardBg));
    expect(fg("round totals", "fix(cart)")).toEqual(RGBA.fromHex(theme.foregroundMuted));
  } finally {
    await setup.dispose();
  }
});

test("an event's provider badge says and does Show in: lighter under the mouse, a click selects the event and shows it", async () => {
  const events: DashboardEvent[] = [
    { id: "a", app: "/shop", source: "github-actions", time: NOW - 60_000, status: "fail", text: "CI #812", sha: SHA },
    { id: "b", app: "/shop", source: "jenkins", time: NOW - 120_000, status: "pass", text: "dev #6", sha: SHA },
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
  const shown: string[] = [];
  const themeState = createThemeState();
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={themeState}>
        <HoverTipHost>
          <DashboardView
            dashboard={dashboard}
            now={() => NOW}
            onShowIn={() => shown.push(dashboard.selected()?.id ?? "")}
          />
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 90, height: 16, useMouse: true, enableMouseMovement: true },
  );
  const theme = themeState.theme();
  const at = (row: string, text: string) => {
    const lines = setup.captureCharFrame().split("\n");
    const y = lines.findIndex(line => line.includes(row));
    return { x: (lines[y]?.indexOf(text) ?? 0) + 1, y };
  };
  const span = (y: number, text: string) => setup.captureSpans().lines[y]?.spans.find(each => each.text.includes(text));
  try {
    await settle(setup);
    // The selected row's badge: its colour 20% lighter under the mouse, and what a click does.
    const selected = at("CI #812", "GitHub");
    await setup.mockMouse.moveTo(selected.x, selected.y);
    await settle(setup);
    expect(span(selected.y, "GitHub")?.bg).toEqual(
      RGBA.fromHex(hoverFill(theme.githubActionsBg, { foreground: theme.foreground, background: theme.background })),
    );
    expect(setup.captureCharFrame()).toContain("click to show it in GitHub");
    // Another row's muted word turns brighter, as a muted badge's text does. (Off the first one: its tooltip covers it.)
    await setup.mockMouse.moveTo(0, 15);
    await settle(setup);
    expect(span(selected.y, "GitHub")?.bg).toEqual(RGBA.fromHex(theme.githubActionsBg));
    const other = at("dev #6", "Jenkins");
    await setup.mockMouse.moveTo(other.x, other.y);
    await settle(setup);
    expect(span(other.y, "Jenkins")?.fg).toEqual(RGBA.fromHex(theme.foreground));
    expect(setup.captureCharFrame()).toContain("click to show it in Jenkins");
    // A click selects that event and shows it in its provider, as `s` does: one click, not a double click.
    await setup.mockMouse.click(other.x, other.y);
    expect(dashboard.selected()?.id).toBe("b");
    expect(shown).toEqual(["b"]);
  } finally {
    await setup.dispose();
  }
});

test("an event's branch badge opens its Info: lighter under the mouse, saying so, whole there when cut", async () => {
  const events: DashboardEvent[] = [
    {
      id: "a",
      app: "/shop",
      source: "github-actions",
      time: NOW - 60_000,
      status: "fail",
      text: "CI #812",
      sha: SHA,
      branch: "main",
    },
    {
      id: "b",
      app: "/shop",
      source: "jenkins",
      time: NOW - 120_000,
      status: "pass",
      text: "dev #6",
      sha: SHA,
      branch: "feature/payments-retry-with-a-really-long-branch-name",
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
  const opened: string[] = [];
  const themeState = createThemeState();
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={themeState}>
        <HoverTipHost>
          <DashboardView
            dashboard={dashboard}
            now={() => NOW}
            onBranchClick={() => opened.push(dashboard.selected()?.id ?? "")}
          />
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 100, height: 16, useMouse: true, enableMouseMovement: true },
  );
  const theme = themeState.theme();
  const at = (row: string, text: string) => {
    const lines = setup.captureCharFrame().split("\n");
    const y = lines.findIndex(line => line.includes(row));
    return { x: (lines[y]?.indexOf(text) ?? 0) + 1, y };
  };
  const span = (y: number, text: string) => setup.captureSpans().lines[y]?.spans.find(each => each.text.includes(text));
  try {
    await settle(setup);
    const main = at("CI #812", "main");
    await setup.mockMouse.moveTo(main.x, main.y);
    await settle(setup);
    expect(span(main.y, "main")?.bg).toEqual(
      RGBA.fromHex(hoverFill(theme.accent, { foreground: theme.foreground, background: theme.background })),
    );
    expect(setup.captureCharFrame()).toContain("click to open the Info tab");
    await setup.mockMouse.moveTo(0, 15);
    await settle(setup);
    // A cut one is whole in its tooltip, above what a click does; a muted one turns brighter.
    const cut = at("dev #6", "feature/");
    await setup.mockMouse.moveTo(cut.x, cut.y);
    await settle(setup);
    expect(span(cut.y, "feature/")?.fg).toEqual(RGBA.fromHex(theme.foreground));
    expect(setup.captureCharFrame()).toContain("feature/payments-retry-with-a-really-long-branch-name");
    expect(setup.captureCharFrame()).toContain("click to open the Info tab");
    await setup.mockMouse.click(cut.x, cut.y);
    expect(dashboard.selected()?.id).toBe("b");
    expect(opened).toEqual(["b"]);
  } finally {
    await setup.dispose();
  }
});

test("only the badge itself reacts: the rest of the Provider and Branch columns is the row's, as everywhere else", async () => {
  const events: DashboardEvent[] = [
    {
      id: "a",
      app: "/shop",
      source: "github-actions",
      time: NOW - 60_000,
      status: "fail",
      text: "CI #812",
      sha: SHA,
      branch: "feature/a-long-branch",
    },
    {
      id: "b",
      app: "/shop",
      source: "git",
      time: NOW - 120_000,
      status: null,
      text: "fix: totals",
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
  const shown: string[] = [];
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <HoverTipHost>
          <DashboardView
            dashboard={dashboard}
            now={() => NOW}
            onShowIn={() => shown.push("show")}
            onBranchClick={() => shown.push("info")}
          />
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 100, height: 16, useMouse: true, enableMouseMovement: true },
  );
  try {
    await settle(setup);
    const lines = setup.captureCharFrame().split("\n");
    const y = lines.findIndex(line => line.includes("fix: totals"));
    // Past ` Git ` and past ` main `, still in their columns (sized for GitHub and the long branch).
    const afterGit = (lines[y]?.indexOf("Git ") ?? 0) + 5;
    const afterMain = (lines[y]?.indexOf("main ") ?? 0) + 7;
    expect(lines[y]?.slice(afterGit, afterGit + 1)).toBe(" ");
    expect(lines[y]?.slice(afterMain, afterMain + 1)).toBe(" ");
    for (const x of [afterGit, afterMain]) {
      await setup.mockMouse.moveTo(x, y);
      await settle(setup);
      expect(setup.captureCharFrame()).not.toContain("click to");
      // A click there selects the row, as a click on its text does: no Show in, no Info.
      await setup.mockMouse.click(x, y);
      expect(dashboard.selected()?.id).toBe("b");
      expect(shown).toEqual([]);
      await setup.mockMouse.moveTo(0, 15);
      dashboard.move(-1);
      await settle(setup);
    }
  } finally {
    await setup.dispose();
  }
});

test("an event its provider calls too old to trust (an old scan) shows its time in the warning colour, and why under the mouse", async () => {
  const events: DashboardEvent[] = ["old", "new"].map((id, index) => ({
    id,
    app: "/shop",
    source: "snyk",
    time: NOW - (index === 0 ? 3 : 1) * 3_600_000,
    status: "pass",
    text: `scan ${id}`,
    sha: SHA,
  }));
  const [active] = createSignal(true);
  const dashboard = createRoot(() =>
    useDashboard({ app: () => ({ path: "/shop", name: "shop" }), active, now: () => NOW, load: async () => events }),
  );
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <HoverTipHost>
          <DashboardView
            dashboard={dashboard}
            now={() => NOW}
            staleEventTip={(event, now) =>
              event.id === "old" && now === NOW
                ? {
                    text: "Scanned long ago\n\nRescan commit.",
                    marked: { part: "long ago", color: theme => theme.warning },
                  }
                : null
            }
          />
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 90, height: 12, useMouse: true, enableMouseMovement: true },
  );
  const theme = createThemeState().theme();
  const time = (text: string) => {
    const lines = setup.captureCharFrame().split("\n");
    const row = lines.findIndex(line => line.includes(text));
    const clock = lines[row]?.trimEnd().split(" ").at(-1) ?? "";
    return { row, x: lines[row]?.lastIndexOf(clock) ?? 0, clock };
  };
  try {
    await settle(setup);
    const old = time("scan old");
    const recent = time("scan new");
    const fg = (at: { row: number; clock: string }) =>
      setup.captureSpans().lines[at.row]?.spans.find(span => span.text.includes(at.clock))?.fg;
    expect(fg(old)).toEqual(RGBA.fromHex(theme.warning));
    expect(fg(recent)).not.toEqual(RGBA.fromHex(theme.warning));
    await setup.mockMouse.moveTo(old.x + 1, old.row);
    await settle(setup);
    // Its own tooltip, a blank line between its parts, the age in the warning colour as on the row.
    const frame = setup.captureCharFrame().split("\n");
    const tip = frame.findIndex(line => line.includes("Scanned long ago"));
    expect(frame[tip + 1]).toMatch(/│\s+│/);
    expect(frame[tip + 2]).toContain("Rescan commit.");
    const span = setup.captureSpans().lines[tip]?.spans.find(each => each.text.includes("long ago"));
    expect(span?.text).toBe("long ago");
    expect(span?.fg).toEqual(RGBA.fromHex(theme.warning));
  } finally {
    await setup.dispose();
  }
});
