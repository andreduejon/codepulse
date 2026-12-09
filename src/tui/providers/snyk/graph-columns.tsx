import type { MouseEvent } from "@opentui/core";
import type { GraphBadge } from "../../../core/provider-model";
import { SNYK_ID } from "../../../core/snyk/id";
import { isStaleSnykScan } from "../../../core/snyk/stale-scans";
import type { SnykScanResult, SnykSeverity } from "../../../core/snyk/types";
import { type HoverTipContent, useHoverTip } from "../../components/hover-tip";
import { DATE_COL_WIDTH, UNCOMMITTED_PLACEHOLDER } from "../../constants";
import type { Theme } from "../../context/theme";
import { useT } from "../../hooks/use-t";
import { BUSY } from "../../utils/busy-text";
import { clockNow } from "../../utils/clock";
import { formatDateTime, formatRelativeDate } from "../../utils/date";
import { severityColor } from "../../utils/severity";
import { cachedWidths } from "../graph-column-widths";
import type { ProviderGraphColumns } from "../module";
import { providerTextColor, type StatusChip, StatusChips } from "../shared/status-chips";

export interface SnykGraphColumnProps {
  /** Exact scan for the row's commit, or null when that commit has not been scanned. */
  scan: SnykScanResult | null;
  active: boolean;
  dimmed: boolean;
  width: number;
  /** The tab a click on the counts opens (the columns' `opens`). */
  opens?: () => string | undefined;
  /** A scan older than this many days shows its age in the warning colour (Menu → Providers → Snyk). */
  staleAfterDays?: number;
  now?: () => number;
}

/**
 * What a scan's time says under the mouse: when it ran, as other times do. A stale one's date is in the warning colour,
 * as on its row, and after a blank line it says its counts may be out of date. Also the Dashboard's, for a scan event.
 */
export function snykScanTimeTip(scannedAt: string | number, stale: boolean): HoverTipContent {
  const when = formatDateTime(scannedAt);
  if (!stale) return { text: when };
  return {
    text: `${when}\n\nNew vulnerabilities may have been published since last scan. Rescan commit.`,
    marked: { part: when, color: theme => theme.warning },
  };
}

const SEVERITIES: { severity: SnykSeverity; label: string }[] = [
  { severity: "critical", label: "C" },
  { severity: "high", label: "H" },
  { severity: "medium", label: "M" },
  { severity: "low", label: "L" },
];

/** The date column's width, like CI's Last run: fits absolute dates with the partial marker (`16. Jun 12:30 ?`). */
/** How much each severity matters where the chips don't all fit: critical most. */
const SEVERITY_WEIGHT: Readonly<Record<SnykSeverity, number>> = { critical: 4, high: 3, medium: 2, low: 1 };

export const LAST_SCAN_COL_WIDTH = DATE_COL_WIDTH;
/** Four ` C0 ` chips (16) + three `gap={1}` (3) + padding before the date (2). */
const SEVERITY_CHIPS_WIDTH = 21;

export function severityColumnWidth(badges: Iterable<GraphBadge>): number {
  let width = SEVERITY_CHIPS_WIDTH;
  for (const badge of badges) {
    const counts = badge.severityCounts;
    if (!counts) continue;
    const extraDigits =
      String(counts.critical).length +
      String(counts.high).length +
      String(counts.medium).length +
      String(counts.low).length -
      4;
    width = Math.max(width, SEVERITY_CHIPS_WIDTH + extraDigits);
  }
  return width;
}

function severityChips(theme: Theme, scan: SnykScanResult): StatusChip[] {
  return SEVERITIES.map(({ severity, label }) => {
    const count = scan.counts[severity];
    return {
      text: `${label}${count}`,
      fg: count === 0 ? theme.foregroundMuted : theme.background,
      bg: count === 0 ? theme.backgroundElementActive : severityColor(theme, severity),
      tip: `${count} ${severity}`,
      // A 0 goes into the `+N` first, then the least severe.
      weight: count === 0 ? 0 : SEVERITY_WEIGHT[severity],
    };
  });
}

