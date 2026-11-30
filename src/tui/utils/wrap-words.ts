import { cellWidth, splitCells } from "./terminal-text";

/** The columns a tab takes: a terminal measures it as none, and a tooltip would lose it. */
const TAB = "    ";

/**
 * Text cut into lines of at most `width` terminal columns (a wide character takes two) at spaces; a word longer than
 * a line is split between whole characters. The text's own line breaks stay, and an indented line keeps its indent on
 * each line it wraps into.
 */
export function wrapWords(value: string, width: number): string[] {
  const room = Math.max(1, width);
  return value
    .replaceAll("\t", TAB)
    .split("\n")
    .flatMap(paragraph => wrapIndented(paragraph, room));
}

function wrapIndented(value: string, width: number): string[] {
  if (cellWidth(value) <= width) return [value];
  const indent = /^ */.exec(value)?.[0] ?? "";
  // An indent that leaves no room for words is dropped.
  if (indent.length === 0 || indent.length > width / 2) return wrapLine(value.trimStart(), width);
  return wrapLine(value.slice(indent.length), width - indent.length).map(line => indent + line);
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
