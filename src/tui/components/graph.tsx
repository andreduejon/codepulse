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
import { createEffect, createMemo, createSelector, createSignal, For, onCleanup, Show, untrack } from "solid-js";
import { computeBrightColumns, computeSingleViewportOffset } from "../../core/git/graph";
import type { GraphRow, RefInfo } from "../../core/git/types";
import type { GraphBadge } from "../../core/provider-model";
import {
  AUTHOR_COL_WIDTH,
  COMPACT_THRESHOLD_WIDTH,
  DATE_COL_WIDTH,
  DETAIL_PANEL_WIDTH_FRACTION,
  HASH_COL_WIDTH,
  UNCOMMITTED_PLACEHOLDER,
} from "../constants";
import { useProviderModules } from "../context/provider-modules";
import { useAppState } from "../context/state";
import { dimGraphChars } from "../graph/dim";
import { type GraphLinePart, targetRowIndex, withMergePreview } from "../graph/merge-preview";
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
import { providerColors } from "../providers/colors";
import { GIT_WIDTHS, type GraphColumnWidths } from "../providers/graph-column-widths";
import { badgeOf, useGraphColumns } from "../providers/graph-columns-context";
import type { ProviderGraphColumns, ProviderRef, RefOpens } from "../providers/module";
import { ScrollingLabel } from "../providers/shared/detail-rows";
import { formatDate, formatRelativeDate } from "../utils/date";
import { doubleClicks, dropRepeatSelection } from "../utils/double-click";
import { scheduleScrollIntoView, useScrollSchedule } from "../utils/scroll";
import { cellWidth } from "../utils/terminal-text";
import Badge from "./badge";
import {
  BADGE_NAME_MAX,
  BADGES_SHOWN_MAX,
  BadgeTooltip,
  createBadgeTip,
  type TipPart,
  type TitledBadge,
} from "./badge-tooltip";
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

/** The subject keeps at least this many columns before provider columns or ref badges take more. */
const MIN_SUBJECT_WIDTH = 20;
/** What the subject keeps of a row's Description column from its ref badges: half of it, and at least 20 columns. */
const subjectKeeps = (description: number) => Math.max(MIN_SUBJECT_WIDTH, Math.ceil(description / 2));
/** Provider columns also leave room for one shortened ref badge and a `+N` badge (8 + 3 and `+N` + 3). */
const MIN_REFS_WIDTH = 16;
const NO_BADGES = new Map<string, GraphBadge>();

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
function rowTextRoom(terminalWidth: number, graphWidth: number): number {
  return graphPanelWidth(terminalWidth) - graphWidth - HASH_COL_WIDTH - 3;
}

/**
 * Provider columns grow to fit their chips (their `widths`), but only into room beyond the subject's minimum;
 * past that they keep their base widths (chips then clip) rather than squeezing the subject out.
 */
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

/**
 * The graph's column headers. A left click on them focuses the graph, as a click on a row does (and as a click on the
 * details' tabs focuses the details).
 */
export function ColumnHeader(props: Readonly<{ mouseEnabled?: () => boolean; onFocus?: () => void }> = {}) {
  const t = useT();
  const { state } = useAppState();
  const leftPanelFocused = () => !state.detailFocused();
  const [hovered, setHovered] = createSignal(false);
  /** As the details' tabs: the accent with the focus, the text color under the mouse, else muted. */
  const color = () =>
    leftPanelFocused()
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
    // biome-ignore lint/a11y/noStaticElementInteractions: the graph takes the focus from the keyboard with Tab and Esc.
    // biome-ignore lint/a11y/useKeyWithMouseEvents: hover only lightens the header; the keyboard focus shows in the accent.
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
        <text flexShrink={0} width={graphWidth()} wrapMode="none" paddingLeft={1} fg={color()}>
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

        {/* Author / Date columns — swapped for provider headers when in provider view */}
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
      </box>
      {/* Muted separator below headers */}
      <box width="100%" border={["top"]} borderStyle="single" borderColor={t().border} />
    </box>
  );
}

/**
 * Connector row component. Uses its own ref + createEffect to ensure
 * the StyledText content is set after the element is mounted.
 */
