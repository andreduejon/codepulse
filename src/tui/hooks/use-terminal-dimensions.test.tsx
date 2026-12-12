import { expect, test } from "bun:test";
import { For } from "solid-js";
import { testRender } from "../../testing/render";
import { useTerminalDimensions } from "./use-terminal-dimensions";

test("however many parts read the terminal's size, the app adds one resize listener, and every part sees a resize", async () => {
  const Probe = () => {
    const dimensions = useTerminalDimensions();
    return (
      <text>
        {dimensions().width}x{dimensions().height}
      </text>
    );
  };
  const setup = await testRender(
    () => (
      <box flexDirection="column">
        <For each={Array.from({ length: 12 })}>{() => <Probe />}</For>
      </box>
    ),
    { width: 40, height: 20 },
  );
  try {
    const before = setup.renderer.listenerCount("resize");
    await setup.renderOnce();
    expect(setup.captureCharFrame().split("40x20").length - 1).toBe(12);
    // Twelve parts, one listener of ours (OpenTUI's own are fewer than ten): Node warns at eleven.
    expect(before).toBeLessThan(10);
    setup.resize(50, 20);
    await setup.renderOnce();
    expect(setup.captureCharFrame().split("50x20").length - 1).toBe(12);
  } finally {
    await setup.dispose();
  }
});
