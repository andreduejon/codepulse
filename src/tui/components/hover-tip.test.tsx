import { expect, mock, test } from "bun:test";
import type { MouseEvent } from "@opentui/core";
import { testRender } from "@opentui/solid";
import { createSignal, Show } from "solid-js";
import { createThemeState, ThemeContext } from "../context/theme";
import { HoverTipHost, useHoverTip } from "./hover-tip";

/**
 * A word under the mouse explained by a hook its parent owns, as a row's hook explains many of its parts: the word
 * can go while the parent, and its hook, stay.
 */
async function render() {
  const [shown, setShown] = createSignal(true);
  const [layer, setLayer] = createSignal<string | null>(null);
  const closed = mock(() => {});
  function Parent() {
    const hoverTip = useHoverTip();
    return (
      <box flexDirection="column">
        <Show when={shown()}>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: a test's hover target. */}
          {/* biome-ignore lint/a11y/useKeyWithMouseEvents: a test's hover target. */}
          <text
            onMouseOver={(event: MouseEvent) => hoverTip(event.target, { text: "what it means" }, closed)}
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
  await setup.renderOnce();
  const hover = async () => {
    await setup.mockMouse.moveTo(1, 0);
    await Bun.sleep(300);
    await setup.renderOnce();
  };
  return { setup, setShown, setLayer, closed, hover };
}

test("a tooltip closes when what it explains goes, though the hook that opened it stays, and undoes what it set up", async () => {
  const { setup, setShown, closed, hover } = await render();
  try {
    await hover();
    expect(setup.captureCharFrame()).toContain("what it means");
    setShown(false);
    await Bun.sleep(300);
    await setup.renderOnce();
    expect(setup.captureCharFrame()).not.toContain("what it means");
    expect(closed).toHaveBeenCalledTimes(1);
  } finally {
    setup.renderer.destroy();
  }
});

test("a dialog opening closes the tooltip and undoes what it set up; so does the mouse leaving", async () => {
  const { setup, setLayer, closed, hover } = await render();
  try {
    await hover();
    setLayer("dialog");
    await setup.renderOnce();
    expect(setup.captureCharFrame()).not.toContain("what it means");
    expect(closed).toHaveBeenCalledTimes(1);
    setLayer(null);
    await setup.mockMouse.moveTo(1, 1);
    await hover();
    expect(setup.captureCharFrame()).toContain("what it means");
    await setup.mockMouse.moveTo(1, 1);
    await setup.renderOnce();
    expect(closed).toHaveBeenCalledTimes(2);
  } finally {
    setup.renderer.destroy();
  }
});

test("a key press closes the tooltip and undoes what it set up: the keyboard moves what was under the mouse", async () => {
  const { setup, closed, hover } = await render();
  try {
    await hover();
    expect(setup.captureCharFrame()).toContain("what it means");
    setup.mockInput.pressKey("j");
    await setup.renderOnce();
    expect(setup.captureCharFrame()).not.toContain("what it means");
    expect(closed).toHaveBeenCalledTimes(1);
  } finally {
    setup.renderer.destroy();
  }
});
