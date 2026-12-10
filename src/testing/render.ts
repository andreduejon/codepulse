import { testRender as openTuiTestRender } from "@opentui/solid";
import { setDrawsDone } from "./wait";

export type TestSetup = Awaited<ReturnType<typeof openTuiTestRender>>;

const opened = new Set<TestSetup>();

async function drawsDone(): Promise<void> {
  for (const setup of opened) {
    while (!setup.renderer.isDestroyed && setup.renderer.getSchedulerState().isRendering) await setup.renderOnce();
  }
}
setDrawsDone(drawsDone);

export async function testRender(...args: Parameters<typeof openTuiTestRender>): Promise<TestSetup> {
  const setup = await openTuiTestRender(...args);
  // OpenTUI's mockMouse sleeps 10 ms per event (30 ms per click, 70 ms per doubleClick, 50 ms per drag) by default.
  const { click, doubleClick, drag } = setup.mockMouse;
  setup.mockMouse.click = (x, y, button, opts) => click(x, y, button, { delayMs: 0, ...opts });
  setup.mockMouse.doubleClick = (x, y, button, opts) => doubleClick(x, y, button, { delayMs: 0, ...opts });
  setup.mockMouse.drag = (sx, sy, ex, ey, button, opts) => drag(sx, sy, ex, ey, button, { delayMs: 0, ...opts });
  opened.add(setup);
  return setup;
}

export async function closeRenderers(): Promise<number> {
  const setups = [...opened];
  opened.clear();
  const left = setups.filter(setup => !setup.renderer.isDestroyed).length;
  for (const setup of setups) await setup.dispose();
  return left;
}
