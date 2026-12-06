/**
 * Sonar's Quality tab, a tree as the other tabs' are: a scan still waiting in Sonar's queue, then each project's
 * and branch's newest analysis of the commit, with its gate's conditions and what it measured, and the earlier analyses
 * of the commit folded below. `Copy analysis as JSON` copies it all, for
 * a reader or an LLM. `o` on an analysis opens it on the server.
 */

import type { Renderable } from "@opentui/core";
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js";
import { hasSeveralProjects, latestAnalyses, sonarRunName } from "../../../core/sonar/commit-data";
import { sonarConditionName } from "../../../core/sonar/conditions";
import type { SonarCommitData, SonarGate } from "../../../core/sonar/types";
import type { DetailMemory } from "../../components/detail-memory";
import type { DetailNavRef } from "../../components/detail-types";
import { useClipboard } from "../../hooks/use-clipboard";
import { useT } from "../../hooks/use-t";
import { BUSY } from "../../utils/busy-text";
import { formatRelativeDate } from "../../utils/date";
import { ProviderSummaryRow } from "../shared/detail-rows";
import { useDetailTree } from "../shared/detail-tree";
import { type RowShortcut, useOpenRowShortcut } from "../shared/open-row";
import { statusColor } from "../shared/status";
import { TabControlRow, useTabRows } from "../shared/tab-controls";
import { ratingColor } from "./colors";
import { type GateLine, measureNumber, qualityGateJson, qualityGateTree } from "./quality-gate-model";
import { controlsOf } from "./tab-props";
import { treeRows } from "./tree";
import { SonarTreeRow } from "./tree-row";

