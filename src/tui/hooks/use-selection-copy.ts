/**
 * Text dragged over with the mouse goes to the clipboard as the mouse is let go, as in a terminal that copies on
 * select. The terminal's own selection can't: codepulse takes the mouse (its clicks and hovers), so a drag comes to it.
 */
import type { Selection } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { createEffect, onCleanup } from "solid-js";
import { useSystem } from "../context/ports";
import { isDragSelection } from "../utils/click";
import { copySelectionColours, dragSelectionBg } from "../utils/selection-colours";
import { clipboardCopy } from "./use-clipboard";
import { useT } from "./use-t";

/** How long a copied selection stays marked in the copy's colour before it clears. */
export const SELECTION_COPY_FLASH_MS = 500;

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
    if (onDrag === undefined && isDragSelection(selection)) return;
    const text = isDragSelection(selection) ? selection.getSelectedText() : "";
    if (text.trim() && onDrag) onDrag(text, selection);
    else renderer.clearSelection();
  };
  renderer.on("selection", onSelection);
  return () => renderer.off("selection", onSelection);
}

/**
 * Copies each drag's text as the mouse is let go. While dragged, the text keeps its colours on a background tinted
 * toward the colour of `✓ copied`. Let go, the mark turns a little greyer and lighter a moment (tinted toward the
 * error's colour when the clipboard couldn't be reached), then clears: where it was dragged, in a dialog too, nothing else shows. A click on text marks
 * none.
 */
export function useSelectionCopy(): void {
  const renderer = useRenderer();
  const t = useT();
  const copy = clipboardCopy(renderer, useSystem());
  let timer: ReturnType<typeof setTimeout> | undefined;
  let alive = true;
  /** A drag's mark: tinted toward the copy's colour (a theme whose background isn't a colour: inverted cells). */
  const dragging = () => renderer.setSelectionColors(dragSelectionBg(t()), undefined);
  // Set again with the theme, unless a copy is marked now: it goes back to it once it clears. The theme is read on
  // every run, so a theme changed while a copy is marked is still followed after.
  createEffect(() => {
    const bg = dragSelectionBg(t());
    if (timer === undefined) renderer.setSelectionColors(bg, undefined);
  });
  /** The copy marked now: a drag started while it is (no event says so, a frame does) is tinted as a drag at once. */
  let flashed: Selection | undefined;
  const nextDrag = async () => {
    if (timer === undefined || renderer.getSelection() === flashed) return;
    clearTimeout(timer);
    timer = undefined;
    dragging();
  };
  renderer.setFrameCallback(nextDrag);
  const flash = (selection: Selection, copied: boolean) => {
    if (!alive || renderer.getSelection() !== selection) return;
    flashed = selection;
    renderer.setSelectionColors(...copySelectionColours(t(), copied));
    renderer.requestRender();
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      // A drag started meanwhile is the next one's: only this one clears.
      if (renderer.getSelection() === selection) renderer.clearSelection();
      dragging();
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
    renderer.removeFrameCallback(nextDrag);
    stop();
    renderer.setSelectionColors(undefined, undefined);
  });
}
