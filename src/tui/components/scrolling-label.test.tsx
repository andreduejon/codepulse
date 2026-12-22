import { expect, test } from "bun:test";
import { createSignal } from "solid-js";
import { testRender } from "../../testing/render";
import { waitForFrame } from "../../testing/wait";
import { createThemeState, ThemeContext } from "../context/theme";
import { HoverTipHost } from "./hover-tip";
import { ScrollingLabel } from "./scrolling-label";

const LONG = "deploy-payments-api-to-the-staging-cluster-and-wait";

/** Labels in a detail list `width` wide, under the app's tooltip, with the mouse moving. */
async function render(text: string, width: number) {
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <HoverTipHost>
          <box flexDirection="row" width={width}>
            <ScrollingLabel text={text} active={false} fg="#ffffff" />
          </box>
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 80, height: 8, useMouse: true, enableMouseMovement: true },
  );
  await setup.renderOnce();
  await setup.mockMouse.moveTo(2, 0);
  await setup.renderOnce();
  return setup;
}

test("a detail row's label that is cut shows whole under the mouse", async () => {
  const setup = await render(LONG, 20);
  try {
    // Its tooltip: on a slow runner a frame later.
    await waitForFrame(setup, `│ ${LONG} │`);
  } finally {
    await setup.dispose();
  }
});

test("a label that fits has no tooltip", async () => {
  const setup = await render("deploy", 20);
  try {
    expect(setup.captureCharFrame()).not.toContain("│");
  } finally {
    await setup.dispose();
  }
});

test("a label whose room shrinks after it was drawn (the row's badges laid out again) still ends in …", async () => {
  const text = "docs: rewrite the README for the new cart flow 🚀 and explain how discounts are rounded";
  const [room, setRoom] = createSignal(40);
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <box flexDirection="row" width={room()}>
          <ScrollingLabel text={text} active={false} fg="#ffffff" />
        </box>
      </ThemeContext.Provider>
    ),
    { width: 40, height: 4 },
  );
  try {
    await setup.renderOnce();
    setRoom(20);
    // As the app draws: one frame for the change, then whatever that frame asked for.
    await setup.renderOnce();
    await setup.flush();
    expect(setup.captureCharFrame().split("\n")[0]?.trimEnd()).toBe("docs: rewrite the R…");
  } finally {
    await setup.dispose();
  }
});

test("the selected row's label that is cut ends in … while it rests at its start", async () => {
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <box flexDirection="row" width={20}>
          <ScrollingLabel text={LONG} active fg="#ffffff" />
        </box>
      </ThemeContext.Provider>
    ),
    { width: 40, height: 4 },
  );
  try {
    await setup.renderOnce();
    await setup.flush();
    expect(setup.captureCharFrame().split("\n")[0]?.trimEnd()).toBe("deploy-payments-api…");
  } finally {
    await setup.dispose();
  }
});
