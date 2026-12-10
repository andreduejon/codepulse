import { expect, mock, test } from "bun:test";
import { MouseButtons } from "@opentui/core/testing";
import { createSignal } from "solid-js";
import type { DashboardEvent } from "../../core/dashboard/events";
import { DETAIL_DEBOUNCE_MS } from "../../core/git/commit-detail";
import { testRender } from "../../testing/render";
import { rgba, screenHelpers, withSetup } from "../../testing/ui-harness";
import { pause, settle, waitFor, waitForFrame } from "../../testing/wait";
import { createThemeState, ThemeContext } from "../context/theme";
import { DashboardDetail } from "./dashboard-detail";

const SHA = "e6209dd7a1b2c3d4e5f60718293a4b5c6d7e8f90";
const TIME = Date.parse("2026-03-02T10:52:00Z");
const makeEvent = (overrides: Partial<DashboardEvent> = {}): DashboardEvent => ({
  id: "run",
  app: "/shop",
  source: "github-actions",
  time: TIME,
  status: "fail",
  text: "CI #812 failed",
  sha: SHA,
  ...overrides,
});

async function mountDetail(
  initial: DashboardEvent | null,
  opts: {
    width?: number;
    height?: number;
    mouse?: boolean;
    props?: Partial<Parameters<typeof DashboardDetail>[0]>;
  } = {},
) {
  const theme = createThemeState();
  const [event, setEvent] = createSignal<DashboardEvent | null>(initial);
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <DashboardDetail event={event} appName={() => "shop"} loadCommit={async () => null} {...opts.props} />
      </ThemeContext.Provider>
    ),
    { width: opts.width ?? 70, height: opts.height ?? 20, ...(opts.mouse ? { useMouse: true } : {}) },
  );
  const s = screenHelpers(setup);
  await setup.renderOnce();
  return { ...setup, ...s, theme: theme.theme(), setEvent };
}

test("the side panel shows the event, its facts, its commit and its provider's marks; a commit shows no marks", async () => {
  const run = makeEvent({
    url: "https://github.com/demo/shop/actions/runs/1",
    branch: "feature/payments-retry-with-a-really-long-branch-name",
    facts: [
      { label: "Workflow", value: "CI" },
      { label: "Duration", value: "11m 30s" },
    ],
  });
  const { branch: _, ...unbranched } = run;
  const commit = makeEvent({ ...unbranched, id: "commit", source: "git", status: null, text: "feat(api): health" });
  await withSetup(
    await mountDetail(run, {
      width: 60,
      height: 30,
      props: {
        loadCommit: async () => ({
          author: "Demo Dev",
          email: "demo.dev@demo.invalid",
          date: "2026-03-02T09:20:00Z",
          subject: "feat(api): health",
          body: "",
        }),
      },
    }),
    async t => {
      let frame = await waitForFrame(t, "feat(api): health");
      expect(frame).toContain("GitHub");
      expect(frame).toContain("✗ CI #812 failed");
      for (const text of [
        "Workflow",
        "11m 30s",
        "Commit",
        SHA,
        "Subject",
        "feat(api): health",
        "Demo Dev <demo.dev@demo.invalid>",
      ])
        expect(frame).toContain(text);
      expect(frame).toMatch(/✓ passed\s+● running\s+● queued\s+✗ failed/);
      expect(frame.indexOf("feature/payments")).toBeGreaterThan(frame.indexOf("CI #812 failed"));
      expect(frame.indexOf("feature/payments")).toBeLessThan(frame.indexOf("Workflow"));
      expect(frame.replace(/\s+/g, "")).toContain("feature/payments-retry-with-a-really-long-branch-name·shop·");
      t.setEvent(commit);
      await settle();
      await t.renderOnce();
      frame = t.frame();
      expect(frame).toContain("Git");
      expect(frame).not.toContain("✓ passed");
      expect(frame).not.toContain("Branch");
      t.setEvent(null);
      await t.renderOnce();
      expect(t.frame()).toContain("No event selected");
    },
  );
});

test("the first row shows the event's commit in its provider's view, on a click", async () => {
  const onShowInGraph = mock(() => {});
  await withSetup(
    await mountDetail(makeEvent(), { width: 60, mouse: true, props: { onShowInGraph, mouseEnabled: () => true } }),
    async t => {
      const y = t.lineIndex("Show in GitHub");
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(t.lineIndex("CI #812 failed"));
      expect(t.rows()[y]).toMatch(/Show in GitHub\s*$/);
      await t.mockMouse.click(4, y, MouseButtons.LEFT);
      expect(onShowInGraph).toHaveBeenCalledTimes(1);
      t.setEvent(null);
      await t.renderOnce();
      expect(t.frame()).not.toContain("Show in GitHub");
    },
  );
});

test("a scan's headline wraps between its parts, never inside a count, and colors its counts like the row", async () => {
  const scan = makeEvent({
    id: "scan",
    source: "snyk",
    severity: "critical",
    counts: { critical: 1, high: 3, medium: 0, low: 0 },
    text: "scan · 4 vulnerabilities · 1 critical · 3 high · 0 medium · 0 low",
  });
  await withSetup(await mountDetail(scan, { width: 58 }), async t => {
    const first = t.lineIndex("▲ scan");
    const headline = t
      .rows()
      .slice(first, first + 3)
      .join(" ");
    for (const part of ["4 vulnerabilities", "1 critical", "3 high", "0 medium", "0 low"])
      expect(headline.replace(/\s+/g, " ")).toContain(part);
    expect(t.rows()[first + 1]?.trim()).not.toBe("");
    for (const line of t.rows().slice(first, first + 3)) expect(line.trimEnd()).not.toMatch(/\d$/);
    const fg = (label: string) =>
      t
        .captureSpans()
        .lines.flatMap(l => l.spans)
        .find(s => s.text.includes(label))?.fg;
    expect(fg("critical")).toEqual(rgba(t.theme.severityCritical));
    expect(fg("high")).toEqual(rgba(t.theme.severityHigh));
  });
});

