import { expect, test } from "bun:test";
import { closeRenderers, testRender } from "./render";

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
