import { expect, spyOn, test } from "bun:test";
import { createSignal } from "solid-js";
import * as config from "../../../adapters/settings/config";
import * as configWrite from "../../../adapters/settings/config-write";
import type { GitPort } from "../../../core/git/port";
import type { ProviderSet } from "../../../core/provider-set";
import type { ToolCheck } from "../../../core/requirements";
import type { SnykTool } from "../../../core/snyk/requirements";
import type { SnykAdapters, SnykSettings } from "../../../core/snyk/service";
import { testRender } from "../../../testing/render";
import { pause, settle, waitFor, waitForFrame } from "../../../testing/wait";
import { defaultPorts, PortsContext, resolvePorts } from "../../context/ports";
import { AppStateContext, createAppState } from "../../context/state";
import { createThemeState, ThemeContext } from "../../context/theme";
import { TOKEN_SETUP } from "../../providers/shared/menu-rows";
import { SNYK_SETUP } from "../../providers/snyk/menu-items";
import type { RepoSettings } from "../../types/repo-settings";
import { HoverTipHost } from "../hover-tip";
import MenuDialog from "./menu-dialog";

/** A machine with the Snyk CLI and a Maven wrapper in the repository, but no Java. */
const FOUND: Partial<Record<SnykTool, ToolCheck>> = {
  snyk: { found: true, version: "snyk 1.1303.2" },
  maven: { found: true, version: "mvnw" },
};

/** A screen every row of Providers fits on, the requirements at its end included. */
const TALL = 70;

async function renderMenu(
  height: number,
  snykEnabled = true,
  files = ["pom.xml", "mvnw", "src/main/java/App.java"],
  found = FOUND,
  options: {
    onClose?: () => void;
    later?: Partial<Record<SnykTool, Promise<ToolCheck>>>;
    /** Each listing of the tracked paths, in turn (the last one again after them). */
    listings?: string[][];
    /** What the tracked paths wait for: a slow machine lists them after the tab shows. */
    listed?: Promise<void>;
    /** Tools whose check fails (its promise rejects). */
    failing?: SnykTool[];
    /** Snyk's settings, over the defaults. */
    snyk?: Partial<SnykSettings>;
  } = {},
) {
  const write = spyOn(configWrite, "writeConfig").mockReturnValue(true);
  const read = spyOn(config, "getRepoDisplayConfig").mockReturnValue({});
  const checked: SnykTool[] = [];
  const listed = { times: 0 };
  // The repository's paths through the Git port, the tools through Snyk's own adapters.
  const git: GitPort = {
    ...defaultPorts().git,
    trackedFiles: async () => {
      const listing = options.listings?.[Math.min(listed.times, options.listings.length - 1)] ?? files;
      listed.times++;
      await options.listed;
      return listing;
    },
  };
  const real = defaultPorts().providers;
  const providers: ProviderSet = {
    ...real,
    adapters: (definition => {
      const adapters = real.adapters(definition);
      if (definition.key !== "snyk") return adapters;
      return {
        ...(adapters as SnykAdapters),
        checkTool: async (tool: SnykTool) => {
          checked.push(tool);
          if (options.failing?.includes(tool)) throw new Error(`${tool} check failed`);
          return (await options.later?.[tool]) ?? found[tool] ?? { found: false, version: null };
        },
      };
    }) as ProviderSet["adapters"],
  };
  const [snyk, setSnyk] = createSignal<SnykSettings>({
    enabled: snykEnabled,
    tokenEnvVar: "SNYK_TOKEN",
    autoScanBranches: [],
    scanLatestTag: false,
    maxCachedScans: 200,
    staleAfterDays: 7,
    rescanStale: true,
    ...options.snyk,
  });
  const off = () => ({ enabled: false });
  const providerSettings = {
    of: (definition: { key: string }) => (definition.key === "snyk" ? snyk : off),
    set: () => {},
  } as unknown as RepoSettings;
  const setup = await testRender(
    () => {
      const app = createAppState(100, 0, 0);
      app.actions.setRepoPath("/repo/needs");
      app.actions.setCurrentBranch("main");
      return (
        <ThemeContext.Provider value={createThemeState()}>
          <PortsContext.Provider value={resolvePorts({ git, providers })}>
            <AppStateContext.Provider value={app}>
              <HoverTipHost>
                <MenuDialog
                  onClose={options.onClose ?? (() => {})}
                  onReload={() => {}}
                  onFetch={() => {}}
                  onViewBranch={() => {}}
                  providerSettings={providerSettings}
                />
              </HoverTipHost>
            </AppStateContext.Provider>
          </PortsContext.Provider>
        </ThemeContext.Provider>
      );
    },
    { width: 110, height, useMouse: true, enableMouseMovement: true, kittyKeyboard: true },
  );
  const restore = () => {
    write.mockRestore();
    read.mockRestore();
  };
  return { setup, checked, listed, setSnyk, restore };
}

