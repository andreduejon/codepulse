import { expect, spyOn, test } from "bun:test";
import { resolve } from "node:path";
import { CliRenderer } from "@opentui/core";
import * as dashboardLoad from "../../adapters/dashboard/load";
import * as config from "../../adapters/settings/config";
import * as configWrite from "../../adapters/settings/config-write";
import type { CodepulseConfig } from "../../core/settings/config";
import { testRender } from "../../testing/render";
import { createThemeState } from "../context/theme";
import * as dataLoader from "../hooks/use-data-loader";
import * as detailLoader from "../hooks/use-detail-loader";
import { AppContent } from "./app-content";

const repo = resolve("/repo/tooltips");

/** Codepulse in Git on one repository with the given config, without Git. */
async function launch(repoConfig: CodepulseConfig = {}) {
  const spies = [
    spyOn(configWrite, "backfillRepoConfig").mockImplementation(() => {}),
    spyOn(configWrite, "writeConfig").mockImplementation(() => true),
    spyOn(config, "loadConfig").mockImplementation(() => ({ config: repoConfig, warnings: [] })),
    spyOn(config, "getRepoDisplayConfig").mockImplementation(() => ({})),
    spyOn(config, "getKnownRepoInfos").mockReturnValue([{ path: repo }]),
    spyOn(detailLoader, "useDetailLoader").mockImplementation(() => {}),
    spyOn(CliRenderer.prototype, "setTerminalTitle").mockImplementation(() => {}),
    spyOn(dashboardLoad, "loadAppEvents").mockResolvedValue([]),
    spyOn(dataLoader, "useDataLoader").mockImplementation(options => {
      options.actions.setRepoPath(repo);
      options.actions.setLoading(false);
      return { loadData: async () => {}, loadMoreData: async () => {}, handleFetch: async () => {} };
    }),
  ];
  let setup: Awaited<ReturnType<typeof testRender>> | undefined;
  const dispose = async () => {
    await setup?.dispose();
    for (const spy of spies) spy.mockRestore();
  };
  try {
    setup = await testRender(
      () => (
        <AppContent
          repoPath={repo}
          startupMode={{ kind: "graph" }}
          themeState={createThemeState()}
          autoRefreshInterval={0}
          autoFetchInterval={0}
        />
      ),
      { width: 200, height: 70, kittyKeyboard: true, useMouse: true },
    );
    await setup.flush();
    return { setup, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}

test("Tooltips and their delay are Menu preferences below Auto fast-forward, read from the config and saved from it", async () => {
  const { setup, dispose } = await launch({ tooltipDelayMs: 500 });
  try {
    setup.mockInput.pressKey("m");
    await setup.flush();
    for (let step = 0; step < 40 && !setup.captureCharFrame().includes("Tooltip delay"); step++) {
      setup.mockInput.pressKey("down");
      await setup.flush();
    }
    const menu = () => setup.captureCharFrame().split("\n");
    const row = (label: string) => menu().findIndex(line => line.includes(label));
    expect(row("Tooltips")).toBe(row("Auto fast-forward") + 1);
    expect(row("Tooltip delay")).toBe(row("Tooltips") + 1);
    expect(menu()[row("Tooltips")]).toContain("[on]");
    expect(menu()[row("Tooltip delay")]).toContain("[500ms]");

    const click = async (label: string) => {
      const y = row(label);
      await setup.mockMouse.click(menu()[y]?.indexOf(label) ?? 0, y);
      await setup.flush();
    };
    await click("Tooltips");
    expect(menu()[row("Tooltips")]).toContain("[off]");
    expect(configWrite.writeConfig).toHaveBeenLastCalledWith(expect.objectContaining({ tooltips: false }), repo);
    await click("Tooltip delay");
    expect(menu()[row("Tooltip delay")]).toContain("[750ms]");
    expect(configWrite.writeConfig).toHaveBeenLastCalledWith(expect.objectContaining({ tooltipDelayMs: 750 }), repo);
  } finally {
    await dispose();
  }
});
