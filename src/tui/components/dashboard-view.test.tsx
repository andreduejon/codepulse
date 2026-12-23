import { expect, spyOn, test } from "bun:test";
import { TextAttributes } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { createRoot, createSignal } from "solid-js";
import type { DashboardEvent, DashboardSeen } from "../../core/dashboard/events";
import type { DashboardSettings } from "../../core/dashboard-settings";
import { testRender } from "../../testing/render";
import { rgba, screenHelpers, withSetup } from "../../testing/ui-harness";
import { eventually, settle, waitForFrame } from "../../testing/wait";
import { createThemeState, ThemeContext } from "../context/theme";
import { useDashboard } from "../dashboard/use-dashboard";
import { getColorForColumn } from "../graph/render";
import * as dates from "../utils/date";
import { hoverFill } from "../utils/hover-fill";
import { DashboardView, seenLabel, seenLine } from "./dashboard-view";
import { HoverTipHost } from "./hover-tip";

const NOW = new Date(2026, 2, 2, 11, 0).getTime();
const SHA = "e6209dd7a1b2c3d4e5f60718293a4b5c6d7e8f90";
const ev = (overrides: Partial<DashboardEvent> & Pick<DashboardEvent, "id" | "source" | "text">): DashboardEvent => ({
  app: "/shop",
  time: NOW - 60_000,
  status: null,
  sha: SHA,
  ...overrides,
});

async function mountDashboard(
  eventsOrLoader: DashboardEvent[] | (() => DashboardEvent[]),
  opts: {
    width?: number;
    height?: number;
    mouse?: boolean;
    tips?: boolean;
    settings?: DashboardSettings;
    now?: () => number;
    seen?: DashboardSeen;
    props?: Omit<Parameters<typeof DashboardView>[0], "dashboard" | "now">;
  } = {},
) {
  const [active] = createSignal(true);
  const initialSettings = opts.settings;
  const [settings, setSettings] = createSignal(initialSettings);
  const now = opts.now ?? (() => NOW);
  const load = async (app: string) => {
    const list = typeof eventsOrLoader === "function" ? eventsOrLoader() : eventsOrLoader;
    return list.filter(event => event.app === app);
  };
  const dashboard = createRoot(() =>
    useDashboard({
      app: () => ({ path: "/shop", name: "shop" }),
      active,
      ...(initialSettings
        ? { settings: () => settings() ?? initialSettings, onSettingsChange: next => setSettings(next) }
        : {}),
      now,
      load,
      ...(opts.seen ? { seen: () => opts.seen ?? null } : {}),
    }),
  );
  const themeState = createThemeState();
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={themeState}>
        {opts.tips ? (
          <HoverTipHost>
            <DashboardView dashboard={dashboard} now={now} {...opts.props} />
          </HoverTipHost>
        ) : (
          <DashboardView dashboard={dashboard} now={now} {...opts.props} />
        )}
      </ThemeContext.Provider>
    ),
    {
      width: opts.width ?? 100,
      height: opts.height ?? 16,
      ...(opts.mouse ? { useMouse: true, enableMouseMovement: true } : {}),
    },
  );
  const screen = screenHelpers(setup);
  await settle(setup);
  const spanAt = (row: string | number, label: string) => {
    const y = typeof row === "number" ? row : screen.lineIndex(row);
    return setup.captureSpans().lines[y]?.spans.find(each => each.text.includes(label));
  };
  const at = (row: string, text: string, dx = 1) => {
    const y = screen.lineIndex(row);
    return { x: (screen.rows()[y]?.indexOf(text) ?? 0) + dx, y };
  };
  return { ...setup, ...screen, dashboard, theme: themeState.theme(), spanAt, at };
}

