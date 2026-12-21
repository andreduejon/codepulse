import type { KeyBinding, MouseEvent, Renderable, TextareaRenderable } from "@opentui/core";
import { createSignal, type JSX, onCleanup, untrack } from "solid-js";
import { fittingInsert, promptLength } from "../../../core/copy-prompts";
import type { Theme } from "../../context/theme";
import { COPYABLE_VISIBLE_WIDTH, type SettingItem } from "../../hooks/menu-items-types";
import { useFieldList } from "../../hooks/use-lookup";
import { useKeyWatch } from "../../keyboard/dispatcher";
import { cellWidth, clipLeft, clipRight } from "../../utils/terminal-text";
import { wrapWords } from "../../utils/wrap-words";
import Badge from "../badge";
import { DropdownField } from "../dropdown-field";
import type { ListState } from "../dropdown-list";
import { cutTo, FitText } from "../fit-text";

/** Column widths for the menu item value and hotkey display columns. */
const VALUE_COL_WIDTH = 34;
const HOTKEY_COL_WIDTH = 9;

/**
 * A row's own mouse, with a tooltip under the mouse: its whole value while the row shows it cut (a long command, a
 * job's URL), and what the setting does, muted below it. What's cut comes first: the row doesn't show it.
 */
const withWholeValue = (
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
const explainOnly = (v: MenuRowsView, item: { explanation?: string }) =>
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
    onMouseDrag: () => void;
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
  /** The first screen row an open list may reach above its row (the Menu's rows, under its tabs). */
  listTop?: () => number | undefined;
  /** The edited field's list, as its footer tells of it: none, closed, or open with a value chosen or none. */
  setFieldList?: (list: ListState | null) => void;
  /** The app's tooltip: a missing tool's explanation, a cut value or a setting's under the mouse, `note` muted below. */
  hoverTip?: (target: Renderable | null, text: string | null, note?: string) => void;
}

const rowBg = (v: MenuRowsView, item: SettingItem, selected: boolean) =>
  selected || v.hoveredItem() === item ? v.t().backgroundElement : undefined;

const validityMark = (v: MenuRowsView, ok: boolean, symbol = ok ? "✓" : "✗") => (
  <text flexShrink={0} width={HOTKEY_COL_WIDTH} wrapMode="none" fg={ok ? v.t().success : v.t().error}>
    {symbol.padStart(HOTKEY_COL_WIDTH)}
  </text>
);

