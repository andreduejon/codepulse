/**
 * The Sonar view's columns: a commit's quality as badges (its gate's mark, then the four ratings, each in its color)
 * and its last analysis, or that its scan waits in Sonar's queue. Under the mouse the badges name each in full.
 */
import type { MouseEvent } from "@opentui/core";
import { SONAR_ID } from "../../../core/sonar/id";
import {
  SONAR_RATING_KINDS,
  SONAR_RATING_NAMES,
  type SonarAnalysis,
  type SonarCommitData,
} from "../../../core/sonar/types";
import { useHoverTip } from "../../components/hover-tip";
import { DATE_COL_WIDTH, UNCOMMITTED_PLACEHOLDER } from "../../constants";
import type { Theme } from "../../context/theme";
import { useT } from "../../hooks/use-t";
import { formatDateTime, formatRelativeDate } from "../../utils/date";
import { cachedWidths } from "../graph-column-widths";
import type { ProviderGraphColumns } from "../module";
import { chipsWidth, providerTextColor, type StatusChip, StatusChips } from "../shared/status-chips";
import { ratingColor } from "./colors";

/** The gate's badge and the four ratings' (` ✓ `, ` A `), and the column's padding. */
export const QUALITY_COL_WIDTH = chipsWidth(["✓", "A", "A", "A", "A"]) + 2;

/** The analysis a row shows: the newest, but a failed gate first (another project's on the same commit). */
export function shownAnalysis(data: SonarCommitData | null): SonarAnalysis | null {
  const analyses = data?.analyses ?? [];
  return analyses.find(analysis => analysis.gate === "failed") ?? analyses[0] ?? null;
}

const GATE_TIPS = { passed: "quality gate passed", failed: "quality gate failed", none: "no quality gate" } as const;

/** The gate's badge, then each rating's: what the column draws for an analysis. */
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
    tip: GATE_TIPS[analysis.gate],
  };
  return [
    gate,
    ...SONAR_RATING_KINDS.map(kind => {
      const rating = analysis.measures.ratings[kind];
      return {
        text: rating ?? "-",
        fg: rating ? theme.background : theme.foregroundMuted,
        bg: rating ? ratingColor(theme, rating) : theme.backgroundElementActive,
        tip: `${SONAR_RATING_NAMES[kind]} ${rating ?? "not rated"}`,
      };
    }),
  ];
}

export function SonarQualityColumn(
  props: Readonly<{
    data: SonarCommitData | null;
    active: boolean;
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
      active={props.active}
      dimmed={props.dimmed}
    />
  );
}

/** When the commit was last analysed, its full date under the mouse; `queued` while its scan waits in Sonar's queue. */
export function SonarAnalysedColumn(
  props: Readonly<{ data: SonarCommitData | null; active: boolean; dimmed: boolean; width: number }>,
) {
  const t = useT();
  const hoverTip = useHoverTip();
  const analysis = () => shownAnalysis(props.data);
  const queued = () => props.data?.queued[0] ?? null;
  const label = () => {
    const shown = analysis();
    if (shown) return formatRelativeDate(shown.date);
    return queued() ? "queued" : UNCOMMITTED_PLACEHOLDER;
  };
  const tip = () => {
    const shown = analysis();
    if (shown) return { text: formatDateTime(shown.date) };
    const scan = queued();
    return scan ? { text: `Queued in Sonar since ${formatDateTime(scan.submittedAt)}` } : null;
  };
  return (
    <box flexShrink={0} width={props.width} overflow="hidden" flexDirection="row">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: hover only opens a tooltip. */}
      {/* biome-ignore lint/a11y/useKeyWithMouseEvents: the keyboard reaches the same in the details. */}
      <text
        fg={providerTextColor(t(), props.active, props.dimmed)}
        wrapMode="none"
        truncate
        onMouseOver={(event: MouseEvent) => hoverTip(event.target, tip())}
        onMouseOut={() => hoverTip(null)}
      >
        {props.active ? <strong>{label()}</strong> : label()}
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
}): ProviderGraphColumns {
  return {
    widths: cachedWidths(() => ({ first: QUALITY_COL_WIDTH, second: DATE_COL_WIDTH })),
    Headers: SonarColumnHeaders,
    // A click on an analysed commit's badges opens the Quality gate tab; the date only selects the row.
    opens: sha => [(sonar.getCommitData(sha)?.analyses.length ?? 0) > 0 ? SONAR_ID : undefined, undefined],
    Cells: props => (
      <>
        <SonarQualityColumn
          data={sonar.getCommitData(props.sha)}
          opens={() => props.opens()[0]}
          active={props.active}
          dimmed={props.dimmed}
          width={props.widths.first}
        />
        <SonarAnalysedColumn
          data={sonar.getCommitData(props.sha)}
          active={props.active}
          dimmed={props.dimmed}
          width={props.widths.second}
        />
      </>
    ),
  };
}