/** Menu → Providers, scrolled to its last rows (the requirements). */
async function toRequirements(setup: Awaited<ReturnType<typeof renderMenu>>["setup"], text: string) {
  setup.mockInput.pressKey("ARROW_RIGHT");
  setup.mockInput.pressKey("ARROW_RIGHT");
  await waitForFrame(setup, text);
  for (let i = 0; i < 45; i++) setup.mockInput.pressKey("ARROW_DOWN");
  return settle(setup).then(() => setup.captureCharFrame());
}

test("Providers ends with the requirements: what this repository needs for Snyk; who needs it in a tooltip", async () => {
  const { setup, checked, listed, restore } = await renderMenu(TALL);
  try {
    // Nothing is listed or checked before the Providers tab is shown.
    await settle(setup);
    expect(listed.times).toBe(0);
    expect(checked).toEqual([]);
    setup.mockInput.pressKey("ARROW_RIGHT");
    setup.mockInput.pressKey("ARROW_RIGHT");
    const frame = await waitForFrame(setup, "not on PATH");
    const lines = frame.split("\n");
    const at = (label: string) => lines.findIndex(line => line.includes(label));
    // Below the providers' settings: those come first.
    expect(at("Requirements")).toBeGreaterThan(at("Dashboard"));
    expect(at("Requirements")).toBeGreaterThan(at("Cache count"));
    // A row is the tool, its version and its mark: no more.
    // Not Git: codepulse doesn't start without it.
    expect(frame).not.toMatch(/^\W*Git\b/m);
    expect(frame).toMatch(/Snyk CLI\s+snyk 1\.1303\.2\s+✓/);
    expect(frame).toMatch(/Java\s+not on PATH\s+✗/);
    expect(frame).toMatch(/Maven\s+mvnw\s+✓/);
    // What this repository doesn't need isn't listed, nor checked.
    for (const tool of ["Gradle", "Bun", "Go", "pnpm", "npm"]) expect(at(tool)).toBe(-1);
    expect([...checked].sort()).toEqual(["java", "maven", "snyk"]);
    // Who needs it, for which files: in its tooltip.
    expect(frame).not.toContain("Snyk uses");
    await setup.mockMouse.moveTo((lines[at("mvnw")]?.indexOf("Maven") ?? 0) + 1, at("mvnw"));
    // Its tooltip: on a slow runner a frame later.
    await waitForFrame(setup, "Snyk uses Maven or mvnw to read the dependencies in pom.xml.");
    // A missing one's tooltip: what happens without it, and the fix.
    expect(frame).not.toContain("Install a Java Development Kit");
    await setup.mockMouse.moveTo((lines[at("not on PATH")]?.indexOf("Java") ?? 0) + 1, at("not on PATH"));
    await waitForFrame(setup, "Install a Java Development");
    // The keyboard reaches them (the last rows); Enter checks a tool again (just installed).
    await setup.mockMouse.moveTo(0, 0);
    for (let i = 0; i < 45; i++) setup.mockInput.pressKey("ARROW_DOWN");
    setup.mockInput.pressKey("ARROW_UP");
    await settle(setup);
    expect(setup.captureCharFrame()).toContain("enter check again");
    setup.mockInput.pressKey("RETURN");
    await settle(setup);
    expect(checked.filter(tool => tool === "java")).toHaveLength(2);
    // With the tracked paths read anew: a wrapper just committed counts.
    expect(listed.times).toBe(2);
  } finally {
    await setup.dispose();
    restore();
  }
});

test("with Snyk off, nothing needs a tool: no requirements section, nothing checked", async () => {
  const { setup, checked, restore } = await renderMenu(TALL, false);
  try {
    setup.mockInput.pressKey("ARROW_RIGHT");
    setup.mockInput.pressKey("ARROW_RIGHT");
    const frame = await waitForFrame(setup, "Dashboard");
    expect(frame).not.toContain("Requirements");
    for (const tool of ["Snyk CLI", "Java", "Maven"]) expect(frame).not.toContain(tool);
    expect(checked).toEqual([]);
  } finally {
    await setup.dispose();
    restore();
  }
});

