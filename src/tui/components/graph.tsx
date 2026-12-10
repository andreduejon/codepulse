import {
  type BoxRenderable,
  MouseButton,
  type MouseEvent,
  type Renderable,
  type ScrollBoxRenderable,
  type StyledText,
  type TextRenderable,
} from "@opentui/core";
import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import { createEffect, createMemo, createSelector, createSignal, For, Show, untrack } from "solid-js";
import { commitRowHasConnections, computeBrightColumns, computeSingleViewportOffset } from "../../core/git/graph";
import type { GraphRow } from "../../core/git/types";
import type { GraphBadge } from "../../core/provider-model";
import {
  AUTHOR_COL_WIDTH,
  COMPACT_THRESHOLD_WIDTH,
  DATE_COL_WIDTH,
  DETAIL_PANEL_WIDTH_FRACTION,
  HASH_COL_WIDTH,
  UNCOMMITTED_PLACEHOLDER,
} from "../constants";
import { useAppState } from "../context/state";
import { layoutBadges, rowBadges } from "../graph/badge-layout";
import { dimGraphChars } from "../graph/dim";
import { type GraphLinePart, withMergePreview } from "../graph/merge-preview";
import {
  type GraphChar,
  getColorForColumn,
  renderConnectorRow,
  renderFanOutRow,
  renderGraphRow,
} from "../graph/render";
import { edgeMarks, sliceGraphToViewport } from "../graph/viewport";
import { useScrollWindow } from "../hooks/use-scroll-window";
import { useT } from "../hooks/use-t";
import { GIT_WIDTHS, type GraphColumnWidths } from "../providers/graph-column-widths";
import { badgeOf, useGraphColumns } from "../providers/graph-columns-context";
import type { ColumnOpens, ProviderGraphColumns, RefOpens } from "../providers/module";
import { ScrollingLabel } from "../providers/shared/detail-rows";
import { formatDateTime, formatRelativeDate } from "../utils/date";
import { doubleClicks, dropRepeatSelection } from "../utils/double-click";
import { scheduleScrollIntoView, useScrollSchedule } from "../utils/scroll";
import { GraphRowBadges } from "./graph-row-badges";
import { graphCharsToContent } from "./graph-text";
import { useHoverTip } from "./hover-tip";

function useGraphDimensions(maxGraphColumns: () => number, laneLimit: () => number) {
  const effectiveGraphColumns = () => Math.min(maxGraphColumns(), laneLimit());
  const viewportActive = () => maxGraphColumns() > laneLimit();
  const graphWidth = () => Math.max(effectiveGraphColumns() * 2 + 1 + (viewportActive() ? 4 : 0), 6);
  return { effectiveGraphColumns, viewportActive, graphWidth };
}

const NO_COLUMN_OPENS: ColumnOpens = [undefined, undefined];
const MIN_SUBJECT_WIDTH = 20;
const MIN_REFS_WIDTH = 16;
const NO_BADGES = new Map<string, GraphBadge>();
const subjectKeeps = (description: number) => Math.max(MIN_SUBJECT_WIDTH, Math.ceil(description / 2));

function graphPanelWidth(terminalWidth: number): number {
  const detailPanelWidth =
    terminalWidth >= COMPACT_THRESHOLD_WIDTH
      ? Math.max(Math.floor(terminalWidth * DETAIL_PANEL_WIDTH_FRACTION), 60)
      : 0;
  return terminalWidth - detailPanelWidth - 4;
}

const rowTextRoom = (terminalWidth: number, graphWidth: number) =>
  graphPanelWidth(terminalWidth) - graphWidth - HASH_COL_WIDTH - 3;

function budgetedColumnWidths(
  columns: ProviderGraphColumns | null,
  badges: ReadonlyMap<string, GraphBadge>,
  terminalWidth: number,
  graphWidth: number,
): GraphColumnWidths {
  if (!columns) return GIT_WIDTHS;
  const wanted = columns.widths(badges);
  const base = columns.widths(NO_BADGES);
  const room = Math.max(
    base.first + base.second,
    rowTextRoom(terminalWidth, graphWidth) - MIN_SUBJECT_WIDTH - MIN_REFS_WIDTH,
  );
  let excess = wanted.first + wanted.second - room;
  if (excess <= 0) return wanted;
  const first = Math.max(base.first, wanted.first - excess);
  excess -= wanted.first - first;
  return { first, second: Math.max(base.second, wanted.second - excess) };
}

