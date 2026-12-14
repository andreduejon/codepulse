/**
 * Sonar's Quality tab, a tree as the other tabs' are: a scan still waiting in Sonar's queue, then each project's
 * and branch's newest analysis of the commit, with its gate's conditions and what it measured, and the earlier analyses
 * of the commit folded below. `Copy analysis as JSON` copies it all, for
 * a reader or an AI assistant. `o` on an analysis opens it on the server.
 */
import { createEffect, createMemo, For, Show } from "solid-js";
import { hasSeveralProjects, latestAnalyses, sonarRunName } from "../../../core/sonar/commit-data";
import { sonarConditionName } from "../../../core/sonar/conditions";
import { SONAR_ANALYSIS_COPY } from "../../../core/sonar/copies";
import type { SonarCommitData, SonarGate } from "../../../core/sonar/types";
import { CopiedBadge } from "../../components/copied-badge";
import { createRememberedSignal } from "../../hooks/detail-memory";
import { useClipboard } from "../../hooks/use-clipboard";
import { useCopyPrompt } from "../../hooks/use-copy-prompt";
import { useT } from "../../hooks/use-t";
import { BUSY } from "../../utils/busy-text";
import { formatRelativeDate } from "../../utils/date";
import { statusColor } from "../../utils/status-color";
import { ProviderSummaryRow } from "../shared/detail-rows";
import { type DetailTabNavProps, toggleInSet, useCommitReload, useDetailTree } from "../shared/detail-tree";
import { useOpenRowShortcut } from "../shared/open-row";
import { TabControlRow, useTabRows } from "../shared/tab-controls";
import { ratingColor } from "./colors";
import { type GateLine, measureNumber, qualityGateJson, qualityGateTree } from "./quality-gate-model";
import { treeRows } from "./tree";
import { SonarTreeRow } from "./tree-row";

export interface SonarQualityGateTabProps extends DetailTabNavProps {
  sha: string;
  getCommitData: (sha: string) => SonarCommitData | null;
  fetchCommitData?: (sha: string, force?: boolean) => Promise<void>;
  /** How many projects are configured: with several, a row names its project before its branch. */
  projectCount?: () => number;
  unavailableReason?: string | null;
  loading?: boolean;
  /** The analysis the tab is shown for (the Dashboard's event), and its mark's color. */
  target?: string;
  targetColor?: string;
}

const RELOAD = "reload";
const COPY = "copyJson";

export function SonarQualityGateTab(props: Readonly<SonarQualityGateTabProps>) {
  const t = useT();
  const { copiedId, copyToClipboard } = useClipboard();
  const addPrompt = useCopyPrompt();
  const data = () => props.getCommitData(props.sha);
  const several = () => hasSeveralProjects(data(), props.projectCount?.() ?? 0);
  const reloadEnabled = () => !props.unavailableReason;
  const { busy: reloadBusy, reload } = useCommitReload({
    sha: () => props.sha,
    fetchCommitData: props.fetchCommitData,
    loading: () => props.loading,
    unavailable: () => props.unavailableReason,
  });

  const [toggled, setToggled] = createRememberedSignal(
    props.memory,
    "gate.toggled",
    () => props.sha,
    () => new Set<string>(),
  );
  const targeted = props.memory?.("gate.targeted", () => ({ id: null as string | null })) ?? { id: null };
  const toggle = (key: string) => setToggled(prev => toggleInSet(prev, key));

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
    } else if (row === COPY) copyToClipboard(addPrompt(SONAR_ANALYSIS_COPY, qualityGateJson(props.sha, data())), COPY);
    else if (row?.value.kind === "build") copyToClipboard(row.value.build, row.key);
    else if (row && row.open !== null) toggle(row.key);
    return false;
  };
  const tabRows = useTabRows(props, activate, RELOAD, () => reloadBusy() || !reloadEnabled());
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
  // Another commit starts from each node's default.
  createEffect(() => {
    const row = current();
    if (!props.detailFocused() || !row) props.setDetailCursorAction(null);
    else if (row === RELOAD)
      props.setDetailCursorAction(reloadEnabled() && !reloadBusy() ? (data() ? "reload" : "load") : null);
    else if (row === COPY || row.value.kind === "build") props.setDetailCursorAction("copy");
    else props.setDetailCursorAction(row.open === null ? null : row.open ? "collapse" : "expand");
  });

  // The Dashboard's analysis or scan: the cursor starts on it, once (toggles and refreshes leave the cursor be). An
  // earlier analysis of the commit opens its folded node first.
  createEffect(() => {
    const target = props.target;
    if (!target || !props.detailFocused()) return;
    const id = `${props.sha}\0${target}`;
    if (targeted.id === id) return;
    const key = keys().find(k => k === target || k === `queued:${target}` || k.endsWith(`:earlier:${target}`));
    if (key) {
      targeted.id = id;
      props.setDetailCursorIndex(indexOf(key));
      props.navRef?.scrollToCursor?.();
      return;
    }
    // An earlier analysis of the commit: its newest analysis's node and its folded Earlier node open, once each.
    const earlier = data()?.analyses.find(a => a.key === target);
    const newest = earlier
      ? latestAnalyses(data()?.analyses ?? []).find(
          a => a.project === earlier.project && a.sonarBranch === earlier.sonarBranch,
        )
      : undefined;
    if (!newest || newest.key === target) return;
    const closed = (node: string) => rows().some(r => r.key === node && r.open === false);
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
          right: copiedId() === key ? <CopiedBadge selectable={!props.mouseEnabled} /> : undefined,
        };
      case "conditions":
        return { label: "Conditions" };
      case "condition":
        return {
          label: sonarConditionName(line.condition.metric),
          right: (
            <>
              {text(
                ` ${line.value.padStart(line.widths.value)} / ${line.threshold.padEnd(line.widths.threshold)}`,
                muted(),
              )}
              {text(` ${line.condition.passed ? "✓" : "✗"}`, line.condition.passed ? t().success : t().error)}
            </>
          ),
        };
      case "measures":
        return { label: "Measures" };
      case "measure":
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
      case "earlier":
        return { label: "Earlier analyses of this commit", right: text(` ${line.count}`, muted()) };
    }
    return { label: key };
  };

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
        rowRef={tree.ref(RELOAD)}
      />
      <Show when={data()}>
        <TabControlRow
          rows={tabRows}
          id={COPY}
          index={indexOf(COPY)}
          label={SONAR_ANALYSIS_COPY.label}
          copied={copiedId() === COPY}
          mouseEnabled={props.mouseEnabled}
          rowRef={tree.ref(COPY)}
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
              rowRef={tree.ref(row.key)}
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
