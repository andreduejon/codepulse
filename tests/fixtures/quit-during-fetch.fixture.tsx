/**
 * Run by git-quit-during-fetch.test.ts in a process of its own: the app on the real Git, in OpenTUI's test renderer.
 * It shows the repository given in Jenkins's view (turned on, with no job: it asks no server, and still polls), starts
 * a fetch (`f`), and quits once a line comes on stdin: `q`, or a signal's name (`SIGTERM`) for the renderer to be
 * destroyed as OpenTUI's own handler does. Then nothing is left for it to do: the process ends when what it started has.
 *
 * OpenTUI's `testRender` mounts the app as main.tsx's `render` does (both through @opentui/solid's `mountSolidRoot`,
 * which disposes the Solid root when the renderer is destroyed); only the renderer differs, one that needs no terminal.
 */
import { CliRenderer } from "@opentui/core";
import { testRender } from "@opentui/solid";
import { startupProps } from "../../src/main";
import { builtInProviders } from "../../src/providers";
import App from "../../src/tui/app/app";

const [repo] = process.argv.slice(2);
// A test renderer has no terminal to name (the app's tests stub this too).
CliRenderer.prototype.setTerminalTitle = () => {};
const jenkins = builtInProviders.filter(plugin => plugin.definition.id === "jenkins");
const props = await startupProps(["bun", "codepulse", repo], {}, jenkins);
const setup = await testRender(
  () => (
    <App
      {...props}
      startupMode={{ kind: "graph" }}
      initialProviderSettings={{ jenkins: { enabled: true, autoRefreshSeconds: 30 } }}
    />
  ),
  { width: 120, height: 30 },
);
/** Draws until the screen shows `text`. */
const show = async (text: string) => {
  const deadline = performance.now() + 30_000;
  while (!setup.captureCharFrame().includes(text)) {
    if (performance.now() > deadline) throw new Error(`"${text}" did not show:\n${setup.captureCharFrame()}`);
    await new Promise(resolve => setTimeout(resolve, 50)); // not a wait: a script's own poll, not a test's
    await setup.renderOnce();
  }
};
await show("the only commit");
setup.mockInput.pressTab();
// Jenkins's view: its footer offers the next one.
await show("tab Dashboard");
setup.mockInput.pressKey("f");
await setup.renderOnce();
process.stdout.write("fetching\n");
for await (const line of Bun.stdin.stream().pipeThrough(new TextDecoderStream())) {
  const how = line.trim();
  if (how === "q") setup.mockInput.pressKey("q");
  else process.kill(process.pid, how as NodeJS.Signals);
  break;
}
