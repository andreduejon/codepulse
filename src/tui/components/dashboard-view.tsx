import { MouseButton, type MouseEvent } from "@opentui/core";
import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import { createEffect, createMemo, createSelector, createSignal, For, Match, Show, Switch } from "solid-js";
import { type DashboardEvent, isDashboardProblem } from "../../core/dashboard/events";
import { HASH_COL_WIDTH } from "../constants";
import { useProviderModules } from "../context/provider-modules";
import { branchColumnWidth, cutBranch } from "../dashboard/layout";
import { eventSourceName } from "../dashboard/legend";
import type { DashboardState } from "../dashboard/use-dashboard";
import { getColorForColumn } from "../graph/render";
import { useScrollWindow } from "../hooks/use-scroll-window";
import { useT } from "../hooks/use-t";
import { providerColors } from "../providers/colors";
import { clockNow } from "../utils/clock";
import { formatClock, formatDateTime, formatDayLabel } from "../utils/date";
import { doubleClicks, dropRepeatSelection } from "../utils/double-click";
import { hoverFill } from "../utils/hover-fill";
import { scheduleScrollIntoView, useScrollSchedule } from "../utils/scroll";
import { uiName } from "../utils/ui-name";
import { DashboardEventText } from "./dashboard-event-text";
import { type HoverTipContent, useHoverTip } from "./hover-tip";

const TIME_COL_WIDTH = 7;

