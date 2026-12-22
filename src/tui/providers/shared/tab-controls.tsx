/**
 * The controls a provider's detail tab can have above its tree, as Snyk's and Sonar's tabs show them: rows a click
 * selects and activates, a one-line control (an action such as `Copy as JSON`, or a `[value]` switch such as Group by),
 * and a filter row that starts editing when the cursor lands on it.
 */
import { type KeyEvent, MouseButton, type Renderable } from "@opentui/core";
import { createEffect, createSignal, type JSX, onCleanup, Show } from "solid-js";
import { CopiedBadge } from "../../components/copied-badge";
import { ScrollingLabel } from "../../components/scrolling-label";
import { useT } from "../../hooks/use-t";
import type { DetailNavRef } from "../../types/detail-nav-ref";
import { onClick } from "../../utils/click";
import { useDetailRowMouse } from "./detail-rows";

/** What the controls read from their tab. */
export interface TabControlsProps {
  mouseEnabled?: boolean;
  onMouseFocus?: () => void;
  /** The tab's action row (Scan, Reload) is busy: it ignores clicks. */
  loading?: boolean;
  /** The provider can't work: the action row is muted and ignores clicks. */
  unavailable?: boolean;
  navRef?: DetailNavRef;
  detailCursorIndex: () => number;
  detailFocused: () => boolean;
  setDetailCursorIndex: (idx: number) => void;
}

/**
 * Cursor, hover and left-click handling shared by a tab's rows. A click selects the row and activates it; rows outside
 * the cursor order (index < 0) are inert and never highlighted, and the action row (`actionKey`: Scan, Reload) ignores
 * clicks while it is busy or the provider can't work.
 */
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

/** One-line control: Scan/Rescan, Copy as JSON, or a `[value]` switch such as Group by. */
export function TabControlRow(props: {
  rows: TabRows;
  id: string;
  index: number;
  label: string;
  /** Switches: the current option, shown as `[value]`. */
  value?: string;
  /** Muted status after the label, e.g. `scanning…`. */
  status?: string;
  copied?: boolean;
  /** Muted, like a provider's disabled Reload row. */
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
      <ScrollingLabel
        text={props.label}
        active={false}
        fg={props.disabled ? t().foregroundMuted : props.rows.cursored(props.index) ? t().accent : t().foreground}
      />
      <Show when={props.status}>
        <text flexShrink={0} fg={t().foregroundMuted} wrapMode="none">
          {props.status}
        </text>
      </Show>
      <Show when={props.value !== undefined}>
        <text flexShrink={0} wrapMode="none" fg={t().foreground}>
          {`[${props.value}]`}
        </text>
      </Show>
      <Show when={props.copied}>
        <CopiedBadge />
      </Show>
    </box>
  );
}

/** Filter hits: the first case-insensitive occurrence of `query` in `text`, in `color`; else plain text. */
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

/**
 * A tab's filter: `position` is the filter row's place in the cursor order (it moves when the action row leaves it), and
 * it edits only while the tab has something to filter (`hasData`).
 */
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
  /** Restoring the cursor onto the filter row must not start editing (Left/Right would move the caret). */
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
  // Editing starts as the mouse is let go, so a drag over the placeholder copies it; once editing, the press is the
  // input's (its caret).
  const click = onClick(
    () => {
      if (props.mouseEnabled && !props.filter.editing()) props.filter.start();
    },
    { stop: true },
  );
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
        if (props.filter.editing()) event.stopPropagation();
        else click.onMouseDown(event);
      }}
      onMouseDrag={click.onMouseDrag}
      onMouseUp={click.onMouseUp}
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
