import { expect, test } from "bun:test";
import { RGBA, TextAttributes } from "@opentui/core";
import { createSignal } from "solid-js";
import { testRender } from "../../testing/render";
import { pause, waitForFrame } from "../../testing/wait";
import { createThemeState, ThemeContext } from "../context/theme";
import { TooltipSettingsContext } from "../context/tooltips";
import { cellWidth } from "../utils/terminal-text";
import { uiName } from "../utils/ui-name";
import { TextTooltip, Tooltip, type TooltipAnchor } from "./tooltip";

/**
 * A delay well past a slow runner's frame (macOS Intel took longer than 60 ms for one): a check that a tooltip is not
 * open yet, made a frame after the mouse came, never runs into it.
 */
const DELAY = 400;

/** A tooltip under the given settings (none: the app's are not there, as in a component's own test). */
const render = async (settings?: { enabled?: boolean; delay?: number }) => {
  const [anchor, setAnchor] = createSignal<TooltipAnchor | null>(null);
  const [enabled, setEnabled] = createSignal(settings?.enabled ?? true);
  const [delay, setDelay] = createSignal(settings?.delay ?? 0);
  const tooltip = () => (
    <box width={40} height={8}>
      <Tooltip anchor={anchor()} width={4} height={1}>
        <text>tip!</text>
      </Tooltip>
    </box>
  );
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        {settings ? (
          <TooltipSettingsContext.Provider value={{ enabled, delay }}>{tooltip()}</TooltipSettingsContext.Provider>
        ) : (
          tooltip()
        )}
      </ThemeContext.Provider>
    ),
    { width: 40, height: 8 },
  );
  return { setup, setAnchor, setEnabled, setDelay };
};

test("without the settings (or a delay) a tooltip opens at once, under its anchor", async () => {
  const { setup, setAnchor } = await render();
  try {
    setAnchor({ x: 3, y: 1, width: 4 });
    await setup.flush();
    const lines = setup.captureCharFrame().split("\n");
    expect(lines[3]?.indexOf("│ tip! │")).toBe(3);
    setAnchor(null);
    await setup.flush();
    expect(setup.captureCharFrame()).not.toContain("tip!");
  } finally {
    await setup.dispose();
  }
});

test("with a delay it opens once the mouse has rested that long, and not when it left before", async () => {
  const { setup, setAnchor } = await render({ delay: DELAY });
  try {
    setAnchor({ x: 3, y: 1, width: 4 });
    await setup.flush();
    expect(setup.captureCharFrame()).not.toContain("tip!");
    setAnchor(null); // Passing over: left before the delay.
    await pause(DELAY + 50);
    await setup.flush();
    expect(setup.captureCharFrame()).not.toContain("tip!");
    setAnchor({ x: 3, y: 1, width: 4 });
    await waitForFrame(setup, "tip!");
  } finally {
    await setup.dispose();
  }
});

test("what it shows changing while the mouse rests (an age, a status) doesn't start the delay over", async () => {
  const { setup, setAnchor } = await render({ delay: DELAY });
  try {
    setAnchor({ x: 3, y: 1, width: 4 });
    await pause(DELAY * 0.6);
    // The same place, drawn again with new content: a new anchor object.
    setAnchor({ x: 3, y: 1, width: 4 });
    await pause(DELAY * 0.6);
    // Started over, it would open only at 1.6 delays.
    await waitForFrame(setup, "tip!", { timeoutMs: DELAY / 4 });
  } finally {
    await setup.dispose();
  }
});

test("back on an anchor just after one closed (the next badge in a row), it opens at once", async () => {
  const { setup, setAnchor } = await render({ delay: DELAY });
  try {
    setAnchor({ x: 3, y: 1, width: 4 });
    await waitForFrame(setup, "tip!");
    setAnchor(null);
    await setup.flush();
    setAnchor({ x: 10, y: 1, width: 4 });
    await setup.flush();
    expect(setup.captureCharFrame()).toContain("tip!");
  } finally {
    await setup.dispose();
  }
});