function ConnectorRow(props: Readonly<{ content: () => StyledText; width?: number }>) {
  let textRef: TextRenderable | undefined;

  createEffect(() => {
    if (textRef) textRef.content = props.content();
  });

  return (
    <box flexDirection="row" width="100%">
      <text ref={textRef} flexShrink={0} wrapMode="none" truncate paddingLeft={1} width={props.width} />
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
  }>,
) {
  const t = useT();
  const { state, actions } = useAppState();

  const [hovered, setHovered] = createSignal(false);
  /** The shown provider's two columns, in place of Author and Date; none in Git. */
  const providerColumns = useGraphColumns();
  /** The shown provider's modules: names it adds after the refs show in its color. */
  const providerModules = useProviderModules();
  /** Provider columns grow to fit their widest chips (within budget); header, row and subject width share these. */
  const columnWidths = () =>
    budgetedColumnWidths(providerColumns(), state.graphBadges(), props.terminalWidth(), graphWidth());

  const commit = () => props.row.commit;
  const padCols = () => state.maxGraphColumns();

  // A previewed merge's line takes one more column only when every column is taken (never to scroll sideways for).
  const { viewportActive, graphWidth } = useGraphDimensions(
    () => state.maxGraphColumns() + (state.mergePreviewSpan()?.extra ? 1 : 0),
    state.graphLaneLimit,
  );

  const renderOpts = () => {
    return {
      themeColors: t().graphColors,
      padToColumns: padCols(),
      padColor: t().foregroundMuted,
    };
  };

  // Uncommitted-changes node renders in dimmed/muted style.
  // IMPORTANT: Must be defined BEFORE fullGraphChars (createMemo evaluates eagerly).
  const isUncommitted = () => commit().refs.some(r => r.type === "uncommitted");

  // Combined dimming: true when the row is dimmed by any highlight mode or is uncommitted
  const isDimmed = () => isUncommitted() || props.isDimmedByAncestry() || props.isDimmedByHighlight();

  // --- Performance optimization: split full-width render (expensive) from
  // viewport slicing (cheap). When only viewportOffset changes, the memoized
  // full-width renders are reused and only the cheap slice re-runs. ---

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
    // Merge extra vertical-bright columns (fan-out rows only) into the set.
    if (extraVertical && extraVertical.size > 0) {
      const merged = new Set(vBright);
      for (const col of extraVertical) merged.add(col);
      vBright = merged;
    }

    // For search/path highlighting: dim all graph chars uniformly (no per-column brightness).
    // Only the commit node stays bright on matching rows (handled separately below).
    const highlightDimmed = props.isDimmedByHighlight();
    const mode = state.highlightMode();
    const highlightActive = mode === "search" || mode === "path";

    return dimGraphChars(chars, t().foregroundMuted, {
      isUncommitted: isUncommitted(),
      ancestryActive: props.ancestryActive(),
      brightColumns: vBright,
      brightHorizontal: hBright,
      highlightActive,
      highlightDimmed,
      nodeColumn: props.row.nodeColumn,
      pathTurnColumn,
    });
  };

  // Full-width renders — memoized, depend on row data + renderOpts, NOT viewportOffset.
  // Commit rows get horizontal brightening via brightCommitHorizontals (when the
  // ancestry connection uses the commit row's own merge connectors).
  // Connector rows use only vertical bright sets (no horizontal brightening).
  // Fan-out rows get per-row horizontal bright sets via the hBright parameter.
  const fullGraphChars = createMemo(() =>
    dimChars(renderGraphRow(props.row, renderOpts()), props.brightCommitHorizontals()),
  );
  const fullConnectorChars = createMemo(() => dimChars(renderConnectorRow(props.row, renderOpts())));

  // While the graph scrolls sideways, each row is sliced to the viewport and gets a mark column on both sides:
  // a dashed end where a line runs past an edge, a triangle in the commit's color on the side of a commit whose
  // block is off-screen. Slicing is cheap; the full-width renders above stay memoized while only viewportOffset
  // changes.
  const edgeColor = () => t().foregroundMuted;
  /** A full-width row fitted to the viewport with its edge marks; `nodeColumn` is null for non-commit rows. */
  const frameRow = (full: GraphChar[], nodeColumn: number | null): GraphChar[] => {
    if (!viewportActive()) return full;
    const offset = props.viewportOffset();
    const marks = edgeMarks(full, offset, state.graphLaneLimit(), state.maxGraphColumns(), nodeColumn, edgeColor());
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

  // Check if the commit row has merge/branch connectors (horizontals, corners, tees).
  // If so, the commit row carries connection info and can't be replaced by a fan-out row.
  const canMergeFanOut = (): boolean => {
    const foRows = props.row.fanOutRows;
    return !!foRows && foRows.length > 0 && !rowHasConnections(props.row);
  };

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
  const fanOutDisplay = () =>
    buildFanOutDisplay(fullFanOutChars(), canMergeFanOut(), graphContent(), (chars, isCommitRow) =>
      frameRow(withPreview(chars, isCommitRow ? "commit" : "above"), isCommitRow ? props.row.nodeColumn : null),
    );

  const fanOutAboveContents = () => fanOutDisplay().fanOutAboveContents;
  const commitRowGraphContent = () => fanOutDisplay().commitRowGraphContent;

  // Use refs to set StyledText content directly on TextRenderable,
  // bypassing the Solid reconciler which stringifies the content prop.
  let graphTextRef: TextRenderable | undefined;

  createEffect(() => {
    if (graphTextRef) graphTextRef.content = commitRowGraphContent();
  });

  // Ref sort order: tag=0, branch=1, remote=2, head=3 (hoisted to module scope). A provider's names follow the refs
  // in its colour (OpenShift: the namespaces running this commit).
  const visibleRefs = createMemo((): RowBadge[] => {
    const allRefs = commit().refs;
    // The stashes' badge only where their tab is, the Git view; it opens them, and is never cut (its count would go).
    // A branch's, a tag's or HEAD's opens the Info tab, which names them with their upstreams.
    const gitView = state.activeProviderView() === "git";
    const refs: RowBadge[] = [...allRefs]
      .filter(ref => gitView || ref.type !== "stash")
      .sort((a, b) => (REF_SORT_ORDER[a.type] ?? 9) - (REF_SORT_ORDER[b.type] ?? 9))
      .map(ref =>
        ref.type === "stash"
          ? { ...ref, open: STASHES_OPEN, whole: true }
          : ref.type === "uncommitted"
            ? ref
            : { ...ref, open: INFO_OPEN },
      );
    const names = providerColumns()?.refs?.(commit().hash, badgeOf(state.graphBadges(), commit().hash)) ?? [];
    return [
      ...refs,
      ...names.map(({ name, muted, whole, about, preview, open }) => ({
        name,
        isCurrent: false,
        namespace: true,
        muted,
        whole,
        about,
        preview,
        open,
      })),
    ];
  });

  // Effective text color for the commit subject (primary column).
  // Active row uses accent color with bold. Inactive rows use foreground.
  // Dimmed rows (uncommitted, non-highlighted, non-ancestry) use muted color.
  const effectiveTextColor = () => {
    if (isDimmed()) return t().foregroundMuted;
    if (props.active) return t().accent;
    return t().foreground;
  };

  // Secondary column color (author, date, hash).
  // Active → accent (bold applied separately). Otherwise, muted.
  // Dimmed rows always use muted.
  const secondaryColumnColor = () => {
    if (isDimmed()) return t().foregroundMuted;
    if (props.active) return t().accent;
    return t().foregroundMuted;
  };

  // --- Banner scroll for the active commit's subject text ---

  // Width of the ref badges area for this row (variable per row).
  // Each badge renders as " name " (name + 2 spaces), with a gap of 1 between badges
  // and 1 paddingRight after the badge box. Returns 0 when no refs are visible.
  // Ref badge names are capped at 30 characters, and shorter when the row is tight, so the subject keeps half the
  // Description column, at least MIN_SUBJECT_WIDTH (each badge takes name + 2, one gap between badges and one after).
  // Each kind, the Git refs, the stashes' badge (the Git view's) and the provider's names, shows at most
  // BADGES_SHOWN_MAX; the rest of each go into its own `+N` (in the lane's color for the refs and the stashes, the
  // provider's for its names), whose tooltip shows them. When the row is tight, more go into them, the least important
  // first; when not even one fits, the `+N`s stand for all.
  const refLayout = createMemo(() => {
    const refs = visibleRefs();
    const split = (kept: ReadonlySet<RowBadge>) => ({
      shown: refs.filter(ref => kept.has(ref)),
      hiddenRefs: refs.filter(ref => badgeGroup(ref) === "ref" && !kept.has(ref)),
      hiddenStashes: refs.filter(ref => badgeGroup(ref) === "stash" && !kept.has(ref)),
      hiddenNames: refs.filter(ref => ref.namespace && !kept.has(ref)),
    });
    if (refs.length === 0) return { ...split(new Set()), maxLength: BADGE_NAME_MAX };
    const description = rowTextRoom(props.terminalWidth(), graphWidth()) - columnWidths().first - columnWidths().second;
    const room = description - subjectKeeps(description);
    // The checked-out branch (or a detached HEAD) keeps its badge first, then the namespaces (what the OpenShift view
    // is about), then the other refs in display order, the stashes last. Kept badges still render in display order.
    const rank = (badge: RowBadge) =>
      badge.isCurrent ? 0 : badge.namespace ? 1 : badgeGroup(badge) === "stash" ? 3 : 2;
    const byPriority = [...refs].sort((a, b) => rank(a) - rank(b));
    const capped = new Set(
      (["ref", "stash", "name"] as const).flatMap(group =>
        byPriority.filter(ref => badgeGroup(ref) === group).slice(0, BADGES_SHOWN_MAX),
      ),
    );
    const candidates = byPriority.filter(ref => capped.has(ref));
    // A `+N`: its text + 2, plus one gap.
    const countWidth = (hidden: number) => (hidden > 0 ? `+${hidden}`.length + 3 : 0);
    for (let count = candidates.length; count >= 1; count--) {
      const layout = split(new Set(candidates.slice(0, count)));
      const overflow =
        countWidth(layout.hiddenRefs.length) +
        countWidth(layout.hiddenStashes.length) +
        countWidth(layout.hiddenNames.length);
      // Each shown badge: its name (cut at `cap`) + 2, one gap between badges and one after them. Short names
      // (`dev`) take only their own width, so they are not folded into `+N` for the room a long name would need.
      const needed = (cap: number) =>
        layout.shown.reduce(
          (sum, ref) => sum + (ref.whole ? cellWidth(ref.name) : Math.min(cellWidth(ref.name), cap)) + 3,
          0,
        ) + overflow;
      for (let cap = BADGE_NAME_MAX; cap >= 8; cap--) {
        if (needed(cap) <= room) return { ...layout, maxLength: cap };
      }
    }
    return { ...split(new Set()), maxLength: 8 };
  });
  const refMaxLength = () => refLayout().maxLength;
  /** A ref badge's look: a provider's name in its color, a ref in its lane's; stash, working tree or muted ones dimmed. */
  const refColor = (ref: RowBadge) =>
    ref.namespace ? providerColors(t(), state.activeProviderView(), providerModules).bg : laneColor();
  const refDimmed = (ref: RowBadge) => ref.type === "stash" || ref.type === "uncommitted" || !!ref.muted || isDimmed();
  const isCut = (ref: RowBadge) => !ref.whole && cellWidth(ref.name) > refMaxLength();
  /** A shown ref badge: cut to the row's room; a cut one shows its whole name in a tooltip. */
  const RefBadge = (badgeProps: { badge: RowBadge }) => (
    <Badge
      name={badgeProps.badge.name}
      color={refColor(badgeProps.badge)}
      dimmed={refDimmed(badgeProps.badge)}
      maxLength={badgeProps.badge.whole ? cellWidth(badgeProps.badge.name) : refMaxLength()}
      noShrink
      opens={!!badgeProps.badge.open}
      onHover={
        badgeProps.badge.about || badgeProps.badge.preview
          ? target => hoverAbout(badgeProps.badge, target)
          : isCut(badgeProps.badge) || badgeProps.badge.open
            ? target => hoverBadge(badgeProps.badge, target)
            : undefined
      }
    />
  );
  /** The hovered `+N` (its refs) or cut badge (itself): its tooltip shows them whole, in their colors. */
  const refTip = createBadgeTip();
  const tipFor = (refs: () => RowBadge[]) =>
    refTip.hover(() => refs().map(ref => ({ name: ref.name, color: refColor(ref), dimmed: refDimmed(ref) })));

  const subjectText = () => (isUncommitted() ? "Staged and unstaged changes in working tree" : commit().subject);
  /** A cut subject, or a date, under the mouse: the app's one tooltip shows it whole. */
  const hoverTip = useHoverTip();
  const hoverSubject = (target: Renderable | null) => hoverTip(target, { text: subjectText() });
  /**
   * What a pull request's badge stands for: the badge, `into ◀ from` as branch badges in their lanes' colors (its branch
   * is this row's; the target's is its commit's, muted when the graph doesn't show it), its title below.
   */
  const titledOf = (ref: RowBadge): TitledBadge => {
    const about = ref.about;
    const line: TipPart[] = [{ name: ref.name, color: refColor(ref), dimmed: !!ref.muted }];
    if (about?.into) {
      const rows = state.graphRows();
      const target = ref.preview ? targetRowIndex(rows, ref.preview) : -1;
      const color = target >= 0 ? getColorForColumn(rows[target]?.nodeColor ?? 0, t().graphColors) : undefined;
      line.push({ name: about.into, color, dimmed: color === undefined }, { text: "◀" });
    }
    if (about?.from) line.push({ name: about.from, color: laneColor() });
    return { line, title: about?.title };
  };
  /** What a click opens: what the badge (or a `+N`) under the mouse opens. */
  let pointed: RefOpens | undefined;
  /** Any other badge under the mouse: what it opens, its whole name in a tooltip when it is cut. */
  const hoverBadge = (ref: RowBadge, target: Renderable | null) => {
    pointed = target ? ref.open : undefined;
    if (isCut(ref)) tipFor(() => [ref])(target);
  };
  /** A pull request's badge under the mouse: what it stands for in the tooltip, its merge previewed in the graph. */
  let previewing = false;
  const hoverAbout = (ref: RowBadge, target: Renderable | null) => {
    pointed = target ? ref.open : undefined;
    hoverTip(target, ref.about ? { titled: [titledOf(ref)] } : null);
    previewing = !!target && !!ref.preview;
    actions.setHoveredMergePreview(target ? (ref.preview ?? null) : null);
  };
  /** The refs' `+N`: them whole, in their colors; a click opens what they open (the Info tab). */
  const hoverHiddenRefs = (target: Renderable | null) => {
    pointed = target ? refLayout().hiddenRefs.find(ref => ref.open)?.open : undefined;
    tipFor(() => refLayout().hiddenRefs)(target);
  };
  /**
   * A click on the provider's columns: the tab that column is about (`opens`), on the commit's own line only.
   * The columns end the line, so where they start comes from their widths.
   */
  let commitLine: BoxRenderable | undefined;
  const columnOpens = (event: MouseEvent): RefOpens | undefined => {
    const tabs = providerColumns()?.opens;
    if (!tabs || !commitLine || event.y !== commitLine.y) return undefined;
    const { first, second } = columnWidths();
    const end = commitLine.x + commitLine.width;
    const tab = event.x >= end - second ? tabs[1] : event.x >= end - second - first ? tabs[0] : undefined;
    return tab ? { tab } : undefined;
  };
  /** The stashes' `+N`: their badge in the tooltip; a click opens them. */
  const hoverHiddenStashes = (target: Renderable | null) => {
    pointed = target ? STASHES_OPEN : undefined;
    tipFor(() => refLayout().hiddenStashes)(target);
  };
  /** The provider's `+N`: its pull requests each as their own badge's tooltip says them (no preview: several), else badges. */
  const hoverHiddenNames = (target: Renderable | null) => {
    const names = refLayout().hiddenNames;
    const titled = names.length > 0 && names.every(ref => ref.about);
    pointed = target ? names[0]?.open : undefined;
    hoverTip(target, titled ? { titled: names.map(titledOf) } : null);
    tipFor(() => names)(titled ? null : target);
  };
  // A row scrolled away under the mouse takes its preview along.
  onCleanup(() => {
    if (previewing) actions.setHoveredMergePreview(null);
  });

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: TUI block uses existing keyboard graph navigation, not DOM roles.
    // biome-ignore lint/a11y/useKeyWithMouseEvents: Keyboard selection already highlights the active commit block.
    <box
      flexDirection="column"
      width="100%"
      backgroundColor={
        props.active || (hovered() && props.mouseEnabled?.() !== false) ? t().backgroundElement : undefined
      }
      onMouseDown={(event: MouseEvent) => props.onMouseDown(event, pointed ?? columnOpens(event))}
      onMouseOver={() => setHovered(true)}
      onMouseOut={() => setHovered(false)}
    >
      {/* Fan-out rows above the commit (all except the last, which merges
          into the commit row to avoid a redundant █ block). */}
      <For each={fanOutAboveContents()}>
        {foContent => <ConnectorRow content={() => foContent} width={graphWidth()} />}
      </For>

      {/* Commit row */}
      <box ref={commitLine} flexDirection="row" width="100%">
        {/* Graph part: styled via ref + StyledText to bypass reconciler stringification */}
        <text ref={graphTextRef} flexShrink={0} width={graphWidth()} wrapMode="none" truncate paddingLeft={1} />

        {/* Short hash */}
        <box flexShrink={0} width={HASH_COL_WIDTH} paddingLeft={1} overflow="hidden">
          <text fg={secondaryColumnColor()} wrapMode="none" truncate>
            {props.active ? (
              <strong>
                <span>{commit().shortHash}</span>
              </strong>
            ) : (
              commit().shortHash
            )}
          </text>
        </box>

        {/* Description: refs + commit message share one flex area */}
        <box flexDirection="row" flexGrow={1} flexShrink={1} paddingLeft={1} paddingRight={2}>
          <Show when={visibleRefs().length > 0}>
            <box flexDirection="row" flexShrink={0} gap={1} paddingRight={1}>
              <For each={refLayout().shown.filter(ref => badgeGroup(ref) === "ref")}>
                {ri => <RefBadge badge={ri} />}
              </For>
              <Show when={refLayout().hiddenRefs.length > 0}>
                <Badge
                  name={`+${refLayout().hiddenRefs.length}`}
                  color={laneColor()}
                  dimmed={isDimmed()}
                  noShrink
                  opens={refLayout().hiddenRefs.some(ref => ref.open)}
                  onHover={hoverHiddenRefs}
                />
              </Show>
              <For each={refLayout().shown.filter(ref => badgeGroup(ref) === "stash")}>
                {ri => <RefBadge badge={ri} />}
              </For>
              <Show when={refLayout().hiddenStashes.length > 0}>
                <Badge
                  name={`+${refLayout().hiddenStashes.length}`}
                  color={laneColor()}
                  dimmed
                  noShrink
                  opens
                  onHover={hoverHiddenStashes}
                />
              </Show>
              <For each={refLayout().shown.filter(ref => ref.namespace)}>{ri => <RefBadge badge={ri} />}</For>
              <Show when={refLayout().hiddenNames.length > 0}>
                <Badge
                  name={`+${refLayout().hiddenNames.length}`}
                  color={providerColors(t(), state.activeProviderView(), providerModules).bg}
                  dimmed={isDimmed()}
                  noShrink
                  opens={!!refLayout().hiddenNames[0]?.open}
                  onHover={hoverHiddenNames}
                />
              </Show>
            </box>
            {/* `+N`'s refs, or a cut badge's whole name, in their colors. */}
            <BadgeTooltip tip={refTip.tip()} mouseEnabled={props.mouseEnabled} />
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

        {/* Author / Date — replaced by the provider's columns in its view */}
        <Show
          when={providerColumns()}
          keyed
          fallback={
            <>
              {/* Author, with their email in a tooltip */}
              <box flexShrink={0} width={AUTHOR_COL_WIDTH} paddingRight={2} overflow="hidden">
                {/* biome-ignore lint/a11y/noStaticElementInteractions: hover only opens the author's tooltip. */}
                {/* biome-ignore lint/a11y/useKeyWithMouseEvents: the details show the author to the keyboard. */}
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
                  {(() => {
                    const v = isUncommitted() ? UNCOMMITTED_PLACEHOLDER : commit().author;
                    return props.active ? (
                      <strong>
                        <span>{v}</span>
                      </strong>
                    ) : (
                      v
                    );
                  })()}
                </text>
              </box>

              {/* Date, whole in a tooltip */}
              <box flexShrink={0} width={DATE_COL_WIDTH} overflow="hidden">
                {/* biome-ignore lint/a11y/noStaticElementInteractions: hover only opens the date's tooltip. */}
                {/* biome-ignore lint/a11y/useKeyWithMouseEvents: the details show the date to the keyboard. */}
                <text
                  fg={secondaryColumnColor()}
                  wrapMode="none"
                  truncate
                  onMouseOver={(event: MouseEvent) =>
                    hoverTip(event.target, isUncommitted() ? null : { text: formatDate(commit().authorDate) })
                  }
                  onMouseOut={() => hoverTip(null)}
                >
                  {(() => {
                    const v = isUncommitted() ? UNCOMMITTED_PLACEHOLDER : formatRelativeDate(commit().authorDate);
                    return props.active ? (
                      <strong>
                        <span>{v}</span>
                      </strong>
                    ) : (
                      v
                    );
                  })()}
                </text>
              </box>
            </>
          }
        >
          {columns => (
            <columns.Cells
              sha={commit().hash}
              badge={badgeOf(state.graphBadges(), commit().hash)}
              uncommitted={isUncommitted()}
              active={props.active}
              dimmed={isDimmed()}
              widths={columnWidths()}
            />
          )}
        </Show>
      </box>

      {/* Connector row: vertical lines between commits. */}
      <Show when={!props.isLast}>
        <ConnectorRow content={connectorContent} width={graphWidth()} />
      </Show>
    </box>
  );
}

