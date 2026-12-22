/** What every kind of the Menu's rows uses: what they read from the dialog, their columns, colours and mouse. */
import type { MouseEvent, Renderable } from "@opentui/core";
import type { Theme } from "../../context/theme";
import type { SettingItem } from "../../hooks/menu-items-types";
import type { ListState } from "../dropdown-list";

/** Column widths for the menu item value and hotkey display columns. */
export const VALUE_COL_WIDTH = 34;
export const HOTKEY_COL_WIDTH = 9;

/**
 * A row's own mouse, with a tooltip under the mouse: its whole value while the row shows it cut (a long command, a
 * job's URL), and what the setting does, muted below it. What's cut comes first: the row doesn't show it.
 */
export const withWholeValue = (
  v: MenuRowsView,
  mouse: ReturnType<MenuRowsView["rowMouse"]>,
  whole: () => string | null,
  explanation?: string,
  /** No tooltip now: the row's list is open under it. */
  quiet?: () => boolean,
) => ({
  ...mouse,
  onMouseOver: (event: MouseEvent) => {
    mouse.onMouseOver();
    if (quiet?.()) return;
    const value = whole();
    v.hoverTip?.(event.target, value ?? explanation ?? null, value ? explanation : undefined);
  },
  onMouseOut: () => {
    mouse.onMouseOut();
    v.hoverTip?.(null, null);
  },
});

/** A disabled row under the mouse: no hover, no click, but it still says what it does (why it is off now). */
export const explainOnly = (v: MenuRowsView, item: { explanation?: string }) =>
  item.explanation
    ? {
        onMouseOver: (event: MouseEvent) => v.hoverTip?.(event.target, item.explanation ?? null),
        onMouseOut: () => v.hoverTip?.(null, null),
      }
    : {};

/** What the menu rows read from the dialog: selection, hover, mouse handlers, copy feedback and the token editor. */
export interface MenuRowsView {
  t: () => Theme;
  selectedIndex: () => number | undefined;
  hoveredItem: () => SettingItem | null;
  rowMouse: (
    item: SettingItem,
    /** The row's place, which moves as rows above it come or go. */
    idx: () => number,
  ) => {
    onMouseOver: () => void;
    onMouseOut: () => void;
    onMouseDown: (event: MouseEvent) => void;
    onMouseDrag: (event: MouseEvent) => void;
    onMouseUp: (event: MouseEvent) => void;
  };
  itemRef: (item: SettingItem) => (el: Renderable) => void;
  copiedLabel: () => string | null;
  /** The visible slice of a copyable value; selected values banner-scroll. */
  copyableText: (text: string, isSelected: boolean, width?: number) => string;
  branchTrackWidths: () => { addColWidth: number; delColWidth: number };
  valueDisplay: (item: SettingItem) => string;
  editingIdx: () => number | null;
  editDraft: () => string;
  setEditDraft: (value: string) => void;
  /** A list's value taken (Enter or a click in it): the row's `set`, and the list closes. */
  submitSelect: (value: string) => void;
  /** A field with a list taken (Enter, Tab): what it holds is saved, as Enter in a field without one. */
  submitEdit: (value: string) => void;
  /** Esc in a list, or a field's edit dropped: nothing changes. */
  cancelEdit: () => void;
  /** Scrolls the Menu, once laid out, so these screen rows show (a field of several lines: its cursor's). */
  showRows?: (rows: () => { top: number; height: number } | null) => void;
  /** The first screen row an open list may not reach below (the Menu's end): longer, it opens above. */
  listBottom?: () => number | undefined;
  /** The first screen row an open list may reach above its row (the Menu's title: its tabs covered before its values). */
  listTop?: () => number | undefined;
  /** The edited field's list, as its footer tells of it: none, closed, or open with a value chosen or none. */
  setFieldList?: (list: ListState | null) => void;
  /** What the edited field holds is a value its list has added already, by its path too (`demo/shop`). */
  setTypedAdded?: (added: boolean) => void;
  /** The app's tooltip: a missing tool's explanation, a cut value or a setting's under the mouse, `note` muted below. */
  hoverTip?: (target: Renderable | null, text: string | null, note?: string) => void;
}

export const rowBg = (v: MenuRowsView, item: SettingItem, selected: boolean) =>
  selected || v.hoveredItem() === item ? v.t().backgroundElement : undefined;

export const validityMark = (v: MenuRowsView, ok: boolean, symbol = ok ? "✓" : "✗") => (
  <text flexShrink={0} width={HOTKEY_COL_WIDTH} wrapMode="none" fg={ok ? v.t().success : v.t().error}>
    {symbol.padStart(HOTKEY_COL_WIDTH)}
  </text>
);

export const editInputProps = (v: MenuRowsView, placeholder: string | undefined, bg: string, focusedBg: string) => ({
  focused: true,
  placeholder,
  value: v.editDraft(),
  onInput: v.setEditDraft,
  textColor: v.t().foreground,
  focusedTextColor: v.t().foreground,
  placeholderColor: v.t().foregroundMuted,
  cursorColor: v.t().accent,
  backgroundColor: bg,
  focusedBackgroundColor: focusedBg,
});

/** The Menu's width, its frame included. */
export const MENU_WIDTH = 72;

/** The text width inside a row: the Menu's width, less its frame's 1 and the row's 4 on each side. */
export const LINES_WIDTH = MENU_WIDTH - 2 - 8;

export type EditableItem = Extract<SettingItem, { kind: "editable" }>;
