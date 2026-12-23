import { expect, mock, spyOn, test } from "bun:test";
import { TextAttributes } from "@opentui/core";
import * as openUrlModule from "../../adapters/system/open-url";
import type { DashboardEvent } from "../../core/dashboard/events";
import type { CodepulseConfig } from "../../core/settings/config";
import { mountApp } from "../../testing/app-harness";
import { testClipboard } from "../../testing/clipboard";
import { makeCommit } from "../../testing/fixtures";
import { withSetup } from "../../testing/ui-harness";
import { eventually, waitForFrame } from "../../testing/wait";
import * as snykHook from "../providers/snyk/use-snyk";

const NO_TOKEN = "CODEPULSE_TEST_NO_TOKEN";
const PROVIDERS_ON: CodepulseConfig = {
  providers: {
    github: { enabled: true, tokenEnvVar: NO_TOKEN },
    jenkins: { enabled: true, tokenEnvVar: NO_TOKEN },
    openshift: { enabled: true, tokenEnvVar: NO_TOKEN },
    snyk: { enabled: true, tokenEnvVar: NO_TOKEN },
  },
};

const OUTSIDE = "d".repeat(40);
const outsideEvent: DashboardEvent = {
  id: "github-actions:outside",
  app: "",
  source: "github-actions",
  time: Date.now() - 60_000,
  status: "fail",
  text: "CI #815 failed",
  sha: OUTSIDE,
};

async function launchDashboard(opts: {
  width: number;
  shas: string[];
  events: DashboardEvent[];
  subjects?: string[];
  extraSpies?: () => Array<{ mockRestore(): void }>;
}) {
  const commits = opts.shas.map((hash, i) =>
    makeCommit({
      hash,
      parents: i + 1 < opts.shas.length ? [opts.shas[i + 1] ?? ""] : [],
      subject: opts.subjects?.[i] ?? `commit ${i}`,
    }),
  );
  const d = await mountApp({
    repo: `/repo/dashboard-${opts.width}`,
    width: opts.width,
    config: PROVIDERS_ON,
    commits,
    events: opts.events,
    commitInfo: {
      author: "Old Author",
      email: "old@example.com",
      date: "2026-01-02T03:04:05Z",
      subject: "an old commit",
      body: "Its body.",
    },
    extraSpies: opts.extraSpies,
  });
  d.actions.setActiveProviderView("dashboard");
  for (let tries = 0; tries < 20 && !opts.events.every(e => d.frame().includes(e.text)); tries++) await d.flush();
  return d;
}

test("in the compact layout, Enter on a dashboard event opens its details with its provider's tab, and s shows it there", async () => {
  await withSetup(
    await launchDashboard({
      width: 110,
      shas: ["a".repeat(40), "b".repeat(40)],
      subjects: ["head commit", "older commit"],
      events: [
        {
          id: "github-actions:7",
          app: "",
          source: "github-actions",
          time: Date.now() - 60_000,
          status: "fail",
          text: "CI #812 failed",
          sha: "b".repeat(40),
          url: "https://example.invalid/runs/7",
          facts: [{ label: "Workflow", value: "CI" }],
        },
      ],
    }),
    async d => {
      expect(d.frame()).toContain("CI #812 failed");
      expect(d.frame()).toContain("enter details");
      expect(d.frame()).not.toContain("Workflow");

      await d.key("RETURN");
      expect(d.frame()).toContain("esc close");
      expect(d.frame()).toContain("Show in GitHub");
      expect(d.frame()).toContain("s show in GitHub");
      // As the side panel's footer: ←/→ go to the event's other tabs.
      expect(d.line("s show in GitHub")).toContain("←/→ switch tab");
      // And what Enter does on the tab's row.
      d.actions.setDetailCursorAction("rescan");
      await d.flush();
      expect(d.line("s show in GitHub")).toContain("enter rescan");
      d.actions.setDetailCursorAction(null);
      await d.flush();
      expect(d.frame()).not.toContain("Workflow");
      expect([d.state.detailActiveTab(), d.state.detailFocused(), d.state.activeProviderView()]).toEqual([
        "github-actions",
        true,
        "dashboard",
      ]);

      await d.key("ESCAPE");
      expect(d.frame()).not.toContain("esc close");
      expect([d.state.activeProviderView(), d.state.detailFocused()]).toEqual(["dashboard", false]);

      await d.key("RETURN");
      await d.key("s");
      for (let tries = 0; tries < 20 && d.state.activeProviderView() === "dashboard"; tries++) await d.flush();
      expect([d.state.activeProviderView(), d.state.cursorIndex()]).toEqual(["github-actions", 1]);
      await d.flush();
      expect(d.frame()).toContain("esc close");
      expect(d.frame()).not.toContain("Show in GitHub");
      expect(d.state.detailFocused()).toBe(true);
    },
  );
});

