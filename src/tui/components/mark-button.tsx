import { MouseButton, type MouseEvent, type Renderable } from "@opentui/core";
import { createSignal } from "solid-js";
import { useT } from "../hooks/use-t";

/**
 * A one-character button, a banner's `✕` or the basic layout's command bar `▴`: muted, brighter under the mouse, two
 * spaces before it. A left click (while the mouse is on) runs `onClick` and goes no further. `onHover` hands its
 * renderable over as the mouse comes, and null as it goes, for a tooltip.
 */
export default function MarkButton(
  props: Readonly<{
    mark: string;
    onClick: () => void;
    mouseEnabled?: () => boolean | undefined;
    onHover?: (target: Renderable | null) => void;
  }>,
) {
  const t = useT();
  const [hovered, setHovered] = createSignal(false);
  return (
    <box
      flexShrink={0}
      onMouseOver={(event: MouseEvent) => {
        setHovered(true);
        props.onHover?.(event.target);
      }}
      onMouseOut={() => {
        setHovered(false);
        props.onHover?.(null);
      }}
      onMouseDown={(event: MouseEvent) => {
        if (props.mouseEnabled?.() === false || event.button !== MouseButton.LEFT) return;
        event.preventDefault();
        event.stopPropagation();
        props.onClick();
      }}
    >
      <text selectable={false} wrapMode="none" fg={hovered() ? t().foreground : t().foregroundMuted}>
        {`  ${props.mark}`}
      </text>
    </box>
  );
}
