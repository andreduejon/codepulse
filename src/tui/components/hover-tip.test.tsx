import { expect, mock, test } from "bun:test";
import type { MouseEvent } from "@opentui/core";
import { testRender } from "@opentui/solid";
import { createSignal, Show } from "solid-js";
import { createThemeState, ThemeContext } from "../context/theme";
import { TooltipSettingsContext } from "../context/tooltips";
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

test("a resize closes the tooltip and undoes what it set up: what it pointed at has moved", async () => {
  const { setup, closed, hover } = await render();
  try {
    await hover();
    expect(setup.captureCharFrame()).toContain("what it means");
    setup.resize(36, 10);
    await setup.renderOnce();
    expect(setup.captureCharFrame()).not.toContain("what it means");
    expect(closed).toHaveBeenCalledTimes(1);
  } finally {
    setup.renderer.destroy();
  }
});

test("with a delay, moving from one kind of tooltip to another (a date, then badges) opens the next at once", async () => {
  const settings = { enabled: () => true, delay: () => 400 };
  function Targets() {
    const hoverTip = useHoverTip();
    return (
      <box flexDirection="column">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: a test's hover target. */}
        {/* biome-ignore lint/a11y/useKeyWithMouseEvents: a test's hover target. */}
        <text
          onMouseOver={(event: MouseEvent) => hoverTip(event.target, { text: "a date" })}
          onMouseOut={() => hoverTip(null)}
        >
          date
        </text>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: a test's hover target. */}
        {/* biome-ignore lint/a11y/useKeyWithMouseEvents: a test's hover target. */}
        <text
          onMouseOver={(event: MouseEvent) =>
            hoverTip(event.target, { badges: [{ name: "hidden-branch", colorIndex: 1 }] })
          }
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
  try {
    await setup.mockMouse.moveTo(1, 0);
    await Bun.sleep(500);
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("a date");
    await setup.mockMouse.moveTo(1, 1);
    await Bun.sleep(50);
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("hidden-branch");
    // And back: the date's opens at once as well.
    await setup.mockMouse.moveTo(1, 0);
    await Bun.sleep(50);
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("a date");
  } finally {
    setup.renderer.destroy();
  }
});
