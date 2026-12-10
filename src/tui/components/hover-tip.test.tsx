import { expect, mock, test } from "bun:test";
import type { MouseEvent } from "@opentui/core";
import { createSignal, Show } from "solid-js";
import { testRender } from "../../testing/render";
import { screenHelpers, withSetup } from "../../testing/ui-harness";
import { waitForFrame } from "../../testing/wait";
import { createThemeState, ThemeContext } from "../context/theme";
import { TooltipSettingsContext } from "../context/tooltips";
import { HoverTipHost, useHoverTip } from "./hover-tip";

async function render() {
  const [shown, setShown] = createSignal(true);
  const [layer, setLayer] = createSignal<string | null>(null);
  const closed = mock(() => {});
  function Parent() {
    const hoverTip = useHoverTip();
    return (
      <box flexDirection="column">
        <Show when={shown()}>
          <text
            onMouseOver={(e: MouseEvent) => hoverTip(e.target, { text: "what it means" }, closed)}
            onMouseOut={() => hoverTip(null)}
          >
            word
          </text>
        </Show>
        <text>below</text>
      </box>
    );
  }
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <HoverTipHost layer={layer}>
          <Parent />
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 40, height: 10, useMouse: true, enableMouseMovement: true },
  );
  const s = screenHelpers(setup);
  await setup.renderOnce();
  const hover = async () => {
    await setup.mockMouse.moveTo(1, 0);
    await waitForFrame(setup, "what it means");
  };
  return { ...setup, ...s, setShown, setLayer, closed, hover };
}

test("tooltip closes and runs cleanup on target unmount, dialog layer change, mouse leave, key press, and resize", async () => {
  await withSetup(await render(), async t => {
    await t.hover();
    expect(t.frame()).toContain("what it means");
    t.setLayer("dialog");
    await t.renderOnce();
    expect(t.frame()).not.toContain("what it means");
    expect(t.closed).toHaveBeenCalledTimes(1);

    t.setLayer(null);
    await t.mockMouse.moveTo(1, 1);
    await t.hover();
    await t.mockMouse.moveTo(1, 1);
    await t.renderOnce();
    expect(t.closed).toHaveBeenCalledTimes(2);

    await t.hover();
    t.mockInput.pressKey("j");
    await t.renderOnce();
    expect(t.frame()).not.toContain("what it means");
    expect(t.closed).toHaveBeenCalledTimes(3);

    await t.mockMouse.moveTo(1, 1);
    await t.hover();
    t.resize(36, 10);
    await t.renderOnce();
    expect(t.frame()).not.toContain("what it means");
    expect(t.closed).toHaveBeenCalledTimes(4);

    await t.mockMouse.moveTo(1, 1);
    await t.hover();
    t.setShown(false);
    await waitForFrame(t, f => !f.includes("what it means"));
    expect(t.closed).toHaveBeenCalledTimes(5);
  });
});

test("with a delay, moving from one kind of tooltip to another (a date, then badges) opens the next at once", async () => {
  const settings = { enabled: () => true, delay: () => 1_000 };
  const atOnce = { timeoutMs: 500 };
  function Targets() {
    const hoverTip = useHoverTip();
    return (
      <box flexDirection="column">
        <text onMouseOver={(e: MouseEvent) => hoverTip(e.target, { text: "a date" })} onMouseOut={() => hoverTip(null)}>
          date
        </text>
        <text
          onMouseOver={(e: MouseEvent) => hoverTip(e.target, { badges: [{ name: "hidden-branch", colorIndex: 1 }] })}
          onMouseOut={() => hoverTip(null)}
        >
          +1
        </text>
      </box>
    );
  }
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <TooltipSettingsContext.Provider value={settings}>
          <HoverTipHost>
            <Targets />
          </HoverTipHost>
        </TooltipSettingsContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 40, height: 12, useMouse: true, enableMouseMovement: true },
  );
  await withSetup(setup, async () => {
    await setup.mockMouse.moveTo(1, 0);
    await waitForFrame(setup, "a date");
    await setup.mockMouse.moveTo(1, 1);
    await waitForFrame(setup, "hidden-branch", atOnce);
    await setup.mockMouse.moveTo(1, 0);
    await waitForFrame(setup, "a date", atOnce);
  });
});
