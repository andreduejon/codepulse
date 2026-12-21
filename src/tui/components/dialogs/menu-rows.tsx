import type { MouseEvent } from "@opentui/core";
import type { JSX } from "solid-js";
import { COPYABLE_VISIBLE_WIDTH, type SettingItem } from "../../hooks/menu-items-types";
import { clipLeft } from "../../utils/terminal-text";
import Badge from "../badge";
import { cutTo, FitText } from "../fit-text";
import { renderEditable } from "./menu-input-row";
import {
  explainOnly,
  HOTKEY_COL_WIDTH,
  type MenuRowsView,
  rowBg,
  VALUE_COL_WIDTH,
  validityMark,
  withWholeValue,
} from "./menu-row-parts";
import { renderSelect } from "./menu-select-row";

export { MENU_WIDTH, type MenuRowsView } from "./menu-row-parts";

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
