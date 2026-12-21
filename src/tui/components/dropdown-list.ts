/**
 * A field's open list as lines, without drawing it: which values it holds of what was typed, its headers and muted
 * lines, which value is chosen, where ↑/↓ go and which lines show. `dropdown-field.tsx` draws it.
 */
import { matchingSuggestions, type Suggestion } from "../../core/settings/suggestions";

/** The most values the open list holds: typing narrows all of them, the first this many of what holds it show. */
export const LIST_LIMIT = 100;

/**
 * A line of the open list: a group's header (bold, in the accent, as the Menu's), a muted line (what its server is
 * doing atop it, `100 of 640` ending it), or a value at its place among the values.
 */
export type ListLine = { header: string; muted?: boolean } | { item: Suggestion; at: number };

/**
 * The list for what was typed (nothing: all it shows before typing): the first `LIST_LIMIT` values holding it, under
 * each group's header, its server's line (`Loading from Jenkins…`) first, and after them how many more there are
 * (`100 of 640 · type to narrow`, `212 more · type to find one` for those shown only to typing).
 */
export function dropdownList(all: readonly Suggestion[], typed: string, status: string | null | undefined) {
  const matching = matchingSuggestions(all, typed);
  const items = matching.slice(0, LIST_LIMIT);
  const hidden = typed.trim() ? 0 : all.length - matching.length;
  const ends = [
    ...(matching.length > LIST_LIMIT ? [`${LIST_LIMIT} of ${matching.length} · type to narrow`] : []),
    ...(hidden > 0 ? [`${hidden} more · type to find one`] : []),
  ];
  const lines: ListLine[] = [
    ...(status ? [{ header: status, muted: true }] : []),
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
 * in the field), or open with none (Enter takes what was typed).
 */
export type ListState = "none" | "closed" | "chosen" | "open";

/** A value that can be chosen: not one added already. */
const choosable = (item: Suggestion | undefined) => !!item && !item.added;

/**
 * The chosen value's place in the list, by its value (a server's answer arriving above it moves its line, not the
 * choice): none there, the first that can be chosen while `first`, else -1.
 */
export function chosenIndex(items: readonly Suggestion[], chosen: string | null, first: boolean): number {
  const at = chosen === null ? -1 : items.findIndex(item => item.value === chosen && choosable(item));
  return at >= 0 || !first ? at : items.findIndex(choosable);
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
