/**
 * The headless demo (`bun run demo --play "…"`): the real app in OpenTUI's test renderer, played step by step. Each
 * `shot` prints the screen as text. A step that fails prints why and the screen at that moment, and exits with 1.
 *
 * The app boots through the same `startupProps` as `codepulse` itself, with the demo's fake servers preloaded.
 */
import { CliRenderer } from "@opentui/core";
import { testRender } from "@opentui/solid";
import { DEFAULT_TOOLTIP_DELAY_MS } from "../../src/core/settings/config";
import { startupProps } from "../../src/main";
import App from "../../src/tui/app/app";
import { themes } from "../../src/tui/context/theme";
import { tickClock } from "../../src/tui/utils/clock";
import { advanceDemoClock } from "./clock";
import { colorLines } from "./colors";
import { advancePhase } from "./phase";
import { loadDemoState, type PlayConfig } from "./scenario";
import { parsePlay, type Step, type Target } from "./steps";

/** How long `wait:` and `gone:` wait, and how long a screen may keep changing after a step before the next one. */
const SETTLE_MS = 5_000;
const FIRST_SETTLE_MS = 20_000;
/** Between repeats of a key (`down*5`), a little longer than the app's navigation throttle. */
const KEY_REPEAT_MS = 40;

class StepFailure extends Error {}

