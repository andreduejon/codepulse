import { expect, mock, spyOn, test } from "bun:test";
import { RGBA } from "@opentui/core";
import { DEFAULT_DASHBOARD_SETTINGS } from "../../core/dashboard-settings";
import { type JenkinsSettings, jenkinsProvider } from "../../core/jenkins/definition";
import { JENKINS_ID } from "../../core/jenkins/id";
import type { Requirement, ToolCheck } from "../../core/requirements";
import type { SettingsSection } from "../../core/settings/provider-section";
import { testRender } from "../../testing/render";
import { eventually, settle, waitFor, waitForFrame } from "../../testing/wait";
import { defaultPorts } from "../context/ports";
import { SystemContext } from "../context/system";
import { createThemeState, ThemeContext } from "../context/theme";
import { buildJenkinsProviderItems, JENKINS_SETUP } from "../providers/jenkins/menu-items";
import type { ProviderSetup } from "../providers/module";
import type { RepositoryPreferences } from "../settings/repository-preferences";
import { cutValue } from "./dropdown-field";
import GuidedSetup, {
  type GuidedSetupProps,
  type GuidedSetupValues,
  neededPhrase,
  type SetupProvider,
} from "./guided-setup";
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

/** The clipboard Enter on a list's entry copies to: never the machine's own in a test. */
const copied = mock((_text: string) => true);

/** The setup, on General (`welcome`: on Welcome, where it opens, Copy from there). */
async function open(overrides: Partial<GuidedSetupProps> = {}, start: "general" | "welcome" = "general") {
  const onSave = mock((_values: GuidedSetupValues) => true);
  const onClose = mock(() => {});
  const setup = await testRender(
    () => (
      <SystemContext.Provider value={{ ...defaultPorts().system, copyToClipboard: copied }}>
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
            views={[
              { id: "git", name: "Git" },
              { id: "dashboard", name: "Dashboard" },
              { id: JENKINS_ID, name: "Jenkins" },
            ]}
            providers={[]}
            dashboard={DEFAULT_DASHBOARD_SETTINGS}
            sources={[]}
            firstRun
            onSave={onSave}
            onClose={onClose}
            {...overrides}
          />
        </ThemeContext.Provider>
      </SystemContext.Provider>
    ),
    { width: 100, height: 40, useMouse: true, enableMouseMovement: true },
  );
  await waitForFrame(setup, "codepulse shows the builds");
  if (start === "general") {
    setup.mockInput.pressTab();
    await waitForFrame(setup, "App name");
    // The step opens on Group, the first row that changes something: the tests count their moves from Origin.
    setup.mockInput.pressArrow("up");
    setup.mockInput.pressArrow("up");
    await waitForFrame(setup, "The remote this repository fetches from");
  }
  return { setup, onSave, onClose };
}

/** The row holding it: the last line, under the banner whose title may be the same label. */
const lineOf = (frame: string, text: string) => frame.split("\n").findLast(line => line.includes(text)) ?? "";

const press = async (
  setup: Awaited<ReturnType<typeof open>>["setup"],
  key: "down" | "up" | "left" | "right",
  times = 1,
) => {
  for (let at = 0; at < times; at++) setup.mockInput.pressArrow(key);
  await settle(setup);
};

test("the Repository step shows the Menu's sections, and Esc goes back to the app without saving anything", async () => {
  const { setup, onSave, onClose } = await open({}, "welcome");
  try {
    setup.mockInput.pressTab();
    const frame = await waitForFrame(setup, "App name");
    for (const row of ["Repository", "Origin", "Path", "Group", "App name"]) expect(frame).toContain(row);
    expect(frame).toContain("git@github.com:acme/storefront.git");
    expect(lineOf(frame, "Group ")).toMatch(/Group\s+Enter group…\s*$/);
    expect(lineOf(frame, "App name")).toMatch(/App name\s+Enter name…\s*$/);
    // Group is selected first, the first row that changes something (Origin and Path only copy), and the banner
    // explains it.
    expect(frame).toContain("Repositories in one group");
    expect(frame).toContain("enter edit");
    setup.mockInput.pressEscape();
    await eventually(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSave).not.toHaveBeenCalled();
  } finally {
    await setup.dispose();
  }
});

test("the remote and the folder are explained, and Enter copies them, as the Menu's", async () => {
  const { setup } = await open();
  try {
    await press(setup, "down");
    let frame = await waitForFrame(setup, "The repository's folder");
    // As the Menu's footer: what Enter does, switching steps and moving, then leaving on a line of its own: all of it
    // is wider than the card. Its right edge the card's.
    const footer = frame.split("\n");
    const first = footer.findIndex(line => line.includes("enter copy · ←/→ switch step · ↑/↓ navigate"));
    expect(footer[first + 1]).toMatch(/esc close · q quit\s*$/);
    expect(footer[first + 1]?.trimEnd().length).toBe(footer[first]?.trimEnd().length);
    setup.mockInput.pressEnter();
    frame = await waitForFrame(setup, "✓ copied");
    expect(lineOf(frame, "Path")).toContain("✓ copied");
    expect(copied).toHaveBeenCalledWith("/code/shop");
    expect(frame).not.toContain("enter confirm");
    // ←/→ switch steps, as the Menu's tabs.
    await press(setup, "right");
    await waitForFrame(setup, "Predefined");
    await press(setup, "left");
    await waitForFrame(setup, "App name");
  } finally {
    await setup.dispose();
  }
});

test("Enter edits a label with its list open, Esc closes the list, typing what no value holds hides ▾, Esc then leaves", async () => {
  const { setup, onClose } = await open({ saved: { appName: "old" }, firstRun: false });
  try {
    await press(setup, "down", 3);
    setup.mockInput.pressEnter();
    // The list starts closed: ↓ opens it.
    let frame = await waitForFrame(setup, "↓ open list");
    expect(frame).not.toContain("│ storefront");
    await press(setup, "down");
    frame = await waitForFrame(setup, "│ storefront");
    // Each value notes where it comes from, muted after it. The folder's name isn't offered: it shows without one.
    expect(lineOf(frame, "│ storefront")).toContain("name on the remote");
    expect(frame).not.toMatch(/│ shop\s/);
    // Open, the footer says what ↑/↓ and Esc do in it.
    expect(frame).toContain("enter confirm · ↑/↓ navigate · esc close list");
    setup.mockInput.pressEscape();
    // The list closed: its badge points down again. Two Esc presses at once would read as one alt+Esc.
    await eventually(() => expect(lineOf(setup.captureCharFrame(), "App name")).toContain("▾"));
    // Typed so nothing matches: no ▾, nothing to open.
    await setup.mockInput.typeText("x");
    frame = await waitForFrame(setup, "oldx");
    expect(lineOf(frame, "App name")).not.toMatch(/[▾▴]/);
    expect(frame).not.toContain("↓ open list");
    setup.mockInput.pressEscape();
    frame = await waitForFrame(setup, "esc close");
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
    const frame = await waitForFrame(setup, "esc close");
    expect(lineOf(frame, "Group ")).toMatch(/pay-team\s*$/);
  } finally {
    await setup.dispose();
  }
});