test("provider tabs switch on click, follow commit changes on refresh, and notices dismiss on ✕", async () => {
  const scan = makeEvent({
    id: "scan",
    source: "snyk",
    severity: "high",
    counts: { critical: 0, high: 1, medium: 0, low: 0 },
    text: "scan · 1 vulnerability · 0 critical · 1 high · 0 medium · 0 low",
    branch: "main",
    facts: [{ label: "Vulnerabilities", value: "1 (0 critical, 1 high, 0 medium, 0 low)" }],
  });
  const [active, setActive] = createSignal<"snyk" | "snyk-deps">("snyk");
  const selected = mock((tab: string) => setActive(tab as "snyk" | "snyk-deps"));
  await withSetup(
    await mountDetail(scan, {
      mouse: true,
      props: {
        mouseEnabled: () => true,
        tabs: () => [
          { id: "snyk", label: "Vulnerabilities" },
          { id: "snyk-deps", label: "Dependencies" },
        ],
        activeTab: active,
        focused: () => true,
        onSelectTab: selected,
        renderTab: (_e, tab) => <text>{`the ${tab} tab`}</text>,
      },
    }),
    async t => {
      expect(t.frame()).toMatch(/Vulnerabilities\s+Dependencies/);
      expect(t.frame()).toContain("the snyk tab");
      expect(t.frame()).not.toContain("1 (0 critical");
      await t.click("Dependencies");
      expect(selected).toHaveBeenCalledWith("snyk-deps");
      expect(t.frame()).toContain("the snyk-deps tab");
    },
  );

  const warning = makeEvent({
    id: "/shop:openshift:warning:shop-test/event-1",
    source: "openshift",
    status: "unknown",
    text: "BackOff · pod shop-api in shop-test",
  });
  const dismissed = mock(() => {});
  await withSetup(
    await mountDetail(warning, {
      height: 24,
      mouse: true,
      props: {
        mouseEnabled: () => true,
        tabs: () => [{ id: "openshift-events", label: "Events" }],
        activeTab: () => "openshift-events",
        focused: () => true,
        onSelectTab: () => {},
        renderTab: shown => <text>{`events of ${shown.sha.slice(0, 7)}`}</text>,
        onDismissNotice: dismissed,
        notice: () => ({
          key: "events",
          fromStatus: false,
          kind: "warning",
          title: "Could not list events in shop-test",
          detail: ["Its warnings are the ones listed before."],
          entries: [],
        }),
      },
    }),
    async t => {
      expect(t.frame()).toContain("events of e6209dd");
      expect(t.frame()).toContain("Could not list events in shop-test");
      await t.mockMouse.click(
        t.rows()[t.lineIndex("Could not list events")]?.indexOf("✕") ?? 0,
        t.lineIndex("Could not list events"),
        MouseButtons.LEFT,
      );
      expect(dismissed).toHaveBeenCalled();
      t.setEvent({ ...warning, sha: "b".repeat(40) });
      await t.renderOnce();
      expect(t.frame()).toContain("events of bbbbbbb");
    },
  );
});

test("the commit is read once the cursor rests, for the Info view only; leaving an event stops its read", async () => {
  const ev = (id: string, sha: string) => makeEvent({ id, text: `CI ${id} failed`, sha });
  const reads: Array<{ sha: string; signal?: AbortSignal }> = [];
  const loadCommit = mock(async (_app: string, sha: string, signal?: AbortSignal) => {
    reads.push({ sha, signal });
    return null;
  });
  const [active, setActive] = createSignal<"github-actions" | "info">("info");
  await withSetup(
    await mountDetail(ev("a", "a".repeat(40)), {
      props: {
        loadCommit,
        tabs: () => [
          { id: "github-actions", label: "Actions" },
          { id: "info", label: "Info" },
        ],
        activeTab: active,
        renderTab: (_e, tab) => <text>{`the ${tab} tab`}</text>,
      },
    }),
    async t => {
      for (const id of ["b", "c", "d"]) {
        t.setEvent(ev(id, id.repeat(40)));
        await t.renderOnce();
      }
      await waitFor(() => reads.length > 0);
      await settle();
      expect(reads.map(r => r.sha)).toEqual(["d".repeat(40)]);
      setActive("github-actions");
      t.setEvent(ev("e", "e".repeat(40)));
      await pause(DETAIL_DEBOUNCE_MS + 50);
      expect(reads).toHaveLength(1);
      setActive("info");
      await waitFor(() => reads.length > 1);
      expect(reads.map(r => r.sha)).toEqual(["d".repeat(40), "e".repeat(40)]);
      loadCommit.mockImplementation((_a, sha, signal) => {
        reads.push({ sha, signal });
        return new Promise(() => {});
      });
      t.setEvent(ev("f", "f".repeat(40)));
      await waitFor(() => reads.length > 2);
      t.setEvent(ev("g", "g".repeat(40)));
      await t.renderOnce();
      expect(reads[2]?.signal?.aborted).toBe(true);
    },
  );
});
