import { type BoxRenderable, MouseButton, type MouseEvent } from "@opentui/core";
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js";
import { matchingSuggestions, type Suggestion } from "../../core/settings/suggestions";
import { useT } from "../hooks/use-t";
import { useModalKeys } from "../keyboard/dispatcher";
import { hoverFill } from "../utils/hover-fill";
import { truncateCells } from "../utils/terminal-text";
import { anchorOf, type TooltipAnchor, TooltipBox } from "./tooltip";

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
const MIN_NOTE = 4;
const MORE_WIDTH = 7;
export const DROPDOWN_BADGE_WIDTH = 3;
const LIST_ROWS = 7;

export function cutValue(value: string, width: number): string {
  if (!value.includes("://")) return truncateCells(value, width);
  const shown = value.length > width ? value.replace(SCHEME, "") : value;
  return shown.length > width ? `…${shown.slice(-(width - 1))}` : shown;
}

function noteRooms(value: string, note: string | undefined, room: number): { value: number; note: number } {
  if (!note) return { value: room, note: 0 };
  if (value.length + 2 + note.length <= room) return { value: value.length, note: note.length };
  const bare = value.replace(SCHEME, "");
  if (bare !== value && bare.length + 2 + MIN_NOTE <= room) {
    const noteRoom = Math.min(note.length, room - bare.length - 2);
    return { value: room - noteRoom - 2, note: noteRoom };
  }
  const noteRoom = Math.min(note.length, Math.max(room - value.length - 2, Math.floor(room / 2)));
  return noteRoom < MIN_NOTE ? { value: room, note: 0 } : { value: room - noteRoom - 2, note: noteRoom };
}

type ListLine = { header: string } | { item: Suggestion; at: number };

export interface DropdownFieldProps {
  initial: string;
  placeholder: string;
  maxLength?: number;
  width: number;
  suggestions: readonly Suggestion[];
  onSubmit: (value: string) => void;
  onCancel: () => void;
  onInput?: (value: string) => void;
  listFirst?: boolean;
  listRoom?: number;
  listOverhang?: number;
  listBottom?: () => number | undefined;
  onListChange?: (open: boolean) => void;
}

export function DropdownField(props: Readonly<DropdownFieldProps>) {
  const t = useT();
  const [anchor, setAnchor] = createSignal<TooltipAnchor | null>(null);
  const [value, setValue] = createSignal(untrack(() => props.initial));
  const hasList = () => props.suggestions.length > 0;
  const items = createMemo(() => matchingSuggestions(props.suggestions, value() === props.initial ? "" : value()));
  const listable = () => items().length > 0;
  const firstChoice = () =>
    Math.max(
      0,
      items().findIndex(item => item.value === value()),
    );
  const [open, setOpen] = createSignal(untrack(() => props.listFirst === true && props.suggestions.length > 0));
  const shown = () => open() && items().length > 0;
  const [chosen, setChosen] = createSignal(untrack(() => (props.listFirst === true ? firstChoice() : -1)));
  const [badgeHovered, setBadgeHovered] = createSignal(false);
  const [hovered, setHovered] = createSignal<number | null>(null);

  const index = () => Math.min(chosen(), items().length - 1);
  const lines = createMemo(() =>
    items().flatMap((item, at): ListLine[] => [
      ...(item.group !== undefined && item.group !== items()[at - 1]?.group ? [{ header: item.group ?? "" }] : []),
      { item, at },
    ]),
  );
  const chosenLine = () =>
    Math.max(
      0,
      lines().findIndex(line => "item" in line && line.at === index()),
    );
  const scrolls = () => lines().length > LIST_ROWS;
  const rows = () => (scrolls() ? LIST_ROWS - 2 : LIST_ROWS);
  const [view, setView] = createSignal(0);
  const within = (at: number) => Math.max(0, Math.min(at, lines().length - rows()));
  const top = () => within(view());
  const follow = () => {
    if (index() < 0) return;
    const at = chosenLine();
    const header = at > 0 && "header" in (lines()[at - 1] ?? {}) ? at - 1 : at;
    if (header < top()) setView(within(header));
    else if (at >= top() + rows()) setView(within(at - rows() + 1));
  };
  const visible = () =>
    lines()
      .slice(top(), top() + rows())
      .map((line, at, vis) =>
        at === vis.length - 1 && "header" in line && top() + rows() < lines().length ? { header: "" } : line,
      );
  const more = () => {
    const above = top() > 0;
    const below = top() + rows() < lines().length;
    return above && below ? "↑↓ more" : above ? "↑  more" : below ? "↓  more" : "";
  };
  const inputWidth = () => Math.max(1, props.width - (hasList() ? DROPDOWN_BADGE_WIDTH : 0));
  const fieldInner = () => Math.max(1, props.width + (props.listOverhang ?? 0) - 4);
  const inner = createMemo(() => {
    const longest = Math.max(MORE_WIDTH, ...props.suggestions.map(s => Math.max(s.value.length, s.group?.length ?? 0)));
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
              if (next === value()) return;
              setValue(next);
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
              {shown() ? " ▴ " : listable() ? " ▾ " : "   "}
            </text>
          </box>
        </Show>
      </box>
      <Show when={shown() && anchor()}>
        {at => (
          <TooltipBox
            anchor={{ ...at(), x: at().x + props.width + (props.listOverhang ?? 0) - (inner() + 4) }}
            width={inner()}
            height={visible().length + (scrolls() ? 2 : 0)}
            bottom={props.listBottom?.()}
            onResize={() => setOpenList(false)}
          >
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
                  const rooms = () => noteRooms(item.value, item.note, inner());
                  return (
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
                      <box flexDirection="row" width={inner()}>
                        <text wrapMode="none" fg={t().foreground}>
                          {cutValue(item.value, rooms().value)}
                        </text>
                        <box flexGrow={1} />
                        <Show when={rooms().note > 0}>
                          <text wrapMode="none" fg={t().foregroundMuted}>
                            {truncateCells(item.note ?? "", rooms().note)}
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