test("a value typed that no suggestion holds leaves nothing to open, and the footer offers no list", async () => {
  const { setup } = await open();
  try {
    await press(setup, "down", 2);
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "↓ open list");
    await setup.mockInput.typeText("zzzz");
    const frame = await waitForFrame(setup, shown => lineOf(shown, "Group").includes("zzzz"));
    expect(frame).toContain("enter confirm · esc cancel");
    expect(frame).not.toContain("open list");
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
    await waitForFrame(setup, "in one view");
    await eventually(() => expect(shown.at(-1)).toBe("nord"));
    // A change made: the first Esc asks, the second leaves.
    setup.mockInput.pressEscape();
    await waitForFrame(setup, "Keep the defaults?");
    expect(onClose).not.toHaveBeenCalled();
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
    await waitForFrame(setup, "in one view");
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
    expect(lineOf(save, "Colour theme")).toMatch(/Codepulse Or…?\w* {2}→ {2}Nord|→ {2}Nord/);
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
      providers: {},
      dashboard: undefined,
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
    await waitForFrame(setup, "Repositories in one group");
    await setup.mockMouse.click(30, rowY());
    await waitForFrame(setup, "enter confirm");
    // A click on ▾ opens the list.
    const badgeLine = setup.captureCharFrame().split("\n")[rowY()];
    await setup.mockMouse.click(badgeLine.indexOf("▾"), rowY());
    let frame = await waitForFrame(setup, "payments");
    const at = frame.split("\n").findIndex(line => line.includes("payments"));
    await setup.mockMouse.click(frame.split("\n")[at].indexOf("payments"), at);
    frame = await waitForFrame(setup, "esc close");
    expect(lineOf(frame, "Group ")).toMatch(/payments\s*$/);
  } finally {
    await setup.dispose();
  }
});

test("Start in with Git the only view on is shown, not changed", async () => {
  const { setup } = await open({ views: [{ id: "git", name: "Git" }] });
  try {
    setup.mockInput.pressTab();
    await waitForFrame(setup, "Predefined");
    setup.mockInput.pressTab();
    await waitForFrame(setup, "in one view");
    setup.mockInput.pressTab();
    let frame = await waitForFrame(setup, "The view this repository opens in");
    expect(lineOf(frame, "Start in")).toMatch(/Start in\s+Git\s*$/);
    expect(frame).not.toContain("enter cycle");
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
    const badgesLine = (frame: string) => frame.split("\n").findIndex(line => line.includes("Theme   Dashboard"));
    const first = setup.captureCharFrame();
    for (const shown of ["Predefined", "in one view", "Start in", "Changes"]) {
      setup.mockInput.pressTab();
      const frame = await waitForFrame(setup, shown);
      expect(versionLine(frame)).toBe(versionLine(first));
      expect(badgesLine(frame)).toBe(badgesLine(first));
    }
  } finally {
    await setup.dispose();
  }
});

test("a click on esc close or q quit asks first with changes made, as the keys do", async () => {
  const { setup, onClose } = await open({ firstRun: false });
  const destroy = spyOn(setup.renderer, "destroy").mockImplementation(() => {});
  const clickOn = async (text: string) => {
    const lines = setup.captureCharFrame().split("\n");
    const y = lines.findIndex(line => line.includes(text));
    await setup.mockMouse.click((lines[y] ?? "").indexOf(text) + 1, y);
  };
  try {
    await press(setup, "down", 2);
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText("web");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "esc close");
    await clickOn("esc close");
    await waitForFrame(setup, "Close without saving?");
    expect(onClose).not.toHaveBeenCalled();
    await clickOn("q quit");
    await waitForFrame(setup, "Quit without saving?");
    expect(destroy).not.toHaveBeenCalled();
    await clickOn("esc close");
    await waitForFrame(setup, "Close without saving?");
    await clickOn("esc close");
    await eventually(() => expect(onClose).toHaveBeenCalledTimes(1));
  } finally {
    destroy.mockRestore();
    await setup.dispose();
  }
});

test("tab leaves a field being edited as Enter does, what it holds taken, and stays on the step", async () => {
  const { setup } = await open();
  try {
    await press(setup, "down", 2);
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText("web");
    setup.mockInput.pressTab();
    const frame = await waitForFrame(setup, "esc close");
    expect(frame).toContain("App name");
    expect(frame).not.toContain("Predefined");
    expect(lineOf(frame, "Group")).toMatch(/web\s*$/);
  } finally {
    await setup.dispose();
  }
});

test("a provider's badge shows a red ✗ while it still needs something, as wide as it needs", async () => {
  const theme = createThemeState().theme();
  const { setup } = await open({ providers: [jenkins({ enabled: true })] });
  const mark = () =>
    setup
      .captureSpans()
      .lines.flatMap(line => line.spans)
      .find(span => span.text === " ✗" && span.bg.equals(RGBA.fromHex(theme.backgroundElement)));
  const band = (frame: string) => lineOf(frame, "◂");
  try {
    // On Preferences, Jenkins's badge beside it.
    const before = await tabTo(setup, 4, "Start in");
    await eventually(() => expect(mark()?.fg).toEqual(RGBA.fromHex(theme.error)));
    expect(band(before)).toContain(" Jenkins ✗   Preferences ");
    // Only a provider's badge has a mark: the Dashboard, on, has none.
    expect(band(before)).not.toContain("✓");
    // Turned off: nothing missing, the ✗ gone and its room with it.
    setup.mockInput.pressTab({ shift: true });
    await waitForFrame(setup, "next to each commit");
    setup.mockInput.pressEnter();
    await tabTo(setup, 1, "Start in");
    await eventually(() => expect(mark()).toBeUndefined());
    expect(band(setup.captureCharFrame())).toContain(" Jenkins   Preferences ");
  } finally {
    await setup.dispose();
  }
});

test("q quits without saving, but a field being edited types it", async () => {
  const { setup, onSave, onClose } = await open();
  const destroy = spyOn(setup.renderer, "destroy").mockImplementation(() => {});
  try {
    expect(lineOf(setup.captureCharFrame(), "esc close")).toContain("q quit");
    await press(setup, "down", 2);
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText("q");
    await eventually(() => expect(lineOf(setup.captureCharFrame(), "Group ")).toMatch(/Group\s+q\s/));
    expect(destroy).not.toHaveBeenCalled();
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "esc close");
    // A change made: the first q asks, any other key forgets it, and q twice quits.
    await setup.mockInput.typeText("q");
    await waitForFrame(setup, "Quit without saving?");
    expect(destroy).not.toHaveBeenCalled();
    await press(setup, "down");
    await eventually(() => expect(setup.captureCharFrame()).not.toContain("Quit without saving?"));
    await setup.mockInput.typeText("q");
    await waitForFrame(setup, "Quit without saving?");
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
  const onSave = mock((_values: GuidedSetupValues) => true);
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
            views={[{ id: "git", name: "Git" }]}
            providers={[]}
            dashboard={{ ...DEFAULT_DASHBOARD_SETTINGS, enabled: false }}
            sources={[]}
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
    await waitForFrame(setup, "codepulse shows the builds");
    setup.mockInput.pressTab();
    const frame = await waitForFrame(setup, "App name");
    const y = frame.split("\n").findIndex(line => line.includes("/shop") && line.includes("…"));
    expect(y).toBeGreaterThan(0);
    await setup.mockMouse.moveTo(frame.split("\n")[y].indexOf("/shop"), y);
    const shown = await waitForFrame(setup, "┌");
    expect(shown.replace(/[\s│]/g, "")).toContain(deep);
  } finally {
    await setup.dispose();
  }
});

