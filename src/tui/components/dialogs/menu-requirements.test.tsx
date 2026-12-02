import { expect, spyOn, test } from "bun:test";
import { createSignal } from "solid-js";
import * as config from "../../../adapters/settings/config";
import * as configWrite from "../../../adapters/settings/config-write";
import type { ToolCheck, ToolId } from "../../../core/requirements";
import type { SnykSettings } from "../../../core/snyk/service";
import type { SystemPort } from "../../../core/system";
import { testRender } from "../../../testing/render";
import { settle, waitForFrame } from "../../../testing/wait";
import type { RepoSettings } from "../../app/repo-settings";
import { defaultPorts } from "../../context/ports";
import { AppStateContext, createAppState } from "../../context/state";
import { SystemContext } from "../../context/system";
import { createThemeState, ThemeContext } from "../../context/theme";
import { HoverTipHost } from "../hover-tip";
import MenuDialog from "./menu-dialog";

/** A machine with Git, the Snyk CLI and a Maven wrapper in the repository, but no Java. */
const FOUND: Partial<Record<ToolId, ToolCheck>> = {
  git: { found: true, version: "git 2.52.0" },
  snyk: { found: true, version: "snyk 1.1303.2" },
  maven: { found: true, version: "mvnw" },
};

async function renderMenu(
  height: number,
  snykEnabled = true,
  files = ["pom.xml", "mvnw", "src/main/java/App.java"],
  found = FOUND,
) {
  const write = spyOn(configWrite, "writeConfig").mockReturnValue(true);
  const read = spyOn(config, "getRepoDisplayConfig").mockReturnValue({});
  const checked: ToolId[] = [];
  const system: SystemPort = {
    ...defaultPorts().system,
    trackedFiles: async () => files,
    checkTool: async tool => {
      checked.push(tool);
      return found[tool] ?? { found: false, version: null };
    },
  };
  const [snyk] = createSignal<SnykSettings>({
    enabled: snykEnabled,
    tokenEnvVar: "SNYK_TOKEN",
    autoScanBranches: [],
    maxCachedScans: 20,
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
          <SystemContext.Provider value={system}>
            <AppStateContext.Provider value={app}>
              <HoverTipHost>
                <MenuDialog
                  onClose={() => {}}
                  onReload={() => {}}
                  onFetch={() => {}}
                  onViewBranch={() => {}}
                  providerSettings={providerSettings}
                />
              </HoverTipHost>
            </AppStateContext.Provider>
          </SystemContext.Provider>
        </ThemeContext.Provider>
      );
    },
    { width: 110, height, useMouse: true, enableMouseMovement: true, kittyKeyboard: true },
  );
  const restore = () => {
    write.mockRestore();
    read.mockRestore();
  };
  return { setup, checked, restore };
}

test("Providers ends with the requirements: Git, then what this repository needs for Snyk; who needs it in a tooltip", async () => {
  const { setup, checked, restore } = await renderMenu(60);
  try {
    // Not in Repository any more: one place for what codepulse needs.
    await settle(setup);
    expect(setup.captureCharFrame()).not.toContain("git 2.52.0");
    setup.mockInput.pressKey("ARROW_RIGHT");
    setup.mockInput.pressKey("ARROW_RIGHT");
    const frame = await waitForFrame(setup, "not on PATH");
    const lines = frame.split("\n");
    const at = (label: string) => lines.findIndex(line => line.includes(label));
    // Below the providers' settings: those come first.
    expect(at("Requirements")).toBeGreaterThan(at("Dashboard"));
    expect(at("Requirements")).toBeGreaterThan(at("Cache count"));
    // A row is the tool, its version and its mark: no more.
    expect(frame).toMatch(/Git\s+git 2\.52\.0\s+✓/);
    expect(frame).toMatch(/Snyk CLI\s+snyk 1\.1303\.2\s+✓/);
    expect(frame).toMatch(/Java\s+not on PATH\s+✗/);
    expect(frame).toMatch(/Maven\s+mvnw\s+✓/);
    // What this repository doesn't need isn't listed, nor checked.
    for (const tool of ["Gradle", "Bun", "Go", "npm or pnpm"]) expect(at(tool)).toBe(-1);
    expect([...checked].sort()).toEqual(["git", "java", "maven", "snyk"]);
    // Who needs it, for which files: in its tooltip.
    expect(frame).not.toContain("Snyk needs");
    await setup.mockMouse.moveTo((lines[at("mvnw")]?.indexOf("Maven") ?? 0) + 1, at("mvnw"));
    await settle(setup);
    expect(setup.captureCharFrame()).toContain("Snyk needs Maven or mvnw to resolve pom.xml.");
    // A missing one's tooltip: what happens without it, and the fix.
    expect(frame).not.toContain("Install a JDK");
    await setup.mockMouse.moveTo((lines[at("not on PATH")]?.indexOf("Java") ?? 0) + 1, at("not on PATH"));
    await settle(setup);
    expect(setup.captureCharFrame()).toContain("Install a JDK");
    // The keyboard reaches them (the last rows); Enter checks a tool again (just installed).
    await setup.mockMouse.moveTo(0, 0);
    for (let i = 0; i < 40; i++) setup.mockInput.pressKey("ARROW_DOWN");
    setup.mockInput.pressKey("ARROW_UP");
    await settle(setup);
    expect(setup.captureCharFrame()).toContain("enter check again");
    setup.mockInput.pressKey("RETURN");
    await settle(setup);
    expect(checked.filter(tool => tool === "java")).toHaveLength(2);
  } finally {
    await setup.dispose();
    restore();
  }
});

