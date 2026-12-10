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
import { providerTextColor, type StatusChip, StatusChips, twoColumnHeaders } from "../shared/status-chips";

export interface SnykGraphColumnProps {
  scan: SnykScanResult | null;
  active: boolean;
  dimmed: boolean;
  width: number;
  opens?: () => string | undefined;
  staleAfterDays?: number;
  now?: () => number;
}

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

const SEVERITY_WEIGHT: Readonly<Record<SnykSeverity, number>> = { critical: 4, high: 3, medium: 2, low: 1 };

export const LAST_SCAN_COL_WIDTH = DATE_COL_WIDTH;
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

export const SnykColumnHeaders = twoColumnHeaders("Severity", "Last scan");

export function snykGraphColumns(
  scans: {
    getCommitData: (sha: string) => SnykScanResult | null;
    isScanning: (sha: string) => boolean;
  },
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