test("an arrow names the badges it hides under the mouse, and what a click does", async () => {
  const deep = `/code/${"nested-folder/".repeat(6)}shop`;
  const onSave = mock((_values: GuidedSetupValues) => true);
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
            views={[{ id: "git", name: "Git" }]}
            providers={[]}
            dashboard={{ ...DEFAULT_DASHBOARD_SETTINGS, enabled: false }}
            sources={[]}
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
    const frame = await waitForFrame(setup, "codepulse shows the builds");
    const y = frame.split("\n").findIndex(line => line.includes("◂"));
    const tip = (frame: string) =>
      frame
        .split("\n")
        .slice(y + 1)
        .join("\n");
    await setup.mockMouse.moveTo(frame.split("\n")[y].indexOf("▸"), y);
    const shown = await waitForFrame(setup, "click for the next step");
    expect(tip(shown)).toContain("Summary");
    expect(tip(shown)).toContain("Preferences");
    // Each click goes to the next step, the tooltip closed over it. On Dashboard, the band shows the steps to its end,
    // Preferences beside it, and the tooltip, once the mouse moves, names none hidden.
    const x = shown.split("\n")[y].indexOf("▸");
    for (let at = 0; at < 3; at++) await setup.mockMouse.click(x, y);
    const clicked = await waitForFrame(setup, frame => frame.includes("in one view"));
    expect(clicked.split("\n")[y]).toMatch(/Dashboard\s+Preferences\s+Summary/);
    expect(clicked).not.toContain("click for the next step");
    await setup.mockMouse.moveTo(x + 1, y);
    const after = await waitForFrame(setup, "click for the next step");
    expect(tip(after)).not.toContain("Summary");
    expect(tip(after)).not.toContain("Preferences");
  } finally {
    await setup.dispose();
  }
});

test("on the Summary, an arrow's tooltip opens above the band, over the banner, not over what is still needed", async () => {
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <HoverTipHost>
          <GuidedSetup
            repoPath="/code/shop"
            remoteUrl=""
            knownRepos={[]}
            saved={{}}
            preferences={PREFERENCES}
            themes={[{ id: "original", name: "Codepulse Original" }]}
            views={[{ id: "git", name: "Git" }]}
            providers={[jenkins({ enabled: true })]}
            dashboard={DEFAULT_DASHBOARD_SETTINGS}
            sources={[]}
            firstRun
            onSave={() => true}
            onClose={() => {}}
          />
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 100, height: 40, useMouse: true, enableMouseMovement: true },
  );
  try {
    await waitForFrame(setup, "codepulse shows the builds");
    for (let at = 0; at < 6; at++) setup.mockInput.pressArrow("right");
    const frame = await waitForFrame(setup, "Still needed");
    const y = frame.split("\n").findIndex(line => line.includes("◂"));
    await setup.mockMouse.moveTo(frame.split("\n")[y].indexOf("◂"), y);
    const shown = await waitForFrame(setup, "click for the previous step");
    const lines = shown.split("\n");
    expect(lines.findIndex(line => line.includes("click for the previous step"))).toBeLessThan(y);
    // What it still needs stays in view under it.
    expect(shown).toMatch(/│\s+Jenkins\s+A username and a job/);
  } finally {
    await setup.dispose();
  }
});

test("a badge cut at the band's edge ends in …, and its tooltip names it whole", async () => {
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <HoverTipHost>
          <GuidedSetup
            repoPath="/code/shop"
            remoteUrl=""
            knownRepos={[]}
            saved={{}}
            preferences={PREFERENCES}
            themes={[{ id: "original", name: "Codepulse Original" }]}
            views={[{ id: "git", name: "Git" }]}
            providers={[jenkins(), jenkins({}, { id: "jenkins-east", name: "Jenkins East" })]}
            dashboard={DEFAULT_DASHBOARD_SETTINGS}
            sources={[]}
            firstRun
            onSave={() => true}
            onClose={() => {}}
          />
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 100, height: 40, useMouse: true, enableMouseMovement: true },
  );
  try {
    await waitForFrame(setup, "codepulse shows the builds");
    // On Jenkins East: Preferences beside it, Summary cut at the band's right edge.
    for (let at = 0; at < 5; at++) setup.mockInput.pressArrow("right");
    const frame = await waitForFrame(setup, shown => /│\s+Jenkins East\s+│/.test(shown));
    const y = frame.split("\n").findIndex(line => line.includes("◂"));
    const cut = /(\w+)…/.exec(frame.split("\n")[y]);
    expect(cut?.[1]).toBe("Sum");
    await setup.mockMouse.moveTo((cut?.index ?? 0) + 1, y);
    await waitForFrame(setup, shown =>
      shown
        .split("\n")
        .slice(y + 1)
        .some(line => /│\s+Summary\s+│/.test(line)),
    );
    // A click on what shows of it goes to its step.
    await setup.mockMouse.click((cut?.index ?? 0) + 1, y);
    await waitForFrame(setup, "Changes");
  } finally {
    await setup.dispose();
  }
});

