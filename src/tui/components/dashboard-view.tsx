import { MouseButton, type MouseEvent } from "@opentui/core";
import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import { createEffect, createMemo, createSelector, createSignal, For, Match, Show, Switch } from "solid-js";
import type { DashboardRow } from "../../core/dashboard/events";
import { HASH_COL_WIDTH } from "../constants";
import { useProviderModules } from "../context/provider-modules";
import { branchColumnWidth, cutBranch } from "../dashboard/layout";
import { eventSourceName, KNOT } from "../dashboard/legend";
import type { DashboardState } from "../dashboard/use-dashboard";
import { useScrollWindow } from "../hooks/use-scroll-window";
import { useT } from "../hooks/use-t";
import { providerColors } from "../providers/colors";
import { formatClock, formatDateTime, formatDayLabel } from "../utils/date";
import { doubleClicks, dropRepeatSelection } from "../utils/double-click";
import { scheduleScrollIntoView, useScrollSchedule } from "../utils/scroll";
import { DashboardEventText } from "./dashboard-event-text";
import { useCutTip, useHoverTip } from "./hover-tip";

/** Width of the Time column: `09:05` and its padding. */
const TIME_COL_WIDTH = 7;
/**
 * The dashboard: the open app's rope, with each event a knot in its provider's color, newest first. Laid out like the
 * graph view: the rope, then Commit, Branch, Time and Event.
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
  }>,
) {
  const isDoubleClick = doubleClicks();
  const renderer = useRenderer();
  /** A cut branch or event text, whole under the mouse. */
  const cutTip = useCutTip();
  /** A knot's provider, a time's date and year. */
  const hoverTip = useHoverTip();
  const t = useT();
  const modules = useProviderModules();
  const d = props.dashboard;
  // The column's header is wider than the rope.
  const graphWidth = "Graph".length + 2;
  const [hovered, setHovered] = createSignal<number | null>(null);
  // A cursor move or a hover redraws only the row it leaves and the row it reaches, as in the graph.
  const isSelected = createSelector(d.cursor);
  const isHovered = createSelector(hovered);
  const days = () => d.settings().windowDays;
  /** Once per set of rows, not once per row: every row's Branch column has this width. */
  const branchWidth = createMemo(() => branchColumnWidth(d.rows()));

  /** The rope of one row: a knot in the provider's color for an event (its name under the mouse), plain rope elsewhere. */
  const Rope = (ropeProps: { row: DashboardRow }) => {
    const knot = () => {
      const row = ropeProps.row;
      return row.kind === "event" ? providerColors(t(), row.event.source, modules).bg : null;
    };
    return (
      <box flexDirection="row" flexShrink={0} width={graphWidth} paddingLeft={1}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: hover only opens the knot's tooltip. */}
        {/* biome-ignore lint/a11y/useKeyWithMouseEvents: the details name the provider to the keyboard. */}
        <text
          flexShrink={0}
          wrapMode="none"
          fg={knot() ?? t().border}
          onMouseOver={(event: MouseEvent) => {
            const row = ropeProps.row;
            hoverTip(event.target, row.kind === "event" ? { text: eventSourceName(row.event, modules) } : null);
          }}
          onMouseOut={() => hoverTip(null)}
        >
          {knot() ? KNOT : "│"}
        </text>
      </box>
    );
  };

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
        <box flexShrink={0} width={graphWidth} paddingLeft={1}>
          {header("Graph")}
        </box>
        <box flexShrink={0} width={HASH_COL_WIDTH} paddingLeft={1}>
          {header("Commit")}
        </box>
        <box flexShrink={0} width={branchWidth() + 1} paddingLeft={1}>
          {header("Branch")}
        </box>
        <box flexShrink={0} width={TIME_COL_WIDTH} paddingLeft={1}>
          {header("Time")}
        </box>
        <box flexGrow={1} paddingLeft={1}>
          {header("Event")}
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
                  <Rope row={row} />
                  <Switch>
                    <Match when={row.kind === "date" && row}>
                      {date => (
                        // The divider runs from the Commit column to the end; the day starts where the times do.
                        <box flexDirection="row" flexGrow={1} minWidth={0} paddingLeft={1}>
                          <text flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
                            <span style={{ fg: t().border }}>{`${"─".repeat(HASH_COL_WIDTH + branchWidth())} `}</span>
                            {`${formatDayLabel(date().time, props.now?.())} `}
                          </text>
                          <box flexGrow={1} height={1} border={["top"]} borderStyle="single" borderColor={t().border} />
                        </box>
                      )}
                    </Match>
                    <Match when={row.kind === "event" && row}>
                      {eventRow => (
                        <>
                          <box flexShrink={0} width={HASH_COL_WIDTH} paddingLeft={1} overflow="hidden">
                            <text wrapMode="none" truncate fg={muted()}>
                              {strong(eventRow().event.sha.slice(0, 7))}
                            </text>
                          </box>
                          <box flexShrink={0} width={branchWidth() + 1} paddingLeft={1} overflow="hidden">
                            {/* biome-ignore lint/a11y/noStaticElementInteractions: hover only opens the cut branch's tooltip. */}
                            {/* biome-ignore lint/a11y/useKeyWithMouseEvents: the details name the branch to the keyboard. */}
                            <text
                              wrapMode="none"
                              fg={muted()}
                              onMouseOver={(event: MouseEvent) =>
                                cutTip.over(event.target, eventRow().event.branch ?? "")
                              }
                              onMouseOut={() => cutTip.out()}
                            >
                              {strong(cutBranch(eventRow().event.branch ?? ""))}
                            </text>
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
                          <box flexGrow={1} flexShrink={1} minWidth={0} paddingLeft={1} paddingRight={2}>
                            <DashboardEventText
                              event={eventRow().event}
                              color={active() ? providerColors(t(), "dashboard", modules).bg : undefined}
                              bold={active()}
                            />
                          </box>
                        </>
                      )}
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