const editInputProps = (v: MenuRowsView, placeholder: string | undefined, bg: string, focusedBg: string) => ({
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

const renderHeader = (v: MenuRowsView, item: Extract<SettingItem, { kind: "header" }>, idx: () => number) => (
  <box ref={v.itemRef(item)} flexDirection="column" width="100%" paddingX={4}>
    {idx() > 0 ? <box height={1} /> : null}
    <box flexDirection="row" width="100%">
      <text flexGrow={1} wrapMode="none" fg={item.tone === "muted" ? v.t().foregroundMuted : v.t().accent}>
        <strong>
          <span>{item.label}</span>
        </strong>
      </text>
      {item.get ? (
        <>
          <box width={VALUE_COL_WIDTH} flexShrink={0} flexDirection="row" justifyContent="flex-end">
            <text wrapMode="none" fg={v.t().foregroundMuted}>
              {clipLeft(item.get(), VALUE_COL_WIDTH)}
            </text>
          </box>
          <box width={HOTKEY_COL_WIDTH} flexShrink={0} />
        </>
      ) : null}
    </box>
  </box>
);

const renderInfo = (v: MenuRowsView, item: Extract<SettingItem, { kind: "info" }>) => (
  // A fact, not a row to select: under the mouse, what it is (GitHub's Host), as the guided setup says it.
  <box
    ref={v.itemRef(item)}
    flexDirection="row"
    width="100%"
    paddingX={4}
    onMouseOver={(event: MouseEvent) => v.hoverTip?.(event.target, item.explanation ?? null)}
    onMouseOut={() => v.hoverTip?.(null, null)}
  >
    <FitText fg={v.t().foregroundMuted}>{width => cutTo(item.label, width)}</FitText>
    <text flexShrink={0} wrapMode="none" fg={v.t().foregroundMuted}>
      {clipLeft(item.get(), VALUE_COL_WIDTH).padStart(VALUE_COL_WIDTH)}
    </text>
    {item.valid != null ? validityMark(v, item.valid() ?? false) : <box width={HOTKEY_COL_WIDTH} flexShrink={0} />}
  </box>
);

const renderRequirement = (v: MenuRowsView, item: Extract<SettingItem, { kind: "requirement" }>, idx: () => number) => {
  const check = item.check;
  const isSelected = () => v.selectedIndex() === idx();
  const missing = () => check()?.found === false;
  const value = () => {
    const known = check();
    if (!known) return "checking…";
    if (known.found) return known.version ?? "";
    // On PATH, but its version command fails (e.g. macOS `java` stub without a JVM).
    return known.broken ? "doesn't run" : "not on PATH";
  };
  const mouse = v.rowMouse(item, idx);
  return (
    <box
      ref={v.itemRef(item)}
      flexDirection="row"
      width="100%"
      paddingX={4}
      {...mouse}
      onMouseOver={(event: MouseEvent) => {
        mouse.onMouseOver();
        // Who needs it for which files; when missing, what happens without it and the fix (on PATH but not running, it
        // says so first: installing it isn't what's missing).
        const tip = !missing()
          ? item.neededFor
          : check()?.broken
            ? `${item.label} is on PATH but doesn't run. ${item.missing}`
            : item.missing;
        v.hoverTip?.(event.target, tip);
      }}
      onMouseOut={() => {
        mouse.onMouseOut();
        v.hoverTip?.(null, null);
      }}
      backgroundColor={rowBg(v, item, isSelected())}
    >
      <FitText fg={isSelected() ? v.t().accent : v.t().foreground}>{width => cutTo(item.label, width)}</FitText>
      <text flexShrink={0} wrapMode="none" fg={check() ? v.t().foreground : v.t().foregroundMuted}>
        {` ${value()}`}
      </text>
      {validityMark(v, !missing(), check() ? (missing() ? "✗" : "✓") : "")}
    </box>
  );
};

const renderCopyable = (v: MenuRowsView, item: Extract<SettingItem, { kind: "copyable" }>, idx: () => number) => {
  const isSel = () => v.selectedIndex() === idx();
  const textWidth = () => Math.max(1, COPYABLE_VISIBLE_WIDTH - (item.visualPrefix?.length ?? 0));
  const whole = () => (item.get().length > textWidth() ? item.get() : null);
  return (
    <box
      ref={v.itemRef(item)}
      flexDirection="row"
      width="100%"
      paddingX={4}
      {...withWholeValue(v, v.rowMouse(item, idx), whole, item.explanation)}
      backgroundColor={rowBg(v, item, isSel())}
    >
      {item.visualPrefix ? (
        <text flexShrink={0} wrapMode="none" fg={v.t().foregroundMuted}>
          {item.visualPrefix}
        </text>
      ) : null}
      <text flexGrow={1} flexShrink={1} wrapMode="none" fg={isSel() ? v.t().accent : v.t().foreground}>
        {v.copyableText(item.get(), isSel(), textWidth())}
      </text>
      {v.copiedLabel() === item.label ? (
        <text flexShrink={0} wrapMode="none" bg={v.t().primary} fg={v.t().background}>
          {" \u2713 copied "}
        </text>
      ) : null}
    </box>
  );
};

const renderSection = (v: MenuRowsView, item: Extract<SettingItem, { kind: "section" }>, idx: () => number) => {
  const isSel = () => v.selectedIndex() === idx();
  return (
    <box ref={v.itemRef(item)} flexDirection="column" width="100%" paddingX={4}>
      {idx() > 0 ? <box height={1} /> : null}
      <box flexDirection="row" width="100%" {...v.rowMouse(item, idx)} backgroundColor={rowBg(v, item, isSel())}>
        <text flexShrink={0} wrapMode="none" fg={v.t().accent}>
          <strong>
            <span>{`${item.collapsed() ? "▸" : "▾"} ${item.label}`}</span>
          </strong>
        </text>
        <text flexShrink={0} wrapMode="none" fg={v.t().foregroundMuted}>
          {` (${item.count})`}
        </text>
      </box>
    </box>
  );
};

const renderBranch = (v: MenuRowsView, item: Extract<SettingItem, { kind: "branch" }>, idx: () => number) => {
  const isSel = () => v.selectedIndex() === idx();
  return (
    <box
      ref={v.itemRef(item)}
      flexDirection="row"
      width="100%"
      paddingLeft={6}
      paddingRight={4}
      {...v.rowMouse(item, idx)}
      backgroundColor={rowBg(v, item, isSel())}
    >
      <FitText fg={isSel() ? v.t().accent : v.t().foreground}>{width => cutTo(item.name, width)}</FitText>
      {item.upstream != null ? (
        <text flexShrink={0} wrapMode="none" fg={v.t().foregroundMuted}>
          {"  "}
          {`↑${item.ahead ?? 0}`.padStart(v.branchTrackWidths().addColWidth)}{" "}
          {`↓${item.behind ?? 0}`.padStart(v.branchTrackWidths().delColWidth)}
        </text>
      ) : null}
    </box>
  );
};

const renderSettingRow = (
  v: MenuRowsView,
  item: Extract<SettingItem, { kind: "toggle" | "cycle" | "dialog" | "action" }>,
  idx: () => number,
) => {
  const isDisabled = () => (item.kind === "action" || item.kind === "toggle") && !!item.disabled?.();
  const isSelected = () => !isDisabled() && v.selectedIndex() === idx();
  const paddedVal = () => {
    const val = v.valueDisplay(item);
    if (!val) return " ".padStart(VALUE_COL_WIDTH);
    return (item.kind === "dialog" || item.kind === "action" ? val : `[${val}]`).padStart(VALUE_COL_WIDTH);
  };
  const paddedHotkey = () =>
    isDisabled() ? " ".repeat(HOTKEY_COL_WIDTH) : (item.hotkey ?? "").padStart(HOTKEY_COL_WIDTH);
  const labelColor = () => (isDisabled() ? v.t().foregroundMuted : isSelected() ? v.t().accent : v.t().foreground);
  return (
    <box
      ref={v.itemRef(item)}
      flexDirection="row"
      width="100%"
      paddingX={4}
      {...(!isDisabled()
        ? withWholeValue(v, v.rowMouse(item, idx), () => null, item.explanation)
        : explainOnly(v, item))}
      backgroundColor={isDisabled() ? undefined : rowBg(v, item, isSelected())}
    >
      <FitText fg={labelColor()}>{width => cutTo(item.label, width)}</FitText>
      <text flexShrink={0} wrapMode="none" fg={isDisabled() ? v.t().foregroundMuted : v.t().foreground}>
        {paddedVal()}
      </text>
      <text flexShrink={0} wrapMode="none" fg={v.t().foregroundMuted}>
        {paddedHotkey()}
      </text>
    </box>
  );
};

const renderSelect = (v: MenuRowsView, item: Extract<SettingItem, { kind: "select" }>, idx: () => number) => {
  const isSel = () => v.selectedIndex() === idx();
  const isEditing = () => v.editingIdx() === idx();
  /**
   * Closed, its value as an input's, at the right of the value column. Open, the field the list opens in: the value
   * column, so it ends where a cycle's `[global]` does, the hotkey column empty after it.
   */
  const width = VALUE_COL_WIDTH;
  return (
    <box
      ref={v.itemRef(item)}
      flexDirection="row"
      width="100%"
      paddingX={4}
      {...withWholeValue(
        v,
        v.rowMouse(item, idx),
        () => (!isEditing() && cellWidth(item.get()) > width ? item.get() : null),
        item.explanation,
        isEditing,
      )}
      backgroundColor={isEditing() ? v.t().backgroundElementActive : rowBg(v, item, isSel())}
    >
      <FitText fg={isSel() || isEditing() ? v.t().accent : v.t().foreground}>{w => cutTo(item.label, w)}</FitText>
      {isEditing() ? (
        <DropdownField
          initial={item.get()}
          placeholder=""
          width={width}
          suggestions={item.options.map(value => ({ value, note: item.optionNote?.(value) }))}
          listFirst
          readOnly
          listBottom={v.listBottom}
          listTop={v.listTop}
          // Only values from the list: the list closed (Esc, or typing that matches none) leaves the field as it was.
          onListChange={list => {
            if (list === "closed" || list === "none") v.cancelEdit();
          }}
          onSubmit={v.submitSelect}
          onCancel={v.cancelEdit}
        />
      ) : (
        // Closed, a value as an input's: Enter or a click makes it the list.
        <box width={width} flexShrink={0} flexDirection="row" justifyContent="flex-end">
          <text wrapMode="none" fg={isSel() ? v.t().accent : v.t().foreground}>
            {cutTo(item.get(), width)}
          </text>
        </box>
      )}
      <box width={HOTKEY_COL_WIDTH} flexShrink={0} />
    </box>
  );
};

/**
 * A text of several lines (a prompt): its label, then the text whole, wrapped at words as the editor wraps it, its box
 * as tall as its lines, edited where it shows. Past `maxLength` characters, what is typed or pasted is left out before
 * it reaches the text, so undo keeps every step. Its characters are counted under it, in the warning colour once full.
 */
const renderLines = (v: MenuRowsView, item: Extract<SettingItem, { kind: "editable" }>, idx: () => number) => {
  const isSel = () => v.selectedIndex() === idx();
  const isEditing = () => v.editingIdx() === idx();
  let area: TextareaRenderable | undefined;
  /** The editor's lines as it wraps them: all of them, so it never scrolls inside itself. */
  const [areaLines, setAreaLines] = createSignal(1);
  const measure = (el: TextareaRenderable) =>
    Math.max(1, el.editorView.measureForDimensions(LINES_WIDTH, 100_000)?.lineCount ?? 1);
  const changed = () => {
    if (!area) return;
    v.setEditDraft(area.plainText);
    setAreaLines(measure(area));
    showCursor();
  };
  /** Its characters, counted as it is written: `412/1000`. */
  const count = () => promptLength(isEditing() ? v.editDraft() : item.get());
  const counter = () => (item.maxLength == null ? null : `${count()}/${item.maxLength}`);
  /** Full, the counter says why typing stops: the warning colour, the error's once over (a file edited by hand). */
  const counterColor = () => {
    const max = item.maxLength ?? Number.POSITIVE_INFINITY;
    return count() > max ? v.t().error : count() === max ? v.t().warning : v.t().foregroundMuted;
  };
  /** The Menu keeps the cursor's line in view, and at the last line the counter under it. */
  const showCursor = () =>
    v.showRows?.(() => {
      if (!area || area.isDestroyed) return null;
      const row = area.visualCursor.visualRow;
      return { top: area.screenY + row, height: row >= areaLines() - 1 && counter() ? 3 : 1 };
    });
  // ↑/↓ move the cursor without telling it moved: after any key while editing, the Menu looks where it is.
  useKeyWatch(() => {
    if (isEditing()) showCursor();
  });
  /** What may still be typed: the limit less the text, what is selected (typing replaces it) given back. */
  const capInserts = (el: TextareaRenderable, max: number) => {
    const length = () => promptLength(el.plainText) - (el.hasSelection() ? promptLength(el.getSelectedText()) : 0);
    const insertText = el.insertText.bind(el);
    const insertChar = el.insertChar.bind(el);
    el.insertText = text => {
      const fitted = fittingInsert(text, length(), max);
      if (fitted) insertText(fitted);
    };
    el.insertChar = char => {
      if (fittingInsert(char, length(), max)) insertChar(char);
    };
    // A new line replaces what is selected, as a key does: OpenTUI's own only drops the selection, which the limit
    // above gave back.
    el.newLine = () => {
      if (!fittingInsert("\n", length(), max)) return false;
      el.insertText("\n");
      return true;
    };
  };
  const mouse = v.rowMouse(item, idx);
  return (
    // The label and its lines are one row: the cursor and the mouse mark them together.
    <box
      ref={v.itemRef(item)}
      flexDirection="column"
      flexShrink={0}
      width="100%"
      paddingX={4}
      // No tooltip: the text is there to read whole. One over the block would close and open again as the mouse
      // crosses its lines.
      {...mouse}
      onMouseDown={(event: MouseEvent) => {
        mouse.onMouseDown(event);
        // A click beside the text while it is edited (the counter, the empty line) keeps the editor's keys.
        if (isEditing())
          queueMicrotask(() => {
            if (area && !area.isDestroyed && !area.focused) area.focus();
          });
      }}
      backgroundColor={isEditing() ? v.t().backgroundElementActive : rowBg(v, item, isSel())}
    >
      <text flexShrink={0} wrapMode="none" fg={isSel() || isEditing() ? v.t().accent : v.t().foreground}>
        {item.label}
      </text>
      {isEditing() ? (
        // Laid out (just opened, its lines measured): only now does it know where its cursor is. A slow machine's first
        // look, before that, scrolled to the rows as they were. The editor is resized natively, without telling: its
        // box tells.
        <box flexShrink={0} width="100%" onSizeChange={showCursor}>
          <textarea
            ref={el => {
              area = el;
              if (item.maxLength != null) capInserts(el, item.maxLength);
              setAreaLines(Math.max(1, wrapWords(untrack(v.editDraft), LINES_WIDTH).length));
              // Opens at the end of the text: what is added most often goes there. Not once closed (Esc at once).
              queueMicrotask(() => {
                if (el.isDestroyed) return;
                setAreaLines(measure(el));
                el.gotoBufferEnd();
                showCursor();
              });
            }}
            focused
            flexShrink={0}
            height={areaLines()}
            width="100%"
            wrapMode="word"
            initialValue={untrack(v.editDraft)}
            placeholder={item.placeholder ?? null}
            onContentChange={changed}
            onCursorChange={showCursor}
            textColor={v.t().foreground}
            focusedTextColor={v.t().foreground}
            placeholderColor={v.t().foregroundMuted}
            cursorColor={v.t().accent}
            keyBindings={EDITOR_KEYS}
            backgroundColor={v.t().backgroundElementActive}
            focusedBackgroundColor={v.t().backgroundElementActive}
          />
        </box>
      ) : (
        // Wrapped as the editor wraps it: Enter changes nothing of where the words are.
        <text flexShrink={0} width="100%" wrapMode="word" fg={v.t().foregroundMuted}>
          {item.get().trim() || item.placeholder || ""}
        </text>
      )}
      {counter() ? (
        <box flexShrink={0} width="100%" marginTop={1} flexDirection="row" justifyContent="flex-end">
          <text wrapMode="none" fg={counterColor()}>
            {counter()}
          </text>
        </box>
      ) : null}
    </box>
  );
};

/**
 * The prompt editor's own keys, beside OpenTUI's. A new line (Enter saves): ctrl+j in every terminal, and shift+enter,
 * ctrl+enter and alt+enter where the terminal tells them from Enter (Windows Terminal keeps alt+enter for its full
 * screen). A terminal that tells keys apart sends ctrl+j as `j` with ctrl, not as a line feed, and shift+enter as Enter
 * with shift: the field's own keys know neither, and alt+enter submits there. Undo and redo: ctrl+z and ctrl+y in every
 * terminal, and ctrl+- where it arrives as ctrl+_ (OpenTUI's own ctrl+- and ctrl+. need Kitty keys).
 */
const EDITOR_KEYS: KeyBinding[] = [
  { name: "return", shift: true, action: "newline" },
  { name: "kpenter", shift: true, action: "newline" },
  { name: "j", ctrl: true, action: "newline" },
  { name: "return", ctrl: true, action: "newline" },
  { name: "kpenter", ctrl: true, action: "newline" },
  { name: "return", meta: true, action: "newline" },
  { name: "kpenter", meta: true, action: "newline" },
  { name: "z", ctrl: true, action: "undo" },
  { name: "_", ctrl: true, action: "undo" },
  { name: "y", ctrl: true, action: "redo" },
];

/** The Menu's width, its frame included. */
export const MENU_WIDTH = 72;

/** The text width inside a row: the Menu's width, less its frame's 1 and the row's 4 on each side. */
const LINES_WIDTH = MENU_WIDTH - 2 - 8;

type EditableItem = Extract<SettingItem, { kind: "editable" }>;

/**
 * A field being edited with the guided setup's list (a provider's New job): what its server offers first (asked as the
 * list opens), then what the other repositories use, a job already listed shown with ✓, and under it where the chosen
 * one comes from. A field with nothing to offer is the plain input.
 */
function ListedInput(props: Readonly<{ v: MenuRowsView; item: EditableItem; input: () => JSX.Element }>) {
  const [list, setList] = createSignal<ListState>("none");
  // Read once as it opens: the other repositories' settings come from the file.
  const shared = untrack(() => props.item.suggestions?.() ?? []);
  const field = useFieldList({
    lookup: () => props.item.lookup?.(),
    shared: () => shared,
    accepts: () => props.item.isDraftValid,
    adds: () => props.item.staySelectedOnSave === true,
    listOpen: () => list() === "chosen" || list() === "open",
  });
  const listed = untrack(() => shared.length > 0 || props.item.lookup?.() !== undefined);
  if (!listed) return props.input();
  // The footer says what ↓, Enter and Esc do with the list.
  onCleanup(() => props.v.setFieldList?.(null));
  return (
    <DropdownField
      initial={untrack(props.v.editDraft)}
      placeholder={props.item.placeholder ?? ""}
      maxLength={props.item.maxLength}
      width={VALUE_COL_WIDTH + HOTKEY_COL_WIDTH}
      suggestions={field.offered()}
      status={field.status()}
      // Wider than the field only as a value needs (a job's address), at most the row's text.
      listRoom={LINES_WIDTH - 4}
      listBottom={props.v.listBottom}
      listTop={props.v.listTop}
      showAbout
      onListChange={next => {
        setList(next);
        props.v.setFieldList?.(next);
      }}
      onInput={props.v.setEditDraft}
      onSubmit={props.v.submitEdit}
      onCancel={props.v.cancelEdit}
    />
  );
}

const renderEditable = (v: MenuRowsView, item: EditableItem, idx: () => number) => {
  if (item.multiline) return renderLines(v, item, idx);
  const isSel = () => v.selectedIndex() === idx();
  const isEditing = () => v.editingIdx() === idx();
  const valid = () => item.valid?.();
  const showValidity = () => item.showValidity ?? true;
  const savedValue = () => item.get().trim();
  const displayValue = () => savedValue() || item.placeholder || "";
  const displayColor = () => (savedValue() ? (isSel() ? v.t().accent : v.t().foreground) : v.t().foregroundMuted);
  // While editing, the input shows the full value.
  const whole = () => (!isEditing() && savedValue().length > VALUE_COL_WIDTH ? savedValue() : null);
  if (item.fullWidth) {
    return (
      <box
        ref={v.itemRef(item)}
        flexDirection="row"
        width="100%"
        paddingX={4}
        {...v.rowMouse(item, idx)}
        backgroundColor={isEditing() || isSel() || v.hoveredItem() === item ? v.t().backgroundElement : undefined}
      >
        {isEditing() ? (
          <input flexGrow={1} {...editInputProps(v, item.placeholder, v.t().background, v.t().backgroundElement)} />
        ) : (
          <FitText fg={displayColor()}>{width => cutTo(displayValue(), width)}</FitText>
        )}
      </box>
    );
  }
  return (
    <box
      ref={v.itemRef(item)}
      flexDirection="row"
      width="100%"
      paddingX={4}
      {...withWholeValue(v, v.rowMouse(item, idx), whole, item.explanation)}
      backgroundColor={isEditing() ? v.t().backgroundElementActive : rowBg(v, item, isSel())}
    >
      <FitText fg={isSel() ? v.t().accent : v.t().foreground}>{width => cutTo(item.label, width)}</FitText>
      {isEditing() ? (
        <ListedInput
          v={v}
          item={item}
          input={() => (
            <input
              width={VALUE_COL_WIDTH + HOTKEY_COL_WIDTH}
              {...editInputProps(v, item.placeholder, v.t().backgroundElementActive, v.t().backgroundElementActive)}
            />
          )}
        />
      ) : (
        <box width={VALUE_COL_WIDTH} flexShrink={0} flexDirection="row" justifyContent="flex-end">
          <text wrapMode="none" fg={displayColor()}>
            {(item.keepStart ? clipRight : clipLeft)(displayValue(), VALUE_COL_WIDTH)}
          </text>
        </box>
      )}
      {isEditing() ? null : !showValidity() || valid() === null ? (
        <text flexShrink={0} width={HOTKEY_COL_WIDTH} wrapMode="none">
          {" ".repeat(HOTKEY_COL_WIDTH)}
        </text>
      ) : (
        validityMark(v, !!valid())
      )}
    </box>
  );
};

/** One menu row, rendered by its kind. */
export function MenuRow(props: Readonly<{ view: MenuRowsView; item: SettingItem; index: () => number }>): JSX.Element {
  const { view: v, item, index: idx } = props;
  if (item.kind === "header") return renderHeader(v, item, idx);
  if (item.kind === "info") return renderInfo(v, item);
  if (item.kind === "requirement") return renderRequirement(v, item, idx);
  if (item.kind === "badge")
    return (
      <box ref={v.itemRef(item)} flexDirection="row" width="100%" paddingX={4}>
        <Badge name={item.name} colorIndex={item.colorIndex} dimmed={item.dimmed} maxLength={30} />
      </box>
    );
  if (item.kind === "copyable") return renderCopyable(v, item, idx);
  if (item.kind === "section") return renderSection(v, item, idx);
  if (item.kind === "branch") return renderBranch(v, item, idx);
  if (item.kind === "editable") return renderEditable(v, item, idx);
  if (item.kind === "select") return renderSelect(v, item, idx);
  return renderSettingRow(v, item, idx);
}
