import { type BoxRenderable, MouseButton, type MouseEvent } from "@opentui/core";
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js";
import { matchingSuggestions, type Suggestion } from "../../core/settings/suggestions";
import { useT } from "../hooks/use-t";
import { useModalKeys } from "../keyboard/dispatcher";
import { hoverFill } from "../utils/hover-fill";
import { truncateCells } from "../utils/terminal-text";
import { anchorOf, type TooltipAnchor, TooltipBox } from "./tooltip";

/** An address's scheme (`https://`): the first it loses when cut. */
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * A value cut to its room: an address too long goes without its scheme, then keeps its end (the job, the project),
 * anything else its start. The setup's Summary cuts its values the same.
 */
export function cutValue(value: string, width: number): string {
  if (!value.includes("://")) return truncateCells(value, width);
  const shown = value.length > width ? value.replace(SCHEME, "") : value;
  return shown.length > width ? `…${shown.slice(-(width - 1))}` : shown;
}

/** A note shorter than this isn't drawn: a scrap of names says nothing. */
const MIN_NOTE = 4;

/**
 * A value and its note in the list's room: both whole where they fit, a column of two between them. Otherwise an
 * address whole without its scheme keeps that, the note what it leaves. Else the note takes what the value leaves, at
 * least half the room when the value is longer, the value the rest, each cut as it is cut.
 */
function noteRooms(value: string, note: string | undefined, room: number): { value: number; note: number } {
  if (!note) return { value: room, note: 0 };
  if (value.length + 2 + note.length <= room) return { value: value.length, note: note.length };
  const bare = value.replace(SCHEME, "");
  if (bare !== value && bare.length + 2 + MIN_NOTE <= room) {
    const noteRoom = Math.min(note.length, room - bare.length - 2);
    return { value: room - noteRoom - 2, note: noteRoom };
  }
  const noteRoom = Math.min(note.length, Math.max(room - value.length - 2, Math.floor(room / 2)));
  if (noteRoom < MIN_NOTE) return { value: room, note: 0 };
  return { value: room - noteRoom - 2, note: noteRoom };
}

/** `↑↓ more`, the list's last line when it scrolls. */
const MORE_WIDTH = 7;

/** The ▾ badge after the input: a column of space on each side of the arrow. */
export const DROPDOWN_BADGE_WIDTH = 3;
/**
 * The open list's most lines: ↑/↓ moves it through the rest, the last line then saying which way there is more, an
 * empty line above it.
 */
const LIST_ROWS = 7;

/** A line of the open list: a group's header, or a value at its place among the values. */
type ListLine = { header: string } | { item: Suggestion; at: number };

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
  /** Enter: what was typed, or the suggestion picked. */
  onSubmit: (value: string) => void;
  /** Esc with the list closed: nothing changes. */
  onCancel: () => void;
  /** Each change to what the field holds, typed or picked. */
  onInput?: (value: string) => void;
  /** Opens with its list open: a field that only takes what the list has (Copy from). */
  listFirst?: boolean;
  /**
   * The most the open list's values may take: a list as wide as the field unless a value (a job's address) needs more,
   * then growing to the left, its right edge the field's. None: never wider than the field.
   */
  listRoom?: number;
  /** Columns the open list reaches past the field on the right (the row's ✓ or ✗), so nothing shows beside it. */
  listOverhang?: number;
  /** The first screen row the open list may not reach below the field (past its card's edge): longer, it opens above. */
  listBottom?: () => number | undefined;
  /** The list opened or closed: the footer says what ↑/↓ and Esc do. */
  onListChange?: (open: boolean) => void;
}

/**
 * A row's value being edited: `[input][ ▾ ]`, the ▾ only when there are values to pick from (what was typed matching
 * one). Both take the edited row's
 * colour, as the Menu's input does: only the arrow stands out, in the accent while the list is open. It opens with the list closed. ↓ or a click on ▾
 * opens it, all of it, under each group's muted header, each value with its note muted after it, and typing narrows it to what holds the typed text. ↑/↓ choose in it, Enter
 * takes the chosen one, or what was typed when none is chosen, and Esc closes the list, then leaves the field as it
 * was. Opening, the list chooses the value the field holds, else its first: typing since chooses none. It has the keys while it is open: what isn't its own (a letter) reaches the input.
 */
