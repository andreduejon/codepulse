import { MouseButton, type MouseEvent, type Renderable } from "@opentui/core";
import { createSignal, Show } from "solid-js";
import { useT } from "../hooks/use-t";
import type { FileTreeRow } from "../utils/file-tree";
import { useCutTip } from "./hover-tip";

interface FileTreeEntryProps {
  row: FileTreeRow;
  cursored: boolean;
  collapsed: boolean;
  highlightBg: string | undefined;
  scrolledName: string | null;
  addColWidth: number;
  delColWidth: number;
  /**
   * When true, the additions/deletions stat columns are hidden.
   * Used by uncommitted-detail's "untracked" tab where stats are unavailable.
   */
  hideStats?: boolean;
  mouseEnabled?: boolean;
  itemIndex?: number;
  onActivate?: (itemIndex: number) => void;
  ref?: (el: Renderable) => void;
}

export function FileTreeEntry(props: FileTreeEntryProps) {
  const t = useT();
  const cutTip = useCutTip();
  const [hovered, setHovered] = createSignal(false);

  return (
    <box
      ref={props.ref}
      flexDirection="row"
      width="100%"
      backgroundColor={props.highlightBg ?? (props.mouseEnabled && hovered() ? t().backgroundElement : undefined)}
      onMouseOver={() => {
        if (props.mouseEnabled) setHovered(true);
      }}
      onMouseOut={() => setHovered(false)}
      onMouseDown={event => {
        const index = props.itemIndex ?? -1;
        if (!props.mouseEnabled || event.button !== MouseButton.LEFT || index < 0 || !props.onActivate) return;
        event.preventDefault();
        event.stopPropagation();
        props.onActivate(index);
      }}
    >
      {/* Tree connector prefix */}
      <box flexShrink={0}>
        <text selectable={!props.mouseEnabled} fg={t().border} wrapMode="none">
          {props.row.prefix}
          {props.row.connector}
        </text>
      </box>

      {/* Collapse/expand indicator for directories */}
      <Show when={props.row.isDir}>
        <box flexShrink={0}>
          <text selectable={!props.mouseEnabled} fg={props.cursored ? t().accent : t().foregroundMuted} wrapMode="none">
            {props.collapsed ? "▸ " : "▾ "}
          </text>
        </box>
      </Show>

      {/* File/directory name (with banner scroll when cursored + overflow) */}
      <box flexGrow={1}>
        <text
          selectable={!props.mouseEnabled}
          fg={
            props.row.isDir
              ? props.cursored
                ? t().accent
                : t().foreground
              : props.cursored
                ? t().accent
                : t().foreground
          }
          wrapMode="none"
          truncate={props.scrolledName == null}
          onMouseOver={(event: MouseEvent) => cutTip.over(event.target, props.row.name)}
          onMouseOut={() => cutTip.out()}
        >
          {props.scrolledName ?? props.row.name}
        </text>
      </box>

      {/* Status letter (always shown when file is present) */}
      <Show when={props.row.file}>
        <box flexShrink={0} paddingLeft={1}>
          <text selectable={!props.mouseEnabled} fg={t().foregroundMuted} wrapMode="none">
            {props.row.file?.status}
          </text>
        </box>
      </Show>

      {/* Addition / deletion stats (hidden when hideStats=true, e.g. untracked files) */}
      <Show when={props.row.file && !props.hideStats}>
        <box flexShrink={0} paddingLeft={1}>
          <text selectable={!props.mouseEnabled} fg={t().diffAdded} wrapMode="none">
            {`+${props.row.file?.additions}`.padStart(props.addColWidth)}
          </text>
        </box>
        <box flexShrink={0} paddingLeft={1}>
          <text selectable={!props.mouseEnabled} fg={t().diffRemoved} wrapMode="none">
            {`-${props.row.file?.deletions}`.padStart(props.delColWidth)}
          </text>
        </box>
      </Show>
    </box>
  );
}
