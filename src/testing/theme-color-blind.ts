/**
 * What must look different still does with colour blindness: the pairs the themes' test tells apart in normal vision
 * (src/testing/theme-palette.ts), seen as each kind of colour blindness sees it (Machado et al. 2009, at its fullest).
 * About one man in twelve sees red and green weakly (protan, deutan), far fewer blue and yellow (tritan). No setting
 * turns this on: every predefined theme passes it.
 *
 * - The statuses, the severities and a diff's added and removed text carry what happened: CIEDE2000 at least 10 apart,
 *   as in normal vision.
 * - The providers' badges say their name, and the graph's lanes their place: at least 5 apart, so two side by side
 *   still read as two.
 * - Blue-weak sight (tritan) needs half of each: it is rare, about one in ten thousand.
 *
 * Where a pair falls short, a fix is suggested: the colour of the pair whose smallest change (CIEDE2000 from what it
 * is) keeps it apart from the rest of its group, in normal vision and in each colour blindness, and leaves the theme
 * passing the themes' test. The change moves its lightness, changes its chroma or turns its hue a little (a warning
 * stays yellow), in OKLCH.
 */
import type { Theme } from "../tui/context/theme";
import { COLOR_BLINDNESS, type ColorBlindness, deltaE2000, fromOklch, simulate, toOklch } from "./color-metrics";
import { paletteProblems } from "./theme-palette";

/** Apart in normal vision, as the themes' test asks. */
const DISTINCT = 10;
/** Apart with colour blindness, where the colour alone says what it means. */
const MEANING = 10;
/** Apart with colour blindness, where a name or a place says it too. */
const NAMED = 5;

/** Where a colour is in a theme: a key, or a lane. */
type Slot = keyof Theme | number;

/** Colours that must look different, and how far apart. */
interface Group {
  name: string;
  colors: { name: string; slot: Slot }[];
  min: number;
  /** How far a fix may turn a colour's hue, in degrees: a warning stays yellow, a failure red. */
  hue: number;
  /** Only neighbours must differ (the graph's lanes: each and the next two), not every pair. */
  neighbours?: number;
}

const GROUPS = (theme: Theme): Group[] => [
  {
    name: "statuses",
    min: MEANING,
    hue: 15,
    colors: [
      { name: "failed", slot: "error" },
      { name: "warning", slot: "warning" },
      { name: "passed", slot: "success" },
      { name: "running", slot: "info" },
    ],
  },
  {
    // A selected row's text is the accent: a warning on it (a stale scan's age, a partial scan's `?`) must still show.
    name: "the selected row",
    min: MEANING,
    hue: 15,
    colors: [
      { name: "its text", slot: "accent" },
      { name: "a warning", slot: "warning" },
    ],
  },
  {
    name: "severities",
    min: MEANING,
    hue: 15,
    colors: [
      { name: "critical", slot: "severityCritical" },
      { name: "high", slot: "severityHigh" },
      { name: "medium", slot: "severityMedium" },
      { name: "low", slot: "severityLow" },
    ],
  },
  {
    name: "diff",
    min: MEANING,
    hue: 15,
    colors: [
      { name: "added", slot: "diffAdded" },
      { name: "removed", slot: "diffRemoved" },
    ],
  },
  {
    name: "providers",
    min: NAMED,
    hue: 40,
    colors: [
      { name: "Git", slot: "gitBg" },
      { name: "Dashboard", slot: "dashboardBg" },
      { name: "GitHub", slot: "githubActionsBg" },
      { name: "Jenkins", slot: "jenkinsBg" },
      { name: "OpenShift", slot: "openShiftBg" },
      { name: "Snyk", slot: "snykBg" },
      { name: "Sonar", slot: "sonarBg" },
    ],
  },
  {
    name: "lanes",
    min: NAMED,
    hue: 40,
    colors: theme.graphColors.map((_, i) => ({ name: `lane ${i + 1}`, slot: i })),
    neighbours: 2,
  },
];

const read = (theme: Theme, slot: Slot): string =>
  typeof slot === "number" ? (theme.graphColors[slot] as string) : (theme[slot] as string);
/** Where a colour only reuses one of its theme's: a provider's badge and the graph's lanes. */
const ON_THEIR_OWN = new Set<string>([
  "dashboardBg",
  "githubActionsBg",
  "jenkinsBg",
  "openShiftBg",
  "snykBg",
  "sonarBg",
]);
/**
 * The theme with one colour changed. A colour with several jobs (a critical severity is the failed status, the Git
 * badge the accent) changes in each, so they stay one. A badge or a lane only reusing it changes alone.
 */