/** Sort order for ref badges: tags first, then branches, remotes, HEAD last. */
/** A badge before the subject: a Git ref, or (OpenShift view) a namespace that runs the commit. */
type RowBadge = {
  name: string;
  type?: RefInfo["type"];
  isCurrent: boolean;
  namespace?: boolean;
  muted?: boolean;
  /** Never shortened (a pull request's number): it goes into `+N` instead. */
  whole?: boolean;
  /** A provider's: what it stands for, and the merge the graph previews, under the mouse (a pull request's), and where a
   *  click on it goes. */
  about?: ProviderRef["about"];
  preview?: ProviderRef["preview"];
  open?: RefOpens;
};

const REF_SORT_ORDER: Record<string, number> = { tag: 0, branch: 1, remote: 2, stash: 3, uncommitted: 4, head: 5 };
/** A click on a branch's, a tag's or HEAD's badge: the Info tab. */
const INFO_OPEN: RefOpens = { tab: "info" };
/** A click on the stashes' badge: the Stashes tab, its first stash. */
const STASHES_OPEN: RefOpens = { tab: "stashes" };
/** Which `+N` a badge folds into: the Git refs', the stashes' own, or the provider's names'. */
const badgeGroup = (badge: RowBadge): "ref" | "stash" | "name" =>
  badge.namespace ? "name" : badge.type === "stash" ? "stash" : "ref";

