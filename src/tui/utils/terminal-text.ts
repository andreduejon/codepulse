import { stripTerminalControls } from "../../core/terminal-controls";

export { stripTerminalControls };

/** Printable single-width ASCII: every character is 1 column wide, so string length and slice match cell coordinates. */
const ASCII_PRINTABLE = /^[\x20-\x7e]*$/;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * Terminal columns `text` takes (wide CJK characters take two, combining marks none). The terminal front end's one
 * use of the runtime: every width goes through here, so another runtime replaces only this.
 */
export function cellWidth(text: string): number {
  if (ASCII_PRINTABLE.test(text)) return text.length;
  return Bun.stringWidth(text);
}

/** The part of `text` that starts `start` columns in and fits in `width` columns, cut at whole characters. */
export function sliceCells(text: string, start: number, width: number): string {
  if (width <= 0) return "";
  if (start >= 0 && ASCII_PRINTABLE.test(text)) return text.slice(start, start + width);
  let column = 0;
  let out = "";
  for (const { segment } of graphemes.segment(text)) {
    const w = Bun.stringWidth(segment);
    if (column >= start && column + w <= start + width) out += segment;
    column += w;
    if (column >= start + width) break;
  }
  return out;
}

/** `text` cut to `width` columns, ending in `…` when anything was cut. */
export function truncateCells(text: string, width: number): string {
  if (width <= 0) return "";
  if (ASCII_PRINTABLE.test(text)) return text.length <= width ? text : `${text.slice(0, width - 1)}…`;
  if (Bun.stringWidth(text) <= width) return text;
  return `${sliceCells(text, 0, width - 1)}…`;
}

/** `text` cut in its middle to `width` columns with one `…`, its start and its end kept (a path's folder and file). */
export function middleTruncateCells(text: string, width: number): string {
  const total = cellWidth(text);
  if (total <= width) return text;
  if (width <= 1) return width === 1 ? "…" : "";
  const left = Math.floor((width - 1) / 2);
  const right = width - 1 - left;
  return `${sliceCells(text, 0, left)}…${sliceCells(text, total - right, right)}`;
}

/**
 * A scrolling text's `width` columns from `offset` (`useBannerScroll`). At rest at its start it ends in … where it is
 * cut, like any cut text.
 */
export function scrolledCells(text: string, offset: number, width: number): string {
  return offset > 0 ? sliceCells(text, offset, width) : truncateCells(text, width);
}

/**
 * Pieces of one line, each in its own color, cut together to `width` columns at the end, as `truncateCells` cuts one
 * text: the last piece kept ends in `…`, in its own color.
 */
export function truncatePieces<Piece extends { text: string }>(pieces: readonly Piece[], width: number): Piece[] {
  if (width <= 0) return [];
  if (pieces.reduce((sum, piece) => sum + cellWidth(piece.text), 0) <= width) return [...pieces];
  const kept: Piece[] = [];
  let room = width - 1;
  for (const piece of pieces) {
    const pieceWidth = cellWidth(piece.text);
    if (pieceWidth > room) {
      kept.push({ ...piece, text: `${sliceCells(piece.text, 0, room)}…` });
      break;
    }
    kept.push(piece);
    room -= pieceWidth;
  }
  return kept;
}

/** `text` in pieces of at most `width` columns, split between whole characters (an emoji, a wide one, never halved). */
export function splitCells(text: string, width: number): string[] {
  if (width > 0 && ASCII_PRINTABLE.test(text)) {
    const pieces: string[] = [];
    for (let i = 0; i < text.length; i += width) pieces.push(text.slice(i, i + width));
    return pieces;
  }
  const pieces: string[] = [];
  let piece = "";
  let used = 0;
  for (const { segment } of graphemes.segment(text)) {
    const w = Bun.stringWidth(segment);
    if (piece && used + w > width) {
      pieces.push(piece);
      piece = "";
      used = 0;
    }
    piece += segment;
    used += w;
  }
  if (piece) pieces.push(piece);
  return pieces;
}

/** Cuts a string to `width` characters (not terminal columns), keeping its end: `…` stands for what is cut. */
export const clipLeft = (value: string, width: number) =>
  value.length <= width ? value : `…${value.slice(-(width - 1))}`;
/** Cuts a string to `width` characters (not terminal columns), keeping its start: `…` stands for what is cut. */
export const clipRight = (value: string, width: number) =>
  value.length <= width ? value : `${value.slice(0, width - 1)}…`;

/** `text` with each control character (a line break, a tab) as its picture (␊, ␉): a file name stays on one line. */
export const showControls = (text: string) =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the purpose.
  text.replace(/[\x00-\x1f\x7f]/g, c => String.fromCharCode(c === "\x7f" ? 0x2421 : 0x2400 + c.charCodeAt(0)));
