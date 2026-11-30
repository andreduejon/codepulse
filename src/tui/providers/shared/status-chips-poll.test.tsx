import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { createSignal } from "solid-js";
import { HoverTipHost } from "../../components/hover-tip";
import { createThemeState, ThemeContext } from "../../context/theme";
import { type StatusChip, StatusChips } from "./status-chips";

const chip = (count: number, word: string): StatusChip => ({
  text: String(count),
  fg: "#000000",
  bg: "#ff0000",
  tip: `${count} ${word}`,
});

test("counts that change under a resting mouse (a run polled) keep their tooltip open, with the new counts", async () => {
  const [chips, setChips] = createSignal([chip(2, "running")]);
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <HoverTipHost>
          <StatusChips chips={chips()} width={12} active={false} dimmed={false} />
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 40, height: 8, useMouse: true, enableMouseMovement: true },
  );
  try {
    await setup.renderOnce();
    await setup.mockMouse.moveTo(1, 0);
    await Bun.sleep(50);
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("2 running");
    setChips([chip(1, "passed"), chip(1, "failed")]);
    for (let i = 0; i < 3; i++) {
      await Bun.sleep(20);
      await setup.renderOnce();
    }
    expect(setup.captureCharFrame()).toContain("1 passed");
    expect(setup.captureCharFrame()).not.toContain("2 running");
  } finally {
    setup.renderer.destroy();
  }
});
