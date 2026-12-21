import { type BoxRenderable, type MouseEvent, ScrollBoxRenderable } from "@opentui/core";
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show, untrack } from "solid-js";
import type { Suggestion } from "../../core/settings/suggestions";
import { MORE_WIDTH, moreLabel } from "../hooks/use-scroll-more";
import { useT } from "../hooks/use-t";
import { useModalKeys } from "../keyboard/dispatcher";
import { onClick } from "../utils/click";
import { cutValue } from "../utils/cut-value";
import { hoverFill } from "../utils/hover-fill";
import { truncateCells } from "../utils/terminal-text";
import {
  chosenIndex,
  dropdownList,
  followTop,
  type ListState,
  listRows,
  stepFrom,
  visibleLines,
  within,
} from "./dropdown-list";
import { anchorOf, type TooltipAnchor, TooltipBox } from "./tooltip";

/** The ▾ badge after the input: a column of space on each side of the arrow. */
export const DROPDOWN_BADGE_WIDTH = 3;
/** The ✓ at the right of a value already added, as its note. */
const ADDED_MARK = "✓";

/** What a value shows at the right of its line: its note, or ✓ when it is added already. */
const noteOf = (item: Suggestion) => (item.added ? ADDED_MARK : item.note);
/** The room its note takes, a gap of two before it. */
const noteWidth = (item: Suggestion) => (noteOf(item)?.length ?? -2) + 2;
/** What the list shows for a value: its label (a job's path), else the value itself. */
const shownOf = (item: Suggestion) => item.label ?? item.value;

export interface DropdownFieldProps {
  /** What the field held when it opened: read once. */
  initial: string;
  placeholder: string;
  /** The most characters it takes. */
  maxLength?: number;
  /** The whole field, its badge included. */
  width: number;
  /** Values to pick from: none, and the field is an input alone. */
  suggestions: readonly Suggestion[];
  /** A muted line atop the list: what a server is doing (`Loading from Jenkins…`), or why it gave nothing. */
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
  /** The list as it is now: the footer says what ↓, Enter and Esc do. */
  onListChange?: (list: ListState) => void;
  /** The value chosen in the open list, or null: the setup's help says what it is. */
  onChosen?: (chosen: Suggestion | null) => void;
  /**
   * Under the open list, where the chosen value comes from (its `about`): the Menu, with no help above its field. Only
   * with room for it: a small screen keeps its lines for values.
   */
  showAbout?: boolean;
}

/**
 * A row's value being edited: `[input][ ▾ ]`, the ▾ only when there are values to pick from (what was typed matching
 * one). Both take the edited row's colour, as the Menu's input does: only the arrow stands out, in the accent while the
 * list is open. It opens with the list closed. ↓ or a click on ▾ opens it, all of it, values only, under each group's
 * header, its server's line pinned atop, and typing narrows it to what holds the typed text. What a value is (who uses
 * it) is for the caller to say, as `onChosen` hands it over. ↑/↓ choose in it, Enter or a click puts the chosen one in
 * the field to be edited (a field taking only what its list has takes it at once), Enter on a closed list (or one with
 * nothing to choose) takes what the field holds, Tab takes the chosen one or what was typed, and Esc closes the list,
 * then leaves the field as it was. Which value is chosen is `chosenIndex`'s: the field's value as it opened, else the
 * one typed whole, else the first, following what its server sends until ↑/↓ or typing; the chosen line always shows,
 * the wheel choosing one shown as it scrolls it away. It has the keys while it is open: what isn't its own (a letter)
 * reaches the input.
 */
