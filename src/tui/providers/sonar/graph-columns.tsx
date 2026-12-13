/**
 * The Sonar view's columns: a commit's quality as badges (its gate's mark, then each software quality's open issues
 * and the hotspots to review, `S0 R16 M80 H3`, each in its rating's color) and its last analysis, or that its scan
 * waits in Sonar's queue (queued) or Sonar runs it (running). Under the mouse a badge says its rating and its count in
 * words.
 */
import type { MouseEvent, Renderable } from "@opentui/core";
import { createEffect, createSignal } from "solid-js";
import type { GraphBadge } from "../../../core/provider-model";
import { hasSeveralProjects, shownAnalysis, sonarRunName } from "../../../core/sonar/commit-data";
import { SONAR_ID } from "../../../core/sonar/id";
import {
  SONAR_RATING_KINDS,
  type SonarAnalysis,
  type SonarCommitData,
  type SonarQueuedScan,
  type SonarRating,
  type SonarRatingKind,
} from "../../../core/sonar/types";
import { useHoverTip } from "../../components/hover-tip";
import { DATE_COL_WIDTH, UNCOMMITTED_PLACEHOLDER } from "../../constants";
import type { Theme } from "../../context/theme";
import { useT } from "../../hooks/use-t";
import { formatDateTime, formatRelativeDate } from "../../utils/date";
import { statusColor } from "../../utils/status-color";
import { truncateCells } from "../../utils/terminal-text";
import { cachedWidths } from "../graph-column-widths";
import type { OverviewPart, ProviderGraphColumns } from "../module";
import { providerTextColor, type StatusChip, StatusChips, twoColumnHeaders } from "../shared/status-chips";
import { chipsWidth } from "../status-counts";
import { ratingColor } from "./colors";

/** Each badge's letter: the software quality, or the hotspots, it counts. Its tooltip names it in words. */
const LETTERS = { security: "S", reliability: "R", maintainability: "M", hotspots: "H" } as const;

/** What a count counts, in words: `16 open issues`, `3 to review`. */
const countWords = (kind: SonarRatingKind, count: number) =>
  kind === "hotspots" ? `${count} to review` : `${count} open ${count === 1 ? "issue" : "issues"}`;

/** How a count moved since the branch's analysis before: `2 more than before`; nothing when it didn't, or unknown. */
const moved = (now: number | undefined, before: number | undefined) => {
  if (now === undefined || before === undefined || now === before) return null;
  return now > before ? `${now - before} more than before` : `${before - now} fewer than before`;
};

/**
 * A badge's line in its tooltip: its rating, its count and how that moved (`rated C · 11 open issues · 2 more than
 * before`).
 */
export function ratingDetail(analysis: SonarAnalysis, kind: SonarRatingKind): string {
  const rating = analysis.measures.ratings[kind];
  const count = analysis.measures.issues[kind];
  return [
    rating ? `rated ${rating}` : "not rated",
    count === undefined ? null : countWords(kind, count),
    moved(count, analysis.previous?.issues[kind]),
  ]
    .filter(part => part !== null)
    .join(" · ");
}

/** The gate's line in its tooltip: how it ended, of how many conditions. Which ones failed is in its tab. */
export function gateDetail(analysis: SonarAnalysis): string {
  const total = analysis.conditions.length;
  const failed = analysis.conditions.filter(condition => !condition.passed).length;
  const conditions = total === 1 ? "condition" : "conditions";
  if (analysis.gate === "none") return "no quality gate";
  if (analysis.gate === "passed") return total > 0 ? `passed · ${total} ${conditions} met` : "passed";
  return total > 0 ? `failed · ${failed} of ${total} ${conditions}` : "failed";
}

/** A row's badge texts: the gate's mark, then each letter with its count (`R16`). */
export function qualityTexts(counts: Readonly<Record<string, number>> | undefined): string[] {
  return ["✓", ...SONAR_RATING_KINDS.map(kind => `${LETTERS[kind]}${counts?.[kind] ?? ""}`)];
}

/** The column: as wide as the widest row's badges (one count at least), and its padding. */
export function qualityColumnWidth(badges: Iterable<GraphBadge>): number {
  let width = chipsWidth(qualityTexts({ security: 0, reliability: 0, maintainability: 0, hotspots: 0 }));
  for (const badge of badges) width = Math.max(width, chipsWidth(qualityTexts(badge.counts)));
  return width + 2;
}

