import type { Renderable } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { type Accessor, createMemo, createSignal, For } from "solid-js";
import { wrapBadges } from "../utils/badges";
import { cellWidth } from "../utils/terminal-text";
import { truncateName } from "../utils/truncate";
import Badge from "./badge";
import { anchorOf, Tooltip, type TooltipAnchor } from "./tooltip";

/** A badge as a tooltip shows it: its name, and its color as `Badge` takes it. */
export interface TipBadge {
  name: string;
  color?: string;
  colorIndex?: number;
  dimmed?: boolean;
  /** Its text color, when not the badge's own (a status chip's). */
  fg?: string;
}

/** A badge's name is cut at this many columns, ending in `…`: a longer one shows whole in its tooltip. */
export const BADGE_NAME_MAX = 30;
/** At most this many badges of a kind show in a graph row; the others go into a `+N` badge with a tooltip. */
export const BADGES_SHOWN_MAX = 3;
/** The widest line of badges in a tooltip. */
const TOOLTIP_ROOM = 60;

/** A hovered badge's tooltip: where it is, the badges it shows, and how wide a line of them may be. */
export interface BadgeTip {
  anchor: TooltipAnchor;
  badges: readonly TipBadge[];
  room?: number;
}

/**
 * The badges a hovered badge stands for (a `+N`'s hidden ones, or a cut badge itself, whole), for one tooltip shared
 * by the badges of a row or a section. `hover(badges)` is a badge's `onHover`; `room` overrides the tooltip's.
 */
export function createBadgeTip(): {
  tip: Accessor<BadgeTip | null>;
  hover: (badges: () => readonly TipBadge[], room?: () => number) => (target: Renderable | null) => void;
} {
  const [tip, setTip] = createSignal<BadgeTip | null>(null);
  return {
    tip,
    hover: (badges, room) => target =>
      setTip(target ? { anchor: anchorOf(target), badges: badges(), ...(room ? { room: room() } : {}) } : null),
  };
}

/**
 * A tooltip of badges, in their colors and order, whole (up to its room): side by side in lines `room` columns wide,
 * a line between two lines of badges, as between the command bar's rows.
 */
export function BadgeTooltip(
  props: Readonly<{
    tip: BadgeTip | null;
    /** Off behind a dialog. */
    mouseEnabled?: () => boolean | undefined;
    /** The widest line of badges; 60 columns by default. */
    room?: number;
  }>,
) {
  const renderer = useRenderer();
  const room = () => props.tip?.room ?? props.room ?? TOOLTIP_ROOM;
  /**
   * The longest name: what the screen holds inside the frame (its border and padding, 4) and the badge's own padding
   * (2). `room` only decides where badges wrap: one longer than a line has a line of its own, whole. Read from the
   * renderer when the tooltip changes, not tracked: every row with refs has one, and tracking would listen to resizes.
   */
  const longest = () => Math.max(8, renderer.width - 6);
  const layout = createMemo(() => {
    const badges = props.tip?.badges ?? [];
    const names = badges.map(badge => truncateName(badge.name, longest()));
    const wrapped = wrapBadges(names, room(), cellWidth);
    let next = 0;
    return {
      width: wrapped.width,
      lines: wrapped.lines.map(line => line.map(() => badges[next++] as TipBadge)),
    };
  });
  return (
    <Tooltip
      anchor={props.mouseEnabled?.() === false ? null : (props.tip?.anchor ?? null)}
      width={layout().width}
      height={Math.max(0, layout().lines.length * 2 - 1)}
    >
      <box flexDirection="column" gap={1}>
        <For each={layout().lines}>
          {line => (
            <box flexDirection="row" gap={1}>
              <For each={line}>
                {badge => (
                  <Badge
                    name={badge.name}
                    color={badge.color}
                    colorIndex={badge.colorIndex}
                    dimmed={badge.dimmed}
                    fg={badge.fg}
                    maxLength={longest()}
                    noShrink
                  />
                )}
              </For>
            </box>
          )}
        </For>
      </box>
    </Tooltip>
  );
}
