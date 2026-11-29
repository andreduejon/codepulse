import { cellWidth, splitCells } from "./terminal-text";

/**
 * Text cut into lines of at most `width` terminal columns (a wide character takes two) at spaces; a word longer than
 * a line is split between whole characters. The text's own line breaks stay.
 */
export function wrapWords(value: string, width: number): string[] {
  const room = Math.max(1, width);
  return value.split("\n").flatMap(paragraph => wrapLine(paragraph, room));
}

function wrapLine(value: string, width: number): string[] {
  if (cellWidth(value) <= width) return [value];
  const lines: string[] = [];
  let line = "";
  for (const word of value.split(/\s+/)) {
    if (!line) {
      line = word;
      continue;
    }
    if (cellWidth(line) + 1 + cellWidth(word) <= width) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.flatMap(entry => (cellWidth(entry) <= width ? [entry] : splitCells(entry, width)));
}
