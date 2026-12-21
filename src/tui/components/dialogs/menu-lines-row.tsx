import type { KeyBinding, MouseEvent, TextareaRenderable } from "@opentui/core";
import { createSignal, untrack } from "solid-js";
import { fittingInsert, promptLength } from "../../../core/copy-prompts";
import type { SettingItem } from "../../hooks/menu-items-types";
import { useKeyWatch } from "../../keyboard/dispatcher";
import { wrapWords } from "../../utils/wrap-words";
import { LINES_WIDTH, type MenuRowsView, rowBg } from "./menu-row-parts";

/**
 * A text of several lines (a prompt): its label, then the text whole, wrapped at words as the editor wraps it, its box
 * as tall as its lines, edited where it shows. Past `maxLength` characters, what is typed or pasted is left out before
 * it reaches the text, so undo keeps every step. Its characters are counted under it, in the warning colour once full.
 */
export const renderLines = (v: MenuRowsView, item: Extract<SettingItem, { kind: "editable" }>, idx: () => number) => {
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