/** Four compact severity counts occupying the author column. */
export function SnykCountsColumn(props: Readonly<SnykGraphColumnProps>) {
  const t = useT();
  return (
    <StatusChips
      chips={props.scan ? severityChips(t(), props.scan) : []}
      opens={props.opens}
      width={props.width}
      paddingRight={2}
      dimmed={props.dimmed}
    />
  );
}

export function snykScanLabel(scan: SnykScanResult | null): string {
  if (!scan) return UNCOMMITTED_PLACEHOLDER;
  return formatRelativeDate(scan.scannedAt);
}

/**
 * Relative scan time in the date column. A partial scan adds a `?` in the warning colour (some projects failed, so
 * zero findings is not a clean result); a scan in progress for this commit says `scanning…`.
 */
export function SnykScanColumn(props: Readonly<SnykGraphColumnProps & { scanning: boolean }>) {
  const t = useT();
  const label = () => (props.scanning ? BUSY.scanning : snykScanLabel(props.scan));
  const hoverTip = useHoverTip();
  const partial = () => !props.scanning && !!props.scan?.partial;
  const stale = () => {
    const scan = props.scan;
    return (
      !props.scanning &&
      !!scan &&
      props.staleAfterDays !== undefined &&
      isStaleSnykScan(scan.scannedAt, (props.now ?? clockNow)(), props.staleAfterDays)
    );
  };
  // A stale scan's age in the warning colour, as its partial `?`: the counts beside it may be fewer than today's.
  const fg = () => (stale() && !props.dimmed ? t().warning : providerTextColor(t(), props.active, props.dimmed));

  return (
    <box flexShrink={0} width={props.width} overflow="hidden" flexDirection="row">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: hover only opens a tooltip. */}
      {/* biome-ignore lint/a11y/useKeyWithMouseEvents: the keyboard reaches the same in the details. */}
      <text
        fg={fg()}
        wrapMode="none"
        flexShrink={1}
        truncate
        onMouseOver={(event: MouseEvent) =>
          hoverTip(event.target, props.scan ? snykScanTimeTip(props.scan.scannedAt, stale()) : null)
        }
        onMouseOut={() => hoverTip(null)}
      >
        {label()}
      </text>
      {partial() ? (
        <text flexShrink={0} wrapMode="none" fg={props.dimmed ? t().foregroundMuted : t().warning}>
          {" ?"}
        </text>
      ) : null}
    </box>
  );
}

export function SnykColumnHeaders(props: Readonly<{ first: number; second: number; color: string }>) {
  const color = () => props.color;

  return (
    <>
      <box flexShrink={0} width={props.first} paddingRight={2}>
        <text wrapMode="none" truncate fg={color()}>
          <strong>Severity</strong>
        </text>
      </box>
      <box flexShrink={0} width={props.second}>
        <text wrapMode="none" truncate fg={color()}>
          <strong>Last scan</strong>
        </text>
      </box>
    </>
  );
}

/** Snyk's columns: each scanned commit's findings by severity, and when it was scanned. */
export function snykGraphColumns(
  scans: {
    getCommitData: (sha: string) => SnykScanResult | null;
    isScanning: (sha: string) => boolean;
  },
  /** The setting: how many days a scan stays recent. */
  staleAfterDays?: () => number,
): ProviderGraphColumns {
  return {
    widths: cachedWidths(badges => ({ first: severityColumnWidth(badges.values()), second: LAST_SCAN_COL_WIDTH })),
    Headers: SnykColumnHeaders,
    // A click on a scanned commit's severities opens the Vulnerabilities tab; one not scanned, or its scan time, only
    // selects the row.
    opens: sha => [scans.getCommitData(sha) ? SNYK_ID : undefined, undefined],
    Cells: props => (
      <>
        <SnykCountsColumn
          scan={scans.getCommitData(props.sha)}
          opens={() => props.opens()[0]}
          active={props.active}
          dimmed={props.dimmed}
          width={props.widths.first}
        />
        <SnykScanColumn
          scan={scans.getCommitData(props.sha)}
          scanning={scans.isScanning(props.sha)}
          staleAfterDays={staleAfterDays?.()}
          active={props.active}
          dimmed={props.dimmed}
          width={props.widths.second}
        />
      </>
    ),
  };
}
