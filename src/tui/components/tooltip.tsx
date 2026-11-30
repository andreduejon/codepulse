import type { BoxRenderable, Renderable } from "@opentui/core";
import { Portal, useTerminalDimensions } from "@opentui/solid";
import { createEffect, createMemo, createSignal, For, type JSX, on, onCleanup, Show, untrack } from "solid-js";
import { monotonicNow } from "../../core/monotonic";
import { useTooltipSettings } from "../context/tooltips";
import { useT } from "../hooks/use-t";
import { cellWidth } from "../utils/terminal-text";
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
}

/** The anchor of the renderable under the mouse: its place on the screen. */
export const anchorOf = (renderable: Renderable): TooltipAnchor => ({
  x: renderable.screenX,
  y: renderable.screenY,
  width: renderable.width,
});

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
    children: JSX.Element;
  }>,
) {
  const settings = useTooltipSettings();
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
      () => settings.enabled() && props.anchor !== null && props.height > 0,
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
        <TooltipBox anchor={anchor()} width={props.width} height={props.height}>
          {props.children}
        </TooltipBox>
      )}
    </Show>
  );
}

/**
 * A tooltip of plain text, whole: wrapped at spaces into lines at most `room` columns wide (60 by default), or what the
 * screen holds inside the frame and its padding.
 */
export function TextTooltip(
  props: Readonly<{ anchor: TooltipAnchor | null; text: string; room?: number; clock?: TooltipClock }>,
) {
  const t = useT();
  const dimensions = useTerminalDimensions();
  const lines = createMemo(() => wrapWords(props.text, Math.min(props.room ?? 60, dimensions().width - 4)));
  return (
    <Tooltip
      clock={props.clock}
      anchor={props.anchor}
      width={lines().reduce((width, line) => Math.max(width, cellWidth(line)), 0)}
      height={lines().length}
    >
      <box flexDirection="column">
        <For each={lines()}>
          {line => (
            <text fg={t().foreground} wrapMode="none">
              {line}
            </text>
          )}
        </For>
      </box>
    </Tooltip>
  );
}

/** The open tooltip's framed box on the root, placed by its anchor and the screen. */
function TooltipBox(props: Readonly<{ anchor: TooltipAnchor; width: number; height: number; children: JSX.Element }>) {
  const t = useT();
  const dimensions = useTerminalDimensions();
  /** The content, a column of padding on both sides, inside a frame; never wider than the screen. */
  const width = () => Math.min(props.width + 4, dimensions().width);
  const height = () => props.height + 2;
  const left = () => Math.max(0, Math.min(props.anchor.x, dimensions().width - width()));
  const top = () => {
    const below = props.anchor.y + 1;
    return below + height() <= dimensions().height ? below : Math.max(0, props.anchor.y - height());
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
