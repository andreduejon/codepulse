import { expect, test } from "bun:test";
import type { GraphBadge } from "../../../core/provider-model";
import { testRender } from "../../../testing/render";
import { settle, waitForFrame } from "../../../testing/wait";
import { HoverTipHost } from "../../components/hover-tip";
import { AppStateContext, createAppState } from "../../context/state";
import { createThemeState, ThemeContext } from "../../context/theme";
import { ciGraphColumns } from "./ci-columns";

const SHA = "a".repeat(40);
const withCounts = { failCount: 2, passCount: 0, runningCount: 0, latestRunAt: "", latestStatus: "fail" } as GraphBadge;

/** A column's counts under the mouse, with what the columns' `opens` says a click on them opens. */
async function hoverCounts(opens: readonly [string | undefined, string | undefined]) {
  const columns = ciGraphColumns("cancelled", "github-actions");
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <AppStateContext.Provider value={createAppState(100, 0, 0)}>
          <HoverTipHost>
            <box flexDirection="row">
              <columns.Cells
                sha={SHA}
                badge={withCounts}
                uncommitted={false}
                active={false}
                dimmed={false}
                widths={{ first: 12, second: 12 }}
                opens={() => opens}
              />
            </box>
          </HoverTipHost>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 60, height: 8, useMouse: true, enableMouseMovement: true },
  );
  await setup.renderOnce();
  await setup.mockMouse.moveTo(1, 0);
  await waitForFrame(setup, "2 failed");
  await settle(setup);
  return setup;
}

test("the counts say a click opens a tab only where the columns' `opens` says it does: one source for both", async () => {
  const opening = await hoverCounts(["github-actions", undefined]);
  try {
    expect(opening.captureCharFrame()).toContain("2 failed");
    expect(opening.captureCharFrame()).toMatch(/click to open the .+ tab/);
  } finally {
    await opening.dispose();
  }
  const not = await hoverCounts([undefined, undefined]);
  try {
    expect(not.captureCharFrame()).toContain("2 failed");
    expect(not.captureCharFrame()).not.toContain("click to open");
  } finally {
    await not.dispose();
  }
});
