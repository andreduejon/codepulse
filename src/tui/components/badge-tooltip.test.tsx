import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import { createThemeState, ThemeContext } from "../context/theme";
import { BadgeTooltip, TitledBadgeTooltip } from "./badge-tooltip";
import { TextTooltip } from "./tooltip";

const LONG = "origin/feature/payments-retry-with-a-really-long-branch-name-and-more";

async function render(width: number) {
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <BadgeTooltip tip={{ anchor: { x: 2, y: 0, width: 10 }, badges: [{ name: LONG, colorIndex: 1 }] }} />
      </ThemeContext.Provider>
    ),
    { width, height: 8 },
  );
  await setup.renderOnce();
  return setup;
}

test("a name longer than a tooltip's line of badges shows whole while the screen has room", async () => {
  const setup = await render(120);
  try {
    expect(setup.captureCharFrame()).toContain(`│  ${LONG}  │`);
  } finally {
    setup.renderer.destroy();
  }
});

test("on a screen narrower than the name, it is cut to the screen", async () => {
  const setup = await render(50);
  try {
    const frame = setup.captureCharFrame();
    expect(frame).toContain("…");
    expect(frame.split("\n").every(line => line.trimEnd().length <= 50)).toBe(true);
    expect(frame).toMatch(/│ {2}origin\/feature\/.*… {2}│/);
  } finally {
    setup.renderer.destroy();
  }
});

/** The tooltip's lines inside its frame, trimmed: what it says, top to bottom. */
const inside = (frame: string) =>
  frame
    .split("\n")
    .filter(line => /│.*│/.test(line))
    .map(line => line.replace(/^.*?│(.*)│.*$/, "$1").trim());

test("more badges than the screen holds: as many lines as fit, then `and N more`, then what a click opens", async () => {
  const badges = Array.from({ length: 40 }, (_, n) => ({ name: `feature/branch-${n}`, colorIndex: 1 }));
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <BadgeTooltip tip={{ anchor: { x: 2, y: 0, width: 4 }, badges, hint: "click to open the Info tab" }} />
      </ThemeContext.Provider>
    ),
    { width: 80, height: 12 },
  );
  try {
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    const lines = inside(frame);
    // Below its anchor: 11 rows, 9 inside the frame. Badge lines with a line between: 4 of them, then the two notes.
    const shown = lines.flatMap(line => line.match(/feature\/branch-\d+/g) ?? []);
    expect(lines.at(-3)).toBe(`and ${40 - shown.length} more`);
    // What a click opens, set apart from what the tooltip says by an empty line.
    expect(lines.at(-2)).toBe("");
    expect(lines.at(-1)).toBe("click to open the Info tab");
    expect(shown.length).toBeGreaterThan(0);
    expect(frame.split("\n").filter(line => line.includes("┘"))).toHaveLength(1);
  } finally {
    setup.renderer.destroy();
  }
});

test("more pull requests than the screen holds: the ones that fit, then `and N more`", async () => {
  const tips = Array.from({ length: 12 }, (_, n) => ({
    line: [{ name: `PR #${n}`, colorIndex: 2 }],
    title: `open · Retry failed payments ${n}`,
  }));
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <TitledBadgeTooltip anchor={{ x: 2, y: 0, width: 4 }} tips={tips} />
      </ThemeContext.Provider>
    ),
    { width: 80, height: 12 },
  );
  try {
    await setup.renderOnce();
    const lines = inside(setup.captureCharFrame());
    const shown = lines.filter(line => line.startsWith("PR #")).length;
    expect(shown).toBeGreaterThan(0);
    expect(lines.at(-1)).toBe(`and ${12 - shown} more`);
    expect(lines.length).toBeLessThanOrEqual(9);
  } finally {
    setup.renderer.destroy();
  }
});

test("a text longer than the screen holds: the lines that fit, then `and N more lines`", async () => {
  const text = Array.from({ length: 30 }, (_, n) => `line ${n}`).join("\n");
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <TextTooltip anchor={{ x: 2, y: 0, width: 4 }} text={text} hint="click to open the Events tab" />
      </ThemeContext.Provider>
    ),
    { width: 80, height: 12 },
  );
  try {
    await setup.renderOnce();
    const lines = inside(setup.captureCharFrame());
    expect(lines).toHaveLength(9);
    expect(lines.slice(0, 6)).toEqual(Array.from({ length: 6 }, (_, n) => `line ${n}`));
    expect(lines.at(-3)).toBe("and 24 more lines");
    expect(lines.at(-2)).toBe("");
    expect(lines.at(-1)).toBe("click to open the Events tab");
  } finally {
    setup.renderer.destroy();
  }
});

test("a pull request's line on a narrow screen: the longer branch is cut first, so the line fits inside the frame", async () => {
  const into = "release/payments-retry-with-exponential-backoff";
  const from = "feature/payments-retry-with-exponential-backoff-and-jitter";
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <TitledBadgeTooltip
          anchor={{ x: 2, y: 0, width: 4 }}
          tips={[
            {
              line: [
                { name: "PR #12", colorIndex: 2 },
                { name: into, colorIndex: 1 },
                { text: "◀" },
                { name: from, colorIndex: 3 },
              ],
              title: "open · Retry",
            },
          ]}
        />
      </ThemeContext.Provider>
    ),
    { width: 90, height: 12 },
  );
  try {
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    const line = frame.split("\n").find(each => each.includes("PR #12")) ?? "";
    // Inside its frame: the line ends with the frame, not cut off by the screen's edge.
    expect(line.trimEnd().endsWith("│")).toBe(true);
    expect(line).toContain("◀");
    expect(line).toMatch(/feature\/payments-retry.*…/);
  } finally {
    setup.renderer.destroy();
  }
});

test("one pull request whose title is longer than the screen holds: the lines that fit, then `and N more lines`", async () => {
  const title = Array.from({ length: 20 }, (_, n) => `title line ${n}`).join("\n");
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <TitledBadgeTooltip
          anchor={{ x: 2, y: 0, width: 4 }}
          tips={[{ line: [{ name: "PR #7", colorIndex: 2 }], title }]}
        />
      </ThemeContext.Provider>
    ),
    { width: 80, height: 12 },
  );
  try {
    await setup.renderOnce();
    const lines = inside(setup.captureCharFrame());
    // 9 inside the frame: its line, 7 of the title's, the note.
    expect(lines).toHaveLength(9);
    expect(lines.at(-2)).toBe("title line 6");
    expect(lines.at(-1)).toBe("and 13 more lines");
  } finally {
    setup.renderer.destroy();
  }
});

test("a hint wider than the screen is cut with …, inside the frame", async () => {
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <TextTooltip anchor={{ x: 2, y: 0, width: 4 }} text="PR #12" hint="click to open it in the Pull requests tab" />
      </ThemeContext.Provider>
    ),
    { width: 30, height: 12 },
  );
  try {
    await setup.renderOnce();
    expect(inside(setup.captureCharFrame()).at(-1)).toBe("click to open it in the P…");
  } finally {
    setup.renderer.destroy();
  }
});

test("a hint alone (a badge shown whole) has no empty line before it: there is nothing to set it apart from", async () => {
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <TextTooltip anchor={{ x: 2, y: 0, width: 4 }} text="" hint="click to open the Info tab" />
      </ThemeContext.Provider>
    ),
    { width: 60, height: 12 },
  );
  try {
    await setup.renderOnce();
    expect(inside(setup.captureCharFrame())).toEqual(["click to open the Info tab"]);
  } finally {
    setup.renderer.destroy();
  }
});
