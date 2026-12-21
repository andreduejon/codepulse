import { type BoxRenderable, MouseButton, type MouseEvent } from "@opentui/core";
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show, untrack } from "solid-js";
import { matchingSuggestions, type Suggestion } from "../../core/settings/suggestions";
import { MORE_WIDTH, moreLabel } from "../hooks/use-scroll-more";
import { useT } from "../hooks/use-t";
import { useModalKeys } from "../keyboard/dispatcher";
import { onClick } from "../utils/click";
import { cutValue } from "../utils/cut-value";
import { hoverFill } from "../utils/hover-fill";
import { truncateCells } from "../utils/terminal-text";
import { anchorOf, type TooltipAnchor, TooltipBox } from "./tooltip";

/** The ▾ badge after the input: a column of space on each side of the arrow. */
export const DROPDOWN_BADGE_WIDTH = 3;
/**
 * The open list's most lines: ↑/↓ moves it through the rest, the last line then saying which way there is more, an
 * empty line above it.
 */
const LIST_ROWS = 7;
/** The most values the open list holds: typing narrows all of them, the first this many of what holds it show. */
export const LIST_LIMIT = 100;
/** The ✓ at the right of a value already added, as its note. */
const ADDED_MARK = "✓";

/** What a value shows at the right of its line: its note, or ✓ when it is added already. */
const noteOf = (item: Suggestion) => (item.added ? ADDED_MARK : item.note);
/** The room its note takes, a gap of two before it. */
const noteWidth = (item: Suggestion) => (noteOf(item)?.length ?? -2) + 2;

/**
 * A line of the open list: a group's header (bold, in the accent, as the Menu's), a muted line ending it (`100 of 640`,
 * a server's), or a value at its place among the values.
 */
type ListLine = { header: string; muted?: boolean } | { item: Suggestion; at: number };
/** What the list shows for a value: its label (a job's path), else the value itself. */
const shownOf = (item: Suggestion) => item.label ?? item.value;

export interface DropdownFieldProps {
  /** What the field held when it opened. */
  initial: string;
  placeholder: string;
  /** The most characters it takes. */
  maxLength?: number;
  /** The whole field, its badge included. */
  width: number;
  /** Values to pick from: none, and the field is an input alone. */
  suggestions: readonly Suggestion[];
  /** A muted line ending the list: what a server is doing (`Loading from Jenkins…`), or why it gave nothing. */
  status?: string | null;
  /** Enter: what was typed, or the suggestion picked. */
  onSubmit: (value: string) => void;
  /** Esc with the list closed: nothing changes. */
  onCancel: () => void;
  /** Each change to what the field holds, typed or picked. */
  onInput?: (value: string) => void;
  /** Opens with its list open: a field that only takes what the list has (Copy from). */
  listFirst?: boolean;
  /**
   * A list to choose from, nothing typed (Menu → Prompts' Copy): the field shows its value where the row showed it, at
   * its right, without ▾, ↑/↓ or j/k move in the list, and a letter changes nothing.
   */
  readOnly?: boolean;
  /**
   * The most the open list's values may take: a list as wide as the field unless a value (a job's address) needs more,
   * then growing to the left, its right edge the field's. None: never wider than the field.
   */
  listRoom?: number;
  /** Columns the open list reaches past the field on the right (the row's ✓ or ✗), so nothing shows beside it. */
  listOverhang?: number;
  /** The first screen row the open list may not reach below the field (past its card's edge): longer, it opens above. */
  listBottom?: () => number | undefined;
  /** The first screen row the open list may reach above the field (its card's rows): no room either way, it scrolls. */
  listTop?: () => number | undefined;
  /** The list opened or closed: the footer says what ↑/↓ and Esc do. */
  onListChange?: (open: boolean) => void;
  /** The value chosen in the open list, or null: the setup's help says what it is. */
  onChosen?: (chosen: Suggestion | null) => void;
  /** Under the open list, where the chosen value comes from (its `about`): the Menu, with no help above its field. */
  showAbout?: boolean;
}

