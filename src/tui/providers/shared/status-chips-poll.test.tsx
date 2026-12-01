import { expect, test } from "bun:test";
import { createSignal } from "solid-js";
import { testRender } from "../../../testing/render";
import { waitForFrame } from "../../../testing/wait";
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
    await waitForFrame(setup, "2 running");
    setChips([chip(1, "passed"), chip(1, "failed")]);
    await waitForFrame(setup, "1 passed");
    expect(setup.captureCharFrame()).not.toContain("2 running");
  } finally {
    await setup.dispose();
  }
});
