import { expect, mock, spyOn, test } from "bun:test";
import { testRender } from "../../testing/render";
import { eventually, settle, waitForFrame } from "../../testing/wait";
import { createThemeState, ThemeContext } from "../context/theme";
import type { RepositoryPreferences } from "../settings/repository-preferences";
import GuidedSetup, { type GuidedSetupProps, type GuidedSetupValues } from "./guided-setup";
import { HoverTipHost } from "./hover-tip";

const KNOWN = [
  { path: "/code/shop-web", group: "shop" },
  { path: "/code/shop-api", group: "shop" },
  { path: "/code/billing", group: "payments" },
];

const PREFERENCES: RepositoryPreferences = {
  theme: "original",
  startView: "git",
  pageSize: 200,
  showAllBranches: true,
  autoRefreshSeconds: 30,
  autoFetchSeconds: 0,
  autoFastForward: false,
  tooltips: true,
  tooltipDelayMs: 500,
};

async function open(overrides: Partial<GuidedSetupProps> = {}) {
  const onSave = mock((_values: GuidedSetupValues) => {});
  const onClose = mock(() => {});
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <GuidedSetup
          repoPath="/code/shop"
          remoteUrl="git@github.com:acme/storefront.git"
          knownRepos={KNOWN}
          saved={{}}
          preferences={PREFERENCES}
          themes={[
            { id: "original", name: "Codepulse Original" },
            { id: "nord", name: "Nord" },
          ]}
          startViews={[
            { id: "git", name: "Git" },
            { id: "dashboard", name: "Dashboard" },
          ]}
          firstRun
          onSave={onSave}
          onClose={onClose}
          {...overrides}
        />
      </ThemeContext.Provider>
    ),
    { width: 100, height: 40, useMouse: true, enableMouseMovement: true },
  );
  await waitForFrame(setup, "Labels");
  return { setup, onSave, onClose };
}

/** The row holding it: the last line, under the banner whose title may be the same label. */
const lineOf = (frame: string, text: string) => frame.split("\n").findLast(line => line.includes(text)) ?? "";

const press = async (setup: Awaited<ReturnType<typeof open>>["setup"], key: "down" | "up", times = 1) => {
  for (let at = 0; at < times; at++) setup.mockInput.pressArrow(key);
  await settle();
};

test("the Repository step shows the Menu's sections, and Esc goes back to the app without saving anything", async () => {
  const { setup, onSave, onClose } = await open();
  try {
    const frame = setup.captureCharFrame();
    for (const header of ["Origin", "Path", "Labels"]) expect(frame).toContain(header);
    expect(frame).toContain("git@github.com:acme/storefront.git");
    expect(lineOf(frame, "Group ")).toMatch(/Group\s+Enter group…\s*$/);
    expect(lineOf(frame, "App name")).toMatch(/App name\s+Enter name…\s*$/);
    // The remote is selected first, and the banner explains it.
    expect(frame).toContain("The configured remote of this repository");
    setup.mockInput.pressEscape();
    await eventually(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSave).not.toHaveBeenCalled();
  } finally {
    await setup.dispose();
  }
});

test("the remote and the folder are selected to be explained: Enter changes nothing on them", async () => {
  const { setup } = await open();
  try {
    await press(setup, "down");
    let frame = await waitForFrame(setup, "The folder this repository is read from");
    setup.mockInput.pressEnter();
    frame = await waitForFrame(setup, "The folder this repository");
    expect(frame).toContain("tab Theme · esc back");
    expect(frame).not.toContain("enter confirm");
  } finally {
    await setup.dispose();
  }
});

test("Enter edits a label with its list open, typing narrows it, Esc closes the list, then leaves the value", async () => {
  const { setup, onClose } = await open({ saved: { appName: "old" }, firstRun: false });
  try {
    await press(setup, "down", 3);
    setup.mockInput.pressEnter();
    // The list starts closed: ↓ opens it.
    let frame = await waitForFrame(setup, "↓ suggestions");
    expect(frame).not.toContain("│ storefront");
    await press(setup, "down");
    frame = await waitForFrame(setup, "│ storefront");
    await setup.mockInput.typeText("-st");
    frame = await waitForFrame(setup, "old-st");
    expect(frame).not.toMatch(/│ shop\s+│/);
    setup.mockInput.pressEscape();
    // The list closed: its badge points down again. Two Esc presses at once would read as one alt+Esc.
    await eventually(() => expect(lineOf(setup.captureCharFrame(), "App name")).toContain("▾"));
    setup.mockInput.pressEscape();
    frame = await waitForFrame(setup, "esc back");
    expect(lineOf(frame, "App name")).toMatch(/old\s*$/);
    expect(onClose).not.toHaveBeenCalled();
  } finally {
    await setup.dispose();
  }
});