export function DashboardView(
  props: Readonly<{
    dashboard: DashboardState;
    mouseEnabled?: () => boolean;
    now?: () => number;
    onRowClick?: () => void;
    onRowOpen?: () => void;
    onShowIn?: () => void;
    onBranchClick?: () => void;
    branchLane?: (name: string) => number | null;
    staleEventTip?: (event: DashboardEvent, now: number) => HoverTipContent | null;
  }>,
) {
  const isDoubleClick = doubleClicks();
  const renderer = useRenderer();
  const hoverTip = useHoverTip();
  const t = useT();
  const [providerHovered, setProviderHovered] = createSignal<number | null>(null);
  const [branchHovered, setBranchHovered] = createSignal<number | null>(null);
  const modules = useProviderModules();
  const d = props.dashboard;
  const [hovered, setHovered] = createSignal<number | null>(null);
  const isSelected = createSelector(d.cursor);
  const isHovered = createSelector(hovered);
  const days = () => d.settings().windowDays;

  const badgeClick = (down: MouseEvent, index: number, then?: () => void) => {
    if (down.button !== MouseButton.LEFT || props.mouseEnabled?.() === false) return;
    down.preventDefault();
    down.stopPropagation();
    d.select(index);
    props.onRowClick?.();
    hoverTip(null);
    then?.();
    dropRepeatSelection(renderer);
  };
  const laneFill = (name: string) => {
    const lane = props.branchLane?.(name) ?? null;
    return lane === null ? t().accent : getColorForColumn(lane, t().graphColors);
  };
  const branchWidth = createMemo(() => branchColumnWidth(d.allEvents()));
  const providerWidth = createMemo(() => {
    let longest = "Provider".length;
    for (const event of d.allEvents()) longest = Math.max(longest, eventSourceName(event, modules).length + 2);
    return longest + 2;
  });

  const dimensions = useTerminalDimensions();
  const rowWindow = useScrollWindow({ count: () => d.rows().length, screenHeight: () => dimensions().height });
  const shownRows = createMemo(() => {
    const { start, end } = rowWindow.range();
    return d.rows().slice(start, end);
  });
  const schedule = useScrollSchedule();
  createEffect(() => {
    const index = d.cursor();
    if (index >= 0) scheduleScrollIntoView(schedule, () => rowWindow.scrollIntoView(index));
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
        <box flexShrink={0} width={branchWidth() + 3} paddingLeft={1}>
          {header("Branch")}
        </box>
        <box flexGrow={1} paddingLeft={1}>
          {header("Event")}
        </box>
        <box flexShrink={0} width={HASH_COL_WIDTH} paddingLeft={1}>
          {header("Commit")}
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
                  ? "reading events…"
                  : d.totalCount() > 0
                    ? d.filter()
                      ? `No event matches "${d.filter()}". Esc clears the filter.`
                      : d.hidden().size === 0 && d.mode() === "problems only"
                        ? `No problems in the last ${days() === 1 ? "day" : `${days()} days`}. p shows every event.`
                        : "Every event is hidden. Click a provider's badge to show its events."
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
              const muted = () => (active() ? providerColors(t(), "dashboard", modules).bg : t().foregroundMuted);
              const strong = (text: string) => (active() ? <strong>{text}</strong> : text);
              return (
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
                    d.select(index());
                    props.onRowClick?.();
                    if (isDoubleClick(row.kind === "event" ? row.event.id : row)) {
                      hoverTip(null);
                      props.onRowOpen?.();
                    }
                    dropRepeatSelection(renderer);
                  }}
                >
                  <Switch>
                    <Match when={row.kind === "date" && row}>
                      {date => (
                        <box flexDirection="row" flexGrow={1} minWidth={0}>
                          <text flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
                            <span
                              style={{ fg: t().border }}
                            >{`${"─".repeat(providerWidth() + branchWidth() + 3)} `}</span>
                            {`${formatDayLabel(date().time, props.now?.())} `}
                          </text>
                          <box flexGrow={1} height={1} border={["top"]} borderStyle="single" borderColor={t().border} />
                        </box>
                      )}
                    </Match>
                    <Match when={row.kind === "event" && row}>
                      {eventRow => {
                        const colors = () => providerColors(t(), eventRow().event.source, modules);
                        const sourceLabel = () => eventSourceName(eventRow().event, modules);
                        const oldTip = () => props.staleEventTip?.(eventRow().event, (props.now ?? clockNow)()) ?? null;
                        return (
                          <>
                            <box flexShrink={0} width={providerWidth()} overflow="hidden" flexDirection="row">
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
                                onMouseDown={(down: MouseEvent) => badgeClick(down, index(), props.onShowIn)}
                              >
                                {` ${sourceLabel()} `}
                              </text>
                            </box>
                            <box flexShrink={0} width={branchWidth() + 3} overflow="hidden" flexDirection="row">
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
                                    text: cutBranch(branch) !== branch ? branch : "",
                                    hint: `click to open the ${uiName("Info")} tab`,
                                  });
                                }}
                                onMouseOut={() => {
                                  setBranchHovered(null);
                                  hoverTip(null);
                                }}
                                onMouseDown={(down: MouseEvent) => {
                                  if (eventRow().event.branch) badgeClick(down, index(), props.onBranchClick);
                                }}
                              >
                                {eventRow().event.branch ? ` ${cutBranch(eventRow().event.branch ?? "")} ` : ""}
                              </text>
                            </box>
                            <box flexGrow={1} flexShrink={1} minWidth={0} paddingLeft={1} paddingRight={2}>
                              <DashboardEventText
                                event={eventRow().event}
                                color={active() ? providerColors(t(), "dashboard", modules).bg : undefined}
                                bold={active()}
                                muted={!active() && !isDashboardProblem(eventRow().event)}
                                now={props.now?.()}
                              />
                            </box>
                            <box flexShrink={0} width={HASH_COL_WIDTH} paddingLeft={1} overflow="hidden">
                              <text wrapMode="none" truncate fg={muted()}>
                                {strong(eventRow().event.sha.slice(0, 7))}
                              </text>
                            </box>
                            <box flexShrink={0} width={TIME_COL_WIDTH} paddingLeft={1}>
                              <text
                                wrapMode="none"
                                fg={oldTip() ? t().warning : muted()}
                                onMouseOver={(event: MouseEvent) =>
                                  hoverTip(event.target, oldTip() ?? { text: formatDateTime(eventRow().event.time) })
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
