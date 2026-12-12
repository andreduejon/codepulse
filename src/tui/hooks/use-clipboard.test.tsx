import { expect, mock, test } from "bun:test";
import { testRender } from "../../testing/render";
import { defaultPorts, PortsContext, resolvePorts } from "../context/ports";
import { useClipboard } from "./use-clipboard";

/** The hook in a terminal that is remote (over SSH) or not, with a platform tool that works or not. */
async function render(options: { remote: boolean; host: boolean | Promise<boolean>; osc52?: boolean }) {
  const host = mock((_text: string) => options.host);
  const osc52 = mock((_text: string) => options.osc52 ?? true);
  let clipboard: ReturnType<typeof useClipboard> | undefined;
  const Probe = () => {
    clipboard = useClipboard();
    return <text>{clipboard.copiedId() ?? "nothing copied"}</text>;
  };
  const setup = await testRender(() => (
    <PortsContext.Provider value={resolvePorts({ system: { ...defaultPorts().system, copyToClipboard: host } })}>
      <Probe />
    </PortsContext.Provider>
  ));
  Object.defineProperty(setup.renderer, "capabilities", {
    get: () => ({ remote: options.remote, osc52_support: "supported" }),
  });
  setup.renderer.copyToClipboardOSC52 = osc52;
  const copy = async (text: string) => {
    await clipboard?.copyToClipboard(text, "field");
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
    await setup.dispose();
  }
});

test("locally, a copy uses the platform's tool, and the terminal only when the tool fails", async () => {
  const local = await render({ remote: false, host: true });
  try {
    expect(await local.copy("abc123")).toBe(true);
    expect(local.host).toHaveBeenCalledWith("abc123");
    expect(local.osc52).not.toHaveBeenCalled();
  } finally {
    await local.setup.dispose();
  }
  const noTool = await render({ remote: false, host: false });
  try {
    expect(await noTool.copy("abc123")).toBe(true);
    expect(noTool.osc52).toHaveBeenCalledWith("abc123");
  } finally {
    await noTool.setup.dispose();
  }
});

test("a copy that neither way could make shows no copied mark", async () => {
  const { setup, copy } = await render({ remote: false, host: false, osc52: false });
  try {
    expect(await copy("abc123")).toBe(false);
  } finally {
    await setup.dispose();
  }
});

test("a tool that runs and fails (an xclip without a display) leaves the copy to the terminal, and copied shows after", async () => {
  const failed = await render({ remote: false, host: Promise.resolve(false) });
  try {
    expect(await failed.copy("abc123")).toBe(true);
    expect(failed.osc52).toHaveBeenCalledWith("abc123");
  } finally {
    await failed.setup.dispose();
  }
  const neither = await render({ remote: false, host: Promise.resolve(false), osc52: false });
  try {
    expect(await neither.copy("abc123")).toBe(false);
  } finally {
    await neither.setup.dispose();
  }
});
