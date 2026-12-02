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

async function renderMenu(height: number) {
  const write = spyOn(configWrite, "writeConfig").mockReturnValue(true);
  const read = spyOn(config, "getRepoDisplayConfig").mockReturnValue({});
  const checked: ToolId[] = [];
  const system: SystemPort = {
    ...defaultPorts().system,
    trackedFiles: async () => ["pom.xml", "mvnw", "src/main/java/App.java"],
    checkTool: async tool => {
      checked.push(tool);
      return FOUND[tool] ?? { found: false, version: null };
    },
  };
  const [snyk] = createSignal<SnykSettings>({
    enabled: true,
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

test("the menu shows what this machine has of what codepulse needs: Git, and what Snyk needs for this repository", async () => {
  const { setup, checked, restore } = await renderMenu(60);
  try {
    // Repository: Git, its version found.
    const repository = await waitForFrame(setup, "git 2.52.0");
    expect(repository).toMatch(/Version\s+git 2\.52\.0\s+✓/);
    // Providers: below Snyk's settings, the CLI and what a pom.xml needs (no Node: Snyk reads npm lockfiles itself).
    setup.mockInput.pressKey("ARROW_RIGHT");
    setup.mockInput.pressKey("ARROW_RIGHT");
    const providers = await waitForFrame(setup, "not on PATH");
    expect(providers).toContain("What this repository needs");
    expect(providers).toMatch(/Snyk CLI\s+snyk 1\.1303\.2\s+✓/);
    expect(providers).toMatch(/Java\s+for pom\.xml\s+not on PATH\s+✗/);
    expect(providers).toMatch(/Maven\s+for pom\.xml\s+mvnw\s+✓/);
    expect(providers).not.toContain("Gradle");
    expect(providers).not.toContain("npm or pnpm");
    // No explanation on the screen: a missing tool's lives in its tooltip.
    expect(providers).not.toContain("Install a JDK");
    const lines = providers.split("\n");
    const y = lines.findIndex(line => line.includes("not on PATH"));
    await setup.mockMouse.moveTo((lines[y]?.indexOf("Java") ?? 0) + 1, y);
    await settle(setup);
    expect(setup.captureCharFrame()).toContain("Install a JDK");
    // Each checked once, as the menu opened.
    expect([...checked].sort()).toEqual(["git", "java", "maven", "snyk"]);
  } finally {
    await setup.dispose();
    restore();
  }
});

test("on a short screen, the cursor on the last row brings the rows after it into view: Snyk's needs", async () => {
  const { setup, restore } = await renderMenu(34);
  try {
    await waitForFrame(setup, "git 2.52.0");
    setup.mockInput.pressKey("ARROW_RIGHT");
    setup.mockInput.pressKey("ARROW_RIGHT");
    await settle(setup);
    for (let i = 0; i < 40; i++) setup.mockInput.pressKey("ARROW_DOWN");
    const frame = await waitForFrame(setup, "Maven");
    expect(frame).toContain("What this repository needs");
  } finally {
    await setup.dispose();
    restore();
  }
});