test("beside the events, → gives the provider's tab the keyboard: ←/→ between its tabs, ← on the first back out", async () => {
  const sha = "c".repeat(40);
  await withSetup(
    await launchDashboard({
      width: 200,
      shas: [sha],
      subjects: ["scanned commit"],
      events: [
        {
          id: "snyk:scan",
          app: "",
          source: "snyk",
          time: Date.now() - 60_000,
          status: "fail",
          severity: "high",
          counts: { critical: 0, high: 1, medium: 0, low: 0 },
          text: "scan · 1 vulnerability · 0 critical · 1 high · 0 medium · 0 low",
          sha,
        },
      ],
    }),
    async d => {
      expect(d.frame()).toMatch(/Vulnerabilities\s+Dependencies\s+Info/);
      expect(d.frame()).toContain("Show in Snyk");
      expect(d.state.detailFocused()).toBe(false);

      await d.key("ARROW_RIGHT");
      expect([d.state.detailFocused(), d.state.detailActiveTab()]).toEqual([true, "snyk"]);
      await d.key("ARROW_RIGHT");
      expect(d.state.detailActiveTab()).toBe("snyk-deps");
      await d.key("ARROW_RIGHT");
      expect(d.state.detailActiveTab()).toBe("info");
      expect(d.frame()).toContain(sha);
      expect(d.frame()).toContain("scanned commit");
      await d.keys("ARROW_LEFT", "ARROW_LEFT");
      expect(d.state.detailActiveTab()).toBe("snyk");
      await d.key("ARROW_LEFT");
      expect([d.state.detailFocused(), d.state.activeProviderView()]).toEqual([false, "dashboard"]);
      await d.key("ARROW_RIGHT");
      expect(d.state.detailFocused()).toBe(true);
      await d.key("ESCAPE");
      expect(d.state.detailFocused()).toBe(false);

      await d.key("ARROW_RIGHT");
      d.setup.resize(120, 40);
      await d.flush();
      expect(d.frame()).toContain("Show in Snyk");
      expect(d.frame()).toContain("esc close");
      d.setup.resize(200, 40);
      await d.flush();
      await d.key("ESCAPE");
      expect(d.state.detailFocused()).toBe(false);

      await d.key("RETURN");
      for (let tries = 0; tries < 20 && d.state.activeProviderView() === "dashboard"; tries++) await d.flush();
      expect([d.state.activeProviderView(), d.state.detailFocused()]).toEqual(["snyk", true]);
    },
  );
});

test("Enter on an event whose commit the graph doesn't hold stays on the dashboard and says why", async () => {
  await withSetup(await launchDashboard({ width: 200, shas: ["e".repeat(40)], events: [outsideEvent] }), async d => {
    await d.key("RETURN");
    for (let tries = 0; tries < 5; tries++) await d.flush();
    expect(d.state.activeProviderView()).toBe("dashboard");
    expect(d.frame()).toContain("dddddd");
    expect(d.frame()).toMatch(/not in the graph/);
  });
});

test("Info for a commit the graph doesn't hold shows what Git reads: hash, author, date, subject and body", async () => {
  await withSetup(await launchDashboard({ width: 200, shas: ["e".repeat(40)], events: [outsideEvent] }), async d => {
    await d.keys("ARROW_RIGHT", "ARROW_RIGHT");
    await waitForFrame(d.setup, "Its body.");
    expect(d.state.detailActiveTab()).toBe("info");
    for (const text of [OUTSIDE, "Old Author <old@example.com>", "an old commit", "Its body."])
      expect(d.frame()).toContain(text);
  });
});

test("in the compact dialog, o opens the row's own page when the row has one, the event's page otherwise", async () => {
  const opened = spyOn(openUrlModule, "openUrl").mockImplementation(async () => true);
  const event: DashboardEvent = { ...outsideEvent, sha: "e".repeat(40), url: "https://example.invalid/runs/1" };
  await withSetup(
    await launchDashboard({ width: 120, shas: ["e".repeat(40)], events: [event], extraSpies: () => [opened] }),
    async d => {
      await d.key("RETURN");
      expect(d.frame()).toContain("esc close");
      d.actions.setDetailCursorShortcut({ key: "o", desc: "open" });
      await d.key("o");
      expect(opened).not.toHaveBeenCalledWith("https://example.invalid/runs/1");
      d.actions.setDetailCursorShortcut(null);
      await d.key("o");
      expect(opened).toHaveBeenCalledWith("https://example.invalid/runs/1");
    },
  );
});

