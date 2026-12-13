import { useRenderer } from "@opentui/solid";
import { type Accessor, createSignal } from "solid-js";

interface TerminalDimensions {
  width: number;
  height: number;
}

const byRenderer = new WeakMap<object, Accessor<TerminalDimensions>>();

/**
 * The terminal's size, one signal for the whole app. OpenTUI's own `useTerminalDimensions` adds a resize listener per
 * call, and with more than ten on screen (a dialog over the compact layout) Node prints `MaxListenersExceededWarning`
 * over the app. This one listens once per renderer, for as long as the renderer lives.
 */
export function useTerminalDimensions(): Accessor<TerminalDimensions> {
  const renderer = useRenderer();
  const known = byRenderer.get(renderer);
  if (known) return known;
  const [dimensions, setDimensions] = createSignal<TerminalDimensions>({
    width: renderer.width,
    height: renderer.height,
  });
  renderer.on("resize", (width: number, height: number) => setDimensions({ width, height }));
  byRenderer.set(renderer, dimensions);
  return dimensions;
}
