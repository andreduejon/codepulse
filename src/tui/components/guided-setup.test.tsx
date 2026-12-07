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
          remoteUrl="git@github.com:acme/storefront.git"
          knownRepos={KNOWN}
          saved={{}}
          firstRun
          onSave={onSave}
          onClose={onClose}
          {...overrides}
        />
      </ThemeContext.Provider>
    ),
    { width: 100, height: 36, useMouse: true, enableMouseMovement: true },
  );
  await waitForFrame(setup, "App name");
  return { setup, onSave, onClose };
}

/** The row holding it: the last line, under the banner whose title may be the same label. */
const lineOf = (frame: string, text: string) => frame.split("\n").findLast(line => line.includes(text)) ?? "";

test("the App step's rows read as the Menu's, and Esc goes back to the app without saving anything", async () => {
  const { setup, onSave, onClose } = await open();
  try {
    const frame = setup.captureCharFrame();
    expect(lineOf(frame, "Repository")).toContain("acme/storefront.git");
    expect(lineOf(frame, "App name")).toMatch(/App name\s+Enter name… optional/);
    expect(lineOf(frame, "Group ")).toMatch(/Group\s+Enter group… optional/);
    // The banner explains the selected row.
    expect(frame).toContain("The name codepulse shows for this repository");
    setup.mockInput.pressEscape();
    await eventually(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSave).not.toHaveBeenCalled();
  } finally {
    await setup.dispose();
  }
});

test("Enter edits with the list open, typing narrows it, Esc closes the list, then leaves the value as it was", async () => {
  const { setup, onClose } = await open({ saved: { appName: "old" }, firstRun: false });
  try {
    setup.mockInput.pressEnter();
    let frame = await waitForFrame(setup, "storefront");
    expect(frame).toContain("enter confirm");
    await setup.mockInput.typeText("-st");
    frame = await waitForFrame(setup, "old-st");
    expect(frame).not.toMatch(/│ shop\s+│/);
    setup.mockInput.pressEscape();
    // The list closed: its badge points down again. Two Esc presses at once would read as one alt+Esc.
    await eventually(() => expect(lineOf(setup.captureCharFrame(), "App name")).toContain("▾"));
    expect(setup.captureCharFrame()).toContain("enter confirm");
    setup.mockInput.pressEscape();
    frame = await waitForFrame(setup, "enter edit");
    expect(lineOf(frame, "App name")).toMatch(/old optional/);
    expect(onClose).not.toHaveBeenCalled();
  } finally {
    await setup.dispose();
  }
});

test("picked values show on Save, which writes them", async () => {
  const { setup, onSave } = await open({ saved: { appName: "shop" }, firstRun: false });
  try {
    // The app name's list: the folder's name, then the remote's.
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "storefront");
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter edit");
    // The groups, the fullest first.
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "payments");
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressEnter();
    const frame = await waitForFrame(setup, "enter edit");
    expect(lineOf(frame, "Group ")).toMatch(/shop optional/);
    setup.mockInput.pressTab();
    const save = await waitForFrame(setup, "Changes");
    expect(lineOf(save, "App name")).toMatch(/shop {2}→ {2}storefront/);
    expect(lineOf(save, "Group ")).toMatch(/none {2}→ {2}shop/);
    setup.mockInput.pressEnter();
    await settle();
    expect(onSave).toHaveBeenCalledWith({ group: "shop", appName: "storefront" });
  } finally {
    await setup.dispose();
  }
});

test("Enter takes what was typed when no suggestion is chosen", async () => {
  const { setup } = await open();
  try {
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "payments");
    await setup.mockInput.typeText("pay-team");
    await waitForFrame(setup, "pay-team");
    setup.mockInput.pressEnter();
    const frame = await waitForFrame(setup, "enter edit");
    expect(lineOf(frame, "Group ")).toMatch(/pay-team optional/);
  } finally {
    await setup.dispose();
  }
});

test("a click selects a row, a second edits it, and a click on a suggestion takes it", async () => {
  const { setup } = await open();
  try {
    const rowY = () =>
      setup
        .captureCharFrame()
        .split("\n")
        .findLastIndex(line => line.includes("Group "));
    await setup.mockMouse.click(30, rowY());
    await waitForFrame(setup, "Puts this repository with others");
    await setup.mockMouse.click(30, rowY());
    let frame = await waitForFrame(setup, "payments");
    const at = frame.split("\n").findIndex(line => line.includes("payments"));
    await setup.mockMouse.click(frame.split("\n")[at].indexOf("payments"), at);
    frame = await waitForFrame(setup, "enter edit");
    expect(lineOf(frame, "Group ")).toMatch(/payments optional/);
  } finally {
    await setup.dispose();
  }
});

test("a value with nothing to suggest is an input alone, without ▾", async () => {
  const { setup } = await open({ knownRepos: [] });
  try {
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressEnter();
    const frame = await waitForFrame(setup, "enter confirm");
    expect(lineOf(frame, "Group ")).not.toContain("▾");
    expect(lineOf(frame, "Group ")).not.toContain("▴");
  } finally {
    await setup.dispose();
  }
});