test("with Snyk off, its tools are hidden: only Git, which codepulse itself needs", async () => {
  const { setup, checked, restore } = await renderMenu(60, false);
  try {
    setup.mockInput.pressKey("ARROW_RIGHT");
    setup.mockInput.pressKey("ARROW_RIGHT");
    const frame = await waitForFrame(setup, "git 2.52.0");
    expect(frame).toContain("Requirements");
    for (const tool of ["Snyk CLI", "Java", "Maven", "Gradle", "npm or pnpm"]) expect(frame).not.toContain(tool);
    expect(checked).toEqual(["git"]);
  } finally {
    await setup.dispose();
    restore();
  }
});

test("pnpm and npm each have a row: one found is enough, so the other missing isn't listed; neither, both ✗", async () => {
  const node = ["package.json", "package-lock.json"];
  const git = { git: { found: true, version: "git 2.52.0" }, snyk: { found: true, version: "snyk 1.1303.2" } };
  const cases: { found: Partial<Record<ToolId, ToolCheck>>; rows: RegExp[]; absent: string[] }[] = [
    {
      found: { ...git, pnpm: { found: true, version: "pnpm 10.12.1" }, npm: { found: true, version: "npm 11.4.2" } },
      rows: [/pnpm\s+pnpm 10\.12\.1\s+✓/, /npm\s+npm 11\.4\.2\s+✓/],
      absent: ["not on PATH"],
    },
    {
      found: { ...git, npm: { found: true, version: "npm 11.4.2" } },
      rows: [/npm\s+npm 11\.4\.2\s+✓/],
      absent: ["pnpm"],
    },
    { found: git, rows: [/pnpm\s+not on PATH\s+✗/, /npm\s+not on PATH\s+✗/], absent: [] },
  ];
  for (const { found, rows, absent } of cases) {
    const { setup, restore } = await renderMenu(60, true, node, found);
    try {
      setup.mockInput.pressKey("ARROW_RIGHT");
      setup.mockInput.pressKey("ARROW_RIGHT");
      await waitForFrame(setup, "snyk 1.1303.2");
      for (let i = 0; i < 40; i++) setup.mockInput.pressKey("ARROW_DOWN");
      const frame = await settle(setup).then(() => setup.captureCharFrame());
      const requirements = frame.slice(frame.indexOf("Requirements"));
      for (const row of rows) expect(requirements).toMatch(row);
      for (const text of absent) expect(requirements).not.toContain(text);
      // Each one's tooltip stands alone: pnpm's doesn't name npm, and the other way round.
      if (rows.length === 2 && absent.length === 0) {
        const lines = frame.split("\n");
        const y = lines.findIndex(line => /^\W*pnpm\s+not on PATH/.test(line.trim()));
        await setup.mockMouse.moveTo((lines[y]?.indexOf("pnpm") ?? 0) + 1, y);
        await settle(setup);
        const tip = setup.captureCharFrame();
        expect(tip).toContain("Without pnpm, there are no override hints");
        expect(tip).not.toMatch(/Install (pnpm or )?npm/);
      }
    } finally {
      await setup.dispose();
      restore();
    }
  }
});