test("turned off, none opens and an open one closes; turned on again, it opens; a new delay applies at once", async () => {
  const { setup, setAnchor, setEnabled, setDelay } = await render({ enabled: false });
  try {
    setAnchor({ x: 3, y: 1, width: 4 });
    await setup.flush();
    expect(setup.captureCharFrame()).not.toContain("tip!");
    setEnabled(true);
    await setup.flush();
    expect(setup.captureCharFrame()).toContain("tip!");
    setEnabled(false);
    await setup.flush();
    expect(setup.captureCharFrame()).not.toContain("tip!");
    setAnchor(null);
    await pause(400); // Past the moment in which one reopens at once.
    setEnabled(true);
    setDelay(DELAY);
    setAnchor({ x: 3, y: 1, width: 4 });
    await setup.flush();
    expect(setup.captureCharFrame()).not.toContain("tip!");
    await waitForFrame(setup, "tip!");
  } finally {
    await setup.dispose();
  }
});

test("a closed tooltip does not listen to the screen: one per graph row stays under the renderer's listener limit", async () => {
  const count = 20;
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <box width={40} height={8} flexDirection="column">
          {Array.from({ length: count }, () => (
            <Tooltip anchor={null} width={4} height={1}>
              <text>tip!</text>
            </Tooltip>
          ))}
        </box>
      </ThemeContext.Provider>
    ),
    { width: 40, height: 8 },
  );
  try {
    await setup.flush();
    expect(setup.renderer.listenerCount("resize")).toBeLessThan(count);
  } finally {
    await setup.dispose();
  }
});

test("a text tooltip wraps to the screen when the screen is narrower than its line, frame included", async () => {
  const text = "修复支付重试的退避策略并在网关超时时记录每次尝试的详细原因以便排查问题 and some words after it";
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <TextTooltip anchor={{ x: 2, y: 0, width: 4 }} text={text} />
      </ThemeContext.Provider>
    ),
    { width: 30, height: 16 },
  );
  try {
    await setup.renderOnce();
    const lines = setup
      .captureCharFrame()
      .split("\n")
      .filter(line => line.includes("│"));
    expect(lines.length).toBeGreaterThan(2);
    for (const line of lines) expect(cellWidth(line.trimEnd())).toBeLessThanOrEqual(30);
    expect(lines.every(line => line.trimEnd().endsWith("│"))).toBe(true);
  } finally {
    await setup.dispose();
  }
});

test("a closed text tooltip does not listen to the screen either: the app's one stays mounted", async () => {
  const count = 20;
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <box width={40} height={8} flexDirection="column">
          {Array.from({ length: count }, () => (
            <TextTooltip anchor={null} text="tip!" />
          ))}
        </box>
      </ThemeContext.Provider>
    ),
    { width: 40, height: 8 },
  );
  try {
    await setup.flush();
    expect(setup.renderer.listenerCount("resize")).toBeLessThan(count);
  } finally {
    await setup.dispose();
  }
});

test("what a click opens names the screen it goes to as UI: the name in the accent, underlined, the rest muted", async () => {
  const themeState = createThemeState();
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={themeState}>
        <box width={50} height={8}>
          <TextTooltip anchor={{ x: 1, y: 1, width: 4 }} text="" hint={`click to open the ${uiName("Info")} tab`} />
        </box>
      </ThemeContext.Provider>
    ),
    { width: 50, height: 8 },
  );
  try {
    await setup.flush();
    const lines = setup.captureCharFrame().split("\n");
    const y = lines.findIndex(line => line.includes("click to open the Info tab"));
    // Its width is the words', not the markers'.
    expect(lines[y]).toContain("│ click to open the Info tab │");
    const theme = themeState.theme();
    const spans = setup.captureSpans().lines[y]?.spans ?? [];
    const info = spans.find(span => span.text === "Info");
    expect(info?.fg).toEqual(RGBA.fromHex(theme.accent));
    expect((info?.attributes ?? 0) & TextAttributes.UNDERLINE).toBe(TextAttributes.UNDERLINE);
    expect(spans.find(span => span.text.includes("click to open the"))?.fg).toEqual(
      RGBA.fromHex(theme.foregroundMuted),
    );
  } finally {
    await setup.dispose();
  }
});
