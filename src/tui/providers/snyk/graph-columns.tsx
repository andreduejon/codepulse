import type { MouseEvent } from "@opentui/core";
import type { GraphBadge } from "../../../core/provider-model";
import { SNYK_ID } from "../../../core/snyk/id";
import { isStaleSnykScan } from "../../../core/snyk/stale-scans";
import type { SnykScanSummary, SnykSeverity } from "../../../core/snyk/types";
import { type HoverTipContent, useHoverTip } from "../../components/hover-tip";
import { DATE_COL_WIDTH, UNCOMMITTED_PLACEHOLDER } from "../../constants";
import type { Theme } from "../../context/theme";
import { useT } from "../../hooks/use-t";
import { BUSY } from "../../utils/busy-text";
import { clockNow } from "../../utils/clock";
import { formatDateTime, formatRelativeDate } from "../../utils/date";
import { severityColor } from "../../utils/severity";
import { truncateCells } from "../../utils/terminal-text";
import { cachedWidths } from "../graph-column-widths";
import type { OverviewPart, ProviderGraphColumns } from "../module";
import { chipParts, providerTextColor, type StatusChip, StatusChips, twoColumnHeaders } from "../shared/status-chips";

export interface SnykGraphColumnProps {
  /** What the row's commit's scan found (its counts, when it ran), or null when that commit has not been scanned. */
  scan: SnykScanSummary | null;
  active: boolean;
  dimmed: boolean;
  width: number;
  /** The tab a click on the counts opens (the columns' `opens`). */
  opens?: () => string | undefined;
  /** A scan older than this many days shows its age in the warning colour (Menu → Providers → Snyk). */
  staleAfterDays?: number;
  now?: () => number;
}

/** What a partial scan's `?` means: in the graph and on the Dashboard. */
export const SNYK_PARTIAL_TIP = "? Partial scan: some projects failed. The counts cover the others.";

/**
 * What a scan's time says under the mouse: when it ran, as other times do. A stale one's date is in the warning colour,
 * as on its row, and after a blank line it says its counts may be out of date. A partial one's says what its `?` means.
 * Also the Dashboard's, for a scan event.
 */
export function snykScanTimeTip(scannedAt: string | number, stale: boolean, partial = false): HoverTipContent {
  const when = formatDateTime(scannedAt);
  const text = [
    when,
    ...(stale ? ["New vulnerabilities may have been published since last scan. Rescan commit."] : []),
    ...(partial ? [SNYK_PARTIAL_TIP] : []),
  ].join("\n\n");
  if (!stale) return { text };
  return { text, marked: { part: when, color: theme => theme.warning } };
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

function severityChips(theme: Theme, scan: SnykScanSummary): StatusChip[] {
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

export function snykScanLabel(scan: SnykScanSummary | null): string {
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
      // Stale after days: the 5-minute clock is soon enough.
      isStaleSnykScan(scan.scannedAt, (props.now ?? (() => clockNow("coarse")))(), props.staleAfterDays)
    );
  };
  // A stale scan's age in the warning colour, as its partial `?`: the counts beside it may be fewer than today's.
  const fg = () =>
    stale() && !props.dimmed
      ? t().warning
      : providerTextColor(t(), props.active, props.dimmed, label() === UNCOMMITTED_PLACEHOLDER);
  /** The time and its `?` say the same under the mouse: when it ran, and what makes it stale or partial. */
  const showTip = (event: MouseEvent) =>
    hoverTip(event.target, props.scan ? snykScanTimeTip(props.scan.scannedAt, stale(), partial()) : null);

  return (
    <box flexShrink={0} width={props.width} overflow="hidden" flexDirection="row">
      <text fg={fg()} wrapMode="none" flexShrink={1} onMouseOver={showTip} onMouseOut={() => hoverTip(null)}>
        {/* The partial `?` keeps its two columns. */}
        {truncateCells(label(), props.width - (partial() ? 2 : 0))}
      </text>
      {partial() ? (
        <text
          flexShrink={0}
          wrapMode="none"
          fg={props.dimmed ? t().foregroundMuted : t().warning}
          onMouseOver={showTip}
          onMouseOut={() => hoverTip(null)}
        >
          {" ?"}
        </text>
      ) : null}
    </box>
  );
}

export const SnykColumnHeaders = twoColumnHeaders("Severity", "Last scan");

/**
 * Snyk's line in a node's tooltip, as its columns show the commit: the four severity counts, then when it was scanned,
 * in the warning colour when stale, and a partial scan's `?`; `scanning…` while it scans.
 */
export function snykOverview(
  scan: SnykScanSummary | null,
  scanning: boolean,
  theme: Theme,
  stale: boolean,
  /** Its command-line tool is missing: a commit without a scan can't get one, as the provider's status says. */
  toolMissing = false,
): OverviewPart[] {
  if (!scan && !scanning)
    return [toolMissing ? { text: "unavailable", color: theme.warning } : { text: "not scanned" }];
  const chips = scan ? chipParts(severityChips(theme, scan)) : [];
  if (scanning) return [...chips, { text: BUSY.scanning }];
  if (!scan) return chips;
  return [
    ...chips,
    { text: formatRelativeDate(scan.scannedAt), ...(stale ? { color: theme.warning } : {}) },
    ...(scan.partial ? [{ text: "?", color: theme.warning }] : []),
  ];
}

/** Snyk's columns: each scanned commit's findings by severity, and when it was scanned. */
export function snykGraphColumns(
  scans: {
    /** The scan's counts: the graph holds only those of a cached scan until a tab reads it. */
    getSummary: (sha: string) => SnykScanSummary | null;
    isScanning: (sha: string) => boolean;
    toolMissing: () => boolean;
  },
  /** The setting: how many days a scan stays recent. */
  staleAfterDays?: () => number,
): ProviderGraphColumns {
  return {
    widths: cachedWidths(badges => ({ first: severityColumnWidth(badges.values()), second: LAST_SCAN_COL_WIDTH })),
    Headers: SnykColumnHeaders,
    overview: (sha, _badge, theme) => {
      const scan = scans.getSummary(sha);
      const days = staleAfterDays?.();
      const stale = !!scan && days !== undefined && isStaleSnykScan(scan.scannedAt, clockNow("coarse"), days);
      return snykOverview(scan, scans.isScanning(sha), theme, stale, scans.toolMissing());
    },
    overviewStatus: false,
    // A click on a scanned commit's severities opens the Vulnerabilities tab; one not scanned, or its scan time, only
    // selects the row.
    opens: sha => [scans.getSummary(sha) ? SNYK_ID : undefined, undefined],
    Cells: props => (
      <>
        <SnykCountsColumn
          scan={scans.getSummary(props.sha)}
          opens={() => props.opens()[0]}
          active={props.active}
          dimmed={props.dimmed}
          width={props.widths.first}
        />
        <SnykScanColumn
          scan={scans.getSummary(props.sha)}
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
