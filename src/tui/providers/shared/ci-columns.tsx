import type { MouseEvent } from "@opentui/core";
import type { GraphBadge } from "../../../core/provider-model";
import { useHoverTip } from "../../components/hover-tip";
import { UNCOMMITTED_PLACEHOLDER } from "../../constants";
import { useT } from "../../hooks/use-t";
import { formatDateTime, formatRelativeDate } from "../../utils/date";
import { cachedWidths, chipColumnWidths, ciBadgeCounts } from "../graph-column-widths";
import type { ProviderGraphColumns } from "../module";
import { statusColor } from "./status";
import {
  type ChipWords,
  hasStatusCounts,
  providerTextColor,
  StatusChips,
  statusCountChips,
  twoColumnHeaders,
} from "./status-chips";

const runWords = (cancelled: "cancelled" | "aborted"): ChipWords => ({
  fail: "failed",
  running: "running",
  neutral: `${cancelled} or skipped`,
  pass: "passed",
});

interface ActionsColumnProps {
  badge: GraphBadge | undefined;
  words?: ChipWords;
  opens?: () => string | undefined;
  active: boolean;
  dimmed: boolean;
  width: number;
}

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
    running() && !props.dimmed ? statusColor(t(), "running") : providerTextColor(t(), props.active, props.dimmed);
  return (
    <box flexShrink={0} width={props.width} overflow="hidden">
      <text
        fg={fg()}
        wrapMode="none"
        truncate
        onMouseOver={(event: MouseEvent) =>
          hoverTip(event.target, props.badge?.latestRunAt ? { text: formatDateTime(props.badge.latestRunAt) } : null)
        }
        onMouseOut={() => hoverTip(null)}
      >
        {label()}
      </text>
    </box>
  );
}

export const ActionsColumnHeaders = twoColumnHeaders("Status", "Last run");

export function ciGraphColumns(cancelled: "cancelled" | "aborted", runsTab?: string): ProviderGraphColumns {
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

export const CI_GRAPH_COLUMNS: ProviderGraphColumns = ciGraphColumns("cancelled");
