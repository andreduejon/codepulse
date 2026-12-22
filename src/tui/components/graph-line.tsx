/**
 * One commit's lines in the graph: its fan-out and connector rows, then its own row (graph, hash, refs, subject and the
 * two columns).
 */
import {
  type BoxRenderable,
  MouseButton,
  type MouseEvent,
  type Renderable,
  type StyledText,
  type TextRenderable,
} from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { createEffect, createMemo, createSignal, Index, on, Show } from "solid-js";
import { commitRowHasConnections } from "../../core/git/graph";
import type { GraphRow } from "../../core/git/types";
import { AUTHOR_COL_WIDTH, DATE_COL_WIDTH, HASH_COL_WIDTH, UNCOMMITTED_PLACEHOLDER } from "../constants";
import { useAppState } from "../context/state";
import { useTallCommitBlocks } from "../context/tall-commit-blocks";
import { layoutBadges, rowBadges } from "../graph/badge-layout";
import { type GraphColumnWidths, refsRoom } from "../graph/column-budget";
import { dimGraphChars } from "../graph/dim";
import { type GraphLinePart, withMergePreview } from "../graph/merge-preview";
import {
  type GraphChar,
  getColorForColumn,
  renderConnectorRow,
  renderFanOutRow,
  renderGraphRow,
} from "../graph/render";
import { edgeMarks, isOnNode, nodeStart, sliceGraphToViewport, withNodeColor } from "../graph/viewport";
import { useT } from "../hooks/use-t";
import { badgeOf, useGraphColumns, useGraphColumnsFor } from "../providers/graph-columns-context";
import type { ColumnOpens, RefOpens } from "../providers/module";
import { nodeClickHint, nodeOverview, overviewHeight, overviewStatus, overviewWidth } from "../providers/node-overview";
import { onClick } from "../utils/click";
import { formatDateTime, formatRelativeDate } from "../utils/date";
import { hoverFill } from "../utils/hover-fill";
import { truncateCells } from "../utils/terminal-text";
import { GraphRowBadges } from "./graph-row-badges";
import { graphCharsToContent } from "./graph-text";
import { type HoverTipContent, useHoverTip, useHoverTipOpen } from "./hover-tip";
import { ScrollingLabel } from "./scrolling-label";
import { anchorOf, hintNotes, tooltipRows } from "./tooltip";

const NO_COLUMN_OPENS: ColumnOpens = [undefined, undefined];

/** The mouse on a line's part of a tall commit block: the node's own hover and click. */
interface NodeMouse {
  move: (event: MouseEvent) => void;
  out: () => void;
  down: (event: MouseEvent) => void;
}

function ConnectorRow(props: Readonly<{ content: () => StyledText; width?: number; node?: NodeMouse }>) {
  let textRef: TextRenderable | undefined;
  createEffect(() => {
    if (textRef) textRef.content = props.content();
  });
  return (
    <box flexDirection="row" width="100%">
      <text
        ref={textRef}
        flexShrink={0}
        wrapMode="none"
        width={props.width}
        onMouseMove={event => props.node?.move(event)}
        onMouseOver={event => props.node?.move(event)}
        onMouseOut={() => props.node?.out()}
        onMouseDown={event => props.node?.down(event)}
      />
    </box>
  );
}