export function ColumnHeader(props: Readonly<{ mouseEnabled?: () => boolean; onFocus?: () => void }> = {}) {
  const t = useT();
  const { state } = useAppState();
  const [hovered, setHovered] = createSignal(false);
  const color = () =>
    !state.detailFocused()
      ? t().accent
      : hovered() && props.mouseEnabled?.() !== false
        ? t().foreground
        : t().foregroundMuted;
  const providerColumns = useGraphColumns();
  const dimensions = useTerminalDimensions();
  const { graphWidth } = useGraphDimensions(
    () => state.maxGraphColumns() + (state.mergePreviewSpan()?.extra ? 1 : 0),
    state.graphLaneLimit,
  );
  const columnWidths = () =>
    budgetedColumnWidths(providerColumns(), state.graphBadges(), dimensions().width, graphWidth());

  return (
    <box
      flexDirection="column"
      width="100%"
      flexShrink={0}
      onMouseOver={() => setHovered(true)}
      onMouseOut={() => setHovered(false)}
      onMouseDown={(event: MouseEvent) => {
        if (event.button !== MouseButton.LEFT || props.mouseEnabled?.() === false) return;
        event.preventDefault();
        props.onFocus?.();
      }}
    >
      <box flexDirection="row" width="100%" border={["top"]} borderStyle="single" borderColor={color()}>
        <text flexShrink={0} width={graphWidth()} wrapMode="none" fg={color()}>
          <strong>{"Graph "}</strong>
        </text>
        <box flexShrink={0} width={HASH_COL_WIDTH} paddingLeft={1}>
          <text wrapMode="none" truncate fg={color()}>
            <strong>Commit</strong>
          </text>
        </box>
        <box flexDirection="row" flexGrow={1} flexShrink={1} paddingLeft={1} paddingRight={2}>
          <text flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={color()}>
            <strong>Description</strong>
          </text>
        </box>
        <Show
          when={providerColumns()}
          keyed
          fallback={
            <>
              <box flexShrink={0} width={AUTHOR_COL_WIDTH} paddingRight={2}>
                <text wrapMode="none" truncate fg={color()}>
                  <strong>Author</strong>
                </text>
              </box>
              <box flexShrink={0} width={DATE_COL_WIDTH}>
                <text wrapMode="none" truncate fg={color()}>
                  <strong>Date</strong>
                </text>
              </box>
            </>
          }
        >
          {columns => <columns.Headers {...columnWidths()} color={color()} />}
        </Show>
      </box>
      <box width="100%" border={["top"]} borderStyle="single" borderColor={t().border} />
    </box>
  );
}

// StyledText must be assigned via ref so Solid's reconciler doesn't stringify it.
function ConnectorRow(props: Readonly<{ content: () => StyledText; width?: number }>) {
  let textRef: TextRenderable | undefined;
  createEffect(() => {
    if (textRef) textRef.content = props.content();
  });
  return (
    <box flexDirection="row" width="100%">
      <text ref={textRef} flexShrink={0} wrapMode="none" truncate width={props.width} />
    </box>
  );
}

