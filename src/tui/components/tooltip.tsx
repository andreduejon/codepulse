import type { BoxRenderable, Renderable } from "@opentui/core";
import { Portal, useRenderer } from "@opentui/solid";
import { createEffect, createMemo, createSignal, For, type JSX, on, onCleanup, Show, untrack } from "solid-js";
import { monotonicNow } from "../../core/monotonic";
import type { Theme } from "../context/theme";
import { useTooltipSettings } from "../context/tooltips";
import { useT } from "../hooks/use-t";
import { useTerminalDimensions } from "../hooks/use-terminal-dimensions";
import { cellWidth, truncateCells } from "../utils/terminal-text";
import { noteParts, plainNote } from "../utils/ui-name";
import { wrapWords } from "../utils/wrap-words";

/** With a delay: back on something within this long after a tooltip closed (the next badge in a row), it opens at once. */
const REOPEN_MS = 300;

/**
 * Tooltips that hand over to each other (the app's one host has one of each kind): whether one is open, and when the
 * last closed. Moving on from one, whatever its kind, opens the next at once.
 */
export interface TooltipClock {
  open: number;
  closedAt: number;
}

export const newTooltipClock = (): TooltipClock => ({ open: 0, closedAt: Number.NEGATIVE_INFINITY });

/** Where a tooltip points: the screen cell and width of what it explains. */
export interface TooltipAnchor {
  x: number;
  y: number;
  width: number;
  /** The column it ends by (a card's right edge): it opens further left where it must. The screen's edge without. */
  end?: number;
}

/** The anchor of the renderable under the mouse: its place on the screen. */
export const anchorOf = (renderable: Renderable): TooltipAnchor => ({
  x: renderable.screenX,
  y: renderable.screenY,
  width: renderable.width,
});

/**
 * The lines a tooltip's content may take at this anchor: the room below it or above it, whichever is larger, inside the
 * frame, less its notes (`notes`: what a click opens). At least one: a tooltip always says something.
 */
export const tooltipRows = (anchor: TooltipAnchor, screenHeight: number, notes = 0): number =>
  Math.max(1, Math.max(screenHeight - anchor.y - 1, anchor.y) - 2 - notes);

/**
 * What a click opens, as a tooltip's last lines: set apart by an empty line from what else it says, alone without
 * (a badge shown whole has only that to say).
 */
export const hintNotes = (hint: string | undefined, alone = false): string[] =>
  hint ? (alone ? [hint] : ["", hint]) : [];

/** What a cut tooltip says it left out, muted under what it shows. */
export const moreNote = (count: number, unit = ""): string => `and ${count} more${unit ? ` ${unit}` : ""}`;

/**
 * A small framed box under what it explains, drawn on the root (a Portal), so no row or scroll box around the anchor
 * cuts it off. It starts in the anchor's column, moves left to stay on the screen, and opens above the anchor when
 * there is no room below. Its content is the caller's, `width` × `height` cells, with a column of padding on each side.
 * The tooltip settings decide whether it opens, and when: once the mouse has rested on the anchor their delay, so one
 * passing over opens nothing, and at once again when one closed just before. Turned off, an open one closes.
 */
