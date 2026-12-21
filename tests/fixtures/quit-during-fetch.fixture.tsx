/**
 * Run by git-quit-during-fetch.test.ts in a process of its own: the app on the real Git, in OpenTUI's test renderer.
 * It shows the repository given, starts a fetch (`f`), and quits once a line comes on stdin: `q`, or a signal's name
 * (`SIGTERM`) for the renderer to be destroyed as OpenTUI's own handler does. Then nothing is left for it to do: the
 * process ends when what it started has.
 */
import { CliRenderer } from "@opentui/core";
import { testRender } from "@opentui/solid";
import { startupProps } from "../../src/main";
import App from "../../src/tui/app/app";

const [repo] = process.argv.slice(2);
// A test renderer has no terminal to name (the app's tests stub this too).
CliRenderer.prototype.setTerminalTitle = () => {};
const props = await startupProps(["bun", "codepulse", repo], {}, []);
const setup = await testRender(() => <App {...props} startupMode={{ kind: "graph" }} />, { width: 120, height: 30 });
const deadline = performance.now() + 30_000;
while (!setup.captureCharFrame().includes("the only commit")) {
  if (performance.now() > deadline) throw new Error(`The graph did not show:\n${setup.captureCharFrame()}`);
  await new Promise(resolve => setTimeout(resolve, 50)); // not a wait: a script's own poll, not a test's
  await setup.renderOnce();
}
setup.mockInput.pressKey("f");
await setup.renderOnce();
process.stdout.write("fetching\n");
for await (const line of Bun.stdin.stream().pipeThrough(new TextDecoderStream())) {
  const how = line.trim();
  if (how === "q") setup.mockInput.pressKey("q");
  else process.kill(process.pid, how as NodeJS.Signals);
  break;
}