const withColor = (theme: Theme, slot: Slot, color: string): Theme => {
  if (typeof slot === "number")
    return { ...theme, graphColors: theme.graphColors.map((lane, i) => (i === slot ? color : lane)) };
  if (ON_THEIR_OWN.has(slot)) return { ...theme, [slot]: color };
  const old = read(theme, slot).toLowerCase();
  return Object.fromEntries(
    Object.entries(theme).map(([key, value]) => [
      key,
      typeof value === "string" && key !== "name" && !ON_THEIR_OWN.has(key) && value.toLowerCase() === old
        ? color
        : value,
    ]),
  ) as unknown as Theme;
};

/** The pairs of a group that must differ, as indexes. */
function pairs(group: Group): [number, number][] {
  const n = group.colors.length;
  const all: [number, number][] = [];
  for (let i = 0; i < n; i++)
    if (group.neighbours === undefined) for (let j = i + 1; j < n; j++) all.push([i, j]);
    else
      for (let step = 1; step <= group.neighbours; step++) {
        const j = (i + step) % n;
        if (j !== i) all.push([i, j]);
      }
  return all;
}

/**
 * How much of a limit each colour blindness needs: blue-weak sight (tritan) is rare, about one in ten thousand against
 * one man in twelve for red and green, so it needs half.
 */
const SHARE: Record<ColorBlindness, number> = { protanopia: 1, deuteranopia: 1, tritanopia: 0.5 };

/**
 * How far apart two colours are as each colour blindness sees them, against its share of the limit: `score` is the
 * worst of them as a whole limit's worth (10 for blue-weak sight's 5), `d` and `kind` say whose and by how much.
 */
function blindGap(a: string, b: string): { score: number; d: number; kind: ColorBlindness } {
  let worst = { score: Number.POSITIVE_INFINITY, d: 0, kind: "protanopia" as ColorBlindness };
  for (const kind of COLOR_BLINDNESS) {
    const d = deltaE2000(simulate(a, kind), simulate(b, kind));
    if (d / SHARE[kind] < worst.score) worst = { score: d / SHARE[kind], d, kind };
  }
  return worst;
}

/** A pair of a group too close with colour blindness. */
interface Finding {
  group: Group;
  i: number;
  j: number;
  score: number;
  d: number;
  kind: ColorBlindness;
}

function findings(theme: Theme): Finding[] {
  return GROUPS(theme).flatMap(group =>
    pairs(group)
      .map(([i, j]) => ({
        group,
        i,
        j,
        ...blindGap(
          read(theme, (group.colors[i] as Group["colors"][0]).slot),
          read(theme, (group.colors[j] as Group["colors"][0]).slot),
        ),
      }))
      .filter(pair => pair.score < group.min),
  );
}

/** Colours near `color`, nearest first: its lightness moved, its chroma changed, its hue turned at most `hue`. */
function near(color: string, hue: number): { color: string; cost: number }[] {
  const [L, C, h] = toOklch(color);
  const found: { color: string; cost: number }[] = [];
  for (let dl = -0.4; dl <= 0.4001; dl += 0.01)
    for (let dh = -hue; dh <= hue; dh += 5)
      for (const scale of [1, 0.9, 0.8, 1.1, 1.2]) {
        const candidate = fromOklch([Math.min(1, Math.max(0, L + dl)), C * scale, (h + dh + 360) % 360]);
        if (candidate) found.push({ color: candidate, cost: deltaE2000(color, candidate) });
      }
  return found.sort((a, b) => a.cost - b.cost);
}

/** Apart enough, in normal vision and with colour blindness, for `group`. */
const apart = (group: Group, a: string, b: string) => deltaE2000(a, b) >= DISTINCT && blindGap(a, b).score >= group.min;

const findingKey = (f: Finding) => `${f.group.name}:${f.i}:${f.j}`;
/** The theme as changed still passes the themes' test and fails no pair that passed before. */
function keeps(before: Theme, after: Theme): boolean {
  if (paletteProblems(after).length > 0) return false;
  const failing = new Set(findings(before).map(findingKey));
  return findings(after).every(f => failing.has(findingKey(f)));
}

/**
 * New colours for some of `group`'s colours at once (red, orange and yellow apart only when all three move a little):
 * the least change in all that keeps every pair of the group apart and the theme as `keeps` asks.
 */
