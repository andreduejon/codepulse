/**
 * Every predefined theme is readable, and what must look different does: checked on the pairs codepulse draws.
 *
 * - Contrast is WCAG 2's ratio (1:1 the same colour, 21:1 black on white): 4.5 for text (1.4.3), 7 for the body text
 *   (1.4.6, AAA), 3 for marks and lane lines (1.4.11, non-text).
 * - Muted text (dates, hashes, explanations, footers, placeholders) needs 4.5 as any text, on the page and on the panel
 *   around it: it carries much of what codepulse says. A dimmed badge needs 3: on its raised fill, 4.5 would take the
 *   grey so near the text colour that muted and plain no longer read apart.
 * - "Tells apart" is CIEDE2000, the standard colour difference: at least 10 between providers, statuses and severities,
 *   so two of them don't read as the same colour at a glance; and between lanes side by side (each and the next two), as
 *   the graph draws them: twelve lanes from a theme's six to eight hues repeat, but not next to each other. Sonar's
 *   five ratings too, A to E, each also readable as a badge's background.
 */
import type { Theme } from "../tui/context/theme";
import { ratingColor } from "../tui/providers/sonar/colors";
import { contrast, deltaE2000 } from "./color-metrics";

const TEXT = 4.5;
const BODY = 7;
const BADGE = 3;
const MARK = 3;
const DISTINCT = 10;
/** The hovered row's background must show against the page's. */
const ROW = 1.1;

/** What a theme fails, each in words: what is drawn, the pair, and by how much. */
export function paletteProblems(theme: Theme): string[] {
  const problems: string[] = [];
  const ratio = (what: string, fg: string, bg: string, min: number) => {
    const c = contrast(fg, bg);
    if (c < min) problems.push(`${what}: ${fg} on ${bg} is ${c.toFixed(2)}, needs ${min}`);
  };
  ratio("text", theme.foreground, theme.background, BODY);
  ratio("text on the hovered row", theme.foreground, theme.backgroundElement, TEXT);
  ratio("muted text", theme.foregroundMuted, theme.background, TEXT);
  ratio("muted text on the panel", theme.foregroundMuted, theme.backgroundPanel, TEXT);
  ratio("a dimmed badge", theme.foregroundMuted, theme.backgroundElementActive, BADGE);
  ratio("accent text", theme.accent, theme.background, TEXT);
  for (const key of ["success", "error", "info", "warning"] as const)
    ratio(`the ${key} mark`, theme[key], theme.background, MARK);
  for (const key of ["severityCritical", "severityHigh", "severityMedium", "severityLow"] as const)
    ratio(`the ${key} mark`, theme[key], theme.background, MARK);
  const badges: [string, string, string][] = [
    ["the Dashboard badge", theme.dashboardFg, theme.dashboardBg],
    ["the Git badge", theme.background, theme.gitBg],
    ["the GitHub badge", theme.githubActionsFg, theme.githubActionsBg],
    ["the Jenkins badge", theme.jenkinsFg, theme.jenkinsBg],
    ["the OpenShift badge", theme.openShiftFg, theme.openShiftBg],
    ["the Snyk badge", theme.snykFg, theme.snykBg],
    ["the Sonar badge", theme.sonarFg, theme.sonarBg],
    ["a branch badge in the accent", theme.background, theme.accent],
  ];
  for (const [what, fg, bg] of badges) ratio(what, fg, bg, TEXT);
  const views: [string, string][] = [
    ["Dashboard", theme.dashboardBg],
    ["GitHub", theme.githubActionsBg],
    ["Jenkins", theme.jenkinsBg],
    ["OpenShift", theme.openShiftBg],
    ["Snyk", theme.snykBg],
    ["Sonar", theme.sonarBg],
  ];
  for (const [view, color] of views) ratio(`the selected row in ${view}`, color, theme.backgroundElement, TEXT);
  theme.graphColors.forEach((lane, i) => {
    ratio(`a branch badge on lane ${i + 1}`, theme.background, lane, TEXT);
    ratio(`lane ${i + 1}'s line`, lane, theme.background, MARK);
  });
  ratio("added diff text", theme.diffAdded, theme.diffAddedBg, TEXT);
  ratio("removed diff text", theme.diffRemoved, theme.diffRemovedBg, TEXT);
  ratio("text on an added line", theme.foreground, theme.diffAddedBg, TEXT);
  ratio("text on a removed line", theme.foreground, theme.diffRemovedBg, TEXT);
  ratio("the hovered row", theme.backgroundElement, theme.background, ROW);
  const distinct = (group: string, colors: [string, string][]) => {
    for (let i = 0; i < colors.length; i++)
      for (let j = i + 1; j < colors.length; j++) {
        const [a, x] = colors[i] as [string, string];
        const [b, y] = colors[j] as [string, string];
        const d = deltaE2000(x, y);
        if (d < DISTINCT)
          problems.push(`${group}: ${a} ${x} and ${b} ${y} differ by ${d.toFixed(1)}, need ${DISTINCT}`);
      }
  };
  distinct("providers", [["Git", theme.gitBg], ...views]);
  distinct("statuses", [
    ["failed", theme.error],
    ["warning", theme.warning],
    ["passed", theme.success],
    ["running", theme.info],
  ]);
  // A selected row's text is the accent: a warning on it (a stale scan's age, a partial scan's `?`) must still show.
  distinct("the selected row", [
    ["its text", theme.accent],
    ["a warning", theme.warning],
  ]);
  distinct("severities", [
    ["critical", theme.severityCritical],
    ["high", theme.severityHigh],
    ["medium", theme.severityMedium],
    ["low", theme.severityLow],
  ]);
  // Sonar's ratings, A to E, tell apart. B, derived from A's and C's (src/tui/providers/sonar/colors.ts), is read as a
  // letter and as a badge's background; the others are the statuses' and severities' colors, checked above.
  const ratings = (["A", "B", "C", "D", "E"] as const).map(
    rating => [rating, ratingColor(theme, rating)] as [string, string],
  );
  const ratingB = ratingColor(theme, "B");
  // As a letter on the background, and (the same ratio) as a badge's background under the background's color.
  ratio("rating B", ratingB, theme.background, TEXT);
  distinct("ratings", ratings);
  // Lanes side by side: each and the next two (on from the last to the first, as the columns go round).
  const lanes = theme.graphColors;
  lanes.forEach((lane, i) => {
    for (const step of [1, 2]) {
      const j = (i + step) % lanes.length;
      if (j === i) continue;
      const other = lanes[j] as string;
      const d = deltaE2000(lane, other);
      if (d < DISTINCT)
        problems.push(
          `lanes: lane ${i + 1} ${lane} and lane ${j + 1} ${other} differ by ${d.toFixed(1)}, need ${DISTINCT}`,
        );
    }
  });
  if (theme.graphColors.length < 6) problems.push(`lanes: ${theme.graphColors.length}, need at least 6`);
  return problems;
}
