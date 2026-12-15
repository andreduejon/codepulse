/**
 * Text dragged over with the mouse goes to the clipboard as the mouse is let go, as in a terminal that copies on
 * select. The terminal's own selection can't: codepulse takes the mouse (its clicks and hovers), so a drag comes to it.
 */
import type { Selection } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { type Accessor, createSignal, onCleanup } from "solid-js";
import { useSystem } from "../context/ports";
import { clipboardCopy } from "./use-clipboard";

/** How long the notice of a copy shows. */
export const SELECTION_COPY_NOTICE_MS = 2500;

/** What a copy says, for a moment: how much went to the clipboard and how it starts, or that nothing did. */
export interface SelectionCopyNotice {
  copied: boolean;
  /** `Copied 2 lines`, `Copied 12 characters`, `Not copied`. */
  title: string;
  /** The text's first line that has something on it, or why nothing was copied. */
  detail: string;
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** What a copy of this text says: by its lines, or its characters when it is one line. */
export function selectionCopyNotice(text: string, copied: boolean): SelectionCopyNotice {
  if (!copied) return { copied, title: "Not copied", detail: "The clipboard couldn't be reached." };
  const lines = text.split("\n");
  const size = lines.length > 1 ? plural(lines.length, "line") : plural([...text].length, "character");
  return { copied, title: `Copied ${size}`, detail: lines.find(line => line.trim())?.trim() ?? "" };
}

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
 * would stay marked), a double click's word, a triple click's line, all cleared. A drag's text goes to `onDrag`, which
 * clears it too; without one it stays (a screen of its own in a test). Returns what stops it.
 */
export function endSelections(renderer: SelectionSource, onDrag?: (text: string) => void): () => void {
  const onSelection = (selection: Selection) => {
    if (onDrag === undefined && isDrag(selection)) return;
    const text = isDrag(selection) ? selection.getSelectedText() : "";
    renderer.clearSelection();
    if (text.trim()) onDrag?.(text);
  };
  renderer.on("selection", onSelection);
  return () => renderer.off("selection", onSelection);
}

/**
 * Copies each drag's text as the mouse is let go, and leaves no highlight: a click on text marks none either. The
 * notice of the last copy, until it has shown for `SELECTION_COPY_NOTICE_MS`.
 */
export function useSelectionCopy(): Accessor<SelectionCopyNotice | null> {
  const renderer = useRenderer();
  const copy = clipboardCopy(renderer, useSystem());
  const [notice, setNotice] = createSignal<SelectionCopyNotice | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let alive = true;
  const show = (next: SelectionCopyNotice) => {
    if (!alive) return;
    setNotice(next);
    clearTimeout(timer);
    timer = setTimeout(() => setNotice(null), SELECTION_COPY_NOTICE_MS);
  };
  const stop = endSelections(renderer, text => {
    const result = copy(text);
    if (typeof result === "boolean") show(selectionCopyNotice(text, result));
    else void result.then(ok => show(selectionCopyNotice(text, ok)));
  });
  onCleanup(() => {
    alive = false;
    clearTimeout(timer);
    stop();
  });
  return notice;
}