export function DropdownField(props: Readonly<DropdownFieldProps>) {
  const t = useT();
  /** Where the field is on the screen, once laid out (its size set), and as the list opens: the list hangs under it. */
  const [anchor, setAnchor] = createSignal<TooltipAnchor | null>(null);
  let field: BoxRenderable | undefined;
  // Read once: a caller's draft that follows the typing must not read as nothing typed.
  const initial = untrack(() => props.initial);
  const [value, setValue] = createSignal(initial);
  /** Values to pick from at all: the ▾'s room is kept for them, so typing never moves the field. */
  const hasList = () => (props.suggestions.length > 0 || !!props.status) && !props.readOnly;
  /** What was typed: nothing while the field holds what it opened with. */
  const typed = () => (value() === initial ? "" : value());
  /** What the field held: all of it. Typed since: what holds it. */
  const list = createMemo(() => dropdownList(props.suggestions, typed()));
  const items = () => list().items;
  const lines = () => list().lines;
  /** Something to pick now: the ▾ shows, as the footer's `↓ open list` does, only then. */
  const listable = () => items().length > 0 || !!props.status;
  const [open, setOpen] = createSignal(untrack(() => props.listFirst === true && props.suggestions.length > 0));
  /** Open with values to show: typing that narrows it to none closes what shows, not what was asked for. */
  const shown = () => open() && listable();
  /** The value held chosen (`chosenIndex`): the field's as it opened, then what ↑/↓ or a click chose. None: typed. */
  const [chosen, setChosen] = createSignal<string | null>(initial);
  const [badgeHovered, setBadgeHovered] = createSignal(false);
  const [hovered, setHovered] = createSignal<number | null>(null);

  /** The chosen one's place in the list. -1: none, and Enter takes what the field holds. */
  const index = createMemo(() => chosenIndex(items(), chosen(), typed()));
  /** Chooses the value at `at` in the list. */
  const chooseAt = (at: number) => setChosen(items()[at]?.value ?? null);
  /** The chosen one's line: none chosen, the first. */
  const chosenLine = () =>
    Math.max(
      0,
      lines().findIndex(line => "item" in line && line.at === index()),
    );
  /** The lines the list has room for below the field, or above it up to `listTop` (a small screen): none placed yet, all. */
  const room = () => {
    const at = anchor();
    if (!at) return Number.POSITIVE_INFINITY;
    const below = (props.listBottom?.() ?? Number.POSITIVE_INFINITY) - (at.y + 1) - 2;
    const above = at.y - (props.listTop?.() ?? 0) - 2;
    return Math.max(below, above);
  };
  /** Its server's line, pinned atop the list: never scrolled away, so a failure never reads as an empty server. */
  const statusLines = () => (props.status ? 1 : 0);
  /** The chosen value's `about` under the list, its line kept while any value has one so the list doesn't jump. */
  const aboutLines = () => (props.showAbout && room() > 4 && props.suggestions.some(item => item.about) ? 1 : 0);
  const layout = createMemo(() => listRows(lines().length, items().length, room() - aboutLines() - statusLines()));
  const rows = () => layout().rows;
  const moreLines = () => (layout().scrolls ? 1 + layout().gap : 0);
  /** The first line shown: the wheel scrolls it, ↑/↓ move it as little as keeps the chosen in view. */
  const [view, setView] = createSignal(0);
  const top = () => within(lines().length, rows(), view());
  const visible = () => visibleLines(lines(), top(), rows());
  const more = () => moreLabel(top() > 0, top() + rows() < lines().length);
  const inputWidth = () => Math.max(1, props.width - (hasList() ? DROPDOWN_BADGE_WIDTH : 0));
  /** The field's own room for the list's content: its width less the list's frame and padding. */
  const fieldInner = () => Math.max(1, props.width + (props.listOverhang ?? 0) - 4);
  /**
   * The list's content: as wide as the field, wider only as its longest value, header, muted line or `↑↓ more` needs,
   * up to its room. Measured on all it offers, so narrowing it by typing doesn't change it.
   */
  const inner = createMemo(() => {
    const whole = dropdownList(props.suggestions, "").lines;
    const longest = Math.max(
      MORE_WIDTH,
      props.status?.length ?? 0,
      ...whole.map(line => ("header" in line ? line.header.length : 0)),
      ...props.suggestions.map(s => Math.max(shownOf(s).length + noteWidth(s), s.group?.length ?? 0)),
    );
    return Math.max(fieldInner(), Math.min(longest, props.listRoom ?? fieldInner()));
  });

  const listState = (): ListState =>
    shown() ? (index() >= 0 ? "chosen" : "open") : listable() && !props.readOnly ? "closed" : "none";
  createEffect(() => props.onListChange?.(listState()));
  createEffect(() => props.onChosen?.(shown() ? (items()[index()] ?? null) : null));
  onCleanup(() => props.onChosen?.(null));
  // The chosen line stays in view: as ↑/↓ or typing choose, as a server's values arrive, as the room changes.
  createEffect(
    on([shown, chosenLine, rows, lines], () => {
      if (shown() && index() >= 0) setView(followTop(lines(), chosenLine(), top(), rows()));
    }),
  );

  const setOpenList = (next: boolean) => {
    const opening = next && listable();
    // Where the field is now: the screen resized, or the rows around it scrolled, without resizing it.
    if (opening && field && !field.isDestroyed) setAnchor(anchorOf(field));
    setView(0);
    setOpen(opening);
    setChosen(opening ? value() : null);
  };
  // The rows around it scrolled (the wheel over the Menu): the field moved from under the list, which closes, as on a
  // resize.
  createEffect(() => {
    if (!shown() || !field) return;
    let around = field.parent;
    while (around && !(around instanceof ScrollBoxRenderable)) around = around.parent;
    const bar = around?.verticalScrollBar;
    if (!bar) return;
    const moved = () => {
      const at = anchor();
      if (field && at && field.screenY !== at.y) setOpenList(false);
    };
    bar.on("change", moved);
    onCleanup(() => bar.off("change", moved));
  });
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
      const next = down ? stepFrom(items(), at, 1) : stepFrom(items(), Math.max(0, at), -1);
      // Every value added already: ↑/↓ scroll the list to show them.
      if (next < 0) return setView(within(lines().length, rows(), top() + (down ? 1 : -1)));
      chooseAt(next);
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
        ref={box => {
          field = box;
        }}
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
                // The first match is chosen, Enter putting it in the field: with nothing matching, Enter takes what was typed.
                setChosen(null);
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
            {...onClick(() => listable() && setOpenList(!shown()), { stop: true })}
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
            height={statusLines() + visible().length + moreLines() + aboutLines()}
            bottom={props.listBottom?.()}
            ceiling={props.listTop?.()}
            // The screen resized: the field moved, and the list closes.
            onResize={() => setOpenList(false)}
          >
            {/* The wheel scrolls it, a line at a time: what is chosen stays chosen while it shows. */}
            <box
              flexDirection="column"
              onMouseScroll={(event: MouseEvent) => {
                const direction = event.scroll?.direction;
                if (direction !== "up" && direction !== "down") return;
                event.preventDefault();
                event.stopPropagation();
                const down = direction === "down";
                const next = within(lines().length, rows(), top() + (down ? 1 : -1));
                const at = chosenLine();
                // Scrolled out of sight, the nearest value shown is chosen: Tab never takes one unseen.
                if (index() >= 0 && (at < next || at >= next + rows())) {
                  const inView = lines()
                    .slice(next, next + rows())
                    .flatMap(line => ("item" in line && !line.item.added ? [line.item] : []));
                  const nearest = down ? inView[0] : inView.at(-1);
                  if (nearest) setChosen(nearest.value);
                }
                // After the choice: keeping it in view would move the list back to its header.
                setView(next);
              }}
            >
              <Show when={props.status}>
                {status => (
                  <text wrapMode="none" fg={t().foregroundMuted}>
                    {truncateCells(status(), inner())}
                  </text>
                )}
              </Show>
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
              <Show when={layout().scrolls}>
                <Show when={layout().gap}>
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
