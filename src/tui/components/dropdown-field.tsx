import { type BoxRenderable, MouseButton, type MouseEvent } from "@opentui/core";
import { createMemo, createSignal, For, Show, untrack } from "solid-js";
import { matchingSuggestions, type Suggestion } from "../../core/settings/suggestions";
import { useT } from "../hooks/use-t";
import { useModalKeys } from "../keyboard/dispatcher";
import { cellWidth, truncateCells } from "../utils/terminal-text";
import { wrapWords } from "../utils/wrap-words";
import { anchorOf, type TooltipAnchor, TooltipBox } from "./tooltip";

/** The ▾ badge after the input: a column of space on each side of the arrow. */
export const DROPDOWN_BADGE_WIDTH = 3;
/** The open list shows at most this many suggestions: ↑/↓ moves it through the rest. */
const LIST_ROWS = 6;

export interface DropdownFieldProps {
  value: string;
  onInput: (value: string) => void;
  placeholder: string;
  /** The most characters it takes. */
  maxLength?: number;
  /** The whole field, its badge included. */
  width: number;
  /** The input has the keyboard: what is typed goes in. */
  focused: boolean;
  suggestions: readonly Suggestion[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What the open list says when it has nothing to offer. */
  empty: string;
  /** A click on the input: its row takes the keyboard. */
  onFocus?: () => void;
}

/**
 * A field to type in with a list of suggestions: `[input][ ▾ ]`. The ▾ badge (a click, or Enter from its owner) opens
 * the list under it, ↑/↓ choose, Enter takes one into the input and Esc closes it. Typing while it is open narrows it
 * to what holds the typed text. Nothing is chosen by itself: a suggestion is only taken when picked.
 */
export function DropdownField(props: Readonly<DropdownFieldProps>) {
  const t = useT();
  const [field, setField] = createSignal<BoxRenderable>();
  const [badgeHovered, setBadgeHovered] = createSignal(false);
  const inputWidth = () => Math.max(1, props.width - DROPDOWN_BADGE_WIDTH);
  const shown = () => props.value || props.placeholder;
  /** The field with the keyboard stands out on its selected row, its badge in the accent: Enter opens its list. */
  const fieldColor = () => (props.focused ? t().backgroundElementActive : t().backgroundElement);
  const badgeLit = () => props.open || props.focused || badgeHovered();
  return (
    <>
      <box ref={setField} flexDirection="row" width={props.width} height={1} flexShrink={0}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: ↑/↓ gives the field the keyboard. */}
        <box
          width={inputWidth()}
          paddingX={1}
          backgroundColor={fieldColor()}
          onMouseDown={(event: MouseEvent) => {
            if (event.button !== MouseButton.LEFT) return;
            event.stopPropagation();
            props.onFocus?.();
          }}
        >
          <Show
            when={props.focused}
            fallback={
              <text wrapMode="none" fg={props.value ? t().foreground : t().foregroundMuted}>
                {truncateCells(shown(), inputWidth() - 2)}
              </text>
            }
          >
            <input
              focused
              width={inputWidth() - 2}
              value={props.value}
              placeholder={props.placeholder}
              maxLength={props.maxLength}
              onInput={props.onInput}
              textColor={t().foreground}
              focusedTextColor={t().foreground}
              placeholderColor={t().foregroundMuted}
              cursorColor={t().accent}
              backgroundColor={fieldColor()}
              focusedBackgroundColor={fieldColor()}
            />
          </Show>
        </box>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter opens and closes the list from the keyboard. */}
        {/* biome-ignore lint/a11y/useKeyWithMouseEvents: Enter opens and closes the list from the keyboard. */}
        <box
          width={DROPDOWN_BADGE_WIDTH}
          flexShrink={0}
          backgroundColor={badgeLit() ? t().accent : t().backgroundElementActive}
          onMouseOver={() => setBadgeHovered(true)}
          onMouseOut={() => setBadgeHovered(false)}
          onMouseDown={(event: MouseEvent) => {
            if (event.button !== MouseButton.LEFT) return;
            event.preventDefault();
            event.stopPropagation();
            props.onFocus?.();
            props.onOpenChange(!props.open);
          }}
        >
          <text selectable={false} wrapMode="none" fg={badgeLit() ? t().background : t().foregroundMuted}>
            {props.open ? " ▴ " : " ▾ "}
          </text>
        </box>
      </box>
      <Show when={props.open && field()}>
        {box => (
          <DropdownList
            anchor={anchorOf(box())}
            width={props.width}
            value={props.value}
            suggestions={props.suggestions}
            empty={props.empty}
            onPick={value => {
              props.onInput(value);
              props.onOpenChange(false);
            }}
            onClose={() => props.onOpenChange(false)}
          />
        )}
      </Show>
    </>
  );
}