/** How much each rating matters where the chips don't all fit: E most. */
const RATING_WEIGHT: Readonly<Record<SonarRating, number>> = { A: 1, B: 2, C: 3, D: 4, E: 5 };

/** The badges' names in their tooltips. */
const BADGE_NAMES: Record<SonarRatingKind, string> = {
  security: "Security",
  reliability: "Reliability",
  maintainability: "Maintainability",
  hotspots: "Security hotspots",
};

/**
 * The gate's badge, then each software quality's (and the hotspots'): its letter and how many it has open, in its
 * rating's color. Under the mouse, the rating and the count in words.
 */
export function qualityChips(theme: Theme, analysis: SonarAnalysis): StatusChip[] {
  const gate: StatusChip = {
    text: analysis.gate === "failed" ? "✗" : analysis.gate === "passed" ? "✓" : "·",
    fg: analysis.gate === "none" ? theme.foregroundMuted : theme.background,
    bg:
      analysis.gate === "failed"
        ? theme.error
        : analysis.gate === "passed"
          ? theme.success
          : theme.backgroundElementActive,
    tip: "Gate",
    detail: gateDetail(analysis),
    // A failed gate matters most. A passed one goes into the `+N` after the A ratings beside it.
    weight: analysis.gate === "failed" ? 6 : analysis.gate === "passed" ? 1 : 0,
  };
  return [
    gate,
    ...SONAR_RATING_KINDS.map(kind => {
      const rating = analysis.measures.ratings[kind];
      const count = analysis.measures.issues[kind];
      return {
        text: `${LETTERS[kind]}${count ?? ""}`,
        fg: rating ? theme.background : theme.foregroundMuted,
        bg: rating ? ratingColor(theme, rating) : theme.backgroundElementActive,
        tip: BADGE_NAMES[kind],
        detail: ratingDetail(analysis, kind),
        // Nothing open goes into the `+N` first, then the best ratings: E matters most.
        weight: !rating || !count ? 0 : RATING_WEIGHT[rating],
      };
    }),
  ];
}

export function SonarQualityColumn(
  props: Readonly<{
    data: SonarCommitData | null;
    dimmed: boolean;
    width: number;
    opens?: () => string | undefined;
  }>,
) {
  const t = useT();
  const analysis = () => shownAnalysis(props.data);
  return (
    <StatusChips
      chips={analysis() ? qualityChips(t(), analysis() as SonarAnalysis) : []}
      opens={props.opens}
      width={props.width}
      paddingRight={2}
      dimmed={props.dimmed}
    />
  );
}

/**
 * The Last analysis column's tooltip: each scan waiting in the queue on its own line (two pushes before Sonar caught
 * up, a build run again), named by its branch (its project in front with several projects; one alone only then),
 * then when the commit was last analysed. Null without either.
 */
export function analysedTip(
  data: SonarCommitData | null,
  date: (iso: string) => string,
  projectCount = 0,
): string | null {
  const scans = data?.queued ?? [];
  const shown = shownAnalysis(data);
  const last = shown ? [`Last analysed ${date(shown.date)}`] : [];
  const state = (scan: SonarQueuedScan) =>
    scan.startedAt === null ? `queued since ${date(scan.submittedAt)}` : `running since ${date(scan.startedAt)}`;
  const several = hasSeveralProjects(data, projectCount);
  const one = scans[0];
  if (scans.length === 1 && one) {
    // With several projects, which one's (`api · main queued since …`, its name as written); else `Queued since …`.
    const words = state(one);
    const line = several ? `${sonarRunName(one, true)} ${words}` : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
    return [line, ...last].join("\n");
  }
  if (scans.length > 1)
    return [
      `${scans.length} scans in Sonar's queue`,
      ...scans.map(scan => `${sonarRunName(scan, several)} ${state(scan)}`),
      ...last,
    ].join("\n");
  return shown ? date(shown.date) : null;
}

/**
 * When the commit was last analysed, its full date under the mouse; `queued` while its scan waits in Sonar's queue
 * (muted, as a date), `running` while Sonar processes it (in the running color, as a CI run's).
 */
