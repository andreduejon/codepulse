/**
 * CI graph columns (GitHub Actions and Jenkins, and a provider without columns of its own).
 *
 * In a CI view these replace the Author and Date columns:
 *
 *   Column 1 (Status): run-count chips — fail, running, neutral (cancelled, skipped, unknown), pass. Zero counts are
 *     skipped. The column grows to fit the widest chips (see `graphColumnWidths`).
 *   Column 2 (Last run): relative time of the latest run, or `running` in the running colour.
 */

import type { MouseEvent } from "@opentui/core";
import type { GraphBadge } from "../../../core/provider-model";
import { useHoverTip } from "../../components/hover-tip";
import { UNCOMMITTED_PLACEHOLDER } from "../../constants";
import type { Theme } from "../../context/theme";
import { useT } from "../../hooks/use-t";
import { formatDateTime, formatRelativeDate } from "../../utils/date";
import { statusColor } from "../../utils/status-color";
import { truncateCells } from "../../utils/terminal-text";
import { cachedWidths, chipColumnWidths, ciBadgeCounts } from "../graph-column-widths";
import type { OverviewPart, ProviderGraphColumns } from "../module";
import { type ChipWords, hasStatusCounts } from "../status-counts";
import { chipParts, providerTextColor, StatusChips, statusCountChips, twoColumnHeaders } from "./status-chips";

/**
 * What a CI run count counts, as its run tree's legend names them: a stopped run is GitHub's cancelled, Jenkins's
 * aborted.
 */
const runWords = (cancelled: "cancelled" | "aborted"): ChipWords => ({
  fail: "failed",
  running: "running",
  neutral: `${cancelled} or skipped`,
  pass: "passed",
});

interface ActionsColumnProps {
  badge: GraphBadge | undefined;
  /** What each count means, in words, for the tooltip. */
  words?: ChipWords;
  /** The runs tab a click on the counts opens: they show it under the mouse, and their tooltip names it. */
  opens?: () => string | undefined;
  active: boolean;
  dimmed: boolean;
  width: number;
}

/** Coloured run-count chips in the author column. */
export function ActionsCountsColumn(props: Readonly<ActionsColumnProps>) {
  const t = useT();
  return (
    <StatusChips
      chips={statusCountChips(t(), ciBadgeCounts(props.badge), props.words ?? runWords("cancelled"))}
      width={props.width}
      paddingRight={2}
      dimmed={props.dimmed}
      opens={props.opens}
    />
  );
}

/** The latest run's relative time (or `running`, `queued`) in the date column. */
export function ActionsDateColumn(props: Readonly<ActionsColumnProps>) {
  const t = useT();
  const hoverTip = useHoverTip();
  const running = () => props.badge?.latestStatus === "running";
  const queued = () => props.badge?.latestStatus === "queued";
  const label = () => {
    const b = props.badge;
    if (!b?.latestRunAt) return UNCOMMITTED_PLACEHOLDER;
    return running() ? "running" : queued() ? "queued" : formatRelativeDate(b.latestRunAt);
  };
  const fg = () =>
    running() && !props.dimmed
      ? statusColor(t(), "running")
      : providerTextColor(t(), props.active, props.dimmed, !props.badge?.latestRunAt);
  return (
    <box flexShrink={0} width={props.width} overflow="hidden">
      <text
        fg={fg()}
        wrapMode="none"
        onMouseOver={(event: MouseEvent) =>
          hoverTip(event.target, props.badge?.latestRunAt ? { text: formatDateTime(props.badge.latestRunAt) } : null)
        }
        onMouseOut={() => hoverTip(null)}
      >
        {truncateCells(label(), props.width)}
      </text>
    </box>
  );
}

/** Column headers for CI views (replace Author / Date). */
export const ActionsColumnHeaders = twoColumnHeaders("Status", "Last run");

/**
 * A CI provider's line in a node's tooltip, as its columns show the commit: its runs' counts, then when the latest ran,
 * or `running` in the running colour, or `queued`.
 */
export function ciOverview(badge: GraphBadge | undefined, theme: Theme, words: ChipWords): OverviewPart[] {
  const chips = statusCountChips(theme, ciBadgeCounts(badge), words);
  if (!badge?.latestRunAt && chips.length === 0) return [{ text: "no runs" }];
  const last: OverviewPart[] = !badge?.latestRunAt
    ? []
    : badge.latestStatus === "running"
      ? [{ text: "running", color: statusColor(theme, "running") }]
      : [{ text: badge.latestStatus === "queued" ? "queued" : formatRelativeDate(badge.latestRunAt) }];
  return [...chipParts(chips), ...last];
}

/**
 * A CI provider's columns: its runs' counts and its last run, a stopped run named as its legend does. With its runs
 * tab, a click on a commit's counts opens it (on a commit with no runs it only selects the row). `known` says whether
 * it has asked about a commit: one it hasn't (past the fetch size) reads `not fetched` in the overview, not `no runs`.
 */
export function ciGraphColumns(
  cancelled: "cancelled" | "aborted",
  runsTab?: string,
  known?: (sha: string) => boolean,
): ProviderGraphColumns {
  const words = runWords(cancelled);
  return {
    ...(runsTab
      ? {
          opens: (_sha: string, badge: GraphBadge | undefined) =>
            [hasStatusCounts(ciBadgeCounts(badge)) ? runsTab : undefined, undefined] as const,
        }
      : {}),
    widths: cachedWidths(badges => chipColumnWidths(badges, ciBadgeCounts)),
    Headers: ActionsColumnHeaders,
    overview: (sha, badge, theme) =>
      !badge && known?.(sha) === false ? [{ text: "not fetched" }] : ciOverview(badge, theme, words),
    Cells: props => (
      <>
        <ActionsCountsColumn
          badge={props.badge}
          words={words}
          opens={() => props.opens()[0]}
          active={props.active}
          dimmed={props.dimmed}
          width={props.widths.first}
        />
        <ActionsDateColumn
          badge={props.badge}
          active={props.active}
          dimmed={props.dimmed}
          width={props.widths.second}
        />
      </>
    ),
  };
}

/** GitHub's columns, and a CI provider's without columns of its own. */
export const CI_GRAPH_COLUMNS: ProviderGraphColumns = ciGraphColumns("cancelled");
