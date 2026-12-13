import { useRenderer } from "@opentui/solid";
import { createMemo, For } from "solid-js";
import { useT } from "../hooks/use-t";
import { wrapBadges } from "../utils/badges";
import { cellWidth } from "../utils/terminal-text";
import { truncateName } from "../utils/truncate";
import { wrapWords } from "../utils/wrap-words";
import Badge from "./badge";
import { hintNotes, moreNote, Tooltip, type TooltipAnchor, type TooltipClock, tooltipRows } from "./tooltip";

/** A badge as a tooltip shows it: its name, and its color as `Badge` takes it. */
export interface TipBadge {
  name: string;
  color?: string;
  colorIndex?: number;
  dimmed?: boolean;
  /** Its text color, when not the badge's own (a status chip's). */
  fg?: string;
}

/** The widest line of badges in a tooltip. */
const TOOLTIP_ROOM = 60;

/** A hovered badge's tooltip: where it is, the badges it shows, and how wide a line of them may be. */
export interface BadgeTip {
  anchor: TooltipAnchor;
  badges: readonly TipBadge[];
  room?: number;
  /** What a click opens, muted below. */
  hint?: string;
  /** Opens above the badge where that has room. */
  above?: boolean;
}

/**
 * A tooltip of badges, in their colors and order, whole (up to its room): side by side in lines `room` columns wide,
 * a line between two lines of badges, as between the command bar's rows. More lines than the screen holds at its
 * anchor: those that fit, then `and N more`.
 */
