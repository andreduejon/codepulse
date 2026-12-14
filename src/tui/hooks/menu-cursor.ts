/**
 * Where the Menu's cursor goes once its tab's rows change, or turn on or off (Reset to default, once the prompt is
 * changed or back to the default). The cursor keeps to the row it was on (`target`, the row's place among all of
 * them): it follows that row where it moved. Turned off, the cursor goes to the next row it can stop at (the prompt
 * under Reset), else the one before. Gone, the cursor stays where it was, on the last row at most, the row it kept to
 * kept for when it comes back (`note: false`).
 */
export function cursorAfterRowsChange(opts: {
  /** The places of the rows the cursor can stop at, in order. */
  selectable: readonly number[];
  /** The place of the row the cursor kept to, where it is among the rows now, if it still is. */
  target: number | undefined;
  /** The cursor: its place among the rows it can stop at. */
  current: number;
}): { cursor: number; note: boolean } {
  const { selectable, target, current } = opts;
  if (selectable.length === 0) return { cursor: 0, note: false };
  if (target !== undefined) {
    const at = selectable.indexOf(target);
    if (at >= 0) return { cursor: at, note: true };
    const next = selectable.findIndex(index => index > target);
    return { cursor: next >= 0 ? next : selectable.length - 1, note: true };
  }
  return { cursor: Math.max(0, Math.min(current, selectable.length - 1)), note: false };
}
