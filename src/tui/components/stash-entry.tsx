import { MouseButton, type Renderable } from "@opentui/core";
import { createSignal, For, Show } from "solid-js";
import type { Commit } from "../../core/git/types";
import { useT } from "../hooks/use-t";
import { ScrollingLabel } from "../providers/shared/detail-rows";
import type { FileTreeRow } from "../utils/file-tree";
import { ENTRY_PADDING_LEFT } from "./detail-types";
import { FileTreeEntry } from "./file-tree-entry";
import { TotalLinesChangedRow } from "./total-lines-changed-row";

export interface StashFileRowData {
  row: FileTreeRow;
  cursored: boolean;
  collapsed: boolean;
  highlightBg: string | undefined;
  scrolledName: string | null;
  itemIndex?: number;
  ref?: (el: Renderable) => void;
}

export interface StashEntryProps {
  mouseEnabled?: boolean;
  headerItemIndex?: number;
  onActivate?: (index: number) => void;
  stash: Commit;
  showSpacer: boolean;
  expanded: boolean;
  headerHighlightBg: string | undefined;
  scrolledHeaderText: string | null;
  fileRows: StashFileRowData[];
  fileCount: number | undefined;
  addColWidth: number;
  delColWidth: number;
  totalAdd: number;
  totalDel: number;
  headerRef?: (el: Renderable) => void;
}

export function StashEntry(props: Readonly<StashEntryProps>) {
  const t = useT();
  const [hovered, setHovered] = createSignal(false);

  const label = () => props.stash.refs[0]?.name ?? "stash";

  return (
    <>
      {/* Spacer between stash entries (not before the first one) */}
      <Show when={props.showSpacer}>
        <box height={1} />
      </Show>

      {/* Stash entry header — label + file count only */}
      <box
        ref={props.headerRef}
        backgroundColor={
          props.headerHighlightBg ?? (props.mouseEnabled && hovered() ? t().backgroundElement : undefined)
        }
        onMouseOver={() => {
          if (props.mouseEnabled) setHovered(true);
        }}
        onMouseOut={() => setHovered(false)}
        onMouseDown={event => {
          const index = props.headerItemIndex ?? -1;
          if (!props.mouseEnabled || event.button !== MouseButton.LEFT || index < 0 || !props.onActivate) return;
          event.preventDefault();
          event.stopPropagation();
          props.onActivate(index);
        }}
      >
        <text
          selectable={!props.mouseEnabled}
          fg={t().accent}
          wrapMode="none"
          truncate={props.scrolledHeaderText == null}
        >
          <strong>
            {props.expanded ? "▾" : "▸"} {props.scrolledHeaderText ?? label()}
            {props.fileCount != null ? ` (${props.fileCount})` : ""}
          </strong>
        </text>
      </box>

      {/* Expanded area: description + total lines changed + file tree */}
      <Show when={props.expanded}>
        {/* Stash description (subject line) */}
        <box flexDirection="row" paddingLeft={ENTRY_PADDING_LEFT}>
          <ScrollingLabel text={props.stash.subject} active={false} fg={t().foregroundMuted} />
        </box>
        <box height={1} />

        {/* Total lines changed (only after files are loaded) */}
        <Show when={props.totalAdd > 0 || props.totalDel > 0}>
          <TotalLinesChangedRow totalAdd={props.totalAdd} totalDel={props.totalDel} />
        </Show>

        <For each={props.fileRows}>
          {fileRowData => (
            <FileTreeEntry
              mouseEnabled={props.mouseEnabled}
              itemIndex={fileRowData.itemIndex}
              onActivate={props.onActivate}
              ref={fileRowData.ref}
              row={fileRowData.row}
              cursored={fileRowData.cursored}
              collapsed={fileRowData.collapsed}
              highlightBg={fileRowData.highlightBg}
              scrolledName={fileRowData.scrolledName}
              addColWidth={props.addColWidth}
              delColWidth={props.delColWidth}
            />
          )}
        </For>
      </Show>
    </>
  );
}
