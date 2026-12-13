import type { MouseEvent, TextRenderable } from "@opentui/core";
import { createSignal, type JSX } from "solid-js";
import { middleTruncateCells, truncateCells } from "../utils/terminal-text";

/**
 * `text` cut to `width` columns with the app's one `…` (OpenTUI's own cut writes `...`); whole before the room is
 * measured.
 */
export const cutTo = (text: string, width: number, cut: "end" | "middle" = "end") =>
  width <= 0 ? text : (cut === "middle" ? middleTruncateCells : truncateCells)(text, width);

/**
 * One line of text in the room its row leaves, measured in terminal columns: its content is given that width to cut
 * itself to (`cutTo`), so a text with highlighted or coloured spans is cut with … too.
 */
export function FitText(
  props: Readonly<{
    children: (width: number) => JSX.Element;
    fg?: string;
    selectable?: boolean;
    /**
     * `false` keeps it at its text's width (`fullWidth`), so something can follow it: it grows (strongly, so a spacer
     * after it only gets what it leaves) up to that width.
     */
    grow?: boolean;
    fullWidth?: number;
    onMouseOver?: (event: MouseEvent) => void;
    onMouseOut?: () => void;
  }>,
) {
  const [width, setWidth] = createSignal(0);
  return (
    // Sized by its row alone (a basis of 0, no minimum): what it shows never changes its width, so it is measured
    // without a loop, and is the row's own child like any text.
    <text
      flexGrow={props.grow === false ? 1000 : 1}
      flexShrink={1}
      flexBasis={0}
      maxWidth={props.grow === false ? props.fullWidth : undefined}
      minWidth={0}
      selectable={props.selectable}
      wrapMode="none"
      fg={props.fg}
      onMouseOver={props.onMouseOver}
      onMouseOut={props.onMouseOut}
      // A text tells its new size by this event (OpenTUI calls `onSizeChange` only on boxes).
      ref={(text: TextRenderable) => text.on("line-info-change", () => setWidth(text.width))}
    >
      {props.children(width())}
    </text>
  );
}
