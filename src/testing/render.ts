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

export type TestSetup = Awaited<ReturnType<typeof openTuiTestRender>>;

const opened = new Set<TestSetup>();

/** OpenTUI's `testRender`, keeping the screen so it is closed after the test even when the test doesn't. */
export async function testRender(...args: Parameters<typeof openTuiTestRender>): Promise<TestSetup> {
  const setup = await openTuiTestRender(...args);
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
