/**
 * The Sonar view's columns: a commit's quality (its gate's mark, the four ratings as letters in their colors, the
 * coverage) and when it was analysed, or that its scan waits in Sonar's queue. Under the mouse the quality names
 * each rating in full.
 */
import type { MouseEvent } from "@opentui/core";
import { createSignal, For, Show } from "solid-js";
import { sonarPercentText, sonarRatingsLine } from "../../../core/sonar/events";
import { SONAR_ID } from "../../../core/sonar/id";
import { SONAR_RATING_KINDS, type SonarAnalysis, type SonarCommitData } from "../../../core/sonar/types";
import { useHoverTip } from "../../components/hover-tip";
import { DATE_COL_WIDTH, UNCOMMITTED_PLACEHOLDER } from "../../constants";
import { useOpensHint } from "../../hooks/use-opens-hint";
import { useT } from "../../hooks/use-t";
import { formatDateTime, formatRelativeDate } from "../../utils/date";
import { cachedWidths } from "../graph-column-widths";
import type { ProviderGraphColumns } from "../module";
import { providerTextColor } from "../shared/status-chips";
import { ratingColor } from "./colors";

/** `✓ A A C E 100%` and the column's padding. */
export const QUALITY_COL_WIDTH = 2 + 8 + 4 + 2;

/** The analysis a row shows: the newest, but a failed gate first (another project's on the same commit). */
export function shownAnalysis(data: SonarCommitData | null): SonarAnalysis | null {
  const analyses = data?.analyses ?? [];
  return analyses.find(analysis => analysis.gate === "failed") ?? analyses[0] ?? null;
}

const GATE_WORDS = { passed: "Quality gate passed", failed: "Quality gate failed", none: "No quality gate" } as const;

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
  const hoverTip = useHoverTip();
  const hintOf = useOpensHint();
  const [hovered, setHovered] = createSignal(false);
  const analysis = () => shownAnalysis(props.data);
  const muted = () => props.dimmed;
  const gateMark = () => {
    const gate = analysis()?.gate;
    return gate === "passed" ? "✓" : gate === "failed" ? "✗" : " ";
  };
  const gateColor = () => (muted() ? t().foregroundMuted : analysis()?.gate === "failed" ? t().error : t().success);
  const coverage = () => {
    const value = analysis()?.measures.coverage;
    return value === null || value === undefined ? "" : `${Math.round(value)}%`;
  };
  // Lighter under the mouse when a click opens the Quality gate tab, as count chips are.
  const textColor = () =>
    muted()
      ? t().foregroundMuted
      : hovered() && props.opens?.()
        ? t().foreground
        : providerTextColor(t(), props.active, false);
  const tip = () => {
    const shown = analysis();
    if (!shown) return null;
    const tab = props.opens?.();
    const lines = [
      `${shown.projectName}: ${GATE_WORDS[shown.gate].toLowerCase()}`,
      sonarRatingsLine(shown),
      shown.measures.coverage === null ? null : `Coverage ${sonarPercentText(shown.measures.coverage)}`,
    ].filter(line => line !== null);
    return { text: lines.join("\n"), hint: hintOf(tab ? { tab } : undefined) };
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hover only opens a tooltip.
    // biome-ignore lint/a11y/useKeyWithMouseEvents: the keyboard reaches the same in the details.
    <box
      flexShrink={0}
      width={props.width}
      paddingRight={2}
      overflow="hidden"
      flexDirection="row"
      onMouseOver={(event: MouseEvent) => {
        setHovered(true);
        hoverTip(event.target, tip());
      }}
      onMouseOut={() => {
        setHovered(false);
        hoverTip(null);
      }}
    >
      <Show
        when={analysis()}
        fallback={
          <text fg={t().foregroundMuted} wrapMode="none">
            {UNCOMMITTED_PLACEHOLDER}
          </text>
        }
      >
        {shown => (
          <>
            <text flexShrink={0} wrapMode="none" fg={gateColor()}>
              {props.active ? <strong>{gateMark()}</strong> : gateMark()}
            </text>
            <For each={SONAR_RATING_KINDS}>
              {kind => {
                const rating = () => shown().measures.ratings[kind];
                const fg = () => {
                  const letter = rating();
                  return muted() || !letter ? t().foregroundMuted : ratingColor(t(), letter);
                };
                return (
                  <text flexShrink={0} wrapMode="none" fg={fg()}>
                    {props.active ? <strong>{` ${rating() ?? "-"}`}</strong> : ` ${rating() ?? "-"}`}
                  </text>
                );
              }}
            </For>
            <text flexShrink={0} wrapMode="none" fg={textColor()}>
              {props.active ? <strong>{` ${coverage()}`}</strong> : ` ${coverage()}`}
            </text>
          </>
        )}
      </Show>
    </box>
  );
}

/** When the commit was analysed, its full date under the mouse; `queued` while its scan waits in Sonar's queue. */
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
  const fg = () =>
    !analysis() && queued() && !props.dimmed ? t().warning : providerTextColor(t(), props.active, props.dimmed);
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
        fg={fg()}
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
          <strong>Analysed</strong>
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
    // A click on an analysed commit's quality opens the Quality gate tab; the date only selects the row.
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
