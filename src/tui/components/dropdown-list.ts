/**
 * A field's open list as lines, without drawing it: which values it holds of what was typed, its headers and muted
 * lines, which value is chosen, where ↑/↓ and the wheel go and which lines show. `dropdown-field.tsx` draws it, its
 * server's line (`Loading from Jenkins…`) pinned above these.
 */
import { matchingSuggestions, type Suggestion } from "../../core/settings/suggestions";

/** The most values the open list holds: typing narrows all of them, the first this many of what holds it show. */
export const LIST_LIMIT = 100;

/**
 * A line of the open list: a group's header (bold, in the accent, as the Menu's), a muted line (`100 of 640` ending
 * it), or a value at its place among the values.
 */
export type ListLine = { header: string; muted?: boolean } | { item: Suggestion; at: number };

/** A value that can be chosen: not one added already. */
const choosable = (item: Suggestion | undefined) => !!item && !item.added;

/** Whether `text` typed is this value whole: its address, or its label (a job's path). */
const typedWhole = (item: Suggestion, text: string) => item.value === text || item.label === text;

/** The value typed whole: one that can be chosen first, else one added already. -1: none. */
const wholeIndex = (items: readonly Suggestion[], text: string) => {
  if (!text) return -1;
  const free = items.findIndex(item => choosable(item) && typedWhole(item, text));
  return free >= 0 ? free : items.findIndex(item => typedWhole(item, text));
};

/** What was typed is a value added already (a job listed), its address or its path whole: Enter and Tab take none. */
export const typedAdded = (items: readonly Suggestion[], typed: string) =>
  !!items[wholeIndex(items, typed.trim())]?.added;

/**
 * The list for what was typed (nothing: all it shows before typing): the first `LIST_LIMIT` values holding it, the one
 * `chosen` (held, or chosen with ↑/↓) or else the one typed whole always among them, under each group's header, and
 * after them how many more there are (`100 of 640 · type to narrow`, `212 more · type to find one` for those shown
 * only to typing).
 */
export function dropdownList(all: readonly Suggestion[], typed: string, chosen: Chosen = null) {
  const matching = matchingSuggestions(all, typed);
  const text = typed.trim();
  const held = chosen ? matching.findIndex(item => item.value === chosen && choosable(item)) : -1;
  const kept = held >= 0 ? held : wholeIndex(matching, text);
  const items =
    kept >= LIST_LIMIT
      ? [...matching.slice(0, LIST_LIMIT - 1), matching[kept] as Suggestion]
      : matching.slice(0, LIST_LIMIT);
  const hidden = typed.trim() ? 0 : all.length - matching.length;
  const ends = [
    ...(matching.length > LIST_LIMIT ? [`${LIST_LIMIT} of ${matching.length} · type to narrow`] : []),
    ...(hidden > 0 ? [`${hidden} more · type to find one`] : []),
  ];
  const lines: ListLine[] = [
    ...items.flatMap((item, at): ListLine[] => [
      ...(item.group !== undefined && item.group !== items[at - 1]?.group ? [{ header: item.group }] : []),
      { item, at },
    ]),
    ...ends.map(header => ({ header, muted: true })),
  ];
  return { items, lines };
}

/**
 * The field's list, for its footer: none to open (no ▾), closed (↓ opens it), open with a value chosen (Enter puts it
 * in the field), open with none (Enter takes what was typed), or open with no value at all, its server's line alone
 * (nothing for ↑/↓ to move to).
 */
export type ListState = "none" | "closed" | "chosen" | "open" | "empty";

/**
 * The value chosen in the open list: its value, null for the one `chosenIndex` finds (just typed), or false for none
 * (the wheel scrolled every one that can be chosen away): Enter and Tab take what was typed.
 */
export type Chosen = string | null | false;

/**
 * The chosen value's place in the list. `chosen` is held by its value, wherever the list has it now (a server's answer
 * arriving above it moves its line, not the choice): what ↑/↓ or a click chose, or what the field held as the list
 * opened. None held (just typed), or not in the list: the one typed whole (`typed`, `typedWhole`), else the first that
 * can be chosen as the list is now, so a server's values arriving above it are chosen instead. -1: none can be, none is
 * (`false`), the address or path typed is one added already, or a whole address typed (`://`) the list doesn't have:
 * Enter and Tab take what was typed.
 */