test("Enter takes what was typed when no suggestion is chosen", async () => {
  const { setup } = await open();
  try {
    await press(setup, "down", 2);
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await press(setup, "down");
    await waitForFrame(setup, "payments");
    await setup.mockInput.typeText("pay-team");
    await waitForFrame(setup, "pay-team");
    setup.mockInput.pressEnter();
    const frame = await waitForFrame(setup, "esc back");
    expect(lineOf(frame, "Group ")).toMatch(/pay-team\s*$/);
  } finally {
    await setup.dispose();
  }
});

test("Theme shows each theme under the cursor, Enter picks one, and Esc shows the one the setup opened with again", async () => {
  const shown: string[] = [];
  const { setup, onClose } = await open({ previewTheme: id => shown.push(id) });
  try {
    setup.mockInput.pressTab();
    await waitForFrame(setup, "Predefined");
    await eventually(() => expect(shown.at(-1)).toBe("original"));
    await press(setup, "down");
    await eventually(() => expect(shown.at(-1)).toBe("nord"));
    setup.mockInput.pressEnter();
    await eventually(() => expect(lineOf(setup.captureCharFrame(), "Nord")).toContain("✓"));
    expect(lineOf(setup.captureCharFrame(), "Codepulse Original")).not.toContain("✓");
    // Up again: Codepulse Original shows, Nord stays picked.
    await press(setup, "up");
    await eventually(() => expect(shown.at(-1)).toBe("original"));
    setup.mockInput.pressTab();
    await waitForFrame(setup, "Start in");
    await eventually(() => expect(shown.at(-1)).toBe("nord"));
    setup.mockInput.pressEscape();
    await eventually(() => expect(onClose).toHaveBeenCalledTimes(1));
    await setup.dispose();
    expect(shown.at(-1)).toBe("original");
  } finally {
    await setup.dispose();
  }
});

test("a theme picked, a value cycled and a switch flipped: Save lists and writes them", async () => {
  const { setup, onSave } = await open({ saved: { group: "shop" }, firstRun: false });
  try {
    setup.mockInput.pressTab();
    await waitForFrame(setup, "Predefined");
    await press(setup, "down");
    setup.mockInput.pressEnter();
    await eventually(() => expect(lineOf(setup.captureCharFrame(), "Nord")).toContain("✓"));
    setup.mockInput.pressTab();
    let frame = await waitForFrame(setup, "[Git]");
    // Start in cycles to the Dashboard, Show all branches flips off.
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "[Dashboard]");
    await press(setup, "down", 2);
    setup.mockInput.pressEnter();
    frame = await waitForFrame(setup, "[off]");
    expect(lineOf(frame, "Show all branches")).toContain("[off]");
    setup.mockInput.pressTab();
    const save = await waitForFrame(setup, "Changes");
    expect(lineOf(save, "Color theme")).toMatch(/Codepulse Or…?\w* {2}→ {2}Nord|→ {2}Nord/);
    expect(lineOf(save, "Start in")).toMatch(/Git {2}→ {2}Dashboard/);
    expect(lineOf(save, "Show all branches")).toMatch(/on {2}→ {2}off/);
    expect(save).not.toContain("Group ");
    setup.mockInput.pressEnter();
    await settle();
    expect(onSave).toHaveBeenCalledWith({
      group: "shop",
      appName: "",
      preferences: { ...PREFERENCES, theme: "nord", startView: "dashboard", showAllBranches: false },
      changed: { theme: "nord", startView: "dashboard", showAllBranches: false },
    });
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
    await waitForFrame(setup, "Repositories of one group");
    await setup.mockMouse.click(30, rowY());
    await waitForFrame(setup, "enter confirm");
    // A click on ▾ opens the list.
    const badgeLine = setup.captureCharFrame().split("\n")[rowY()];
    await setup.mockMouse.click(badgeLine.indexOf("▾"), rowY());
    let frame = await waitForFrame(setup, "payments");
    const at = frame.split("\n").findIndex(line => line.includes("payments"));
    await setup.mockMouse.click(frame.split("\n")[at].indexOf("payments"), at);
    frame = await waitForFrame(setup, "esc back");
    expect(lineOf(frame, "Group ")).toMatch(/payments\s*$/);
  } finally {
    await setup.dispose();
  }
});

test("Start in with Git the only view on is shown, not changed", async () => {
  const { setup } = await open({ startViews: [{ id: "git", name: "Git" }] });
  try {
    setup.mockInput.pressTab();
    await waitForFrame(setup, "Predefined");
    setup.mockInput.pressTab();
    let frame = await waitForFrame(setup, "depend on activated providers");
    expect(lineOf(frame, "Start in")).toMatch(/Start in\s+Git\s*$/);
    expect(frame).not.toContain("enter change");
    setup.mockInput.pressEnter();
    frame = await waitForFrame(setup, "Page size");
    expect(lineOf(frame, "Start in")).toMatch(/Start in\s+Git\s*$/);
  } finally {
    await setup.dispose();
  }
});

