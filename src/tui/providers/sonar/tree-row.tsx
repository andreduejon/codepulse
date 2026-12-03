/**
 * One row of a Sonar tab's tree: its branches in the border color, its marker, its label (cut with `…` when it doesn't
 * fit) and what stands on its right; the cursor's row in the accent, as the other tabs' trees.
 */
import type { Renderable } from "@opentui/core";
import type { JSX } from "solid-js";
import { Show } from "solid-js";
import { useT } from "../../hooks/use-t";
import { ScrollingLabel } from "../shared/detail-rows";
import type { TabRows } from "../shared/tab-controls";
import { type TreeRow, treeMarker } from "./tree";

export function SonarTreeRow(
  props: Readonly<{
    rows: TabRows;
    row: TreeRow<unknown>;
    index: number;
    rowRef: (element: Renderable) => void;
    mouseEnabled?: boolean;
    label: string;
    /** The label's color when not under the cursor. */
    labelColor?: string;
    /** Muted after the label, cut first when the row is short (a file's folder). */
    tail?: string;
    /** Before the label, after the marker (a severity's triangle). */
    lead?: JSX.Element;
    right?: JSX.Element;
  }>,
) {
  const t = useT();
  const cursored = () => props.rows.cursored(props.index);
  const marker = () => treeMarker(props.row);
  return (
    <box
      {...props.rows.mouseRow(props.row.key, () => props.index)}
      ref={props.rowRef}
      flexDirection="row"
      width="100%"
      backgroundColor={props.rows.background(props.row.key, props.index)}
    >
      <Show when={props.row.prefix}>
        <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={t().border}>
          {props.row.prefix}
        </text>
      </Show>
      <Show when={marker()}>
        <text
          selectable={!props.mouseEnabled}
          flexShrink={0}
          wrapMode="none"
          fg={cursored() ? t().accent : t().foregroundMuted}
        >
          {marker()}
        </text>
      </Show>
      <Show when={props.lead}>{props.lead}</Show>
      {/* Cut with `…` when it doesn't fit, scrolled on the cursor's row, whole under the mouse. */}
      <ScrollingLabel
        selectable={!props.mouseEnabled}
        text={props.label}
        active={cursored()}
        fg={cursored() ? t().accent : (props.labelColor ?? t().foreground)}
        tail={props.tail}
        tailFg={t().foregroundMuted}
      />
      <Show when={props.right}>{props.right}</Show>
    </box>
  );
}