export interface SonarQualityGateTabProps {
  sha: string;
  getCommitData: (sha: string) => SonarCommitData | null;
  fetchCommitData?: (sha: string, force?: boolean) => Promise<void>;
  /** How many projects are configured: with several, a row names its project before its branch. */
  projectCount?: () => number;
  unavailableReason?: string | null;
  loading?: boolean;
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

/**
 * What the tab keeps per commit: the nodes opened or closed against their default, and the Dashboard target the cursor
 * was put on (once: the user moves on from there).
 */
interface GateMemory {
  sha: string | null;
  toggled: Set<string>;
  targeted?: string | null;
}

export function SonarQualityGateTab(props: Readonly<SonarQualityGateTabProps>) {
  const t = useT();
  const { copiedId, copyToClipboard } = useClipboard();
  const data = () => props.getCommitData(props.sha);
  const several = () => hasSeveralProjects(data(), props.projectCount?.() ?? 0);
  const reloadEnabled = () => !props.unavailableReason;
  /** The commit Reload commit runs for: busy until its fetch, queued behind another or not, is done. */
  const [reloadingSha, setReloadingSha] = createSignal<string | null>(null);
  const reloadBusy = () => !!props.loading || reloadingSha() === props.sha;
  const reload = async () => {
    const sha = props.sha;
    setReloadingSha(sha);
    try {
      await props.fetchCommitData?.(sha, true);
    } finally {
      if (untrack(reloadingSha) === sha) setReloadingSha(null);
    }
  };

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

  const nodes = createMemo(() => qualityGateTree(data()));
  // Under the summary row, each on its branch, as a CI tab's builds.
  const rows = createMemo(() => treeRows(nodes(), toggled(), { branchedTop: true }));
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
      if (reloadEnabled() && !reloadBusy()) void reload();
    } else if (row === COPY) copyToClipboard(qualityGateJson(props.sha, data()), COPY);
    else if (row?.value.kind === "build") copyToClipboard(row.value.build, row.key);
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
    followKey: true,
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
    else if (row === COPY || row.value.kind === "build") props.setDetailCursorAction("copy");
    else props.setDetailCursorAction(row.open === null ? null : row.open ? "collapse" : "expand");
  });
  /** The row of the Dashboard's event: an analysis, a queued scan, or an earlier analysis of the commit (folded). */
  const targetRow = (target: string) =>
    keys().find(key => key === target || key === `queued:${target}` || key.endsWith(`:earlier:${target}`));
  // The Dashboard's analysis or scan: the cursor starts on it, once (toggles and refreshes leave the cursor be). An
  // earlier analysis of the commit opens its folded node first.
  createEffect(() => {
    const target = props.target;
    if (!target || !props.detailFocused()) return;
    const id = `${props.sha}\0${target}`;
    if (kept.targeted === id) return;
    const key = targetRow(target);
    if (key) {
      kept.targeted = id;
      props.setDetailCursorIndex(indexOf(key));
      props.navRef?.scrollToCursor?.();
      return;
    }
    // An earlier analysis of the commit: its newest analysis's node and its folded Earlier node open, once each.
    const earlier = data()?.analyses.find(analysis => analysis.key === target);
    const newest = earlier
      ? latestAnalyses(data()?.analyses ?? []).find(
          analysis => analysis.project === earlier.project && analysis.sonarBranch === earlier.sonarBranch,
        )
      : undefined;
    if (!newest || newest.key === target) return;
    const closed = (node: string) => rows().some(row => row.key === node && row.open === false);
    if (closed(newest.key)) toggle(newest.key);
    else if (closed(`${newest.key}:earlier`)) toggle(`${newest.key}:earlier`);
  });

  const muted = () => t().foregroundMuted;
  const gateColor = (gate: SonarGate) => (gate === "failed" ? t().error : gate === "passed" ? t().success : muted());
  const text = (value: string, fg: string) => (
    <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={fg}>
      {value}
    </text>
  );

  const copiedMark = () => (
    <text selectable={!props.mouseEnabled} flexShrink={0} bg={t().primary} fg={t().background} wrapMode="none">
      {" ✓ copied "}
    </text>
  );

  /** A row's label, its color and what stands on its right, by what it is. */
  const parts = (line: GateLine, key: string) => {
    switch (line.kind) {
      case "queued":
        return {
          label: sonarRunName(line.scan, several()),
          labelColor: props.target === line.scan.id && props.targetColor ? props.targetColor : undefined,
          // As a build's: when, then its mark on the right. Grey while it waits its turn, blue while Sonar analyses it.
          right:
            line.scan.startedAt === null ? (
              <>
                {text(` queued ${formatRelativeDate(line.scan.submittedAt)}`, muted())}
                {text(" ●", muted())}
              </>
            ) : (
              <>
                {text(` running ${formatRelativeDate(line.scan.startedAt)}`, muted())}
                {text(" ●", statusColor(t(), "running"))}
              </>
            ),
        };
      case "analysis": {
        const { analysis } = line;
        const mark = analysis.gate === "failed" ? "✗" : analysis.gate === "passed" ? "✓" : "·";
        return {
          // As a CI run's: its branch (its project in front when there are several). An earlier one of the commit:
          // when,
          // and the build its pipeline named muted after it (what tells a build run again apart).
          label: line.earlier ? formatRelativeDate(analysis.date) : sonarRunName(analysis, several()),
          tail: line.earlier && analysis.build ? `  ${analysis.build}` : undefined,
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
      case "build":
        // Muted, as an issue's facts; Enter copies it.
        return {
          label: `Build ${line.build}`,
          labelColor: muted(),
          right: copiedId() === key ? copiedMark() : undefined,
        };
      case "conditions":
        return { label: "Conditions" };
      case "condition": {
        // What was measured and the gate's threshold, muted, then its mark on the right, as a job's.
        const { condition, widths } = line;
        return {
          label: sonarConditionName(condition.metric),
          right: (
            <>
              {text(` ${line.value.padStart(widths.value)} / ${line.threshold.padEnd(widths.threshold)}`, muted())}
              {text(` ${condition.passed ? "✓" : "✗"}`, condition.passed ? t().success : t().error)}
            </>
          ),
        };
      }
      case "measures":
        return { label: "Measures" };
      case "measure": {
        // The count or the percent, muted; then the rating's letter in its color on the right, where the marks stand.
        return {
          label: line.label,
          right: (
            <>
              {text(` ${measureNumber(line).padStart(line.widths.number)}`, muted())}
              {text(` ${line.rating ?? " "}`, line.rating ? ratingColor(t(), line.rating) : muted())}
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
      {/* Muted while Sonar can't be asked, as the other providers' rows: no cursor stop then. */}
      <TabControlRow
        rows={tabRows}
        id={RELOAD}
        index={indexOf(RELOAD)}
        label={data() ? "Reload commit" : "Load commit"}
        status={reloadBusy() ? BUSY.fetchingAnalyses : undefined}
        disabled={reloadBusy() || !reloadEnabled()}
        mouseEnabled={props.mouseEnabled}
        rowRef={rowRef(RELOAD)}
      />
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
        {/* As a CI tab's `total builds`: every analysis of the commit, the earlier ones too, not a scan still to come. */}
        <ProviderSummaryRow label="total analyses" count={data()?.analyses.length ?? 0} />
      </Show>
      <For each={rows()}>
        {row => {
          // A memo, so the elements it makes are made once, under the row: a label read from a mouse handler makes
          // none.
          const view = createMemo(() => parts(row.value, row.key));
          return (
            <SonarTreeRow
              rows={tabRows}
              row={row}
              index={indexOf(row.key)}
              rowRef={rowRef(row.key)}
              mouseEnabled={props.mouseEnabled}
              label={view().label}
              labelColor={view().labelColor}
              tail={"tail" in view() ? view().tail : undefined}
              right={view().right}
            />
          );
        }}
      </For>
    </box>
  );
}
