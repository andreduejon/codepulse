/** Laying out badges (a name with a column of padding on both sides) where there is little room. */
/**
 * Badges wrapped into lines `room` columns wide, in their order: each badge its name + 2 columns, one column between
 * two on a line; a badge wider than the room has a line of its own. `width` is the widest line's.
 */
export function wrapBadges(
  names: readonly string[],
  room: number,
  widthOf: (text: string) => number = text => text.length,
): { lines: string[][]; width: number } {
  const lines: string[][] = [];
  let lineWidth = 0;
  let width = 0;
  for (const name of names) {
    const badge = widthOf(name) + 2;
    const current = lines[lines.length - 1];
    if (current && lineWidth + 1 + badge <= room) {
      current.push(name);
      lineWidth += 1 + badge;
    } else {
      lines.push([name]);
      lineWidth = badge;
    }
    width = Math.max(width, lineWidth);
  }
  return { lines, width };
}
