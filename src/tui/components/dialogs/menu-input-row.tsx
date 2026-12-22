import { createEffect, createSignal, type JSX, onCleanup, untrack } from "solid-js";
import { useFieldList } from "../../hooks/use-lookup";
import { clipLeft, clipRight } from "../../utils/terminal-text";
import { DropdownField } from "../dropdown-field";
import { type ListState, typedAdded } from "../dropdown-list";
import { cutTo, FitText } from "../fit-text";
import { renderLines } from "./menu-lines-row";
import {
  type EditableItem,
  editInputProps,
  HOTKEY_COL_WIDTH,
  LINES_WIDTH,
  type MenuRowsView,
  rowBg,
  VALUE_COL_WIDTH,
  validityMark,
  withWholeValue,
} from "./menu-row-parts";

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
    listOpen: () => list() === "chosen" || list() === "open" || list() === "empty",
  });
  const listed = untrack(() => shared.length > 0 || props.item.lookup?.() !== undefined);
  if (!listed) return props.input();
  // The footer says what ↓, Enter and Esc do with the list, and when what is typed is listed already.
  createEffect(() => props.v.setTypedAdded?.(typedAdded(field.offered(), props.v.editDraft())));
  onCleanup(() => {
    props.v.setFieldList?.(null);
    props.v.setTypedAdded?.(false);
  });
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

export const renderEditable = (v: MenuRowsView, item: EditableItem, idx: () => number) => {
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
              maxLength={item.maxLength}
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
