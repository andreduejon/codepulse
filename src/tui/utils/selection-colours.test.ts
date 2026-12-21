/** A drag's and a copy's marks in every predefined theme: readable, and each step shows. */
import { expect, test } from "bun:test";
import { contrast, deltaE2000 } from "../../testing/color-metrics";
import type { Theme } from "../context/theme";
import * as definitions from "../context/theme-definitions";
import { copySelectionColours, dragSelectionBg } from "./selection-colours";

const themes = Object.values(definitions).filter(
  (value): value is Theme => typeof value === "object" && "primary" in value,
);

test.each(themes.map(theme => [theme.name, theme] as const))(
  "%s: a copy's mark reads, and stands out from the drag's",
  (_, theme) => {
    const drag = dragSelectionBg(theme);
    expect(drag).toBeDefined();
    // The mark shows on a selected row as on the screen.
    expect(contrast(drag ?? "", theme.backgroundElement)).toBeGreaterThan(1.3);
    for (const copied of [true, false]) {
      const [bg, fg] = copySelectionColours(theme, copied);
      expect(contrast(fg, bg)).toBeGreaterThanOrEqual(3);
      // A quiet step from the drag's, but one that shows as it changes (CIEDE2000: 4 is seen side by side).
      expect(deltaE2000(bg, drag ?? "")).toBeGreaterThan(4);
    }
  },
);

test("a theme whose colours aren't #rrggbb keeps OpenTUI's inverted mark, and its copy is in the colour itself", () => {
  const theme = { ...themes[0], backgroundElement: "transparent" } as Theme;
  expect(dragSelectionBg(theme)).toBeUndefined();
  expect(copySelectionColours(theme, true)).toEqual([theme.primary, theme.background]);
});
