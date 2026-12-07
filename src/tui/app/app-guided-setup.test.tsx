import { expect, spyOn, test } from "bun:test";
import { resolve } from "node:path";
import { CliRenderer } from "@opentui/core";
import * as dashboardLoad from "../../adapters/dashboard/load";
import * as config from "../../adapters/settings/config";
import * as configWrite from "../../adapters/settings/config-write";
import { testRender } from "../../testing/render";
import { eventually, waitForFrame } from "../../testing/wait";
import { MIN_TERMINAL_WIDTH } from "../constants";
import { createThemeState } from "../context/theme";
import * as dataLoader from "../hooks/use-data-loader";
import * as detailLoader from "../hooks/use-detail-loader";
import { AppContent } from "./app-content";

const repo = resolve("/repo/new-app");

/** Codepulse opened on a repository it has no settings for: the guided setup first, without Git or provider data. */
async function launch(written = true) {
  const spies = {
    backfill: spyOn(configWrite, "backfillRepoConfig").mockImplementation(() => {}),
    write: spyOn(configWrite, "writeConfig").mockImplementation(() => written),
  };
  const others = [
    spyOn(config, "loadConfig").mockImplementation(() => ({ config: {}, warnings: [] })),
    spyOn(config, "getRepoDisplayConfig").mockImplementation(() => ({})),
    spyOn(config, "getKnownRepoInfos").mockReturnValue([]),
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
    for (const spy of [...Object.values(spies), ...others]) spy.mockRestore();
  };
  try {
    setup = await testRender(
      () => (
        <AppContent
          repoPath={repo}
          startupMode={{ kind: "setup" }}
          themeState={createThemeState()}
          autoRefreshInterval={0}
          autoFetchInterval={0}
        />
      ),
      { width: 100, height: 40, kittyKeyboard: true, useMouse: true },
    );
    await waitForFrame(setup, "App name");
    return { setup, spies, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}

/** The group typed, then Enter on the Summary step, its badge clicked. */
async function saveGroup(setup: Awaited<ReturnType<typeof launch>>["setup"], group: string) {
  setup.mockInput.pressArrow("down");
  setup.mockInput.pressArrow("down");
  setup.mockInput.pressEnter();
  await waitForFrame(setup, "enter confirm");
  await setup.mockInput.typeText(group);
  setup.mockInput.pressEnter();
  const frame = await waitForFrame(setup, "esc back");
  const lines = frame.split("\n");
  const y = lines.findIndex(line => /│\s+Summary\s*$/.test(line));
  await setup.mockMouse.click(lines[y]?.indexOf("Summary") ?? 0, y);
  await waitForFrame(setup, "Changes");
  setup.mockInput.pressEnter();
}

test("the first run writes nothing before Save: Esc leaves the repository without settings, so it opens again", async () => {
  const { setup, spies, dispose } = await launch();
  try {
    expect(spies.backfill).not.toHaveBeenCalled();
    expect(spies.write).not.toHaveBeenCalled();
    setup.mockInput.pressEscape();
    await eventually(() => expect(setup.captureCharFrame()).not.toContain("App name"));
    expect(spies.backfill).not.toHaveBeenCalled();
    expect(spies.write).not.toHaveBeenCalled();
  } finally {
    await dispose();
  }
});

test("Save writes what changed, then the first time every default, and closes the setup", async () => {
  const { setup, spies, dispose } = await launch();
  try {
    await saveGroup(setup, "shop");
    await eventually(() => expect(spies.write).toHaveBeenCalledTimes(1));
    expect(spies.write.mock.calls[0]?.[0]).toMatchObject({ group: "shop" });
    expect(spies.write.mock.calls[0]?.[1]).toBe(repo);
    await eventually(() => expect(spies.backfill).toHaveBeenCalledWith(repo, undefined, expect.anything()));
    await eventually(() => expect(setup.captureCharFrame()).not.toContain("App name"));
  } finally {
    await dispose();
  }
});

test("a write that fails keeps the setup open, says so, and writes no defaults", async () => {
  const { setup, spies, dispose } = await launch(false);
  try {
    await saveGroup(setup, "shop");
    const frame = await waitForFrame(setup, "couldn't be written");
    expect(frame).toContain("Changes");
    expect(frame).toMatch(/Group\s+none {2}→ {2}shop/);
    expect(spies.backfill).not.toHaveBeenCalled();
  } finally {
    await dispose();
  }
});

test("a terminal too small for a moment keeps the setup and what it holds, under the screen saying so", async () => {
  const { setup, dispose } = await launch();
  try {
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText("shop");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "esc back");
    setup.resize(MIN_TERMINAL_WIDTH - 1, 40);
    await waitForFrame(setup, "Terminal too small");
    setup.resize(100, 40);
    const frame = await waitForFrame(setup, "App name");
    expect(frame).toMatch(/Group\s+shop/);
    expect(frame).not.toContain("Terminal too small");
  } finally {
    await dispose();
  }
});
