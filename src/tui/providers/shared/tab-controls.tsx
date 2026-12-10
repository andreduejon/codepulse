import { type KeyEvent, MouseButton, type Renderable } from "@opentui/core";
import { createEffect, createSignal, type JSX, onCleanup, Show } from "solid-js";
import type { DetailNavRef } from "../../components/detail-types";
import { useT } from "../../hooks/use-t";
import { CopiedBadge, useDetailRowMouse } from "./detail-rows";

export interface TabControlsProps {
  mouseEnabled?: boolean;
  onMouseFocus?: () => void;
  loading?: boolean;
  unavailable?: boolean;
  navRef?: DetailNavRef;
  detailCursorIndex: () => number;
  detailFocused: () => boolean;
  setDetailCursorIndex: (idx: number) => void;
}

export function useTabRows(
  props: Readonly<TabControlsProps>,
  activate: () => unknown,
  actionKey = "scan",
  actionDisabled: () => boolean = () => !!(props.loading || props.unavailable),
) {
  const t = useT();
  const mouse = useDetailRowMouse({
    mouseEnabled: () => props.mouseEnabled,
    onMouseFocus: props.onMouseFocus,
    setDetailCursorIndex: props.setDetailCursorIndex,
    activate,
    inert: key => key === actionKey && actionDisabled(),
  });
  const cursored = (index: number) => index >= 0 && props.detailFocused() && props.detailCursorIndex() === index;
  const background = (key: string, index: number) =>
    cursored(index) ? t().backgroundElementActive : index >= 0 ? mouse.hoverBg(key) : undefined;
  return { cursored, mouseRow: mouse.mouseRow, background, clearHover: mouse.clearHover };
}

export type TabRows = ReturnType<typeof useTabRows>;

export function TabControlRow(props: {
  rows: TabRows;
  id: string;
  index: number;
  label: string;
  value?: string;
  status?: string;
  copied?: boolean;
  disabled?: boolean;
  mouseEnabled?: boolean;
  rowRef: (element: Renderable) => void;
}) {
  const t = useT();
  return (
    <box
      {...props.rows.mouseRow(props.id, () => props.index)}
      ref={props.rowRef}
      flexDirection="row"
      width="100%"
      backgroundColor={props.rows.background(props.id, props.index)}
    >
      <text
        selectable={!props.mouseEnabled}
        flexGrow={1}
        flexShrink={1}
        fg={props.disabled ? t().foregroundMuted : props.rows.cursored(props.index) ? t().accent : t().foreground}
        wrapMode="none"
        truncate
      >
        {props.label}
      </text>
      <Show when={props.status}>
        <text selectable={!props.mouseEnabled} flexShrink={0} fg={t().foregroundMuted} wrapMode="none">
          {props.status}
        </text>
      </Show>
      <Show when={props.value !== undefined}>
        <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={t().foreground}>
          {`[${props.value}]`}
        </text>
      </Show>
      <Show when={props.copied}>
        <CopiedBadge selectable={!props.mouseEnabled} />
      </Show>
    </box>
  );
}

export function highlightMatch(text: string, query: string, color: string): JSX.Element {
  const term = query.trim().toLowerCase();
  const at = term ? text.toLowerCase().indexOf(term) : -1;
  if (at < 0) return text;
  return [
    text.slice(0, at),
    <span style={{ fg: color }}>{text.slice(at, at + term.length)}</span>,
    text.slice(at + term.length),
  ];
}

export function useTabFilter(
  props: Readonly<TabControlsProps>,
  position: number | (() => number),
  hasData: () => boolean,
) {
  const at = () => (typeof position === "function" ? position() : position);
  const [query, setQuery] = createSignal("");
  const [editing, setEditing] = createSignal(false);
  let autoEditSuppressed = false;
  const stop = () => {
    autoEditSuppressed = props.detailCursorIndex() === at();
    setEditing(false);
  };
  const start = () => {
    autoEditSuppressed = false;
    props.onMouseFocus?.();
    props.setDetailCursorIndex(at());
    setEditing(true);
    props.navRef?.scrollToCursor?.();
  };
  const reset = () => {
    stop();
    setQuery("");
  };
  const suppressAutoEdit = () => {
    autoEditSuppressed = true;
  };
  const handleKey = (event: KeyEvent) => {
    if (!editing()) {
      if (query() && event.name === "escape") {
        event.preventDefault();
        event.stopPropagation();
        setQuery("");
        return true;
      }
      return false;
    }
    if (["escape", "return", "up", "down", "tab"].includes(event.name)) {
      event.preventDefault();
      event.stopPropagation();
      stop();
      if (event.name === "up" || (event.name === "tab" && event.shift)) props.setDetailCursorIndex(at() - 1);
      else if (event.name === "down" || event.name === "tab")
        props.setDetailCursorIndex(Math.min(at() + 1, (props.navRef?.itemCount ?? at() + 1) - 1));
    }
    return true;
  };
  createEffect(() => {
    if (!props.detailFocused() || props.detailCursorIndex() !== at() || !hasData()) {
      autoEditSuppressed = false;
      setEditing(false);
    } else if (!autoEditSuppressed) setEditing(true);
  });
  if (props.navRef) props.navRef.handleFilterKey = handleKey;
  onCleanup(() => {
    if (props.navRef?.handleFilterKey === handleKey) delete props.navRef.handleFilterKey;
  });
  return { query, setQuery, editing, start, stop, reset, suppressAutoEdit };
}

export function TabFilterRow(props: {
  filter: ReturnType<typeof useTabFilter>;
  selected: boolean;
  mouseEnabled?: boolean;
  rowRef?: (element: Renderable) => void;
  placeholder: string;
  children?: JSX.Element;
}) {
  const t = useT();
  const [hovered, setHovered] = createSignal(false);
  const background = () =>
    props.filter.editing() || props.selected || (props.mouseEnabled && hovered())
      ? t().backgroundElement
      : t().background;
  return (
    <box
      ref={props.rowRef}
      height={1}
      flexShrink={0}
      width="100%"
      flexDirection="row"
      backgroundColor={background()}
      onMouseOver={() => setHovered(true)}
      onMouseOut={() => setHovered(false)}
      onMouseDown={event => {
        if (!props.mouseEnabled || event.button !== MouseButton.LEFT) return;
        event.stopPropagation();
        if (!props.filter.editing()) {
          event.preventDefault();
          props.filter.start();
        }
      }}
    >
      <input
        focused={props.filter.editing() && props.mouseEnabled !== false}
        flexGrow={1}
        flexShrink={1}
        value={props.filter.query()}
        onInput={value => {
          if (props.filter.editing()) props.filter.setQuery(value);
        }}
        onMouseDown={event => {
          if (!props.mouseEnabled || event.button !== MouseButton.LEFT) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        placeholder={props.placeholder}
        textColor={t().foreground}
        focusedTextColor={t().foreground}
        placeholderColor={t().foregroundMuted}
        cursorColor={t().accent}
        backgroundColor={background()}
        focusedBackgroundColor={t().backgroundElement}
      />
      {props.children}
    </box>
  );
}