export function BadgeTooltip(
  props: Readonly<{
    /** What to show and where; its `room` is the widest line of badges, 60 columns by default. */
    tip: BadgeTip | null;
    clock?: TooltipClock;
    onResize?: () => void;
  }>,
) {
  const renderer = useRenderer();
  const room = () => props.tip?.room ?? TOOLTIP_ROOM;
  /**
   * The longest name: what the screen holds inside the frame (its border and padding, 4) and the badge's own padding
   * (2). `room` only decides where badges wrap: one longer than a line has a line of its own, whole. Read from the
   * renderer when the tooltip changes, not tracked: the screen's size matters only as it opens.
   */
  const longest = () => Math.max(8, renderer.width - 6);
  const layout = createMemo(() => {
    const tip = props.tip;
    const badges = tip?.badges ?? [];
    const names = badges.map(badge => truncateName(badge.name, longest()));
    const wrapped = wrapBadges(names, room(), cellWidth);
    let next = 0;
    const all = wrapped.lines.map(line => line.map(() => badges[next++] as TipBadge));
    const hint = hintNotes(tip?.hint);
    // Each line of badges and the line after it, but the last's; with a note for what is left out.
    const rows = tip ? tooltipRows(tip.anchor, renderer.height, hint.length) : 0;
    if (all.length * 2 - 1 <= rows) return { width: wrapped.width, lines: all, notes: hint };
    const lines = all.slice(0, Math.max(1, Math.floor(rows / 2)));
    const shown = lines.reduce((sum, line) => sum + line.length, 0);
    return { width: wrapped.width, lines, notes: [moreNote(badges.length - shown), ...hint] };
  });
  return (
    <Tooltip
      clock={props.clock}
      anchor={props.tip?.anchor ?? null}
      width={layout().width}
      height={Math.max(0, layout().lines.length * 2 - 1)}
      notes={layout().notes}
      onResize={props.onResize}
      above={props.tip?.above}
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

/**
 * A line of badges and words that fits `room` columns: the longest name is cut first (down to 8 columns), then the
 * next, so `main ◀ feature/a-long-branch` keeps both ends readable on a narrow screen.
 */
function fitLine(line: readonly TipPart[], room: number): readonly TipPart[] {
  const parts = line.map(part => ("text" in part ? part : { ...part }));
  const width = () =>
    parts.reduce(
      (sum, part) => sum + ("text" in part ? cellWidth(part.text) : cellWidth(part.name) + 2),
      Math.max(0, parts.length - 1),
    );
  const badges = parts.filter((part): part is TipBadge => !("text" in part));
  for (let excess = width() - room; excess > 0; excess = width() - room) {
    const [longest, next] = [...badges].sort((a, b) => cellWidth(b.name) - cellWidth(a.name));
    const longestWidth = longest ? cellWidth(longest.name) : 0;
    if (!longest || longestWidth <= 8) break;
    // Down to the next longest at most, so two long names end up about as long as each other.
    const nextWidth = next ? cellWidth(next.name) : 0;
    const target = Math.max(8, longestWidth - excess, nextWidth < longestWidth ? nextWidth : longestWidth - 1);
    longest.name = truncateName(longest.name, target);
  }
  return parts;
}

/** A part of a titled badge's line: a badge, or muted text (`◀`, `draft`). */
export type TipPart = TipBadge | { text: string; color?: string };

/** A badge and what it stands for: a line of badges and words (a pull request's: `PR #123  main ◀ feature/x`), its title below. */
export interface TitledBadge {
  line: readonly TipPart[];
  title?: string;
}

/**
 * A tooltip of badges that say what they stand for (a pull request's, or a `+N`'s pull requests): each its line, then
 * its title wrapped within `room` columns (60 by default) or the widest line's, a blank line between two. More than
 * the screen holds at its anchor: those that fit (the first at least, its title cut), then `and N more`.
 */
export function TitledBadgeTooltip(
  props: Readonly<{
    anchor: TooltipAnchor | null;
    tips: readonly TitledBadge[] | null;
    room?: number;
    /** No blank line between two: lines that read as a table (a node's providers). */
    tight?: boolean;
    /** What a click opens, muted below. */
    hint?: string;
    clock?: TooltipClock;
    onResize?: () => void;
  }>,
) {
  const t = useT();
  const renderer = useRenderer();
  const room = () => props.room ?? TOOLTIP_ROOM;
  // As BadgeTooltip's: a name is cut only to what the screen holds.
  const longest = () => Math.max(8, renderer.width - 6);
  const partWidth = (part: TipPart) =>
    "text" in part ? cellWidth(part.text) : cellWidth(truncateName(part.name, longest())) + 2;
  const layout = createMemo(() => {
    const tips = props.tips ?? [];
    const lineWidth = (line: readonly TipPart[]) =>
      line.reduce((sum, part) => sum + partWidth(part), Math.max(0, line.length - 1));
    // A title takes the width of the widest line of badges, when that is wider than `room`, up to what the screen
    // holds inside the frame and its padding.
    const titleRoom = Math.min(Math.max(room(), ...tips.map(tip => lineWidth(tip.line))), renderer.width - 4);
    const all = tips.map(tip => ({
      line: fitLine(tip.line, renderer.width - 4),
      title: tip.title ? wrapWords(tip.title, titleRoom) : [],
    }));
    const heightOf = (entries: typeof all) =>
      entries.reduce((sum, entry) => sum + 1 + entry.title.length, props.tight ? 0 : Math.max(0, entries.length - 1));
    const hint = hintNotes(props.hint);
    const rows = props.anchor ? tooltipRows(props.anchor, renderer.height, hint.length) : heightOf(all);
    let entries = all;
    let notes = hint;
    if (heightOf(all) > rows) {
      // A line for the note on what is left out: as many whole as fit, the first anyway, its title cut to the space
      // left, with a note of its own.
      const space = rows - 1;
      let count = 1;
      while (count < all.length && heightOf(all.slice(0, count + 1)) <= space) count++;
      entries = all.slice(0, count);
      const more = all.length > count ? [moreNote(all.length - count)] : [];
      const [first] = entries;
      if (count === 1 && first && heightOf(entries) > space) {
        const kept = Math.max(0, space - 1 - more.length);
        entries = [{ ...first, title: first.title.slice(0, kept) }];
        notes = [moreNote(first.title.length - kept, "lines"), ...more, ...hint];
      } else notes = [...more, ...hint];
    }
    const widths = entries.flatMap(entry => [lineWidth(entry.line), ...entry.title.map(cellWidth)]);
    return { entries, notes, width: Math.max(0, ...widths), height: heightOf(entries) };
  });
  return (
    <Tooltip
      anchor={props.tips?.length ? props.anchor : null}
      width={layout().width}
      height={layout().height}
      notes={layout().notes}
      clock={props.clock}
      onResize={props.onResize}
    >
      <box flexDirection="column" gap={props.tight ? 0 : 1}>
        <For each={layout().entries}>
          {entry => (
            <box flexDirection="column">
              <box flexDirection="row" gap={1}>
                <For each={entry.line}>
                  {part =>
                    "text" in part ? (
                      <text fg={part.color ?? t().foregroundMuted} wrapMode="none" flexShrink={0}>
                        {part.text}
                      </text>
                    ) : (
                      <Badge
                        name={part.name}
                        color={part.color}
                        colorIndex={part.colorIndex}
                        dimmed={part.dimmed}
                        fg={part.fg}
                        maxLength={longest()}
                        noShrink
                      />
                    )
                  }
                </For>
              </box>
              <For each={entry.title}>
                {line => (
                  <text fg={t().foreground} wrapMode="none">
                    {line}
                  </text>
                )}
              </For>
            </box>
          )}
        </For>
      </box>
    </Tooltip>
  );
}