function GraphLine(
  props: Readonly<{
    row: GraphRow;
    index: number;
    active: boolean;
    isLast: boolean;
    terminalWidth: () => number;
    onMouseDown: (event: MouseEvent, opens: RefOpens | undefined) => void;
    mouseEnabled?: () => boolean;
    viewportOffset: () => number;
    ancestryActive: () => boolean;
    isDimmedByAncestry: () => boolean;
    isDimmedByHighlight: () => boolean;
    brightColumns: () => Set<number> | undefined;
    brightFanOutHorizontals: () => Map<number, Set<number>> | undefined;
    brightFanOutVerticals: () => Set<number> | undefined;
    brightCommitHorizontals: () => Set<number> | undefined;
    fanOutNodeFrom: () => number | undefined;
    columnWidths: () => GraphColumnWidths;
    graphWidth: () => number;
    viewportActive: () => boolean;
  }>,
) {
  const t = useT();
  const { state } = useAppState();
  const [hovered, setHovered] = createSignal(false);
  const providerColumns = useGraphColumns();
  const columnWidths = () => props.columnWidths();
  const commit = () => props.row.commit;
  const graphWidth = () => props.graphWidth();
  const rowBadge = createMemo(() => badgeOf(state.graphBadges(), commit().hash));
  const renderOpts = () => ({
    themeColors: t().graphColors,
    padToColumns: state.maxGraphColumns(),
    padColor: t().foregroundMuted,
  });

  // Must precede fullGraphChars (createMemo evaluates eagerly).
  const isUncommitted = () => commit().refs.some(r => r.type === "uncommitted");
  const isDimmed = () => isUncommitted() || props.isDimmedByAncestry() || props.isDimmedByHighlight();
  const laneColor = () => getColorForColumn(props.row.nodeColor, t().graphColors);

  const dimChars = (
    chars: GraphChar[],
    hBright?: Set<number>,
    extraVertical?: Set<number>,
    nodeColumnDim = false,
    pathTurnColumn?: number,
  ): GraphChar[] => {
    let vBright = props.brightColumns();
    if (nodeColumnDim && vBright?.has(props.row.nodeColumn)) {
      vBright = new Set(vBright);
      vBright.delete(props.row.nodeColumn);
    }
    if (extraVertical && extraVertical.size > 0) vBright = new Set([...(vBright ?? []), ...extraVertical]);
    const mode = state.highlightMode();
    return dimGraphChars(chars, t().foregroundMuted, {
      isUncommitted: isUncommitted(),
      ancestryActive: props.ancestryActive(),
      brightColumns: vBright,
      brightHorizontal: hBright,
      highlightActive: mode === "search" || mode === "path",
      highlightDimmed: props.isDimmedByHighlight(),
      nodeColumn: props.row.nodeColumn,
      pathTurnColumn,
    });
  };

  // Split expensive full-width render from cheap viewport slicing so viewportOffset changes reuse these memos.
  const fullGraphChars = createMemo(() =>
    dimChars(renderGraphRow(props.row, renderOpts()), props.brightCommitHorizontals()),
  );
  const fullConnectorChars = createMemo(() => dimChars(renderConnectorRow(props.row, renderOpts())));

  const frameRow = (full: GraphChar[], nodeColumn: number | null): GraphChar[] => {
    if (!props.viewportActive()) return full;
    const offset = props.viewportOffset();
    const marks = edgeMarks(
      full,
      offset,
      state.graphLaneLimit(),
      state.maxGraphColumns(),
      nodeColumn,
      t().foregroundMuted,
    );
    return [
      ...marks.left,
      ...sliceGraphToViewport(full, offset, state.graphLaneLimit(), props.row, renderOpts()),
      ...marks.right,
    ];
  };

  const withPreview = (chars: GraphChar[], part: GraphLinePart) =>
    withMergePreview(chars, state.mergePreviewSpan(), props.index, part, t().foregroundMuted);
  const graphContent = () =>
    graphCharsToContent(frameRow(withPreview(fullGraphChars(), "commit"), props.row.nodeColumn));
  const connectorContent = () => graphCharsToContent(frameRow(withPreview(fullConnectorChars(), "below"), null));
  const canMergeFanOut = () => !!(props.row.fanOutRows?.length && !rowHasConnections(props.row));

  const fullFanOutChars = createMemo(() => {
    const foRows = props.row.fanOutRows;
    if (!foRows || foRows.length === 0) return [];
    const foHBrightMap = props.brightFanOutHorizontals();
    const foVBright = props.brightFanOutVerticals();
    const nodeFrom = props.fanOutNodeFrom();
    const lastIsCommitRow = canMergeFanOut();
    return foRows.map((foConnectors, idx) => {
      const isCommitRow = lastIsCommitRow && idx === foRows.length - 1;
      const hBright = foHBrightMap?.get(idx);
      const turns = !isCommitRow && idx === nodeFrom && [...(hBright ?? [])].some(col => col !== props.row.nodeColumn);
      return dimChars(
        renderFanOutRow(foConnectors, renderOpts(), props.row.nodeColumn, isCommitRow),
        hBright,
        foVBright,
        !isCommitRow && (nodeFrom === undefined || idx < nodeFrom),
        turns ? props.row.nodeColumn : undefined,
      );
    });
  });

  const fanOutDisplay = createMemo(() =>
    buildFanOutDisplay(fullFanOutChars(), canMergeFanOut(), graphContent, (chars, isCommitRow) =>
      frameRow(withPreview(chars, isCommitRow ? "commit" : "above"), isCommitRow ? props.row.nodeColumn : null),
    ),
  );

  let graphTextRef: TextRenderable | undefined;
  createEffect(() => {
    if (graphTextRef) graphTextRef.content = fanOutDisplay().commitRowGraphContent;
  });

  const visibleRefs = createMemo(() =>
    rowBadges(
      commit().refs,
      providerColumns()?.refs?.(commit().hash, rowBadge()) ?? [],
      state.activeProviderView() === "git",
    ),
  );
  const effectiveTextColor = () => (isDimmed() ? t().foregroundMuted : props.active ? t().accent : t().foreground);
  const secondaryColumnColor = () =>
    isDimmed() ? t().foregroundMuted : props.active ? t().accent : t().foregroundMuted;

  const refLayout = createMemo(() => {
    const description = rowTextRoom(props.terminalWidth(), graphWidth()) - columnWidths().first - columnWidths().second;
    return layoutBadges(visibleRefs(), description - subjectKeeps(description));
  });

  const subjectText = () => (isUncommitted() ? "Staged and unstaged changes in working tree" : commit().subject);
  const hoverTip = useHoverTip();
  const hoverSubject = (target: Renderable | null) => hoverTip(target, { text: subjectText() });

  let pointed: RefOpens | undefined;
  const point = (opens: RefOpens) => {
    pointed = opens;
  };
  let cellsBox: BoxRenderable | undefined;
  const columnOpens = (): ColumnOpens => providerColumns()?.opens?.(commit().hash, rowBadge()) ?? NO_COLUMN_OPENS;
  const pointColumn = (event: MouseEvent) => {
    if (!cellsBox) return;
    const tabs = columnOpens();
    const tab = event.x - cellsBox.x < columnWidths().first ? tabs[0] : tabs[1];
    if (tab) point({ tab });
  };
  const activeText = (v: string) =>
    props.active ? (
      <strong>
        <span>{v}</span>
      </strong>
    ) : (
      v
    );

  return (
    <box
      flexDirection="column"
      width="100%"
      backgroundColor={
        props.active || (hovered() && props.mouseEnabled?.() !== false) ? t().backgroundElement : undefined
      }
      onMouseDown={(event: MouseEvent) => {
        const opens = pointed;
        pointed = undefined;
        props.onMouseDown(event, opens);
      }}
      onMouseOver={() => setHovered(true)}
      onMouseOut={() => setHovered(false)}
    >
      <For each={fanOutDisplay().fanOutAboveContents}>
        {foContent => <ConnectorRow content={() => foContent} width={graphWidth()} />}
      </For>

      <box flexDirection="row" width="100%">
        <text ref={graphTextRef} flexShrink={0} width={graphWidth()} wrapMode="none" truncate />
        <box flexShrink={0} width={HASH_COL_WIDTH} paddingLeft={1} overflow="hidden">
          <text fg={secondaryColumnColor()} wrapMode="none" truncate>
            {activeText(commit().shortHash)}
          </text>
        </box>
        <box flexDirection="row" flexGrow={1} flexShrink={1} paddingLeft={1} paddingRight={2}>
          <Show when={visibleRefs().length > 0}>
            <GraphRowBadges
              layout={refLayout}
              laneColor={laneColor}
              dimmed={isDimmed}
              mouseEnabled={props.mouseEnabled}
              onPoint={point}
            />
          </Show>
          <ScrollingLabel
            text={subjectText()}
            active={!!props.active}
            bold={!!props.active}
            fg={effectiveTextColor()}
            onHover={hoverSubject}
          />
        </box>
        <Show
          when={providerColumns()}
          keyed
          fallback={
            <>
              <box flexShrink={0} width={AUTHOR_COL_WIDTH} paddingRight={2} overflow="hidden">
                <text
                  fg={secondaryColumnColor()}
                  wrapMode="none"
                  truncate
                  onMouseOver={(event: MouseEvent) =>
                    hoverTip(
                      event.target,
                      isUncommitted() ? null : { text: `${commit().author} <${commit().authorEmail}>` },
                    )
                  }
                  onMouseOut={() => hoverTip(null)}
                >
                  {activeText(isUncommitted() ? UNCOMMITTED_PLACEHOLDER : commit().author)}
                </text>
              </box>
              <box flexShrink={0} width={DATE_COL_WIDTH} overflow="hidden">
                <text
                  fg={secondaryColumnColor()}
                  wrapMode="none"
                  truncate
                  onMouseOver={(event: MouseEvent) =>
                    hoverTip(event.target, isUncommitted() ? null : { text: formatDateTime(commit().authorDate) })
                  }
                  onMouseOut={() => hoverTip(null)}
                >
                  {activeText(isUncommitted() ? UNCOMMITTED_PLACEHOLDER : formatRelativeDate(commit().authorDate))}
                </text>
              </box>
            </>
          }
        >
          {columns => (
            <box ref={cellsBox} flexDirection="row" flexShrink={0} onMouseDown={pointColumn}>
              <columns.Cells
                sha={commit().hash}
                badge={rowBadge()}
                uncommitted={isUncommitted()}
                active={props.active}
                dimmed={props.isDimmedByAncestry() || props.isDimmedByHighlight()}
                widths={columnWidths()}
                opens={columnOpens}
              />
            </box>
          )}
        </Show>
      </box>

      <Show when={!props.isLast}>
        <ConnectorRow content={connectorContent} width={graphWidth()} />
      </Show>
    </box>
  );
}

