/**
 * Helpers for a UI test's screen: find text on it, press keys, type, click and move the mouse, each followed by a
 * flush, and find the renderables behind what it shows.
 */
import { expect } from "bun:test";
import { type Renderable, RGBA, TextRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import type { TestSetup } from "./render";

/** A screen that takes the mouse (clicks and movement) and the Kitty keyboard protocol. */
export const MOUSE_RENDER_OPTS = {
  width: 80,
  height: 30,
  useMouse: true,
  enableMouseMovement: true,
  kittyKeyboard: true,
} as const;

/** Every renderable below a node, depth first. */
export const descendants = (node: Renderable): Renderable[] =>
  node.getChildren().flatMap(child => [child, ...descendants(child)]);

export const rgba = (hex: string): RGBA => RGBA.fromHex(hex);

/** Runs a test on a screen and disposes of the screen afterwards, though the test fails. */
export async function withSetup<T extends { dispose: () => Promise<void> }>(
  setup: T,
  run: (setup: T) => Promise<void>,
): Promise<void> {
  try {
    await run(setup);
  } finally {
    await setup.dispose();
  }
}

export type Point = { x: number; y: number };
/** A text on the screen (the cell one column into it) or a cell. */
export type Target = string | Point;
type KeyName = Parameters<TestSetup["mockInput"]["pressKey"]>[0];
type KeyMods = Parameters<TestSetup["mockInput"]["pressKey"]>[1];

/**
 * The helpers for one screen. `defaultPasses` caps the flush after each action (the screen's own default if unset).
 * `point` and `click` take the first row that shows a text, and the cell `offset` columns into it.
 */
export function screenHelpers(setup: TestSetup, defaultPasses?: number) {
  const flush = (maxPasses = defaultPasses) => (maxPasses === undefined ? setup.flush() : setup.flush({ maxPasses }));
  const frame = () => setup.captureCharFrame();
  const rows = () => frame().split("\n");
  const lineIndex = (label: string) => rows().findIndex(row => row.includes(label));
  const line = (label: string) => rows().find(row => row.includes(label)) ?? "";
  const normLines = () =>
    rows()
      .map(row => row.replace(/\s+/g, " ").trim())
      .filter(Boolean);
  const spanOf = (rowLabel: string, needle = rowLabel) =>
    setup.captureSpans().lines[lineIndex(rowLabel)]?.spans.find(span => span.text.includes(needle));
  const point = (label: string, offset = 1): Point => {
    const lines = rows();
    const y = lines.findIndex(row => row.includes(label));
    expect(y).toBeGreaterThanOrEqual(0);
    return { x: lines[y].indexOf(label) + offset, y };
  };
  const resolveTarget = (target: Target): Point => (typeof target === "string" ? point(target) : target);
  const cellAt = (x: number, y: number) => {
    let column = 0;
    return setup.captureSpans().lines[y]?.spans.find(span => {
      column += span.text.length;
      return column > x;
    });
  };
  const cellOf = (label: string, offset = 1) => {
    const { x, y } = point(label, offset);
    return cellAt(x, y);
  };
  const click = async (
    target: Target,
    button: typeof MouseButtons.LEFT | typeof MouseButtons.RIGHT = MouseButtons.LEFT,
  ) => {
    const { x, y } = resolveTarget(target);
    await setup.mockMouse.click(x, y, button);
    await flush();
  };
  const move = async (target?: Target) => {
    const { x, y } = target ? resolveTarget(target) : { x: 0, y: 0 };
    await setup.mockMouse.moveTo(x, y);
    await flush();
  };
  const key = async (name: KeyName, modifiers?: KeyMods) => {
    setup.mockInput.pressKey(name, modifiers);
    await flush();
  };
  const keys = async (...names: KeyName[]) => {
    for (const name of names) await key(name);
  };
  const type = async (value: string) => {
    await setup.mockInput.typeText(value);
    await flush();
  };
  const findNode = <T extends Renderable>(ctor: abstract new (...args: never[]) => T): T => {
    const node = descendants(setup.renderer.root).find((child): child is T => child instanceof ctor);
    if (!node) throw new Error(`Expected ${ctor.name} in tree`);
    return node;
  };
  const text = (label: string): TextRenderable => {
    const node = descendants(setup.renderer.root).find(
      (n): n is TextRenderable => n instanceof TextRenderable && n.plainText.includes(label),
    );
    if (!node) throw new Error(`Missing text: ${label}`);
    return node;
  };
  const textNodes = () =>
    descendants(setup.renderer.root).filter((node): node is TextRenderable => node instanceof TextRenderable);
  return {
    flush,
    frame,
    rows,
    lineIndex,
    line,
    normLines,
    spanOf,
    point,
    cellAt,
    cellOf,
    click,
    move,
    key,
    keys,
    type,
    findNode,
    text,
    textNodes,
  };
}
