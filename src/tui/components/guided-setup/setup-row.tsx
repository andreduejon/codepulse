import type { MouseEvent, Renderable } from "@opentui/core";
import { For, type JSX, Match, Show, Switch } from "solid-js";
import type { Suggestion } from "../../../core/settings/suggestions";
import { useT } from "../../hooks/use-t";
import { onClick } from "../../utils/click";
import { clipLeft, clipRight } from "../../utils/terminal-text";
import { wrapWords } from "../../utils/wrap-words";
import { ThemeSwatch } from "../dialogs/theme-dialog";
import { DropdownField } from "../dropdown-field";
import type { ListState } from "../dropdown-list";
import { useHoverTip } from "../hover-tip";
import { ScrollingLabel } from "../scrolling-label";
import { COPIED, isFixed, MARK_WIDTH, onOff, ROW_WIDTH, type SelectableRow, type SetupRow, VALUE_WIDTH } from "./model";

type TextRow = Extract<SelectableRow, { kind: "text" }>;

/** What a row reads and does in the setup: handed down by the setup, which owns it. */
export interface SetupRowContext {
  selected: () => SelectableRow | undefined;
  editing: () => boolean;
  hovered: () => SetupRow | null;
  setHovered: (row: SetupRow | null) => void;
  /** Whether the step's rows have a ✓ or ✗ column, as the Menu's provider rows have. */
  marked: () => boolean;
  /** The label of what Enter just copied: `✓ copied` in its place a moment. */
  copiedLabel: () => string | null;
  /** The theme picked. */
  theme: () => string;
  /** Enter refused what the edited field holds. */
  refused: () => boolean;
  /** What the edited field's list offers. */
  offered: () => readonly Suggestion[];
  /** The list's muted first line: what its server is doing, or why it gave nothing. */
  status: () => string | null;
  /** The first screen row the field's list may not reach below. */
  listBottom: () => number | undefined;
  /** A click on a row: the selected one changes, as Enter does, another is selected. */
  activate: (row: SelectableRow) => void;
  select: (row: SelectableRow) => void;
  /** The edited field: Enter, Esc, a key typed, its list opened or closed, a value chosen in it. */
  submit: (row: TextRow, value: string) => void;
  cancel: (row: TextRow) => void;
  input: (value: string) => void;
  setList: (list: ListState) => void;
  setChosen: (chosen: Suggestion | null) => void;
  /** Each row's box, so the step's list can scroll it into view. */
  rowRefs: WeakMap<SetupRow, Renderable>;
}

/** A header of a step's or the Summary's: a blank line above it unless it is the first. */
export function SectionHeader(props: Readonly<{ label: string; spaced: boolean }>) {
  const t = useT();
  return (
    <box flexDirection="column" paddingX={4}>
      <Show when={props.spaced}>
        <box height={1} />
      </Show>
      <text wrapMode="none" fg={t().accent}>
        <strong>{props.label}</strong>
      </text>
    </box>
  );
}

/**
 * A row of a step as the Menu's: a note's words, a header, or the label with its value right-aligned (an input while it
 * is edited, a theme's swatch), and a provider's ✓ or ✗. Lit under the mouse and while selected.
 */
