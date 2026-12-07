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
      app.actions.setRepoPath("/repo/shop");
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
  } finally {
    await setup.dispose();
    write.mockRestore();
    read.mockRestore();
  }
});
