/**
 * How a UI test opens and closes a screen. `renderer.destroy()` only starts closing: OpenTUI's native side finishes in
 * a later turn. A test that opens the next screen before it has (the next test, on a slow runner) can read from the
 * wrong one, and OpenTUI refuses with `WrongContext`. So a test ends with `await setup.dispose()`, which waits until it
 * is closed.
 *
 *   const setup = await testRender(() => <App />, { width: 80, height: 24 })
 *   ...
 *   await setup.dispose()
 *
 * Every screen opened here is known: after each test, `tests/renderer-guard.ts` closes any still open and fails the
 * test that left it, so the next test always starts alone. `src/testing/test-rules.test.ts` refuses OpenTUI's own
 * `testRender` and `renderer.destroy()` in tests.
 */
import { testRender as openTuiTestRender } from "@opentui/solid";
import { endSelections } from "../tui/hooks/use-selection-copy";
import { setDrawsDone } from "./wait";

export type TestSetup = Awaited<ReturnType<typeof openTuiTestRender>>;

const opened = new Set<TestSetup>();

/**
 * Waits until no open screen is mid-draw: `renderOnce` first awaits a draw under way. A draw that ends by starting the
 * next (a change made while drawing) is waited for too.
 */
async function drawsDone(): Promise<void> {
  for (const setup of opened) {
    while (!setup.renderer.isDestroyed && setup.renderer.getSchedulerState().isRendering) await setup.renderOnce();
  }
}
setDrawsDone(drawsDone);

/** OpenTUI's `testRender`, keeping the screen so it is closed after the test even when the test doesn't. */
export async function testRender(...args: Parameters<typeof openTuiTestRender>): Promise<TestSetup> {
  const setup = await openTuiTestRender(...args);
  // OpenTUI's mockMouse sleeps 10 ms per event (30 ms per click, 70 ms per doubleClick, 50 ms per drag) by default.
  const { click, doubleClick, drag } = setup.mockMouse;
  setup.mockMouse.click = (x, y, button, opts) => click(x, y, button, { delayMs: 0, ...opts });
  setup.mockMouse.doubleClick = (x, y, button, opts) => doubleClick(x, y, button, { delayMs: 0, ...opts });
  setup.mockMouse.drag = (sx, sy, ex, ey, button, opts) => drag(sx, sy, ex, ey, button, { delayMs: 0, ...opts });
  // As the app's screen does (SelectionCopy): a click on text leaves no selection, for a component on a screen of its
  // own too. A drag's stays, for the app's copy, or for a test to read.
  endSelections(setup.renderer);
  opened.add(setup);
  return setup;
}

/**
 * Closes every screen opened since the last call and waits until each is, the ones a test destroyed itself included.
 * Returns how many the test had left open.
 */
export async function closeRenderers(): Promise<number> {
  const setups = [...opened];
  opened.clear();
  const left = setups.filter(setup => !setup.renderer.isDestroyed).length;
  for (const setup of setups) await setup.dispose();
  return left;
}