test("a row reads Provider, Branch, Event, Commit and Time; a day starts with its date; a click selects, like the graph's", async () => {
  const opened: number[] = [];
  const events: DashboardEvent[] = [
    ev({
      id: "a",
      source: "github-actions",
      time: new Date(2026, 2, 2, 10, 52).getTime(),
      status: "fail",
      text: "CI #812 failed",
      branch: "feature/payments-retry-with-a-really-long-branch-name",
    }),
    ev({
      id: "b",
      source: "git",
      time: new Date(2026, 2, 2, 10, 12).getTime(),
      text: "fix(cart): round totals",
      branch: "main",
    }),
    ev({
      id: "c",
      source: "snyk",
      time: new Date(2026, 2, 2, 10, 5).getTime(),
      status: "pass",
      text: "scan · 0 vulnerabilities · 0 critical · 0 high · 0 medium · 0 low",
      counts: { critical: 0, high: 0, medium: 0, low: 0 },
    }),
  ];
  let dashRef!: ReturnType<typeof useDashboard>;
  await withSetup(
    await mountDashboard(events, {
      // Wide enough for an event on one row beside a long branch.
      width: 110,
      mouse: true,
      props: { onRowOpen: () => opened.push(dashRef.cursor()), branchLane: name => (name === "main" ? 2 : null) },
    }),
    async d => {
      dashRef = d.dashboard;
      expect(d.rows().some(line => /Provider\s+Branch\s+Event\s+Commit\s+Time/.test(line))).toBe(true);
      expect(d.rows().some(line => /\bGraph\b|█/.test(line))).toBe(false);
      const day = d.line("Today");
      const event = d.line("CI #812");
      expect(day).toMatch(/^\s*─+ Today · Mon, 2 Mar ─{20,}$/);
      expect(day.indexOf("Today")).toBe(event.indexOf("✗"));
      expect(event).toMatch(/^\s*GitHub\s+feature\/payments-re…\s+✗ CI #812 failed\s+e6209dd\s+10:52\s*$/);
      const commit = d.line("round totals");
      expect(commit).toMatch(/^\s*Git\s+main\s+fix\(cart\): round totals\s+e6209dd\s+10:12\s*$/);
      expect(commit.indexOf("main")).toBe(event.indexOf("feature/"));
      expect(commit.indexOf("fix(cart)")).toBe(event.indexOf("✗"));
      const scan = d.line("scan ·");
      expect(scan).toMatch(/^\s*Snyk\s+scan · 0 vulnerabilities · 0 critical.*…\s+e6209dd\s+10:05\s*$/);
      expect(scan.indexOf("10:05")).toBe(event.indexOf("10:52"));
      expect(d.spanAt("CI #812", "GitHub")?.bg).toEqual(rgba(d.theme.githubActionsBg));
      expect(d.spanAt("CI #812", "GitHub")?.fg).toEqual(rgba(d.theme.githubActionsFg));
      expect(d.spanAt("round totals", "Git ")?.fg).toEqual(rgba(d.theme.foregroundMuted));
      for (const fill of [d.theme.gitBg, d.theme.backgroundElementActive])
        expect(d.spanAt("round totals", "Git ")?.bg).not.toEqual(rgba(fill));
      expect(d.spanAt("CI #812", "feature/")?.bg).toEqual(rgba(d.theme.accent));
      expect(d.spanAt("CI #812", "feature/")?.fg).toEqual(rgba(d.theme.background));
      expect(d.spanAt("round totals", "main")?.fg).toEqual(rgba(d.theme.foregroundMuted));
      for (const fill of [getColorForColumn(2, d.theme.graphColors), d.theme.backgroundElementActive])
        expect(d.spanAt("round totals", "main")?.bg).not.toEqual(rgba(fill));
      const y = d.lineIndex("round totals");
      const x = event.indexOf("CI #812");
      await d.mockMouse.click(x, d.lineIndex("CI #812"), MouseButtons.LEFT);
      await d.mockMouse.click(x, y, MouseButtons.LEFT);
      expect(d.dashboard.rows()[d.dashboard.cursor()]).toMatchObject({ kind: "event", event: { id: "b" } });
      await d.flush();
      expect(d.spanAt(y, "main")?.bg).toEqual(rgba(getColorForColumn(2, d.theme.graphColors)));
      expect(opened).toEqual([]);
      await d.mockMouse.click(x, y, MouseButtons.LEFT);
      expect(d.dashboard.rows()[d.dashboard.cursor()]).toMatchObject({ kind: "event", event: { id: "b" } });
      expect(opened).toEqual([d.dashboard.cursor()]);
      expect(d.renderer.getSelection()).toBeNull();
    },
  );
});

test("with under 50 columns for an event on one row, its branch and commit go on a second row under it", async () => {
  const opened: string[] = [];
  let dashRef!: ReturnType<typeof useDashboard>;
  const long = "Deploy to shop-prod with a long workflow name #77 passed";
  await withSetup(
    await mountDashboard(
      [
        ev({ id: "a", source: "github-actions", status: "pass", text: long, branch: "feature/pay-retry" }),
        ev({ id: "b", source: "git", time: NOW - 120_000, text: "fix(cart): round totals" }),
      ],
      {
        width: 80,
        mouse: true,
        props: { onBranchClick: () => opened.push(dashRef.selected()?.id ?? "") },
      },
    ),
    async d => {
      dashRef = d.dashboard;
      expect(d.rows().some(line => /^\s*Provider\s+Event\s+Time\s*$/.test(line))).toBe(true);
      const event = d.line("Deploy to");
      expect(event).toMatch(/^\s*GitHub\s+✓ Deploy to shop-prod with a long workflow name #77 passed\s+10:59\s*$/);
      const under = d.rows()[d.lineIndex("Deploy to") + 1] ?? "";
      expect(under).toMatch(/^\s+feature\/pay-retry {2}e6209dd\s*$/);
      expect(under.indexOf("feature/")).toBe(event.indexOf("✓"));
      expect(d.line("Today").indexOf("Today")).toBe(event.indexOf("✓"));
      // Without a branch, the commit starts where the event's text does.
      const commit = d.rows()[d.lineIndex("round totals") + 1] ?? "";
      expect(commit.indexOf("e6209dd")).toBe(d.line("round totals").indexOf("fix(cart)"));
      // A click on either row selects its event; the branch badge on the second opens its Info.
      await d.mockMouse.click(40, d.lineIndex("round totals") + 1);
      expect(d.dashboard.selected()?.id).toBe("b");
      await d.mockMouse.click(under.indexOf("feature/") + 1, d.lineIndex("Deploy to") + 1);
      expect(d.dashboard.selected()?.id).toBe("a");
      expect(opened).toEqual(["a"]);
    },
  );
});

test("on two rows a long list still scrolls the cursor in, a page or the whole way", async () => {
  await withSetup(await mountDashboard(commitEvents(300), { width: 80, height: 20 }), async d => {
    const under = (text: string) => d.rows()[d.lineIndex(text) + 1] ?? "";
    expect(under("commit 0 ")).toMatch(/^\s+main {2}e6209dd\s*$/);
    d.dashboard.move(10);
    await eventually(async () => {
      await settle(d);
      expect(d.frame()).toContain("commit 10 ");
    });
    d.dashboard.moveToEnd("last");
    await eventually(async () => {
      await settle(d);
      expect(under("commit 299")).toMatch(/main {2}e6209dd/);
    });
    expect(d.frame()).not.toContain("commit 10 ");
  });
});

test("with every provider that has events hidden, it says how to show them again", async () => {
  await withSetup(
    await mountDashboard(
      [
        ev({
          id: "a",
          source: "jenkins",
          time: new Date(2026, 2, 2, 10, 52).getTime(),
          status: "pass",
          text: "main #42 passed",
        }),
      ],
      { height: 12 },
    ),
    async d => {
      d.dashboard.toggleSource("jenkins");
      await d.renderOnce();
      expect(d.frame()).toContain("Every event is hidden. Click a provider's badge to show its events.");
      expect(d.frame()).not.toContain("Nothing happened");
    },
  );
});

test("in problems only without a problem, it says there is none and how to list every event", async () => {
  await withSetup(
    await mountDashboard(
      [
        ev({
          id: "a",
          source: "jenkins",
          time: new Date(2026, 2, 2, 10, 52).getTime(),
          status: "pass",
          text: "main #42 passed",
        }),
      ],
      { height: 12, settings: { enabled: true, windowDays: 7, mode: "problems only" } },
    ),
    async d => {
      expect(d.frame()).toContain("No problems in the last 7 days. p shows every event.");
      d.dashboard.toggleSource("jenkins");
      await settle(d);
      expect(d.frame()).toContain("Every event is hidden. Click a provider's badge to show its events.");
      d.dashboard.setFilter("deploy");
      await settle(d);
      expect(d.frame()).toContain('No event matches "deploy". Esc clears the filter.');
    },
  );
});

test("a scan's counts each take their severity's color, and a severity without findings is muted", async () => {
  const scan = ev({
    id: "scan",
    source: "snyk",
    time: new Date(2026, 2, 2, 10, 5).getTime(),
    status: "fail",
    severity: "critical",
    counts: { critical: 1, high: 3, medium: 0, low: 2 },
    text: "scan · 6 vulnerabilities · 1 critical · 3 high · 0 medium · 2 low",
    branch: "main",
  });
  await withSetup(
    await mountDashboard(
      [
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
      { width: 120, height: 10 },
    ),
    async d => {
      await d.flush();
      const row = d.lineIndex("6 vulnerabilities");
      expect(d.rows()[row]).toContain("▲ scan · 6 vulnerabilities · 1 critical · 3 high · 0 medium · 2 low");
      for (const [label, color] of [
        ["1 critical", d.theme.severityCritical],
        ["3 high", d.theme.severityHigh],
        ["0 medium", d.theme.foregroundMuted],
        ["2 low", d.theme.severityLow],
        ["e6209dd", d.theme.dashboardBg],
        ["10:05", d.theme.dashboardBg],
        ["6 vulnerabilities", d.theme.dashboardBg],
        ["▲", d.theme.severityCritical],
      ])
        expect(d.spanAt(row, label)?.fg).toEqual(rgba(color));
      expect(d.spanAt(row, "main")?.bg).toEqual(rgba(d.theme.accent));
      const bold = (label: string, r: number) => ((d.spanAt(r, label)?.attributes ?? 0) & TextAttributes.BOLD) !== 0;
      for (const label of ["e6209dd", "10:05", "6 vulnerabilities", "1 critical"]) expect(bold(label, row)).toBe(true);
      const partialRow = d.lineIndex("1 vulnerability");
      expect(d.rows()[partialRow]).toMatch(
        /scan · 1 vulnerability · 0 critical · 0 high · 1 medium · 0 low \?\s+e6209dd\b/,
      );
      expect(d.spanAt(partialRow, "e6209dd")?.fg).toEqual(rgba(d.theme.foregroundMuted));
      expect(d.spanAt(partialRow, "1 vulnerability")?.fg).toEqual(rgba(d.theme.foreground));
      expect(bold("e6209dd", partialRow)).toBe(false);
      expect(bold("1 vulnerability", partialRow)).toBe(false);
      expect(d.captureSpans().lines[partialRow]?.spans.find(s => s.text.trim() === "?")?.fg).toEqual(
        rgba(d.theme.warning),
      );
      d.dashboard.move(1);
      await d.flush();
      expect(bold("1 vulnerability", partialRow)).toBe(true);
      expect(bold("6 vulnerabilities", row)).toBe(false);
    },
  );
});

const commitEvents = (count: number) => {
  const time = new Date(2026, 2, 2, 10, 0).getTime();
  return Array.from({ length: count }, (_, i) =>
    ev({ id: `e${i}`, source: "git", time: time - i * 1_000, text: `commit ${i}`, branch: "main" }),
  );
};

test("moving the cursor redraws the two rows it leaves and reaches, not every row", async () => {
  await withSetup(await mountDashboard(commitEvents(200), { height: 30 }), async d => {
    const redrawn = spyOn(dates, "formatClock");
    try {
      d.dashboard.select(5);
      await d.renderOnce();
      expect(redrawn.mock.calls.length).toBeLessThan(10);
    } finally {
      redrawn.mockRestore();
    }
  });
});

async function longDashboard(height: number) {
  let events = commitEvents(1000);
  let clock = NOW;
  const drawn = spyOn(dates, "formatClock");
  const d = await mountDashboard(() => events.map(e => ({ ...e })), { height, now: () => clock });
  return {
    ...d,
    drawn,
    setClock: (t: number) => (clock = t),
    change: (next: DashboardEvent[]) => (events = next),
    events: () => events,
    dispose: async () => {
      drawn.mockRestore();
      await d.dispose();
    },
  };
}

test("a long list mounts only the rows near the screen; the cursor scrolls the others in", async () => {
  await withSetup(await longDashboard(30), async d => {
    expect(d.drawn.mock.calls.length).toBeGreaterThan(0);
    expect(d.drawn.mock.calls.length).toBeLessThan(200);
    d.dashboard.select(d.dashboard.rows().findIndex(row => row.kind === "event" && row.event.text === "commit 900"));
    for (let frame = 0; frame < 5; frame++) await d.renderOnce();
    expect(d.frame()).toContain("commit 900");
    expect(d.frame()).not.toContain("commit 10 ");
  });
});

test("a reload with the same events keeps every row; a changed event redraws its own row only", async () => {
  await withSetup(await longDashboard(30), async d => {
    d.drawn.mockClear();
    await d.dashboard.reload();
    await d.renderOnce();
    expect(d.drawn.mock.calls.length).toBe(0);
    d.change(d.events().map(event => (event.id === "e3" ? { ...event, text: "commit 3, amended" } : event)));
    await d.dashboard.reload();
    await d.renderOnce();
    expect(d.drawn.mock.calls.length).toBe(1);
    expect(d.frame()).toContain("commit 3, amended");
  });
});

test("a reload after midnight names the days again: yesterday's events are no longer under Today", async () => {
  await withSetup(await longDashboard(30), async d => {
    expect(d.frame()).toContain("Today");
    d.setClock(new Date(2026, 2, 3, 0, 5).getTime());
    await d.dashboard.reload();
    await d.renderOnce();
    expect(d.frame()).toContain("Yesterday");
    expect(d.frame()).not.toContain("Today");
  });
});

test("an event's cut branch and text show whole under the mouse; what fits has no tooltip", async () => {
  const BRANCH = "feature/payments-retry-with-a-really-long-branch-name";
  const TEXT = "deploy of payments-api to the staging cluster finished after a rollout";
  await withSetup(
    await mountDashboard(
      [
        ev({ id: "a", source: "github-actions", status: "pass", text: TEXT, branch: BRANCH }),
        ev({ id: "b", source: "git", time: NOW - 120_000, text: "short", branch: "main" }),
      ],
      { width: 90, mouse: true, tips: true },
    ),
    async d => {
      const hover = async (
        target: string | { x: number; y: number },
        shows?: string | ((frame: string) => boolean),
      ) => {
        const p = typeof target === "string" ? d.point(target) : target;
        await d.mockMouse.moveTo(p.x, p.y);
        // Its tooltip shows (or the last one goes): on a slow runner a frame later.
        if (shows) await waitForFrame(d, shows);
        await settle(d);
        return d.frame();
      };
      const shortPt = d.point("short");
      expect(d.frame()).not.toContain(TEXT);
      expect(d.line("deploy of")).toMatch(/✓ deploy of payments-api to the[^.]*…/);
      expect(d.line("deploy of")).not.toContain("...");
      await hover("feature/", `│ ${BRANCH} │`);
      const shown = await hover("deploy of", frame => /│ a rollout +│/.test(frame));
      expect(shown).toMatch(/│ deploy of payments-api to the staging cluster finished after +│/);
      expect(shown).toMatch(/│ a rollout +│/);
      await hover(shortPt, frame => !frame.includes("│ deploy"));
      expect(await hover(shortPt)).not.toContain("│ short │");
    },
  );
});

test("an event's mark says what it means, its time the date and year", async () => {
  await withSetup(
    await mountDashboard(
      [
        ev({ id: "a", source: "github-actions", status: "fail", text: "CI #812" }),
        ev({ id: "b", source: "jenkins", time: NOW - 120_000, status: "cancelled", text: "dev #6" }),
      ],
      { width: 90, mouse: true, tips: true },
    ),
    async d => {
      const hover = async (row: string, text: string, dx: number, shows: string) => {
        await d.mockMouse.moveTo(0, 15);
        await d.renderOnce();
        const p = d.at(row, text, dx);
        await d.mockMouse.moveTo(p.x, p.y);
        // Its tooltip: on a slow runner a frame later.
        await waitForFrame(d, shows);
      };
      await hover("CI #812", "✗", 0, "│ failed │");
      await hover("dev #6", "○", 0, "│ aborted │");
      await hover("CI #812", "10:59", 1, "│ 02. Mar 2026 10:59 │");
      const p = d.at("CI #812", "10:59", 1);
      await hover("CI #812", "10:59", 1, "02. Mar 2026 10:59");
      await d.mockMouse.click(p.x, p.y);
      await d.mockMouse.click(p.x, p.y);
      await waitForFrame(d, frame => !frame.includes("02. Mar 2026 10:59"));
    },
  );
});

test("a fixed scan is calm, its counts muted, but out of date keeps the warning colour", async () => {
  const at = (m: number) => NOW - m * 60_000;
  const scan = (id: string, minute: number, medium: number, sha: string) =>
    ev({
      id,
      source: "snyk",
      time: at(minute),
      status: medium > 0 ? "fail" : "pass",
      subject: "scan",
      branch: "main",
      sha,
      counts: { critical: 0, high: 0, medium, low: 0 },
      text: `scan · ${medium} vulnerabilities · 0 critical · 0 high · ${medium} medium · 0 low`,
      // The one with findings out of date a day ago: the clean one, fresh, fixed it.
      staleAt: medium > 0 ? at(24 * 60) : NOW + 24 * 60 * 60_000,
    });
  await withSetup(
    await mountDashboard([scan("clean", 1, 0, "b".repeat(40)), scan("found", 5, 2, "a".repeat(40))], {
      width: 160,
      height: 10,
    }),
    async d => {
      await d.flush();
      const row = d.lineIndex("2 vulnerabilities");
      // A medium count takes the warning colour in most themes: muted all the same on a fixed scan.
      expect(d.spanAt(row, "2 medium")?.fg).toEqual(rgba(d.theme.foregroundMuted));
      expect(d.spanAt(row, "out of date")?.fg).toEqual(rgba(d.theme.warning));
    },
  );
});

test("what needs no one is calm: a passed, opened or cancelled event and a commit are muted, mark and text, until selected", async () => {
  const at = (m: number) => NOW - m * 60_000;
  await withSetup(
    await mountDashboard(
      [
        ev({ id: "f", source: "github-actions", time: at(1), status: "fail", text: "CI #812 failed" }),
        ev({ id: "r", source: "jenkins", time: at(2), status: "running", text: "dev #7 running" }),
        ev({ id: "p", source: "github-actions", time: at(3), status: "pass", text: "CI #813 passed" }),
        ev({ id: "c", source: "jenkins", time: at(4), status: "cancelled", text: "dev #6 aborted" }),
        ev({ id: "g", source: "git", time: at(5), text: "fix(cart): round totals" }),
      ],
      { height: 12 },
    ),
    async d => {
      expect(d.spanAt("dev #7 running", "●")?.fg).toEqual(rgba(d.theme.info));
      expect(d.spanAt("dev #7 running", "dev #7")?.fg).toEqual(rgba(d.theme.foreground));
      for (const [row, label] of [
        ["CI #813 passed", "✓"],
        ["CI #813 passed", "CI #813"],
        ["dev #6 aborted", "dev #6"],
        ["round totals", "fix(cart)"],
      ])
        expect(d.spanAt(row, label)?.fg).toEqual(rgba(d.theme.foregroundMuted));
      d.dashboard.move(2);
      await d.flush();
      expect(d.spanAt("CI #813 passed", "✓")?.fg).toEqual(rgba(d.theme.success));
      expect(d.spanAt("CI #813 passed", "CI #813")?.fg).toEqual(rgba(d.theme.dashboardBg));
      expect(d.spanAt("round totals", "fix(cart)")?.fg).toEqual(rgba(d.theme.foregroundMuted));
    },
  );
});

test("an event's provider badge says and does Show in: lighter under the mouse, a click selects the event and shows it", async () => {
  const shown: string[] = [];
  let dashRef!: ReturnType<typeof useDashboard>;
  await withSetup(
    await mountDashboard(
      [
        ev({ id: "a", source: "github-actions", status: "fail", text: "CI #812" }),
        ev({ id: "b", source: "jenkins", time: NOW - 120_000, status: "pass", text: "dev #6" }),
      ],
      { width: 90, mouse: true, tips: true, props: { onShowIn: () => shown.push(dashRef.selected()?.id ?? "") } },
    ),
    async d => {
      dashRef = d.dashboard;
      const selected = d.at("CI #812", "GitHub");
      await d.mockMouse.moveTo(selected.x, selected.y);
      // The hover shows, and clears once the mouse is gone: on a slow runner a frame later.
      await eventually(async () => {
        await settle(d);
        expect(d.spanAt(selected.y, "GitHub")?.bg).toEqual(
          rgba(hoverFill(d.theme.githubActionsBg, { foreground: d.theme.foreground, background: d.theme.background })),
        );
      });
      expect(d.frame()).toContain("click to show it in GitHub");
      await d.mockMouse.moveTo(0, 15);
      await eventually(async () => {
        await settle(d);
        expect(d.spanAt(selected.y, "GitHub")?.bg).toEqual(rgba(d.theme.githubActionsBg));
      });
      const other = d.at("dev #6", "Jenkins");
      await d.mockMouse.moveTo(other.x, other.y);
      await eventually(async () => {
        await settle(d);
        expect(d.spanAt(other.y, "Jenkins")?.fg).toEqual(rgba(d.theme.foreground));
      });
      expect(d.frame()).toContain("click to show it in Jenkins");
      await d.mockMouse.click(other.x, other.y);
      expect(d.dashboard.selected()?.id).toBe("b");
      expect(shown).toEqual(["b"]);
    },
  );
});

test("an event's branch badge opens its Info: lighter under the mouse, saying so, whole there when cut", async () => {
  const opened: string[] = [];
  let dashRef!: ReturnType<typeof useDashboard>;
  await withSetup(
    await mountDashboard(
      [
        ev({ id: "a", source: "github-actions", status: "fail", text: "CI #812", branch: "main" }),
        ev({
          id: "b",
          source: "jenkins",
          time: NOW - 120_000,
          status: "pass",
          text: "dev #6",
          branch: "feature/payments-retry-with-a-really-long-branch-name",
        }),
      ],
      {
        width: 110,
        mouse: true,
        tips: true,
        props: { onBranchClick: () => opened.push(dashRef.selected()?.id ?? "") },
      },
    ),
    async d => {
      dashRef = d.dashboard;
      const main = d.at("CI #812", "main");
      await d.mockMouse.moveTo(main.x, main.y);
      await eventually(async () => {
        await settle(d);
        expect(d.spanAt(main.y, "main")?.bg).toEqual(
          rgba(hoverFill(d.theme.accent, { foreground: d.theme.foreground, background: d.theme.background })),
        );
      });
      expect(d.frame()).toContain("click to open the Info tab");
      await d.mockMouse.moveTo(0, 15);
      await settle(d);
      const cut = d.at("dev #6", "feature/");
      await d.mockMouse.moveTo(cut.x, cut.y);
      await eventually(async () => {
        await settle(d);
        expect(d.spanAt(cut.y, "feature/")?.fg).toEqual(rgba(d.theme.foreground));
      });
      expect(d.frame()).toContain("feature/payments-retry-with-a-really-long-branch-name");
      expect(d.frame()).toContain("click to open the Info tab");
      await d.mockMouse.click(cut.x, cut.y);
      expect(d.dashboard.selected()?.id).toBe("b");
      expect(opened).toEqual(["b"]);
    },
  );
});

test("only the badge itself reacts: the rest of the Provider and Branch columns is the row's, as everywhere else", async () => {
  const shown: string[] = [];
  await withSetup(
    await mountDashboard(
      [
        ev({ id: "a", source: "github-actions", status: "fail", text: "CI #812", branch: "feature/a-long-branch" }),
        ev({ id: "b", source: "git", time: NOW - 120_000, text: "fix: totals", branch: "main" }),
      ],
      {
        mouse: true,
        tips: true,
        props: { onShowIn: () => shown.push("show"), onBranchClick: () => shown.push("info") },
      },
    ),
    async d => {
      const y = d.lineIndex("fix: totals");
      const afterGit = (d.rows()[y]?.indexOf("Git ") ?? 0) + 5;
      const afterMain = (d.rows()[y]?.indexOf("main ") ?? 0) + 7;
      expect(d.rows()[y]?.slice(afterGit, afterGit + 1)).toBe(" ");
      expect(d.rows()[y]?.slice(afterMain, afterMain + 1)).toBe(" ");
      for (const x of [afterGit, afterMain]) {
        await d.mockMouse.moveTo(x, y);
        await settle(d);
        expect(d.frame()).not.toContain("click to");
        await d.mockMouse.click(x, y);
        expect(d.dashboard.selected()?.id).toBe("b");
        expect(shown).toEqual([]);
        await d.mockMouse.moveTo(0, 15);
        d.dashboard.move(-1);
        await settle(d);
      }
    },
  );
});

test("an event its provider calls too old to trust (an old scan) shows its time in the warning colour, and why under the mouse", async () => {
  await withSetup(
    await mountDashboard(
      ["old", "new"].map((id, i) =>
        ev({ id, source: "snyk", time: NOW - (i === 0 ? 3 : 1) * 3_600_000, status: "pass", text: `scan ${id}` }),
      ),
      {
        width: 90,
        height: 12,
        mouse: true,
        tips: true,
        props: {
          staleEventTip: (event, now) =>
            event.id === "old" && now === NOW
              ? { text: "Scanned long ago\n\nRescan commit.", marked: { part: "long ago", color: t => t.warning } }
              : null,
        },
      },
    ),
    async d => {
      const time = (text: string) => {
        const row = d.lineIndex(text);
        const clock = d.rows()[row]?.trimEnd().split(" ").at(-1) ?? "";
        return { row, x: d.rows()[row]?.lastIndexOf(clock) ?? 0, clock };
      };
      const old = time("scan old");
      const recent = time("scan new");
      expect(d.spanAt(old.row, old.clock)?.fg).toEqual(rgba(d.theme.warning));
      expect(d.spanAt(recent.row, recent.clock)?.fg).not.toEqual(rgba(d.theme.warning));
      await d.mockMouse.moveTo(old.x + 1, old.row);
      // Its tooltip: on a slow runner a frame later.
      await waitForFrame(d, "Scanned long ago");
      await settle(d);
      const tip = d.lineIndex("Scanned long ago");
      expect(d.rows()[tip + 1]).toMatch(/│\s+│/);
      expect(d.rows()[tip + 2]).toContain("Rescan commit.");
      const span = d.spanAt(tip, "long ago");
      expect(span?.text).toBe("long ago");
      expect(span?.fg).toEqual(rgba(d.theme.warning));
    },
  );
});

test("a partial scan's ? says what it means under the mouse, as in the graph, after its whole text when cut", async () => {
  const text = "scan · 1 vulnerability · 0 critical · 0 high · 1 medium · 0 low";
  const scan = ev({
    id: "partial",
    source: "snyk",
    status: "fail",
    severity: "medium",
    counts: { critical: 0, high: 0, medium: 1, low: 0 },
    partial: true,
    text,
  });
  for (const width of [120, 80]) {
    await withSetup(await mountDashboard([scan], { width, height: 16, mouse: true, tips: true }), async d => {
      const y = d.lineIndex("scan · 1");
      const row = d.rows()[y] ?? "";
      await d.mockMouse.moveTo(width === 120 ? row.indexOf(" ?") + 1 : row.indexOf("scan · 1"), y);
      await waitForFrame(d, "Partial scan: some projects failed.");
      if (width === 80) expect(d.frame()).toMatch(/│ low \?\s+│/);
    });
  }
});

test("a partial scan's time says what its ? means under the mouse too, as the graph's time does", async () => {
  const scan = ev({ id: "partial", source: "snyk", status: "pass", partial: true, text: "scan · no vulnerabilities" });
  await withSetup(await mountDashboard([scan], { width: 120, height: 16, mouse: true, tips: true }), async d => {
    const y = d.lineIndex("scan · no");
    const row = d.rows()[y] ?? "";
    const clock = row.trimEnd().split(" ").at(-1) ?? "";
    await d.mockMouse.moveTo(row.lastIndexOf(clock) + 1, y);
    await waitForFrame(d, "Partial scan: some projects failed.");
  });
});

test("the line says when the Dashboard was last left: the time today, the weekday within a week, else the date", () => {
  expect(seenLabel(new Date(2026, 2, 2, 8, 35).getTime(), NOW)).toBe("08:35");
  expect(seenLabel(new Date(2026, 2, 1, 16, 40).getTime(), NOW)).toBe("Sun 16:40");
  expect(seenLabel(new Date(2026, 1, 24, 9, 5).getTime(), NOW)).toBe("Tue 09:05");
  expect(seenLabel(new Date(2026, 1, 23, 9, 5).getTime(), NOW)).toBe("Mon, 23 Feb 09:05");
});

test("the line's label shows whole where the room is short: the dashes before it give way", async () => {
  const left = new Date(2026, 1, 20, 9, 30).getTime();
  const events = [
    ev({ id: "new", source: "github-actions", status: "fail", text: "CI #812 failed", branch: "main" }),
    ev({ id: "old", source: "git", time: left - 60_000, text: "fix(cart): round totals", branch: "main" }),
  ];
  for (const width of [80, 60]) {
    await withSetup(await mountDashboard(events, { width, seen: { newest: left, left } }), async d => {
      expect(d.rows()[d.lineIndex("new since")]).toContain("↑ new since you last looked · Fri, 20 Feb 09:30 ");
    });
  }
  expect(seenLine(10, " label ", 0)).toBe("────────── label ");
  expect(seenLine(10, " label ", 12)).toBe("───── label ");
  expect(seenLine(10, " label ", 4)).toBe(" la…");
});
