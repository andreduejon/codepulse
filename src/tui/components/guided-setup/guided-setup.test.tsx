import { expect, mock, spyOn, test } from "bun:test";
import { DEFAULT_DASHBOARD_SETTINGS } from "../../../core/dashboard-settings";
import { type JenkinsSettings, jenkinsProvider } from "../../../core/jenkins/definition";
import { JENKINS_ID } from "../../../core/jenkins/id";
import type { Requirement, ToolCheck } from "../../../core/requirements";
import { createLookupCache } from "../../../core/settings/lookup";
import type { SettingsSection } from "../../../core/settings/provider-section";
import type { LookupResult } from "../../../core/settings/suggestions";
import { testRender } from "../../../testing/render";
import { rgba, withSetup } from "../../../testing/ui-harness";
import { eventually, pause, settle, waitFor, waitForFrame } from "../../../testing/wait";
import { defaultPorts, PortsContext, resolvePorts } from "../../context/ports";
import { createThemeState, ThemeContext } from "../../context/theme";
import { buildJenkinsProviderItems, JENKINS_SETUP } from "../../providers/jenkins/menu-items";
import type { ProviderSetup } from "../../providers/module";
import type { RepositoryPreferences } from "../../settings/repository-preferences";
import { cutValue } from "../../utils/cut-value";
import { SCROLL_RETRY_MS } from "../../utils/scroll";
import { HoverTipHost } from "../hover-tip";
import GuidedSetup from "./guided-setup";
import type { GuidedSetupProps, GuidedSetupValues, SetupProvider } from "./model";
import { neededPhrase } from "./provider-rows";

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
  tallCommitBlocks: false,
  autoRefreshSeconds: 30,
  autoFetchSeconds: 0,
  autoFastForward: false,
  tooltips: true,
  tooltipDelayMs: 500,
};
const copied = mock((_text: string) => true);
const lineOf = (frame: string, text: string) => frame.split("\n").findLast(line => line.includes(text)) ?? "";
const makeSource = (name: string, group?: string, extra: Record<string, unknown> = {}) => ({
  name,
  group,
  preferences: PREFERENCES,
  dashboard: DEFAULT_DASHBOARD_SETTINGS,
  providers: {},
  ...extra,
});

