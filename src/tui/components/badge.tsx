import { MouseButton, type MouseEvent, type Renderable } from "@opentui/core";
import { createSignal } from "solid-js";
import { getColorForColumn } from "../graph/render";
import { useT } from "../hooks/use-t";
import { onClick } from "../utils/click";
import { hoverFill } from "../utils/hover-fill";
import { scrolledCells } from "../utils/terminal-text";
import { truncateName } from "../utils/truncate";

/**
 * The app's badge: a name with a column of padding on both sides, filled in a color (a graph lane's, `colorIndex`, or
 * `color`) or muted (`dimmed`) on the raised background.
 *
 * Two truncations (mutually exclusive):
 * - `maxLength`: static end-truncation via `truncateName()`, ending in `…`.
 * - `visibleWidth` + `bannerOffset`: a sliding window, for the cursored item that scrolls a long name.
 *
 * With the mouse: a muted badge that can be clicked (`onClick`) brightens under it; one that opens something (`opens`: a
 * graph row's badge, on a click the row handles) also when it is in a colour, 20% lighter (`hoverFill`). A
 * colored one that can be clicked is the selected one (a view, a project): a click on it changes nothing, so it stays.
 * A click takes the left button only while the mouse is on (`mouseEnabled`, off behind a dialog). `onHover` hands its renderable over as it comes
 * under the mouse (null as it leaves): a tooltip's anchor.
 */
export default function Badge(
  props: Readonly<{
    name: string;
    /** Graph column color index — used with `getColorForColumn`. Ignored if `color` is set. */
    colorIndex?: number;
    /** Direct resolved color string — skips `getColorForColumn` lookup (e.g. graph lane color). */
    color?: string;
    /** Muted on the raised background: unselected, or receding. */
    dimmed?: boolean;
    /** The text's color, over the others (a provider's own on its fill, the selected mode's accent). */
    fg?: string;
    /** Static end-truncation: cap name at N columns with `…`. */
    maxLength?: number;
    /** Banner-scroll truncation: visible window width in chars. */
    visibleWidth?: number;
    /** Banner-scroll offset (chars from the start of name). */
    bannerOffset?: number;
    /** When true, the badge refuses to shrink (use in flex rows). */
    noShrink?: boolean;
    /** Off behind a dialog: no hover, no click. */
    mouseEnabled?: () => boolean | undefined;
    /** A left click, as the mouse is let go and not after a drag; without it (or `opens`), the mouse doesn't brighten it. */
    onClick?: () => void;
    /** A left press, for a row that acts as the mouse is let go itself (the graph's): what it would open. */
    onPress?: () => void;
    /** A click on it opens something (the graph row handles it): the mouse shows it as on a clickable one. */
    opens?: boolean;
    /** The mouse came onto the badge (its renderable) or left it (null). */
    onHover?: (target: Renderable | null) => void;
    /** A muted badge in the foreground that can be clicked (an arrow): its fill lightens under the mouse instead. */
    lightens?: boolean;
  }>,
) {
  const t = useT();
  const [hovered, setHovered] = createSignal(false);
  const mouseOn = () => props.mouseEnabled?.() !== false;
  const interactive = () => !!props.onClick || !!props.onPress || !!props.onHover;
  /** Under the mouse and it does something there. */
  const hot = () => (!!props.onClick || !!props.onPress || !!props.opens) && hovered() && mouseOn();

  const fill = () => props.color ?? getColorForColumn(props.colorIndex ?? 0, t().graphColors);
  const bgColor = () => {
    if (props.dimmed)
      return props.lightens && hot() ? hoverFill(t().backgroundElementActive, t()) : t().backgroundElementActive;
    return props.opens && hot() ? hoverFill(fill(), t()) : fill();
  };

  const fgColor = () => {
    if (props.fg) return props.fg;
    if (!props.dimmed) return t().background;
    return hot() ? t().foreground : t().foregroundMuted;
  };

  const displayName = () => {
    const name = props.name;
    // Banner scroll takes priority over static truncation
    const w = props.visibleWidth;
    if (w != null) {
      if (name.length <= w) return name;
      return scrolledCells(name, props.bannerOffset ?? 0, w);
    }
    // Static end-truncation
    if (props.maxLength != null) return truncateName(name, props.maxLength);
    return name;
  };

  return (
    <text
      // A clickable badge's text can be dragged over to copy it (its click waits for the release); the graph's leaves
      // the mouse to its row.
      selectable={interactive() && !props.onClick ? false : undefined}
      flexShrink={props.noShrink ? 0 : undefined}
      wrapMode="none"
      fg={fgColor()}
      bg={bgColor()}
      // Only a badge that uses the mouse handles it: a ref badge in a graph row leaves it to the row.
      onMouseOver={
        interactive()
          ? (event: MouseEvent) => {
              setHovered(true);
              props.onHover?.(event.target);
            }
          : undefined
      }
      onMouseOut={
        interactive()
          ? () => {
              setHovered(false);
              props.onHover?.(null);
            }
          : undefined
      }
      onMouseDown={
        props.onPress
          ? (event: MouseEvent) => {
              if (event.button !== MouseButton.LEFT || !mouseOn()) return;
              event.preventDefault();
              props.onPress?.();
            }
          : undefined
      }
      // As the mouse is let go, and not after a drag over it: that copies its text. Its tooltip said what a click does,
      // now done: it closes (the mouse coming onto it again says what a click does then).
      {...(props.onClick
        ? onClick(() => {
            if (!mouseOn()) return;
            props.onClick?.();
            props.onHover?.(null);
          })
        : {})}
    >
      {` ${displayName()} `}
    </text>
  );
}
