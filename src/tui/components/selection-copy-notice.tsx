/**
 * Text dragged over goes to the clipboard as the mouse is let go: a notice at the top right says so for a moment, with
 * how much and how it starts, or that nothing was copied.
 */
import { Show } from "solid-js";
import { useSelectionCopy } from "../hooks/use-selection-copy";
import { truncateCells } from "../utils/terminal-text";
import MessageBox from "./message-box";

/** The notice's width: its frame, 1 + 4 columns each side, and the text between. */
export const SELECTION_COPY_NOTICE_WIDTH = 44;
/** What a line of text has of it: the frame's border and padding, and the inner padding, both sides. */
const TEXT_WIDTH = SELECTION_COPY_NOTICE_WIDTH - 1 - 2 - 8;

export function SelectionCopy() {
  const notice = useSelectionCopy();
  return (
    <Show when={notice()}>
      {shown => (
        <box position="absolute" top={1} right={2} width={SELECTION_COPY_NOTICE_WIDTH} zIndex={90}>
          <MessageBox
            kind={shown().copied ? "info" : "error"}
            variant="dialog"
            title={shown().title}
            message={truncateCells(shown().detail, TEXT_WIDTH)}
          />
        </box>
      )}
    </Show>
  );
}