const jenkins = (
  settings: Partial<JenkinsSettings> = {},
  own: {
    id?: string;
    name?: string;
    suggestions?: Record<string, { value: string; label?: string; group?: string }[]>;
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

async function open(
  overrides: Partial<GuidedSetupProps> = {},
  start: "general" | "welcome" = "general",
  withTips = false,
) {
  const onSave = mock((_values: GuidedSetupValues) => true);
  const onClose = mock(() => {});
  const props: GuidedSetupProps = {
    repoPath: "/code/shop",
    remoteUrl: "git@github.com:acme/storefront.git",
    knownRepos: KNOWN,
    saved: {},
    preferences: PREFERENCES,
    themes: [
      { id: "original", name: "Codepulse Original" },
      { id: "nord", name: "Nord" },
    ],
    views: [
      { id: "git", name: "Git" },
      { id: "dashboard", name: "Dashboard" },
      { id: JENKINS_ID, name: "Jenkins" },
    ],
    providers: [],
    dashboard: DEFAULT_DASHBOARD_SETTINGS,
    sources: [],
    firstRun: true,
    onSave,
    onClose,
    ...overrides,
  };
  const setup = await testRender(
    () => (
      <PortsContext.Provider value={resolvePorts({ system: { ...defaultPorts().system, copyToClipboard: copied } })}>
        <ThemeContext.Provider value={createThemeState()}>
          {withTips ? (
            <HoverTipHost>
              <GuidedSetup {...props} />
            </HoverTipHost>
          ) : (
            <GuidedSetup {...props} />
          )}
        </ThemeContext.Provider>
      </PortsContext.Provider>
    ),
    { width: 100, height: 40, useMouse: true, enableMouseMovement: true },
  );
  const wait = (pred: string | ((frame: string) => boolean)) => waitForFrame(setup, pred);
  const arrow = async (dir: "down" | "up" | "left" | "right", times = 1) => {
    for (let i = 0; i < times; i++) setup.mockInput.pressArrow(dir);
    await settle(setup);
  };
  const tab = (times = 1, shift = false) => {
    for (let i = 0; i < times; i++) setup.mockInput.pressTab(shift ? { shift: true } : undefined);
  };
  const tabTo = (times: number, shown: string | ((frame: string) => boolean)) => {
    tab(times);
    return wait(shown);
  };
  const enter = () => setup.mockInput.pressEnter();
  const esc = () => setup.mockInput.pressEscape();
  const type = (text: string) => setup.mockInput.typeText(text);
  const frame = () => setup.captureCharFrame();
  const clickText = async (text: string, last = false) => {
    const lines = frame().split("\n");
    const y = last ? lines.findLastIndex(line => line.includes(text)) : lines.findIndex(line => line.includes(text));
    await setup.mockMouse.click((lines[y] ?? "").indexOf(text) + 1, y);
  };
  await wait("codepulse shows the builds");
  if (start === "general") {
    tab();
    await wait("App name");
    setup.mockInput.pressArrow("up");
    setup.mockInput.pressArrow("up");
    await wait("The remote this repository fetches from");
  }
  return {
    setup,
    onSave,
    onClose,
    wait,
    arrow,
    tab,
    tabTo,
    enter,
    esc,
    type,
    frame,
    clickText,
    dispose: () => setup.dispose(),
  };
}

test("the Repository step shows the Menu's sections, and Esc goes back to the app without saving anything", async () => {
  await withSetup(await open({}, "welcome"), async d => {
    d.tab();
    const frame = await d.wait("App name");
    for (const row of ["Repository", "Origin", "Path", "Group", "App name"]) expect(frame).toContain(row);
    expect(frame).toContain("git@github.com:acme/storefront.git");
    expect(lineOf(frame, "Group ")).toMatch(/Group\s+Enter group…\s*$/);
    expect(lineOf(frame, "App name")).toMatch(/App name\s+Enter name…\s*$/);
    expect(frame).toContain("Repositories in one group");
    expect(frame).toContain("enter edit");
    d.esc();
    await eventually(() => expect(d.onClose).toHaveBeenCalledTimes(1));
    expect(d.onSave).not.toHaveBeenCalled();
  });
});

test("the remote and the folder are explained, and Enter copies them, as the Menu's", async () => {
  await withSetup(await open(), async d => {
    await d.arrow("down");
    let frame = await d.wait("The repository's folder");
    const footer = frame.split("\n");
    const first = footer.findIndex(line => line.includes("enter copy · ←/→ switch step · ↑/↓ navigate"));
    expect(footer[first + 1]).toMatch(/esc close · q quit\s*$/);
    expect(footer[first + 1]?.trimEnd().length).toBe(footer[first]?.trimEnd().length);
    d.enter();
    frame = await d.wait("✓ copied");
    expect(lineOf(frame, "Path")).toContain("✓ copied");
    expect(copied).toHaveBeenCalledWith("/code/shop");
    expect(frame).not.toContain("enter confirm");
    await d.arrow("right");
    await d.wait("Predefined");
    await d.arrow("left");
    await d.wait("App name");
  });
});

test("Enter edits a label with its list open, Esc closes the list, typing what no value holds hides ▾, Esc then leaves", async () => {
  await withSetup(await open({ saved: { appName: "old" }, firstRun: false }), async d => {
    await d.arrow("down", 3);
    d.enter();
    let frame = await d.wait("↓ open list");
    expect(frame).not.toContain("│ storefront");
    await d.arrow("down");
    frame = await d.wait("│ storefront");
    // The list shows the value alone. The help above says what it is.
    expect(lineOf(frame, "│ storefront")).not.toContain("remote");
    expect(frame).toContain("The name in the remote's address.");
    expect(frame).not.toMatch(/│ shop\s/);
    expect(frame).toContain("enter choose · ↑/↓ navigate · esc close list");
    d.esc();
    await eventually(() => expect(lineOf(d.frame(), "App name")).toContain("▾"));
    await d.type("x");
    frame = await d.wait("oldx");
    expect(lineOf(frame, "App name")).not.toMatch(/[▾▴]/);
    expect(frame).not.toContain("↓ open list");
    d.esc();
    frame = await d.wait("esc close");
    expect(lineOf(frame, "App name")).toMatch(/old\s*$/);
    expect(d.onClose).not.toHaveBeenCalled();
  });
});

test("Enter takes what was typed when no suggestion is chosen", async () => {
  await withSetup(await open(), async d => {
    await d.arrow("down", 2);
    d.enter();
    await d.wait("enter confirm");
    await d.arrow("down");
    await d.wait("payments");
    await d.type("pay-team");
    await d.wait("pay-team");
    d.enter();
    expect(lineOf(await d.wait("esc close"), "Group ")).toMatch(/pay-team\s*$/);
  });
});

test("a value typed that no suggestion holds leaves nothing to open, and the footer offers no list", async () => {
  await withSetup(await open(), async d => {
    await d.arrow("down", 2);
    d.enter();
    await d.wait("↓ open list");
    await d.type("zzzz");
    const frame = await d.wait(shown => lineOf(shown, "Group").includes("zzzz"));
    expect(frame).toContain("enter confirm · esc cancel");
    expect(frame).not.toContain("open list");
  });
});

test("Theme shows each theme under the cursor, Enter picks one, and Esc shows the one the setup opened with again", async () => {
  const shown: string[] = [];
  await withSetup(await open({ previewTheme: id => shown.push(id) }), async d => {
    await d.tabTo(1, "Predefined");
    await eventually(() => expect(shown.at(-1)).toBe("original"));
    await d.arrow("down");
    await eventually(() => expect(shown.at(-1)).toBe("nord"));
    d.enter();
    await eventually(() => expect(lineOf(d.frame(), "Nord")).toContain("✓"));
    expect(lineOf(d.frame(), "Codepulse Original")).not.toContain("✓");
    await d.arrow("up");
    await eventually(() => expect(shown.at(-1)).toBe("original"));
    await d.tabTo(1, "in one view");
    await eventually(() => expect(shown.at(-1)).toBe("nord"));
    d.esc();
    await d.wait("Keep the defaults?");
    expect(d.onClose).not.toHaveBeenCalled();
    d.esc();
    await eventually(() => expect(d.onClose).toHaveBeenCalledTimes(1));
    await d.dispose();
    expect(shown.at(-1)).toBe("original");
  });
});

test("a theme picked, a value cycled and a switch flipped: Save lists and writes them", async () => {
  await withSetup(await open({ saved: { group: "shop" }, firstRun: false }), async d => {
    await d.tabTo(1, "Predefined");
    await d.arrow("down");
    d.enter();
    await eventually(() => expect(lineOf(d.frame(), "Nord")).toContain("✓"));
    await d.tabTo(1, "in one view");
    await d.tabTo(1, "[Git]");
    d.enter();
    await d.wait("[Dashboard]");
    await d.arrow("down", 2);
    d.enter();
    expect(lineOf(await d.wait("[off]"), "Show all branches")).toContain("[off]");
    const save = await d.tabTo(1, "Changes");
    expect(lineOf(save, "Colour theme")).toMatch(/Codepulse Or…?\w* {2}→ {2}Nord|→ {2}Nord/);
    expect(lineOf(save, "Start in")).toMatch(/Git {2}→ {2}Dashboard/);
    expect(lineOf(save, "Show all branches")).toMatch(/on {2}→ {2}off/);
    expect(save).not.toContain("Group ");
    d.enter();
    await settle();
    expect(d.onSave).toHaveBeenCalledWith({
      group: "shop",
      appName: "",
      preferences: { ...PREFERENCES, theme: "nord", startView: "dashboard", showAllBranches: false },
      changed: { theme: "nord", startView: "dashboard", showAllBranches: false },
      providers: {},
      dashboard: undefined,
    });
  });
});

test("a drag over a switch flips nothing; a click still does", async () => {
  await withSetup(await open({ saved: { group: "shop" }, firstRun: false }), async d => {
    await d.tabTo(1, "Predefined");
    await d.tabTo(1, "in one view");
    await d.tabTo(1, "[Git]");
    await d.arrow("down", 2);
    const lines = d.frame().split("\n");
    const y = lines.findLastIndex(line => line.includes("Show all branches"));
    const x = (lines[y] ?? "").indexOf("Show all branches");
    await d.setup.mockMouse.drag(x, y, x + "Show all branches".length - 1, y);
    await settle(d.setup);
    expect(lineOf(d.frame(), "Show all branches")).toContain("[on]");
    // What the app copies as the mouse is let go: the row's text, dragged over.
    expect(d.setup.renderer.getSelection()?.getSelectedText()).toBe("Show all branches");
    await d.clickText("Show all branches", true);
    await eventually(() => expect(lineOf(d.frame(), "Show all branches")).toContain("[off]"));
  });
});

test("a click selects a row, a second edits it, a click on a suggestion puts it in the field and Enter takes it", async () => {
  await withSetup(await open(), async d => {
    const rowY = () =>
      d
        .frame()
        .split("\n")
        .findLastIndex(line => line.includes("Group "));
    await d.setup.mockMouse.click(30, rowY());
    await d.wait("Repositories in one group");
    await d.setup.mockMouse.click(30, rowY());
    await d.wait("enter confirm");
    await d.setup.mockMouse.click(d.frame().split("\n")[rowY()].indexOf("▾"), rowY());
    await d.wait("payments");
    await d.clickText("payments");
    let frame = await d.wait("↓ open list");
    expect(lineOf(frame, "Group ")).toContain("payments");
    expect(frame).not.toContain("│ payments");
    d.enter();
    frame = await d.wait("esc close");
    expect(lineOf(frame, "Group ")).toMatch(/payments\s*$/);
  });
});

test("Start in with Git the only view on is shown, not changed", async () => {
  await withSetup(await open({ views: [{ id: "git", name: "Git" }] }), async d => {
    await d.tabTo(1, "Predefined");
    await d.tabTo(1, "in one view");
    const frame = await d.tabTo(1, "The view this repository opens in");
    expect(lineOf(frame, "Start in")).toMatch(/Start in\s+Git\s*$/);
    expect(frame).not.toContain("enter cycle");
    d.enter();
    expect(lineOf(await d.wait("Page size"), "Start in")).toMatch(/Start in\s+Git\s*$/);
  });
});

test("every step is as tall as the tallest: the banner and the card stay where they are", async () => {
  await withSetup(await open(), async d => {
    const versionLine = (f: string) => f.split("\n").findIndex(line => /v\d+\.\d+\.\d+/.test(line));
    const badgesLine = (f: string) => f.split("\n").findIndex(line => line.includes("Theme   Dashboard"));
    const first = d.frame();
    for (const shown of ["Predefined", "in one view", "Start in", "Changes"]) {
      const f = await d.tabTo(1, shown);
      expect(versionLine(f)).toBe(versionLine(first));
      expect(badgesLine(f)).toBe(badgesLine(first));
    }
  });
});

test("a click on esc close or q quit asks first with changes made, as the keys do", async () => {
  await withSetup(await open({ firstRun: false }), async d => {
    const destroy = spyOn(d.setup.renderer, "destroy").mockImplementation(() => {});
    try {
      await d.arrow("down", 2);
      d.enter();
      await d.wait("enter confirm");
      await d.type("web");
      d.enter();
      await d.wait("esc close");
      await d.clickText("esc close");
      await d.wait("Close without saving?");
      expect(d.onClose).not.toHaveBeenCalled();
      await d.clickText("q quit");
      await d.wait("Quit without saving?");
      expect(destroy).not.toHaveBeenCalled();
      await d.clickText("esc close");
      await d.wait("Close without saving?");
      await d.clickText("esc close");
      await eventually(() => expect(d.onClose).toHaveBeenCalledTimes(1));
    } finally {
      destroy.mockRestore();
    }
  });
});

test("tab leaves a field being edited as Enter does, what it holds taken, and stays on the step", async () => {
  await withSetup(await open(), async d => {
    await d.arrow("down", 2);
    d.enter();
    await d.wait("enter confirm");
    await d.type("web");
    d.tab();
    const frame = await d.wait("esc close");
    expect(frame).toContain("App name");
    expect(frame).not.toContain("Predefined");
    expect(lineOf(frame, "Group")).toMatch(/web\s*$/);
  });
});

test("a provider's badge shows a red ✗ while it still needs something, as wide as it needs", async () => {
  const theme = createThemeState().theme();
  await withSetup(await open({ providers: [jenkins({ enabled: true })] }), async d => {
    const mark = () =>
      d.setup
        .captureSpans()
        .lines.flatMap(l => l.spans)
        .find(s => s.text === " ✗" && s.bg.equals(rgba(theme.backgroundElement)));
    const before = await d.tabTo(4, "Start in");
    await eventually(() => expect(mark()?.fg).toEqual(rgba(theme.error)));
    expect(lineOf(before, "◂")).toContain(" Jenkins ✗   Preferences ");
    expect(lineOf(before, "◂")).not.toContain("✓");
    d.tab(1, true);
    await d.wait("next to each commit");
    d.enter();
    await d.tabTo(1, "Start in");
    await eventually(() => expect(mark()).toBeUndefined());
    expect(lineOf(d.frame(), "◂")).toContain(" Jenkins   Preferences ");
  });
});

test("q quits without saving, but a field being edited types it", async () => {
  await withSetup(await open(), async d => {
    const destroy = spyOn(d.setup.renderer, "destroy").mockImplementation(() => {});
    try {
      expect(lineOf(d.frame(), "esc close")).toContain("q quit");
      await d.arrow("down", 2);
      d.enter();
      await d.wait("enter confirm");
      await d.type("q");
      await eventually(() => expect(lineOf(d.frame(), "Group ")).toMatch(/Group\s+q\s/));
      expect(destroy).not.toHaveBeenCalled();
      d.enter();
      await d.wait("esc close");
      await d.type("q");
      await d.wait("Quit without saving?");
      expect(destroy).not.toHaveBeenCalled();
      await d.arrow("down");
      await eventually(() => expect(d.frame()).not.toContain("Quit without saving?"));
      await d.type("q");
      await d.wait("Quit without saving?");
      await d.type("q");
      await eventually(() => expect(destroy).toHaveBeenCalledTimes(1));
      expect(d.onSave).not.toHaveBeenCalled();
      expect(d.onClose).not.toHaveBeenCalled();
    } finally {
      destroy.mockRestore();
    }
  });
});

test("a label with nothing to suggest is an input alone, without ▾", async () => {
  await withSetup(await open({ knownRepos: [] }), async d => {
    await d.arrow("down", 2);
    d.enter();
    const frame = await d.wait("enter confirm");
    expect(lineOf(frame, "Group ")).not.toContain("▾");
    expect(lineOf(frame, "Group ")).not.toContain("▴");
  });
});

const TIP_DEFAULTS: Partial<GuidedSetupProps> = {
  remoteUrl: "",
  knownRepos: [],
  themes: [{ id: "original", name: "Codepulse Original" }],
  views: [{ id: "git", name: "Git" }],
  dashboard: { ...DEFAULT_DASHBOARD_SETTINGS, enabled: false },
};

test("a cut value shows whole in a tooltip under the mouse", async () => {
  const deep = `/code/${"nested-folder/".repeat(6)}shop`;
  await withSetup(await open({ ...TIP_DEFAULTS, repoPath: deep }, "welcome", true), async d => {
    const frame = await d.tabTo(1, "App name");
    const y = frame.split("\n").findIndex(line => line.includes("/shop") && line.includes("…"));
    expect(y).toBeGreaterThan(0);
    await d.setup.mockMouse.moveTo(frame.split("\n")[y].indexOf("/shop"), y);
    expect((await d.wait("┌")).replace(/[\s│]/g, "")).toContain(deep);
  });
});

test("an arrow names the badges it hides under the mouse, and what a click does", async () => {
  const deep = `/code/${"nested-folder/".repeat(6)}shop`;
  await withSetup(await open({ ...TIP_DEFAULTS, repoPath: deep }, "welcome", true), async d => {
    const y = d
      .frame()
      .split("\n")
      .findIndex(line => line.includes("◂"));
    const tip = (f: string) =>
      f
        .split("\n")
        .slice(y + 1)
        .join("\n");
    await d.setup.mockMouse.moveTo(d.frame().split("\n")[y].indexOf("▸"), y);
    const shown = await d.wait("click for the next step");
    expect(tip(shown)).toContain("Summary");
    expect(tip(shown)).toContain("Preferences");
    const x = shown.split("\n")[y].indexOf("▸");
    for (let i = 0; i < 3; i++) await d.setup.mockMouse.click(x, y);
    const clicked = await d.wait(f => f.includes("in one view"));
    expect(clicked.split("\n")[y]).toMatch(/Dashboard\s+Preferences\s+Summary/);
    expect(clicked).not.toContain("click for the next step");
    await d.setup.mockMouse.moveTo(x + 1, y);
    const after = await d.wait("click for the next step");
    expect(tip(after)).not.toContain("Summary");
    expect(tip(after)).not.toContain("Preferences");
  });
});

test("on the Summary, an arrow's tooltip opens above the band, over the banner, not over what is still needed", async () => {
  await withSetup(
    await open(
      { ...TIP_DEFAULTS, dashboard: DEFAULT_DASHBOARD_SETTINGS, providers: [jenkins({ enabled: true })] },
      "welcome",
      true,
    ),
    async d => {
      await d.arrow("right", 6);
      const frame = await d.wait("Still needed");
      const y = frame.split("\n").findIndex(line => line.includes("◂"));
      await d.setup.mockMouse.moveTo(frame.split("\n")[y].indexOf("◂"), y);
      const shown = await d.wait("click for the previous step");
      expect(shown.split("\n").findIndex(line => line.includes("click for the previous step"))).toBeLessThan(y);
      expect(shown).toMatch(/│\s+Jenkins\s+A username and a job/);
    },
  );
});

test("a badge cut at the band's edge ends in …, and its tooltip names it whole", async () => {
  await withSetup(
    await open(
      {
        ...TIP_DEFAULTS,
        dashboard: DEFAULT_DASHBOARD_SETTINGS,
        providers: [jenkins(), jenkins({}, { id: "jenkins-east", name: "Jenkins East" })],
      },
      "welcome",
      true,
    ),
    async d => {
      await d.arrow("right", 5);
      const frame = await d.wait(shown => /│\s+Jenkins East\s+│/.test(shown));
      const y = frame.split("\n").findIndex(line => line.includes("◂"));
      const cut = /(\w+)…/.exec(frame.split("\n")[y]);
      expect(cut?.[1]).toBe("Sum");
      await d.setup.mockMouse.moveTo((cut?.index ?? 0) + 1, y);
      await d.wait(shown =>
        shown
          .split("\n")
          .slice(y + 1)
          .some(line => /│\s+Summary\s+│/.test(line)),
      );
      await d.setup.mockMouse.click((cut?.index ?? 0) + 1, y);
      await d.wait("Changes");
    },
  );
});

test("a click on a value changes it and selects no text, and an edited row is one colour as the Menu's", async () => {
  await withSetup(await open(), async d => {
    await d.tabTo(1, "Predefined");
    await d.tabTo(2, "[Git]");
    await d.clickText("[Git]", true);
    await d.wait("[Dashboard]");
    expect(d.setup.renderer.getSelection()).toBeNull();
    d.tab(1, true);
    await d.wait("in one view");
    d.tab(1, true);
    await d.wait("Predefined");
    d.tab(1, true);
    await d.wait("Repositories in one group");
    d.enter();
    await d.wait("enter confirm");
    const row = d.setup.captureSpans().lines.findLast(l =>
      l.spans
        .map(s => s.text)
        .join("")
        .includes("Enter group…"),
    );
    const backgrounds = new Set(
      row?.spans
        .filter(s => s.text.includes("▾") || s.text.includes("Group") || s.text.includes("Enter group"))
        .map(s => String(s.bg)),
    );
    expect(backgrounds.size).toBe(1);
  });
});

test("the Dashboard and each provider have a step, Enabled first and the rest while on, and Start in offers its view", async () => {
  await withSetup(await open({ providers: [jenkins()] }), async d => {
    let frame = await d.tabTo(2, "in one view");
    expect(lineOf(frame, "Enabled")).toContain("[on]");
    expect(lineOf(frame, "Time window")).toContain("[7d]");
    expect(frame).toContain("enter toggle");
    await d.arrow("down");
    expect(await d.wait("How far back")).toContain("enter cycle");
    frame = await d.tabTo(1, "next to each commit");
    expect(frame).toMatch(/│\s+Jenkins\s+│\s+Shows Jenkins builds/);
    expect(lineOf(frame, "Enabled")).toContain("[off]");
    expect(frame).not.toContain("Token from");
    expect(frame).toContain("enter toggle · ←/→ switch step");
    d.enter();
    frame = await d.wait("Token from");
    expect(lineOf(frame, "Enabled")).toContain("[on]");
    const at = ["Username", "Token from", "Token variable", "New job", "Cache count", "Fetch size", "Auto refresh"].map(
      r => frame.indexOf(r),
    );
    expect(at.every(index => index > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(frame).not.toMatch(/│\s+(Sign in|Jobs|Data)\s*$/m);
    expect(lineOf(frame, "New job")).toMatch(/✗\s*│?\s*$/);
    await d.arrow("down", 6);
    await d.wait("for this many of the newest commits");
    d.enter();
    await d.wait(shown => lineOf(shown, "Fetch size").includes("[50]"));
    await d.tabTo(1, "Start in");
    d.enter();
    await d.wait("[Dashboard]");
    d.enter();
    expect(lineOf(await d.wait("[Jenkins]"), "Start in")).toContain("[Jenkins]");
  });
});

test("a provider's rows change its draft, its list takes and forgets entries, and Save writes it", async () => {
  const job = "https://ci.example.com/job/shop";
  await withSetup(
    await open({
      providers: [jenkins({ enabled: true }, { suggestions: { Username: [{ value: "ci-bot" }] } })],
      firstRun: false,
    }),
    async d => {
      await d.tabTo(3, "next to each commit");
      await d.arrow("down");
      await d.wait("The Jenkins user the token belongs to");
      expect(lineOf(d.frame(), "Token variable")).toMatch(/JENKINS_TOKEN ✓/);
      d.enter();
      await d.wait("↓ open list");
      await d.arrow("down");
      const listed = await d.wait("│ ci-bot");
      const field = lineOf(listed, "Username");
      const top = listed.split("\n").find(line => line.includes("┐")) ?? "";
      expect(top.indexOf("┌")).toBe(field.indexOf("Enter username") - 1);
      expect(top.lastIndexOf("┐")).toBe(field.indexOf("▴") + 3);
      // Typed into the open list, its match is chosen: Enter puts it in the field, Enter again takes it.
      await d.type("ci-bot");
      await d.wait("enter choose");
      d.enter();
      await d.wait("↓ open list");
      d.enter();
      expect(lineOf(await d.wait("esc close"), "Username")).toMatch(/ci-bot ✓/);
      await d.arrow("down", 3);
      await d.wait("The address of a Jenkins job");
      d.enter();
      await d.wait("enter confirm");
      await d.type(job);
      d.enter();
      const frame = await d.wait(`· ${job}`);
      expect(frame).toContain("enter confirm · esc done");
      expect(lineOf(frame, "New job")).not.toContain("job/shop");
      await d.type(job);
      d.enter();
      await d.wait("The list has this job already.");
      expect(d.frame()).toContain("enter confirm");
      d.esc();
      await d.wait("esc close");
      d.enter();
      await d.wait("enter confirm");
      d.enter();
      await d.wait("esc close");
      expect(d.frame().split(`· ${job}`).length).toBe(2);
      await d.arrow("down");
      await d.wait("enter copy · f remove");
      d.enter();
      await d.wait("✓ copied");
      expect(copied).toHaveBeenCalledWith(job);
      // Only a bare f removes: held with ctrl or alt it is another key.
      for (const modifiers of [{ ctrl: true }, { meta: true }]) d.setup.mockInput.pressKey("f", modifiers);
      await settle(d.setup);
      expect(d.frame()).toContain(`· ${job}`);
      await d.type("f");
      await eventually(() => expect(d.frame()).not.toContain(`· ${job}`));
      await d.wait("The address of a Jenkins job");
      d.enter();
      await d.wait("enter confirm");
      await d.type(job);
      d.enter();
      await d.wait(`· ${job}`);
      d.enter();
      await d.wait("esc close");
      const save = await d.tabTo(2, "Changes");
      expect(save).toMatch(
        /│ {5}Jenkins\s*\n.*│ {7}Username {3}none {2}→ {2}ci-bot\s*\n.*│ {7}Job added {2}https:\/\/ci\.example\.com\/job\/shop/,
      );
      d.enter();
      await settle();
      const values = d.onSave.mock.calls[0]?.[0];
      expect(values?.providers[JENKINS_ID]).toMatchObject({ enabled: true, username: "ci-bot", jobs: [{ url: job }] });
      expect(values?.dashboard).toBeUndefined();
    },
  );
});

test("a click on another row while a provider's field is edited takes what was typed and selects that row", async () => {
  await withSetup(await open({ providers: [jenkins({ enabled: true })], firstRun: false }), async d => {
    await d.tabTo(3, "next to each commit");
    await d.arrow("down");
    await d.wait("The Jenkins user the token belongs to");
    d.enter();
    await d.wait("enter confirm");
    await d.type("ci-bot");
    await d.clickText("New job");
    const frame = await d.wait("The address of a Jenkins job");
    expect(lineOf(frame, "Username")).toMatch(/ci-bot/);
    expect(frame).not.toContain("enter confirm");
    await d.clickText("Username");
    await d.wait("The Jenkins user the token belongs to");
  });
});

test("on a short screen ↑ on Welcome's only row scrolls up to its heading, ↓ back to the row, and Enter acts on it", async () => {
  await withSetup(await open({ sources: [makeSource("notes")] }, "welcome"), async d => {
    // Drawn whole first, its row scrolled to at the full height (as a slow runner gets there), then made smaller.
    await settle(d.setup);
    await pause(SCROLL_RETRY_MS * 4);
    d.setup.resize(80, 20);
    await d.wait(frame => frame.includes("Copy from") && !frame.includes("codepulse shows the builds"));
    for (let i = 0; i < 8; i++) await d.arrow("up");
    const top = await d.wait("codepulse shows the builds");
    expect(top).toContain("Welcome");
    expect(top).not.toContain("Copy from");
    for (let i = 0; i < 8; i++) await d.arrow("down");
    await d.wait(frame => frame.includes("Copy from") && !frame.includes("codepulse shows the builds"));
    await d.arrow("up", 2);
    d.enter();
    await d.wait(frame => frame.includes("Copy from") && frame.includes("enter confirm"));
  });
});

test("on a short screen a step with nothing to select scrolls with ↓ and ↑ (Welcome with nothing to copy from)", async () => {
  await withSetup(await open({}, "welcome"), async d => {
    d.setup.resize(80, 20);
    await d.wait(frame => frame.includes("↓  more"));
    for (let i = 0; i < 8; i++) await d.arrow("down");
    await d.wait(frame => frame.includes("Enter on the Summary.") && !frame.includes("codepulse shows the builds"));
    for (let i = 0; i < 8; i++) await d.arrow("up");
    await d.wait("codepulse shows the builds");
  });
});

test("the steps show in one band, an arrow at each end when they need more room", async () => {
  const names = ["North", "South", "East", "West"];
  await withSetup(
    await open({ providers: names.map(name => jenkins({}, { id: `jenkins-${name}`, name: `Jenkins ${name}` })) }),
    async d => {
      const band = (f: string) => lineOf(f, "◂");
      const banner = (name: string) => (shown: string) =>
        new RegExp(`│\\s+${name}\\s+│\\s+Shows ${name} builds`).test(shown);
      const clickAt = async (text: string) => {
        const lines = d.frame().split("\n");
        const y = lines.findIndex(line => line.includes("◂"));
        await d.setup.mockMouse.click(lines[y].indexOf(text) + 1, y);
      };
      const versionLine = (f: string) => f.split("\n").findIndex(line => /v\d+\.\d+\.\d+/.test(line));
      const before = versionLine(d.frame());
      expect(band(d.frame())).toMatch(/│\s+◂\s+Welcome\s+Repository\s+Theme\s+Dashboard\s/);
      expect(band(d.frame())).toMatch(/ ▸ \s*$/);
      await d.tabTo(3, "next to each commit");
      for (const name of names) {
        d.enter();
        await d.wait(shown => banner(`Jenkins ${name}`)(shown) && shown.includes("Token from"));
        d.tab();
      }
      const frame = await d.wait("Start in");
      const badges = (shown: string) =>
        band(shown)
          .replace(/^.*◂/, "")
          .replace(/▸.*$/, "")
          .trim()
          .split(/\s{2,}/);
      for (const badge of badges(frame)) expect(badge.replace(/[^A-Za-z]/g, "").length).toBeGreaterThanOrEqual(3);
      expect(versionLine(frame)).toBe(before);
      expect(badges(frame)[0]).not.toContain("…");
      await clickAt("◂");
      expect(band(await d.wait(banner("Jenkins West")))).toMatch(/Jenkins East ✗\s+Jenkins West ✗\s+Prefer/);
      await clickAt("◂");
      expect(band(await d.wait(banner("Jenkins East")))).toMatch(/Jenkins South ✗\s+Jenkins East ✗\s+Jenkins…/);
      await clickAt("South");
      await d.wait(banner("Jenkins South"));
      await d.arrow("left", 6);
      await d.wait("Welcome");
      await clickAt("◂");
      await settle(d.setup);
      expect(d.frame()).toContain("codepulse shows the builds");
    },
  );
});

test("Start in on a view turned off again is Git: the Summary and Save agree, nothing to write", async () => {
  await withSetup(await open({ providers: [jenkins()] }), async d => {
    await d.tabTo(3, "next to each commit");
    d.enter();
    await d.wait("Token from");
    await d.tabTo(1, "The view this repository opens in");
    d.enter();
    await d.wait("[Dashboard]");
    d.enter();
    await d.wait("[Jenkins]");
    d.tab(1, true);
    await d.wait("next to each commit");
    d.enter();
    await d.wait(shown => !shown.includes("Token from"));
    const summary = await d.tabTo(2, "Changes");
    expect(summary).toMatch(/│ {5}Changes\s*\n.*│ {5}None/);
    d.enter();
    await waitFor(() => d.onSave.mock.calls.length > 0);
    expect(d.onSave.mock.calls[0]?.[0].changed).toEqual({});
  });
});

test("what changed on a provider then turned off is listed, as Save writes it", async () => {
  await withSetup(await open({ providers: [jenkins({ enabled: true })], firstRun: false }), async d => {
    await d.tabTo(3, "next to each commit");
    await d.arrow("down");
    await d.wait("The Jenkins user the token belongs to");
    d.enter();
    await d.wait("enter confirm");
    await d.type("ci-bot");
    d.enter();
    await d.wait("esc close");
    await d.arrow("up");
    await d.wait("next to each commit");
    d.enter();
    await d.wait(shown => !shown.includes("Token from"));
    const summary = await d.tabTo(2, "Changes");
    expect(summary).toMatch(
      /│ {5}Jenkins\s*\n.*│ {7}Enabled\s+on {2}→ {2}off\s*\n.*│ {7}Username\s+none {2}→ {2}ci-bot/,
    );
  });
});

test("a field left for another step keeps what was typed, as the Menu's does", async () => {
  await withSetup(await open(), async d => {
    await d.arrow("down", 2);
    d.enter();
    await d.wait("enter confirm");
    await d.type("mygroup");
    await d.clickText("▸");
    await d.wait("Predefined");
    await d.arrow("left");
    expect(lineOf(await d.wait("App name"), "Group")).toMatch(/mygroup\s*$/);
  });
});

test("a value a field refuses keeps it open, and the banner says so until it changes", async () => {
  await withSetup(await open({ providers: [jenkins({ enabled: true })] }), async d => {
    await d.tabTo(3, "next to each commit");
    await d.arrow("down", 3);
    await d.wait("The environment variable holding the token");
    d.enter();
    await d.wait("enter confirm");
    await d.type(" x");
    d.enter();
    const frame = await d.wait("Not a valid variable name");
    expect(frame).toContain("enter confirm");
    expect(lineOf(frame, "Token variable")).toContain("✗");
    await d.type("y");
    await eventually(() => expect(d.frame()).not.toContain("Not a valid"));
  });
});

test("a list's new entry it already has (with a trailing slash too) is refused, and the banner says it is in the list", async () => {
  const job = "https://ci.example.com/job/shop";
  await withSetup(await open({ providers: [jenkins({ enabled: true, jobs: [{ url: job }] })] }), async d => {
    await d.tabTo(3, "next to each commit");
    await d.arrow("down", 4);
    await d.wait("The address of a Jenkins job");
    d.enter();
    await d.wait("enter confirm");
    await d.type(`${job}/`);
    d.enter();
    expect(await d.wait("Already listed")).toContain("The list has this job already.");
  });
});

test("the wheel over the step's other rows doesn't move them while a field is edited: it is never typed in unseen", async () => {
  await withSetup(await open({ providers: [jenkins({ enabled: true })] }), async d => {
    d.setup.resize(80, 20);
    await d.tabTo(3, "next to each commit");
    await d.arrow("down");
    await d.wait("The Jenkins user the token belongs to");
    d.enter();
    await d.wait("enter confirm");
    await d.type("tt");
    const rows = () => d.frame().split("\n");
    const field = rows().findLastIndex(line => line.includes("Username"));
    const at = rows().findIndex(line => line.includes("Enabled"));
    for (let i = 0; i < 8; i++) await d.setup.mockMouse.scroll(20, at, "down");
    await settle(d.setup);
    expect(rows().findLastIndex(line => line.includes("Username"))).toBe(field);
  });
});

test("a job listed already, its path typed whole: Tab adds no other job holding it, and the banner says it is listed", async () => {
  const shop = "https://ci.example.com/job/shop";
  const nightly = "https://ci.example.com/job/demo/job/shop-nightly";
  const suggestions = {
    "New job": [
      { value: shop, label: "shop" },
      { value: nightly, label: "demo/shop-nightly" },
    ],
  };
  await withSetup(
    await open({ providers: [jenkins({ enabled: true, jobs: [{ url: shop }] }, { suggestions })] }),
    async d => {
      await d.tabTo(3, "next to each commit");
      await d.arrow("down", 4);
      await d.wait("The address of a Jenkins job");
      d.enter();
      await d.wait("enter confirm");
      await d.arrow("down");
      await d.wait("demo/shop-nightly");
      await d.type("shop");
      d.tab();
      const frame = await d.wait("Already listed");
      expect(frame).toContain("The list has this job already.");
      expect(frame).not.toContain("Job #2");
    },
  );
});

test("New job's list shows a job listed already muted with ✓ at its right, a long address cut before it, never chosen", async () => {
  const job = `https://ci.example.com/job/${"team/".repeat(12)}shop`;
  await withSetup(
    await open({
      providers: [jenkins({ enabled: true, jobs: [{ url: job }] }, { suggestions: { "New job": [{ value: job }] } })],
    }),
    async d => {
      await d.tabTo(3, "next to each commit");
      await d.arrow("down", 4);
      await d.wait("The address of a Jenkins job");
      d.enter();
      // Nothing to choose, but the list opens to show it is listed already.
      await d.wait("↓ open list");
      await d.arrow("down");
      const frame = await d.wait("team/shop");
      const line = lineOf(frame, "team/shop");
      expect(line).toMatch(/team\/shop\s+✓ │/);
      const spans = d.setup.captureSpans().lines.flatMap(l => l.spans);
      expect(String(spans.find(span => span.text.includes("team/shop"))?.fg)).not.toBe(
        String(spans.find(span => span.text.includes("Enabled"))?.fg),
      );
      // ↓ finds nothing to choose: Enter takes what the field holds, nothing, and leaves it.
      await d.arrow("down");
      d.enter();
      await d.wait("enter edit");
      expect(d.frame()).not.toContain("Job #2");
    },
  );
});

test("Esc on New job adds what it holds, as leaving it does: the footer says cancel until there is something to add", async () => {
  const job = "https://ci.example.com/job/shop";
  await withSetup(await open({ providers: [jenkins({ enabled: true })] }), async d => {
    await d.tabTo(3, "next to each commit");
    await d.arrow("down", 4);
    await d.wait("The address of a Jenkins job");
    d.enter();
    expect(await d.wait("enter confirm")).toContain("esc cancel");
    await d.type("x");
    expect(await d.wait(shown => lineOf(shown, "New job").includes("x"))).toContain("esc cancel");
    d.setup.mockInput.pressBackspace();
    await d.type(job);
    await d.wait("esc done");
    d.esc();
    expect(await d.wait(`· ${job}`)).toContain("esc close");
    expect(lineOf(await d.tabTo(2, "Changes"), "Job added")).toContain("job/shop");
    d.enter();
    await waitFor(() => d.onSave.mock.calls.length > 0);
    expect(d.onSave.mock.calls[0]?.[0].providers[JENKINS_ID]).toMatchObject({ jobs: [{ url: job }] });
  });
});

test("a provider copied but left off says it stays off once, above its changes", async () => {
  const source = makeSource("shop-web", undefined, {
    providers: { [JENKINS_ID]: { ...jenkinsProvider.settings.defaults, enabled: false, username: "ci-bot" } },
  });
  await withSetup(await open({ providers: [jenkins()], sources: [source] }, "welcome"), async d => {
    d.enter();
    await d.wait("│ shop-web");
    d.enter();
    await d.wait("Copied from shop-web");
    await d.arrow("right", 6);
    const summary = await d.wait("Changes");
    expect(summary).toMatch(/│ {5}Jenkins {2}stays off\s*\n.*│ {7}Username\s+none {2}→ {2}ci-bot/);
    expect(summary).not.toContain("(off)");
  });
});

test("Copy from a repository without a group copies that too: the group typed before it goes", async () => {
  await withSetup(await open({ sources: [makeSource("notes")] }), async d => {
    await d.arrow("down", 2);
    d.enter();
    await d.wait("enter confirm");
    await d.type("mine");
    d.enter();
    await d.wait(shown => lineOf(shown, "Group ").includes("mine"));
    await d.arrow("left");
    await d.wait("codepulse shows the builds");
    d.enter();
    await d.wait("│ notes");
    d.enter();
    await d.wait("Copied from notes");
    expect(lineOf(await d.tabTo(1, "App name"), "Group ")).not.toContain("mine");
  });
});

test("Welcome names the providers, each with a step of its own", async () => {
  await withSetup(
    await open({ providers: [jenkins(), jenkins({}, { id: "jenkins-east", name: "Jenkins East" })] }, "welcome"),
    async d => {
      expect(d.frame().replace(/\s*\n\s*│?\s*/g, " ")).toContain(
        "Each provider (Jenkins, Jenkins East) has a step of its own.",
      );
    },
  );
});

test("a list shows values only, as wide as the field: the help above says who uses the chosen one, and follows ↓", async () => {
  await withSetup(await open(), async d => {
    await d.arrow("down", 2);
    d.enter();
    await d.wait("↓ open list");
    await d.arrow("down");
    let frame = await d.wait("│ payments");
    const top = frame.split("\n").find(line => line.includes("┐")) ?? "";
    expect(top.indexOf("┌")).toBe(lineOf(frame, "Group ").indexOf("Enter group") - 1);
    expect(lineOf(frame, "│ shop ")).not.toContain("shop-web");
    expect(frame).toContain("Used by");
    const first = lineOf(frame, "Used by");
    await d.arrow("down");
    frame = await d.wait(shown => lineOf(shown, "Used by") !== first);
    d.esc();
    // Closed, the help is the field's again.
    await d.wait(shown => !shown.includes("Used by"));
  });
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
  await withSetup(await open({ providers: [provider] }), async d => {
    expect(await d.tabTo(3, "next to each commit")).toContain("It needs a username, a token and a job.");
    d.enter();
    const frame = await d.wait("not found ✗");
    expect(frame).not.toContain("It needs");
    expect(frame).toMatch(/Requirements\s*\n.*│ {5}Java\s+found ✓\s*\n.*│ {5}Maven\s+not found ✗/);
    expect(frame).toMatch(/Jenkins ✗/);
    await d.arrow("up");
    await d.wait("Without Maven, nothing builds. Install Maven.");
    expect(await d.tabTo(2, "Still needed")).toMatch(/│\s+Jenkins\s+Maven\s*\n/);
    expect(ran).not.toHaveBeenCalled();
  });
});

test("a Save that couldn't write says so on the Summary, and Enter tries again", async () => {
  const onSave = mock((_values: GuidedSetupValues) => false);
  await withSetup(await open({ onSave }), async d => {
    await d.tabTo(4, "Changes");
    d.enter();
    await d.wait("couldn't be written");
    d.enter();
    await waitFor(() => onSave.mock.calls.length === 2);
  });
});

test("the Summary lists what a provider turned on still needs, before the changes", async () => {
  await withSetup(await open({ providers: [jenkins()] }), async d => {
    await d.tabTo(3, "next to each commit");
    d.enter();
    await d.wait("Token from");
    const summary = await d.tabTo(2, "Still needed");
    expect(summary).toMatch(/│\s+Jenkins\s+A username and a job\s*\n/);
    expect(summary).toContain("Enter saves anyway. A provider under Still needed");
    const lines = summary.split("\n");
    expect(lines.findIndex(line => line.includes("Still needed"))).toBeLessThan(
      lines.findIndex(line => line.includes("Changes")),
    );
  });
});

test("Copy from takes another repository's group, theme, preferences and sign-in, never its app name or its jobs", async () => {
  const source = makeSource("shop-web", "shop", {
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
  });
  await withSetup(
    await open({ providers: [jenkins()], sources: [source], saved: { appName: "shop" } }, "welcome"),
    async d => {
      d.enter();
      expect(await d.wait("│ shop-web")).not.toMatch(/│ shop\s+│/);
      d.setup.mockInput.pressArrow("down");
      d.enter();
      expect(lineOf(await d.wait("esc close"), "Copy from")).toMatch(/shop-web\s*$/);
      expect(lineOf(await d.tabTo(1, "App name"), "Group ")).toMatch(/shop\s*$/);
      const frame = await d.tabTo(3, "next to each commit");
      expect(lineOf(frame, "Enabled")).toContain("[on]");
      expect(lineOf(frame, "Username")).toMatch(/ci-bot/);
      const shown = [await d.tabTo(2, "Changes")];
      for (let i = 0; i < 12 && !(shown.at(-1) ?? "").includes("↑  more"); i++) {
        await d.arrow("down");
        shown.push(d.frame());
      }
      const summary = shown.join("\n");
      expect(summary.indexOf("Colour theme")).toBeLessThan(summary.indexOf("Time window"));
      expect(lineOf(summary, "Username")).toMatch(/none {2}→ {2}ci-bot/);
      expect(lineOf(summary, "Colour theme")).toMatch(/→ {2}Nord/);
      expect(lineOf(summary, "Page size")).toMatch(/200 {2}→ {2}500/);
      expect(summary).toMatch(
        /│ {5}Dashboard\s*\n.*│ {7}Enabled\s+on {2}→ {2}off\s*\n.*│ {7}Time window\s+7d {2}→ {2}30d/,
      );
      expect(summary).not.toContain("App name");
      expect(summary).not.toContain("job/shop-web");
      d.enter();
      await waitFor(() => d.onSave.mock.calls.length > 0);
      const values = d.onSave.mock.calls[0]?.[0];
      expect(values?.appName).toBe("shop");
      expect(values?.providers[JENKINS_ID]).toMatchObject({ enabled: true, username: "ci-bot", jobs: [] });
    },
  );
});

test("Copy from copies once per pick: its list opens on the first, Esc leaves it, the same again keeps changes, one without a group leaves none", async () => {
  await withSetup(
    await open({ sources: [makeSource("shop-web", "shop"), makeSource("notes")] }, "welcome"),
    async d => {
      const group = async () => lineOf(await d.tabTo(1, "App name"), "Group ");
      const back = async () => {
        await d.arrow("left");
        return d.wait("codepulse shows the builds");
      };
      expect(d.frame()).toContain("New repository");
      d.enter();
      await d.wait("│ notes");
      expect(d.frame()).not.toContain("New repository");
      d.esc();
      await d.wait(shown => !shown.includes("│ notes"));
      d.esc();
      expect(await d.wait("esc close")).toContain("New repository");
      d.enter();
      await d.wait("│ notes");
      d.enter();
      let frame = await d.wait(shown => lineOf(shown, "Copy from").includes("shop-web"));
      expect(frame).toContain("Copied from shop-web");
      expect(frame).toContain("The next steps are filled in with its settings.");
      expect(await group()).toMatch(/shop\s*$/);
      d.enter();
      await d.wait("enter confirm");
      await d.type("-team");
      d.enter();
      await d.wait(shown => lineOf(shown, "Group ").includes("shop-team"));
      await back();
      d.enter();
      await d.wait("│ notes");
      d.enter();
      await d.wait("esc close");
      expect(await group()).toMatch(/shop-team\s*$/);
      await back();
      d.enter();
      await d.wait("│ notes");
      await d.arrow("down");
      d.enter();
      await d.wait(shown => lineOf(shown, "Copy from").includes("notes"));
      expect(await group()).not.toContain("shop");
      await back();
      d.enter();
      await d.wait("│ shop-web");
      d.enter();
      frame = await d.wait("esc close");
      expect(lineOf(frame, "Copy from")).toContain("notes");
      expect(frame).toContain("Copied from notes");
    },
  );
});

test("New job offers other repositories' jobs under muted group headers, this one's group first, not those listed", async () => {
  const listed = "https://ci.example.com/job/shop-api";
  const asked = mock((_label: string, _group: string) => {});
  await withSetup(
    await open({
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
    }),
    async d => {
      await d.tabTo(3, "next to each commit");
      await d.arrow("down", 4);
      await d.wait("The address of a Jenkins job");
      d.enter();
      await d.wait("↓ open list");
      await d.arrow("down");
      const frame = await d.wait("job/billing");
      expect(asked).toHaveBeenCalledWith("New job", "shop");
      expect(frame).toContain("│ https://ci.example.com/job/billing ");
      const badge = lineOf(frame, "New job").indexOf("▴");
      const border = frame.split("\n").find(line => line.includes("┐")) ?? "";
      expect(border.lastIndexOf("┐")).toBe(badge + 3);
      expect(border.indexOf("┌")).toBeLessThan(lineOf(frame, "New job").indexOf("Enter job address"));
      const lines = frame.split("\n");
      const at = (text: string) => lines.findIndex(line => line.includes(text));
      expect(at("│ shop ")).toBeLessThan(at("job/shop-web"));
      expect(at("job/shop-web")).toBeLessThan(at("│ Others"));
      expect(at("│ Others")).toBeLessThan(at("job/billing"));
      // The one listed already shows, with ✓.
      expect(lines.find(line => /│ \S*job\/shop-api/.test(line))).toMatch(/job\/shop-api\s+✓ │/);
      const findFg = (text: string) =>
        d.setup
          .captureSpans()
          .lines.flatMap(l => l.spans)
          .find(s => s.text.includes(text))?.fg;
      expect(String(findFg("Others"))).not.toBe(String(findFg("job/billing")));
      // Enter puts the chosen job in the field, the list closed, to be edited: Enter then adds it.
      d.enter();
      await eventually(() => expect(d.frame()).not.toContain("job/billing"));
      expect(d.frame()).not.toContain("· https://ci.example.com/job/shop-web");
      await d.type("-v2");
      await d.wait("shop-web-v2");
      d.enter();
      await d.wait("· https://ci.example.com/job/shop-web-v2");
    },
  );
});

test("a long list never ends on a header without its values, and its last line says which way there is more", async () => {
  const job = (name: string, group: string) => ({ value: `https://ci.example.com/job/${name}`, group });
  await withSetup(
    await open({
      saved: { group: "shop" },
      providers: [
        jenkins(
          { enabled: true },
          {
            suggestions: {
              "New job": [
                ...["web", "api", "admin", "search", "cart", "auth"].map(n => job(n, "shop")),
                ...["billing", "ledger", "payout", "refund", "tax"].map(n => job(n, "Others")),
              ],
            },
          },
        ),
      ],
    }),
    async d => {
      await d.tabTo(3, "next to each commit");
      await d.arrow("down", 4);
      await d.wait("The address of a Jenkins job");
      d.enter();
      await d.wait("↓ open list");
      await d.arrow("down");
      let frame = await d.wait("│ ↓  more");
      expect(frame).toContain("job/search");
      const shown = frame.split("\n");
      const listLine = shown.findIndex(line => line.includes("│ ↓  more"));
      // A header ending what shows has its first value under it, in the empty line's place.
      expect(shown[listLine - 2]).toContain("│ Others");
      expect(shown[listLine - 1]).toContain("job/billing");
      const listColumn = shown[listLine]?.indexOf("more") ?? 0;
      for (let i = 0; i < 6; i++) await d.setup.mockMouse.scroll(listColumn, listLine, "down");
      frame = await d.wait("│ ↑  more");
      expect(frame).toContain("│ Others");
      expect(frame).toContain("job/ledger");
      for (let i = 0; i < 6; i++) await d.setup.mockMouse.scroll(listColumn, listLine, "up");
      expect(await d.wait("│ ↓  more")).toContain("job/web");
      // The wheel down chose the first value it showed, cart at last, kept as it came back: two down is billing.
      await d.arrow("down", 2);
      frame = await d.wait("│ ↑↓ more");
      const lines = frame.split("\n");
      expect(lines.findIndex(line => line.includes("│ Others"))).toBe(
        lines.findIndex(line => line.includes("job/billing")) - 1,
      );
      await d.arrow("down", 4);
      expect(await d.wait("│ ↑  more")).toContain("job/payout");
    },
  );
});

test("Copy from lists the repositories under their groups, this one's first, those without one last", async () => {
  await withSetup(
    await open(
      {
        saved: { group: "shop" },
        firstRun: false,
        sources: [makeSource("billing", "payments"), makeSource("notes"), makeSource("shop-web", "shop")],
      },
      "welcome",
    ),
    async d => {
      d.enter();
      const frame = await d.wait("│ notes");
      expect(frame).toContain("In group shop.");
      const order = [
        "│ In your group shop",
        "│ shop-web",
        "│ In group payments",
        "│ billing",
        "│ Without a group",
        "│ notes",
      ].map(t => frame.split("\n").findIndex(l => l.includes(t)));
      expect(order.every(index => index > 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
    },
  );
});

test("without another repository's settings, Welcome has no Copy from, and its banner greets a new repository", async () => {
  await withSetup(await open({}, "welcome"), async d => {
    for (const s of ["codepulse shows the builds", "New repository", "This repository is new to codepulse."])
      expect(d.frame()).toContain(s);
    expect(d.frame()).not.toContain("Copy from");
  });
});

test("a list longer than the step says which way there is more: below, both ways, then above at its end", async () => {
  const themes = Array.from({ length: 24 }, (_, at) => ({ id: `theme-${at}`, name: `Theme ${at}` }));
  await withSetup(await open({ themes }), async d => {
    await d.tabTo(1, "│     ↓  more");
    await d.arrow("up");
    await d.wait("↑  more");
    for (let i = 0; i < 16; i++) await d.arrow("up");
    await d.wait("↑↓ more");
  });
});

test("the more marker follows a step change in the frame that draws it: none on a step that fits", async () => {
  const themes = Array.from({ length: 24 }, (_, at) => ({ id: `theme-${at}`, name: `Theme ${at}` }));
  await withSetup(await open({ themes }), async d => {
    await d.tabTo(1, "↓  more");
    d.tab();
    await d.setup.renderOnce();
    expect(d.frame()).toContain("in one view");
    expect(d.frame()).not.toContain("more");
    d.tab(1, true);
    await d.setup.renderOnce();
    expect(d.frame()).toContain("Predefined");
    expect(d.frame()).toContain("↓  more");
  });
});

test("j and k move as ↓ and ↑, as on the project list", async () => {
  await withSetup(await open(), async d => {
    await d.type("j");
    await d.type("j");
    await d.wait("Repositories in one group");
    await d.type("k");
    await d.wait("The repository's folder");
  });
});

test("a provider with no rows of its own has its step, with Enabled alone", async () => {
  const bare: SetupProvider = {
    ...jenkins(),
    id: "bare",
    name: "Bare",
    setup: { shows: "results", sections: [], explanations: {} },
  };
  await withSetup(await open({ providers: [bare] }), async d => {
    await d.tabTo(3, "next to each commit");
    d.enter();
    const frame = await d.wait(shown => lineOf(shown, "Enabled").includes("[on]"));
    expect(frame).toMatch(/Dashboard\s+Bare\s+Preferences/);
    expect(frame).not.toContain("Token from");
    expect(frame).not.toContain("↑/↓ navigate");
  });
});

test("New job's list says it loads from Jenkins, then has the server's jobs first, the other repositories' after; open again, it asks no one", async () => {
  const kept = createLookupCache();
  const listed = "https://ci.example.com/job/shop";
  let answer: (result: LookupResult) => void = () => {};
  const load = mock(() => new Promise<LookupResult>(resolve => (answer = resolve)));
  const asked = mock((_label: string, _settings: SettingsSection, _repo: { group: string; appName: string }) => {});
  const provider: SetupProvider = {
    ...jenkins(
      { enabled: true, jobs: [{ url: listed }] },
      { suggestions: { "New job": [{ value: "https://ci.example.com/job/billing" }] } },
    ),
    lookup: (label, settings, repo) => {
      asked(label, settings, repo);
      const lookup = { key: "jenkins", source: "Jenkins", empty: "Jenkins lists no jobs.", load };
      return label === "New job" ? { ...lookup, load: () => kept.load(lookup) } : undefined;
    },
  };
  await withSetup(await open({ saved: { group: "shop", appName: "storefront" }, providers: [provider] }), async d => {
    await d.tabTo(3, "next to each commit");
    await d.arrow("down", 4);
    await d.wait("The address of a Jenkins job");
    d.enter();
    await d.wait("↓ open list");
    // Asked as the list opens, not as the field does: a token command runs only then.
    expect(load).not.toHaveBeenCalled();
    await d.arrow("down");
    await d.wait("Loading from Jenkins…");
    expect(asked).toHaveBeenCalledWith("New job", expect.objectContaining({ jobs: [{ url: listed }] }), {
      group: "shop",
      appName: "storefront",
    });
    answer({
      suggestions: [
        { value: listed, group: "Built from shop" },
        { value: "https://ci.example.com/job/shop-nightly", group: "Built from shop" },
      ],
    });
    const frame = await d.wait("job/shop-nightly");
    const lines = frame.split("\n");
    const at = (text: string) => lines.findIndex(line => line.includes(text));
    expect(frame).not.toContain("Loading from");
    // The one listed already shows, with ✓.
    expect(lines.find(line => /│ \S*job\/shop /.test(line))).toMatch(/job\/shop\s+✓ │/);
    expect(at("│ Built from shop")).toBeLessThan(at("job/shop-nightly"));
    expect(at("job/shop-nightly")).toBeLessThan(at("│ Used by other repositories"));
    expect(at("│ Used by other repositories")).toBeLessThan(at("job/billing"));
    d.esc();
    await d.wait("esc cancel");
    d.esc();
    await d.wait("esc close");
    d.enter();
    await d.wait("↓ open list");
    await d.arrow("down");
    await d.wait("job/shop-nightly");
    expect(load).toHaveBeenCalledTimes(1);
  });
});

test("a field's server that couldn't answer says why atop its list, and is asked again as it opens again", async () => {
  const kept = createLookupCache();
  const load = mock(async (): Promise<LookupResult> => ({ suggestions: [], failed: "Jenkins refused the token." }));
  const lookup = { key: "jenkins", source: "Jenkins", empty: "Jenkins lists no jobs.", load };
  const provider: SetupProvider = {
    ...jenkins({ enabled: true }),
    lookup: label => (label === "New job" ? { ...lookup, load: () => kept.load(lookup) } : undefined),
  };
  await withSetup(await open({ providers: [provider] }), async d => {
    await d.tabTo(3, "next to each commit");
    await d.arrow("down", 4);
    await d.wait("The address of a Jenkins job");
    d.enter();
    await d.wait("↓ open list");
    await d.arrow("down");
    expect(await d.wait("│ Jenkins refused the token.")).toContain("esc close list");
    d.esc();
    await d.wait("esc cancel");
    d.esc();
    await d.wait("esc close");
    d.enter();
    await d.wait("↓ open list");
    await d.arrow("down");
    await d.wait("│ Jenkins refused the token.");
    expect(load).toHaveBeenCalledTimes(2);
  });
});

test("a value chosen stays chosen as the server's values come above it; a server with none says so", async () => {
  let answer: (result: LookupResult) => void = () => {};
  const load = mock(() => new Promise<LookupResult>(resolve => (answer = resolve)));
  const provider: SetupProvider = {
    ...jenkins(
      { enabled: true },
      {
        suggestions: {
          "New job": [{ value: "https://ci.example.com/job/billing" }, { value: "https://ci.example.com/job/cart" }],
        },
      },
    ),
    lookup: label =>
      label === "New job" ? { key: "jenkins", source: "Jenkins", empty: "Jenkins lists no jobs.", load } : undefined,
  };
  await withSetup(await open({ providers: [provider] }), async d => {
    await d.tabTo(3, "next to each commit");
    await d.arrow("down", 4);
    await d.wait("The address of a Jenkins job");
    d.enter();
    await d.wait("↓ open list");
    await d.arrow("down");
    await d.wait("Loading from Jenkins…");
    await d.arrow("down");
    answer({ suggestions: [{ value: "https://ci.example.com/job/server-first", group: "Built from shop" }] });
    await d.wait("job/server-first");
    d.enter();
    const frame = await d.wait(shown => !shown.includes("job/server-first") && shown.includes("↓ open list"));
    expect(lineOf(frame, "New job")).toContain("job/cart");
  });
  const empty = mock(async (): Promise<LookupResult> => ({ suggestions: [] }));
  const none: SetupProvider = {
    ...jenkins({ enabled: true }),
    lookup: () => ({ key: "none", source: "Jenkins", empty: "Jenkins lists no jobs.", load: empty }),
  };
  await withSetup(await open({ providers: [none] }), async d => {
    await d.tabTo(3, "next to each commit");
    await d.arrow("down", 4);
    await d.wait("The address of a Jenkins job");
    d.enter();
    await d.wait("↓ open list");
    await d.arrow("down");
    await d.wait("│ Jenkins lists no jobs.");
  });
});

for (const height of [24, 20])
  test(`at 80x${height}, a list opened above its field stays under the banner: what the banner says shows whole`, async () => {
    const jobs = Array.from({ length: 12 }, (_, at) => ({ value: `https://ci.example.com/job/app-${at}` }));
    await withSetup(
      await open({ providers: [jenkins({ enabled: true }, { suggestions: { "New job": jobs } })] }),
      async d => {
        d.setup.resize(80, height);
        await d.tabTo(3, "next to each commit");
        await d.arrow("down", 4);
        await d.wait("The address of a Jenkins job");
        d.enter();
        await d.wait("↓ open list");
        await d.arrow("down");
        const frame = await d.wait("enter choose");
        const lines = frame.split("\n");
        expect(lines.findIndex(line => line.includes("┌"))).toBeLessThan(
          lines.findLastIndex(line => line.includes("New job")),
        );
        expect(frame).toContain("The address of a Jenkins job");
      },
    );
  });

test("a list holds the first 100 of what matches, its last line saying how many more there are: typing narrows all of them", async () => {
  const jobs = Array.from({ length: 140 }, (_, at) => ({ value: `https://ci.example.com/job/app-${at}` }));
  await withSetup(
    await open({ providers: [jenkins({ enabled: true }, { suggestions: { "New job": jobs } })] }),
    async d => {
      await d.tabTo(3, "next to each commit");
      await d.arrow("down", 4);
      await d.wait("The address of a Jenkins job");
      d.enter();
      await d.wait("↓ open list");
      await d.arrow("down");
      await d.wait("job/app-0 ");
      // ↑ from the first goes round to the last the list holds, and the wheel shows what ends it.
      await d.arrow("up");
      let frame = await d.wait("job/app-99 ");
      expect(frame).not.toContain("job/app-100");
      const lines = frame.split("\n");
      const at = lines.findIndex(line => line.includes("job/app-99 "));
      await d.setup.mockMouse.scroll(lines[at]?.indexOf("app-99") ?? 0, at, "down");
      frame = await d.wait("│ 100 of 140 · type to narrow");
      // Typed, what holds it among all 140: app-13 and app-130 to app-139.
      await d.type("app-13");
      frame = await d.wait("job/app-130");
      expect(frame).not.toContain("type to narrow");
    },
  );
});

test("↑ back to the first job that can be chosen brings back the list's top: its header and the jobs added already above it", async () => {
  const url = (name: string) => `https://ci.example.com/job/${name}`;
  const names = ["added-a", "added-b", ...Array.from({ length: 10 }, (_, at) => `free-${at}`)];
  await withSetup(
    await open({
      providers: [
        jenkins(
          { enabled: true, jobs: [{ url: url("added-a") }, { url: url("added-b") }] },
          { suggestions: { "New job": names.map(name => ({ value: url(name), group: "Built from shop" })) } },
        ),
      ],
    }),
    async d => {
      await d.tabTo(3, "next to each commit");
      await d.arrow("down", 4);
      await d.wait("The address of a Jenkins job");
      d.enter();
      await d.wait("↓ open list");
      await d.arrow("down");
      expect(await d.wait("job/free-0")).toContain("│ Built from shop");
      await d.arrow("down", 8);
      expect(await d.wait("job/free-8")).not.toContain("│ Built from shop");
      await d.arrow("up", 8);
      const frame = await d.wait("│ Built from shop");
      expect(frame).toContain("job/added-a");
      expect(frame).toContain("job/free-0");
    },
  );
});
