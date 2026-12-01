import { MouseButton, type MouseEvent } from "@opentui/core";
import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import { createEffect, createMemo, createSelector, createSignal, For, Match, Show, Switch } from "solid-js";
import { HASH_COL_WIDTH } from "../constants";
import { useProviderModules } from "../context/provider-modules";
import { branchColumnWidth, cutBranch } from "../dashboard/layout";
import { eventSourceName } from "../dashboard/legend";
import type { DashboardState } from "../dashboard/use-dashboard";
import { useScrollWindow } from "../hooks/use-scroll-window";
import { useT } from "../hooks/use-t";
import { providerColors } from "../providers/colors";
import { formatClock, formatDateTime, formatDayLabel } from "../utils/date";
import { doubleClicks, dropRepeatSelection } from "../utils/double-click";
import { scheduleScrollIntoView, useScrollSchedule } from "../utils/scroll";
import Badge from "./badge";
import { DashboardEventText } from "./dashboard-event-text";
import { useCutTip, useHoverTip } from "./hover-tip";

/** Width of the Time column: `09:05` and its padding. */
const TIME_COL_WIDTH = 7;
/**
 * The dashboard: the open app's events by day, newest first (or each day's problems first). A row reads by importance:
 * the provider, what happened, then its commit, branch and time. On the selected row the provider is its tab's badge
 * and the branch its badge in the graph (its lane's colour); on the others both are muted words, so the marks are the
 * list's only other colour.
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
    /** A branch's lane in the open repository's graph, for its badge's color; null without one (the accent). */
    branchLane?: (name: string) => number | null;
  }>,
) {
  const isDoubleClick = doubleClicks();
  const renderer = useRenderer();
  /** A cut branch or event text, whole under the mouse. */
  const cutTip = useCutTip();
  /** A time's date and year. */
  const hoverTip = useHoverTip();
  const t = useT();
  const modules = useProviderModules();
  const d = props.dashboard;
  const [hovered, setHovered] = createSignal<number | null>(null);
  // A cursor move or a hover redraws only the row it leaves and the row it reaches, as in the graph.
  const isSelected = createSelector(d.cursor);
  const isHovered = createSelector(hovered);
  const days = () => d.settings().windowDays;
  /** A branch badge's color: its lane in the graph, else the accent. */
  const laneColor = (name: string) => {
    const lane = props.branchLane?.(name) ?? null;
    return lane === null ? { color: t().accent } : { colorIndex: lane };
  };
  /** Once per set of rows, not once per row: every row's Branch column (its name as a badge) has this width. */
  const branchWidth = createMemo(() => branchColumnWidth(d.rows()));
  /**
   * The Provider column: its longest name as a badge (a column each side) or its header, with the padding before it and
   * one more column after, so two columns part it from the event as they part the other columns.
   */
  const providerWidth = createMemo(() => {
    let longest = "Provider".length;
    for (const row of d.rows())
      if (row.kind === "event") longest = Math.max(longest, eventSourceName(row.event, modules).length + 2);
    return longest + 2;
  });

  // Only the rows near the screen are mounted, each one line: the others take their height as empty space.
  const dimensions = useTerminalDimensions();
  const rowWindow = useScrollWindow({
    heights: createMemo(() => d.rows().map(() => 1)),
    screenHeight: () => dimensions().height,
  });
  const shownRows = createMemo(() => {
    const { start, end } = rowWindow.range();
    return d.rows().slice(start, end);
  });
  const schedule = useScrollSchedule();
  createEffect(() => {
    const index = d.cursor();
    if (index < 0) return;
    scheduleScrollIntoView(schedule, () => rowWindow.scrollIntoView(index));
  });

  const header = (label: string) => (
    <text wrapMode="none" truncate fg={t().accent}>
      <strong>{label}</strong>
    </text>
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
        <box flexGrow={1} paddingLeft={1}>
          {header("Event")}
        </box>
        <box flexShrink={0} width={HASH_COL_WIDTH} paddingLeft={1}>
          {header("Commit")}
        </box>
        <box flexShrink={0} width={branchWidth() + 3} paddingLeft={1}>
          {header("Branch")}
        </box>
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
            <box paddingLeft={2} height={1} flexShrink={0}>
              <text wrapMode="none" truncate fg={t().foregroundMuted}>
                {d.loading()
                  ? "reading events..."
                  : d.totalCount() > 0
                    ? "Every event is hidden. Click a provider's badge to show its events."
                    : days() === 1
                      ? "Nothing happened in the last day."
                      : `Nothing happened in the last ${days()} days.`}
              </text>
            </box>
          }
        >
          <box height={rowWindow.before()} flexShrink={0} />
          <For each={shownRows()}>
            {(row, shownIndex) => {
              const index = () => rowWindow.range().start + shownIndex();
              const selectable = () => row.kind === "event";
              const active = () => isSelected(index());
              const lit = () => active() || (isHovered(index()) && props.mouseEnabled?.() !== false);
              // The selected row is in the dashboard's color and bold, as a provider view's is; marks keep their colors.
              const muted = () => (active() ? providerColors(t(), "dashboard", modules).bg : t().foregroundMuted);
              /** The selected row's text is bold too, as in the graph and the provider views. */
              const strong = (text: string) => (active() ? <strong>{text}</strong> : text);
              return (
                // biome-ignore lint/a11y/noStaticElementInteractions: TUI rows use the dashboard's keyboard navigation.
                // biome-ignore lint/a11y/useKeyWithMouseEvents: Keyboard selection already highlights the row.
                <box
                  flexDirection="row"
                  width="100%"
                  height={1}
                  flexShrink={0}
                  backgroundColor={selectable() && lit() ? t().backgroundElement : undefined}
                  onMouseOver={() => setHovered(selectable() ? index() : null)}
                  onMouseOut={() => setHovered(null)}
                  onMouseDown={event => {
                    if (event.button !== MouseButton.LEFT || props.mouseEnabled?.() === false || !selectable()) return;
                    event.preventDefault();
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
                  }}
                >
                  <Switch>
                    <Match when={row.kind === "date" && row}>
                      {date => (
                        // The divider runs under the Provider column and on to the end; the day starts where the events do.
                        <box flexDirection="row" flexGrow={1} minWidth={0} paddingLeft={1}>
                          <text flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
                            <span style={{ fg: t().border }}>{`${"─".repeat(providerWidth() - 1)} `}</span>
                            {`${formatDayLabel(date().time, props.now?.())} `}
                          </text>
                          <box flexGrow={1} height={1} border={["top"]} borderStyle="single" borderColor={t().border} />
                        </box>
                      )}
                    </Match>
                    <Match when={row.kind === "event" && row}>
                      {eventRow => {
                        const colors = () => providerColors(t(), eventRow().event.source, modules);
                        const name = () => ` ${eventSourceName(eventRow().event, modules)} `;
                        return (
                          <>
                            {/* Its tab's badge: in its colour while selected, else a muted word (its text where the badge's is). */}
                            <box flexShrink={0} width={providerWidth()} paddingLeft={1} overflow="hidden">
                              <Show
                                when={active()}
                                fallback={
                                  <text wrapMode="none" fg={t().foregroundMuted}>
                                    {name()}
                                  </text>
                                }
                              >
                                <text wrapMode="none" fg={colors().fg} bg={colors().bg}>
                                  {name()}
                                </text>
                              </Show>
                            </box>
                            <box flexGrow={1} flexShrink={1} minWidth={0} paddingLeft={1} paddingRight={2}>
                              <DashboardEventText
                                event={eventRow().event}
                                color={active() ? providerColors(t(), "dashboard", modules).bg : undefined}
                                bold={active()}
                              />
                            </box>
                            <box flexShrink={0} width={HASH_COL_WIDTH} paddingLeft={1} overflow="hidden">
                              <text wrapMode="none" truncate fg={muted()}>
                                {strong(eventRow().event.sha.slice(0, 7))}
                              </text>
                            </box>
                            <box flexShrink={0} width={branchWidth() + 3} paddingLeft={1} overflow="hidden">
                              <Show when={eventRow().event.branch}>
                                {branch => (
                                  <Show
                                    when={active()}
                                    fallback={
                                      // biome-ignore lint/a11y/noStaticElementInteractions: hover only opens the cut branch's tooltip.
                                      // biome-ignore lint/a11y/useKeyWithMouseEvents: the details name the branch to the keyboard.
                                      <text
                                        wrapMode="none"
                                        fg={t().foregroundMuted}
                                        onMouseOver={(event: MouseEvent) => cutTip.over(event.target, branch())}
                                        onMouseOut={() => cutTip.out()}
                                      >
                                        {` ${cutBranch(branch())} `}
                                      </text>
                                    }
                                  >
                                    {/* Its badge in the graph: its lane's color, the accent when the graph has none. */}
                                    <Badge
                                      name={cutBranch(branch())}
                                      {...laneColor(branch())}
                                      noShrink
                                      mouseEnabled={props.mouseEnabled}
                                      onHover={target => (target ? cutTip.over(target, branch()) : cutTip.out())}
                                    />
                                  </Show>
                                )}
                              </Show>
                            </box>
                            <box flexShrink={0} width={TIME_COL_WIDTH} paddingLeft={1}>
                              {/* biome-ignore lint/a11y/noStaticElementInteractions: hover only opens the time's tooltip. */}
                              {/* biome-ignore lint/a11y/useKeyWithMouseEvents: the details give the date to the keyboard. */}
                              <text
                                wrapMode="none"
                                fg={muted()}
                                onMouseOver={(event: MouseEvent) =>
                                  hoverTip(event.target, { text: formatDateTime(eventRow().event.time) })
                                }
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
