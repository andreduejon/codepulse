import type { ScrollBoxRenderable } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { createEffect, createMemo, createSelector, createSignal, For, Show, untrack } from "solid-js";
import { computeBrightColumns, computeSingleViewportOffset } from "../../core/git/graph";
import type { Commit } from "../../core/git/types";
import { hasGraphColumns } from "../constants";
import { useAppState } from "../context/state";
import { useScrollWindow } from "../hooks/use-scroll-window";
import { useT } from "../hooks/use-t";
import { useTerminalDimensions } from "../hooks/use-terminal-dimensions";
import type { RefOpens } from "../providers/module";
import { doubleClicks, dropRepeatSelection } from "../utils/double-click";
import { scheduleScrollIntoView, useScrollSchedule } from "../utils/scroll";
import { cutTo, FitText } from "./fit-text";
import { useGraphGeometry } from "./graph-geometry";
import { GraphLine, graphRowHeight, linesAboveCommit } from "./graph-line";
import { useHoverTip } from "./hover-tip";

export default function GraphView(
  props: Readonly<{
    onLoadMore?: () => void;
    /** Read the next page without showing it: the cursor nears the end, and `onLoadMore` will want it. */
    onReadAhead?: () => void;
    scrollboxRef?: (el: ScrollBoxRenderable) => void;
    suppressAutoScroll?: () => boolean;
    mouseEnabled?: () => boolean;
    onSelectRow?: (index: number) => void;
    /**
     * A double click on a row, after it selected the row: its details, as Enter; a click on a badge or column that
     * opens something, on it (`opens`: its tab and entry).
     */
    onOpenRow?: (index: number, opens?: RefOpens) => void;
    /** A click on a commit's node: it selects the row and turns ancestry mode on there, or off. */
    onClickNode?: (index: number) => void;
  }>,
) {
  const { state } = useAppState();
  const isDoubleClick = doubleClicks();
  /** What a click opens is on screen: the tooltip that said so goes, and what came with it (a merge preview). */
  const hoverTip = useHoverTip();
  const openRow = (index: number, opens: RefOpens | undefined) => {
    hoverTip(null);
    props.onOpenRow?.(index, opens);
  };
  const renderer = useRenderer();
  const t = useT();
  const dimensions = useTerminalDimensions();

  // For each row, compute which columns stay bright when ancestry highlighting
  // is active. Delegates to the pure `computeBrightColumns` function.
  const brightColumnsByHash = createMemo(() => {
    const aSet = state.ancestrySet();
    return aSet === null ? null : computeBrightColumns(aSet, state.graphRows());
  });
  // Single viewport offset: reacts to the highlighted commit's node column.
  // All rows share the same offset, giving a horizontal "scroll" effect.
  const [viewportOffset, setViewportOffset] = createSignal(0);

  let scrollboxRef: ScrollBoxRenderable | undefined;
  /** Only the rows near the screen are mounted: the others take their height as empty space. */
  const rowWindow = useScrollWindow({
    heights: () => {
      const rows = state.graphRows();
      return rows.map((row, index) => graphRowHeight(row, index === rows.length - 1));
    },
    screenHeight: () => dimensions().height,
    // A row taller than the screen (a branch junction's fan-out) shows its commit's line.
    focusLine: index => {
      const row = state.graphRows()[index];
      return row ? linesAboveCommit(row) : 0;
    },
  });
  const shownRows = createMemo(() => {
    const { start, end } = rowWindow.range();
    return state.graphRows().slice(start, end);
  });
  const scrollSchedule = useScrollSchedule();

  createEffect(() => {
    const rows = state.graphRows();
    const idx = state.cursorIndex();
    const maxCols = state.maxGraphColumns();
    const limit = state.graphLaneLimit();
    if (maxCols <= limit || idx < 0 || idx >= rows.length) {
      setViewportOffset(0);
      return;
    }
    setViewportOffset(prev => computeSingleViewportOffset(prev, rows[idx].nodeColumn, limit, maxCols));
  });

  /** Scroll the row at `idx` into view (again after the next layout when its lines aren't there yet). */
  const scrollRowIntoView = (idx: number) =>
    scheduleScrollIntoView(scrollSchedule, () => rowWindow.scrollIntoView(idx));

  // Scroll the target row into view (triggered by keyboard nav / selection), and again once a shown load ends: its rows
  // are new, and the target may be the same row as before.
  createEffect(() => {
    if (props.suppressAutoScroll?.() || state.loading()) return;
    const idx = state.scrollTargetIndex();
    if (idx >= 0) scrollRowIntoView(idx);
  });

  // Trigger pagination when cursor approaches the end of loaded rows.
  // Only fires when there are more commits to load and no load is in progress.
  const LOAD_MORE_THRESHOLD = 5;
  /** Within half a page of the end, the next page is read ahead: Git has read it by the time the cursor gets there. */
  const readAheadRows = () => Math.max(LOAD_MORE_THRESHOLD, state.maxCount() / 2);
  /** Cursor position when a history page failed: no automatic retry until the cursor moves (or the wheel scrolls). */
  let failedAtCursor: number | null = null;
  createEffect(() => {
    failedAtCursor = state.historyError() ? untrack(() => state.cursorIndex()) : null;
  });
  createEffect(() => {
    const idx = state.cursorIndex();
    const total = state.graphRows().length;
    if (total === 0 || !state.hasMore() || state.fetching()) return;
    if (state.historyError() && idx === failedAtCursor) return;
    if (idx >= total - LOAD_MORE_THRESHOLD) props.onLoadMore?.();
    else if (idx >= total - readAheadRows()) props.onReadAhead?.();
  });

  // createSelector reduces cursor move re-evaluations from O(N) rows to 2.
  const isActive = createSelector(() => state.cursorIndex());
  /** What the shown provider holds for commits the graph doesn't show (OpenShift: namespaces running older ones). */
  const { viewportActive, graphWidth, columnWidths, providerColumns } = useGraphGeometry();
  /** The loaded commits' hashes, built again only when the commits change (not on each badge change). */
  let loaded: { commits: readonly Commit[]; hashes: Set<string> } | undefined;
  const loadedHashes = (commits: readonly Commit[]) => {
    if (loaded?.commits !== commits) loaded = { commits, hashes: new Set(commits.map(c => c.hash.toLowerCase())) };
    return loaded.hashes;
  };
  const unseenDeployments = createMemo(() => {
    const unseen = providerColumns()?.unseen;
    // Without it the memo stops reading the commits: a lookup kept would hold a history a reload replaced.
    if (!unseen) loaded = undefined;
    return unseen ? unseen(loadedHashes(state.commits()), state.graphBadges()) : null;
  });

  return (
    <scrollbox
      ref={el => {
        scrollboxRef = el;
        rowWindow.attach(el);
        props.scrollboxRef?.(el);
      }}
      flexGrow={1}
      scrollY
      scrollX={false}
      verticalScrollbarOptions={{ visible: false }}
      onSizeChange={() => {
        // A smaller terminal can leave the selected row below the screen: bring it back into view, once this layout
        // pass has given the rows and the viewport their new places.
        queueMicrotask(() => {
          const idx = state.scrollTargetIndex();
          if (!scrollboxRef?.isDestroyed && idx >= 0 && !props.suppressAutoScroll?.()) scrollRowIntoView(idx);
        });
      }}
      onMouseScroll={event => {
        if (event.scroll?.direction !== "down" || props.mouseEnabled?.() === false) return;
        // OpenTUI applies wheel scrolling after this handler; inspect the updated viewport.
        queueMicrotask(() => {
          const sb = scrollboxRef;
          if (!sb || sb.isDestroyed || props.mouseEnabled?.() === false) return;
          if (state.loading() || state.fetching() || !state.hasMore() || state.graphRows().length === 0) return;
          const below = sb.scrollHeight - sb.scrollTop - sb.viewport.height;
          if (below <= LOAD_MORE_THRESHOLD) props.onLoadMore?.();
          else if (below <= readAheadRows()) props.onReadAhead?.();
        });
      }}
    >
      {/* A row's mouse event passes this box on its way to the scrollbox, which takes the wheel: while the mouse is
          off (a dialog open) it stops here. */}
      <box
        flexDirection="column"
        flexGrow={1}
        onMouse={event => {
          if (props.mouseEnabled?.() === false) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <Show when={!state.loading()}>
          <box height={rowWindow.before()} flexShrink={0} />
          <For each={shownRows()}>
            {(row, shownIndex) => {
              // One value for the row: the window moving and the row's place in it change together.
              const index = createMemo(() => rowWindow.range().start + shownIndex());
              return (
                <GraphLine
                  row={row}
                  index={index()}
                  active={isActive(index())}
                  isLast={index() === state.graphRows().length - 1}
                  terminalWidth={() => dimensions().width}
                  noColumns={() => !hasGraphColumns(dimensions().width)}
                  mouseEnabled={props.mouseEnabled}
                  onClick={(_event, opens, onNode) => {
                    if (props.mouseEnabled?.() === false) return;
                    if (onNode && props.onClickNode) {
                      // The second click of a double-click opens the commit, as on the row: ancestry stays as the
                      // first click set it.
                      if (isDoubleClick(row.commit.hash)) openRow(index(), undefined);
                      else props.onClickNode(index());
                      dropRepeatSelection(renderer);
                      return;
                    }
                    props.onSelectRow?.(index());
                    if (opens || isDoubleClick(row.commit.hash)) openRow(index(), opens);
                    dropRepeatSelection(renderer);
                  }}
                  viewportOffset={viewportOffset}
                  ancestryActive={() => brightColumnsByHash() !== null}
                  isDimmedByAncestry={() => {
                    const aSet = state.ancestrySet();
                    return aSet !== null && !aSet.has(row.commit.hash);
                  }}
                  isDimmedByHighlight={() => {
                    const mode = state.highlightMode();
                    if (mode === "ancestry" || mode === null) return false;
                    const hSet = state.highlightSet();
                    return hSet !== null && !hSet.has(row.commit.hash);
                  }}
                  brightColumns={() => brightColumnsByHash()?.vertical.get(row.commit.hash)}
                  brightFanOutVerticals={() => brightColumnsByHash()?.fanOutVertical.get(row.commit.hash)}
                  brightFanOutHorizontals={() => brightColumnsByHash()?.fanOutHorizontal.get(row.commit.hash)}
                  brightCommitHorizontals={() => brightColumnsByHash()?.commitHorizontal.get(row.commit.hash)}
                  fanOutNodeFrom={() => brightColumnsByHash()?.fanOutNodeFrom.get(row.commit.hash)}
                  columnWidths={columnWidths}
                  graphWidth={graphWidth}
                  viewportActive={viewportActive}
                />
              );
            }}
          </For>
          <box height={rowWindow.after()} flexShrink={0} />
          <Show when={state.historyError()}>
            <box flexDirection="row" paddingLeft={2} height={1} flexShrink={0}>
              <FitText fg={t().warning}>
                {width => cutTo("Could not load more history. Scroll to the end to retry.", width)}
              </FitText>
            </box>
          </Show>
          <Show when={unseenDeployments()}>
            {text => (
              <box flexDirection="row" paddingLeft={2} height={1} flexShrink={0}>
                <FitText fg={t().foregroundMuted}>{width => cutTo(text(), width)}</FitText>
              </box>
            )}
          </Show>
        </Show>
      </box>
    </scrollbox>
  );
}
