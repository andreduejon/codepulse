import type { BoxRenderable, Renderable } from "@opentui/core";
import { Portal, useRenderer, useTerminalDimensions } from "@opentui/solid";
import { createEffect, createMemo, createSignal, For, type JSX, on, onCleanup, Show, untrack } from "solid-js";
import { monotonicNow } from "../../core/monotonic";
import type { Theme } from "../context/theme";
import { useTooltipSettings } from "../context/tooltips";
import { useT } from "../hooks/use-t";
import { cellWidth, truncateCells } from "../utils/terminal-text";
import { noteParts, plainNote } from "../utils/ui-name";
import { wrapWords } from "../utils/wrap-words";

const REOPEN_MS = 300;

export interface TooltipClock {
  open: number;
  closedAt: number;
}

export const newTooltipClock = (): TooltipClock => ({ open: 0, closedAt: Number.NEGATIVE_INFINITY });

export interface TooltipAnchor {
  x: number;
  y: number;
  width: number;
  /** The column it ends by (a card's right edge): it opens further left where it must. The screen's edge without. */
  end?: number;
}

export const anchorOf = (renderable: Renderable): TooltipAnchor => ({
  x: renderable.screenX,
  y: renderable.screenY,
  width: renderable.width,
});

export const tooltipRows = (anchor: TooltipAnchor, screenHeight: number, notes = 0): number =>
  Math.max(1, Math.max(screenHeight - anchor.y - 1, anchor.y) - 2 - notes);

export const hintNotes = (hint: string | undefined, alone = false): string[] =>
  hint ? (alone ? [hint] : ["", hint]) : [];

export const moreNote = (count: number, unit = ""): string => `and ${count} more${unit ? ` ${unit}` : ""}`;

export function Tooltip(
  props: Readonly<{
    anchor: TooltipAnchor | null;
    width: number;
    height: number;
    /** Shared with the tooltips it hands over to; its own otherwise. */
    clock?: TooltipClock;
    notes?: readonly string[];
    onResize?: () => void;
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
  createEffect(
    on(
      () => settings.enabled() && props.anchor !== null && props.height + (props.notes?.length ?? 0) > 0,
      wanted => {
        clearTimeout(timer);
        if (!wanted) return hide();
        // At once while another is open (it is handing over) or one closed just before (the next badge in a row).
        const delay = untrack(settings.delay);
        if (delay <= 0 || clock.open > 0 || monotonicNow() - clock.closedAt < REOPEN_MS) show();
        else timer = setTimeout(show, delay);
      },
    ),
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

export interface MarkedPart {
  part: string;
  color: (theme: Theme) => string;
}

export function TextTooltip(
  props: Readonly<{
    anchor: TooltipAnchor | null;
    text: string;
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

export function TooltipBox(
  props: Readonly<{
    anchor: TooltipAnchor;
    width: number;
    height: number;
    bottom?: number;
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
    if (below + height() <= Math.min(props.bottom ?? dimensions().height, dimensions().height)) return below;
    if (above >= 0) return above;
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
