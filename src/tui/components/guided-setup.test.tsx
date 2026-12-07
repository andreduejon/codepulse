import { expect, mock, test } from "bun:test";
import { testRender } from "../../testing/render";
import { eventually, settle, waitForFrame } from "../../testing/wait";
import { createThemeState, ThemeContext } from "../context/theme";
import GuidedSetup, { type GuidedSetupProps } from "./guided-setup";

const KNOWN = [
  { path: "/code/shop-web", group: "shop" },
  { path: "/code/shop-api", group: "shop" },
  { path: "/code/billing", group: "payments" },
];

async function open(overrides: Partial<GuidedSetupProps> = {}) {
  const onSave = mock((_values: { group: string; appName: string }) => {});
  const onClose = mock(() => {});
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <GuidedSetup
          repoPath="/code/shop"
          remoteUrl="git@github.com:acme/shop-front.git"
          knownRepos={KNOWN}
          saved={{}}
          firstRun
          onSave={onSave}
          onClose={onClose}
          {...overrides}
        />
      </ThemeContext.Provider>
    ),
    { width: 100, height: 36, useMouse: true },
  );
  await waitForFrame(setup, "App name");
  return { setup, onSave, onClose };
}

test("the first run welcomes, and Esc goes back to the app without saving anything", async () => {
  const { setup, onSave, onClose } = await open();
  try {
    const frame = setup.captureCharFrame();
    expect(frame).toContain("Welcome to your git graph visualizer!");
    expect(frame).toContain("Puts this repository with others");
    setup.mockInput.pressEscape();
    await eventually(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSave).not.toHaveBeenCalled();
  } finally {
    await setup.dispose();
  }
});

test("Enter lists the other repositories' groups, typing narrows it, Esc closes only the list", async () => {
  const { setup, onClose } = await open();
  try {
    setup.mockInput.pressEnter();
    let frame = await waitForFrame(setup, "payments");
    expect(frame).toContain("shop-api, shop-web");
    await setup.mockInput.typeText("pay");
    frame = await waitForFrame(setup, "pay ");
    expect(frame).toContain("payments");
    expect(frame).not.toContain("shop-api, shop-web");
    setup.mockInput.pressEscape();
    frame = await waitForFrame(setup, "enter suggestions");
    expect(frame).not.toContain("billing");
    expect(onClose).not.toHaveBeenCalled();
  } finally {
    await setup.dispose();
  }
});

test("a picked group and name show on Save, which writes them", async () => {
  const { setup, onSave } = await open({ saved: { appName: "shop" }, firstRun: false });
  try {
    // The fullest group first: shop.
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "payments");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter suggestions");
    // The app name's list: the folder's name, then the remote's.
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "name on the remote");
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "Set up shop-front");
    setup.mockInput.pressTab();
    const frame = await waitForFrame(setup, "Save writes these");
    expect(frame).toMatch(/Group\s+none {2}→ {2}shop/);
    expect(frame).toMatch(/App name\s+shop {2}→ {2}shop-front/);
    setup.mockInput.pressEnter();
    await settle();
    expect(onSave).toHaveBeenCalledWith({ group: "shop", appName: "shop-front" });
  } finally {
    await setup.dispose();
  }
});

test("a click on ▾ opens the list and a click on a suggestion takes it", async () => {
  const { setup } = await open({ firstRun: false });
  try {
    expect(setup.captureCharFrame()).toContain("Set up shop");
    expect(setup.captureCharFrame()).not.toContain("Welcome");
    const lines = setup.captureCharFrame().split("\n");
    const y = lines.findIndex(line => line.includes("Group") && line.includes("▾"));
    await setup.mockMouse.click(lines[y].indexOf("▾"), y);
    let frame = await waitForFrame(setup, "payments");
    const at = frame.split("\n").findIndex(line => line.includes("payments"));
    await setup.mockMouse.click(frame.split("\n")[at].indexOf("payments"), at);
    frame = await waitForFrame(setup, "enter suggestions");
    expect(frame.split("\n")[y]).toContain("payments");
  } finally {
    await setup.dispose();
  }
});

test("with no other groups, the open list says so", async () => {
  const { setup } = await open({ knownRepos: [] });
  try {
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "No other repository has a group.");
  } finally {
    await setup.dispose();
  }
});