export function GraphLine(
  props: Readonly<{
    row: GraphRow;
    index: number;
    active: boolean;
    isLast: boolean;
    terminalWidth: () => number;
    /** Below 90 columns: no Author and Date, no provider's columns. */
    noColumns: () => boolean;
    /**
     * A click, as the mouse is let go (a drag over the row's text copies it): with what the badge or column under the
     * press opens, if it is on one, and whether the press is on the commit's node.
     */
    onClick: (event: MouseEvent, opens: RefOpens | undefined, onNode: boolean) => void;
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
  /** The mouse is on the commit's node: it shows that a click does something there. */
  const [nodeHovered, setNodeHovered] = createSignal(false);
  /** The shown provider's two columns, in place of Author and Date; none in Git. */
  const providerColumns = useGraphColumns();
  const columnWidths = () => props.columnWidths();
  const commit = () => props.row.commit;
  const graphWidth = () => props.graphWidth();
  /** Menu → Repository → Preferences → Tall blocks: the lines above the commit draw its block too. */
  const tall = useTallCommitBlocks();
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
  const frameRow = (whole: GraphChar[], nodeColumn: number | null): GraphChar[] => {
    // The node under the mouse is lighter, as a badge a click opens: its triangle too, which takes its colour.
    const full =
      nodeColumn !== null && nodeHovered() ? withNodeColor(whole, nodeColumn, color => hoverFill(color, t())) : whole;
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
    // The last row stands in for the commit's own row when the commit has no connections: only it draws the block,
    // unless every line does (Tall blocks).
    const lastIsCommitRow = canMergeFanOut();
    const block = tall();
    return foRows.map((foConnectors, idx) => {
      const isCommitRow = lastIsCommitRow && idx === foRows.length - 1;
      // A line with the block on it is the node's: bright and dim as the node is.
      const isNodeLine = isCommitRow || block;
      const hBright = foHBrightMap?.get(idx);
      // The line the path comes in on from another lane: it turns down the node's column there.
      const turns = !isNodeLine && idx === nodeFrom && [...(hBright ?? [])].some(col => col !== props.row.nodeColumn);
      return dimChars(
        renderFanOutRow(foConnectors, renderOpts(), props.row.nodeColumn, isNodeLine),
        hBright,
        foVBright,
        !isNodeLine && (nodeFrom === undefined || idx < nodeFrom),
        turns ? props.row.nodeColumn : undefined,
      );
    });
  });

  // The rows above the commit and the commit row's graph, apart: the node lightening under the mouse redraws only the
  // commit row, never the fan-out rows above it (their own memo, which doesn't read the node's hover). A tall block's
  // lines are the node's: they lighten with it, and show its triangle while the graph scrolls it out of sight.
  const frameFanOut = (chars: GraphChar[], isCommitRow: boolean) =>
    frameRow(withPreview(chars, isCommitRow ? "commit" : "above"), isCommitRow || tall() ? props.row.nodeColumn : null);
  const fanOutAboveContents = createMemo(() => fanOutAbove(fullFanOutChars(), canMergeFanOut(), frameFanOut));
  const commitRowGraphContent = createMemo(() =>
    fanOutCommitRow(fullFanOutChars(), canMergeFanOut(), graphContent, frameFanOut),
  );

  // Use refs to set StyledText content directly on TextRenderable,
  // bypassing the Solid reconciler which stringifies the content prop.
  let graphTextRef: TextRenderable | undefined;
  createEffect(() => {
    if (graphTextRef) graphTextRef.content = commitRowGraphContent();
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

  // The badges keep the subject at least half of the Description column (20 columns at least).
  const refLayout = createMemo(() =>
    layoutBadges(visibleRefs(), refsRoom(props.terminalWidth(), graphWidth(), columnWidths())),
  );

  const subjectText = () => (isUncommitted() ? "Staged and unstaged changes in working tree" : commit().subject);
  /** A cut subject, an author or a date under the mouse: the app's one tooltip shows it whole. */
  const hoverTip = useHoverTip();
  const tipOpenOn = useHoverTipOpen();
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
  /**
   * The commit's node under the mouse (its lane's two columns): every provider's line for the commit in the app's
   * tooltip, and a click on it is ancestry mode's (`onNode`). Not the working tree's row: it has no commit.
   */
  let onNode = false;
  let pointedNode = false;
  const viewport = () => ({
    active: props.viewportActive(),
    offset: props.viewportOffset(),
    limit: state.graphLaneLimit(),
  });
  const nodeUnder = (event: MouseEvent) =>
    !!graphTextRef &&
    !isUncommitted() &&
    props.mouseEnabled?.() !== false &&
    isOnNode(event.x - graphTextRef.x, props.row.nodeColumn, viewport());
  const columnsFor = useGraphColumnsFor();
  const renderer = useRenderer();
  /**
   * Every provider's line for the commit, and what a click does. Null where it has nothing to say, or where it doesn't
   * fit whole (a short or narrow terminal): the node still lightens and a click still does ancestry mode.
   */
  const overviewTip = (): HoverTipContent | null => {
    const hash = commit().hash;
    const sources = state.providers
      .getEnabledViews()
      .filter(view => state.providers.set.isProvider(view))
      .flatMap(view => {
        const columns = columnsFor(view);
        return columns
          ? [
              {
                name: state.providers.set.displayName(view),
                columns,
                badges: state.graphBadgesFor(view),
                status: overviewStatus(state.providerStatusFor(view), state.providers.get(view)),
              },
            ]
          : [];
      });
    const hint = nodeClickHint(state.ancestryAnchor(), hash, state.highlightMode());
    if (sources.length === 0 && !hint) return null;
    // Its left edge under the node, as the node's column starts.
    const start = (graphTextRef?.screenX ?? 0) + nodeStart(props.row.nodeColumn, viewport());
    if (sources.length === 0) return { text: "", hint, start };
    const lines = nodeOverview(sources, hash, t());
    const rows = graphTextRef ? tooltipRows(anchorOf(graphTextRef), renderer.height, hintNotes(hint).length) : 0;
    if (overviewHeight(lines) > rows || overviewWidth(lines) > renderer.width - 4) return null;
    return { titled: lines, hint, start };
  };
  /** What the overview was last opened on: a key closes it, and only the mouse opens it again. */
  let overviewTarget: Renderable | null = null;
  const showOverview = (target: Renderable | null) => {
    overviewTarget = target;
    hoverTip(target, target ? overviewTip() : null);
  };
  /** Where the mouse last was on the graph: the graph scrolling sideways under it can move the node away from it. */
  let lastMouseX: number | null = null;
  const hoverNode = (event: MouseEvent) => {
    lastMouseX = event.x;
    const now = nodeUnder(event);
    if (now === onNode) {
      // Still on the node after a key closed its overview: the mouse moving opens it again.
      if (now && overviewTarget && !tipOpenOn(overviewTarget)) showOverview(graphTextRef ?? event.target);
      return;
    }
    onNode = now;
    setNodeHovered(now);
    // Under the commit's line, from any line of a tall block.
    showOverview(now ? (graphTextRef ?? event.target) : null);
  };
  // What it says changes under the mouse (a provider's runs arrive, ancestry mode moves): it says it at once. Only
  // while it is open: one a key closed stays closed until the mouse moves.
  createEffect(
    on(
      () => (nodeHovered() ? overviewTip() : undefined),
      tip => {
        if (tip !== undefined && onNode && overviewTarget && tipOpenOn(overviewTarget)) hoverTip(overviewTarget, tip);
      },
      { defer: true },
    ),
  );
  const leaveNode = () => {
    lastMouseX = null;
    if (!onNode) return;
    onNode = false;
    setNodeHovered(false);
    hoverTip(null);
  };
  // The graph scrolled sideways under a still mouse (j/k to a commit on another lane): the node it lit is somewhere
  // else now. It stays lit only if the mouse is still on it. One scrolled under the mouse waits for the mouse to move:
  // a tooltip nobody pointed at would open as j/k go by.
  createEffect(
    on(
      props.viewportOffset,
      () => {
        if (!onNode) return;
        const still =
          lastMouseX !== null &&
          !!graphTextRef &&
          isOnNode(lastMouseX - graphTextRef.x, props.row.nodeColumn, viewport());
        if (!still) leaveNode();
      },
      { defer: true },
    ),
  );

  /** A tall block's lines above the commit: the node's hover and click there too. */
  const nodeMouse: NodeMouse = {
    move: hoverNode,
    out: leaveNode,
    down: event => {
      pointedNode = event.button === MouseButton.LEFT && nodeUnder(event);
    },
  };

  /** What a click on each provider column opens: read on hover and click only. */
  const columnOpens = (): ColumnOpens => providerColumns()?.opens?.(commit().hash, rowBadge()) ?? NO_COLUMN_OPENS;
  const pointColumn = (event: MouseEvent) => {
    if (!cellsBox) return;
    const tabs = columnOpens();
    const tab = event.x - cellsBox.x < columnWidths().first ? tabs[0] : tabs[1];
    if (tab) point({ tab });
  };
  /** What the press pointed at (a badge, a column, the node), for the click as the mouse is let go. */
  let pressed: { opens: RefOpens | undefined; node: boolean } = { opens: undefined, node: false };
  const click = onClick(event => {
    props.onClick(event, pressed.opens, pressed.node);
    // The click may move the rows under the mouse (the cursor's row scrolled into view): the node is checked again.
    if (!onNode) return;
    if (nodeUnder(event)) showOverview(graphTextRef ?? null);
    else leaveNode();
  });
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
        pressed = { opens: pointed, node: pointedNode };
        pointed = undefined;
        pointedNode = false;
        click.onMouseDown(event);
      }}
      onMouseDrag={click.onMouseDrag}
      onMouseUp={click.onMouseUp}
      onMouseOver={() => setHovered(true)}
      onMouseOut={() => setHovered(false)}
    >
      {/* By line, not by content: the node's hover draws them anew, and a line put back would lose the press on it. */}
      <Index each={fanOutAboveContents()}>
        {foContent => <ConnectorRow content={foContent} width={graphWidth()} node={tall() ? nodeMouse : undefined} />}
      </Index>

      {/* Commit row */}
      <box flexDirection="row" width="100%">
        {/* Graph part: styled via ref + StyledText to bypass reconciler stringification */}
        {/* Sized to its column by the graph's viewport: never cut. */}
        <text
          ref={graphTextRef}
          flexShrink={0}
          width={graphWidth()}
          wrapMode="none"
          onMouseMove={hoverNode}
          onMouseOver={hoverNode}
          onMouseOut={leaveNode}
          onMouseDown={(event: MouseEvent) => {
            pointedNode = event.button === MouseButton.LEFT && nodeUnder(event);
          }}
        />
        {/* Short hash */}
        <box flexShrink={0} width={HASH_COL_WIDTH} paddingLeft={1} overflow="hidden">
          <text fg={secondaryColumnColor()} wrapMode="none">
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
                    onMouseOver={(event: MouseEvent) =>
                      hoverTip(
                        event.target,
                        isUncommitted() ? null : { text: `${commit().author} <${commit().authorEmail}>` },
                      )
                    }
                    onMouseOut={() => hoverTip(null)}
                  >
                    {activeText(
                      truncateCells(isUncommitted() ? UNCOMMITTED_PLACEHOLDER : commit().author, AUTHOR_COL_WIDTH - 2),
                    )}
                  </text>
                </box>
                {/* Date, whole in a tooltip */}
                <box flexShrink={0} width={DATE_COL_WIDTH} overflow="hidden">
                  <text
                    fg={secondaryColumnColor()}
                    wrapMode="none"
                    onMouseOver={(event: MouseEvent) =>
                      hoverTip(event.target, isUncommitted() ? null : { text: formatDateTime(commit().authorDate) })
                    }
                    onMouseOut={() => hoverTip(null)}
                  >
                    {activeText(
                      truncateCells(
                        isUncommitted() ? UNCOMMITTED_PLACEHOLDER : formatRelativeDate(commit().authorDate),
                        DATE_COL_WIDTH,
                      ),
                    )}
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

/** The lines above the commit's own: its fan-out rows, less the last when it merges into the commit's line. */
export function linesAboveCommit(row: GraphRow): number {
  const fanOut = row.fanOutCount ?? row.fanOutRows?.length ?? 0;
  return fanOut > 0 && !rowHasConnections(row) ? fanOut - 1 : fanOut;
}

/**
 * How many lines a row takes: its fan-out rows above the commit (the last merges into the commit's line when the commit
 * has no connections of its own), the commit's line, and the connector below it unless it is the last row.
 */
export function graphRowHeight(row: GraphRow, isLast: boolean): number {
  return linesAboveCommit(row) + 1 + (isLast ? 0 : 1);
}

/**
 * The fan-out rows above the commit: extra connector rows showing branch-off corners. When the commit row is "simple"
 * (no merge or branch connectors), the LAST fan-out row is the commit row's graph (its █ at the node column would sit
 * beside a redundant commit █), so it isn't one of these. When the commit row has connections (a merge), all fan-out
 * rows show above and the commit row keeps its own graph.
 */
function fanOutAbove(
  allFanOutChars: GraphChar[][],
  canMerge: boolean,
  frame: (chars: GraphChar[], isCommitRow: boolean) => GraphChar[],
): StyledText[] {
  // Merged, the last fan-out row is the commit row's: every row before it shows above.
  const above = canMerge ? allFanOutChars.slice(0, -1) : allFanOutChars;
  return above.map(chars => graphCharsToContent(frame(chars, false)));
}

/** The commit row's graph: the last fan-out row when it merges into it, else the row's own (see `fanOutAbove`). */
function fanOutCommitRow(
  allFanOutChars: GraphChar[][],
  canMerge: boolean,
  normalGraphContent: () => StyledText,
  frame: (chars: GraphChar[], isCommitRow: boolean) => GraphChar[],
): StyledText {
  const last = allFanOutChars.at(-1);
  return canMerge && last ? graphCharsToContent(frame(last, true)) : normalGraphContent();
}