test("o with no browser on this machine copies the event's page, and the message box says so with the address", async () => {
  const opened = spyOn(openUrlModule, "openUrl").mockImplementation(async () => false);
  const copied = spyOn(testClipboard, "copy").mockImplementation(() => true);
  const event: DashboardEvent = { ...outsideEvent, sha: "e".repeat(40), url: "https://example.invalid/runs/1" };
  await withSetup(
    await launchDashboard({ width: 200, shas: ["e".repeat(40)], events: [event], extraSpies: () => [opened, copied] }),
    async d => {
      await d.key("o");
      await waitForFrame(d.setup, "No browser opened");
      expect(d.frame()).toContain("The address is copied. https://example.invalid/runs/1");
      expect(copied).toHaveBeenCalledWith("https://example.invalid/runs/1");
    },
  );
});

test("a scan on the dashboard reads its cached result, also for a commit the graph doesn't hold", async () => {
  const read = mock(async (_sha: string) => {});
  const real = snykHook.useSnyk;
  const snyk = spyOn(snykHook, "useSnyk").mockImplementation(options => ({ ...real(options), readCachedScan: read }));
  const scan: DashboardEvent = { ...outsideEvent, id: "snyk:scan", source: "snyk", text: "scan · 0 vulnerabilities" };
  await withSetup(
    await launchDashboard({ width: 200, shas: ["e".repeat(40)], events: [scan], extraSpies: () => [snyk] }),
    async d => {
      for (let tries = 0; tries < 5 && read.mock.calls.length === 0; tries++) await d.flush();
      expect(read).toHaveBeenCalledWith(OUTSIDE);
    },
  );
});

test("a click on the selected event gives the event list the keyboard back, as a click on another one does", async () => {
  await withSetup(
    await launchDashboard({ width: 200, shas: ["e".repeat(40)], events: [{ ...outsideEvent, sha: "e".repeat(40) }] }),
    async d => {
      await d.key("ARROW_RIGHT");
      expect(d.state.detailFocused()).toBe(true);
      await d.click("CI #815");
      expect(d.state.detailFocused()).toBe(false);
    },
  );
});

test("in the compact dialog, the o open hint shows for a row with its own page and a click on it opens the row", async () => {
  const opened = spyOn(openUrlModule, "openUrl").mockImplementation(async () => true);
  const event: DashboardEvent = {
    ...outsideEvent,
    sha: "e".repeat(40),
    source: "openshift",
    text: "shop-api #43 passed in shop-dev",
  };
  await withSetup(
    await launchDashboard({ width: 120, shas: ["e".repeat(40)], events: [event], extraSpies: () => [opened] }),
    async d => {
      await d.key("RETURN");
      expect(d.line("show in OpenShift")).not.toContain("o open");
      d.actions.setDetailCursorShortcut({ key: "o", desc: "open" });
      await d.flush();
      expect(d.line("show in OpenShift")).toContain("o open");
      await d.click("o open", 0);
      expect(opened).not.toHaveBeenCalled();
    },
  );
});

test("in the compact dialog, s for a commit the graph doesn't hold says why and gives the event list the keyboard", async () => {
  await withSetup(await launchDashboard({ width: 120, shas: ["e".repeat(40)], events: [outsideEvent] }), async d => {
    await d.key("RETURN");
    expect(d.state.detailFocused()).toBe(true);
    await d.key("s");
    for (let tries = 0; tries < 5; tries++) await d.flush();
    expect([d.state.activeProviderView(), d.state.detailFocused()]).toEqual(["dashboard", false]);
    expect(d.frame()).toMatch(/not in the graph/);
  });
});

test("Enter on Info for a commit outside the graph does nothing, also after Info of a commit in the graph", async () => {
  const inGraph: DashboardEvent = {
    ...outsideEvent,
    id: "git:inside",
    source: "git",
    sha: "e".repeat(40),
    text: "CI #9 passed",
  };
  const outside: DashboardEvent = { ...outsideEvent, id: "git:outside", source: "git" };
  const copies = spyOn(Bun, "spawn");
  await withSetup(
    await launchDashboard({
      width: 200,
      shas: ["e".repeat(40)],
      events: [inGraph, outside],
      extraSpies: () => [copies],
    }),
    async d => {
      await d.click("CI #9 passed");
      await d.key("ARROW_RIGHT");
      expect(d.state.detailActiveTab()).toBe("info");
      await d.click("CI #815 failed");
      await d.key("ARROW_RIGHT");
      expect(d.state.detailActiveTab()).toBe("info");
      copies.mockClear();
      await d.key("RETURN");
      expect(copies).not.toHaveBeenCalled();
    },
  );
});

