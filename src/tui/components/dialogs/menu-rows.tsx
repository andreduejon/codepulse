import type { KeyBinding, MouseEvent, Renderable, TextareaRenderable } from "@opentui/core";
import { createSignal, type JSX, Show, untrack } from "solid-js";
import type { Theme } from "../../context/theme";
import { COPYABLE_VISIBLE_WIDTH, type SettingItem } from "../../hooks/menu-items-types";
import { cellWidth, clipLeft, clipRight } from "../../utils/terminal-text";
import { wrapWords } from "../../utils/wrap-words";
import Badge from "../badge";
import { DROPDOWN_BADGE_WIDTH, DropdownField } from "../dropdown-field";
import { cutTo, FitText } from "../fit-text";
import { anchorOf, type TooltipAnchor, TooltipBox } from "../tooltip";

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
) => ({
  ...mouse,
  onMouseOver: (event: MouseEvent) => {
    mouse.onMouseOver();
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
  ) => { onMouseOver: () => void; onMouseOut: () => void; onMouseDown: (event: MouseEvent) => void };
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
  /** Esc in a list, or a field's edit dropped: nothing changes. */
  cancelEdit: () => void;
  /** The first screen row an open list may not reach below (the Menu's end): longer, it opens above. */
  listBottom?: () => number | undefined;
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
   * The field the list opens in: the value column, so it ends where a cycle's `[global]` does and starts where the
   * prompt's field does, the hotkey column empty after it. Its value starts at the same place closed and open.
   */
  const width = VALUE_COL_WIDTH;
  const room = width - DROPDOWN_BADGE_WIDTH - 2;
  return (
    <box
      ref={v.itemRef(item)}
      flexDirection="row"
      width="100%"
      paddingX={4}
      {...withWholeValue(
        v,
        v.rowMouse(item, idx),
        () => (cellWidth(item.get()) > room ? item.get() : null),
        item.explanation,
      )}
      backgroundColor={isEditing() ? v.t().backgroundElementActive : rowBg(v, item, isSel())}
    >
      <FitText fg={isSel() || isEditing() ? v.t().accent : v.t().foreground}>{w => cutTo(item.label, w)}</FitText>
      {isEditing() ? (
        <DropdownField
          initial={item.get()}
          placeholder=""
          width={width}
          suggestions={item.options.map(value => ({ value }))}
          listFirst
          listBottom={v.listBottom}
          // Only values from the list: the list closed (Esc, or typing that matches none) leaves the field as it was.
          onListChange={open => {
            if (!open) v.cancelEdit();
          }}
          onSubmit={v.submitSelect}
          onCancel={v.cancelEdit}
        />
      ) : (
        <box width={width} flexShrink={0} flexDirection="row">
          <text width={width - DROPDOWN_BADGE_WIDTH} paddingX={1} wrapMode="none" fg={v.t().foreground}>
            {cutTo(item.get(), room)}
          </text>
          <text flexShrink={0} wrapMode="none" fg={v.t().foregroundMuted}>
            {" ▾ "}
          </text>
        </box>
      )}
      <box width={HOTKEY_COL_WIDTH} flexShrink={0} />
    </box>
  );
};

/**
 * A text of several lines (a prompt): a row as the others, its value's start in a field as wide as the value column,
 * ending where a cycle's `[global]` does (the whole under the mouse when cut). Enter or a click opens it whole in a
 * framed editor under the row, as wide as the row, floating over what is below: it grows with the text up to `lines`
 * lines, then scrolls.
 */
const renderLines = (
  v: MenuRowsView,
  item: Extract<SettingItem, { kind: "editable" }>,
  idx: () => number,
  lines: number,
) => {
  const isSel = () => v.selectedIndex() === idx();
  const isEditing = () => v.editingIdx() === idx();
  const text = () => item.get();
  const width = VALUE_COL_WIDTH;
  const room = width - DROPDOWN_BADGE_WIDTH - 2;
  /** The text on one line: its lines joined by a space, cut to the field with `…`. */
  const oneLine = () =>
    text()
      .trim()
      .replace(/\s*\n\s*/g, " ");
  const [field, setField] = createSignal<TooltipAnchor | null>(null);
  let area: TextareaRenderable | undefined;
  /** The editor's lines: the draft's, wrapped at words, one more for the cursor, up to `lines`. */
  const editorLines = () => {
    const wrapped = v
      .editDraft()
      .split("\n")
      .reduce((count, line) => count + Math.max(1, wrapWords(line, EDITOR_WIDTH).length), 0);
    return Math.min(lines, Math.max(3, wrapped + 1));
  };
  return (
    <box
      ref={v.itemRef(item)}
      flexDirection="row"
      width="100%"
      paddingX={4}
      {...withWholeValue(
        v,
        v.rowMouse(item, idx),
        () => (!isEditing() && cellWidth(oneLine()) > room ? text() : null),
        item.explanation,
      )}
      backgroundColor={isEditing() ? v.t().backgroundElementActive : rowBg(v, item, isSel())}
    >
      <FitText fg={isSel() || isEditing() ? v.t().accent : v.t().foreground}>{w => cutTo(item.label, w)}</FitText>
      <box
        width={width}
        flexShrink={0}
        flexDirection="row"
        onSizeChange={function (this: Renderable) {
          setField(anchorOf(this));
        }}
      >
        <text
          width={width - DROPDOWN_BADGE_WIDTH}
          paddingX={1}
          wrapMode="none"
          fg={oneLine() ? v.t().foreground : v.t().foregroundMuted}
        >
          {cutTo(oneLine() || item.placeholder || "", room)}
        </text>
        <text flexShrink={0} wrapMode="none" fg={isEditing() ? v.t().accent : v.t().foregroundMuted}>
          {isEditing() ? " ▴ " : " ▾ "}
        </text>
      </box>
      <box width={HOTKEY_COL_WIDTH} flexShrink={0} />
      <Show when={isEditing() && field()}>
        {at => (
          <TooltipBox
            // Under the row, from its label to its right edge: the field's right edge and the hotkey column past it.
            anchor={{ ...at(), x: at().x + width + HOTKEY_COL_WIDTH - (EDITOR_WIDTH + 4) }}
            width={EDITOR_WIDTH}
            height={editorLines()}
            bottom={v.listBottom?.()}
            // The screen resized: the row moved. What was written stays in the draft, the editor closes.
            onResize={v.cancelEdit}
          >
            <textarea
              ref={el => {
                area = el;
                // Opens at the end of the text: what is added most often goes there. Not once closed (Esc at once).
                queueMicrotask(() => {
                  if (!el.isDestroyed) el.gotoBufferEnd();
                });
              }}
              focused
              height={editorLines()}
              width={EDITOR_WIDTH}
              wrapMode="word"
              initialValue={untrack(v.editDraft)}
              placeholder={item.placeholder ?? null}
              onContentChange={() => v.setEditDraft(area?.plainText ?? "")}
              textColor={v.t().foreground}
              focusedTextColor={v.t().foreground}
              placeholderColor={v.t().foregroundMuted}
              cursorColor={v.t().accent}
              keyBindings={NEW_LINE_KEYS}
              backgroundColor={v.t().backgroundPanel}
              focusedBackgroundColor={v.t().backgroundPanel}
            />
          </TooltipBox>
        )}
      </Show>
    </box>
  );
};

/**
 * The keys that start a new line in a prompt (Enter saves it): shift+enter, and ctrl+j and alt+enter for a terminal
 * that doesn't tell shift+enter from Enter. A terminal that tells keys apart sends ctrl+j as `j` with ctrl, not as a
 * line feed, and shift+enter as Enter with shift: the field's own keys know neither, and alt+enter submits there.
 */
const NEW_LINE_KEYS: KeyBinding[] = [
  { name: "return", shift: true, action: "newline" },
  { name: "kpenter", shift: true, action: "newline" },
  { name: "j", ctrl: true, action: "newline" },
  { name: "return", meta: true, action: "newline" },
  { name: "kpenter", meta: true, action: "newline" },
];

/** The prompt editor's text width: the Menu's 72 columns, less its frame's 1, the row's 4 on each side and its own frame and padding. */
const EDITOR_WIDTH = 72 - 2 - 8 - 4;

const renderEditable = (v: MenuRowsView, item: Extract<SettingItem, { kind: "editable" }>, idx: () => number) => {
  if (item.lines) return renderLines(v, item, idx, item.lines);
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
        <input
          width={VALUE_COL_WIDTH + HOTKEY_COL_WIDTH}
          {...editInputProps(v, item.placeholder, v.t().backgroundElementActive, v.t().backgroundElementActive)}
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
