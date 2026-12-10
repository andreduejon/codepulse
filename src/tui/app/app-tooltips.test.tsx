import { expect, test } from "bun:test";
import { resolve } from "node:path";
import * as configWrite from "../../adapters/settings/config-write";
import { mountApp } from "../../testing/app-harness";
import { withSetup } from "../../testing/ui-harness";

test("Tooltips and their delay are Menu preferences below Auto fast-forward, read from the config and saved from it", async () => {
  const repo = resolve("/repo/tooltips");
  await withSetup(await mountApp({ repo, height: 70, config: { tooltipDelayMs: 500 } }), async a => {
    await a.key("m");
    for (let step = 0; step < 40 && !a.frame().includes("Tooltip delay"); step++) await a.key("ARROW_DOWN");
    expect(a.lineIndex("Tooltips")).toBe(a.lineIndex("Auto fast-forward") + 1);
    expect(a.lineIndex("Tooltip delay")).toBe(a.lineIndex("Tooltips") + 1);
    expect(a.line("Tooltips")).toContain("[on]");
    expect(a.line("Tooltip delay")).toContain("[500ms]");

    await a.click("Tooltips");
    expect(a.line("Tooltips")).toContain("[off]");
    expect(configWrite.writeConfig).toHaveBeenLastCalledWith(expect.objectContaining({ tooltips: false }), repo);
    await a.click("Tooltip delay");
    expect(a.line("Tooltip delay")).toContain("[750ms]");
    expect(configWrite.writeConfig).toHaveBeenLastCalledWith(expect.objectContaining({ tooltipDelayMs: 750 }), repo);
  });
});
