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
          <StatusChips chips={chips()} width={12} dimmed={false} />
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

test("the +N of chips that don't fit shows them in its tooltip, the weightiest kept beside it", async () => {
  const chips = [
    { ...chip(1, "failed"), weight: 4 },
    { ...chip(3, "running"), weight: 3 },
    { ...chip(9, "passed"), weight: 1 },
  ];
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <HoverTipHost>
          <StatusChips chips={chips} width={9} dimmed={false} />
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 40, height: 8, useMouse: true, enableMouseMovement: true },
  );
  try {
    // ` 1 ` ` +2 `: the failed kept, the running and the passed in the +N.
    const frame = await waitForFrame(setup, "+2");
    expect(frame.split("\n")[0]).toMatch(/^ 1 {3}\+2 /);
    await setup.mockMouse.moveTo(5, 0);
    const shown = await waitForFrame(setup, "9 passed");
    expect(shown).toContain("3 running");
    expect(shown).not.toContain("1 failed");
  } finally {
    await setup.dispose();
  }
});