export async function play(config: PlayConfig): Promise<number> {
  const steps = parsePlay(config.steps);
  const latency = loadDemoState().latency;
  // The screen counts as settled once it has not changed for this long: longer than one fake request.
  const quietMs = Math.max(300, latency * 2 + 100);
  // A test renderer has no terminal to name (the app's tests stub this too).
  CliRenderer.prototype.setTerminalTitle = () => {};
  const props = await startupProps(["bun", "codepulse", config.repoPath]);
  const setup = await testRender(() => <App {...props} />, {
    width: config.width,
    height: config.height,
  });
  let size = { width: config.width, height: config.height };
  let shots = 0;

  const screen = () => setup.captureCharFrame();
  const colorTheme = config.colors ? themes[config.colors.theme] : undefined;
  /** The screen's text, where steps find what they click and hover. */
  const lines = () =>
    screen()
      .split("\n")
      .map(line => line.trimEnd());
  /** The screen as printed: its text, or with each color named (`--colors`). */
  const printed = () => (colorTheme ? colorLines(setup.captureSpans(), colorTheme) : lines());
  const print = (title: string, body: string[]) =>
    process.stdout.write(`=== ${title} (${size.width}x${size.height}) ===\n${body.join("\n")}\n`);

  /** Renders until the screen stops changing for `quiet` ms, or `limit` passes (a spinner never stops). */
  const settle = async (limit = SETTLE_MS, quiet = quietMs) => {
    const deadline = performance.now() + limit;
    let last = "";
    let since = performance.now();
    while (performance.now() < deadline && !setup.renderer.isDestroyed) {
      await Bun.sleep(25);
      await setup.renderOnce();
      const current = screen();
      if (current !== last) {
        last = current;
        since = performance.now();
      } else if (performance.now() - since >= quiet) return;
    }
  };

  /** Renders until `done` holds, or fails after the play's wait limit. */
  const until = async (done: () => boolean, failure: string) => {
    const deadline = performance.now() + config.waitMs;
    while (!done()) {
      if (performance.now() > deadline || setup.renderer.isDestroyed) throw new StepFailure(failure);
      await Bun.sleep(50);
      await setup.renderOnce();
    }
    await settle();
  };

  /** The cell to point the mouse at: the middle of the nth place a text shows, or the cell itself. */
  /** Where a target is: its middle, or for a drag its first column and its last (`start`, `end`). */
  const span = (target: Target): { x: number; y: number; start: number; end: number } => {
    if (target.kind === "cell") return { x: target.x, y: target.y, start: target.x, end: target.x };
    let seen = 0;
    const rows = lines();
    for (let y = 0; y < rows.length; y++) {
      let from = 0;
      for (;;) {
        const index = rows[y].indexOf(target.text, from);
        if (index < 0) break;
        if (++seen === target.nth) {
          const start = Bun.stringWidth(rows[y].slice(0, index));
          const width = Bun.stringWidth(target.text);
          return { x: start + Math.floor(width / 2), y, start, end: start + width - 1 };
        }
        from = index + 1;
      }
    }
    throw new StepFailure(
      `"${target.text}"${target.nth > 1 ? ` #${target.nth}` : ""} is not on screen (seen ${seen} time${seen === 1 ? "" : "s"})`,
    );
  };
  const locate = (target: Target): { x: number; y: number } => span(target);

  const run = async (step: Step) => {
    switch (step.kind) {
      case "key":
        for (let i = 0; i < step.repeat; i++) {
          // Like a held key: the app drops navigation keys that come faster than a key repeat.
          if (i > 0) {
            await Bun.sleep(KEY_REPEAT_MS);
            await setup.renderOnce();
          }
          setup.mockInput.pressKey(step.key, step.modifiers);
        }
        return settle();
      case "type":
        await setup.mockInput.pressKeys(step.keys);
        return settle();
      case "wait":
        return until(
          () => screen().includes(step.text),
          `"${step.text}" did not show within ${config.waitMs / 1000} seconds`,
        );
      case "gone":
        return until(
          () => !screen().includes(step.text),
          `"${step.text}" did not go within ${config.waitMs / 1000} seconds`,
        );
      case "expect":
        if (!screen().includes(step.text)) throw new StepFailure(`"${step.text}" is not on screen`);
        return;
      case "absent":
        if (screen().includes(step.text)) throw new StepFailure(`"${step.text}" is on screen`);
        return;
      case "shot":
        shots++;
        print(`shot ${shots}${step.name ? `: ${step.name}` : ""}`, printed());
        return;
      case "size":
        size = { width: step.width, height: step.height };
        setup.resize(step.width, step.height);
        return settle();
      case "advance":
        if (!advancePhase()) throw new StepFailure("the world is already at its last phase");
        return settle();
      case "click": {
        const { x, y } = locate(step.target);
        await setup.mockMouse.click(x, y);
        return settle();
      }
      case "dblclick": {
        // Two clicks without settling between: steps settle for longer than a double click may take.
        const { x, y } = locate(step.target);
        await setup.mockMouse.click(x, y);
        await setup.mockMouse.click(x, y);
        return settle();
      }
      case "hover": {
        const { x, y } = locate(step.target);
        await setup.mockMouse.moveTo(x, y);
        // A tooltip opens once the mouse has rested its delay (the demo keeps the default): the screen is still until then.
        return settle(SETTLE_MS, Math.max(quietMs, DEFAULT_TOOLTIP_DELAY_MS + 100));
      }
      case "drag": {
        const from = span(step.from);
        const to = span(step.to);
        // Let go just past the last column: a selection ends before the cell the mouse is on.
        await setup.mockMouse.drag(from.start, from.y, to.end + 1, to.y);
        return settle();
      }
      case "scroll": {
        const { x, y } = step.target
          ? locate(step.target)
          : { x: Math.floor(size.width / 2), y: Math.floor(size.height / 2) };
        for (let i = 0; i < step.repeat; i++) await setup.mockMouse.scroll(x, y, step.direction);
        return settle();
      }
      case "later":
        // Only the wall clock: nothing waits, and what the app draws next reads the new time.
        advanceDemoClock(step.ms);
        tickClock();
        return settle();
      case "sleep": {
        // The wall clock moves on by exactly the sleep, so ages after it are the same every run.
        advanceDemoClock(step.ms);
        tickClock();
        // In short naps, so a stopped app (a signal) ends the play at once rather than after the whole sleep.
        const end = performance.now() + step.ms;
        while (performance.now() < end && !setup.renderer.isDestroyed)
          await Bun.sleep(Math.min(50, end - performance.now()));
        return settle();
      }
    }
  };

  let code = 0;
  // The first read of the history can take longer than a quiet screen lasts on a loaded machine (a graph at 0 commits
  // holds still): the first key then landed in an empty graph. The demo's repositories are never empty, so 0 commits
  // means not read yet. Screens without the count (the repository selector, setup) don't wait.
  const firstReadAt = performance.now() + FIRST_SETTLE_MS;
  const unread = () => !screen().trim() || /\b0 commits\b/.test(screen());
  await setup.renderOnce();
  while (unread() && performance.now() < firstReadAt && !setup.renderer.isDestroyed) {
    await Bun.sleep(50);
    await setup.renderOnce();
  }
  await settle(FIRST_SETTLE_MS);
  for (const [index, { source, step }] of steps.entries()) {
    if (setup.renderer.isDestroyed) {
      print(`failed at step ${index + 1} (${source}): the app quit before it`, []);
      code = 1;
      break;
    }
    try {
      await run(step);
    } catch (error) {
      if (!(error instanceof StepFailure)) throw error;
      print(`failed at step ${index + 1} (${source}): ${error.message}`, printed());
      code = 1;
      break;
    }
  }
  if (code === 0 && shots === 0 && !setup.renderer.isDestroyed) print("end", printed());
  if (!setup.renderer.isDestroyed) setup.renderer.destroy();
  return code;
}