export function DropdownField(props: Readonly<DropdownFieldProps>) {
  const t = useT();
  /** Where the field is on the screen, once laid out (its size set): the list hangs under it. */
  const [anchor, setAnchor] = createSignal<TooltipAnchor | null>(null);
  const [value, setValue] = createSignal(untrack(() => props.initial));
  /** Values to pick from at all: the ▾'s room is kept for them, so typing never moves the field. */
  const hasList = () => props.suggestions.length > 0;
  /** What the field held: all of it. Typed since: what holds it. */
  const items = createMemo(() => matchingSuggestions(props.suggestions, value() === props.initial ? "" : value()));
  /** Something to pick now: the ▾ shows, as the footer's `↓ open list` does, only then. */
  const listable = () => items().length > 0;
  /** Opening, the value it holds where the list has it, else the first: Enter takes it at once. */
  const firstChoice = () =>
    Math.max(
      0,
      items().findIndex(item => item.value === value()),
    );
  const [open, setOpen] = createSignal(untrack(() => props.listFirst === true && props.suggestions.length > 0));
  /** Open with values to show: typing that narrows it to none closes what shows, not what was asked for. */
  const shown = () => open() && items().length > 0;
  const [chosen, setChosen] = createSignal(untrack(() => (props.listFirst === true ? firstChoice() : -1)));
  const [badgeHovered, setBadgeHovered] = createSignal(false);
  const [hovered, setHovered] = createSignal<number | null>(null);

  /** The chosen one, kept inside the list as it narrows. -1: none (typed since it opened), Enter takes what was typed. */
  const index = () => Math.min(chosen(), items().length - 1);
  /** The list's lines: each group's muted header (this repository's group, Others) before its first value. */
  const lines = createMemo(() =>
    items().flatMap((item, at): ListLine[] => {
      const header = item.group !== undefined && item.group !== items()[at - 1]?.group;
      return [...(header ? [{ header: item.group ?? "" }] : []), { item, at }];
    }),
  );
  /** The chosen one's line: none chosen, the first. */
  const chosenLine = () =>
    Math.max(
      0,
      lines().findIndex(line => "item" in line && line.at === index()),
    );
  /** Longer than the list: its last line says which way there is more, as under the setup's steps, after an empty one. */
  const scrolls = () => lines().length > LIST_ROWS;
  const rows = () => (scrolls() ? LIST_ROWS - 2 : LIST_ROWS);
  /** The first line shown: the wheel scrolls it, ↑/↓ move it as little as keeps the chosen in view. */
  const [view, setView] = createSignal(0);
  const within = (at: number) => Math.max(0, Math.min(at, lines().length - rows()));
  const top = () => within(view());
  /** The chosen in view, its group's header with it when it is the group's first. */
  const follow = () => {
    if (index() < 0) return;
    const at = chosenLine();
    const header = at > 0 && "header" in (lines()[at - 1] ?? {}) ? at - 1 : at;
    if (header < top()) setView(within(header));
    else if (at >= top() + rows()) setView(within(at - rows() + 1));
  };
  /** A header that would still end it (the chosen at the top) is an empty line: its values are below, `↓ more` says so. */
  const visible = () =>
    lines()
      .slice(top(), top() + rows())
      .map((line, at, shown) =>
        at === shown.length - 1 && "header" in line && top() + rows() < lines().length ? { header: "" } : line,
      );
  const more = () => {
    const above = top() > 0;
    const below = top() + rows() < lines().length;
    return above && below ? "↑↓ more" : above ? "↑  more" : below ? "↓  more" : "";
  };
  const inputWidth = () => Math.max(1, props.width - (hasList() ? DROPDOWN_BADGE_WIDTH : 0));
  /** The field's own room for the list's content: its width less the list's frame and padding. */
  const fieldInner = () => Math.max(1, props.width + (props.listOverhang ?? 0) - 4);
  /**
   * The list's content: as wide as the field, wider only as its longest value, header or `↑↓ more` needs, up to its
   * room. A note never widens it (over the row's label): it takes what its value leaves. Measured on all it offers, so
   * narrowing it by typing doesn't change it.
   */
  const inner = createMemo(() => {
    const longest = Math.max(
      MORE_WIDTH,
      ...props.suggestions.map(suggestion => Math.max(suggestion.value.length, suggestion.group?.length ?? 0)),
    );
    return Math.max(fieldInner(), Math.min(longest, props.listRoom ?? fieldInner()));
  });

  createEffect(() => props.onListChange?.(shown()));

  const setOpenList = (next: boolean) => {
    const opening = next && listable();
    setView(0);
    setOpen(opening);
    setChosen(opening ? firstChoice() : -1);
    if (opening) follow();
  };
  const pick = (picked: string) => {
    setValue(picked);
    props.onInput?.(picked);
    props.onSubmit(picked);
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
    } else if (event.name === "down" || event.name === "up") {
      own();
      if (!open()) {
        if (event.name === "down") setOpenList(true);
        return;
      }
      const count = items().length;
      if (count === 0) return;
      const at = index();
      setChosen(event.name === "down" ? (at + 1) % count : at <= 0 ? count - 1 : at - 1);
      follow();
    } else if (event.name === "return" || event.name === "tab") {
      // Tab leaves the field as Enter does: what is typed, or the value chosen in the list, is taken.
      own();
      const item = open() ? items()[index()] : undefined;
      pick(item ? item.value : value());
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
              setChosen(props.listFirst ? 0 : -1);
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
        <Show when={hasList()}>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: ↓ opens the list and Esc closes it. */}
          {/* biome-ignore lint/a11y/useKeyWithMouseEvents: ↓ opens the list and Esc closes it. */}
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
            height={visible().length + (scrolls() ? 2 : 0)}
            bottom={props.listBottom?.()}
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
                    return (
                      <text wrapMode="none" fg={t().foregroundMuted}>
                        {truncateCells(line.header, inner())}
                      </text>
                    );
                  const { item } = line;
                  const position = () => line.at;
                  return (
                    // biome-ignore lint/a11y/noStaticElementInteractions: ↑/↓ and Enter choose from the keyboard.
                    // biome-ignore lint/a11y/useKeyWithMouseEvents: ↑/↓ and Enter choose from the keyboard.
                    <box
                      height={1}
                      backgroundColor={
                        position() === index() || hovered() === position() ? t().backgroundElement : undefined
                      }
                      onMouseOver={() => setHovered(position())}
                      onMouseOut={() => setHovered(null)}
                      onMouseDown={(event: MouseEvent) => {
                        if (event.button !== MouseButton.LEFT) return;
                        event.preventDefault();
                        event.stopPropagation();
                        pick(item.value);
                      }}
                    >
                      {/* Its note muted at the end (the repositories using it), cut only when longer than its room: an
                      address keeps its end. */}
                      <box flexDirection="row" width={inner()}>
                        <text wrapMode="none" fg={t().foreground}>
                          {cutValue(item.value, noteRooms(item.value, item.note, inner()).value)}
                        </text>
                        <box flexGrow={1} />
                        <Show when={noteRooms(item.value, item.note, inner()).note > 0}>
                          <text wrapMode="none" fg={t().foregroundMuted}>
                            {truncateCells(item.note ?? "", noteRooms(item.value, item.note, inner()).note)}
                          </text>
                        </Show>
                      </box>
                    </box>
                  );
                }}
              </For>
              <Show when={scrolls()}>
                <text wrapMode="none"> </text>
                <text wrapMode="none" fg={t().foregroundMuted}>
                  {more()}
                </text>
              </Show>
            </box>
          </TooltipBox>
        )}
      </Show>
    </>
  );
}
