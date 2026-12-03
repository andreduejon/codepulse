/**
 * Sonar's Quality tab, a tree as the other tabs' are: a scan still waiting in Sonar's queue, then each project's
 * and branch's newest analysis of the commit, with its gate's conditions and what it measured (and what changed since
 * the analysis before), and the earlier analyses of the commit folded below. `Copy analysis as JSON` copies it all, for
 * a reader or an LLM. `o` on an analysis opens it on the server.
 */

import type { Renderable } from "@opentui/core";
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js";
import { sonarConditionName, sonarConditionSymbol, sonarConditionValue } from "../../../core/sonar/conditions";
import type { SonarCommitData, SonarGate } from "../../../core/sonar/types";
import type { DetailMemory } from "../../components/detail-memory";
import type { DetailNavRef } from "../../components/detail-types";
import { useClipboard } from "../../hooks/use-clipboard";
import { useT } from "../../hooks/use-t";
import { BUSY } from "../../utils/busy-text";
import { formatRelativeDate } from "../../utils/date";
import { useDetailTree } from "../shared/detail-tree";
import { type RowShortcut, useOpenRowShortcut } from "../shared/open-row";
import { statusColor } from "../shared/status";
import { TabControlRow, useTabRows } from "../shared/tab-controls";
import { ratingColor } from "./colors";
import { type GateLine, measureNumber, movedText, qualityGateJson, qualityGateTree } from "./quality-gate-model";
import { controlsOf } from "./tab-props";
import { treeRows } from "./tree";
import { SonarTreeRow } from "./tree-row";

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
  /** Keeps what was opened and closed while the tab is not shown. */
  memory?: DetailMemory;
  /** The analysis the tab is shown for (the Dashboard's event), and its mark's color. */
  target?: string;
  targetColor?: string;
}

const RELOAD = "reload";
const COPY = "copyJson";

/** What the tab keeps per commit: the nodes opened or closed against their default. */
interface GateMemory {
  sha: string | null;
  toggled: Set<string>;
}

