import type { BoxRenderable, MouseEvent, Renderable } from "@opentui/core";
import { createMemo, createSignal, Show } from "solid-js";
import { useBannerScroll } from "../hooks/use-banner-scroll";
import { cellWidth, middleTruncateCells, sliceCells, truncateCells } from "../utils/terminal-text";
import { useHoverTip } from "./hover-tip";

/** A tail narrower than this is left out: `  Cr…` says nothing. */
const MIN_TAIL_WIDTH = 8;

/** A one-line label cut to its box, which scrolls its whole text into view while it is active. */
export function ScrollingLabel(
  props: Readonly<{
    text: string;
    active: boolean;
    fg: string;
    selectable?: boolean;
    grow?: boolean;
    /** Bold text (the graph's active subject). */
    bold?: boolean;
    /**
     * Extra text after the name in its own color (a failure reason, a count): cut first when space is short, so the
     * name keeps its room, and scrolled into view with the name on the selected row. Starts with its own separator.
     */
    tail?: string;
    tailFg?: string;
    /** Where a label at rest is cut: at its end, or in its middle so a file name keeps its extension. */
    cut?: "end" | "middle";
    /**
     * The mouse on the label while its text is cut (and off it): for a tooltip with the whole text. Without it, the
     * app's tooltip shows the whole text.
     */
    onHover?: (target: Renderable | null) => void;
  }>,
) {
  const [width, setWidth] = createSignal(0);
  // Skip useHoverTip allocation when caller handles hover (e.g. every graph row).
  const ownTip = props.onHover ? undefined : useHoverTip();
  const hover = (target: Renderable | null) =>
    props.onHover ? props.onHover(target) : ownTip?.(target, target ? { text: full() } : null);
  const tail = () => props.tail ?? "";
  const full = () => props.text + tail();
  const fullWidth = createMemo(() => cellWidth(full()));
  // Measured in terminal columns, so wide (CJK) characters and emoji scroll and cut correctly.
  const overflow = () => (props.active && width() > 0 ? Math.max(0, fullWidth() - width()) : 0);
  const offset = useBannerScroll(overflow);
  /** The visible name and tail. A tail is dropped rather than shown as a stub of a few columns. */
  const parts = createMemo(
    (): [string, string] => {
      const w = width();
      if (w <= 0) return [props.text, tail()];
      const nameWidth = cellWidth(props.text);
      // At rest at its start (before and between scrolls), a scrolling label ends in … like any cut one.
      if (overflow() > 0 && offset() > 0) {
        const start = offset();
        const head = start < nameWidth ? sliceCells(props.text, start, Math.min(w, nameWidth - start)) : "";
        return [head, sliceCells(tail(), Math.max(0, start - nameWidth), w - cellWidth(head))];
      }
      if (nameWidth >= w) return [(props.cut === "middle" ? middleTruncateCells : truncateCells)(props.text, w), ""];
      const room = w - nameWidth;
      const tText = tail();
      return [props.text, room >= MIN_TAIL_WIDTH || cellWidth(tText) <= room ? truncateCells(tText, room) : ""];
    },
    undefined,
    { equals: (a, b) => a[0] === b[0] && a[1] === b[1] },
  );
  // Position text absolutely so flex layout alone sizes the box without feedback loops.
  return (
    // `grow={false}` keeps the label at its text's width so something can follow it: it grows (strongly, so a spacer
    // after it only gets what the label leaves) up to that width. A plain flexShrink does not shrink it in opentui.
    <box
      flexGrow={props.grow === false ? 1000 : 1}
      flexShrink={1}
      flexBasis={0}
      maxWidth={props.grow === false ? fullWidth() : undefined}
      minWidth={0}
      height={1}
      overflow="hidden"
      onSizeChange={function (this: BoxRenderable) {
        setWidth(this.width);
      }}
    >
      <text
        position="absolute"
        left={0}
        top={0}
        // Until the room is measured (the first frame), the whole text, clipped by the box.
        width={width() > 0 ? width() : undefined}
        selectable={props.selectable}
        wrapMode="none"
        fg={props.fg}
        onMouseOver={(event: MouseEvent) => {
          if (width() > 0 && fullWidth() > width()) hover(event.target);
        }}
        onMouseOut={() => hover(null)}
      >
        <Show when={props.bold} fallback={parts()[0]}>
          <strong>
            <span>{parts()[0]}</span>
          </strong>
        </Show>
        <Show when={parts()[1]}>{visible => <span style={{ fg: props.tailFg ?? props.fg }}>{visible()}</span>}</Show>
      </text>
    </box>
  );
}
