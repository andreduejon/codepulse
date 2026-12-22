import { expect, test } from "bun:test";
import { RGBA } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { testRender } from "../../testing/render";
import { eventually } from "../../testing/wait";
import { createThemeState, ThemeContext } from "../context/theme";
import ErrorScreen from "./error-screen";

test("error screen Quit hover is text-only; only left-click quits", async () => {
  const theme = createThemeState();
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <ErrorScreen error="Terminal too small" />
      </ThemeContext.Provider>
    ),
    { width: 100, height: 30, useMouse: true, enableMouseMovement: true },
  );
  try {
    await setup.flush();
    const lines = setup.captureCharFrame().split("\n");
    const y = lines.findIndex(line => line.includes("q quit"));
    expect(y).toBeGreaterThanOrEqual(0);
    const x = lines[y].indexOf("q quit") + 2;
    const quit = () => setup.captureSpans().lines[y]?.spans.find(span => span.text.includes("quit"));
    await setup.mockMouse.moveTo(x, y);
    // The hover shows: on a slow runner a frame later.
    await eventually(async () => {
      await setup.flush();
      expect(quit()?.fg).toEqual(RGBA.fromHex(theme.theme().foreground));
    });
    expect(quit()?.bg).not.toEqual(RGBA.fromHex(theme.theme().backgroundElementActive));
    await setup.mockMouse.click(x, y, MouseButtons.RIGHT);
    expect(setup.renderer.isDestroyed).toBe(false);
    await setup.mockMouse.click(x, y);
    expect(setup.renderer.isDestroyed).toBe(true);
  } finally {
    await setup.dispose();
  }
});