test("pnpm and npm each have a row: one found is enough, so the other missing isn't listed; neither, both ✗", async () => {
  const node = ["package.json", "package-lock.json"];
  const cli = { snyk: { found: true, version: "snyk 1.1303.2" } };
  const cases: { found: Partial<Record<SnykTool, ToolCheck>>; rows: RegExp[]; absent: string[] }[] = [
    {
      found: { ...cli, pnpm: { found: true, version: "pnpm 10.12.1" }, npm: { found: true, version: "npm 11.4.2" } },
      rows: [/pnpm\s+pnpm 10\.12\.1\s+✓/, /npm\s+npm 11\.4\.2\s+✓/],
      absent: ["not on PATH"],
    },
    {
      found: { ...cli, npm: { found: true, version: "npm 11.4.2" } },
      rows: [/npm\s+npm 11\.4\.2\s+✓/],
      absent: ["pnpm"],
    },
    { found: cli, rows: [/pnpm\s+not on PATH\s+✗/, /npm\s+not on PATH\s+✗/], absent: [] },
  ];
  for (const { found, rows, absent } of cases) {
    const { setup, restore } = await renderMenu(TALL, true, node, found);
    try {
      setup.mockInput.pressKey("ARROW_RIGHT");
      setup.mockInput.pressKey("ARROW_RIGHT");
      await waitForFrame(setup, "snyk 1.1303.2");
      for (let i = 0; i < 45; i++) setup.mockInput.pressKey("ARROW_DOWN");
      const frame = await settle(setup).then(() => setup.captureCharFrame());
      const requirements = frame.slice(frame.indexOf("Requirements"));
      for (const row of rows) expect(requirements).toMatch(row);
      for (const text of absent) expect(requirements).not.toContain(text);
      // Each one's tooltip stands alone: pnpm's doesn't name npm, and the other way round.
      if (rows.length === 2 && absent.length === 0) {
        const lines = frame.split("\n");
        const y = lines.findIndex(line => /^\W*pnpm\s+not on PATH/.test(line.trim()));
        await setup.mockMouse.moveTo((lines[y]?.indexOf("pnpm") ?? 0) + 1, y);
        const tip = await waitForFrame(setup, "Scans still run, but without override suggestions.");
        expect(tip).not.toMatch(/Install (pnpm or )?npm/);
      }
    } finally {
      await setup.dispose();
      restore();
    }
  }
});

