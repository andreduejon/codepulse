/**
 * Sonar's Quality gate tab: for each analysis of the commit (one per project), its project and branch with the gate's
 * outcome, what it measured over the whole code (the four ratings, coverage, duplication, open issues) with what
 * changed since the branch's analysis before, and the gate's conditions on new code. A scan still waiting in Sonar's
 * queue says so. `o` on an analysis opens it on the server.
 */

import type { MouseEvent } from "@opentui/core";
import { createEffect, createMemo, For, Show } from "solid-js";
import { type SonarChange, sonarChange } from "../../../core/sonar/change";
import { sonarConditionName, sonarConditionRule, sonarConditionValue } from "../../../core/sonar/conditions";
import { sonarPercentText } from "../../../core/sonar/events";
import {
  SONAR_RATING_KINDS,
  SONAR_RATING_NAMES,
  type SonarAnalysis,
  type SonarCommitData,
  type SonarCondition,
  type SonarQueuedScan,
  type SonarRating,
} from "../../../core/sonar/types";
import type { DetailNavRef } from "../../components/detail-types";
import { useHoverTip } from "../../components/hover-tip";
import type { Theme } from "../../context/theme";
import { useT } from "../../hooks/use-t";
import { BUSY } from "../../utils/busy-text";
import { formatDateTime, formatRelativeDate } from "../../utils/date";
import { ProviderActionRow, useDetailRowMouse } from "../shared/detail-rows";
import { useDetailTree } from "../shared/detail-tree";
import { type RowShortcut, useOpenRowShortcut } from "../shared/open-row";
import { ratingColor } from "./colors";

export interface SonarQualityGateTabProps {
  sha: string;
  getCommitData: (sha: string) => SonarCommitData | null;
  fetchCommitData?: (sha: string, force?: boolean) => Promise<void>;
  unavailableReason?: string | null;
  loading?: boolean;
  /** Its last fetch failed: what it lacks is unknown, not none. */
  failed?: boolean;
  mouseEnabled?: boolean;
  onMouseFocus?: () => void;
  navRef?: DetailNavRef;
  detailCursorIndex: () => number;
  detailFocused: () => boolean;
  setDetailCursorAction: (action: string | null) => void;
  setDetailCursorIndex: (idx: number) => void;
  setDetailCursorShortcut?: (shortcut: RowShortcut | null) => void;
  /** The analysis the tab is shown for (the Dashboard's event), and its mark's color. */
  target?: string;
  targetColor?: string;
}

const RELOAD = "reload";

/** A line of an analysis: a measure with its change, or a condition of its gate. */
type Line =
  | { kind: "measure"; label: string; value: string; color?: (theme: Theme) => string; change: SonarChange | null }
  | { kind: "conditions" }
  | { kind: "condition"; condition: SonarCondition };

/** What an analysis measured over the whole code, each with its change since the branch's analysis before. */
export function analysisLines(analysis: SonarAnalysis): Line[] {
  const { measures, previous } = analysis;
  const lines: Line[] = SONAR_RATING_KINDS.flatMap(kind => {
    const rating = measures.ratings[kind];
    if (!rating) return [];
    return [
      {
        kind: "measure" as const,
        label: SONAR_RATING_NAMES[kind],
        value: rating,
        color: (theme: Theme) => ratingColor(theme, rating as SonarRating),
        change: sonarChange("rating", rating, previous?.ratings[kind]),
      },
    ];
  });
  if (measures.coverage !== null)
    lines.push({
      kind: "measure",
      label: "Coverage",
      value: sonarPercentText(measures.coverage) ?? "",
      change: sonarChange("coverage", measures.coverage, previous?.coverage),
    });
  if (measures.duplication !== null)
    lines.push({
      kind: "measure",
      label: "Duplication",
      value: sonarPercentText(measures.duplication) ?? "",
      change: sonarChange("duplication", measures.duplication, previous?.duplication),
    });
  // Each open issue once (Sonar's own total); an analysis read before codepulse asked for it sums the qualities.
  const sum = (counts: typeof measures.issues | undefined) => {
    const values = (["security", "reliability", "maintainability"] as const).flatMap(quality =>
      counts?.[quality] === undefined ? [] : [counts[quality] as number],
    );
    return values.length > 0 ? values.reduce((total, count) => total + count, 0) : null;
  };
  const openOf = (of: typeof measures | undefined) => of?.openIssues ?? sum(of?.issues);
  const open = openOf(measures);
  if (open !== null)
    lines.push({
      kind: "measure",
      label: "Open issues",
      value: String(open),
      change: sonarChange("count", open, openOf(previous)),
    });
  const hotspots = measures.issues.hotspots;
  if (hotspots !== undefined)
    lines.push({
      kind: "measure",
      label: "Hotspots to review",
      value: String(hotspots),
      change: sonarChange("count", hotspots, previous?.issues.hotspots),
    });
  if (analysis.conditions.length > 0) {
    lines.push({ kind: "conditions" });
    for (const condition of analysis.conditions) lines.push({ kind: "condition", condition });
  }
  return lines;
}

