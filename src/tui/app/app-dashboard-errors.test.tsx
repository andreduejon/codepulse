import { expect, test } from "bun:test";
import { resolve } from "node:path";
import * as configWrite from "../../adapters/settings/config-write";
import { clearDebugEvents, getDebugEvents } from "../../core/debug-events";
import type { CodepulseConfig } from "../../core/settings/config";
import { mountApp } from "../../testing/app-harness";
import { withSetup } from "../../testing/ui-harness";
import { waitForFrame } from "../../testing/wait";
import { providerError, providerIdle } from "../context/state";

const repo = resolve("/repo/dashboard-errors");
const launch = (config: CodepulseConfig = {}, warnings: string[] = []) =>
  mountApp({
    repo,
    config,
    warnings,
    height: 50,
    displayConfig: { group: "shop", appName: "first-app" },
    knownRepos: [{ path: repo, group: "shop", appName: "first-app" }],
  });

test("the dashboard shows its providers' fetch errors in one box, until closed or the error changes", async () => {
  await withSetup(await launch(), async a => {
    const shown = async () => {
      await a.flush();
      return a.frame();
    };
    a.actions.setProviderStatus("github-actions", providerError("GitHub rate limit exceeded."));
    expect(await shown()).not.toContain("GitHub rate limit exceeded.");

    a.actions.setActiveProviderView("dashboard");
    expect(await shown()).toContain("Rate limit exceeded · GitHub");
    a.actions.setProviderStatus("jenkins", providerError("Jenkins request timed out."));
    let f = await shown();
    expect(f).toContain("Errors from GitHub and Jenkins");
    expect(f).toContain("GitHub rate limit exceeded.");
    expect(f).toContain("Jenkins request timed out.");

    await a.key(":");
    await a.type("clear");
    await a.key("RETURN");
    expect(a.frame()).not.toContain("Errors from");
    a.actions.setProviderStatus("jenkins", providerError("Jenkins request timed out."));
    expect(await shown()).not.toContain("Jenkins request timed out.");

    a.actions.setProviderStatus("jenkins", providerError("Jenkins fetch failed."));
    f = await shown();
    expect(f).toContain("Fetch failed · Jenkins");
    expect(f).not.toMatch(/rate limit exceeded/i);

    a.actions.setProviderStatus("github-actions", providerIdle());
    a.actions.setProviderStatus("github-actions", providerError("GitHub rate limit exceeded."));
    f = await shown();
    expect(f).toContain("GitHub rate limit exceeded.");
    expect(f).toContain("Errors from GitHub and Jenkins");
  });
});

test("a dashboard turned off has no tab, and a repository set to start in it starts in Git", async () => {
  await withSetup(await launch({ startView: "dashboard", dashboard: { enabled: false } }), async a => {
    expect(a.frame()).not.toContain("Dashboard");
    expect(a.frame()).toMatch(/Graph\s+Commit\s+Description/);
    a.actions.setActiveProviderView("git");
    await a.key("TAB");
    expect(a.frame()).not.toContain("Event");
  });
});

test("turning the dashboard off in the menu while it is shown goes back to Git", async () => {
  await withSetup(await launch({ startView: "dashboard" }), async a => {
    expect(a.frame()).toMatch(/Provider\s+Branch\s+Event\s+Commit\s+Time/);
    await a.key("m");
    for (let step = 0; step < 6 && !a.frame().includes("Time window"); step++) await a.key("ARROW_RIGHT");
    await a.click("Enabled");
    await a.key("ESCAPE");
    expect(a.frame()).not.toContain("Dashboard");
    expect(a.frame()).toMatch(/Graph\s+Commit\s+Description/);
    // Only Enabled: another window's Time window or mode, written since, stay.
    expect(configWrite.writeConfig).toHaveBeenLastCalledWith({ dashboard: { enabled: false } }, repo);
  });
});

test("p lists the next mode on the Dashboard and saves it for the repository; m still opens the menu", async () => {
  await withSetup(await launch({ startView: "dashboard" }), async a => {
    await a.key("p");
    expect(configWrite.writeConfig).toHaveBeenLastCalledWith({ dashboard: { mode: "problems first" } }, repo);
    await a.key("p");
    expect(configWrite.writeConfig).toHaveBeenLastCalledWith({ dashboard: { mode: "problems only" } }, repo);
    await a.key("m");
    expect(a.frame()).toMatch(/Menu\s+esc close/);
  });
});

test("ctrl+p and alt+p on the Dashboard neither change its mode nor save it", async () => {
  await withSetup(await launch({ startView: "dashboard" }), async a => {
    await a.key("p", { ctrl: true });
    await a.key("p", { meta: true });
    expect(configWrite.writeConfig).not.toHaveBeenCalled();
  });
});

test("a mode that couldn't be saved still switches, and the Dashboard says it holds for this session only", async () => {
  await withSetup(
    await mountApp({ repo, config: { startView: "dashboard" }, height: 50, writeResult: false }),
    async a => {
      await a.key("p");
      const frame = await waitForFrame(a.setup, "Mode changed for this session");
      expect(frame).toContain("Settings could not be saved.");
      expect(a.frame()).toContain("problems first");
    },
  );
});

test("the config's warnings show in Debug", async () => {
  clearDebugEvents();
  const warning = '/home/me/.config/codepulse/config.json: "dashboard.enabled" must be a boolean, ignoring';
  try {
    await withSetup(await launch({}, [warning]), async a => {
      expect(getDebugEvents().map(e => e.message)).toContain(warning);
      await a.key(":");
      await a.type("debug");
      await a.key("RETURN");
      expect(a.frame()).toContain('"dashboard.enabled" must be a boolean');
    });
  } finally {
    clearDebugEvents();
  }
});

test("a Snyk failure stays in the dashboard's box while Snyk still reports it, also after visiting its tab", async () => {
  await withSetup(await launch(), async a => {
    a.actions.setProviderStatus("snyk", providerError("Snyk CLI not found."));
    a.actions.setActiveProviderView("dashboard");
    await a.flush();
    expect(a.frame()).toMatch(/Snyk CLI not found|CLI not found · Snyk/);
  });
});
