/**
 * The setup's steps in one line on its card: each step's badge, where the band starts as the current step moves, and
 * what of each badge shows when they need more room than there is. Nothing here draws or holds state.
 */
import { ARROW_WIDTH, ROW_WIDTH, type StepInfo } from "./model";

/** A badge's text, its ✗ apart: a column of padding either side. */
export interface BadgePart {
  text: string;
  mark: boolean;
}

/** A step's badge: its name, a provider's ✗ while it still needs something, a column of padding either side. */
export const badgeParts = (info: StepInfo, missing: boolean): BadgePart[] => [
  { text: ` ${info.label}`, mark: false },
  ...(missing ? [{ text: " ✗", mark: true }] : []),
  { text: " ", mark: false },
];

export interface BadgeAt {
  info: StepInfo;
  x: number;
  width: number;
}

/** Each badge's column in the band's whole line, one column between them. */
export function bandLayout(steps: readonly StepInfo[], missing: (info: StepInfo) => boolean): BadgeAt[] {
  let x = 0;
  return steps.map(info => {
    const width = badgeParts(info, missing(info)).reduce((sum, part) => sum + part.text.length, 0);
    const at = { info, x, width };
    x += width + 1;
    return at;
  });
}

/** Whether the badges need more than the room: then an arrow at each end, the band between them. */
export function bandOverflows(layout: readonly BadgeAt[]): boolean {
  const last = layout.at(-1);
  return last !== undefined && last.x + last.width > ROW_WIDTH;
}

/** The band: the room, less the arrows (` ◂ `) and a column beside each when they are there. */
export const bandWidth = (overflows: boolean): number => (overflows ? ROW_WIDTH - 2 * (ARROW_WIDTH + 1) : ROW_WIDTH);

/** Where the band starts (`at`), and the badge it was moved for. */
export interface BandPosition {
  at: number;
  index: number;
}

/**
 * The band's first column, always a badge's start, so its left edge never cuts one: where it was, moved a badge at a
 * time as little as shows the current step's badge whole with its neighbours on both sides (a click on an arrow or a
 * badge, ←/→, a ✗ appearing), so the step a move goes to next is in view. A badge cut at the right edge sits beside ▸.
 */
export function bandPosition(
  layout: readonly BadgeAt[],
  step: string,
  width: number,
  previous: BandPosition,
): BandPosition {
  const index = layout.findIndex(b => b.info.id === step);
  if (index < 0) return { at: 0, index: 0 };
  const starts = layout.map(b => b.x);
  // The first badge start from which `end` shows: the band's end at or past it.
  const showing = (end: number) => starts.find(start => start + width >= end) ?? 0;
  // Where it was, on a badge's start (a ✗ appearing moves the badges).
  let at = [...starts].reverse().find(start => start <= previous.at) ?? 0;
  const before = layout[Math.max(0, index - 1)];
  const after = layout[Math.min(layout.length - 1, index + 1)];
  const showBefore = () => {
    if (before.x < at) at = before.x;
  };
  const showAfter = () => {
    if (after.x + after.width > at + width) at = showing(after.x + after.width);
  };
  // Where both neighbours don't fit, the one the move goes on to wins: the later the one that stays.
  if (index < previous.index) {
    showAfter();
    showBefore();
  } else {
    showBefore();
    showAfter();
  }
  // Never past the current badge's start: it shows whole even where its neighbours don't fit beside it.
  if (layout[index].x < at) at = layout[index].x;
  return { at, index };
}

/** The badges not shown whole before the band (`-1`) or after it (`1`), in the steps' order. */
export const hiddenSteps = (layout: readonly BadgeAt[], from: number, width: number, direction: -1 | 1): StepInfo[] =>
  layout.filter(b => (direction < 0 ? b.x + 1 < from : b.x + b.width - 1 > from + width)).map(b => b.info);

/** What of a badge the band shows: its columns `from`–`to`, at `left` in the band. */
export interface BadgePiece {
  info: StepInfo;
  left: number;
  from: number;
  to: number;
  cutStart: boolean;
  cutEnd: boolean;
  /** Only its ✗ past the edge: the name whole, without the ✗. */
  markOnly: boolean;
  /** Too little of it for a letter: drawn without. */
  stub: boolean;
}

/**
 * What of each badge the band shows. A badge at its edge is cut there, with `…` where its name or ✗ is cut, as every
 * cut value in the app (`S…`), so a scrap never reads as a word (`Git` of GitHub) or a lone ✗. Too little of it for a
 * letter, it is drawn without (`stub`): `…` alone where it has the room, empty in a column, so the band never ends in
 * a gap before ▸.
 */
export function bandPieces(layout: readonly BadgeAt[], from: number, width: number): BadgePiece[] {
  return layout.flatMap(badge => {
    const start = Math.max(badge.x, from);
    let end = Math.min(badge.x + badge.width, from + width);
    const nameStart = badge.x + 1;
    const nameEnd = nameStart + badge.info.label.length;
    const cutStart = start > badge.x + 1;
    // Only its ✗ past the edge: the name shows whole, without the ✗ (the arrow's tooltip names it), never `Jenkin…`.
    const markOnly = end < badge.x + badge.width - 1 && end >= nameEnd;
    if (markOnly) end = nameEnd;
    const cutEnd = !markOnly && end < badge.x + badge.width - 1;
    // The letters left once a cut edge's is `…`.
    const letters =
      Math.min(end, nameEnd) - Math.max(start, nameStart) - (cutStart ? 1 : 0) - (cutEnd && end <= nameEnd ? 1 : 0);
    const stub = letters < 1;
    if (stub && end <= start) return [];
    return [
      {
        info: badge.info,
        left: start - from,
        from: start - badge.x,
        to: end - badge.x,
        cutStart,
        cutEnd,
        markOnly,
        stub,
      },
    ];
  });
}
