import { expect, test } from "bun:test";
import type { JSX } from "solid-js";
import { testRender } from "../../testing/render";
import { screenHelpers, withSetup } from "../../testing/ui-harness";
import { createThemeState, ThemeContext } from "../context/theme";
import { BadgeTooltip, TitledBadgeTooltip } from "./badge-tooltip";
import { TextTooltip } from "./tooltip";

const LONG = "origin/feature/payments-retry-with-a-really-long-branch-name-and-more";
const ANCHOR = { x: 2, y: 0, width: 4 };
const inside = (frame: string) =>
  frame
    .split("\n")
    .filter(l => /│.*│/.test(l))
    .map(l => l.replace(/^.*?│(.*)│.*$/, "$1").trim());

async function renderTip(node: () => JSX.Element, width = 80, height = 12) {
  const setup = await testRender(
    () => <ThemeContext.Provider value={createThemeState()}>{node()}</ThemeContext.Provider>,
    { width, height },
  );
  const s = screenHelpers(setup);
  await setup.renderOnce();
  return { ...setup, ...s };
}

test("BadgeTooltip keeps long names whole when room allows and clips them to narrow screens", async () => {
  await withSetup(
    await renderTip(
      () => <BadgeTooltip tip={{ anchor: { x: 2, y: 0, width: 10 }, badges: [{ name: LONG, colorIndex: 1 }] }} />,
      120,
      8,
    ),
    async t => {
      expect(t.frame()).toContain(`│  ${LONG}  │`);
    },
  );
  await withSetup(
    await renderTip(
      () => <BadgeTooltip tip={{ anchor: { x: 2, y: 0, width: 10 }, badges: [{ name: LONG, colorIndex: 1 }] }} />,
      50,
      8,
    ),
    async t => {
      expect(t.frame()).toContain("…");
      expect(t.rows().every(l => l.trimEnd().length <= 50)).toBe(true);
      expect(t.frame()).toMatch(/│ {2}origin\/feature\/.*… {2}│/);
    },
  );
});

test("more badges than the screen holds: as many lines as fit, then `and N more`, then what a click opens", async () => {
  const badges = Array.from({ length: 40 }, (_, n) => ({ name: `feature/branch-${n}`, colorIndex: 1 }));
  await withSetup(
    await renderTip(() => <BadgeTooltip tip={{ anchor: ANCHOR, badges, hint: "click to open the Info tab" }} />),
    async t => {
      const lines = inside(t.frame());
      const shown = lines.flatMap(l => l.match(/feature\/branch-\d+/g) ?? []);
      expect(lines.at(-3)).toBe(`and ${40 - shown.length} more`);
      expect(lines.at(-2)).toBe("");
      expect(lines.at(-1)).toBe("click to open the Info tab");
      expect(shown.length).toBeGreaterThan(0);
      expect(t.rows().filter(l => l.includes("┘"))).toHaveLength(1);
    },
  );
});

test("TitledBadgeTooltip clips overflow lists, truncates longer branch first, and caps long titles", async () => {
  const tips = Array.from({ length: 12 }, (_, n) => ({
    line: [{ name: `PR #${n}`, colorIndex: 2 }],
    title: `open · Retry failed payments ${n}`,
  }));
  await withSetup(await renderTip(() => <TitledBadgeTooltip anchor={ANCHOR} tips={tips} />), async t => {
    const lines = inside(t.frame());
    const shown = lines.filter(l => l.startsWith("PR #")).length;
    expect(shown).toBeGreaterThan(0);
    expect(lines.at(-1)).toBe(`and ${12 - shown} more`);
    expect(lines.length).toBeLessThanOrEqual(9);
  });

  const into = "release/payments-retry-with-exponential-backoff";
  const from = "feature/payments-retry-with-exponential-backoff-and-jitter";
  await withSetup(
    await renderTip(
      () => (
        <TitledBadgeTooltip
          anchor={ANCHOR}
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
      ),
      90,
    ),
    async t => {
      const line = t.line("PR #12");
      expect(line.trimEnd().endsWith("│")).toBe(true);
      expect(line).toContain("◀");
      expect(line).toMatch(/feature\/payments-retry.*…/);
    },
  );

  const title = Array.from({ length: 20 }, (_, n) => `title line ${n}`).join("\n");
  await withSetup(
    await renderTip(() => (
      <TitledBadgeTooltip anchor={ANCHOR} tips={[{ line: [{ name: "PR #7", colorIndex: 2 }], title }]} />
    )),
    async t => {
      const lines = inside(t.frame());
      expect(lines).toHaveLength(9);
      expect(lines.at(-2)).toBe("title line 6");
      expect(lines.at(-1)).toBe("and 13 more lines");
    },
  );
});

test("TextTooltip caps tall text with `and N more lines`, clips wide hints, and omits blank line for hint-only", async () => {
  const text = Array.from({ length: 30 }, (_, n) => `line ${n}`).join("\n");
  await withSetup(
    await renderTip(() => <TextTooltip anchor={ANCHOR} text={text} hint="click to open the Events tab" />),
    async t => {
      const lines = inside(t.frame());
      expect(lines).toHaveLength(9);
      expect(lines.slice(0, 6)).toEqual(Array.from({ length: 6 }, (_, n) => `line ${n}`));
      expect(lines.at(-3)).toBe("and 24 more lines");
      expect(lines.at(-2)).toBe("");
      expect(lines.at(-1)).toBe("click to open the Events tab");
    },
  );

  await withSetup(
    await renderTip(
      () => <TextTooltip anchor={ANCHOR} text="PR #12" hint="click to open it in the Pull requests tab" />,
      30,
    ),
    async t => {
      expect(inside(t.frame()).at(-1)).toBe("click to open it in the P…");
    },
  );

  await withSetup(
    await renderTip(() => <TextTooltip anchor={ANCHOR} text="" hint="click to open the Info tab" />, 60),
    async t => {
      expect(inside(t.frame())).toEqual(["click to open the Info tab"]);
    },
  );
});
