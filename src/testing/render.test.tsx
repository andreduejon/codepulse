import { expect, test } from "bun:test";
import { closeRenderers, testRender } from "./render";
import { settle, waitFor } from "./wait";

test("a renderer the test closed counts as closed, and waits until it has", async () => {
  const setup = await testRender(() => <text>closed</text>, { width: 20, height: 2 });
  await setup.dispose();
  expect(await closeRenderers()).toBe(0);
});

test("a renderer left open is closed and counted, so the guard can name the test", async () => {
  const left = await testRender(() => <text>left open</text>, { width: 20, height: 2 });
  const closed = await testRender(() => <text>closed</text>, { width: 20, height: 2 });
  closed.renderer.destroy(); // only destroyed: still closing, it counts as closed by the test
  expect(await closeRenderers()).toBe(1);
  expect(left.renderer.isDestroyed).toBe(true);
  expect(await closeRenderers()).toBe(0);
});

test("waitFor and settle return once no screen is mid-draw, so the screen can be read (not OpenTUI's OutputBusy)", async () => {
  const setup = await testRender(() => <text>drawn</text>, { width: 20, height: 2 });
  try {
    const drawing = () => setup.renderer.getSchedulerState().isRendering;
    void setup.renderOnce(); // a draw under way, as the app starts one after a key
    expect(drawing()).toBe(true);
    await waitFor(() => true);
    expect(drawing()).toBe(false);
    expect(setup.captureCharFrame()).toContain("drawn");
    void setup.renderOnce();
    expect(drawing()).toBe(true);
    await settle();
    expect(drawing()).toBe(false);
    expect(setup.captureCharFrame()).toContain("drawn");
  } finally {
    await setup.dispose();
  }
});
