import { MouseButton, type MouseEvent, type Renderable } from "@opentui/core";
import { createSignal } from "solid-js";
import { getColorForColumn } from "../graph/render";
import { useT } from "../hooks/use-t";
import { hoverFill } from "../utils/hover-fill";
import { truncateName } from "../utils/truncate";

export default function Badge(
  props: Readonly<{
    name: string;
    colorIndex?: number;
    color?: string;
    dimmed?: boolean;
    fg?: string;
    maxLength?: number;
    visibleWidth?: number;
    bannerOffset?: number;
    noShrink?: boolean;
    mouseEnabled?: () => boolean | undefined;
    onClick?: () => void;
    opens?: boolean;
    onHover?: (target: Renderable | null) => void;
    lightens?: boolean;
  }>,
) {
  const t = useT();
  const [hovered, setHovered] = createSignal(false);
  const mouseOn = () => props.mouseEnabled?.() !== false;
  const interactive = () => !!props.onClick || !!props.onHover;
  const hot = () => (!!props.onClick || !!props.opens) && hovered() && mouseOn();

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
      const off = props.bannerOffset ?? 0;
      return name.substring(off, off + w);
    }
    // Static end-truncation
    if (props.maxLength != null) return truncateName(name, props.maxLength);
    return name;
  };

  return (
    <text
      selectable={interactive() ? false : undefined}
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
        props.onClick
          ? (event: MouseEvent) => {
              if (event.button !== MouseButton.LEFT || !mouseOn()) return;
              event.preventDefault();
              props.onClick?.();
            }
          : undefined
      }
    >
      {` ${displayName()} `}
    </text>
  );
}
