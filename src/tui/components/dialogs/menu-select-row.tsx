import type { SettingItem } from "../../hooks/menu-items-types";
import { cellWidth } from "../../utils/terminal-text";
import { DropdownField } from "../dropdown-field";
import { cutTo, FitText } from "../fit-text";
import { HOTKEY_COL_WIDTH, type MenuRowsView, rowBg, VALUE_COL_WIDTH, withWholeValue } from "./menu-row-parts";

export const renderSelect = (v: MenuRowsView, item: Extract<SettingItem, { kind: "select" }>, idx: () => number) => {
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
