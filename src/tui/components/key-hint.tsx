import { MouseButton } from "@opentui/core";
import { createEffect, createSignal, For, type JSX, onCleanup, Show } from "solid-js";
import { useT } from "../hooks/use-t";

export interface KeyHintItem {
  key: JSX.Element | string;
  desc: JSX.Element | string;
  onClick?: () => void;
  disabled?: boolean;
}

const SPINNER_FRAMES = ["⣾", "⣽", "⣻", "⢿", "⡿", "⣟", "⣯", "⣷"];
const SPINNER_FRAME_MS = 120;

export function useSpinner(active: () => boolean): () => string {
  const [frame, setFrame] = createSignal(0);
  createEffect(() => {
    if (!active()) return;
    setFrame(0);
    const timer = setInterval(() => setFrame(f => (f + 1) % SPINNER_FRAMES.length), SPINNER_FRAME_MS);
    onCleanup(() => clearInterval(timer));
  });
  return () => (active() ? SPINNER_FRAMES[frame()] : " ");
}

/**
 * A keybind hint strip: bold key label followed by a muted description.
 * Used in footers and title bars across the app.
 *
 * The `desc` prop should include its own leading/trailing spaces for spacing,
 * e.g. desc=" confirm  " or desc=" help".
 */
export function KeyHint(props: Readonly<KeyHintItem>) {
  const t = useT();
  const [hovered, setHovered] = createSignal(false);
  return (
    <Show
      when={props.onClick && !props.disabled}
      fallback={
        <>
          <text
            selectable={false}
            flexShrink={0}
            wrapMode="none"
            fg={props.disabled ? t().foregroundMuted : t().foreground}
          >
            {props.key}
          </text>
          <text selectable={false} flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
            {props.desc}
          </text>
        </>
      }
    >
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
          props.onClick?.();
        }}
      >
        <span style={{ fg: t().foreground }}>{props.key}</span>
        {props.desc}
      </text>
    </Show>
  );
}

export function KeyHintSeparator() {
  const t = useT();
  return (
    <text selectable={false} flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
      {" · "}
    </text>
  );
}

export function KeyHintList(props: Readonly<{ hints: readonly KeyHintItem[] }>) {
  return (
    <For each={props.hints}>
      {(hint, index) => (
        <>
          <Show when={index() > 0}>
            <KeyHintSeparator />
          </Show>
          <KeyHint key={hint.key} desc={hint.desc} disabled={hint.disabled} onClick={hint.onClick} />
        </>
      )}
    </For>
  );
}
