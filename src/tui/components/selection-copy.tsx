/** Text dragged over goes to the clipboard as the mouse is let go, and flashes where it was (`useSelectionCopy`). */
import { useSelectionCopy } from "../hooks/use-selection-copy";

export function SelectionCopy() {
  useSelectionCopy();
  return null;
}