test("every step is as tall as the tallest: the banner and the card stay where they are", async () => {
  const { setup } = await open();
  try {
    const versionLine = (frame: string) => frame.split("\n").findIndex(line => /v\d+\.\d+\.\d+/.test(line));
    const badgesLine = (frame: string) => frame.split("\n").findIndex(line => line.includes("Repository   Theme"));
    const first = setup.captureCharFrame();
    for (const shown of ["Predefined", "Start in", "Changes"]) {
      setup.mockInput.pressTab();
      const frame = await waitForFrame(setup, shown);
      expect(versionLine(frame)).toBe(versionLine(first));
      expect(badgesLine(frame)).toBe(badgesLine(first));
    }
  } finally {
    await setup.dispose();
  }
});

test("q quits without saving, but a field being edited types it", async () => {
  const { setup, onSave, onClose } = await open();
  const destroy = spyOn(setup.renderer, "destroy").mockImplementation(() => {});
  try {
    expect(lineOf(setup.captureCharFrame(), "esc back")).toContain("q quit");
    await press(setup, "down", 2);
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText("q");
    await eventually(() => expect(lineOf(setup.captureCharFrame(), "Group ")).toMatch(/Group\s+q\s/));
    expect(destroy).not.toHaveBeenCalled();
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "esc back");
    await setup.mockInput.typeText("q");
    await eventually(() => expect(destroy).toHaveBeenCalledTimes(1));
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  } finally {
    destroy.mockRestore();
    await setup.dispose();
  }
});

test("a label with nothing to suggest is an input alone, without ▾", async () => {
  const { setup } = await open({ knownRepos: [] });
  try {
    await press(setup, "down", 2);
    setup.mockInput.pressEnter();
    const frame = await waitForFrame(setup, "enter confirm");
    expect(lineOf(frame, "Group ")).not.toContain("▾");
    expect(lineOf(frame, "Group ")).not.toContain("▴");
  } finally {
    await setup.dispose();
  }
});

test("a cut value shows whole in a tooltip under the mouse", async () => {
  const deep = `/code/${"nested-folder/".repeat(6)}shop`;
  const onSave = mock((_values: GuidedSetupValues) => {});
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <HoverTipHost>
          <GuidedSetup
            repoPath={deep}
            remoteUrl=""
            knownRepos={[]}
            saved={{}}
            preferences={PREFERENCES}
            themes={[{ id: "original", name: "Codepulse Original" }]}
            startViews={[{ id: "git", name: "Git" }]}
            firstRun
            onSave={onSave}
            onClose={() => {}}
          />
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 100, height: 40, useMouse: true, enableMouseMovement: true },
  );
  try {
    const frame = await waitForFrame(setup, "Labels");
    const y = frame.split("\n").findIndex(line => line.includes("/shop") && line.includes("…"));
    expect(y).toBeGreaterThan(0);
    await setup.mockMouse.moveTo(frame.split("\n")[y].indexOf("/shop"), y);
    const shown = await waitForFrame(setup, "┌");
    expect(shown.replace(/[\s│]/g, "")).toContain(deep);
  } finally {
    await setup.dispose();
  }
});

test("a click on a value changes it and selects no text, and an edited row is one colour as the Menu's", async () => {
  const { setup } = await open();
  try {
    setup.mockInput.pressTab();
    await waitForFrame(setup, "Predefined");
    setup.mockInput.pressTab();
    const frame = await waitForFrame(setup, "[Git]");
    const y = frame.split("\n").findLastIndex(line => line.includes("Start in"));
    const x = frame.split("\n")[y].indexOf("[Git]") + 1;
    // Start in is selected first: a click changes it.
    await setup.mockMouse.click(x, y);
    await waitForFrame(setup, "[Dashboard]");
    expect(setup.renderer.getSelection()).toBeNull();
    // The group's field, edited: its row, input and ▾ in the same colour.
    setup.mockInput.pressTab({ shift: true });
    await waitForFrame(setup, "Predefined");
    setup.mockInput.pressTab({ shift: true });
    await waitForFrame(setup, "Labels");
    await press(setup, "down", 2);
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    const row = setup.captureSpans().lines.findLast(line =>
      line.spans
        .map(span => span.text)
        .join("")
        .includes("Enter group…"),
    );
    const backgrounds = new Set(
      row?.spans
        .filter(span => span.text.includes("▾") || span.text.includes("Group") || span.text.includes("Enter group"))
        .map(span => String(span.bg)),
    );
    expect(backgrounds.size).toBe(1);
  } finally {
    await setup.dispose();
  }
});
