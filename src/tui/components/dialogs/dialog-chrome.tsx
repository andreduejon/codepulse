import { MouseButton } from "@opentui/core";
import { createSignal, For, type JSX, Show } from "solid-js";
import { useT } from "../../hooks/use-t";
import { KeyHint } from "../key-hint";
import { TITLE_SEP } from "./title-utils";

export function getStandardDialogFrame(dimensions: Readonly<{ width: number; height: number }>) {
  return {
    width: Math.min(Math.max(72, Math.floor(dimensions.width * 0.9)), 160),
    height: Math.min(Math.max(10, Math.floor(dimensions.height * 0.85)), dimensions.height - 4),
  };
}

/**
 * The Menu's and Help's height: 70% of the screen, and at least 16 rows where the screen has them (its height less 4,
 * as the standard frame), so a small terminal (80x20) still lists more than a few rows.
 */
export function listDialogHeight(dimensions: Readonly<{ height: number }>): number {
  return Math.min(Math.max(Math.floor(dimensions.height * 0.7), 16), dimensions.height - 4);
}

/**
 * Full-screen semi-transparent overlay that centers or top-aligns children.
 * Shared by all dialog components.
 */
export function DialogOverlay(
  props: Readonly<{ children: JSX.Element; align?: "center" | "top"; topOffset?: number; visible?: boolean }>,
) {
  return (
    <box
      visible={props.visible ?? true}
      position="absolute"
      top={0}
      left={0}
      width="100%"
      height="100%"
      backgroundColor={"#000000CC"}
      alignItems="center"
      justifyContent={props.align === "top" ? "flex-start" : "center"}
      paddingTop={props.align === "top" ? (props.topOffset ?? 2) : 0}
    >
      {props.children}
    </box>
  );
}

/**
 * Shared title bar for dialogs: title on the left, "esc close" hint on the right,
 * followed by a 1-row spacer.
 *
 * When `title` is a string it renders as bold text (backward-compatible).
 * When `title` is JSX the caller controls styling (used by the diff dialog
 * for per-segment colors).
 */
export function DialogTitleBar(props: Readonly<{ title: string | JSX.Element; onClose?: () => void }>) {
  const t = useT();
  const [hovered, setHovered] = createSignal(false);
  return (
    <>
      <box flexDirection="row" width="100%" paddingX={4} flexShrink={0}>
        <text flexGrow={1} wrapMode="none">
          {typeof props.title === "string" ? (
            <strong>
              <span>{props.title}</span>
            </strong>
          ) : (
            props.title
          )}
        </text>
        <box width={1} flexShrink={0} />
        <Show when={props.onClose} fallback={<KeyHint key="esc" desc=" close" />}>
          <text
            selectable={false}
            flexShrink={0}
            wrapMode="none"
            fg={hovered() ? t().foreground : t().foregroundMuted}
            onMouseOver={() => setHovered(true)}
            onMouseOut={() => setHovered(false)}
            onMouseDown={event => {
              if (event.button !== MouseButton.LEFT) return;
              event.preventDefault();
              event.stopPropagation();
              props.onClose?.();
            }}
          >
            <span style={{ fg: t().foreground }}>esc</span>
            {" close"}
          </text>
        </Show>
      </box>
      <box height={1} flexShrink={0} />
    </>
  );
}

export interface DialogTitleSegment {
  text: string;
  emphasis?: boolean;
}

/** Shared segmented title: context first, primary identity bold. */
export function DialogTitle(props: Readonly<{ segments: DialogTitleSegment[] }>) {
  const segments = () => props.segments.filter(segment => segment.text.length > 0);
  return (
    <>
      {segments().map((segment, index) => (
        <>
          {index > 0 ? <span>{TITLE_SEP}</span> : null}
          {segment.emphasis ? (
            <strong>
              <span>{segment.text}</span>
            </strong>
          ) : (
            <span>{segment.text}</span>
          )}
        </>
      ))}
    </>
  );
}

export function DialogTabs<T extends string>(
  props: Readonly<{
    tabs: readonly { id: T; label: string }[];
    active: T;
    dialogWidth: number;
    onSelect: (id: T) => void;
  }>,
) {
  const t = useT();
  const [hovered, setHovered] = createSignal<T | null>(null);
  const innerWidth = () => props.dialogWidth - 10;
  const tabWidth = (idx: number) =>
    Math.floor(innerWidth() / props.tabs.length) + (idx < innerWidth() % props.tabs.length ? 1 : 0);
  return (
    <box flexDirection="row" width="100%" paddingX={4} flexShrink={0}>
      <For each={props.tabs}>
        {(tab, idx) => {
          const selected = () => props.active === tab.id;
          const lineColor = () => (selected() ? t().accent : hovered() === tab.id ? t().foreground : t().border);
          const textColor = () =>
            selected() ? t().accent : hovered() === tab.id ? t().foreground : t().foregroundMuted;
          return (
            <box
              width={tabWidth(idx())}
              flexShrink={0}
              flexGrow={1}
              flexDirection="column"
              onMouseOver={() => setHovered(() => tab.id)}
              onMouseOut={() => setHovered(null)}
              onMouseDown={event => {
                if (event.button !== MouseButton.LEFT) return;
                event.preventDefault();
                event.stopPropagation();
                props.onSelect(tab.id);
              }}
            >
              <box border={["top"]} borderStyle="single" borderColor={lineColor()} flexShrink={0} />
              <box flexDirection="row" justifyContent="center" flexShrink={0}>
                <text flexShrink={0} wrapMode="none" fg={textColor()}>
                  <strong>{tab.label}</strong>
                </text>
              </box>
              <box border={["top"]} borderStyle="single" borderColor={t().border} flexShrink={0} />
            </box>
          );
        }}
      </For>
    </box>
  );
}

/**
 * Shared footer for dialogs: right-aligned keybind hints after one empty row, like the one under the title bar.
 * The dialog's paddingY leaves one row below the hints, as it does above the title.
 * Wrap keybind hint pairs (key + description `<text>` elements) as children.
 */
/**
 * A change the settings file couldn't take (it holds for this session only): said at the footer's left, where the more
 * marker goes, short enough to fit beside the key hints.
 */
export const NOT_SAVED = "Not saved";

export function DialogFooter(props: Readonly<{ children: JSX.Element; left?: JSX.Element }>) {
  return (
    <>
      <box height={1} flexShrink={0} />
      <box flexDirection="row" width="100%" paddingX={4} flexShrink={0}>
        {props.left}
        <box flexGrow={1} />
        {props.children}
      </box>
    </>
  );
}
