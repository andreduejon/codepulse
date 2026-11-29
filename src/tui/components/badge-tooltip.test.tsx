import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { createThemeState, ThemeContext } from "../context/theme";
import { BadgeTooltip } from "./badge-tooltip";

const LONG = "origin/feature/payments-retry-with-a-really-long-branch-name-and-more";

async function render(width: number) {
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <BadgeTooltip tip={{ anchor: { x: 2, y: 0, width: 10 }, badges: [{ name: LONG, colorIndex: 1 }] }} />
      </ThemeContext.Provider>
    ),
    { width, height: 8 },
  );
  await setup.renderOnce();
  return setup;
}

test("a name longer than a tooltip's line of badges shows whole while the screen has room", async () => {
  const setup = await render(120);
  try {
    expect(setup.captureCharFrame()).toContain(`│  ${LONG}  │`);
  } finally {
    setup.renderer.destroy();
  }
});

test("on a screen narrower than the name, it is cut to the screen", async () => {
  const setup = await render(50);
  try {
    const frame = setup.captureCharFrame();
    expect(frame).toContain("…");
    expect(frame.split("\n").every(line => line.trimEnd().length <= 50)).toBe(true);
    expect(frame).toMatch(/│ {2}origin\/feature\/.*… {2}│/);
  } finally {
    setup.renderer.destroy();
  }
});
