/**
 * The Sonar view's columns: a commit's quality as badges (its gate's mark, then each software quality's open issues
 * and the hotspots to review, `Sec0 Rel16 Mnt80 Hot3`, each in its rating's color) and its last analysis, or that its scan
 * waits in Sonar's queue (queued) or Sonar runs it (running). Under the mouse a badge says its rating and its count in
 * words.
 */
import type { MouseEvent, Renderable } from "@opentui/core";
import { createEffect } from "solid-js";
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
import { cachedWidths } from "../graph-column-widths";
import type { ProviderGraphColumns } from "../module";
import { statusColor } from "../shared/status";
import { chipsWidth, providerTextColor, type StatusChip, StatusChips } from "../shared/status-chips";
import { ratingColor } from "./colors";

/**
 * Each badge's name: the software quality, or the hotspots, it counts. Three letters, so none reads as a Snyk
 * severity's (`H3` is Snyk's high).
 */
const LETTERS = { security: "Sec", reliability: "Rel", maintainability: "Mnt", hotspots: "Hot" } as const;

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

/** A row's badge texts: the gate's mark, then each name with its count (`Rel16`). */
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
  // The text under the mouse, while it is: its tooltip follows what it says (a scan Sonar starts on, a refresh), as the
  // label does. A plain variable: the mouse is no state to draw from.
  let hovered: Renderable | null = null;
  createEffect(() => {
    const content = tip();
    if (hovered) hoverTip(hovered, content);
  });
  return (
    <box flexShrink={0} width={props.width} overflow="hidden" flexDirection="row">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: hover only opens a tooltip. */}
      {/* biome-ignore lint/a11y/useKeyWithMouseEvents: the keyboard reaches the same in the details. */}
      <text
        fg={
          running() && !props.dimmed ? statusColor(t(), "running") : providerTextColor(t(), props.active, props.dimmed)
        }
        wrapMode="none"
        truncate
        onMouseOver={(event: MouseEvent) => {
          hovered = event.target;
          hoverTip(event.target, tip());
        }}
        onMouseOut={() => {
          hovered = null;
          hoverTip(null);
        }}
      >
        {label()}
      </text>
    </box>
  );
}

export function SonarColumnHeaders(props: Readonly<{ first: number; second: number; color: string }>) {
  return (
    <>
      <box flexShrink={0} width={props.first} paddingRight={2}>
        <text wrapMode="none" truncate fg={props.color}>
          <strong>Quality</strong>
        </text>
      </box>
      <box flexShrink={0} width={props.second}>
        <text wrapMode="none" truncate fg={props.color}>
          <strong>Last analysis</strong>
        </text>
      </box>
    </>
  );
}

export function sonarGraphColumns(sonar: {
  getCommitData: (sha: string) => SonarCommitData | null;
  projectCount?: () => number;
}): ProviderGraphColumns {
  return {
    widths: cachedWidths(badges => ({ first: qualityColumnWidth(badges.values()), second: DATE_COL_WIDTH })),
    Headers: SonarColumnHeaders,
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