test("a click on a value changes it and selects no text, and an edited row is one colour as the Menu's", async () => {
  const { setup } = await open();
  try {
    setup.mockInput.pressTab();
    await waitForFrame(setup, "Predefined");
    await tabTo(setup, 2, "[Git]");
    const frame = setup.captureCharFrame();
    const y = frame.split("\n").findLastIndex(line => line.includes("Start in"));
    const x = frame.split("\n")[y].indexOf("[Git]") + 1;
    // Start in is selected first: a click changes it.
    await setup.mockMouse.click(x, y);
    await waitForFrame(setup, "[Dashboard]");
    expect(setup.renderer.getSelection()).toBeNull();
    // The group's field, edited: its row, input and ▾ in the same colour.
    setup.mockInput.pressTab({ shift: true });
    await waitForFrame(setup, "in one view");
    setup.mockInput.pressTab({ shift: true });
    await waitForFrame(setup, "Predefined");
    setup.mockInput.pressTab({ shift: true });
    // Back on the Repository step: on Group, its first row that changes something.
    await waitForFrame(setup, "Repositories in one group");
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

/** Jenkins as the app offers it to the setup: its own Menu rows, its token set while its variable is JENKINS_TOKEN. */
const jenkins = (
  settings: Partial<JenkinsSettings> = {},
  own: {
    id?: string;
    name?: string;
    suggestions?: Record<string, { value: string; group?: string }[]>;
    asked?: (label: string, group: string) => void;
  } = {},
): SetupProvider => ({
  id: own.id ?? JENKINS_ID,
  name: own.name ?? "Jenkins",
  settings: { ...jenkinsProvider.settings.defaults, enabled: false, ...settings },
  rows: (draft, update) =>
    buildJenkinsProviderItems(draft as JenkinsSettings, undefined, update, () => "never", {
      isSet: token => token.tokenEnvVar === "JENKINS_TOKEN",
      failure: () => null,
      ran: () => false,
    }),
  setup: JENKINS_SETUP as unknown as ProviderSetup<SettingsSection>,
  suggestions: (label, group) => {
    own.asked?.(label, group);
    return own.suggestions?.[label] ?? [];
  },
});

/** Tab until the banner says this. */
async function tabTo(setup: Awaited<ReturnType<typeof open>>["setup"], times: number, shown: string) {
  for (let at = 0; at < times; at++) setup.mockInput.pressTab();
  return waitForFrame(setup, shown);
}

test("the Dashboard and each provider have a step, Enabled first and the rest while on, and Start in offers its view", async () => {
  const { setup } = await open({ providers: [jenkins()] });
  try {
    // The Dashboard's step, then the provider's: Enabled alone while it is off.
    let frame = await tabTo(setup, 2, "in one view");
    expect(lineOf(frame, "Enabled")).toContain("[on]");
    expect(lineOf(frame, "Time window")).toContain("[7d]");
    // Enter's word as the Menu's: a switch toggles, a value cycles.
    expect(frame).toContain("enter toggle");
    await press(setup, "down");
    expect(await waitForFrame(setup, "How far back")).toContain("enter cycle");
    frame = await tabTo(setup, 1, "next to each commit");
    expect(frame).toMatch(/│\s+Jenkins\s+│\s+Shows Jenkins builds/);
    expect(lineOf(frame, "Enabled")).toContain("[off]");
    expect(frame).not.toContain("Token from");
    expect(frame).toContain("enter toggle · ←/→ switch step");
    setup.mockInput.pressEnter();
    frame = await waitForFrame(setup, "Token from");
    expect(lineOf(frame, "Enabled")).toContain("[on]");
    // Its Menu rows, what it needs first (signing in, its jobs), without headers of their own.
    const shown = ["Username", "Token from", "Token variable", "New job", "Cache count", "Fetch size", "Auto refresh"];
    const at = shown.map(row => frame.indexOf(row));
    expect(at.every(index => index > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(frame).not.toMatch(/│\s+(Sign in|Jobs|Data)\s*$/m);
    // No job yet: New job's ✗, as Username's.
    expect(lineOf(frame, "New job")).toMatch(/✗\s*│?\s*$/);
    await press(setup, "down", 6);
    frame = await waitForFrame(setup, "for this many of the newest commits");
    setup.mockInput.pressEnter();
    frame = await waitForFrame(setup, shown => lineOf(shown, "Fetch size").includes("[50]"));
    await tabTo(setup, 1, "Start in");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "[Dashboard]");
    setup.mockInput.pressEnter();
    frame = await waitForFrame(setup, "[Jenkins]");
    expect(lineOf(frame, "Start in")).toContain("[Jenkins]");
  } finally {
    await setup.dispose();
  }
});

test("a provider's rows change its draft, its list takes and forgets entries, and Save writes it", async () => {
  const job = "https://ci.example.com/job/shop";
  const { setup, onSave } = await open({
    providers: [jenkins({ enabled: true }, { suggestions: { Username: [{ value: "ci-bot" }] } })],
    firstRun: false,
  });
  try {
    await tabTo(setup, 3, "next to each commit");
    await press(setup, "down");
    await waitForFrame(setup, "The Jenkins user the token belongs to");
    // The token's variable is set: ✓, as the Menu shows it.
    expect(lineOf(setup.captureCharFrame(), "Token variable")).toMatch(/JENKINS_TOKEN ✓/);
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "↓ open list");
    // Short values: the list as wide as the field, under it.
    await press(setup, "down");
    const listed = await waitForFrame(setup, "│ ci-bot");
    const field = lineOf(listed, "Username");
    const top = listed.split("\n").find(line => line.includes("┐")) ?? "";
    // The input's text has a column of padding before it.
    expect(top.indexOf("┌")).toBe(field.indexOf("Enter username") - 1);
    // Its right edge over the ✓ or ✗ column too: no mark shows beside it.
    expect(top.lastIndexOf("┐")).toBe(field.indexOf("▴") + 3);
    await setup.mockInput.typeText("ci-bot");
    setup.mockInput.pressEnter();
    let frame = await waitForFrame(setup, "esc close");
    expect(lineOf(frame, "Username")).toMatch(/ci-bot ✓/);
    await press(setup, "down", 3);
    await waitForFrame(setup, "The address of a Jenkins job");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText(job);
    setup.mockInput.pressEnter();
    // Listed, and the field open again, empty, for the next one: Esc keeps it, so it says done, not cancel.
    frame = await waitForFrame(setup, `· ${job}`);
    expect(frame).toContain("enter confirm · esc done");
    expect(lineOf(frame, "New job")).not.toContain("job/shop");
    // The same job again: refused, the field stays open, as the Menu's.
    await setup.mockInput.typeText(job);
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "The list has this job already.");
    expect(setup.captureCharFrame()).toContain("enter confirm");
    setup.mockInput.pressEscape();
    await waitForFrame(setup, "esc close");
    // Enter on the field left empty closes it, adding nothing.
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "esc close");
    expect(setup.captureCharFrame().split(`· ${job}`).length).toBe(2);
    // The entry: Enter copies it, to add again changed, and f forgets it.
    await press(setup, "down");
    frame = await waitForFrame(setup, "enter copy · f remove");
    setup.mockInput.pressEnter();
    frame = await waitForFrame(setup, "✓ copied");
    expect(copied).toHaveBeenCalledWith(job);
    await setup.mockInput.typeText("f");
    await eventually(() => expect(setup.captureCharFrame()).not.toContain(`· ${job}`));
    // The cursor goes back to New job, the list's row left.
    await waitForFrame(setup, "The address of a Jenkins job");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText(job);
    setup.mockInput.pressEnter();
    await waitForFrame(setup, `· ${job}`);
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "esc close");
    const save = await tabTo(setup, 2, "Changes");
    // Under the provider's name, the arrows in one column, a job added as such.
    expect(save).toMatch(
      /│ {5}Jenkins\s*\n.*│ {7}Username {3}none {2}→ {2}ci-bot\s*\n.*│ {7}Job added {2}https:\/\/ci\.example\.com\/job\/shop/,
    );
    setup.mockInput.pressEnter();
    await settle();
    const values = onSave.mock.calls[0]?.[0];
    expect(values?.providers[JENKINS_ID]).toMatchObject({ enabled: true, username: "ci-bot", jobs: [{ url: job }] });
    expect(values?.dashboard).toBeUndefined();
  } finally {
    await setup.dispose();
  }
});

