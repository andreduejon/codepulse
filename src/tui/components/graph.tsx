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
import type { Commit, GraphRow } from "../../core/git/types";
import type { GraphBadge } from "../../core/provider-model";
import {
  AUTHOR_COL_WIDTH,
  COMPACT_THRESHOLD_WIDTH,
  DATE_COL_WIDTH,
  DETAIL_PANEL_WIDTH_FRACTION,
  HASH_COL_WIDTH,
  hasGraphColumns,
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

/** Shared graph dimension computations used by ColumnHeader and GraphLine. */
function useGraphDimensions(maxGraphColumns: () => number, laneLimit: () => number) {
  const effectiveGraphColumns = () => Math.min(maxGraphColumns(), laneLimit());
  const viewportActive = () => maxGraphColumns() > laneLimit();
  // While scrolling sideways, a 2-character mark column on each side (see `edgeMarks`).
  const graphWidth = () => Math.max(effectiveGraphColumns() * 2 + 1 + (viewportActive() ? 4 : 0), 6);
  return { effectiveGraphColumns, viewportActive, graphWidth };
}

const NO_COLUMN_OPENS: ColumnOpens = [undefined, undefined];
/** Below 90 columns: no column after the Description. */
const NO_COLUMNS: GraphColumnWidths = { first: 0, second: 0 };
/** The subject keeps at least this many columns before provider columns or ref badges take more. */
const MIN_SUBJECT_WIDTH = 20;
/** Provider columns also leave room for one shortened ref badge and a `+N` badge (8 + 3 and `+N` + 3). */
const MIN_REFS_WIDTH = 16;
const NO_BADGES = new Map<string, GraphBadge>();
/** What the subject keeps of a row's Description column from its ref badges: half of it, and at least 20 columns. */
const subjectKeeps = (description: number) => Math.max(MIN_SUBJECT_WIDTH, Math.ceil(description / 2));

/** Columns the graph panel gets: the terminal minus the sidebar (wide layout) and the panel's own padding. */
function graphPanelWidth(terminalWidth: number): number {
  // Detail panel box width = 25% of W (minWidth=60). Its paddingX=2 is internal, so it does NOT reduce the left
  // panel's allocated width. 4 = left panel paddingX=2 each side.
  const detailPanelWidth =
    terminalWidth >= COMPACT_THRESHOLD_WIDTH
      ? Math.max(Math.floor(terminalWidth * DETAIL_PANEL_WIDTH_FRACTION), 60)
      : 0;
  return terminalWidth - detailPanelWidth - 4;
}

/** Room for a row's refs, subject and the two right columns: after the graph, hash and description padding. */
const rowTextRoom = (terminalWidth: number, graphWidth: number) =>
  graphPanelWidth(terminalWidth) - graphWidth - HASH_COL_WIDTH - 3;

/**
 * Provider columns grow to fit their chips (their `widths`), but only into room beyond the subject's minimum;
 * past that they keep their base widths (chips then clip) rather than squeezing the subject out.
 */
function budgetedColumnWidths(
  columns: ProviderGraphColumns | null,
  badges: ReadonlyMap<string, GraphBadge>,
  terminalWidth: number,
  graphWidth: number,
  noColumns: boolean,
): GraphColumnWidths {
  if (noColumns) return NO_COLUMNS;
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

/**
 * The graph's column headers. A left click on them focuses the graph, as a click on a row does (and as a click on the
 * details' tabs focuses the details).
 */
export function ColumnHeader(props: Readonly<{ mouseEnabled?: () => boolean; onFocus?: () => void }> = {}) {
  const t = useT();
  const { state } = useAppState();
  const [hovered, setHovered] = createSignal(false);
  /** As the details' tabs: the accent with the focus, the text color under the mouse, else muted. */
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
  /** Provider columns grow to fit their widest chips (within budget); header, row and subject width share these. */
  const columnWidths = () =>
    budgetedColumnWidths(
      providerColumns(),
      state.graphBadges(),
      dimensions().width,
      graphWidth(),
      !hasGraphColumns(dimensions().width),
    );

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
        {/* Graph header */}
        <text flexShrink={0} width={graphWidth()} wrapMode="none" fg={color()}>
          <strong>{"Graph "}</strong>
        </text>
        {/* Commit hash */}
        <box flexShrink={0} width={HASH_COL_WIDTH} paddingLeft={1}>
          <text wrapMode="none" truncate fg={color()}>
            <strong>Commit</strong>
          </text>
        </box>
        {/* Description (commit message + refs) — box wrapper matches data row structure */}
        <box flexDirection="row" flexGrow={1} flexShrink={1} paddingLeft={1} paddingRight={2}>
          <text flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={color()}>
            <strong>Description</strong>
          </text>
        </box>
        {/* Author / Date columns — swapped for provider headers when in provider view, none below 90 columns */}
        <Show when={hasGraphColumns(dimensions().width)}>
          <Show
            when={providerColumns()}
            keyed
            fallback={
              <>
                {/* Author */}
                <box flexShrink={0} width={AUTHOR_COL_WIDTH} paddingRight={2}>
                  <text wrapMode="none" truncate fg={color()}>
                    <strong>Author</strong>
                  </text>
                </box>
                {/* Date */}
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
        </Show>
      </box>
      {/* Muted separator below headers */}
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
    /** Below 90 columns: no Author and Date, no provider's columns. */
    noColumns: () => boolean;
    /** With what the badge or column under the mouse opens on a click, if it is on one. */
    onMouseDown: (event: MouseEvent, opens: RefOpens | undefined) => void;
    mouseEnabled?: () => boolean;
    viewportOffset: () => number;
    /** Whether ancestry highlighting is currently active (any commit selected).
     *  Derived from brightColumnsByHash in the parent — avoids a second signal read. */
    ancestryActive: () => boolean;
    /** Whether this specific row should be dimmed by ancestry highlighting.
     *  True when ancestry is active AND this row is NOT in the first-parent chain. */
    isDimmedByAncestry: () => boolean;
    /** Whether this row is dimmed by search/path highlighting (non-ancestry).
     *  When true, the entire row (graph + text) is dimmed except the commit node. */
    isDimmedByHighlight: () => boolean;
    /** Set of column indices that should stay bright on this row (passthrough ancestry
     *  lanes). Undefined = ancestry inactive or this row has no passthrough lanes. */
    brightColumns: () => Set<number> | undefined;
    /** Per-fan-out-row horizontal bright columns. Map from fan-out row index to the set
     *  of column indices where ─, corners, and tees should stay bright. Only the specific
     *  fan-out row connecting an ancestry child to this parent gets brightened. */
    brightFanOutHorizontals: () => Map<number, Set<number>> | undefined;
    /** Extra vertical-bright columns that apply only to fan-out rows (not commit or
     *  connector rows). Used when the ancestry child's column passes through the
     *  parent's fan-out row as a ┼ crossing. */
    brightFanOutVerticals: () => Set<number> | undefined;
    /** Set of column indices where horizontal glyphs on the commit row itself should
     *  stay bright (ancestry connection via commit-row merge arms, not fan-out rows). */
    brightCommitHorizontals: () => Set<number> | undefined;
    /** The first fan-out row from which the node's column is bright (the ancestry path running down into the node);
     *  undefined: none, the rows above the node are its children's lanes joining. */
    fanOutNodeFrom: () => number | undefined;
    columnWidths: () => GraphColumnWidths;
    graphWidth: () => number;
    viewportActive: () => boolean;
  }>,
) {
  const t = useT();
  const { state } = useAppState();
  const [hovered, setHovered] = createSignal(false);
  /** The shown provider's two columns, in place of Author and Date; none in Git. */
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
  // Combined dimming: true when the row is dimmed by any highlight mode or is uncommitted
  const isDimmed = () => isUncommitted() || props.isDimmedByAncestry() || props.isDimmedByHighlight();
  // Node lane color — used for selective ancestry dimming (must be before dimChars).
  const laneColor = () => getColorForColumn(props.row.nodeColor, t().graphColors);

  /** Thin wrapper around the pure `dimGraphChars` function, binding reactive closure values. */
  const dimChars = (
    chars: GraphChar[],
    hBright?: Set<number>,
    extraVertical?: Set<number>,
    nodeColumnDim = false,
    pathTurnColumn?: number,
  ): GraphChar[] => {
    let vBright = props.brightColumns();
    // A fan-out line the ancestry path doesn't run down: the node's column there is its children's lanes joining.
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
      // For search/path highlighting: dim all graph chars uniformly (no per-column brightness).
      // Only the commit node stays bright on matching rows (handled separately below).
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

  /** A full-width row fitted to the viewport with its edge marks; `nodeColumn` is null for non-commit rows. */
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

  /** A line with the previewed merge drawn on it, when it runs here. */
  const withPreview = (chars: GraphChar[], part: GraphLinePart) =>
    withMergePreview(chars, state.mergePreviewSpan(), props.index, part, t().foregroundMuted);
  // Drawn on the full-width line, before it is fitted to a sideways-scrolled viewport.
  const graphContent = () =>
    graphCharsToContent(frameRow(withPreview(fullGraphChars(), "commit"), props.row.nodeColumn));
  const connectorContent = () => graphCharsToContent(frameRow(withPreview(fullConnectorChars(), "below"), null));
  const canMergeFanOut = () => !!(props.row.fanOutRows?.length && !rowHasConnections(props.row));

  // Full-width fan-out renders — memoized, NOT dependent on viewportOffset.
  // Each fan-out row gets its own horizontal bright set (if any) from
  // brightFanOutHorizontals — only the fan-out row connecting an ancestry child
  // to this parent's nodeColumn gets horizontal brightening.
  const fullFanOutChars = createMemo(() => {
    const foRows = props.row.fanOutRows;
    if (!foRows || foRows.length === 0) return [];
    const foHBrightMap = props.brightFanOutHorizontals();
    const foVBright = props.brightFanOutVerticals();
    const nodeFrom = props.fanOutNodeFrom();
    // The last row stands in for the commit's own row when the commit has no connections: only it draws the block.
    const lastIsCommitRow = canMergeFanOut();
    return foRows.map((foConnectors, idx) => {
      const isCommitRow = lastIsCommitRow && idx === foRows.length - 1;
      const hBright = foHBrightMap?.get(idx);
      // The line the path comes in on from another lane: it turns down the node's column there.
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

  // Derive fan-out display: rows above the commit + the commit row's graph content.
  // frameRow is passed as a callback to keep buildFanOutDisplay pure.
  const fanOutDisplay = createMemo(() =>
    buildFanOutDisplay(fullFanOutChars(), canMergeFanOut(), graphContent, (chars, isCommitRow) =>
      frameRow(withPreview(chars, isCommitRow ? "commit" : "above"), isCommitRow ? props.row.nodeColumn : null),
    ),
  );

  // Use refs to set StyledText content directly on TextRenderable,
  // bypassing the Solid reconciler which stringifies the content prop.
  let graphTextRef: TextRenderable | undefined;
  createEffect(() => {
    if (graphTextRef) graphTextRef.content = fanOutDisplay().commitRowGraphContent;
  });

  /** The row's badges: its Git refs, then the provider's names (OpenShift's namespaces, GitHub's pull requests). */
  const visibleRefs = createMemo(() =>
    rowBadges(
      commit().refs,
      providerColumns()?.refs?.(commit().hash, rowBadge()) ?? [],
      state.activeProviderView() === "git",
    ),
  );
  const effectiveTextColor = () => (isDimmed() ? t().foregroundMuted : props.active ? t().accent : t().foreground);
  // Secondary column color (author, date, hash).
  // Active → accent (bold applied separately). Otherwise, muted.
  // Dimmed rows always use muted.
  const secondaryColumnColor = () =>
    isDimmed() ? t().foregroundMuted : props.active ? t().accent : t().foregroundMuted;

  // The badges keep the subject at least half of the Description column (MIN_SUBJECT_WIDTH at least).
  const refLayout = createMemo(() => {
    const description = rowTextRoom(props.terminalWidth(), graphWidth()) - columnWidths().first - columnWidths().second;
    return layoutBadges(visibleRefs(), description - subjectKeeps(description));
  });

  const subjectText = () => (isUncommitted() ? "Staged and unstaged changes in working tree" : commit().subject);
  /** A cut subject, an author or a date under the mouse: the app's one tooltip shows it whole. */
  const hoverTip = useHoverTip();
  const hoverSubject = (target: Renderable | null) => hoverTip(target, { text: subjectText() });

  /**
   * What a click opens, named by what takes it first (a badge, a provider's column) as the click goes from it up to
   * the row: the row's handler reads it and starts over.
   */
  let pointed: RefOpens | undefined;
  const point = (opens: RefOpens) => {
    pointed = opens;
  };
  /** A click on the provider's columns: the tab the column under it counts (`opens`). */
  let cellsBox: BoxRenderable | undefined;
  /** What a click on each provider column opens: read on hover and click only. */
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

      {/* Commit row */}
      <box flexDirection="row" width="100%">
        {/* Graph part: styled via ref + StyledText to bypass reconciler stringification */}
        <text ref={graphTextRef} flexShrink={0} width={graphWidth()} wrapMode="none" truncate />
        {/* Short hash */}
        <box flexShrink={0} width={HASH_COL_WIDTH} paddingLeft={1} overflow="hidden">
          <text fg={secondaryColumnColor()} wrapMode="none" truncate>
            {activeText(commit().shortHash)}
          </text>
        </box>
        {/* Description: refs + commit message share one flex area */}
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
          {/* Measured like the detail rows: cut with … in terminal columns, and the active subject scrolls. */}
          <ScrollingLabel
            text={subjectText()}
            active={!!props.active}
            bold={!!props.active}
            fg={effectiveTextColor()}
            onHover={hoverSubject}
          />
        </box>
        {/* Author / Date — replaced by the provider's columns in its view, none below 90 columns */}
        <Show when={!props.noColumns()}>
          <Show
            when={providerColumns()}
            keyed
            fallback={
              <>
                {/* Author, with their email in a tooltip */}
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
                {/* Date, whole in a tooltip */}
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
                  // Not for the working tree: a scan of it (Snyk's) is a result in its colors, as a commit's.
                  dimmed={props.isDimmedByAncestry() || props.isDimmedByHighlight()}
                  widths={columnWidths()}
                  opens={columnOpens}
                />
              </box>
            )}
          </Show>
        </Show>
      </box>

      {/* Connector row: vertical lines between commits. */}
      <Show when={!props.isLast}>
        <ConnectorRow content={connectorContent} width={graphWidth()} />
      </Show>
    </box>
  );
}

/**
 * Returns true when the commit row has merge/branch connectors (horizontals, corners, tees). In that case the commit row
 * carries connection info and can't be replaced by a fan-out row. Kept with a built row, so its drawing isn't built.
 */
const rowHasConnections = (row: GraphRow) => row.hasConnections ?? commitRowHasConnections(row.connectors);

/**
 * How many lines a row takes: its fan-out rows above the commit (the last merges into the commit's line when the commit
 * has no connections of its own), the commit's line, and the connector below it unless it is the last row.
 */
export function graphRowHeight(row: GraphRow, isLast: boolean): number {
  const fanOut = row.fanOutCount ?? row.fanOutRows?.length ?? 0;
  const above = fanOut > 0 && !rowHasConnections(row) ? fanOut - 1 : fanOut;
  return above + 1 + (isLast ? 0 : 1);
}

/**
 * Derives the fan-out display data from pre-computed full-width chars.
 *
 * Fan-out rows: extra connector rows showing branch-off corners.
 * When fan-out rows exist AND the commit row is "simple" (no merge/branch
 * connectors), the LAST fan-out row is used as the commit row's graph
 * (since its █ at the node column would be adjacent to a redundant commit █).
 * When the commit row HAS connections (e.g., a merge), all fan-out rows
 * render separately and the commit row keeps its own graph.
 *
 * @param allFanOutChars  Full-width char arrays for each fan-out row (from createMemo).
 * @param canMerge        Whether the last fan-out row can replace the commit row graph.
 * @param normalGraphContent  The pre-computed commit-row graph content (used when !canMerge).
 * @param frame           Fits a full-width row to the viewport and adds its edge marks.
 */
function buildFanOutDisplay(
  allFanOutChars: GraphChar[][],
  canMerge: boolean,
  normalGraphContent: () => StyledText,
  frame: (chars: GraphChar[], isCommitRow: boolean) => GraphChar[],
): { fanOutAboveContents: StyledText[]; commitRowGraphContent: StyledText } {
  if (allFanOutChars.length === 0) return { fanOutAboveContents: [], commitRowGraphContent: normalGraphContent() };
  const toContent = (chars: GraphChar[], isCommitRow: boolean) => graphCharsToContent(frame(chars, isCommitRow));
  if (canMerge) {
    // Show all fan-out rows except the last (which merges into the commit row)
    const aboveContents = allFanOutChars.length <= 1 ? [] : allFanOutChars.slice(0, -1).map(c => toContent(c, false));
    return {
      fanOutAboveContents: aboveContents,
      commitRowGraphContent: toContent(allFanOutChars.at(-1) as GraphChar[], true),
    };
  }
  // All fan-out rows render separately; commit row keeps its own graph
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
    /**
     * A double click on a row, after it selected the row: its details, as Enter; a click on a badge or column that
     * opens something, on it (`opens`: its tab and entry).
     */
    onOpenRow?: (index: number, opens?: RefOpens) => void;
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

  // Scroll the target row into view (triggered by keyboard nav / selection).
  createEffect(() => {
    if (props.suppressAutoScroll?.()) return;
    const idx = state.scrollTargetIndex();
    if (idx >= 0) scrollRowIntoView(idx);
  });

  // Trigger pagination when cursor approaches the end of loaded rows.
  // Only fires when there are more commits to load and no load is in progress.
  const LOAD_MORE_THRESHOLD = 5;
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
  });

  // createSelector reduces cursor move re-evaluations from O(N) rows to 2.
  const isActive = createSelector(() => state.cursorIndex());
  /** What the shown provider holds for commits the graph doesn't show (OpenShift: namespaces running older ones). */
  const providerColumns = useGraphColumns();
  // A previewed merge's line takes one more column only when every column is taken (never to scroll sideways for).
  const { viewportActive, graphWidth } = useGraphDimensions(
    () => state.maxGraphColumns() + (state.mergePreviewSpan()?.extra ? 1 : 0),
    state.graphLaneLimit,
  );
  const columnWidths = createMemo(
    () =>
      budgetedColumnWidths(
        providerColumns(),
        state.graphBadges(),
        dimensions().width,
        graphWidth(),
        !hasGraphColumns(dimensions().width),
      ),
    undefined,
    { equals: (a, b) => a.first === b.first && a.second === b.second },
  );
  /** The loaded commits' hashes, built again only when the commits change (not on each badge change). */
  let loaded: { commits: readonly Commit[]; hashes: Set<string> } | undefined;
  const loadedHashes = (commits: readonly Commit[]) => {
    if (loaded?.commits !== commits) loaded = { commits, hashes: new Set(commits.map(c => c.hash.toLowerCase())) };
    return loaded.hashes;
  };
  const unseenDeployments = createMemo(() => {
    const unseen = providerColumns()?.unseen;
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
          if (sb.scrollHeight - sb.scrollTop - sb.viewport.height <= LOAD_MORE_THRESHOLD) props.onLoadMore?.();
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
