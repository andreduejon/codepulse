/**
 * Text dragged over with the mouse goes to the clipboard as the mouse is let go, as in a terminal that copies on
 * select. The terminal's own selection can't: codepulse takes the mouse (its clicks and hovers), so a drag comes to it.
 */
import type { Selection } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { onCleanup } from "solid-js";
import { useSystem } from "../context/ports";
import { clipboardCopy } from "./use-clipboard";
import { useT } from "./use-t";

/** How long a copied selection stays marked in the copy's colour before it clears. */
export const SELECTION_COPY_FLASH_MS = 500;

/**
 * A drag: the mouse moved between press and release (OpenTUI's selection is no longer at its start). A click, a double
 * click's word, a triple click's line are not, nor a click whose row was drawn again under it: its anchor moved with
 * the text it was on, the mouse didn't.
 */
const isDrag = (selection: Selection) => selection.behavior === "cell" && !selection.isStart;

/** What `endSelections` needs of the renderer: its selections as they end, and a way to clear one. */
type SelectionSource = Pick<ReturnType<typeof useRenderer>, "on" | "off" | "clearSelection">;

/**
 * Ends each selection as the mouse is let go: a click's (OpenTUI starts one on every press on text, and its empty cell
 * would stay marked), a double click's word, a triple click's line, all cleared, and a drag over nothing. A drag's text
 * goes to `onDrag`, which clears it in its time; without one it stays (a screen of its own in a test). Returns what
 * stops it.
 */
export function endSelections(
  renderer: SelectionSource,
  onDrag?: (text: string, selection: Selection) => void,
): () => void {
  const onSelection = (selection: Selection) => {
    if (onDrag === undefined && isDrag(selection)) return;
    const text = isDrag(selection) ? selection.getSelectedText() : "";
    if (text.trim() && onDrag) onDrag(text, selection);
    else renderer.clearSelection();
  };
  renderer.on("selection", onSelection);
  return () => renderer.off("selection", onSelection);
}

/**
 * Copies each drag's text as the mouse is let go. The text stays marked a moment in the colour of `✓ copied` (the
 * error's when the clipboard couldn't be reached), then clears: where it was dragged, in a dialog too, nothing else
 * shows. A click on text marks none.
 */
export function useSelectionCopy(): void {
  const renderer = useRenderer();
  const t = useT();
  const copy = clipboardCopy(renderer, useSystem());
  let timer: ReturnType<typeof setTimeout> | undefined;
  let alive = true;
  /** Back to OpenTUI's own selection colours (inverted cells), for the next drag. */
  const plain = () => renderer.setSelectionColors(undefined, undefined);
  const flash = (selection: Selection, copied: boolean) => {
    if (!alive || renderer.getSelection() !== selection) return;
    renderer.setSelectionColors(copied ? t().primary : t().error, t().background);
    renderer.requestRender();
    clearTimeout(timer);
    timer = setTimeout(() => {
      // A drag started meanwhile is the next one's: only this one clears.
      if (renderer.getSelection() === selection) renderer.clearSelection();
      plain();
      renderer.requestRender();
    }, SELECTION_COPY_FLASH_MS);
  };
  const stop = endSelections(renderer, (text, selection) => {
    const result = copy(text);
    if (typeof result === "boolean") flash(selection, result);
    else void result.then(ok => flash(selection, ok));
  });
  onCleanup(() => {
    alive = false;
    clearTimeout(timer);
    stop();
    plain();
  });
}