test("the steps show in one band, an arrow at each end when they need more room", async () => {
  const names = ["North", "South", "East", "West"];
  const providers = names.map(name => jenkins({}, { id: `jenkins-${name}`, name: `Jenkins ${name}` }));
  const { setup } = await open({ providers });
  const band = (frame: string) => lineOf(frame, "◂");
  const banner = (name: string) => (shown: string) =>
    new RegExp(`│\\s+${name}\\s+│\\s+Shows ${name} builds`).test(shown);
  const clickAt = async (text: string) => {
    const lines = setup.captureCharFrame().split("\n");
    const y = lines.findIndex(line => line.includes("◂"));
    await setup.mockMouse.click(lines[y].indexOf(text) + 1, y);
  };
  try {
    const versionLine = (frame: string) => frame.split("\n").findIndex(line => /v\d+\.\d+\.\d+/.test(line));
    let frame = setup.captureCharFrame();
    const before = versionLine(frame);
    // From the start: the first badges, the last cut at the band's edge, an arrow at each end.
    expect(band(frame)).toMatch(/│\s+◂\s+Welcome\s+Repository\s+Theme\s+Dashboard\s/);
    expect(band(frame)).toMatch(/ ▸ \s*$/);
    await tabTo(setup, 3, "next to each commit");
    for (const name of names) {
      setup.mockInput.pressEnter();
      await waitForFrame(setup, shown => banner(`Jenkins ${name}`)(shown) && shown.includes("Token from"));
      setup.mockInput.pressTab();
    }
    // All on: the card where it was.
    frame = await waitForFrame(setup, "Start in");
    // Every badge shows at least three letters of its name: none is cut to a scrap.
    const badges = (shown: string) =>
      band(shown)
        .replace(/^.*◂/, "")
        .replace(/▸.*$/, "")
        .trim()
        .split(/\s{2,}/);
    for (const badge of badges(frame)) expect(badge.replace(/[^A-Za-z]/g, "").length).toBeGreaterThanOrEqual(3);
    expect(versionLine(frame)).toBe(before);
    // The band starts on a badge: never one cut on the left.
    expect(badges(frame)[0]).not.toContain("…");
    // ◂ goes to the previous step, the band moving a badge at a time as little as shows it with its neighbours: the
    // step before it too, where ◂ goes next.
    await clickAt("◂");
    frame = await waitForFrame(setup, banner("Jenkins West"));
    expect(band(frame)).toMatch(/Jenkins East ✗\s+Jenkins West ✗\s+Prefer/);
    await clickAt("◂");
    frame = await waitForFrame(setup, banner("Jenkins East"));
    expect(band(frame)).toMatch(/Jenkins South ✗\s+Jenkins East ✗\s+Jenkins…/);
    // A click on a badge goes to its step.
    await clickAt("South");
    await waitForFrame(setup, banner("Jenkins South"));
    // On the first step, ◂ has nowhere to go: a click on it changes nothing.
    await press(setup, "left", 6);
    await waitForFrame(setup, "Welcome");
    await clickAt("◂");
    await settle(setup);
    expect(setup.captureCharFrame()).toContain("codepulse shows the builds");
  } finally {
    await setup.dispose();
  }
});

test("Start in on a view turned off again is Git: the Summary and Save agree, nothing to write", async () => {
  const { setup, onSave } = await open({ providers: [jenkins()] });
  try {
    await tabTo(setup, 3, "next to each commit");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "Token from");
    await tabTo(setup, 1, "The view this repository opens in");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "[Dashboard]");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "[Jenkins]");
    // Jenkins off: Start in shows Git, as the app opens it.
    setup.mockInput.pressTab({ shift: true });
    await waitForFrame(setup, "next to each commit");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, shown => !shown.includes("Token from"));
    const summary = await tabTo(setup, 2, "Changes");
    // A header, and None under it.
    expect(summary).toMatch(/│ {5}Changes\s*\n.*│ {5}None/);
    setup.mockInput.pressEnter();
    await waitFor(() => onSave.mock.calls.length > 0);
    expect(onSave.mock.calls[0]?.[0].changed).toEqual({});
  } finally {
    await setup.dispose();
  }
});

test("what changed on a provider then turned off is listed, as Save writes it", async () => {
  const { setup } = await open({ providers: [jenkins({ enabled: true })], firstRun: false });
  try {
    await tabTo(setup, 3, "next to each commit");
    await press(setup, "down");
    await waitForFrame(setup, "The Jenkins user the token belongs to");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText("ci-bot");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "esc close");
    await press(setup, "up");
    await waitForFrame(setup, "next to each commit");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, shown => !shown.includes("Token from"));
    const summary = await tabTo(setup, 2, "Changes");
    // Under its name: turned off, then what changed while it was on.
    expect(summary).toMatch(
      /│ {5}Jenkins\s*\n.*│ {7}Enabled\s+on {2}→ {2}off\s*\n.*│ {7}Username\s+none {2}→ {2}ci-bot/,
    );
  } finally {
    await setup.dispose();
  }
});

test("a field left for another step keeps what was typed, as the Menu's does", async () => {
  const { setup } = await open();
  try {
    await press(setup, "down", 2);
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText("mygroup");
    // ▸ goes to the next step; back on General, the group holds what was typed.
    const lines = setup.captureCharFrame().split("\n");
    const y = lines.findIndex(line => line.includes("▸"));
    await setup.mockMouse.click(lines[y]?.indexOf("▸") ?? 0, y);
    await waitForFrame(setup, "Predefined");
    await press(setup, "left");
    const general = await waitForFrame(setup, "App name");
    expect(lineOf(general, "Group")).toMatch(/mygroup\s*$/);
  } finally {
    await setup.dispose();
  }
});

test("a value a field refuses keeps it open, and the banner says so until it changes", async () => {
  const { setup } = await open({ providers: [jenkins({ enabled: true })] });
  try {
    await tabTo(setup, 3, "next to each commit");
    await press(setup, "down", 3);
    await waitForFrame(setup, "The environment variable holding the token");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText(" x");
    setup.mockInput.pressEnter();
    const frame = await waitForFrame(setup, "Not a valid variable name");
    expect(frame).toContain("enter confirm");
    expect(lineOf(frame, "Token variable")).toContain("✗");
    await setup.mockInput.typeText("y");
    await eventually(() => expect(setup.captureCharFrame()).not.toContain("Not a valid"));
  } finally {
    await setup.dispose();
  }
});

test("a list's new entry it already has (with a trailing slash too) is refused, and the banner says it is in the list", async () => {
  const job = "https://ci.example.com/job/shop";
  const { setup } = await open({ providers: [jenkins({ enabled: true, jobs: [{ url: job }] })] });
  try {
    await tabTo(setup, 3, "next to each commit");
    await press(setup, "down", 4);
    await waitForFrame(setup, "The address of a Jenkins job");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText(`${job}/`);
    setup.mockInput.pressEnter();
    const frame = await waitForFrame(setup, "Already listed");
    expect(frame).toContain("The list has this job already.");
  } finally {
    await setup.dispose();
  }
});

test("New job with every suggestion already listed has no list, and its footer offers none", async () => {
  const job = "https://ci.example.com/job/shop";
  const { setup } = await open({
    providers: [jenkins({ enabled: true, jobs: [{ url: job }] }, { suggestions: { "New job": [{ value: job }] } })],
  });
  try {
    await tabTo(setup, 3, "next to each commit");
    await press(setup, "down", 4);
    await waitForFrame(setup, "The address of a Jenkins job");
    setup.mockInput.pressEnter();
    const frame = await waitForFrame(setup, "enter confirm");
    expect(frame).not.toContain("open list");
    expect(lineOf(frame, "New job")).not.toContain("▾");
  } finally {
    await setup.dispose();
  }
});

test("Esc on New job adds what it holds, as leaving it does: the footer says cancel until there is something to add", async () => {
  const job = "https://ci.example.com/job/shop";
  const { setup, onSave } = await open({ providers: [jenkins({ enabled: true })] });
  try {
    await tabTo(setup, 3, "next to each commit");
    await press(setup, "down", 4);
    await waitForFrame(setup, "The address of a Jenkins job");
    setup.mockInput.pressEnter();
    let frame = await waitForFrame(setup, "enter confirm");
    expect(frame).toContain("esc cancel");
    // Something it wouldn't take: Esc drops it, so it still cancels.
    await setup.mockInput.typeText("x");
    frame = await waitForFrame(setup, shown => lineOf(shown, "New job").includes("x"));
    expect(frame).toContain("esc cancel");
    setup.mockInput.pressBackspace();
    await setup.mockInput.typeText(job);
    await waitForFrame(setup, "esc done");
    setup.mockInput.pressEscape();
    frame = await waitForFrame(setup, `· ${job}`);
    expect(frame).toContain("esc close");
    const summary = await tabTo(setup, 2, "Changes");
    expect(lineOf(summary, "Job added")).toContain("job/shop");
    setup.mockInput.pressEnter();
    await waitFor(() => onSave.mock.calls.length > 0);
    expect(onSave.mock.calls[0]?.[0].providers[JENKINS_ID]).toMatchObject({ jobs: [{ url: job }] });
  } finally {
    await setup.dispose();
  }
});

