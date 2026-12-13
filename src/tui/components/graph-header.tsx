/** The graph's column headers, as wide as the rows below them (the geometry both ask). */
import { MouseButton, type MouseEvent } from "@opentui/core";
import { createSignal, Show } from "solid-js";
import { AUTHOR_COL_WIDTH, DATE_COL_WIDTH, HASH_COL_WIDTH, hasGraphColumns } from "../constants";
import { useAppState } from "../context/state";
import { useT } from "../hooks/use-t";
import { useTerminalDimensions } from "../hooks/use-terminal-dimensions";
import { truncateCells } from "../utils/terminal-text";
import { cutTo, FitText } from "./fit-text";
import { useGraphGeometry } from "./graph-geometry";

/**
 * The graph's column headers. A left click on them focuses the graph, as a click on a row does (and as a click on the
 * details' tabs focuses the details).
 */
export function ColumnHeader(props: Readonly<{ mouseEnabled?: () => boolean; onFocus?: () => void }> = {}) {
  const t = useT();
  const { state } = useAppState();
  const [hovered, setHovered] = createSignal(false);
  /** As the details' tabs: the accent with the focus, the text color under the mouse, else muted. */
  const color = () =>
    !state.detailFocused()
      ? t().accent
      : hovered() && props.mouseEnabled?.() !== false
        ? t().foreground
        : t().foregroundMuted;
  /** Provider columns grow to fit their widest chips (within budget); header, row and subject width share these. */
  const { graphWidth, columnWidths, providerColumns } = useGraphGeometry();
  const dimensions = useTerminalDimensions();

  return (
    <box
      flexDirection="column"
      width="100%"
      flexShrink={0}
      onMouseOver={() => setHovered(true)}
      onMouseOut={() => setHovered(false)}
      onMouseDown={(event: MouseEvent) => {
        if (event.button !== MouseButton.LEFT || props.mouseEnabled?.() === false) return;
        event.preventDefault();
        props.onFocus?.();
      }}
    >
      <box flexDirection="row" width="100%" border={["top"]} borderStyle="single" borderColor={color()}>
        {/* Graph header */}
        <text flexShrink={0} width={graphWidth()} wrapMode="none" fg={color()}>
          <strong>{"Graph "}</strong>
        </text>
        {/* Commit hash */}
        <box flexShrink={0} width={HASH_COL_WIDTH} paddingLeft={1}>
          <text wrapMode="none" fg={color()}>
            <strong>{truncateCells("Commit", HASH_COL_WIDTH - 1)}</strong>
          </text>
        </box>
        {/* Description (commit message + refs) — box wrapper matches data row structure */}
        <box flexDirection="row" flexGrow={1} flexShrink={1} paddingLeft={1} paddingRight={2}>
          <FitText fg={color()}>{width => <strong>{cutTo("Description", width)}</strong>}</FitText>
        </box>
        {/* Author / Date columns — swapped for provider headers when in provider view, none below 90 columns */}
        <Show when={hasGraphColumns(dimensions().width)}>
          <Show
            when={providerColumns()}
            keyed
            fallback={
              <>
                {/* Author */}
                <box flexShrink={0} width={AUTHOR_COL_WIDTH} paddingRight={2}>
                  <text wrapMode="none" fg={color()}>
                    <strong>{truncateCells("Author", AUTHOR_COL_WIDTH - 2)}</strong>
                  </text>
                </box>
                {/* Date */}
                <box flexShrink={0} width={DATE_COL_WIDTH}>
                  <text wrapMode="none" fg={color()}>
                    <strong>{truncateCells("Date", DATE_COL_WIDTH)}</strong>
                  </text>
                </box>
              </>
            }
          >
            {columns => <columns.Headers {...columnWidths()} color={color()} />}
          </Show>
        </Show>
      </box>
      {/* Muted separator below headers */}
      <box width="100%" border={["top"]} borderStyle="single" borderColor={t().border} />
    </box>
  );
}

// StyledText must be assigned via ref so Solid's reconciler doesn't stringify it.
