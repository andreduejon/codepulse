import { expect, test } from "bun:test";
import { testRender } from "../../testing/render";
import { waitForFrame } from "../../testing/wait";
import { createThemeState, ThemeContext } from "../context/theme";
import { FileTreeEntry } from "./file-tree-entry";
import { HoverTipHost } from "./hover-tip";

const NAME = "payment-retry-policy-with-exponential-backoff.test.ts";

/** One file's row in a Files tab `width` wide, under the app's tooltip, with the mouse on its name. */
async function render(name: string, width: number) {
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <HoverTipHost>
          <box width={width}>
            <FileTreeEntry
              row={{ prefix: "", connector: "└─ ", name, isDir: false, dirPath: "", depth: 0 }}
              cursored={false}
              collapsed={false}
              highlightBg={undefined}
              scrolledName={null}
              addColWidth={0}
              delColWidth={0}
              hideStats
              mouseEnabled
            />
          </box>
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 80, height: 8, useMouse: true, enableMouseMovement: true },
  );
  await setup.renderOnce();
  await setup.mockMouse.moveTo(6, 0);
  await setup.renderOnce();
  return setup;
}

test("a file's cut name in the Files tab shows whole under the mouse; one that fits has none", async () => {
  const cut = await render(NAME, 24);
  try {
    // Its tooltip: on a slow runner a frame later.
    await waitForFrame(cut, `│ ${NAME} │`);
  } finally {
    await cut.dispose();
  }
  const fits = await render("cart.ts", 24);
  try {
    expect(fits.captureCharFrame()).not.toContain("│ cart.ts │");
  } finally {
    await fits.dispose();
  }
});