test("a provider copied but left off says it stays off once, above its changes", async () => {
  const source = {
    name: "shop-web",
    preferences: PREFERENCES,
    dashboard: DEFAULT_DASHBOARD_SETTINGS,
    providers: { [JENKINS_ID]: { ...jenkinsProvider.settings.defaults, enabled: false, username: "ci-bot" } },
  };
  const { setup } = await open({ providers: [jenkins()], sources: [source] }, "welcome");
  try {
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "│ shop-web");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "Copied from shop-web");
    for (let at = 0; at < 6; at++) setup.mockInput.pressArrow("right");
    const summary = await waitForFrame(setup, "Changes");
    expect(summary).toMatch(/│ {5}Jenkins {2}stays off\s*\n.*│ {7}Username\s+none {2}→ {2}ci-bot/);
    expect(summary).not.toContain("(off)");
  } finally {
    await setup.dispose();
  }
});

test("Copy from a repository without a group copies that too: the group typed before it goes", async () => {
  const source = { name: "notes", preferences: PREFERENCES, dashboard: DEFAULT_DASHBOARD_SETTINGS, providers: {} };
  const { setup } = await open({ sources: [source] });
  try {
    await press(setup, "down", 2);
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText("mine");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, shown => lineOf(shown, "Group ").includes("mine"));
    await press(setup, "left");
    await waitForFrame(setup, "codepulse shows the builds");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "│ notes");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "Copied from notes");
    const frame = await tabTo(setup, 1, "App name");
    expect(lineOf(frame, "Group ")).not.toContain("mine");
  } finally {
    await setup.dispose();
  }
});

test("Welcome names the providers, each with a step of its own", async () => {
  const { setup } = await open(
    { providers: [jenkins(), jenkins({}, { id: "jenkins-east", name: "Jenkins East" })] },
    "welcome",
  );
  try {
    const frame = setup.captureCharFrame();
    expect(frame.replace(/\s*\n\s*│?\s*/g, " ")).toContain(
      "Each provider (Jenkins, Jenkins East) has a step of its own.",
    );
  } finally {
    await setup.dispose();
  }
});

test("a list's note never widens it over the label: it takes what the value leaves", async () => {
  const { setup } = await open();
  try {
    await press(setup, "down", 2);
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "↓ open list");
    await press(setup, "down");
    const frame = await waitForFrame(setup, "│ payments");
    const field = lineOf(frame, "Group ");
    const top = frame.split("\n").find(line => line.includes("┐")) ?? "";
    expect(top.indexOf("┌")).toBe(field.indexOf("Enter group") - 1);
    expect(lineOf(frame, "│ shop ")).toContain("shop-web");
  } finally {
    await setup.dispose();
  }
});

test("a list cuts an address without its scheme first, as the Summary does", () => {
  expect(cutValue("https://jenkins.example.com/job/shop-web", 34)).toBe("jenkins.example.com/job/shop-web");
  expect(cutValue("https://jenkins.example.com/job/shop-web", 20)).toBe("…le.com/job/shop-web");
  expect(cutValue("https://x.io/a", 40)).toBe("https://x.io/a");
  expect(cutValue("a long group name", 8)).toBe("a long …");
});

test("what a provider still needs: its settings, then the tools it lacks by their names", () => {
  expect(neededPhrase(["Username", "a job"])).toBe("A username and a job");
  expect(neededPhrase(["Token variable"], ["Java", "Maven"])).toBe("A token variable, Java and Maven");
  expect(neededPhrase([], ["the Snyk CLI"])).toBe("The Snyk CLI");
  expect(neededPhrase([], ["gh"])).toBe("gh");
});

test("a provider off says what it needs, on lists the tools it needs found or not, nothing run, and Still needed names those missing", async () => {
  const ran = mock(async (): Promise<ToolCheck> => ({ found: true, version: "x 1.0" }));
  const need = (id: string, label: string, found: boolean): Requirement => ({
    id,
    label,
    neededFor: `Jenkins needs ${label} to build.`,
    missing: `Without ${label}, nothing builds. Install ${label}.`,
    check: ran,
    locate: async () => ({ found, version: null }),
  });
  const provider: SetupProvider = {
    ...jenkins({ username: "ci-bot", jobs: [{ url: "https://ci.example.com/job/shop" }] }),
    setup: { ...(JENKINS_SETUP as unknown as ProviderSetup<SettingsSection>), needs: "a username, a token and a job" },
    requirements: settings =>
      settings.enabled === true ? [need("java", "Java", true), need("maven", "Maven", false)] : [],
  };
  const { setup } = await open({ providers: [provider] });
  try {
    let frame = await tabTo(setup, 3, "next to each commit");
    expect(frame).toContain("It needs a username, a token and a job.");
    setup.mockInput.pressEnter();
    frame = await waitForFrame(setup, "not found ✗");
    expect(frame).not.toContain("It needs");
    expect(frame).toMatch(/Requirements\s*\n.*│ {5}Java\s+found ✓\s*\n.*│ {5}Maven\s+not found ✗/);
    // The badge says it still needs something, and the row's banner what is missing without it.
    expect(frame).toMatch(/Jenkins ✗/);
    // ↑ from Enabled: the last row, Maven's.
    await press(setup, "up");
    await waitForFrame(setup, "Without Maven, nothing builds. Install Maven.");
    const summary = await tabTo(setup, 2, "Still needed");
    expect(summary).toMatch(/│\s+Jenkins\s+Maven\s*\n/);
    expect(ran).not.toHaveBeenCalled();
  } finally {
    await setup.dispose();
  }
});

test("a Save that couldn't write says so on the Summary, and Enter tries again", async () => {
  const onSave = mock((_values: GuidedSetupValues) => false);
  const { setup } = await open({ onSave });
  try {
    await tabTo(setup, 4, "Changes");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "couldn't be written");
    setup.mockInput.pressEnter();
    await waitFor(() => onSave.mock.calls.length === 2);
  } finally {
    await setup.dispose();
  }
});

test("the Summary lists what a provider turned on still needs, before the changes", async () => {
  const { setup } = await open({ providers: [jenkins()] });
  try {
    // Turned on here: a change, and what it still needs.
    await tabTo(setup, 3, "next to each commit");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "Token from");
    const summary = await tabTo(setup, 2, "Still needed");
    expect(summary).toMatch(/│\s+Jenkins\s+A username and a job\s*\n/);
    // The banner says what saving it as it is means.
    expect(summary).toContain("Enter saves anyway. A provider under Still needed");
    const lines = summary.split("\n");
    expect(lines.findIndex(line => line.includes("Still needed"))).toBeLessThan(
      lines.findIndex(line => line.includes("Changes")),
    );
  } finally {
    await setup.dispose();
  }
});

