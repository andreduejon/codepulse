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