const GATE_WORD = { passed: "passed", failed: "failed", none: "no quality gate" } as const;

export function SonarQualityGateTab(props: Readonly<SonarQualityGateTabProps>) {
  const t = useT();
  const hoverTip = useHoverTip();
  const data = () => props.getCommitData(props.sha);
  const analyses = () => data()?.analyses ?? [];
  const queued = (): SonarQueuedScan[] => data()?.queued ?? [];
  const reloadEnabled = () => !props.unavailableReason;
  const reloadBusy = () => !!props.loading;

  /** The cursor's stops: Reload commit, then each analysis. */
  const keys = createMemo(() => [...(reloadEnabled() ? [RELOAD] : []), ...analyses().map(analysis => analysis.key)]);
  const indexOf = (key: string) => keys().indexOf(key);
  const cursored = (key: string) => props.detailFocused() && props.detailCursorIndex() === indexOf(key);
  const current = () => {
    const key = keys()[props.detailCursorIndex()];
    return key === RELOAD ? RELOAD : analyses().find(analysis => analysis.key === key);
  };

  const activate = () => {
    if (current() === RELOAD && reloadEnabled() && !reloadBusy()) void props.fetchCommitData?.(props.sha, true);
    return false;
  };
  const mouse = useDetailRowMouse({
    mouseEnabled: () => props.mouseEnabled,
    onMouseFocus: props.onMouseFocus,
    setDetailCursorIndex: props.setDetailCursorIndex,
    activate,
    inert: key => key === RELOAD && (!reloadEnabled() || reloadBusy()),
  });
  const tree = useDetailTree({
    navRef: props.navRef,
    keys,
    activate,
    detailCursorIndex: props.detailCursorIndex,
    setDetailCursorIndex: props.setDetailCursorIndex,
  });
  useOpenRowShortcut({
    navRef: props.navRef,
    detailFocused: props.detailFocused,
    url: () => {
      const row = current();
      return row && row !== RELOAD ? row.url : null;
    },
    setDetailCursorShortcut: props.setDetailCursorShortcut,
  });
  createEffect(() => {
    const row = current();
    if (!props.detailFocused() || !row) props.setDetailCursorAction(null);
    else if (row === RELOAD)
      props.setDetailCursorAction(reloadEnabled() && !reloadBusy() ? (data() ? "reload" : "load") : null);
    else props.setDetailCursorAction(null);
  });
  // The Dashboard's analysis: the cursor starts on it.
  createEffect(() => {
    const target = props.target;
    if (!target || !props.detailFocused()) return;
    const index = indexOf(target);
    if (index >= 0) props.setDetailCursorIndex(index);
  });

  const muted = () => t().foregroundMuted;
  const changeColor = (change: SonarChange) => (change.better ? t().success : t().error);

  const renderLine = (line: Line) => {
    if (line.kind === "conditions")
      return (
        <text fg={muted()} wrapMode="none">
          {"  Conditions"}
        </text>
      );
    if (line.kind === "condition") {
      const { condition } = line;
      return (
        <box flexDirection="row" width="100%">
          <text flexShrink={0} wrapMode="none" fg={condition.passed ? t().success : t().error}>
            {condition.passed ? "  ✓ " : "  ✗ "}
          </text>
          <text flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={t().foreground}>
            {sonarConditionName(condition.metric)}
          </text>
          <text flexShrink={0} wrapMode="none" fg={condition.passed ? t().foreground : t().error}>
            {` ${sonarConditionValue(condition.metric, condition.actual)}`}
          </text>
          <text flexShrink={0} wrapMode="none" fg={muted()}>
            {`  ${sonarConditionRule(condition)}`}
          </text>
        </box>
      );
    }
    return (
      <box flexDirection="row" width="100%">
        <text flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={t().foreground}>
          {`  ${line.label}`}
        </text>
        <text flexShrink={0} wrapMode="none" fg={line.change ? changeColor(line.change) : muted()}>
          {line.change ? `${line.change.direction === "up" ? "▲" : "▼"} ` : "  "}
        </text>
        <text flexShrink={0} wrapMode="none" fg={line.color ? line.color(t()) : t().foreground}>
          {line.value}
        </text>
      </box>
    );
  };

  const renderAnalysis = (analysis: SonarAnalysis) => {
    const gateColor = () =>
      analysis.gate === "failed" ? t().error : analysis.gate === "passed" ? t().success : muted();
    const nameColor = () =>
      cursored(analysis.key)
        ? t().accent
        : props.target === analysis.key && props.targetColor
          ? props.targetColor
          : t().foreground;
    return (
      <>
        <box
          {...mouse.mouseRow(analysis.key, () => indexOf(analysis.key))}
          ref={tree.ref(analysis.key)}
          flexDirection="row"
          width="100%"
          backgroundColor={cursored(analysis.key) ? t().backgroundElementActive : mouse.hoverBg(analysis.key)}
        >
          <text flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={nameColor()}>
            {analysis.branch ? `${analysis.projectName} · ${analysis.branch}` : analysis.projectName}
          </text>
          <text flexShrink={0} wrapMode="none" fg={gateColor()}>
            {` ${analysis.gate === "failed" ? "✗" : analysis.gate === "passed" ? "✓" : "·"} ${GATE_WORD[analysis.gate]}`}
          </text>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: hover only opens a tooltip. */}
          {/* biome-ignore lint/a11y/useKeyWithMouseEvents: the keyboard reaches the same in the details. */}
          <text
            flexShrink={0}
            wrapMode="none"
            fg={muted()}
            onMouseOver={(event: MouseEvent) => hoverTip(event.target, { text: formatDateTime(analysis.date) })}
            onMouseOut={() => hoverTip(null)}
          >
            {`  ${formatRelativeDate(analysis.date)}`}
          </text>
        </box>
        <For each={analysisLines(analysis)}>{renderLine}</For>
      </>
    );
  };

  return (
    <box flexDirection="column" width="100%">
      <ProviderActionRow
        label={data() ? "Reload commit" : "Load commit"}
        status={reloadBusy() ? BUSY.fetchingAnalyses : ""}
        disabled={!reloadEnabled()}
        cursored={cursored(RELOAD)}
        mouseEnabled={props.mouseEnabled}
        rows={mouse}
        rowKey={RELOAD}
        index={() => indexOf(RELOAD)}
        rowRef={tree.ref(RELOAD)}
      />
      <For each={queued()}>
        {scan => (
          <box flexDirection="row" width="100%">
            <text flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={t().foreground}>
              {`${scan.projectName} · ${scan.branch}`}
            </text>
            <text flexShrink={0} wrapMode="none" fg={t().warning}>
              {` queued in Sonar since ${formatRelativeDate(scan.submittedAt)}`}
            </text>
          </box>
        )}
      </For>
      {/* Sonar answers per branch: a commit it has nothing of is no analysis, not one still unknown. */}
      <Show when={!data() && !reloadBusy() && !props.failed && !props.unavailableReason}>
        <text fg={muted()} wrapMode="word">
          No analysis of this commit. Sonar has what a pipeline scanned, and after a day only each day's last.
        </text>
      </Show>
      <For each={analyses()}>{renderAnalysis}</For>
    </box>
  );
}