test("each view keeps its details across a trip to the other: tab, cursor and focus as they were left", async () => {
  const sha = "e".repeat(40);
  await withSetup(await launchDashboard({ width: 200, shas: [sha], events: [{ ...outsideEvent, sha }] }), async d => {
    await d.keys("ARROW_RIGHT", "ARROW_RIGHT");
    for (let tries = 0; tries < 5; tries++) await d.flush();
    expect([d.state.detailActiveTab(), d.state.detailFocused()]).toEqual(["info", true]);
    d.actions.setActiveProviderView("github-actions");
    await d.flush();
    d.actions.setDetailActiveTab("info");
    d.actions.setDetailCursorIndex(2);
    d.actions.setDetailFocused(true);
    await d.flush();

    d.actions.setActiveProviderView("dashboard");
    for (let tries = 0; tries < 5; tries++) await d.flush();
    expect([d.state.detailActiveTab(), d.state.detailFocused()]).toEqual(["info", true]);

    d.actions.setActiveProviderView("github-actions");
    for (let tries = 0; tries < 5; tries++) await d.flush();
    expect([d.state.detailActiveTab(), d.state.detailCursorIndex(), d.state.detailFocused()]).toEqual([
      "info",
      2,
      true,
    ]);
  });
});

test("in the compact layout, the Dashboard's details dialog opens again when it comes back with them focused", async () => {
  const sha = "e".repeat(40);
  await withSetup(await launchDashboard({ width: 120, shas: [sha], events: [{ ...outsideEvent, sha }] }), async d => {
    await d.key("RETURN");
    expect(d.frame()).toContain("esc close");
    d.actions.setActiveProviderView("git");
    for (let tries = 0; tries < 5; tries++) await d.flush();
    expect(d.frame()).not.toContain("esc close");
    d.actions.setActiveProviderView("dashboard");
    for (let tries = 0; tries < 5; tries++) await d.flush();
    expect(d.frame()).toContain("esc close");
    expect(d.state.detailFocused()).toBe(true);
  });
});

test("a click on an event's branch badge selects the event and opens its Info: beside the events, or in the dialog", async () => {
  const sha = "d".repeat(40);
  const event = (id: string, minutes: number, branch: string): DashboardEvent => ({
    id,
    app: "",
    source: "github-actions",
    time: Date.now() - minutes * 60_000,
    status: "fail",
    text: `CI #${id} failed`,
    sha,
    branch,
  });
  for (const width of [200, 110]) {
    await withSetup(
      await launchDashboard({
        width,
        shas: [sha],
        subjects: ["built commit"],
        events: [event("1", 1, "main"), event("2", 2, "feature/flags")],
      }),
      async d => {
        await d.click("feature/flags");
        expect([d.state.activeProviderView(), d.state.detailActiveTab(), d.state.detailFocused()]).toEqual([
          "dashboard",
          "info",
          true,
        ]);
        const shown = await waitForFrame(d.setup, "built commit");
        if (width < 180) expect(shown).toContain("esc close");
        else {
          expect(shown).not.toContain("esc close");
          const row = shown.split("\n").findIndex(line => line.includes("CI #2 failed"));
          const bold = d.setup.captureSpans().lines[row]?.spans.find(s => s.text.includes("CI #2"))?.attributes ?? 0;
          expect(bold & TextAttributes.BOLD).toBe(TextAttributes.BOLD);
        }
      },
    );
  }
});

test("a held j/k builds the side panel where the cursor stops: a key after a rest shows its event at once, → the cursor's", async () => {
  const run = (id: string, source: "github-actions" | "jenkins", minutes: number, text: string): DashboardEvent => ({
    id,
    app: "",
    source,
    time: Date.now() - minutes * 60_000,
    status: "pass",
    text,
    sha: "a".repeat(40),
  });
  await withSetup(
    await launchDashboard({
      width: 200,
      shas: ["a".repeat(40)],
      events: [
        run("ci-1", "github-actions", 1, "CI #1 passed"),
        run("build-1", "jenkins", 2, "main #1 passed"),
        run("ci-2", "github-actions", 3, "CI #2 passed"),
      ],
    }),
    async d => {
      const press = (name: string) => d.setup.mockInput.pressKey(name);
      expect(d.state.detailActiveTab()).toBe("github-actions");
      // Two keys in one go, as a held key brings them: the first, after a rest, shows its event at once; the second
      // once the cursor rests.
      press("j");
      expect(d.state.detailActiveTab()).toBe("jenkins");
      press("j");
      expect(d.state.detailActiveTab()).toBe("jenkins");
      await eventually(() => expect(d.state.detailActiveTab()).toBe("github-actions"));
      // → while the panel still waits: the tab of the event the cursor is on takes the keyboard.
      press("k");
      press("k");
      expect(d.state.detailActiveTab()).toBe("jenkins");
      press("ARROW_RIGHT");
      expect([d.state.detailActiveTab(), d.state.detailFocused()]).toEqual(["github-actions", true]);
    },
  );
});
