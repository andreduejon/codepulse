import type { MouseEvent } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { createEffect, createMemo, createSelector, createSignal, For, Match, Show, Switch } from "solid-js";
import { type DashboardEvent, isDashboardProblem } from "../../core/dashboard/events";
import { HASH_COL_WIDTH } from "../constants";
import { moduleOf, useProviderModules } from "../context/provider-modules";
import {
  BRANCH_MAX,
  branchColumnWidth,
  branchMax,
  cutBranch,
  eventsOnTwoRows,
  TIME_COL_WIDTH,
} from "../dashboard/layout";
import { eventSourceName } from "../dashboard/legend";
import type { DashboardState } from "../dashboard/use-dashboard";
import { graphPanelWidth } from "../graph/column-budget";
import { getColorForColumn } from "../graph/render";
import { useScrollWindow } from "../hooks/use-scroll-window";
import { useT } from "../hooks/use-t";
import { useTerminalDimensions } from "../hooks/use-terminal-dimensions";
import { providerColors } from "../providers/colors";
import { onClick } from "../utils/click";
import { clockNow } from "../utils/clock";
import { formatClock, formatDateTime, formatDayLabel } from "../utils/date";
import { doubleClicks, dropRepeatSelection } from "../utils/double-click";
import { hoverFill } from "../utils/hover-fill";
import { scheduleScrollIntoView, useScrollSchedule } from "../utils/scroll";
import { uiName } from "../utils/ui-name";
import { DashboardEventText } from "./dashboard-event-text";
import { cutTo, FitText } from "./fit-text";
import { type HoverTipContent, useHoverTip } from "./hover-tip";

/** When the Dashboard was last left, as its line says it: `16:40` today, `Fri 16:40` within a week, else with its date. */
export function seenLabel(time: number, now: number = clockNow("day")): string {
  const day = (at: number) => new Date(at).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(time)) / 86_400_000);
  if (days <= 0) return formatClock(time);
  const date = days < 7 ? new Date(time).toLocaleDateString("en-US", { weekday: "short" }) : formatDayLabel(time, now);
  return `${date} ${formatClock(time)}`;
}

/**
 * The line's text in `width` columns: `dashes` of them before the label where there is room, fewer where there isn't,
 * so the label shows whole; cut only where it alone is wider. Whole before the room is measured (0).
 */
export function seenLine(dashes: number, label: string, width: number): string {
  const room = width <= 0 ? dashes : Math.max(0, Math.min(dashes, width - label.length));
  return cutTo(`${"─".repeat(room)}${label}`, width);
}

/**
 * The dashboard: the open app's events by day, newest first (or each day's problems first). A row reads by importance:
 * the provider, the branch, what happened, then its commit and time. On the selected row the provider is its tab's
 * badge
 * and the branch its badge in the graph (its lane's colour); on the others both are muted words. Only a problem (a
 * failure, a warning, a running build) keeps its colours on every row; a calm event is muted, its mark too, until it is
 * selected.
 */