test("Copy from takes another repository's group, theme, preferences and sign-in, never its app name or its jobs", async () => {
  const source = {
    name: "shop-web",
    group: "shop",
    preferences: { ...PREFERENCES, theme: "nord", pageSize: 500 },
    dashboard: { ...DEFAULT_DASHBOARD_SETTINGS, enabled: false, windowDays: 30 as const },
    providers: {
      [JENKINS_ID]: {
        ...jenkinsProvider.settings.defaults,
        enabled: true,
        username: "ci-bot",
        jobs: [{ url: "https://ci.example.com/job/shop-web" }],
      },
    },
  };
  const { setup, onSave } = await open(
    { providers: [jenkins()], sources: [source], saved: { appName: "shop" } },
    "welcome",
  );
  try {
    // Copy from on Welcome, open on its list: one group, so no header to tell it apart.
    setup.mockInput.pressEnter();
    let frame = await waitForFrame(setup, "│ shop-web");
    expect(frame).not.toMatch(/│ shop\s+│/);
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressEnter();
    frame = await waitForFrame(setup, "esc close");
    expect(lineOf(frame, "Copy from")).toMatch(/shop-web\s*$/);
    frame = await tabTo(setup, 1, "App name");
    expect(lineOf(frame, "Group ")).toMatch(/shop\s*$/);
    // Jenkins is on, with its username, without shop-web's job.
    frame = await tabTo(setup, 3, "next to each commit");
    expect(lineOf(frame, "Enabled")).toContain("[on]");
    expect(lineOf(frame, "Username")).toMatch(/ci-bot/);
    // The Summary longer than the step: all of it, ↓ to its end.
    const shown = [await tabTo(setup, 2, "Changes")];
    for (let at = 0; at < 12 && !(shown.at(-1) ?? "").includes("↑  more"); at++) {
      await press(setup, "down");
      shown.push(setup.captureCharFrame());
    }
    const summary = shown.join("\n");
    // In the steps' order: the theme before the Dashboard and the providers.
    expect(summary.indexOf("Colour theme")).toBeLessThan(summary.indexOf("Time window"));
    expect(lineOf(summary, "Username")).toMatch(/none {2}→ {2}ci-bot/);
    expect(lineOf(summary, "Colour theme")).toMatch(/→ {2}Nord/);
    expect(lineOf(summary, "Page size")).toMatch(/200 {2}→ {2}500/);
    expect(summary).toMatch(
      /│ {5}Dashboard\s*\n.*│ {7}Enabled\s+on {2}→ {2}off\s*\n.*│ {7}Time window\s+7d {2}→ {2}30d/,
    );
    expect(summary).not.toContain("App name");
    expect(summary).not.toContain("job/shop-web");
    setup.mockInput.pressEnter();
    await waitFor(() => onSave.mock.calls.length > 0);
    const values = onSave.mock.calls[0]?.[0];
    expect(values?.appName).toBe("shop");
    expect(values?.providers[JENKINS_ID]).toMatchObject({ enabled: true, username: "ci-bot", jobs: [] });
  } finally {
    await setup.dispose();
  }
});

test("Copy from copies once per pick: its list opens on the first, Esc leaves it, the same again keeps changes, one without a group leaves none", async () => {
  const source = (name: string, group?: string) => ({
    name,
    group,
    preferences: PREFERENCES,
    dashboard: DEFAULT_DASHBOARD_SETTINGS,
    providers: {},
  });
  const { setup } = await open({ sources: [source("shop-web", "shop"), source("notes")] }, "welcome");
  const group = async () => lineOf(await tabTo(setup, 1, "App name"), "Group ");
  const back = async () => {
    await press(setup, "left");
    return waitForFrame(setup, "codepulse shows the builds");
  };
  try {
    // Welcome's banner greets until Copy from opens, then says what it takes.
    expect(setup.captureCharFrame()).toContain("New repository");
    // Esc closes the list, then the field: nothing copied.
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "│ notes");
    expect(setup.captureCharFrame()).not.toContain("New repository");
    setup.mockInput.pressEscape();
    await waitForFrame(setup, shown => !shown.includes("│ notes"));
    setup.mockInput.pressEscape();
    let frame = await waitForFrame(setup, "esc close");
    expect(frame).toContain("New repository");
    // The list opens on its first, shop-web: Enter takes it, and its group.
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "│ notes");
    setup.mockInput.pressEnter();
    // The banner says what the pick did.
    frame = await waitForFrame(setup, shown => lineOf(shown, "Copy from").includes("shop-web"));
    expect(frame).toContain("Copied from shop-web");
    expect(frame).toContain("The next steps are filled in with its settings.");
    expect(await group()).toMatch(/shop\s*$/);
    // The group changed (the step opens on Group), then shop-web picked again: copied once, the change kept.
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText("-team");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, shown => lineOf(shown, "Group ").includes("shop-team"));
    await back();
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "│ notes");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "esc close");
    expect(await group()).toMatch(/shop-team\s*$/);
    // notes, without a group: none, as notes has.
    await back();
    setup.mockInput.pressEnter();
    frame = await waitForFrame(setup, "│ notes");
    await press(setup, "down");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, shown => lineOf(shown, "Copy from").includes("notes"));
    expect(await group()).not.toContain("shop");
    // Opened again, the list is on notes, the one held: Enter keeps it, not the first.
    await back();
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "│ shop-web");
    setup.mockInput.pressEnter();
    frame = await waitForFrame(setup, "esc close");
    expect(lineOf(frame, "Copy from")).toContain("notes");
    expect(frame).toContain("Copied from notes");
  } finally {
    await setup.dispose();
  }
});

test("New job offers other repositories' jobs under muted group headers, this one's group first, not those listed", async () => {
  const listed = "https://ci.example.com/job/shop-api";
  const asked = mock((_label: string, _group: string) => {});
  const { setup } = await open({
    saved: { group: "shop" },
    providers: [
      jenkins(
        { enabled: true, jobs: [{ url: listed }] },
        {
          asked,
          suggestions: {
            "New job": [
              { value: listed, group: "shop" },
              { value: "https://ci.example.com/job/shop-web", group: "shop" },
              { value: "https://ci.example.com/job/billing", group: "Others" },
            ],
          },
        },
      ),
    ],
  });
  try {
    await tabTo(setup, 3, "next to each commit");
    await press(setup, "down", 4);
    await waitForFrame(setup, "The address of a Jenkins job");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "↓ open list");
    await press(setup, "down");
    const frame = await waitForFrame(setup, "job/billing");
    expect(asked).toHaveBeenCalledWith("New job", "shop");
    // Wider than the field as its longest address needs, growing left: each shows whole, its right edge the field's.
    expect(frame).toContain("│ https://ci.example.com/job/billing ");
    const badge = lineOf(frame, "New job").indexOf("▴");
    const border = frame.split("\n").find(line => line.includes("┐")) ?? "";
    expect(border.lastIndexOf("┐")).toBe(badge + 3);
    expect(border.indexOf("┌")).toBeLessThan(lineOf(frame, "New job").indexOf("Enter job address"));
    const lines = frame.split("\n");
    const at = (text: string) => lines.findIndex(line => line.includes(text));
    // Each header once, before its jobs. The job already listed isn't offered again.
    expect(at("│ shop ")).toBeLessThan(at("job/shop-web"));
    expect(at("job/shop-web")).toBeLessThan(at("│ Others"));
    expect(at("│ Others")).toBeLessThan(at("job/billing"));
    expect(lines.some(line => /│ \S*job\/shop-api/.test(line))).toBe(false);
    // A header is muted. The list opened on the first job, past its header: Enter adds it.
    const header = setup
      .captureSpans()
      .lines.find(line => line.spans.some(span => span.text.includes("Others")))
      ?.spans.find(span => span.text.includes("Others"));
    const job = setup
      .captureSpans()
      .lines.find(line => line.spans.some(span => span.text.includes("job/billing")))
      ?.spans.find(span => span.text.includes("job/billing"));
    expect(String(header?.fg)).not.toBe(String(job?.fg));
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "· https://ci.example.com/job/shop-web");
  } finally {
    await setup.dispose();
  }
});

