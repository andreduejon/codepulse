import { expect, mock, spyOn, test } from "bun:test";
import { type JenkinsSettings, jenkinsProvider } from "../../core/jenkins/definition";
import { JENKINS_ID } from "../../core/jenkins/id";
import type { SettingsSection } from "../../core/settings/provider-section";
import { testRender } from "../../testing/render";
import { eventually, settle, waitFor, waitForFrame } from "../../testing/wait";
import { createThemeState, ThemeContext } from "../context/theme";
import { buildJenkinsProviderItems, JENKINS_SETUP } from "../providers/jenkins/menu-items";
import type { ProviderSetup } from "../providers/module";
import type { RepositoryPreferences } from "../settings/repository-preferences";
import GuidedSetup, { type GuidedSetupProps, type GuidedSetupValues, type SetupProvider } from "./guided-setup";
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
  const onSave = mock((_values: GuidedSetupValues) => true);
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
          views={[
            { id: "git", name: "Git" },
            { id: "dashboard", name: "Dashboard" },
            { id: JENKINS_ID, name: "Jenkins" },
          ]}
          providers={[]}
          dashboardEnabled
          sources={[]}
          firstRun
          onSave={onSave}
          onClose={onClose}
          {...overrides}
        />
      </ThemeContext.Provider>
    ),
    { width: 100, height: 40, useMouse: true, enableMouseMovement: true },
  );
  await waitForFrame(setup, "App name");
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
  await settle();
};