export function DashboardView(
  props: Readonly<{
    dashboard: DashboardState;
    mouseEnabled?: () => boolean;
    now?: () => number;
    /** A click on an event: the event list has the keyboard (also on the event already selected). */
    onRowClick?: () => void;
    /** A double click on an event, after it selected it: as Enter. */
    onRowOpen?: () => void;
    /** A click on an event's provider badge, after it selected the event: Show in its provider, as `s`. */
    onShowIn?: () => void;
    /** A click on an event's branch badge, after it selected the event: its Info (the commit and its branches). */
    onBranchClick?: () => void;
    /** A branch's lane in the open repository's graph, for its badge's color; null without one (the accent). */
    branchLane?: (name: string) => number | null;
    /** An event too old to trust as it reads (a stale Snyk scan): its time's tooltip. Its time shows in the warning colour. */
    staleEventTip?: (event: DashboardEvent, now: number) => HoverTipContent | null;
  }>,
) {
  const isDoubleClick = doubleClicks();
  const renderer = useRenderer();
  /** A time's date and year. */
  const hoverTip = useHoverTip();
  const t = useT();
  /** The row whose provider badge, or branch badge, is under the mouse. */
  const [providerHovered, setProviderHovered] = createSignal<number | null>(null);
  const [branchHovered, setBranchHovered] = createSignal<number | null>(null);
  const modules = useProviderModules();
  const d = props.dashboard;
  const [hovered, setHovered] = createSignal<number | null>(null);
  // A cursor move or a hover redraws only the row it leaves and the row it reaches, as in the graph.
  const isSelected = createSelector(d.cursor);
  const isHovered = createSelector(hovered);
  const days = () => d.settings().windowDays;

  /** A badge's click: it selects its event, then does its own thing (one click, not the row's double click). */
  /** A badge's click, as the mouse is let go (a drag over it copies): selects its row and opens what it names. */
  const badgeClick = (index: () => number, then?: () => void, when: () => unknown = () => true) =>
    onClick(
      up => {
        if (props.mouseEnabled?.() === false || !when()) return;
        up.stopPropagation();
        badgeAct(index(), then);
      },
      { stop: true },
    );
  const badgeAct = (index: number, then?: () => void) => {
    d.select(index);
    props.onRowClick?.();
    hoverTip(null);
    then?.();
    dropRepeatSelection(renderer);
  };
  /** A branch badge's fill: its lane's color in the graph, else the accent. */
  const laneFill = (name: string) => {
    const lane = props.branchLane?.(name) ?? null;
    return lane === null ? t().accent : getColorForColumn(lane, t().graphColors);
  };
  const dimensions = useTerminalDimensions();
  /** The longest branch shown whole: less in a narrow terminal, where the Event column needs the room. */
  const longestBranch = createMemo(() => branchMax(dimensions().width));
  /**
   * Once per set of events, not once per row: every row's Branch column (its name as a badge) has this width. From every
   * event read, not only those shown, so a filter or a provider's badge never moves the columns.
   */
  const branchWidth = createMemo(() => branchColumnWidth(d.allEvents(), longestBranch()));
  /**
   * The Provider column: its longest name as a badge (a column each side) or its header, with the padding before it and
   * one more column after, so two columns part it from the event as they part the other columns.
   */
  const providerWidth = createMemo(() => {
    let longest = "Provider".length;
    for (const event of d.allEvents()) longest = Math.max(longest, eventSourceName(event, modules).length + 2);
    return longest + 2;
  });
  /** An event's text too short beside the other columns: its branch and commit go on a second row under it. */
  const twoRows = createMemo(() =>
    eventsOnTwoRows(graphPanelWidth(dimensions().width), providerWidth(), branchWidth()),
  );
  /** Where an event's text starts: the day's and the seen line's label start there too. */
  const eventStart = () => providerWidth() + (twoRows() ? 0 : branchWidth() + 3);
  /** The longest branch shown whole: under its event, as long as in a wide terminal. */
  const branchCut = () => (twoRows() ? BRANCH_MAX : longestBranch());

  // Only the rows near the screen are mounted, each one line (an event two on two rows): the others take their height
  // as empty space. Fewer beyond the screen than the graph's: a Page Down (10) still finds its rows there, and each row
  // is heavier.
  const rowWindow = useScrollWindow({
    heights: () => (twoRows() ? d.rows().map(row => (row.kind === "event" ? 2 : 1)) : null),
    count: () => d.rows().length,
    screenHeight: () => dimensions().height,
    overscan: 16,
  });
  const shownRows = createMemo(() => {
    const { start, end } = rowWindow.range();
    return d.rows().slice(start, end);
  });
  const schedule = useScrollSchedule();
  createEffect(() => {
    const index = d.cursor();
    if (index >= 0) scheduleScrollIntoView(schedule, () => rowWindow.scrollIntoView(index));
  });

  /** What the Dashboard says without rows to show. */
  const emptyText = () =>
    d.loading()
      ? "reading events…"
      : d.totalCount() > 0
        ? d.filter()
          ? `No event matches "${d.filter()}". Esc clears the filter.`
          : d.hidden().size === 0 && d.mode() === "problems only"
            ? `No problems in the last ${days() === 1 ? "day" : `${days()} days`}. p shows every event.`
            : "Every event is hidden. Click a provider's badge to show its events."
        : days() === 1
          ? "Nothing happened in the last day."
          : `Nothing happened in the last ${days()} days.`;

  const header = (label: string) => (
    <box flexDirection="row" width="100%">
      <FitText fg={t().accent}>{width => <strong>{cutTo(label, width)}</strong>}</FitText>
    </box>
  );

  return (
    <box flexDirection="column" flexGrow={1}>
      <box
        flexDirection="row"
        width="100%"
        flexShrink={0}
        border={["top"]}
        borderStyle="single"
        borderColor={t().accent}
      >
        <box flexShrink={0} width={providerWidth()} paddingLeft={1}>
          {header("Provider")}
        </box>
        <Show when={!twoRows()}>
          <box flexShrink={0} width={branchWidth() + 3} paddingLeft={1}>
            {header("Branch")}
          </box>
        </Show>
        <box flexGrow={1} paddingLeft={1}>
          {header("Event")}
        </box>
        <Show when={!twoRows()}>
          <box flexShrink={0} width={HASH_COL_WIDTH} paddingLeft={1}>
            {header("Commit")}
          </box>
        </Show>
        <box flexShrink={0} width={TIME_COL_WIDTH} paddingLeft={1}>
          {header("Time")}
        </box>
      </box>
      <box border={["top"]} borderStyle="single" borderColor={t().accent} height={1} flexShrink={0} />
      <scrollbox
        ref={element => rowWindow.attach(element)}
        flexGrow={1}
        scrollY
        scrollX={false}
        verticalScrollbarOptions={{ visible: false }}
      >
        <Show
          when={d.rows().length > 0}
          fallback={
            <box flexDirection="row" paddingLeft={2} height={1} flexShrink={0}>
              <FitText fg={t().foregroundMuted}>{width => cutTo(emptyText(), width)}</FitText>
            </box>
          }
        >
          <box height={rowWindow.before()} flexShrink={0} />
          <For each={shownRows()}>
            {(row, shownIndex) => {
              // One value for the row: the window moving and the row's place in it change together.
              const index = createMemo(() => rowWindow.range().start + shownIndex());
              const selectable = () => row.kind === "event";
              const active = () => isSelected(index());
              const lit = () => active() || (isHovered(index()) && props.mouseEnabled?.() !== false);
              // The selected row is in the dashboard's color and bold (its rows are words, unlike a provider view's
              // chips); marks keep their colors.
              const muted = () => (active() ? providerColors(t(), "dashboard", modules).bg : t().foregroundMuted);
              /** The selected row's text is bold: the Dashboard's rows are words, a whole row of them reads as one. */
              const strong = (text: string) => (active() ? <strong>{text}</strong> : text);
              // Its handlers given one by one, not spread: a spread makes every prop of the box a reactive merge.
              const click = onClick(() => {
                if (props.mouseEnabled?.() === false || !selectable()) return;
                // Like the graph, a click only selects (the details' first row shows the event in the graph), and a
                // double click opens it, as Enter.
                d.select(index());
                props.onRowClick?.();
                if (isDoubleClick(row.kind === "event" ? row.event.id : row)) {
                  // What it opens is on screen: the tooltip over it goes.
                  hoverTip(null);
                  props.onRowOpen?.();
                }
                dropRepeatSelection(renderer);
              });
              return (
                <box
                  flexDirection="row"
                  width="100%"
                  height={twoRows() && selectable() ? 2 : 1}
                  flexShrink={0}
                  backgroundColor={selectable() && lit() ? t().backgroundElement : undefined}
                  onMouseOver={() => setHovered(selectable() ? index() : null)}
                  onMouseOut={() => setHovered(null)}
                  onMouseDown={click.onMouseDown}
                  onMouseDrag={click.onMouseDrag}
                  onMouseUp={click.onMouseUp}
                >
                  <Switch>
                    <Match when={row.kind === "date" && row}>
                      {date => (
                        // The divider runs from the rows' left edge (where the header's rule starts) under Provider and
                        // Branch and on to the end; the day starts where the events do.
                        <box flexDirection="row" flexGrow={1} minWidth={0}>
                          <text flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
                            <span style={{ fg: t().border }}>{`${"─".repeat(eventStart())} `}</span>
                            {`${formatDayLabel(date().time, props.now?.())} `}
                          </text>
                          <box flexGrow={1} height={1} border={["top"]} borderStyle="single" borderColor={t().border} />
                        </box>
                      )}
                    </Match>
                    <Match when={row.kind === "seen" && row}>
                      {seen => {
                        const dashes = eventStart;
                        const label = () => ` ↑ new since you last looked · ${seenLabel(seen().time, props.now?.())} `;
                        // As a day's row, in the theme's main colour: what came in since the Dashboard was last left
                        // is above it. Short of room, the dashes before the label give way, never the label.
                        return (
                          <box flexDirection="row" flexGrow={1} minWidth={0}>
                            <FitText fg={t().primary} grow={false} fullWidth={dashes() + label().length}>
                              {width => seenLine(dashes(), label(), width)}
                            </FitText>
                            <box
                              flexGrow={1}
                              height={1}
                              border={["top"]}
                              borderStyle="single"
                              borderColor={t().primary}
                            />
                          </box>
                        );
                      }}
                    </Match>
                    <Match when={row.kind === "event" && row}>
                      {eventRow => {
                        const colors = () => providerColors(t(), eventRow().event.source, modules);
                        const sourceLabel = () => eventSourceName(eventRow().event, modules);
                        /** Its time's tooltip when its provider calls it too old to trust (a stale scan). */
                        const oldTip = () =>
                          props.staleEventTip?.(eventRow().event, (props.now ?? (() => clockNow("coarse")))()) ?? null;
                        const showIn = badgeClick(index, props.onShowIn);
                        const openInfo = badgeClick(index, props.onBranchClick, () => eventRow().event.branch);
                        // Its badge in the graph while selected (its lane's color, the accent when the graph has none;
                        // no padding, as the provider's), else a muted word where the badge's text is. One text either
                        // way: 1000 rows stay light. A click opens the event's Info, as a branch badge in the graph
                        // does: lighter under the mouse (a muted word brightens), whole there when it is cut, and
                        // saying so.
                        const branchText = () => (
                          <text
                            wrapMode="none"
                            fg={
                              active()
                                ? t().background
                                : branchHovered() === index()
                                  ? t().foreground
                                  : t().foregroundMuted
                            }
                            bg={
                              eventRow().event.branch && active()
                                ? branchHovered() === index()
                                  ? hoverFill(laneFill(eventRow().event.branch ?? ""), t())
                                  : laneFill(eventRow().event.branch ?? "")
                                : undefined
                            }
                            onMouseOver={(over: MouseEvent) => {
                              const branch = eventRow().event.branch;
                              if (!branch || props.mouseEnabled?.() === false) return;
                              setBranchHovered(index());
                              hoverTip(over.target, {
                                text: cutBranch(branch, branchCut()) !== branch ? branch : "",
                                hint: `click to open the ${uiName("Info")} tab`,
                              });
                            }}
                            onMouseOut={() => {
                              setBranchHovered(null);
                              hoverTip(null);
                            }}
                            onMouseDown={openInfo.onMouseDown}
                            onMouseDrag={openInfo.onMouseDrag}
                            onMouseUp={openInfo.onMouseUp}
                          >
                            {eventRow().event.branch
                              ? ` ${cutBranch(eventRow().event.branch ?? "", branchCut())} `
                              : ""}
                          </text>
                        );
                        const eventCell = () => (
                          <box flexGrow={1} flexShrink={1} minWidth={0} paddingLeft={1} paddingRight={2}>
                            <DashboardEventText
                              event={eventRow().event}
                              color={active() ? providerColors(t(), "dashboard", modules).bg : undefined}
                              bold={active()}
                              muted={!active() && !isDashboardProblem(eventRow().event)}
                              now={props.now?.()}
                            />
                          </box>
                        );
                        const commitText = () => (
                          <text wrapMode="none" fg={muted()}>
                            {strong(eventRow().event.sha.slice(0, 7))}
                          </text>
                        );
                        return (
                          <>
                            {/* Its tab's badge: in its colour while selected, else a muted word (its text where the
                                badge's is). As wide as its name (a row, not stretched): the rest of the column is the
                                row's. No padding: the badge's own space is the column's, so its name stands under the
                                header's. */}
                            <box flexShrink={0} width={providerWidth()} overflow="hidden" flexDirection="row">
                              {/* Under the mouse it lightens as a clickable badge does (a muted word brightens) and
                                  says what a click does: the event in its provider's view, as `s`. */}
                              <text
                                wrapMode="none"
                                fg={
                                  active()
                                    ? colors().fg
                                    : providerHovered() === index()
                                      ? t().foreground
                                      : t().foregroundMuted
                                }
                                bg={
                                  active()
                                    ? providerHovered() === index()
                                      ? hoverFill(colors().bg, t())
                                      : colors().bg
                                    : undefined
                                }
                                onMouseOver={(over: MouseEvent) => {
                                  if (props.mouseEnabled?.() === false) return;
                                  setProviderHovered(index());
                                  hoverTip(over.target, {
                                    text: "",
                                    hint: `click to show it in ${uiName(sourceLabel())}`,
                                  });
                                }}
                                onMouseOut={() => {
                                  setProviderHovered(null);
                                  hoverTip(null);
                                }}
                                onMouseDown={showIn.onMouseDown}
                                onMouseDrag={showIn.onMouseDrag}
                                onMouseUp={showIn.onMouseUp}
                              >
                                {` ${sourceLabel()} `}
                              </text>
                            </box>
                            {/* On two rows the event has the room the Branch and Commit columns take, and they go under
                                it: the branch where the event's text starts, the commit two columns after it. */}
                            <Show
                              when={twoRows()}
                              fallback={
                                <>
                                  <box flexShrink={0} width={branchWidth() + 3} overflow="hidden" flexDirection="row">
                                    {branchText()}
                                  </box>
                                  {eventCell()}
                                  <box flexShrink={0} width={HASH_COL_WIDTH} paddingLeft={1} overflow="hidden">
                                    {commitText()}
                                  </box>
                                </>
                              }
                            >
                              <box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                                <box flexDirection="row" height={1}>
                                  {eventCell()}
                                </box>
                                <box flexDirection="row" height={1} overflow="hidden">
                                  <Show when={eventRow().event.branch}>{branchText()}</Show>
                                  <box flexShrink={0} paddingLeft={1}>
                                    {commitText()}
                                  </box>
                                </box>
                              </box>
                            </Show>
                            <box flexShrink={0} width={TIME_COL_WIDTH} paddingLeft={1}>
                              <text
                                wrapMode="none"
                                // A stale scan's time keeps the warning colour on every row, as a problem's mark does.
                                fg={oldTip() ? t().warning : muted()}
                                onMouseOver={(event: MouseEvent) => {
                                  const tip = oldTip() ?? { text: formatDateTime(eventRow().event.time) };
                                  // A partial scan's `?` explained, as the graph's time says it.
                                  const partial = eventRow().event.partial
                                    ? moduleOf(modules, eventRow().event.source)?.partialTip
                                    : undefined;
                                  hoverTip(
                                    event.target,
                                    partial && "text" in tip ? { ...tip, text: `${tip.text}\n\n${partial}` } : tip,
                                  );
                                }}
                                onMouseOut={() => hoverTip(null)}
                              >
                                {strong(formatClock(eventRow().event.time))}
                              </text>
                            </box>
                          </>
                        );
                      }}
                    </Match>
                  </Switch>
                </box>
              );
            }}
          </For>
          <box height={rowWindow.after()} flexShrink={0} />
        </Show>
      </scrollbox>
    </box>
  );
}
