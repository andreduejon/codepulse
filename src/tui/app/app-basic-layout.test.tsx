import { expect, test } from "bun:test";
import { mountApp } from "../../testing/app-harness";
import { makeCommit } from "../../testing/fixtures";
import { withSetup } from "../../testing/ui-harness";
import { waitForFrame } from "../../testing/wait";
import { MIN_TERMINAL_WIDTH } from "../constants";

const commits = [makeCommit({ hash: "a".repeat(40), shortHash: "aaaaaaa", subject: "Head", author: "Mei Chen" })];
/** A row of the logo: what only the logo draws. */
const LOGO = "██████▌██████▌";

test("below 90 columns the graph has no Author and Date: Graph, Commit and Description only", async () => {
  await withSetup(await mountApp({ commits, width: 89, height: 40 }), async a => {
    const frame = await waitForFrame(a.setup, "Description");
    expect(frame).not.toContain("Author");
    expect(frame).not.toContain("Mei Chen");
    a.setup.resize(90, 40);
    const wider = await waitForFrame(a.setup, "Author");
    expect(wider).toContain("Mei Chen");
  });
});

test("a terminal only low keeps the graph's columns, and loses the footer", async () => {
  await withSetup(await mountApp({ commits, width: 120, height: 29 }), async a => {
    const frame = await waitForFrame(a.setup, "Author");
    expect(frame).not.toContain("navigate");
    a.setup.resize(120, 30);
    await waitForFrame(a.setup, "navigate");
  });
});

test("the cache screen stays while the terminal is too small, under the screen saying so", async () => {
  await withSetup(await mountApp({ commits, width: 100, height: 30 }), async a => {
    await waitForFrame(a.setup, "Description");
    await a.key(":");
    await a.type("cache");
    await a.key("RETURN");
    await waitForFrame(a.setup, "a reset all");
    a.setup.resize(MIN_TERMINAL_WIDTH - 1, 30);
    const small = await waitForFrame(a.setup, "Terminal too small");
    expect(small).not.toContain("a reset all");
    a.setup.resize(100, 30);
    const back = await waitForFrame(a.setup, "a reset all");
    expect(back).not.toContain("Terminal too small");
  });
});

test("below 90 columns or 30 rows no screen shows the logo", async () => {
  await withSetup(await mountApp({ commits, width: 100, height: 40 }), async a => {
    await waitForFrame(a.setup, "Description");
    await a.key(":");
    await a.type("cache");
    await a.key("RETURN");
    expect(await waitForFrame(a.setup, "a reset all")).toContain(LOGO);
    for (const [width, height] of [
      [89, 40],
      [100, 29],
    ]) {
      a.setup.resize(width, height);
      await waitForFrame(a.setup, frame => frame.includes("a reset all") && !frame.includes(LOGO));
    }
  });
});

test("in the basic layout the command bar shows its views until ▴ or b opens it whole, and ▾ or b closes it again", async () => {
  await withSetup(await mountApp({ commits, width: 80, height: 24 }), async a => {
    const closed = await waitForFrame(a.setup, "▴");
    expect(closed).toContain("Git");
    expect(closed).not.toContain("ancestry");
    // The arrow is the last cell of its box, so the click lands on it, not one column into it.
    await a.click(a.point("▴", 0));
    await waitForFrame(a.setup, frame => frame.includes("ancestry") && frame.includes("▾"));
    await a.click(a.point("▾", 0));
    await waitForFrame(a.setup, frame => !frame.includes("ancestry") && frame.includes("▴"));
    // b does what a click does, also from the keyboard.
    await a.key("b");
    await waitForFrame(a.setup, frame => frame.includes("ancestry") && frame.includes("▾"));
    await a.key("b");
    await waitForFrame(a.setup, frame => !frame.includes("ancestry") && frame.includes("▴"));
    // From 90 columns and 30 rows the bar is whole, without either arrow.
    a.setup.resize(100, 30);
    const whole = await waitForFrame(a.setup, "ancestry");
    expect(whole).not.toContain("▴");
  });
});
