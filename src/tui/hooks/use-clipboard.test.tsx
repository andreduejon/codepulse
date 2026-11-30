import { expect, mock, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { defaultPorts } from "../context/ports";
import { SystemContext } from "../context/system";
import { useClipboard } from "./use-clipboard";

/** The hook in a terminal that is remote (over SSH) or not, with a platform tool that works or not. */
async function render(options: { remote: boolean; host: boolean; osc52?: boolean }) {
  const host = mock((_text: string) => options.host);
  const osc52 = mock((_text: string) => options.osc52 ?? true);
  let clipboard: ReturnType<typeof useClipboard> | undefined;
  const Probe = () => {
    clipboard = useClipboard();
    return <text>{clipboard.copiedId() ?? "nothing copied"}</text>;
  };
  const setup = await testRender(() => (
    <SystemContext.Provider value={{ ...defaultPorts().system, copyToClipboard: host }}>
      <Probe />
    </SystemContext.Provider>
  ));
  Object.defineProperty(setup.renderer, "capabilities", {
    get: () => ({ remote: options.remote, osc52_support: "supported" }),
  });
  setup.renderer.copyToClipboardOSC52 = osc52;
  const copy = async (text: string) => {
    clipboard?.copyToClipboard(text, "field");
    await setup.renderOnce();
    return setup.captureCharFrame().includes("field");
  };
  return { setup, host, osc52, copy };
}

test("over SSH, a copy goes through the terminal (OSC 52) to the local clipboard, not the remote machine's tool", async () => {
  const { setup, host, osc52, copy } = await render({ remote: true, host: true });
  try {
    expect(await copy("abc123")).toBe(true);
    expect(osc52).toHaveBeenCalledWith("abc123");
    expect(host).not.toHaveBeenCalled();
  } finally {
    setup.renderer.destroy();
  }
});

test("locally, a copy uses the platform's tool, and the terminal only when the tool fails", async () => {
  const local = await render({ remote: false, host: true });
  try {
    expect(await local.copy("abc123")).toBe(true);
    expect(local.host).toHaveBeenCalledWith("abc123");
    expect(local.osc52).not.toHaveBeenCalled();
  } finally {
    local.setup.renderer.destroy();
  }
  const noTool = await render({ remote: false, host: false });
  try {
    expect(await noTool.copy("abc123")).toBe(true);
    expect(noTool.osc52).toHaveBeenCalledWith("abc123");
  } finally {
    noTool.setup.renderer.destroy();
  }
});

test("a copy that neither way could make shows no copied mark", async () => {
  const { setup, copy } = await render({ remote: false, host: false, osc52: false });
  try {
    expect(await copy("abc123")).toBe(false);
  } finally {
    setup.renderer.destroy();
  }
});