/**
 * Returns true when the commit row has merge/branch connectors (horizontals,
 * corners, tees). In that case the commit row carries connection info and
 * can't be replaced by a fan-out row.
 */
function rowHasConnections(row: GraphRow): boolean {
  return row.connectors.some(
    c =>
      c.type === "horizontal" ||
      c.type === "tee-left" ||
      c.type === "tee-right" ||
      c.type === "corner-top-right" ||
      c.type === "corner-top-left" ||
      c.type === "corner-bottom-right" ||
      c.type === "corner-bottom-left",
  );
}

/**
 * How many lines a row takes: its fan-out rows above the commit (the last merges into the commit's line when the commit
 * has no connections of its own), the commit's line, and the connector below it unless it is the last row.
 */
export function graphRowHeight(row: GraphRow, isLast: boolean): number {
  const fanOut = row.fanOutRows?.length ?? 0;
  const above = fanOut > 0 && !rowHasConnections(row) ? fanOut - 1 : fanOut;
  return above + 1 + (isLast ? 0 : 1);
}

interface FanOutDisplay {
  /** StyledText content for each fan-out row rendered above the commit row. */
  fanOutAboveContents: StyledText[];
  /** StyledText content for the commit row's graph cell. */
  commitRowGraphContent: StyledText;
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
  normalGraphContent: StyledText,
  frame: (chars: GraphChar[], isCommitRow: boolean) => GraphChar[],
): FanOutDisplay {
  if (allFanOutChars.length === 0) {
    return { fanOutAboveContents: [], commitRowGraphContent: normalGraphContent };
  }

  const toContent = (chars: GraphChar[], isCommitRow: boolean): StyledText =>
    graphCharsToContent(frame(chars, isCommitRow));

  if (canMerge) {
    // Show all fan-out rows except the last (which merges into the commit row)
    const aboveContents = allFanOutChars.length <= 1 ? [] : allFanOutChars.slice(0, -1).map(c => toContent(c, false));
    // The last fan-out row IS the commit row graph
    const lastChars = allFanOutChars.at(-1) as GraphChar[];
    return { fanOutAboveContents: aboveContents, commitRowGraphContent: toContent(lastChars, true) };
  }

  // All fan-out rows render separately; commit row keeps its own graph
  return {
    fanOutAboveContents: allFanOutChars.map(c => toContent(c, false)),
    commitRowGraphContent: normalGraphContent,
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
  const { state, actions } = useAppState();
  const isDoubleClick = doubleClicks();
  const renderer = useRenderer();
  const t = useT();
  const dimensions = useTerminalDimensions();

  // For each row, compute which columns stay bright when ancestry highlighting
  // is active. Delegates to the pure `computeBrightColumns` function.
  const brightColumnsByHash = createMemo(() => {
    const aSet = state.ancestrySet();
    if (aSet === null) return null;
    return computeBrightColumns(aSet, state.graphRows());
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

    const nodeCol = rows[idx].nodeColumn;
    setViewportOffset(prev => computeSingleViewportOffset(prev, nodeCol, limit, maxCols));
  });

  /** Scroll the row at `idx` into view (again after the next layout when its lines aren't there yet). */
  const scrollRowIntoView = (idx: number) =>
    scheduleScrollIntoView(scrollSchedule, () => rowWindow.scrollIntoView(idx));

  // Scroll the target row into view (triggered by keyboard nav / selection).
  createEffect(() => {
    if (props.suppressAutoScroll?.()) return;
    const idx = state.scrollTargetIndex();
    if (idx < 0) return;
    scrollRowIntoView(idx);
  });

  // Deferred scroll-into-view after filter clear: polls until Yoga layout is ready.
  // When clearing a search filter, the graph's new height isn't laid out yet
  // because @opentui's requestAnimationFrame fires BEFORE the render pass.
  // We poll every 16ms until the content reaches the target row, then scroll to it.
  let pendingScrollPollId: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(pendingScrollPollId));
  createEffect(() => {
    const hash = state.pendingScrollHash();
    clearTimeout(pendingScrollPollId);
    if (!hash) return;

    const MAX_ATTEMPTS = 30; // ~480ms max
    let attempts = 0;

    const poll = () => {
      attempts++;
      const rows = state.graphRows();
      const idx = rows.findIndex(r => r.commit.hash === hash);
      if (idx < 0) {
        actions.setPendingScrollHash(null);
        return;
      }
      if (rowWindow.scrollIntoView(idx)) {
        actions.setPendingScrollHash(null);
        return;
      }
      if (attempts >= MAX_ATTEMPTS) {
        actions.setPendingScrollHash(null);
        return;
      }
      pendingScrollPollId = setTimeout(poll, 16);
    };

    pendingScrollPollId = setTimeout(poll, 16);
  });

  // Trigger pagination when cursor approaches the end of loaded rows.
  // Only fires when there are more commits to load and no load is in progress.
  const LOAD_MORE_THRESHOLD = 5;
  /** Cursor position when a history page failed: no automatic retry until the cursor moves (or the wheel scrolls). */
  let failedAtCursor: number | null = null;
  createEffect(() => {
    if (state.historyError()) failedAtCursor = untrack(() => state.cursorIndex());
    else failedAtCursor = null;
  });
  createEffect(() => {
    const idx = state.cursorIndex();
    const rows = state.graphRows();
    const total = rows.length;
    if (total === 0) return;
    if (!state.hasMore()) return;
    if (state.fetching()) return;
    if (state.historyError() && idx === failedAtCursor) return;
    if (idx >= total - LOAD_MORE_THRESHOLD) {
      props.onLoadMore?.();
    }
  });

  // createSelector tracks which index is "selected" and only notifies the
  // previous and current rows when the cursor moves, reducing reactive
  // re-evaluations from N (every row) down to exactly 2.
  const isActive = createSelector(() => state.cursorIndex());

  /** What the shown provider holds for commits the graph doesn't show (OpenShift: namespaces running older ones). */
  const providerColumns = useGraphColumns();
  const unseenDeployments = createMemo(() => {
    const unseen = providerColumns()?.unseen;
    if (!unseen) return null;
    return unseen(new Set(state.commits().map(commit => commit.hash.toLowerCase())), state.graphBadges());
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
          if (scrollboxRef?.isDestroyed || idx < 0 || props.suppressAutoScroll?.()) return;
          scrollRowIntoView(idx);
        });
      }}
      onMouseScroll={event => {
        if (event.scroll?.direction !== "down" || props.mouseEnabled?.() === false) return;
        // OpenTUI applies wheel scrolling after this handler; inspect the updated viewport.
        queueMicrotask(() => {
          const sb = scrollboxRef;
          if (!sb || sb.isDestroyed || props.mouseEnabled?.() === false) return;
          if (state.loading() || state.fetching() || !state.hasMore() || state.graphRows().length === 0) return;
          if (sb.scrollHeight - sb.scrollTop - sb.viewport.height <= LOAD_MORE_THRESHOLD) {
            props.onLoadMore?.();
          }
        });
      }}
      viewportOptions={{
        onMouse: event => {
          if (props.mouseEnabled?.() === false) {
            event.preventDefault();
            event.stopPropagation();
          }
        },
      }}
    >
      <box flexDirection="column" flexGrow={1}>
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
                    // A badge or column that opens something opens it on a single click, like the command bar's badges;
                    // elsewhere a click selects the row, and a double click opens it, as Enter.
                    if (opens) props.onOpenRow?.(index(), opens);
                    else if (isDoubleClick(row.commit.hash)) props.onOpenRow?.(index(), opens);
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