/**
 * A row's value being edited: `[input][ ▾ ]`, the ▾ only when there are values to pick from (what was typed matching
 * one). Both take the edited row's colour, as the Menu's input does: only the arrow stands out, in the accent while the
 * list is open. It opens with the list closed. ↓ or a click on ▾ opens it, all of it, values only, under each group's
 * header, and typing narrows it to what holds the typed text. What a value is (who uses it) is for the caller to
 * say, as `onChosen` hands it over. ↑/↓ choose in it, Enter or a click puts the chosen one in the field to be edited
 * (a field taking only what its list has takes it at once), Enter on a closed list takes what the field holds, Tab
 * takes the chosen one or what was typed, and Esc closes the list, then leaves the field as it was. Opening, the list chooses the value the field
 * holds, else its first: typing since chooses none. It has the keys while it is open: what isn't its own (a letter)
 * reaches the input.
 */
export function DropdownField(props: Readonly<DropdownFieldProps>) {
  const t = useT();
  /** Where the field is on the screen, once laid out (its size set): the list hangs under it. */
  const [anchor, setAnchor] = createSignal<TooltipAnchor | null>(null);
  const [value, setValue] = createSignal(untrack(() => props.initial));
  /** Values to pick from at all: the ▾'s room is kept for them, so typing never moves the field. */
  const hasList = () => (props.suggestions.length > 0 || !!props.status) && !props.readOnly;
  /** What the field held: all of it. Typed since: what holds it. */
  const matching = createMemo(() => matchingSuggestions(props.suggestions, value() === props.initial ? "" : value()));
  const items = createMemo(() => matching().slice(0, LIST_LIMIT));
  /** More than the list holds: its last line says how many, and that typing narrows them. */
  const cut = () => (matching().length > LIST_LIMIT ? `${LIST_LIMIT} of ${matching().length} · type to narrow` : null);
  /** Something to pick now: the ▾ shows, as the footer's `↓ open list` does, only then. */
  const listable = () => items().length > 0 || !!props.status;
  /** Opening, the value it holds where the list has it, else the first that can be chosen: Enter takes it at once. */
  const firstChoice = () => {
    const held = items().findIndex(item => item.value === value() && !item.added);
    return held >= 0 ? held : items().findIndex(item => !item.added);
  };
  const [open, setOpen] = createSignal(untrack(() => props.listFirst === true && props.suggestions.length > 0));
  /** Open with values to show: typing that narrows it to none closes what shows, not what was asked for. */
  const shown = () => open() && listable();
  /** The value chosen, by its value: a server's answer arriving above it moves its line, not the choice. */
  const [chosen, setChosen] = createSignal<string | null>(
    untrack(() => (props.listFirst === true ? (items()[firstChoice()]?.value ?? null) : null)),
  );
  /** None chosen yet but the first that can be: the list opened before its values came, or typing in Copy from. */
  const [chooseFirst, setChooseFirst] = createSignal(false);
  const [badgeHovered, setBadgeHovered] = createSignal(false);
  const [hovered, setHovered] = createSignal<number | null>(null);

  /** The chosen one's place in the list. -1: none (typed since it opened, or narrowed past it), Enter takes what was typed. */
  const index = createMemo(() => {
    const held = chosen();
    const at = held === null ? -1 : items().findIndex(item => item.value === held && !item.added);
    return at >= 0 || !chooseFirst() ? at : items().findIndex(item => !item.added);
  });
  /** Chooses the value at `at` in the list, none for -1. */
  const chooseAt = (at: number) => {
    setChosen(items()[at]?.value ?? null);
    setChooseFirst(false);
  };
  /** The next value that can be chosen from `at`, a step at a time, round: -1 when every one is added already. */
  const step = (at: number, by: 1 | -1) => {
    const count = items().length;
    for (let moved = 1; moved <= count; moved++) {
      const next = (((at + by * moved) % count) + count) % count;
      if (!items()[next]?.added) return next;
    }
    return -1;
  };
  /**
   * The list's lines: what its server is doing first (`Loading from Jenkins…`), then each group's header (`In your
   * group demo`, `Other repositories`) before its first value.
   */
  const lines = createMemo(() => [
    ...(props.status ? [{ header: props.status, muted: true }] : []),
    ...items().flatMap((item, at): ListLine[] => [
      ...(item.group !== undefined && item.group !== items()[at - 1]?.group ? [{ header: item.group ?? "" }] : []),
      { item, at },
    ]),
    ...(cut() ? [{ header: cut() ?? "", muted: true }] : []),
  ]);
  /** The chosen one's line: none chosen, the first. */
  const chosenLine = () =>
    Math.max(
      0,
      lines().findIndex(line => "item" in line && line.at === index()),
    );
  /**
   * The lines the list has room for, below the field or above it within its card (a small screen): at most `LIST_ROWS`
   * values, its headers and last lines (`100 of 640`, a server's) besides, at least three lines (two values and
   * `↓ more`: one value alone reads as no list).
   */
  const listLines = () => {
    const most = LIST_ROWS + lines().length - items().length;
    const at = anchor();
    if (!at) return most;
    const below = (props.listBottom?.() ?? Number.POSITIVE_INFINITY) - (at.y + 1) - 2 - aboutLines();
    const above = at.y - (props.listTop?.() ?? 0) - 2 - aboutLines();
    return Math.max(3, Math.min(most, Math.max(below, above)));
  };
  /**
   * Longer than the list: its last line says which way there is more, as under the setup's steps, after an empty one.
   * Short of room (a small screen), the empty line goes first, so two values still show.
   */
  const scrolls = () => lines().length > listLines();
  /** The chosen value's `about` under the list, its line kept while any value has one so the list doesn't jump. */
  const aboutLines = () => (props.showAbout && props.suggestions.some(item => item.about) ? 1 : 0);
  const moreGap = () => (scrolls() && listLines() > 3 ? 1 : 0);
  const moreLines = () => (scrolls() ? 1 + moreGap() : 0);
  const rows = () => listLines() - moreLines();
  /** The first line shown: the wheel scrolls it, ↑/↓ move it as little as keeps the chosen in view. */
  const [view, setView] = createSignal(0);
  const within = (at: number) => Math.max(0, Math.min(at, lines().length - rows()));
  const top = () => within(view());
  /**
   * The chosen in view, with what can't be chosen right above it (its group's header, values added already) as far as
   * the list has room, and below the last one what ends the list (`100 of 640`): ↑/↓ skip those, so the first value
   * that can be chosen brings the list's top back, and the last its end.
   */
  const follow = () => {
    if (index() < 0) return;
    const at = chosenLine();
    const choosable = (line: ListLine | undefined) => !!line && "item" in line && !line.item.added;
    let above = at;
    while (above > 0 && !choosable(lines()[above - 1])) above--;
    let below = at;
    while (below < lines().length - 1 && !choosable(lines()[below + 1])) below++;
    if (above < top()) setView(within(Math.max(above, at - rows() + 1)));
    else if (below === lines().length - 1 && below >= top() + rows()) setView(within(Math.min(at, below - rows() + 1)));
    else if (at >= top() + rows()) setView(within(at - rows() + 1));
  };
  /** A header that would still end it (the chosen at the top) is an empty line: its values are below, `↓ more` says so. */
  const visible = () =>
    lines()
      .slice(top(), top() + rows())
      .map((line, at, vis) =>
        at === vis.length - 1 && "header" in line && !line.muted && top() + rows() < lines().length
          ? { header: "" }
          : line,
      );
  const more = () => moreLabel(top() > 0, top() + rows() < lines().length);
  const inputWidth = () => Math.max(1, props.width - (hasList() ? DROPDOWN_BADGE_WIDTH : 0));
  /** The field's own room for the list's content: its width less the list's frame and padding. */
  const fieldInner = () => Math.max(1, props.width + (props.listOverhang ?? 0) - 4);
  /**
   * The list's content: as wide as the field, wider only as its longest value, header or `↑↓ more` needs, up to its
   * room. Measured on all it offers, so narrowing it by typing doesn't change it.
   */
  const inner = createMemo(() => {
    const longest = Math.max(
      MORE_WIDTH,
      props.status?.length ?? 0,
      props.suggestions.length > LIST_LIMIT
        ? `${LIST_LIMIT} of ${props.suggestions.length} · type to narrow`.length
        : 0,
      ...props.suggestions.map(s => Math.max(shownOf(s).length + noteWidth(s), s.group?.length ?? 0)),
    );
    return Math.max(fieldInner(), Math.min(longest, props.listRoom ?? fieldInner()));
  });

  createEffect(() => props.onListChange?.(shown()));
  createEffect(() => props.onChosen?.(shown() ? (items()[index()] ?? null) : null));
  onCleanup(() => props.onChosen?.(null));

  const setOpenList = (next: boolean) => {
    const opening = next && listable();
    setView(0);
    setOpen(opening);
    // The value the field holds, else the first that can be chosen, the first still as its server's values come.
    setChosen(opening ? (items().find(item => item.value === value() && !item.added)?.value ?? null) : null);
    setChooseFirst(opening);
    if (opening) follow();
  };
  // The field placed, the list knows its room: on a small screen fewer lines, the chosen one still among them. Its
  // server's values coming above the chosen one keep it in view too.
  createEffect(
    on(
      [anchor, lines],
      () => {
        if (shown()) follow();
      },
      { defer: true },
    ),
  );
  const pick = (picked: string) => {
    setValue(picked);
    props.onInput?.(picked);
    props.onSubmit(picked);
  };
  /**
   * A value picked in the list: a field that takes only what its list has (Copy from) takes it at once. Any other
   * holds it, the list closed, to be edited, and Enter takes it then.
   */
  const choose = (picked: string) => {
    if (props.listFirst) return pick(picked);
    setValue(picked);
    props.onInput?.(picked);
    setOpenList(false);
  };

  useModalKeys(event => {
    if (event.eventType === "release") return;
    const own = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (event.name === "escape") {
      own();
      if (shown()) setOpenList(false);
      else props.onCancel();
    } else if (
      event.name === "down" ||
      event.name === "up" ||
      (props.readOnly && (event.name === "j" || event.name === "k") && !event.ctrl && !event.meta)
    ) {
      own();
      const down = event.name === "down" || event.name === "j";
      if (!open()) {
        if (down) setOpenList(true);
        return;
      }
      if (items().length === 0) return;
      const at = index();
      const next = down ? step(at, 1) : step(Math.max(0, at), -1);
      // Every value added already: ↑/↓ scroll the list to show them.
      if (next < 0) return setView(within(top() + (down ? 1 : -1)));
      chooseAt(next);
      follow();
    } else if (event.name === "return" || event.name === "tab") {
      // Enter on a value in the open list puts it in the field. Tab leaves the field: what is typed, or the value
      // chosen in the list, is taken.
      own();
      const item = shown() ? items()[index()] : undefined;
      if (item && event.name === "return") choose(item.value);
      else pick(item ? item.value : value());
    }
  });

  return (
    <>
      <box
        flexDirection="row"
        width={props.width}
        height={1}
        flexShrink={0}
        onSizeChange={function (this: BoxRenderable) {
          setAnchor(anchorOf(this));
        }}
      >
        <Show
          when={!props.readOnly}
          fallback={
            <box
              width={props.width}
              flexDirection="row"
              justifyContent="flex-end"
              backgroundColor={t().backgroundElementActive}
            >
              <text wrapMode="none" fg={t().foreground}>
                {truncateCells(value(), props.width)}
              </text>
            </box>
          }
        >
          <box width={inputWidth()} paddingX={1} backgroundColor={t().backgroundElementActive}>
            <input
              focused
              width={Math.max(1, inputWidth() - 2)}
              value={value()}
              placeholder={props.placeholder}
              maxLength={props.maxLength}
              onInput={next => {
                // The input reports the value it opens with: nothing was typed, so the choice the list opened on stays.
                if (next === value()) return;
                setValue(next);
                // What was typed is what Enter takes, but in a list it takes only from (Copy from): its first match.
                chooseAt(-1);
                setChooseFirst(props.listFirst === true);
                setView(0);
                props.onInput?.(next);
              }}
              textColor={t().foreground}
              focusedTextColor={t().foreground}
              placeholderColor={t().foregroundMuted}
              cursorColor={t().accent}
              backgroundColor={t().backgroundElementActive}
              focusedBackgroundColor={t().backgroundElementActive}
            />
          </box>
        </Show>
        <Show when={hasList()}>
          <box
            width={DROPDOWN_BADGE_WIDTH}
            flexShrink={0}
            backgroundColor={
              badgeHovered() && listable() ? hoverFill(t().backgroundElementActive, t()) : t().backgroundElementActive
            }
            onMouseOver={() => setBadgeHovered(true)}
            onMouseOut={() => setBadgeHovered(false)}
            onMouseDown={(event: MouseEvent) => {
              if (event.button !== MouseButton.LEFT || !listable()) return;
              event.preventDefault();
              event.stopPropagation();
              setOpenList(!shown());
            }}
          >
            <text
              selectable={false}
              wrapMode="none"
              fg={shown() ? t().accent : badgeHovered() ? t().foreground : t().foregroundMuted}
            >
              {/* Nothing typed matches: no arrow, its room kept. */}
              {shown() ? " ▴ " : listable() ? " ▾ " : "   "}
            </text>
          </box>
        </Show>
      </box>
      <Show when={shown() && anchor()}>
        {at => (
          <TooltipBox
            // Its right edge the field's (and its mark's): wider, it grows to the left.
            anchor={{ ...at(), x: at().x + props.width + (props.listOverhang ?? 0) - (inner() + 4) }}
            width={inner()}
            height={visible().length + moreLines() + aboutLines()}
            bottom={props.listBottom?.()}
            ceiling={props.listTop?.()}
            // The screen resized: the field moved, and the list closes.
            onResize={() => setOpenList(false)}
          >
            {/* The wheel scrolls it, a line at a time, what is chosen staying chosen. */}
            <box
              flexDirection="column"
              onMouseScroll={(event: MouseEvent) => {
                const direction = event.scroll?.direction;
                if (direction !== "up" && direction !== "down") return;
                event.preventDefault();
                event.stopPropagation();
                setView(within(top() + (direction === "down" ? 1 : -1)));
              }}
            >
              <For each={visible()}>
                {line => {
                  if ("header" in line)
                    return line.muted ? (
                      <text wrapMode="none" fg={t().foregroundMuted}>
                        {truncateCells(line.header, inner())}
                      </text>
                    ) : (
                      <text wrapMode="none" fg={t().accent}>
                        <strong>{truncateCells(line.header, inner())}</strong>
                      </text>
                    );
                  const { item } = line;
                  const position = () => line.at;
                  return (
                    <box
                      height={1}
                      backgroundColor={
                        position() === index() || (hovered() === position() && !item.added)
                          ? t().backgroundElement
                          : undefined
                      }
                      onMouseOver={() => setHovered(position())}
                      onMouseOut={() => setHovered(null)}
                      // One added already is shown, not taken.
                      {...onClick(() => !item.added && choose(item.value), { stop: true })}
                    >
                      {/* Cut only when longer than its room: an address keeps its end, its note or ✓ always shows. */}
                      <box width={inner()} flexDirection="row" justifyContent="space-between">
                        <text wrapMode="none" fg={item.added ? t().foregroundMuted : t().foreground}>
                          {cutValue(shownOf(item), inner() - noteWidth(item))}
                        </text>
                        {noteOf(item) ? (
                          <text wrapMode="none" fg={item.added ? t().success : t().foregroundMuted}>
                            {noteOf(item)}
                          </text>
                        ) : null}
                      </box>
                    </box>
                  );
                }}
              </For>
              <Show when={scrolls()}>
                <Show when={moreGap()}>
                  <text wrapMode="none"> </text>
                </Show>
                <text wrapMode="none" fg={t().foregroundMuted}>
                  {more()}
                </text>
              </Show>
              <Show when={aboutLines()}>
                <text wrapMode="none" fg={t().foregroundMuted}>
                  {truncateCells(items()[index()]?.about ?? "", inner())}
                </text>
              </Show>
            </box>
          </TooltipBox>
        )}
      </Show>
    </>
  );
}