function jointFix(theme: Theme, group: Group, members: readonly number[]): { at: number; color: string }[] | null {
  const slotOf = (at: number) => (group.colors[at] as Group["colors"][0]).slot;
  const differ = new Set(pairs(group).map(([i, j]) => `${Math.min(i, j)}:${Math.max(i, j)}`));
  const mustDiffer = (a: number, b: number) => differ.has(`${Math.min(a, b)}:${Math.max(a, b)}`);
  const fixedOnes = group.colors.map((_, at) => at).filter(at => !members.includes(at));
  const lists = members.map(at =>
    near(read(theme, slotOf(at)), group.hue)
      .filter(c =>
        fixedOnes.every(other => !mustDiffer(at, other) || apart(group, c.color, read(theme, slotOf(other)))),
      )
      .slice(0, 150),
  );
  let best: { picks: string[]; cost: number } | null = null;
  const search = (depth: number, picks: string[], cost: number) => {
    if (best && cost >= best.cost) return;
    if (depth === members.length) {
      let after = theme;
      members.forEach((at, i) => {
        after = withColor(after, slotOf(at), picks[i] as string);
      });
      if (keeps(theme, after)) best = { picks: [...picks], cost };
      return;
    }
    for (const candidate of lists[depth] as { color: string; cost: number }[]) {
      if (best && cost + candidate.cost >= best.cost) break;
      const at = members[depth] as number;
      const ok = picks.every(
        (picked, i) => !mustDiffer(at, members[i] as number) || apart(group, candidate.color, picked),
      );
      if (ok) search(depth + 1, [...picks, candidate.color], cost + candidate.cost);
    }
  };
  search(0, [], 0);
  const found = best as { picks: string[]; cost: number } | null;
  return found && members.map((at, i) => ({ at, color: found.picks[i] as string }));
}

/**
 * A colour for `group`'s `at`: the nearest to what it is that keeps it apart from the rest of its group, in normal
 * vision and with colour blindness, and the theme as `keeps` asks.
 */
function nearestFix(theme: Theme, group: Group, at: number): { color: string; cost: number } | null {
  const slot = (group.colors[at] as Group["colors"][0]).slot;
  const others = pairs(group)
    .filter(([i, j]) => i === at || j === at)
    .map(([i, j]) => read(theme, (group.colors[i === at ? j : i] as Group["colors"][0]).slot));
  for (const candidate of near(read(theme, slot), group.hue))
    if (
      others.every(other => apart(group, candidate.color, other)) &&
      keeps(theme, withColor(theme, slot, candidate.color))
    )
      return candidate;
  return null;
}

/** The colour of a failing pair to change: the one whose fix changes it least. */
function fixFor(theme: Theme, finding: Finding): { at: number; color: string } | null {
  let best: { at: number; color: string; cost: number } | null = null;
  for (const at of [finding.i, finding.j]) {
    const fix = nearestFix(theme, finding.group, at);
    if (fix && (!best || fix.cost < best.cost)) best = { at, ...fix };
  }
  return best && { at: best.at, color: best.color };
}

/** How many pairs are too close with colour blindness: what a search for a theme's colours checks, without fixes. */
export const colorBlindFailures = (theme: Theme): number => findings(theme).length;

/** A pair too close with colour blindness, in words: the group, the pair, how far apart, for whom, and a fix. */
export function colorBlindProblems(theme: Theme): string[] {
  const all = findings(theme);
  return all.map(finding => {
    const { group, i, j, d, kind } = finding;
    const [a, b] = [group.colors[i], group.colors[j]] as [Group["colors"][0], Group["colors"][0]];
    const fix = fixFor(theme, finding);
    const fixed = fix && (group.colors[fix.at] as Group["colors"][0]);
    return (
      `${group.name}: ${a.name} ${read(theme, a.slot)} and ${b.name} ${read(theme, b.slot)} differ by ${d.toFixed(1)} ` +
      `with ${kind}, need ${group.min * SHARE[kind]}. ` +
      (fix && fixed ? `Fix: ${fixed.name} ${read(theme, fixed.slot)} → ${fix.color}` : "No fix nearby")
    );
  });
}

/**
 * The theme with each failing pair fixed in turn, each fix checked against what the earlier ones changed: what
 * `scripts/theme-colors.ts` suggests for a theme. The pairs it could not fix stay as they are.
 */
export function fixColorBlind(theme: Theme): { theme: Theme; changes: { slot: Slot; from: string; to: string }[] } {
  let fixed = theme;
  const changes: { slot: Slot; from: string; to: string }[] = [];
  const unfixable = new Set<string>();
  for (let round = 0; round < 100; round++) {
    const all = findings(fixed);
    const key = (f: Finding) => `${f.group.name}:${f.i}:${f.j}`;
    const next = all.find(f => !unfixable.has(key(f)));
    if (!next) break;
    const single = fixFor(fixed, next);
    // None alone: the pair together, then with each other colour of its group.
    const thirds = next.group.colors.map((_, at) => at).filter(at => at !== next.i && at !== next.j);
    const moves =
      (single && [single]) ??
      jointFix(fixed, next.group, [next.i, next.j]) ??
      thirds.reduce<{ at: number; color: string }[] | null>(
        (found, third) => found ?? jointFix(fixed, next.group, [next.i, next.j, third]),
        null,
      );
    if (!moves) {
      unfixable.add(key(next));
      continue;
    }
    for (const move of moves) {
      const slot = (next.group.colors[move.at] as Group["colors"][0]).slot;
      if (read(fixed, slot) === move.color) continue;
      changes.push({ slot, from: read(fixed, slot), to: move.color });
      fixed = withColor(fixed, slot, move.color);
    }
  }
  return { theme: fixed, changes };
}