const rowHasConnections = (row: GraphRow) => row.hasConnections ?? commitRowHasConnections(row.connectors);

export function graphRowHeight(row: GraphRow, isLast: boolean): number {
  const fanOut = row.fanOutCount ?? row.fanOutRows?.length ?? 0;
  const above = fanOut > 0 && !rowHasConnections(row) ? fanOut - 1 : fanOut;
  return above + 1 + (isLast ? 0 : 1);
}

function buildFanOutDisplay(
  allFanOutChars: GraphChar[][],
  canMerge: boolean,
  normalGraphContent: () => StyledText,
  frame: (chars: GraphChar[], isCommitRow: boolean) => GraphChar[],
): { fanOutAboveContents: StyledText[]; commitRowGraphContent: StyledText } {
  if (allFanOutChars.length === 0) return { fanOutAboveContents: [], commitRowGraphContent: normalGraphContent() };
  const toContent = (chars: GraphChar[], isCommitRow: boolean) => graphCharsToContent(frame(chars, isCommitRow));
  if (canMerge) {
    const aboveContents = allFanOutChars.length <= 1 ? [] : allFanOutChars.slice(0, -1).map(c => toContent(c, false));
    return {
      fanOutAboveContents: aboveContents,
      commitRowGraphContent: toContent(allFanOutChars.at(-1) as GraphChar[], true),
    };
  }
  return {
    fanOutAboveContents: allFanOutChars.map(c => toContent(c, false)),
    commitRowGraphContent: normalGraphContent(),
  };
}

