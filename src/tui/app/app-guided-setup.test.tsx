import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { mountApp } from "../../testing/app-harness";
import { withSetup } from "../../testing/ui-harness";
import { eventually, settle, waitForFrame } from "../../testing/wait";
import { MIN_TERMINAL_WIDTH } from "../constants";

const repo = resolve("/repo/new-app");

async function launch(writeResult = true) {
  const a = await mountApp({
    repo,
    width: 100,
    knownRepos: [],
    writeResult,
    startupMode: { kind: "setup" },
  });
  await waitForFrame(a.setup, "codepulse shows the builds");
  a.setup.mockInput.pressTab();
  await waitForFrame(a.setup, "App name");
  return a;
}

async function saveGroup(a: Awaited<ReturnType<typeof launch>>, group: string) {
  a.setup.mockInput.pressEnter();
  await waitForFrame(a.setup, "enter confirm");
  await a.setup.mockInput.typeText(group);
  a.setup.mockInput.pressEnter();
  await waitForFrame(a.setup, "esc close");
  for (let at = 0; at < 12; at++) a.setup.mockInput.pressArrow("right");
  await waitForFrame(a.setup, "Changes");
  a.setup.mockInput.pressEnter();
}

test("the first run writes nothing while it is open, and its Esc keeps the defaults, so it doesn't open again", async () => {
  await withSetup(await launch(), async a => {
    expect(a.spies.backfill).not.toHaveBeenCalled();
    expect(a.spies.write).not.toHaveBeenCalled();
    a.setup.mockInput.pressEscape();
    await eventually(() => expect(a.frame()).not.toContain("App name"));
    expect(a.spies.backfill).toHaveBeenCalledWith(repo, undefined, expect.anything());
    expect(a.spies.write).not.toHaveBeenCalled();
  });
});

test("Save writes what changed, then the first time every default, and closes the setup", async () => {
  await withSetup(await launch(), async a => {
    await saveGroup(a, "shop");
    await eventually(() => expect(a.spies.write).toHaveBeenCalledTimes(1));
    expect(a.spies.write.mock.calls[0]?.[0]).toMatchObject({ group: "shop" });
    expect(a.spies.write.mock.calls[0]?.[1]).toBe(repo);
    await eventually(() => expect(a.spies.backfill).toHaveBeenCalledWith(repo, undefined, expect.anything()));
    await eventually(() => expect(a.frame()).not.toContain("App name"));
  });
});

test("a write that fails keeps the setup open, says so, and writes no defaults", async () => {
  await withSetup(await launch(false), async a => {
    await saveGroup(a, "shop");
    const frame = await waitForFrame(a.setup, "couldn't be written");
    expect(frame).toContain("Changes");
    expect(frame).toMatch(/Group\s+none {2}→ {2}shop/);
    expect(a.spies.backfill).not.toHaveBeenCalled();
  });
});

test("Save writes only the Dashboard setting changed: another window's mode stays", async () => {
  await withSetup(
    await mountApp({
      repo,
      width: 100,
      knownRepos: [],
      config: { dashboard: { enabled: true, windowDays: 7, mode: "problems first" } },
      startupMode: { kind: "setup" },
    }),
    async a => {
      await waitForFrame(a.setup, "codepulse shows the builds");
      for (let step = 0; step < 6 && !a.frame().includes("in one view"); step++) {
        a.setup.mockInput.pressTab();
        await settle(a.setup);
      }
      a.setup.mockInput.pressArrow("down");
      await waitForFrame(a.setup, "How far back");
      a.setup.mockInput.pressEnter();
      await eventually(() => expect(a.frame()).not.toMatch(/Time window\s+\[7d\]/));
      for (let at = 0; at < 12; at++) a.setup.mockInput.pressArrow("right");
      await waitForFrame(a.setup, "Changes");
      a.setup.mockInput.pressEnter();
      await eventually(() => expect(a.spies.write).toHaveBeenCalledTimes(1));
      expect(a.spies.write.mock.calls[0]?.[0]).toEqual({ dashboard: { windowDays: expect.any(Number) } });
    },
  );
});

test("a terminal too small for a moment keeps the setup and what it holds, under the screen saying so", async () => {
  await withSetup(await launch(), async a => {
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "enter confirm");
    await a.setup.mockInput.typeText("shop");
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "esc close");
    a.setup.resize(MIN_TERMINAL_WIDTH - 1, 40);
    await waitForFrame(a.setup, "Terminal too small");
    a.setup.resize(100, 40);
    const frame = await waitForFrame(a.setup, "App name");
    expect(frame).toMatch(/Group\s+shop/);
    expect(frame).not.toContain("Terminal too small");
  });
});