export function SonarQualityGateTab(props: Readonly<SonarQualityGateTabProps>) {
  const t = useT();
  const { copiedId, copyToClipboard } = useClipboard();
  const data = () => props.getCommitData(props.sha);
  const reloadEnabled = () => !props.unavailableReason;
  const reloadBusy = () => !!props.loading;

  const kept = props.memory?.("gate", (): GateMemory => ({ sha: null, toggled: new Set() })) ?? {
    sha: null,
    toggled: new Set<string>(),
  };
  const [toggled, setToggled] = createSignal<Set<string>>(
    kept.sha === untrack(() => props.sha) ? kept.toggled : new Set(),
  );
  // Another commit starts from each node's default.
  createEffect(() => {
    if (kept.sha === props.sha) return;
    kept.sha = props.sha;
    kept.toggled = new Set();
    setToggled(kept.toggled);
  });
  const toggle = (key: string) => {
    const next = new Set(toggled());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    kept.toggled = next;
    setToggled(next);
  };

  const rows = createMemo(() => treeRows(qualityGateTree(data()), toggled()));
  /** The cursor's stops: Reload commit, Copy (once there is something to copy), then every row of the tree. */
  const keys = createMemo(() => [
    ...(reloadEnabled() ? [RELOAD] : []),
    ...(data() ? [COPY] : []),
    ...rows().map(row => row.key),
  ]);
  const indexOf = (key: string) => keys().indexOf(key);
  const current = () => {
    const key = keys()[props.detailCursorIndex()];
    return key === RELOAD || key === COPY ? key : rows().find(row => row.key === key);
  };

  const activate = () => {
    const row = current();
    if (row === RELOAD) {
      if (reloadEnabled() && !reloadBusy()) void props.fetchCommitData?.(props.sha, true);
    } else if (row === COPY) copyToClipboard(qualityGateJson(props.sha, data()), COPY);
    else if (row && row.open !== null) toggle(row.key);
    return false;
  };
  const tabRows = useTabRows(
    controlsOf(props, reloadBusy, () => !reloadEnabled()),
    activate,
    RELOAD,
  );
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
      return row && typeof row !== "string" && row.value.kind === "analysis" ? row.value.analysis.url : null;
    },
    setDetailCursorShortcut: props.setDetailCursorShortcut,
  });
  createEffect(() => {
    const row = current();
    if (!props.detailFocused() || !row) props.setDetailCursorAction(null);
    else if (row === RELOAD)
      props.setDetailCursorAction(reloadEnabled() && !reloadBusy() ? (data() ? "reload" : "load") : null);
    else if (row === COPY) props.setDetailCursorAction("copy");
    else props.setDetailCursorAction(row.open === null ? null : row.open ? "collapse" : "expand");
  });
  // The Dashboard's analysis: the cursor starts on it.
  createEffect(() => {
    const target = props.target;
    if (!target || !props.detailFocused()) return;
    const index = indexOf(target);
    if (index >= 0) props.setDetailCursorIndex(index);
  });

  const muted = () => t().foregroundMuted;
  const gateColor = (gate: SonarGate) => (gate === "failed" ? t().error : gate === "passed" ? t().success : muted());
  /** A value as a badge, as the graph's chips: ` A `, ` ✗ `, then a space. */
  const badge = (value: string, bg: string) => (
    <>
      <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={t().background} bg={bg}>
        {` ${value} `}
      </text>
      {text(" ", muted())}
    </>
  );
  const text = (value: string, fg: string) => (
    <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={fg}>
      {value}
    </text>
  );

  /** A row's label, its color and what stands on its right, by what it is. */
  const parts = (line: GateLine, key: string) => {
    switch (line.kind) {
      case "queued":
        return {
          label: `${line.scan.projectName} · ${line.scan.branch}`,
          // As a running build's: when, then its mark on the right.
          right: (
            <>
              {text(` queued ${formatRelativeDate(line.scan.submittedAt)}`, muted())}
              {text(" ●", statusColor(t(), "running"))}
            </>
          ),
        };
      case "analysis": {
        const { analysis } = line;
        const mark = analysis.gate === "failed" ? "✗" : analysis.gate === "passed" ? "✓" : "·";
        return {
          label: line.earlier
            ? formatRelativeDate(analysis.date)
            : analysis.branch
              ? `${analysis.projectName} · ${analysis.branch}`
              : analysis.projectName,
          labelColor: props.target === analysis.key && props.targetColor ? props.targetColor : undefined,
          // As a run's: when, then how its gate ended as its mark on the right (the legend names it).
          right: (
            <>
              {line.earlier ? null : text(` ${formatRelativeDate(analysis.date)}`, muted())}
              {text(` ${mark}`, gateColor(analysis.gate))}
            </>
          ),
        };
      }
      case "conditions":
        return {
          label: "Conditions",
          right:
            line.failed > 0
              ? text(` ${line.failed} of ${line.total} failed`, t().error)
              : text(` all ${line.total} met`, t().success),
        };
      case "condition": {
        // Its mark as a badge first, as the graph's chips; then what was measured and what the gate asks.
        const { condition } = line;
        return {
          lead: badge(condition.passed ? "✓" : "✗", condition.passed ? t().success : t().error),
          label: sonarConditionName(condition.metric),
          right: (
            <>
              {text(
                ` ${sonarConditionValue(condition.metric, condition.actual).padStart(line.widths.value)}`,
                condition.passed ? t().foreground : t().error,
              )}
              {text(`  ${sonarConditionSymbol(condition).padEnd(line.widths.rule)}`, muted())}
            </>
          ),
        };
      }
      case "measures":
        return { label: "Measures" };
      case "measure": {
        // A rating as a badge first (a percent has none: its place stays blank, so the names line up); then the count
        // or the percent, and how it moved since the analysis before.
        const { widths } = line;
        const movedColor = line.moved ? (line.moved.better ? t().success : t().error) : muted();
        return {
          lead: line.rating ? badge(line.rating, ratingColor(t(), line.rating)) : text("    ", muted()),
          label: line.label,
          right: (
            <>
              {text(` ${measureNumber(line).padStart(widths.number)}`, t().foreground)}
              {text(`  ${movedText(line.moved).padEnd(widths.moved)}`, movedColor)}
            </>
          ),
        };
      }
      case "earlier":
        return { label: "Earlier analyses of this commit", right: text(` ${line.count}`, muted()) };
    }
    return { label: key };
  };

  const rowRef = (key: string) => (element: Renderable) => tree.ref(key)(element);

  return (
    <box flexDirection="column" width="100%">
      <Show when={reloadEnabled()}>
        <TabControlRow
          rows={tabRows}
          id={RELOAD}
          index={indexOf(RELOAD)}
          label={data() ? "Reload commit" : "Load commit"}
          status={reloadBusy() ? BUSY.fetchingAnalyses : undefined}
          disabled={reloadBusy()}
          mouseEnabled={props.mouseEnabled}
          rowRef={rowRef(RELOAD)}
        />
      </Show>
      <Show when={data()}>
        <TabControlRow
          rows={tabRows}
          id={COPY}
          index={indexOf(COPY)}
          label="Copy analysis as JSON"
          copied={copiedId() === COPY}
          mouseEnabled={props.mouseEnabled}
          rowRef={rowRef(COPY)}
        />
        <box height={1} />
      </Show>
      {/* Sonar answers per branch: a commit it has nothing of is no analysis, not one still unknown. */}
      <Show when={!data() && !reloadBusy() && !props.failed && !props.unavailableReason}>
        <text fg={muted()} wrapMode="word">
          No analysis of this commit. Sonar has what a pipeline scanned, and after a day only each day's last.
        </text>
      </Show>
      <For each={rows()}>
        {row => {
          const view = () => parts(row.value, row.key);
          return (
            <SonarTreeRow
              rows={tabRows}
              row={row}
              index={indexOf(row.key)}
              rowRef={rowRef(row.key)}
              mouseEnabled={props.mouseEnabled}
              label={view().label}
              labelColor={view().labelColor}
              lead={"lead" in view() ? view().lead : undefined}
              right={view().right}
            />
          );
        }}
      </For>
    </box>
  );
}