export function Tooltip(
  props: Readonly<{
    anchor: TooltipAnchor | null;
    width: number;
    height: number;
    /** Shared with the tooltips it hands over to; its own otherwise. */
    clock?: TooltipClock;
    /** Muted lines under the content, each its own: what it left out (`and 4 more`), what a click opens. */
    notes?: readonly string[];
    /** The screen resized while it is open: what it pointed at has moved, so its owner closes it. */
    onResize?: () => void;
    /** Opens above its anchor where that has room: what is below matters more (the setup's Summary under its band). */
    above?: boolean;
    children: JSX.Element;
  }>,
) {
  const settings = useTooltipSettings();
  const t = useT();
  // Read as a note is drawn, not tracked: a closed tooltip does not listen to the screen.
  const renderer = useRenderer();
  const [open, setOpen] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clock = props.clock ?? newTooltipClock();
  const show = () => {
    if (untrack(open)) return;
    clock.open++;
    setOpen(true);
  };
  const hide = () => {
    if (!untrack(open)) return;
    clock.open--;
    clock.closedAt = monotonicNow();
    setOpen(false);
  };
  /**
   * Where it is wanted, or null: the mouse resting on a place starts the delay, one moving to another place starts it
   * again. What it shows changing meanwhile (an age, a status), drawn with a new anchor in the same place, does not.
   */
  const wantedAt = createMemo(() => {
    const anchor = props.anchor;
    if (!settings.enabled() || anchor === null || props.height + (props.notes?.length ?? 0) <= 0) return null;
    return `${anchor.x},${anchor.y},${anchor.width}`;
  });
  createEffect(
    on(wantedAt, wanted => {
      clearTimeout(timer);
      if (!wanted) return hide();
      // At once while another is open (it is handing over) or one closed just before (the next badge in a row).
      const delay = untrack(settings.delay);
      if (delay <= 0 || clock.open > 0 || monotonicNow() - clock.closedAt < REOPEN_MS) show();
      else timer = setTimeout(show, delay);
    }),
  );
  onCleanup(() => {
    clearTimeout(timer);
    if (untrack(open)) clock.open--;
  });
  return (
    // Only an open one measures the screen: each measurer listens to the renderer's resizes, and every graph row with
    // refs has a tooltip.
    <Show when={open() && settings.enabled() && props.anchor}>
      {anchor => (
        <TooltipBox
          anchor={anchor()}
          onResize={props.onResize}
          bottom={props.above ? anchor().y + 1 : undefined}
          width={Math.max(props.width, ...(props.notes ?? []).map(note => cellWidth(plainNote(note))))}
          height={props.height + (props.notes?.length ?? 0)}
        >
          {props.children}
          {/* Cut with … to what the screen holds inside the frame and its padding. */}
          <For each={props.notes}>
            {note => (
              <text fg={t().foregroundMuted} wrapMode="none">
                {/* An empty note is the line between what a tooltip says and what a click opens. A screen's name in it
                    reads as UI: in the accent, underlined. Cut, it is plain. */}
                {cellWidth(plainNote(note)) > renderer.width - 4 ? (
                  truncateCells(plainNote(note), renderer.width - 4)
                ) : plainNote(note) === "" ? (
                  " "
                ) : (
                  <For each={noteParts(note)}>
                    {part =>
                      part.ui ? (
                        <u>
                          <span style={{ fg: t().accent }}>{part.text}</span>
                        </u>
                      ) : (
                        part.text
                      )
                    }
                  </For>
                )}
              </text>
            )}
          </For>
        </TooltipBox>
      )}
    </Show>
  );
}

/**
 * A tooltip of plain text, whole: wrapped at spaces into lines at most `room` columns wide (60 by default), or what the
 * screen holds inside the frame and its padding. More lines than the screen holds at its anchor: those that fit, then
 * `and N more lines`. `hint` says, muted below, what a click opens.
 */
/** A part of a tooltip's text in a colour of its own (a stale scan's age, in the warning colour, as on its row). */
export interface MarkedPart {
  part: string;
  color: (theme: Theme) => string;
}