test("a long list never ends on a header without its values, and its last line says which way there is more", async () => {
  const job = (name: string, group: string) => ({ value: `https://ci.example.com/job/${name}`, group });
  const { setup } = await open({
    saved: { group: "shop" },
    providers: [
      jenkins(
        { enabled: true },
        {
          suggestions: {
            "New job": [
              ...["web", "api", "admin", "search"].map(name => job(name, "shop")),
              ...["billing", "ledger", "payout"].map(name => job(name, "Others")),
            ],
          },
        },
      ),
    ],
  });
  try {
    await tabTo(setup, 3, "next to each commit");
    await press(setup, "down", 4);
    await waitForFrame(setup, "The address of a Jenkins job");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "↓ open list");
    // Open on the first: the group's four, then where Others would start an empty line, and more below.
    await press(setup, "down");
    let frame = await waitForFrame(setup, "│ ↓  more");
    expect(frame).toContain("job/search");
    expect(frame).not.toContain("│ Others");
    // An empty line between the last value shown and more.
    const shown = frame.split("\n");
    expect(shown[shown.findIndex(line => line.includes("│ ↓  more")) - 1]).toMatch(/│\s+│/);
    // The wheel scrolls it: Others and its jobs come into view, to the end (four steps: the group's header is the first line), then back. Over the more line, which stays
    // as the rows above it change (a step on a row scrolled away, before it is drawn again, reaches nothing).
    const listLine = shown.findIndex(line => line.includes("│ ↓  more"));
    const listColumn = shown[listLine]?.indexOf("more") ?? 0;
    for (let at = 0; at < 4; at++) await setup.mockMouse.scroll(listColumn, listLine, "down");
    frame = await waitForFrame(setup, "│ ↑  more");
    expect(frame).toContain("│ Others");
    expect(frame).toContain("job/ledger");
    for (let at = 0; at < 4; at++) await setup.mockMouse.scroll(listColumn, listLine, "up");
    frame = await waitForFrame(setup, "│ ↓  more");
    expect(frame).toContain("job/web");
    // The first of Others chosen: its header comes with it, more both ways.
    await press(setup, "down", 4);
    frame = await waitForFrame(setup, "│ ↑↓ more");
    const lines = frame.split("\n");
    expect(lines.findIndex(line => line.includes("│ Others"))).toBe(
      lines.findIndex(line => line.includes("job/billing")) - 1,
    );
    // The last: nothing below.
    await press(setup, "down", 2);
    frame = await waitForFrame(setup, "│ ↑  more");
    expect(frame).toContain("job/payout");
  } finally {
    await setup.dispose();
  }
});

test("Copy from lists the repositories under their groups, this one's first, those without one last", async () => {
  const source = (name: string, group?: string) => ({
    name,
    group,
    preferences: PREFERENCES,
    dashboard: DEFAULT_DASHBOARD_SETTINGS,
    providers: {},
  });
  const { setup } = await open(
    {
      saved: { group: "shop" },
      firstRun: false,
      sources: [source("billing", "payments"), source("notes"), source("shop-web", "shop")],
    },
    "welcome",
  );
  try {
    setup.mockInput.pressEnter();
    const frame = await waitForFrame(setup, "│ notes");
    const order = ["│ shop ", "│ shop-web", "│ payments", "│ billing", "│ No group", "│ notes"].map(text =>
      frame.split("\n").findIndex(line => line.includes(text)),
    );
    expect(order.every(index => index > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  } finally {
    await setup.dispose();
  }
});

test("without another repository's settings, Welcome has no Copy from, and its banner greets a new repository", async () => {
  const { setup } = await open({}, "welcome");
  try {
    const frame = setup.captureCharFrame();
    expect(frame).toContain("codepulse shows the builds");
    expect(frame).toContain("New repository");
    expect(frame).toContain("This repository is new to codepulse.");
    expect(frame).not.toContain("Copy from");
  } finally {
    await setup.dispose();
  }
});

test("a list longer than the step says which way there is more: below, both ways, then above at its end", async () => {
  const themes = Array.from({ length: 24 }, (_, at) => ({ id: `theme-${at}`, name: `Theme ${at}` }));
  const { setup } = await open({ themes });
  try {
    setup.mockInput.pressTab();
    await waitForFrame(setup, "│     ↓  more");
    // Up from the first wraps to the last.
    await press(setup, "up");
    await waitForFrame(setup, "↑  more");
    for (let at = 0; at < 16; at++) await press(setup, "up");
    await waitForFrame(setup, "↑↓ more");
  } finally {
    await setup.dispose();
  }
});

test("the more marker follows a step change in the frame that draws it: none on a step that fits", async () => {
  const themes = Array.from({ length: 24 }, (_, at) => ({ id: `theme-${at}`, name: `Theme ${at}` }));
  const { setup } = await open({ themes });
  try {
    setup.mockInput.pressTab();
    await waitForFrame(setup, "↓  more");
    // One frame, as an idle terminal draws after a key: no second one to put it right.
    setup.mockInput.pressTab();
    await setup.renderOnce();
    let frame = setup.captureCharFrame();
    expect(frame).toContain("in one view");
    expect(frame).not.toContain("more");
    setup.mockInput.pressTab({ shift: true });
    await setup.renderOnce();
    frame = setup.captureCharFrame();
    expect(frame).toContain("Predefined");
    expect(frame).toContain("↓  more");
  } finally {
    await setup.dispose();
  }
});

test("j and k move as ↓ and ↑, as on the project list", async () => {
  const { setup } = await open();
  try {
    await setup.mockInput.typeText("j");
    await setup.mockInput.typeText("j");
    await waitForFrame(setup, "Repositories in one group");
    await setup.mockInput.typeText("k");
    await waitForFrame(setup, "The repository's folder");
  } finally {
    await setup.dispose();
  }
});

test("a provider with no rows of its own has its step, with Enabled alone", async () => {
  const bare: SetupProvider = {
    ...jenkins(),
    id: "bare",
    name: "Bare",
    setup: { shows: "results", sections: [], explanations: {} },
  };
  const { setup } = await open({ providers: [bare] });
  try {
    await tabTo(setup, 3, "next to each commit");
    setup.mockInput.pressEnter();
    const frame = await waitForFrame(setup, shown => lineOf(shown, "Enabled").includes("[on]"));
    expect(frame).toMatch(/Dashboard\s+Bare\s+Preferences/);
    expect(frame).not.toContain("Token from");
    // Enabled alone: nowhere for ↑/↓ to go, so the footer doesn't offer it.
    expect(frame).not.toContain("↑/↓ navigate");
  } finally {
    await setup.dispose();
  }
});