test("the Repository step shows the Menu's sections, and Esc goes back to the app without saving anything", async () => {
  const { setup, onSave, onClose } = await open();
  try {
    const frame = setup.captureCharFrame();
    for (const row of ["Repository", "Origin", "Path", "Group", "App name"]) expect(frame).toContain(row);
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
    // As the Menu's footer: no action on it, then switching steps, moving and leaving.
    expect(frame).toContain("←/→ switch step · ↑/↓ navigate · esc back · q quit");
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
    await waitForFrame(setup, "in one view");
    await eventually(() => expect(shown.at(-1)).toBe("nord"));
    // A change made: the first Esc asks, the second leaves.
    setup.mockInput.pressEscape();
    await waitForFrame(setup, "Leave without saving?");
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
      dashboardEnabled: undefined,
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
  const { setup } = await open({ views: [{ id: "git", name: "Git" }] });
  try {
    setup.mockInput.pressTab();
    await waitForFrame(setup, "Predefined");
    setup.mockInput.pressTab();
    await waitForFrame(setup, "in one view");
    setup.mockInput.pressTab();
    let frame = await waitForFrame(setup, "The view this repository opens in");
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
    const badgesLine = (frame: string) => frame.split("\n").findIndex(line => line.includes("Theme   Providers"));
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
            dashboardEnabled={false}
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
    await waitForFrame(setup, "App name");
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

/** Jenkins as the app offers it to the setup: its own Menu rows, its token set while its variable is JENKINS_TOKEN. */
const jenkins = (
  settings: Partial<JenkinsSettings> = {},
  own: { id?: string; name?: string; suggestions?: Record<string, { value: string; note: string }[]> } = {},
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
  suggestions: label => own.suggestions?.[label] ?? [],
});

/** Tab until the banner says this. */
async function tabTo(setup: Awaited<ReturnType<typeof open>>["setup"], times: number, shown: string) {
  for (let at = 0; at < times; at++) setup.mockInput.pressTab();
  return waitForFrame(setup, shown);
}

test("a provider turned on gets its step before Preferences, and Start in offers its view", async () => {
  const { setup } = await open({ providers: [jenkins()] });
  try {
    // The providers first, the badge naming them, then the Dashboard.
    let frame = await tabTo(setup, 2, "to sign in");
    expect(lineOf(frame, "Enabled")).toContain("[on]");
    expect(frame).toMatch(/Jenkins\s+\[off\]/);
    expect(frame.indexOf("Jenkins ")).toBeLessThan(frame.lastIndexOf("Dashboard"));
    expect(frame).not.toMatch(/│\s+Providers\s*$/m);
    expect(frame).toContain("enter change · ←/→ switch step");
    setup.mockInput.pressEnter();
    frame = await waitForFrame(setup, shown => /Providers\s+Jenkins\s*$/m.test(shown));
    expect(frame).toMatch(/Jenkins\s+\[on\]/);
    frame = await tabTo(setup, 1, "The Jenkins user the token belongs to");
    for (const row of ["Sign in", "Username", "Token from", "Token ", "Jobs", "New job"]) expect(frame).toContain(row);
    // Nothing else of the Menu's: its cache, fetch size and refresh keep their defaults.
    expect(frame).not.toContain("Cache count");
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
    providers: [jenkins({ enabled: true }, { suggestions: { Username: [{ value: "ci-bot", note: "shop-web" }] } })],
    firstRun: false,
  });
  try {
    await tabTo(setup, 3, "The Jenkins user the token belongs to");
    // The token's variable is set: ✓, as the Menu shows it.
    expect(lineOf(setup.captureCharFrame(), "Token ")).toMatch(/JENKINS_TOKEN ✓/);
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "↓ suggestions");
    await setup.mockInput.typeText("ci-bot");
    setup.mockInput.pressEnter();
    let frame = await waitForFrame(setup, "esc back");
    expect(lineOf(frame, "Username")).toMatch(/ci-bot ✓/);
    await press(setup, "down", 3);
    await waitForFrame(setup, "The address of a job building this repository");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText(job);
    setup.mockInput.pressEnter();
    frame = await waitForFrame(setup, `· ${job}`);
    // The same job again: the field stays open, as the Menu's.
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText(job);
    setup.mockInput.pressEnter();
    await settle(setup);
    expect(setup.captureCharFrame()).toContain("enter confirm");
    setup.mockInput.pressEscape();
    await waitForFrame(setup, "esc back");
    // The entry: f forgets it.
    await press(setup, "down");
    frame = await waitForFrame(setup, "f forget");
    await setup.mockInput.typeText("f");
    await eventually(() => expect(setup.captureCharFrame()).not.toContain(`· ${job}`));
    // The cursor stays in the list's place: on New job, the last row left.
    await waitForFrame(setup, "The address of a job building this repository");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText(job);
    setup.mockInput.pressEnter();
    await waitForFrame(setup, `· ${job}`);
    const save = await tabTo(setup, 2, "Changes");
    expect(lineOf(save, "Jenkins Username")).toMatch(/none {2}→ {2}ci-bot/);
    expect(lineOf(save, "Jenkins Jobs")).toMatch(/none {2}→ {2}\S*job\/shop/);
    setup.mockInput.pressEnter();
    await settle();
    const values = onSave.mock.calls[0]?.[0];
    expect(values?.providers[JENKINS_ID]).toMatchObject({ enabled: true, username: "ci-bot", jobs: [{ url: job }] });
    expect(values?.dashboardEnabled).toBeUndefined();
  } finally {
    await setup.dispose();
  }
});

test("every step's badge shows, wrapped, and turning providers on doesn't move the card", async () => {
  const providers = ["North", "South", "East", "West"].map(name =>
    jenkins({}, { id: `jenkins-${name}`, name: `Jenkins ${name}` }),
  );
  const { setup } = await open({ providers });
  try {
    const versionLine = (frame: string) => frame.split("\n").findIndex(line => /v\d+\.\d+\.\d+/.test(line));
    let frame = await tabTo(setup, 2, "to sign in");
    const before = versionLine(frame);
    // None on: the five steps in two lines, an empty one between.
    const lines = frame.split("\n");
    const first = lines.findIndex(line => /General\s+Theme\s+Providers\s+Preferences/.test(line));
    expect(lines[first + 1]?.replace(/[\s│]/g, "")).toBe("");
    expect(lines[first + 2]).toMatch(/│\s+Summary\s*$/);
    for (let at = 0; at < providers.length; at++) {
      if (at > 0) await press(setup, "down");
      setup.mockInput.pressEnter();
      const name = ["North", "South", "East", "West"][at];
      await waitForFrame(setup, shown => new RegExp(`Jenkins ${name}\\s+\\[on\\]`).test(shown));
    }
    frame = setup.captureCharFrame();
    // All on: nine steps over two lines, none counted, the card where it was.
    for (const name of ["General", "Jenkins North", "Jenkins South", "Jenkins East", "Jenkins West", "Summary"])
      expect(frame).toContain(` ${name} `);
    expect(frame).not.toMatch(/◂\d|\d▸/);
    expect(versionLine(frame)).toBe(before);
    // A click on a badge goes to its step.
    const all = frame.split("\n");
    // The badge, not the banner's title or the switch's row.
    const y = all.findIndex(line => line.includes(" Jenkins East   Jenkins West "));
    await setup.mockMouse.click(all[y].indexOf("Jenkins West") + 1, y);
    await waitForFrame(setup, "The Jenkins user the token belongs to");
  } finally {
    await setup.dispose();
  }
});

test("Start in on a view turned off again is Git: the Summary and Save agree, nothing to write", async () => {
  const { setup, onSave } = await open({ providers: [jenkins()] });
  try {
    await tabTo(setup, 2, "to sign in");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, shown => /Jenkins\s+\[on\]/.test(shown));
    await tabTo(setup, 2, "The view this repository opens in");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "[Dashboard]");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "[Jenkins]");
    // Jenkins off: Start in shows Git, as the app opens it.
    setup.mockInput.pressTab({ shift: true });
    setup.mockInput.pressTab({ shift: true });
    await waitForFrame(setup, "to sign in");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, shown => /Jenkins\s+\[off\]/.test(shown));
    const summary = await tabTo(setup, 2, "Changes");
    expect(summary).toContain("Nothing to change");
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
    await tabTo(setup, 3, "The Jenkins user the token belongs to");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText("ci-bot");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "esc back");
    setup.mockInput.pressTab({ shift: true });
    await waitForFrame(setup, "to sign in");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, shown => /Jenkins\s+\[off\]/.test(shown));
    const summary = await tabTo(setup, 2, "Changes");
    expect(summary).toMatch(/│\s+Jenkins\s+on {2}→ {2}off/);
    expect(lineOf(summary, "Jenkins Username")).toMatch(/none {2}→ {2}ci-bot/);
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
    const lines = setup.captureCharFrame().split("\n");
    const y = lines.findIndex(line => /│\s+Summary\s*$/.test(line));
    await setup.mockMouse.click(lines[y]?.indexOf("Summary") ?? 0, y);
    const summary = await waitForFrame(setup, "Changes");
    expect(lineOf(summary, "Group")).toMatch(/none {2}→ {2}mygroup/);
  } finally {
    await setup.dispose();
  }
});