export default function GraphView(
  props: Readonly<{
    onLoadMore?: () => void;
    scrollboxRef?: (el: ScrollBoxRenderable) => void;
    suppressAutoScroll?: () => boolean;
    mouseEnabled?: () => boolean;
    onSelectRow?: (index: number) => void;
    onOpenRow?: (index: number, opens?: RefOpens) => void;
  }>,
) {
  const { state } = useAppState();
  const isDoubleClick = doubleClicks();
  const hoverTip = useHoverTip();
  const openRow = (index: number, opens: RefOpens | undefined) => {
    hoverTip(null);
    props.onOpenRow?.(index, opens);
  };
  const renderer = useRenderer();
  const t = useT();
  const dimensions = useTerminalDimensions();

  const brightColumnsByHash = createMemo(() => {
    const aSet = state.ancestrySet();
    return aSet === null ? null : computeBrightColumns(aSet, state.graphRows());
  });
  const [viewportOffset, setViewportOffset] = createSignal(0);

  let scrollboxRef: ScrollBoxRenderable | undefined;
  const rowWindow = useScrollWindow({
    heights: () => {
      const rows = state.graphRows();
      return rows.map((row, index) => graphRowHeight(row, index === rows.length - 1));
    },
    screenHeight: () => dimensions().height,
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

  const scrollRowIntoView = (idx: number) =>
    scheduleScrollIntoView(scrollSchedule, () => rowWindow.scrollIntoView(idx));

  createEffect(() => {
    if (props.suppressAutoScroll?.()) return;
    const idx = state.scrollTargetIndex();
    if (idx >= 0) scrollRowIntoView(idx);
  });

  const LOAD_MORE_THRESHOLD = 5;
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
  });

  // createSelector reduces cursor move re-evaluations from O(N) rows to 2.
  const isActive = createSelector(() => state.cursorIndex());
  const providerColumns = useGraphColumns();
  const { viewportActive, graphWidth } = useGraphDimensions(
    () => state.maxGraphColumns() + (state.mergePreviewSpan()?.extra ? 1 : 0),
    state.graphLaneLimit,
  );
  const columnWidths = createMemo(
    () => budgetedColumnWidths(providerColumns(), state.graphBadges(), dimensions().width, graphWidth()),
    undefined,
    { equals: (a, b) => a.first === b.first && a.second === b.second },
  );
  const unseenDeployments = createMemo(() => {
    const unseen = providerColumns()?.unseen;
    return unseen ? unseen(new Set(state.commits().map(c => c.hash.toLowerCase())), state.graphBadges()) : null;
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
        queueMicrotask(() => {
          const idx = state.scrollTargetIndex();
          if (!scrollboxRef?.isDestroyed && idx >= 0 && !props.suppressAutoScroll?.()) scrollRowIntoView(idx);
        });
      }}
      onMouseScroll={event => {
        if (event.scroll?.direction !== "down" || props.mouseEnabled?.() === false) return;
        queueMicrotask(() => {
          const sb = scrollboxRef;
          if (!sb || sb.isDestroyed || props.mouseEnabled?.() === false) return;
          if (state.loading() || state.fetching() || !state.hasMore() || state.graphRows().length === 0) return;
          if (sb.scrollHeight - sb.scrollTop - sb.viewport.height <= LOAD_MORE_THRESHOLD) props.onLoadMore?.();
        });
      }}
    >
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
              const index = () => rowWindow.range().start + shownIndex();
              return (
                <GraphLine
                  row={row}
                  index={index()}
                  active={isActive(index())}
                  isLast={index() === state.graphRows().length - 1}
                  terminalWidth={() => dimensions().width}
                  mouseEnabled={props.mouseEnabled}
                  onMouseDown={(event, opens) => {
                    if (event.button !== MouseButton.LEFT || props.mouseEnabled?.() === false) return;
                    event.preventDefault();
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
            <box paddingLeft={2} height={1} flexShrink={0}>
              <text wrapMode="none" truncate fg={t().warning}>
                Could not load more history. Scroll to the end to retry.
              </text>
            </box>
          </Show>
          <Show when={unseenDeployments()}>
            {text => (
              <box paddingLeft={2} height={1} flexShrink={0}>
                <text wrapMode="none" truncate fg={t().foregroundMuted}>
                  {text()}
                </text>
              </box>
            )}
          </Show>
        </Show>
      </box>
    </scrollbox>
  );
}
