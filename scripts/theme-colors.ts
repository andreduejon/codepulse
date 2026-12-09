/**
 * Suggests colours for a theme that fails the colour-blindness test (src/testing/theme-color-blind.ts): each change
 * small, keeping the theme passing the themes' test. It writes nothing: copy what you take into the theme.
 *
 *   bun run scripts/theme-colors.ts            every predefined theme
 *   bun run scripts/theme-colors.ts gruvbox    one
 */
import { deltaE2000 } from "../src/testing/color-metrics";
import { colorBlindProblems, fixColorBlind } from "../src/testing/theme-color-blind";
import { themes } from "../src/tui/context/theme";

const wanted = process.argv.slice(2);
for (const [id, theme] of Object.entries(themes)) {
  if (wanted.length > 0 && !wanted.includes(id)) continue;
  const problems = colorBlindProblems(theme);
  if (problems.length === 0) {
    console.log(`${id}: passes`);
    continue;
  }
  const { theme: fixed, changes } = fixColorBlind(theme);
  console.log(`${id}: ${problems.length} pairs too close`);
  for (const { slot, from, to } of changes)
    console.log(
      `  ${typeof slot === "number" ? `graphColors[${slot}]` : slot}: ${from} → ${to} (${deltaE2000(from, to).toFixed(1)} apart)`,
    );
  for (const left of colorBlindProblems(fixed)) console.log(`  still: ${left}`);
}
