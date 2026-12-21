import { MouseButton, type MouseEvent, type Selection } from "@opentui/core";

/**
 * A drag over text: the mouse moved between press and release (OpenTUI's selection is no longer at its start). A
 * click, a double click's word, a triple click's line are not, nor a click whose row was drawn again under it: its
 * anchor moved with the text it was on, the mouse didn't.
 */
export const isDragSelection = (selection: Selection | null | undefined): boolean =>
  !!selection && selection.behavior === "cell" && !selection.isStart;

/**
 * A left click that acts as the mouse is let go, as a button does, and not if the mouse moved while it was held: that
 * press was a drag over text to copy it, and the row under it must not open what would then be dragged over.
 *
 * `act` gets the release. The press is kept from the app's other handlers and OpenTUI's own (its focus) with
 * `preventDefault`, and with `stop` from the rows around this one too.
 */
export function onClick(act: (event: MouseEvent) => void, options: { stop?: boolean } = {}) {
  let pressed = false;
  let dragged = false;
  return {
    onMouseDown: (event: MouseEvent) => {
      pressed = event.button === MouseButton.LEFT;
      dragged = false;
      if (!pressed) return;
      event.preventDefault();
      if (options.stop) event.stopPropagation();
    },
    /** A press beside text, moved: OpenTUI sends the drag to the row it started on. */
    onMouseDrag: () => {
      if (pressed) dragged = true;
    },
    onMouseUp: (event: MouseEvent) => {
      const click = pressed && !dragged && event.button === MouseButton.LEFT;
      pressed = false;
      if (click && !isDragSelection(event.target?.ctx.getSelection())) act(event);
    },
  };
}
