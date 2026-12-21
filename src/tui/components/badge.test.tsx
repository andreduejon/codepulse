import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { testClipboard } from "../../testing/clipboard";
import { testRender } from "../../testing/render";
import { MOUSE_RENDER_OPTS, screenHelpers, withSetup } from "../../testing/ui-harness";
import { eventually } from "../../testing/wait";
import { createThemeState, ThemeContext } from "../context/theme";
import { useSelectionCopy } from "../hooks/use-selection-copy";
import Badge from "./badge";

let copy: ReturnType<typeof spyOn<typeof testClipboard, "copy">>;
afterEach(() => copy?.mockRestore());

test("a clickable badge's text is copied by a drag, which doesn't click it; a click still does", async () => {
  copy = spyOn(testClipboard, "copy");
  const clicked = mock(() => {});
  const setup = await testRender(
    () => {
      const Copying = () => {
        useSelectionCopy();
        return <Badge name="Dashboard" onClick={clicked} />;
      };
      return (
        <ThemeContext.Provider value={createThemeState()}>
          <Copying />
        </ThemeContext.Provider>
      );
    },
    { ...MOUSE_RENDER_OPTS, width: 40, height: 3 },
  );
  await withSetup({ ...setup, ...screenHelpers(setup) }, async b => {
    await b.flush();
    const at = b.point("Dashboard", 0);
    await b.mockMouse.drag(at.x, at.y, at.x + "Dashboard".length, at.y);
    // The drag ends past the name, on the badge's padding.
    await eventually(() => expect(copy).toHaveBeenCalledWith("Dashboard "));
    expect(clicked).not.toHaveBeenCalled();
    await b.click("Dashboard");
    expect(clicked).toHaveBeenCalledTimes(1);
  });
});