export function chosenIndex(items: readonly Suggestion[], chosen: Chosen, typed = ""): number {
  if (chosen === false) return -1;
  const at = chosen === null ? -1 : items.findIndex(item => item.value === chosen && choosable(item));
  if (at >= 0) return at;
  const text = typed.trim();
  const exact = wholeIndex(items, text);
  if (exact >= 0) return choosable(items[exact]) ? exact : -1;
  // A whole address isn't a start of another's (`…/job/shop`, not `…/job/shop-nightly`): it is kept as typed.
  if (text.includes("://")) return -1;
  return items.findIndex(choosable);
}

/** The next value that can be chosen from `at`, a step at a time, round: -1 when every one is added already. */
export function stepFrom(items: readonly Suggestion[], at: number, by: 1 | -1): number {
  const count = items.length;
  for (let moved = 1; moved <= count; moved++) {
    const next = (((at + by * moved) % count) + count) % count;
    if (choosable(items[next])) return next;
  }
  return -1;
}

/** `top` kept so `rows` lines show from it, the list's end at the bottom at most. */
export const within = (lines: number, rows: number, top: number) => Math.max(0, Math.min(top, lines - rows));

/** The open list's most values: ↑/↓ move it through the rest. Its headers and muted lines besides. */
const LIST_ROWS = 7;

/**
 * How many of the list's `lines` (`values` of them values) show in `room` screen lines: at most `LIST_ROWS` values,
 * their headers and muted lines besides, at least three lines (a value, and its header or another, and `↓ more`).
 * Longer than that, its last line says which way there is more, an empty line (`gap`) before it where more than four
 * lines show: in four, a header and two values come first.
 */
export function listRows(lines: number, values: number, room: number) {
  const wanted = LIST_ROWS + lines - values;
  const most = lines > wanted ? wanted + 2 : wanted;
  const shown = Math.min(lines, Math.max(3, Math.min(most, room)));
  const scrolls = lines > shown;
  const gap = scrolls && shown > 4 ? 1 : 0;
  return { rows: shown - (scrolls ? 1 + gap : 0), gap, scrolls };
}

/**
 * The lines shown from `top`: `rows` of them, then, with a `gap`, an empty line before `↓ more`. A header ending them
 * while more follow keeps its place, never left without its value: in the gap's line its first value shows, so the
 * list keeps its height as it scrolls. `end`: the line after the last shown.
 */
export function visibleLines(lines: readonly ListLine[], top: number, rows: number, gap = 0) {
  const shown = lines.slice(top, top + rows);
  let end = top + shown.length;
  const last = shown.at(-1);
  const next = lines[end];
  if (gap && last && "header" in last && !last.muted && next) {
    shown.push(next);
    end++;
  } else if (gap) shown.push({ header: "" });
  return { shown, end };
}

/**
 * The wheel a line `down` or up from `top`: the first line shown then, and, when the chosen value's line (`at`, -1:
 * none chosen) scrolls out of sight, the one chosen instead: the nearest that can be chosen shown, else none (`false`).
 * Tab never takes one unseen. What shows is `visibleLines`' (with a `gap`, a header's first value in its line).
 */
export function wheelTo(
  lines: readonly ListLine[],
  rows: number,
  top: number,
  at: number,
  down: boolean,
  gap = 0,
): { top: number; chosen?: Chosen } {
  const next = within(lines.length, rows, top + (down ? 1 : -1));
  const { end } = visibleLines(lines, next, rows, gap);
  if (at < 0 || (at >= next && at < end)) return { top: next };
  const inView = lines
    .slice(next, end)
    .flatMap(line => ("item" in line && choosable(line.item) ? [line.item.value] : []));
  return { top: next, chosen: (down ? inView[0] : inView.at(-1)) ?? false };
}

/**
 * The first line to show so the chosen value's line (`at`) shows, with what can't be chosen right above it (its
 * group's header, values added already) as far as `rows` allow, and below the last one what ends the list (`100 of
 * 640`): ↑/↓ skip those, so the first value that can be chosen brings the list's top back, and the last its end. As
 * little a move from `top` as does it.
 */
export function followTop(lines: readonly ListLine[], at: number, top: number, rows: number): number {
  const isChoice = (line: ListLine | undefined) => !!line && "item" in line && choosable(line.item);
  let above = at;
  while (above > 0 && !isChoice(lines[above - 1])) above--;
  let below = at;
  while (below < lines.length - 1 && !isChoice(lines[below + 1])) below++;
  const fit = (next: number) => within(lines.length, rows, next);
  if (above < top) return fit(Math.max(above, at - rows + 1));
  if (below === lines.length - 1 && below >= top + rows) return fit(Math.min(at, below - rows + 1));
  if (at >= top + rows) return fit(at - rows + 1);
  return fit(top);
}