/**
 * The open list, on the root under its field (above when there is no room), as wide as the field. It has the keys while
 * it is open: what isn't its own (a letter) still reaches the input, which keeps the keyboard.
 */
function DropdownList(
  props: Readonly<{
    anchor: TooltipAnchor;
    width: number;
    value: string;
    suggestions: readonly Suggestion[];
    empty: string;
    onPick: (value: string) => void;
    onClose: () => void;
  }>,
) {
  const t = useT();
  // What the field held when the list opened shows them all: only typing since narrows it.
  const openedWith = untrack(() => props.value);
  const items = createMemo(() => matchingSuggestions(props.suggestions, props.value === openedWith ? "" : props.value));
  const [chosen, setChosen] = createSignal(
    Math.max(
      0,
      untrack(items).findIndex(item => item.value === openedWith),
    ),
  );
  const [hovered, setHovered] = createSignal<number | null>(null);
  /** The chosen one, kept inside the list as it narrows. */
  const index = () => Math.min(chosen(), Math.max(0, items().length - 1));
  /** The first one shown: the chosen stays in view. */
  const top = () => Math.max(0, Math.min(index() - LIST_ROWS + 1, items().length - LIST_ROWS));
  const visible = () => items().slice(top(), top() + LIST_ROWS);
  /** The content's width: the field's less the frame and its padding. */
  const inner = () => Math.max(1, props.width - 4);
  /** Nothing to offer: why, wrapped to the list's width. */
  const emptyLines = () =>
    wrapWords(props.suggestions.length === 0 ? props.empty : "No suggestion holds what you typed", inner());

  useModalKeys(event => {
    if (event.eventType === "release") return;
    const own = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (event.name === "escape" || event.name === "tab") {
      own();
      props.onClose();
    } else if (event.name === "down" || event.name === "up") {
      own();
      const count = items().length;
      if (count > 0) setChosen((index() + (event.name === "down" ? 1 : count - 1)) % count);
    } else if (event.name === "return") {
      own();
      const item = items()[index()];
      if (item) props.onPick(item.value);
      else props.onClose();
    }
  });

  const line = (item: Suggestion) => {
    const value = truncateCells(item.value, inner());
    const room = inner() - cellWidth(value) - 2;
    const note = room > 2 ? truncateCells(item.note, room) : "";
    return { value, gap: " ".repeat(Math.max(0, inner() - cellWidth(value) - cellWidth(note))), note };
  };

  return (
    <TooltipBox
      anchor={props.anchor}
      width={inner()}
      height={items().length > 0 ? visible().length : emptyLines().length}
    >
      <Show
        when={items().length > 0}
        fallback={
          <For each={emptyLines()}>
            {text => (
              <text wrapMode="none" fg={t().foregroundMuted}>
                {text}
              </text>
            )}
          </For>
        }
      >
        <For each={visible()}>
          {(item, at) => {
            const position = () => top() + at();
            const isChosen = () => position() === index();
            const parts = () => line(item);
            return (
              // biome-ignore lint/a11y/noStaticElementInteractions: ↑/↓ and Enter choose from the keyboard.
              // biome-ignore lint/a11y/useKeyWithMouseEvents: ↑/↓ and Enter choose from the keyboard.
              <box
                height={1}
                backgroundColor={isChosen() || hovered() === position() ? t().backgroundElement : undefined}
                onMouseOver={() => setHovered(position())}
                onMouseOut={() => setHovered(null)}
                onMouseDown={(event: MouseEvent) => {
                  if (event.button !== MouseButton.LEFT) return;
                  event.preventDefault();
                  event.stopPropagation();
                  props.onPick(item.value);
                }}
              >
                <text wrapMode="none" fg={isChosen() ? t().accent : t().foreground}>
                  {parts().value}
                  <span style={{ fg: t().foregroundMuted }}>{`${parts().gap}${parts().note}`}</span>
                </text>
              </box>
            );
          }}
        </For>
      </Show>
    </TooltipBox>
  );
}
