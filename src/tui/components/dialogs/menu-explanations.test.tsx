import { expect, spyOn, test } from "bun:test";
import * as config from "../../../adapters/settings/config";
import * as configWrite from "../../../adapters/settings/config-write";
import { testRender } from "../../../testing/render";
import { waitForFrame } from "../../../testing/wait";
import type { RepoSettings } from "../../app/repo-settings";
import { GitContext } from "../../context/git";
import { defaultPorts } from "../../context/ports";
import { ProvidersContext } from "../../context/providers";
import { AppStateContext, createAppState } from "../../context/state";
import { createThemeState, ThemeContext } from "../../context/theme";
import { SETTING_EXPLANATIONS } from "../../setting-explanations";
import { HoverTipHost } from "../hover-tip";
import MenuDialog from "./menu-dialog";

const DEEP = `/repo/${"nested-folder/".repeat(6)}shop`;

test("a Repository setting under the mouse explains itself in a tooltip, as the guided setup's banner does", async () => {
  const write = spyOn(configWrite, "writeConfig").mockReturnValue(true);
  const read = spyOn(config, "getRepoDisplayConfig").mockReturnValue({});
  const providerSettings = {
    of: () => () => ({ enabled: false }),
    set: () => {},
  } as unknown as RepoSettings;
  const setup = await testRender(
    () => {
      const app = createAppState(100, 0, 0);
      app.actions.setRepoPath(DEEP);
      app.actions.setCurrentBranch("main");
      return (
        <ThemeContext.Provider value={createThemeState()}>
          <GitContext.Provider value={defaultPorts().git}>
            <ProvidersContext.Provider value={defaultPorts().providers}>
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
            </ProvidersContext.Provider>
          </GitContext.Provider>
        </ThemeContext.Provider>
      );
    },
    { width: 110, height: 60, useMouse: true, enableMouseMovement: true },
  );
  try {
    const frame = await waitForFrame(setup, "Page size");
    const lines = frame.split("\n");
    const hover = async (label: string, explanation: string) => {
      const y = lines.findIndex(line => line.includes(label));
      await setup.mockMouse.moveTo((lines[y]?.indexOf(label) ?? 0) + 1, y);
      // The tooltip wraps: its first words are enough.
      await waitForFrame(setup, explanation.split(" ").slice(0, 5).join(" "));
    };
    expect(frame).not.toContain(SETTING_EXPLANATIONS.pageSize);
    await hover("Page size", SETTING_EXPLANATIONS.pageSize);
    await hover("Group", SETTING_EXPLANATIONS.group);
    await hover("Auto fast-forward", SETTING_EXPLANATIONS.autoFastForward);
    // A cut value: the whole of it first, what the row is muted below.
    const y = lines.findIndex(line => line.includes("/repo/nested"));
    expect(lines[y]).not.toContain(DEEP);
    await setup.mockMouse.moveTo((lines[y]?.indexOf("/repo") ?? 0) + 1, y);
    const shown = await waitForFrame(setup, "The folder this repository");
    expect(shown.replace(/[\s│]/g, "")).toContain(DEEP);
    const valueAt = shown.split("\n").findIndex(line => line.includes("/repo/nested"));
    const noteAt = shown.split("\n").findIndex(line => line.includes("The folder this repository"));
    expect(noteAt).toBeGreaterThan(valueAt);
  } finally {
    await setup.dispose();
    write.mockRestore();
    read.mockRestore();
  }
});
