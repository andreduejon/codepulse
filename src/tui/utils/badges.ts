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