export function SonarAnalysedColumn(
  props: Readonly<{
    data: SonarCommitData | null;
    active: boolean;
    dimmed: boolean;
    width: number;
    projectCount?: number;
  }>,
) {
  const t = useT();
  const hoverTip = useHoverTip();
  const analysis = () => shownAnalysis(props.data);
  const scans = () => props.data?.queued ?? [];
  const running = () => scans().some(scan => scan.startedAt !== null);
  // A scan in Sonar's queue comes first, also for a commit analysed before (scanned again): its result is still to
  // come.
  const label = () => {
    if (running()) return "running";
    if (scans().length > 0) return "queued";
    const shown = analysis();
    return shown ? formatRelativeDate(shown.date) : UNCOMMITTED_PLACEHOLDER;
  };
  const tip = () => {
    const text = analysedTip(props.data, formatDateTime, props.projectCount);
    return text ? { text } : null;
  };
  // Track hover reactively so unhovered rows never run analysedTip() or format dates on data updates.
  const [hovered, setHovered] = createSignal<Renderable | null>(null);
  createEffect(() => {
    const target = hovered();
    if (target) hoverTip(target, tip());
  });
  return (
    <box flexShrink={0} width={props.width} overflow="hidden" flexDirection="row">
      <text
        fg={
          running() && !props.dimmed ? statusColor(t(), "running") : providerTextColor(t(), props.active, props.dimmed)
        }
        wrapMode="none"
        onMouseOver={(event: MouseEvent) => {
          setHovered(event.target);
        }}
        onMouseOut={() => {
          setHovered(null);
          hoverTip(null);
        }}
      >
        {truncateCells(label(), props.width)}
      </text>
    </box>
  );
}

export const SonarColumnHeaders = twoColumnHeaders("Quality", "Last analysis");

/**
 * Sonar's line in a node's tooltip: the gate, each software quality rated worse than A by its name and rating
 * (`Reliability C`), then when it was analysed, or that its scan waits in Sonar's queue or runs.
 */
export function sonarOverview(data: SonarCommitData | null, theme: Theme): OverviewPart[] {
  const analysis = shownAnalysis(data);
  const scans = data?.queued ?? [];
  const waiting = scans.some(scan => scan.startedAt !== null) ? "running" : scans.length > 0 ? "queued" : null;
  if (!analysis) return [{ text: waiting ?? "not analysed" }];
  const [gate, ...qualities] = qualityChips(theme, analysis);
  const gateMark: OverviewPart[] =
    analysis.gate === "none" || !gate
      ? []
      : [{ name: `${gate.text} gate ${analysis.gate}`, color: gate.bg, fg: gate.fg }];
  const rated = SONAR_RATING_KINDS.flatMap((kind, index) => {
    const rating = analysis.measures.ratings[kind];
    const chip = qualities[index];
    return rating && rating !== "A" && chip
      ? [{ name: `${BADGE_NAMES[kind]} ${rating}`, color: chip.bg, fg: chip.fg }]
      : [];
  });
  return [...gateMark, ...rated, { text: waiting ?? formatRelativeDate(analysis.date) }];
}

export function sonarGraphColumns(sonar: {
  getCommitData: (sha: string) => SonarCommitData | null;
  projectCount?: () => number;
}): ProviderGraphColumns {
  return {
    widths: cachedWidths(badges => ({ first: qualityColumnWidth(badges.values()), second: DATE_COL_WIDTH })),
    Headers: SonarColumnHeaders,
    overview: (sha, _badge, theme) => sonarOverview(sonar.getCommitData(sha), theme),
    // A click on an analysed commit's badges opens the Quality tab; the date only selects the row.
    opens: sha => [(sonar.getCommitData(sha)?.analyses.length ?? 0) > 0 ? SONAR_ID : undefined, undefined],
    Cells: props => (
      <>
        <SonarQualityColumn
          data={sonar.getCommitData(props.sha)}
          opens={() => props.opens()[0]}
          dimmed={props.dimmed}
          width={props.widths.first}
        />
        <SonarAnalysedColumn
          data={sonar.getCommitData(props.sha)}
          active={props.active}
          dimmed={props.dimmed}
          width={props.widths.second}
          projectCount={sonar.projectCount?.()}
        />
      </>
    ),
  };
}
