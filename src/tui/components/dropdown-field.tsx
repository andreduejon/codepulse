import { type BoxRenderable, MouseButton, type MouseEvent } from "@opentui/core";
import { createMemo, createSignal, For, Show, untrack } from "solid-js";
import { matchingSuggestions, type Suggestion } from "../../core/settings/suggestions";
import { useT } from "../hooks/use-t";
import { useModalKeys } from "../keyboard/dispatcher";
import { truncateCells } from "../utils/terminal-text";
import { anchorOf, type TooltipAnchor, TooltipBox } from "./tooltip";

/** The ▾ badge after the input: a column of space on each side of the arrow. */
export const DROPDOWN_BADGE_WIDTH = 3;
/** The open list shows at most this many suggestions: ↑/↓ moves it through the rest. */
const LIST_ROWS = 6;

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
}

/**
 * A row's value being edited: `[input][ ▾ ]`, the ▾ only when there are values to pick from. Both take the edited row's
 * colour, as the Menu's input does: only the arrow stands out, in the accent while the list is open. It opens with the list closed. ↓ or a click on ▾
 * opens it, all of it, each value with its note muted after it, and typing narrows it to what holds the typed text. ↑/↓ choose in it, Enter
 * takes the chosen one, or what was typed when none is chosen, and Esc closes the list, then leaves the field as it
 * was. Nothing is chosen by itself. It has the keys while it is open: what isn't its own (a letter) reaches the input.
 */
export function DropdownField(props: Readonly<DropdownFieldProps>) {
  const t = useT();
  /** Where the field is on the screen, once laid out (its size set): the list hangs under it. */
  const [anchor, setAnchor] = createSignal<TooltipAnchor | null>(null);
  const [value, setValue] = createSignal(untrack(() => props.initial));
  const hasList = () => props.suggestions.length > 0;
  const [open, setOpen] = createSignal(untrack(() => props.listFirst === true && props.suggestions.length > 0));
  const [chosen, setChosen] = createSignal(-1);
  const [badgeHovered, setBadgeHovered] = createSignal(false);
  const [hovered, setHovered] = createSignal<number | null>(null);

  /** What the field held: all of it. Typed since: what holds it. */
  const items = createMemo(() => matchingSuggestions(props.suggestions, value() === props.initial ? "" : value()));
  /** The chosen one, kept inside the list as it narrows. -1: none, Enter takes what was typed. */
  const index = () => Math.min(chosen(), items().length - 1);
  /** The first one shown: the chosen stays in view. */
  const top = () => Math.max(0, Math.min(index() - LIST_ROWS + 1, items().length - LIST_ROWS));
  const visible = () => items().slice(top(), top() + LIST_ROWS);
  const inputWidth = () => Math.max(1, props.width - (hasList() ? DROPDOWN_BADGE_WIDTH : 0));
  /** The list's content: the field's width less its frame and padding. */
  const inner = () => Math.max(1, props.width - 4);

  const setOpenList = (next: boolean) => {
    setChosen(-1);
    setOpen(next && hasList());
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
      if (open()) setOpenList(false);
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
    } else if (event.name === "return") {
      own();
      const item = open() ? items()[index()] : undefined;
      pick(item ? item.value : value());
    } else if (event.name === "tab") {
      own();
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
              setValue(next);
              setChosen(-1);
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
            backgroundColor={t().backgroundElementActive}
            onMouseOver={() => setBadgeHovered(true)}
            onMouseOut={() => setBadgeHovered(false)}
            onMouseDown={(event: MouseEvent) => {
              if (event.button !== MouseButton.LEFT) return;
              event.preventDefault();
              event.stopPropagation();
              setOpenList(!open());
            }}
          >
            <text
              selectable={false}
              wrapMode="none"
              fg={open() ? t().accent : badgeHovered() ? t().foreground : t().foregroundMuted}
            >
              {open() ? " ▴ " : " ▾ "}
            </text>
          </box>
        </Show>
      </box>
      <Show when={open() && items().length > 0 && anchor()}>
        {at => (
          <TooltipBox
            anchor={at()}
            width={inner()}
            height={visible().length}
            // The screen resized: the field moved, and the list closes.
            onResize={() => setOpenList(false)}
          >
            <For each={visible()}>
              {(item, at) => {
                const position = () => top() + at();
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
                    {/* Its note muted at the end (the repositories using it, its group), cut before the value is. */}
                    <box flexDirection="row">
                      <text wrapMode="none" fg={t().foreground}>
                        {truncateCells(item.value, inner())}
                      </text>
                      <box flexGrow={1} />
                      <Show when={item.note && inner() - item.value.length >= 6}>
                        <text wrapMode="none" fg={t().foregroundMuted}>
                          {truncateCells(item.note, inner() - item.value.length - 2)}
                        </text>
                      </Show>
                    </box>
                  </box>
                );
              }}
            </For>
          </TooltipBox>
        )}
      </Show>
    </>
  );
}