export function SetupRowView(
  props: Readonly<{ row: SetupRow; first: boolean; next: SetupRow | undefined; ctx: SetupRowContext }>,
) {
  const t = useT();
  const hoverTip = useHoverTip();
  const ctx = props.ctx;
  /** The room a value has: less its mark's on a provider's step. */
  const valueRoom = () => VALUE_WIDTH - (ctx.marked() ? MARK_WIDTH : 0);

  /** A provider's ✓ or ✗, as the Menu's: none before it is known. */
  const markText = (mark: (() => boolean | null) | undefined) => {
    const valid = mark?.();
    return (
      <text selectable={false} flexShrink={0} width={MARK_WIDTH} wrapMode="none" fg={valid ? t().success : t().error}>
        {valid === true ? " ✓" : valid === false ? " ✗" : "  "}
      </text>
    );
  };

  /** A row's columns as the Menu draws them: the label, then the value right-aligned, then its mark on a provider's. */
  const columns = (label: string, labelColor: () => string, value: JSX.Element, mark?: () => boolean | null) => (
    <>
      <ScrollingLabel selectable={false} text={label} active={false} fg={labelColor()} />
      <box width={valueRoom()} flexShrink={0} flexDirection="row" justifyContent="flex-end">
        {value}
      </box>
      <Show when={ctx.marked()}>{markText(mark)}</Show>
    </>
  );

  /** A value, read as it changes: Enter cycles it in place. */
  const valueText = (text: () => string, color: () => string = () => t().foreground, keepStart = false) => (
    <text selectable={false} wrapMode="none" fg={color()}>
      {(keepStart ? clipRight : clipLeft)(text(), valueRoom())}
    </text>
  );

  const row = props.row;
  if (row.kind === "note")
    return (
      <box flexDirection="column" paddingX={4}>
        <For each={wrapWords(row.text, ROW_WIDTH)}>
          {line => (
            <text wrapMode="none" fg={t().foreground}>
              {line}
            </text>
          )}
        </For>
        {/* A line between it and a row: a header brings its own. */}
        <Show when={props.next && props.next.kind !== "header"}>
          <box height={1} />
        </Show>
      </box>
    );
  if (row.kind === "header") return <SectionHeader label={row.label} spaced={!props.first} />;
  const isSelected = () => ctx.selected() === row;
  const edited = () => isSelected() && ctx.editing();
  /** A value cut to its column, whole: under the mouse in a tooltip. */
  const whole = (): string | null => {
    const [value, room] =
      row.kind === "info"
        ? [row.value(), row.labelled ? valueRoom() : ROW_WIDTH]
        : row.kind === "text"
          ? [row.value(), valueRoom()]
          : row.kind === "entry"
            ? [row.value(), ROW_WIDTH - 2]
            : ["", VALUE_WIDTH];
    return !edited() && value.length > room ? value : null;
  };
  const labelColor = () => (isSelected() ? t().accent : t().foreground);
  // As the mouse is let go, and not after a drag over the row: that copies its text. Kept here, as the Menu's rows keep
  // theirs. A click on the selected row changes it, as Enter does. Another's selects it.
  const click = onClick(
    () => {
      if (isSelected()) ctx.activate(row);
      else ctx.select(row);
    },
    { stop: true },
  );
  return (
    <box
      ref={(el: Renderable) => ctx.rowRefs.set(row, el)}
      flexDirection="row"
      height={1}
      flexShrink={0}
      paddingX={4}
      // As the Menu's: an edited row in the active colour, its input the same.
      backgroundColor={
        edited()
          ? t().backgroundElementActive
          : isSelected() || ctx.hovered() === row
            ? t().backgroundElement
            : undefined
      }
      onMouseOver={(event: MouseEvent) => {
        ctx.setHovered(row);
        const text = whole();
        hoverTip(event.target, text ? { text } : null);
      }}
      onMouseOut={() => {
        ctx.setHovered(null);
        hoverTip(null);
      }}
      onMouseDown={(event: MouseEvent) => {
        if (!edited()) click.onMouseDown(event);
      }}
      onMouseDrag={click.onMouseDrag}
      onMouseUp={click.onMouseUp}
    >
      <Switch>
        <Match when={row.kind === "info" && !row.labelled && row}>
          {info => (
            <text
              selectable={false}
              flexGrow={1}
              wrapMode="none"
              fg={isSelected() ? t().foreground : t().foregroundMuted}
            >
              {clipLeft(info().value(), ROW_WIDTH)}
            </text>
          )}
        </Match>
        <Match when={row.kind === "info" && row}>
          {info =>
            columns(
              info().label,
              labelColor,
              // As the Menu's: ✓ copied in its place a moment after Enter.
              <Show
                when={ctx.copiedLabel() === info().label}
                fallback={valueText(info().value, () => t().foregroundMuted)}
              >
                <text selectable={false} wrapMode="none" bg={t().primary} fg={t().background}>
                  {COPIED}
                </text>
              </Show>,
              info().mark,
            )
          }
        </Match>
        <Match when={row.kind === "entry" && row}>
          {entry => {
            // As the Menu's: ✓ copied at its end a moment, the value cut to make room.
            const isCopied = () => ctx.copiedLabel() === entry().label;
            return (
              <>
                <text selectable={false} flexGrow={1} flexShrink={1} wrapMode="none" fg={labelColor()}>
                  {`· ${clipLeft(entry().value(), ROW_WIDTH - 2 - (isCopied() ? COPIED.length : 0))}`}
                </text>
                <Show when={isCopied()}>
                  <text selectable={false} flexShrink={0} wrapMode="none" bg={t().primary} fg={t().background}>
                    {COPIED}
                  </text>
                </Show>
              </>
            );
          }}
        </Match>
        <Match when={edited() && row.kind === "text" && row}>
          {field => (
            <>
              <ScrollingLabel selectable={false} text={field().label} active={false} fg={t().accent} />
              <DropdownField
                initial={field().value()}
                placeholder={field().placeholder}
                maxLength={field().maxLength}
                width={valueRoom()}
                // Wider than the field only as a value needs, at most to the label's column: a job's address.
                listRoom={ROW_WIDTH - (ctx.marked() ? MARK_WIDTH : 0) - 2}
                suggestions={ctx.offered()}
                status={ctx.status()}
                listFirst={field().listFirst}
                // Over the ✓ or ✗ column too, and above the field when it would run past the step.
                listOverhang={ctx.marked() ? MARK_WIDTH : 0}
                // Inside the card, its version line covered whole: past the card, the list opens above.
                listBottom={ctx.listBottom}
                onListChange={ctx.setList}
                onChosen={ctx.setChosen}
                // Read `field()` now, before the edit closes and this branch unmounts.
                onSubmit={value => ctx.submit(field(), value)}
                onCancel={() => ctx.cancel(field())}
                onInput={ctx.input}
              />
              <Show when={ctx.marked()}>{markText(() => (ctx.refused() ? false : null))}</Show>
            </>
          )}
        </Match>
        <Match when={row.kind === "text" && row}>
          {text =>
            columns(
              text().label,
              labelColor,
              valueText(
                () => text().value() || text().placeholder,
                () => (text().value() ? t().foreground : t().foregroundMuted),
                text().keepStart,
              ),
              text().mark,
            )
          }
        </Match>
        <Match when={row.kind === "theme" && row}>
          {theme => (
            <>
              <ScrollingLabel selectable={false} text={theme().label} active={false} fg={labelColor()} />
              <ThemeSwatch
                selectable={false}
                picked={ctx.theme() === theme().id}
                lit={isSelected() || ctx.hovered() === row}
                accent={theme().accent ?? t().accent}
                bg={t().background}
              />
            </>
          )}
        </Match>
        <Match when={row.kind === "cycle" && row}>
          {cycle =>
            columns(
              cycle().label,
              labelColor,
              isFixed(cycle())
                ? valueText(cycle().value, () => t().foregroundMuted)
                : valueText(() => `[${cycle().value()}]`),
            )
          }
        </Match>
        <Match when={row.kind === "toggle" && row}>
          {toggle =>
            columns(
              toggle().label,
              labelColor,
              valueText(
                () => `[${onOff(toggle().value())}]`,
                () => (toggle().disabled?.() ? t().foregroundMuted : t().foreground),
              ),
              toggle().mark,
            )
          }
        </Match>
      </Switch>
    </box>
  );
}
