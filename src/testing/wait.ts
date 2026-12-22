/**
 * How a test waits. A fixed sleep guesses how long the app takes; on a slow runner (Windows ARM64) the guess is short
 * and the test fails now and then. So a test waits for what it expects instead:
 *
 *   await settle()                                         what resolves now (a mock's promise) has run
 *   await settle(setup)                                    ... and the screen is drawn until it stops changing
 *   await waitFor(() => watches.length === 6)              until a check holds, up to 5 s
 *   await eventually(() => expect(status()).toBe("idle"))  until an `expect` passes, up to 5 s
 *   const frame = await waitForFrame(setup, "CI #812")     until the screen shows it, drawing as it waits
 *   await pause(50)                                        a fixed time: only a fake's own delay, time the app
 *                                                          must see pass, or before checking that something did
 *                                                          NOT happen (nothing to wait for)
 *
 * `src/testing/test-rules.test.ts` refuses `Bun.sleep` and `setTimeout(resolve, …)` in tests: use these.
 */

/** What `settle` and `waitForFrame` draw with: `testRender`'s result. */
export interface Screen {
  renderOnce(): Promise<void>;
  captureCharFrame(): string;
}

const POLL_MS = 5;
const DEFAULT_TIMEOUT_MS = 5_000;
/**
 * A poll this much later than asked means the process was stalled (a busy runner stopping it for seconds): the app
 * couldn't run either, so that time doesn't count against the wait, up to the wait's own length again: an app that
 * blocks itself still fails here, with what it waited for, not at the test's time limit.
 */
const STALL_MS = 250;
/** Turns of the event loop `settle` gives: a chain of mocks resolving now, each step on its own turn. */
const SETTLE_TURNS = 5;
/** Frames `settle` draws at most: a layout measured in one frame and cut in the next needs two or three. */
const SETTLE_FRAMES = 20;

const turn = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/**
 * Waits until no screen is in the middle of a draw. A screen read mid-draw fails (OpenTUI's `OutputBusy`), and the app
 * draws on its own after a key or a change, so a test that reads right after `settle()` or `waitFor` could meet one.
 * `src/testing/render.ts` sets it for the screens it opens; this file stays free of OpenTUI for the core's tests.
 */
let drawsDone: () => Promise<void> = async () => {};

/** Called by `src/testing/render.ts`: how to wait until no screen it opened is mid-draw. */
export function setDrawsDone(wait: () => Promise<void>): void {
  drawsDone = wait;
}

/**
 * Waits a fixed time. Only for a fake's own delay, time the app must see pass (past a double click's window), or before
 * checking that something did not happen.
 */
export const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * Lets what resolves now run: promises (a mock's `mockResolvedValue`) and timers of 0 ms, a few turns deep, and waits
 * out a draw under way, so the screen can be read. Given the test renderer, it then draws frames until two in a row are
 * the same.
 */
export async function settle(screen?: Screen): Promise<void> {
  for (let each = 0; each < SETTLE_TURNS; each++) await turn();
  await drawsDone();
  if (!screen) return;
  let last: string | undefined;
  for (let frame = 0; frame < SETTLE_FRAMES; frame++) {
    await screen.renderOnce();
    const now = screen.captureCharFrame();
    if (now === last) return;
    last = now;
    await turn();
  }
}

type Truthy<T> = Exclude<T, false | null | undefined | 0 | "">;

/**
 * Waits until `check` returns a truthy value, and returns it once no screen is mid-draw. A check that throws counts as
 * not yet. After `timeoutMs` (5 s) it fails with the check's last error, or says what it waited for.
 */
export async function waitFor<T>(
  check: () => T | Promise<T>,
  options: { timeoutMs?: number; what?: string } = {},
): Promise<Truthy<T>> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const latest = performance.now() + 2 * timeoutMs;
  let deadline = latest - timeoutMs;
  for (;;) {
    let failure: unknown;
    try {
      const result = await check();
      if (result) {
        await drawsDone();
        return result as Truthy<T>;
      }
    } catch (error) {
      failure = error;
    }
    if (performance.now() >= deadline) {
      if (failure) throw failure;
      throw new Error(`Waited ${timeoutMs} ms for ${options.what ?? "the check to hold"}; it did not.`);
    }
    const asked = performance.now();
    await new Promise(resolve => setTimeout(resolve, POLL_MS));
    const late = performance.now() - asked - POLL_MS;
    if (late > STALL_MS) deadline = Math.min(deadline + late, latest);
  }
}

/** Waits until `assertion` (`expect`s) passes. After `timeoutMs` (5 s) it fails with the assertion's own error. */
export async function eventually(
  assertion: () => void | Promise<void>,
  options: { timeoutMs?: number } = {},
): Promise<void> {
  await waitFor(async () => {
    await assertion();
    return true;
  }, options);
}

/**
 * Draws frames until the screen holds `expected` (text it shows, or a check of the whole screen), and returns that
 * screen. Fails after `timeoutMs` (5 s) with the last screen.
 */
export async function waitForFrame(
  screen: Screen,
  expected: string | ((frame: string) => boolean),
  options: { timeoutMs?: number } = {},
): Promise<string> {
  const holds = typeof expected === "string" ? (frame: string) => frame.includes(expected) : expected;
  let frame = "";
  try {
    return await waitFor(
      async () => {
        await screen.renderOnce();
        frame = screen.captureCharFrame();
        return holds(frame) ? frame : null;
      },
      { timeoutMs: options.timeoutMs },
    );
  } catch {
    const what = typeof expected === "string" ? JSON.stringify(expected) : "the expected screen";
    throw new Error(`The screen did not show ${what} within ${options.timeoutMs ?? DEFAULT_TIMEOUT_MS} ms:\n${frame}`);
  }
}