test("a tool whose version command fails is on PATH but doesn't run", async () => {
  const found = { ...FOUND, java: { found: false, version: null, broken: true } };
  const { setup, restore } = await renderMenu(TALL, true, undefined, found);
  try {
    const frame = await toRequirements(setup, "doesn't run");
    expect(frame).toMatch(/Java\s+doesn't run\s+✗/);
    // Its tooltip says so first: installing it isn't what's missing.
    const lines = frame.split("\n");
    const y = lines.findIndex(line => line.includes("doesn't run"));
    await setup.mockMouse.moveTo((lines[y]?.indexOf("Java") ?? 0) + 1, y);
    await waitForFrame(setup, "Java is on PATH but doesn't run.");
  } finally {
    await setup.dispose();
    restore();
  }
});

test("the cursor on a row that goes away (npm, once pnpm is found) stays on a row: keys still work", async () => {
  let resolveNpm = (_: ToolCheck) => {};
  const npm = new Promise<ToolCheck>(resolve => {
    resolveNpm = resolve;
  });
  const closed: string[] = [];
  const found = { snyk: { found: true, version: "snyk 1.1303.2" }, pnpm: { found: true, version: "pnpm 10.12.1" } };
  const { setup, restore } = await renderMenu(TALL, true, ["package.json", "package-lock.json"], found, {
    onClose: () => closed.push("closed"),
    later: { npm },
  });
  try {
    // The cursor on the last row: npm, still checking.
    const frame = await toRequirements(setup, "pnpm 10.12.1");
    expect(frame).toMatch(/npm\s+checking…/);
    resolveNpm({ found: false, version: null });
    await settle(setup);
    const after = setup.captureCharFrame();
    expect(after.slice(after.indexOf("Requirements"))).not.toMatch(/\bnpm\s+(checking|not on PATH)/);
    // On pnpm now: Enter checks it again, and Esc closes the menu.
    expect(after).toContain("enter check again");
    setup.mockInput.pressKey("ESCAPE");
    await settle(setup);
    expect(closed).toEqual(["closed"]);
  } finally {
    await setup.dispose();
    restore();
  }
});

test("a row that moved up (pnpm's went away) is still the one a click checks again", async () => {
  const found = { snyk: { found: true, version: "snyk 1.1303.2" }, npm: { found: true, version: "npm 11.4.2" } };
  const { setup, checked, restore } = await renderMenu(TALL, true, ["package.json", "package-lock.json"], found);
  try {
    const frame = await toRequirements(setup, "npm 11.4.2");
    expect(frame.slice(frame.indexOf("Requirements"))).not.toContain("pnpm");
    const lines = frame.split("\n");
    const y = lines.findIndex(line => line.includes("npm 11.4.2"));
    await setup.mockMouse.click((lines[y]?.indexOf("npm") ?? 0) + 1, y);
    await settle(setup);
    expect(checked.filter(tool => tool === "npm")).toHaveLength(2);
  } finally {
    await setup.dispose();
    restore();
  }
});

test("a check that fails says doesn't run, not checking… forever", async () => {
  const { setup, restore } = await renderMenu(TALL, true, undefined, FOUND, { failing: ["java"] });
  try {
    const frame = await toRequirements(setup, "doesn't run");
    expect(frame).toMatch(/Java\s+doesn't run\s+✗/);
    expect(frame).not.toContain("checking…");
  } finally {
    await setup.dispose();
    restore();
  }
});

test("the cursor whose row went away while another tab showed is on a row when the tab shows again", async () => {
  let resolveNpm = (_: ToolCheck) => {};
  const npm = new Promise<ToolCheck>(resolve => {
    resolveNpm = resolve;
  });
  const closed: string[] = [];
  const found = { snyk: { found: true, version: "snyk 1.1303.2" }, pnpm: { found: true, version: "pnpm 10.12.1" } };
  const { setup, restore } = await renderMenu(TALL, true, ["package.json", "package-lock.json"], found, {
    onClose: () => closed.push("closed"),
    later: { npm },
  });
  try {
    // On npm, still checking; then the Branch tab, its cursor moved.
    await toRequirements(setup, "pnpm 10.12.1");
    setup.mockInput.pressKey("ARROW_LEFT");
    await settle(setup);
    setup.mockInput.pressKey("ARROW_DOWN");
    resolveNpm({ found: false, version: null });
    await settle(setup);
    setup.mockInput.pressKey("ARROW_RIGHT");
    const back = await waitForFrame(setup, "pnpm 10.12.1");
    expect(back.slice(back.indexOf("Requirements"))).not.toMatch(/\bnpm\s+(checking|not on PATH)/);
    expect(back).toContain("enter check again");
    setup.mockInput.pressKey("ESCAPE");
    await settle(setup);
    expect(closed).toEqual(["closed"]);
  } finally {
    await setup.dispose();
    restore();
  }
});

test("checking again reads the paths anew: a build file just added names itself in the tooltip", async () => {
  const found = { snyk: { found: true, version: "snyk 1.1303.2" }, maven: { found: true, version: "mvnw" } };
  // Tall enough for every row: the added one shows without scrolling.
  const { setup, checked, restore } = await renderMenu(90, true, undefined, found, {
    listings: [
      ["pom.xml", "mvnw"],
      ["pom.xml", "mvnw", "build.gradle.kts"],
    ],
  });
  try {
    const frame = await toRequirements(setup, "not on PATH");
    expect(frame).not.toContain("Gradle");
    const lines = frame.split("\n");
    const y = lines.findIndex(line => /Java\s+not on PATH/.test(line));
    const x = (lines[y]?.indexOf("Java") ?? 0) + 1;
    await setup.mockMouse.click(x, y);
    // Away from the row: its tooltip would cover the rows below.
    await setup.mockMouse.moveTo(0, 0);
    const after = await waitForFrame(setup, frame => /Gradle\s+not on PATH/.test(frame));
    expect(checked.filter(tool => tool === "java")).toHaveLength(2);
    const y2 = after.split("\n").findIndex(line => /Java\s+not on PATH/.test(line));
    await setup.mockMouse.moveTo(x, y2);
    await waitForFrame(setup, "Scans skip Maven and Gradle projects");
  } finally {
    await setup.dispose();
    restore();
  }
});

/** The tooltip's text: what is inside its box, its lines joined with a space. */
function tooltipText(frame: string): string | null {
  const lines = frame.split("\n");
  const top = lines.findIndex(line => line.includes("┌"));
  if (top < 0) return null;
  const left = lines[top]?.indexOf("┌") ?? 0;
  const right = lines[top]?.indexOf("┐", left) ?? 0;
  const inside: string[] = [];
  for (const line of lines.slice(top + 1)) {
    if (line.slice(left, right + 1).includes("└")) break;
    inside.push(line.slice(left + 1, right).trim());
  }
  return inside.filter(Boolean).join(" ");
}

test("a value the Menu shows cut says all of itself under the mouse: a long token command, a long branch", async () => {
  const command = "codepulse-test-vault read -field=token secret/teams/platform/ci/snyk-api";
  const branch = "feature/PLATFORM-1234-move-the-payment-service-to-the-new-cluster";
  const { setup, restore } = await renderMenu(TALL, true, ["pom.xml", "mvnw"], FOUND, {
    snyk: { tokenFrom: "command", tokenCommand: command, autoScanBranches: [branch] },
  });
  try {
    setup.mockInput.pressKey("ARROW_RIGHT");
    setup.mockInput.pressKey("ARROW_RIGHT");
    const frame = await waitForFrame(setup, "Token from");
    const lines = frame.split("\n");
    const row = (text: string) => lines.findIndex(line => line.includes(text));
    // Both are cut on their rows.
    expect(frame).not.toContain(command);
    expect(frame).not.toContain(branch);
    // Cut at its end: the program stays readable.
    const commandRow = row("codepulse-test-vault read");
    expect(commandRow).toBeGreaterThan(-1);
    await setup.mockMouse.moveTo((lines[commandRow]?.indexOf("Command") ?? 0) + 1, commandRow);
    // Whole, and what the row is for muted below it, as the guided setup's banner says it.
    expect(tooltipText(await waitForFrame(setup, "┌"))).toBe(`${command} ${TOKEN_SETUP.explanations.Command}`);
    const branchRow = row("feature/PLATFORM-1234");
    await setup.mockMouse.moveTo((lines[branchRow]?.indexOf("feature") ?? 0) + 1, branchRow);
    // A name without spaces wraps where the line ends, what the row is for below it.
    const branchTip = tooltipText(
      await waitForFrame(setup, frame => tooltipText(frame)?.includes("PLATFORM") ?? false),
    );
    expect(branchTip?.replaceAll(" ", "")).toBe(`${branch}${SNYK_SETUP.explanations["Branch #"]}`.replaceAll(" ", ""));
    // A value that fits: what the row is for alone.
    const cacheRow = row("Cache count");
    await setup.mockMouse.moveTo((lines[cacheRow]?.indexOf("Cache") ?? 0) + 1, cacheRow);
    const cacheTip = tooltipText(
      await waitForFrame(setup, frame => tooltipText(frame)?.includes("of this many commits") ?? false),
    );
    expect(cacheTip).toBe(SNYK_SETUP.explanations["Cache count"]);
  } finally {
    await setup.dispose();
    restore();
  }
});

test("rows coming in leave the Menu where the wheel put it, and a key shows the cursor's row again", async () => {
  let list!: () => void;
  const { setup, checked, setSnyk, restore } = await renderMenu(40, true, undefined, FOUND, {
    listed: new Promise(resolve => {
      list = resolve;
    }),
  });
  try {
    setup.mockInput.pressKey("ARROW_RIGHT");
    setup.mockInput.pressKey("ARROW_RIGHT");
    const opened = await waitForFrame(setup, "Time window");
    const y = opened.split("\n").findIndex(line => line.includes("Time window"));
    for (let wheel = 0; wheel < 40; wheel++) await setup.mockMouse.scroll(55, y, "down");
    await settle(setup);
    // Scrolled to the rows' end: the first ones, the cursor's among them, are above.
    const scrolled = setup.captureCharFrame();
    expect(scrolled).toContain("Stale after");
    expect(scrolled).not.toContain("Time window");
    const line = () =>
      setup
        .captureCharFrame()
        .split("\n")
        .findIndex(row => row.includes("Stale after"));
    const at = line();
    // The requirements come in below, once the repository's files are listed.
    list();
    await waitFor(() => checked.length > 0);
    await pause(100);
    await settle(setup);
    expect(line()).toBe(at);
    // The provider's own rows are built again (its settings changed).
    setSnyk(settings => ({ ...settings, staleAfterDays: 14 }));
    await waitForFrame(setup, "[14d]");
    await pause(100);
    await settle(setup);
    expect(line()).toBe(at);
    setup.mockInput.pressKey("ARROW_DOWN");
    await waitForFrame(setup, "Time window");
  } finally {
    restore();
    await setup.dispose();
  }
});