test("a value a field refuses keeps it open, and the banner says so until it changes", async () => {
  const { setup } = await open({ providers: [jenkins({ enabled: true })] });
  try {
    await tabTo(setup, 3, "The Jenkins user the token belongs to");
    await press(setup, "down", 2);
    await waitForFrame(setup, "The environment variable holding the token");
    setup.mockInput.pressEnter();
    await waitForFrame(setup, "enter confirm");
    await setup.mockInput.typeText(" x");
    setup.mockInput.pressEnter();
    const frame = await waitForFrame(setup, "Token can't take this value");
    expect(frame).toContain("enter confirm");
    expect(lineOf(frame, "Token ")).toContain("✗");
    await setup.mockInput.typeText("y");
    await eventually(() => expect(setup.captureCharFrame()).not.toContain("can't take this value"));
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
  const { setup } = await open({ providers: [jenkins({ enabled: true })] });
  try {
    const summary = await tabTo(setup, 5, "Still needed");
    expect(lineOf(summary, "Jenkins")).toMatch(/Username, Jobs\s*$/);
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
    note: "shop",
    group: "shop",
    preferences: { ...PREFERENCES, theme: "nord", pageSize: 500 },
    dashboardEnabled: false,
    providers: {
      [JENKINS_ID]: {
        ...jenkinsProvider.settings.defaults,
        enabled: true,
        username: "ci-bot",
        jobs: [{ url: "https://ci.example.com/job/shop-web" }],
      },
    },
  };
  const { setup, onSave } = await open({ providers: [jenkins()], sources: [source], saved: { appName: "shop" } });
  try {
    // Copy from comes first, open on its list: the repository with its group.
    setup.mockInput.pressEnter();
    let frame = await waitForFrame(setup, shown => /shop-web\s+shop\s/.test(shown));
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressEnter();
    frame = await waitForFrame(setup, "esc back");
    expect(lineOf(frame, "Copy from")).toMatch(/shop-web\s*$/);
    expect(lineOf(frame, "Group ")).toMatch(/shop\s*$/);
    // Jenkins is on, with its username: its step shows, without shop-web's job.
    expect(frame).toMatch(/Providers\s+Jenkins/);
    const summary = await tabTo(setup, 5, "Changes");
    expect(lineOf(summary, "Jenkins Username")).toMatch(/none {2}→ {2}ci-bot/);
    expect(lineOf(summary, "Colour theme")).toMatch(/→ {2}Nord/);
    expect(lineOf(summary, "Page size")).toMatch(/200 {2}→ {2}500/);
    expect(lineOf(summary, "Dashboard")).toMatch(/on {2}→ {2}off/);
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

test("without another repository's settings, General has no Copy from", async () => {
  const { setup } = await open();
  try {
    const frame = setup.captureCharFrame();
    expect(frame).toContain("These steps set it");
    expect(frame).not.toContain("Copy from");
  } finally {
    await setup.dispose();
  }
});

test("a list longer than the step says there is more below, until its end shows", async () => {
  const themes = Array.from({ length: 16 }, (_, at) => ({ id: `theme-${at}`, name: `Theme ${at}` }));
  const { setup } = await open({ themes });
  try {
    setup.mockInput.pressTab();
    await waitForFrame(setup, "↓ more");
    await press(setup, "up");
    await eventually(() => expect(setup.captureCharFrame()).not.toContain("↓ more"));
  } finally {
    await setup.dispose();
  }
});

test("j and k move as ↓ and ↑, as on the project list", async () => {
  const { setup } = await open();
  try {
    await setup.mockInput.typeText("j");
    await setup.mockInput.typeText("j");
    await waitForFrame(setup, "Repositories of one group");
    await setup.mockInput.typeText("k");
    await waitForFrame(setup, "The folder this repository is read from");
  } finally {
    await setup.dispose();
  }
});

test("a provider with no rows of its own has its switch, and no step", async () => {
  const bare: SetupProvider = {
    ...jenkins(),
    id: "bare",
    name: "Bare",
    setup: { sections: [], explanations: {} },
  };
  const { setup } = await open({ providers: [bare] });
  try {
    await tabTo(setup, 2, "to sign in");
    setup.mockInput.pressEnter();
    const frame = await waitForFrame(setup, shown => /Bare\s+\[on\]/.test(shown));
    expect(frame).toMatch(/General\s+Theme\s+Providers\s+Preferences/);
  } finally {
    await setup.dispose();
  }
});
