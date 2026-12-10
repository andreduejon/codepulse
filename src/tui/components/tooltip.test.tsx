import { expect, test } from "bun:test";
import { TextAttributes } from "@opentui/core";
import { createSignal, type JSX } from "solid-js";
import { testRender } from "../../testing/render";
import { rgba, screenHelpers, withSetup } from "../../testing/ui-harness";
import { pause, waitForFrame } from "../../testing/wait";
import { createThemeState, ThemeContext } from "../context/theme";
import { TooltipSettingsContext } from "../context/tooltips";
import { cellWidth } from "../utils/terminal-text";
import { uiName } from "../utils/ui-name";
import { TextTooltip, Tooltip, type TooltipAnchor } from "./tooltip";

const render = async (settings?: { enabled?: boolean; delay?: number }) => {
  const [anchor, setAnchor] = createSignal<TooltipAnchor | null>(null);
  const [enabled, setEnabled] = createSignal(settings?.enabled ?? true);
  const [delay, setDelay] = createSignal(settings?.delay ?? 0);
  const Body = () => (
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
          <TooltipSettingsContext.Provider value={{ enabled, delay }}>
            <Body />
          </TooltipSettingsContext.Provider>
        ) : (
          <Body />
        )}
      </ThemeContext.Provider>
    ),
    { width: 40, height: 8 },
  );
  return { ...setup, ...screenHelpers(setup), setAnchor, setEnabled, setDelay };
};

const renderNode = async (
  node: (theme: ReturnType<typeof createThemeState>) => JSX.Element,
  width = 40,
  height = 8,
) => {
  const theme = createThemeState();
  const setup = await testRender(() => <ThemeContext.Provider value={theme}>{node(theme)}</ThemeContext.Provider>, {
    width,
    height,
  });
  return { ...setup, ...screenHelpers(setup), theme: theme.theme() };
};

test("without settings or delay a tooltip opens at once under its anchor and closes on null", async () => {
  await withSetup(await render(), async t => {
    t.setAnchor({ x: 3, y: 1, width: 4 });
    await t.flush();
    expect(t.rows()[3]?.indexOf("│ tip! │")).toBe(3);
    t.setAnchor(null);
    await t.flush();
    expect(t.frame()).not.toContain("tip!");
  });
});

test("delay waits for hover, cancels if mouse leaves early, and reopens immediately on adjacent badge", async () => {
  await withSetup(await render({ delay: 60 }), async t => {
    t.setAnchor({ x: 3, y: 1, width: 4 });
    await t.flush();
    expect(t.frame()).not.toContain("tip!");
    t.setAnchor(null);
    await pause(80);
    await t.flush();
    expect(t.frame()).not.toContain("tip!");
    t.setAnchor({ x: 3, y: 1, width: 4 });
    await waitForFrame(t, "tip!");
    // Reopening just after closing opens at once.
    t.setAnchor(null);
    await t.flush();
    t.setAnchor({ x: 10, y: 1, width: 4 });
    await t.flush();
    expect(t.frame()).toContain("tip!");
  });
});

test("turned off, none opens and an open one closes; turned on again, it opens; a new delay applies at once", async () => {
  await withSetup(await render({ enabled: false }), async t => {
    t.setAnchor({ x: 3, y: 1, width: 4 });
    await t.flush();
    expect(t.frame()).not.toContain("tip!");
    t.setEnabled(true);
    await t.flush();
    expect(t.frame()).toContain("tip!");
    t.setEnabled(false);
    await t.flush();
    expect(t.frame()).not.toContain("tip!");
    t.setAnchor(null);
    await pause(400);
    t.setEnabled(true);
    t.setDelay(60);
    t.setAnchor({ x: 3, y: 1, width: 4 });
    await t.flush();
    expect(t.frame()).not.toContain("tip!");
    await waitForFrame(t, "tip!");
  });
});

test.each([
  [
    "Tooltip",
    () => (
      <Tooltip anchor={null} width={4} height={1}>
        <text>tip!</text>
      </Tooltip>
    ),
  ],
  ["TextTooltip", () => <TextTooltip anchor={null} text="tip!" />],
])("closed %s instances do not register resize listeners", async (_name, Item) => {
  const count = 20;
  await withSetup(
    await renderNode(() => (
      <box width={40} height={8} flexDirection="column">
        {Array.from({ length: count }, () => (
          <Item />
        ))}
      </box>
    )),
    async t => {
      await t.flush();
      expect(t.renderer.listenerCount("resize")).toBeLessThan(count);
    },
  );
});

test("TextTooltip wraps CJK/text to narrow screens and styles UI names in hints", async () => {
  const text = "修复支付重试的退避策略并在网关超时时记录每次尝试的详细原因以便排查问题 and some words after it";
  await withSetup(
    await renderNode(() => <TextTooltip anchor={{ x: 2, y: 0, width: 4 }} text={text} />, 30, 16),
    async t => {
      await t.renderOnce();
      const lines = t.rows().filter(l => l.includes("│"));
      expect(lines.length).toBeGreaterThan(2);
      for (const line of lines) expect(cellWidth(line.trimEnd())).toBeLessThanOrEqual(30);
      expect(lines.every(l => l.trimEnd().endsWith("│"))).toBe(true);
    },
  );

  await withSetup(
    await renderNode(
      () => (
        <box width={50} height={8}>
          <TextTooltip anchor={{ x: 1, y: 1, width: 4 }} text="" hint={`click to open the ${uiName("Info")} tab`} />
        </box>
      ),
      50,
      8,
    ),
    async t => {
      await t.flush();
      const y = t.lineIndex("click to open the Info tab");
      expect(t.rows()[y]).toContain("│ click to open the Info tab │");
      const spans = t.captureSpans().lines[y]?.spans ?? [];
      const info = spans.find(s => s.text === "Info");
      expect(info?.fg).toEqual(rgba(t.theme.accent));
      expect((info?.attributes ?? 0) & TextAttributes.UNDERLINE).toBe(TextAttributes.UNDERLINE);
      expect(spans.find(s => s.text.includes("click to open the"))?.fg).toEqual(rgba(t.theme.foregroundMuted));
    },
  );
});