export function TextTooltip(
  props: Readonly<{
    anchor: TooltipAnchor | null;
    text: string;
    /** Drawn in its colour on the line that holds it whole. */
    marked?: MarkedPart;
    room?: number;
    hint?: string;
    clock?: TooltipClock;
    onResize?: () => void;
  }>,
) {
  const t = useT();
  // The screen's size read as the tooltip changes, not tracked: the app's one stays mounted, and tracking would listen
  // to every resize. The open box itself follows the screen.
  const renderer = useRenderer();
  const layout = createMemo(() => {
    // No text: the hint alone (a badge that fits says only what a click on it opens).
    const all = props.text ? wrapWords(props.text, Math.min(props.room ?? 60, renderer.width - 4)) : [];
    const hint = hintNotes(props.hint, all.length === 0);
    const rows = props.anchor ? tooltipRows(props.anchor, renderer.height, hint.length) : all.length;
    if (all.length <= rows) return { lines: all, notes: hint };
    const lines = all.slice(0, Math.max(1, rows - 1));
    return { lines, notes: [moreNote(all.length - lines.length, "lines"), ...hint] };
  });
  return (
    <Tooltip
      clock={props.clock}
      anchor={props.anchor}
      width={layout().lines.reduce((width, line) => Math.max(width, cellWidth(line)), 0)}
      height={layout().lines.length}
      notes={layout().notes}
      onResize={props.onResize}
    >
      <box flexDirection="column">
        <For each={layout().lines}>
          {line => {
            const marked = props.marked;
            const at = marked ? line.indexOf(marked.part) : -1;
            return (
              <text fg={t().foreground} wrapMode="none">
                {marked && at >= 0 ? (
                  <>
                    {line.slice(0, at)}
                    <span style={{ fg: marked.color(t()) }}>{marked.part}</span>
                    {line.slice(at + marked.part.length)}
                  </>
                ) : (
                  line
                )}
              </text>
            );
          }}
        </For>
      </box>
    </Tooltip>
  );
}

/**
 * The open tooltip's framed box on the root, placed by its anchor and the screen: below it, or above when there is no
 * room. A dropdown's list opens in one too.
 */
export function TooltipBox(
  props: Readonly<{
    anchor: TooltipAnchor;
    width: number;
    height: number;
    /** The first row it may not reach below its anchor (past a card's edge): longer, it opens above when that has room. */
    bottom?: number;
    /** The first row it may reach above its anchor (a card's rows, under its title and tabs). */
    ceiling?: number;
    onResize?: () => void;
    children: JSX.Element;
  }>,
) {
  const t = useT();
  const dimensions = useTerminalDimensions();
  // Only an open one listens: a resize moves what it points at.
  createEffect(on(dimensions, () => props.onResize?.(), { defer: true }));
  /** The content, a column of padding on both sides, inside a frame; never wider than the screen. */
  const width = () => Math.min(props.width + 4, dimensions().width);
  const height = () => props.height + 2;
  const left = () =>
    Math.max(
      0,
      Math.min(props.anchor.x, Math.min(props.anchor.end ?? dimensions().width, dimensions().width) - width()),
    );
  const top = () => {
    const below = props.anchor.y + 1;
    const above = props.anchor.y - height();
    const bottom = Math.min(props.bottom ?? dimensions().height, dimensions().height);
    const ceiling = Math.max(0, props.ceiling ?? 0);
    if (below + height() <= bottom) return below;
    if (above >= ceiling) return above;
    // Room on neither side: the side with more, above on a tie, so it covers less of what is past its edge (a card's
    // footer, which says how to close it).
    if (props.anchor.y - ceiling >= bottom - below) return Math.max(0, above);
    return below + height() <= dimensions().height ? below : Math.max(0, above);
  };
  return (
    <Portal
      ref={wrapper => {
        // The Portal's own box is laid out on the root after the app: lift it out of the flow, to the screen's corner.
        const box = wrapper as BoxRenderable;
        box.position = "absolute";
        box.left = 0;
        box.top = 0;
        box.zIndex = 100;
      }}
    >
      <box
        position="absolute"
        left={left()}
        top={top()}
        width={width()}
        zIndex={100}
        flexDirection="column"
        border
        borderStyle="single"
        borderColor={t().border}
        backgroundColor={t().backgroundPanel}
        paddingX={1}
      >
        {props.children}
      </box>
    </Portal>
  );
}
