import type { Renderable } from "@opentui/core";
import {
  type Accessor,
  createContext,
  createEffect,
  createSignal,
  type JSX,
  on,
  onCleanup,
  useContext,
} from "solid-js";
import { useKeyWatch } from "../keyboard/dispatcher";
import { cellWidth } from "../utils/terminal-text";
import { BadgeTooltip, type TipBadge, type TitledBadge, TitledBadgeTooltip } from "./badge-tooltip";
import { anchorOf, type MarkedPart, newTooltipClock, TextTooltip, type TooltipAnchor } from "./tooltip";

export type { MarkedPart } from "./tooltip";
export type HoverTipContent = (
  | { text: string; marked?: MarkedPart }
  | { badges: readonly TipBadge[]; room?: number; above?: boolean }
  | { titled: readonly TitledBadge[] }
) & {
  hint?: string;
  end?: number;
};

interface HoverTip {
  anchor: TooltipAnchor;
  content: HoverTipContent;
  target: Renderable;
  onClose?: () => void;
}

const HoverTipContext = createContext<(tip: HoverTip | null) => void>();

export function HoverTipHost(props: Readonly<{ layer?: Accessor<unknown>; children: JSX.Element }>) {
  const [tip, setShown] = createSignal<HoverTip | null>(null);
  const clock = newTooltipClock();
  /** The open one, outside the signal: closing it must not wait for, or be undone by, a reactive flush. */
  let open: HoverTip | null = null;
  const closeOnDestroy = () => setTip(null);
  const setTip = (next: HoverTip | null) => {
    const previous = open;
    if (previous && previous !== next) {
      previous.target.off("destroyed", closeOnDestroy);
      open = null;
      previous.onClose?.();
    }
    if (next && next !== previous) next.target.on("destroyed", closeOnDestroy);
    open = next;
    setShown(next);
  };
  onCleanup(() => setTip(null));
  const close = () => setTip(null);
  // A key moves what was under the mouse (the cursor, the rows), or opens something over it: the tooltip ends. The
  // next thing the mouse comes onto opens one again.
  useKeyWatch(() => setTip(null));
  createEffect(
    on(
      () => props.layer?.(),
      () => setTip(null),
      { defer: true },
    ),
  );
  const shown = tip;
  const text = () => {
    const content = shown()?.content;
    return content && "text" in content ? content.text : null;
  };
  const marked = () => {
    const content = shown()?.content;
    return content && "text" in content ? content.marked : undefined;
  };
  const badges = () => {
    const current = shown();
    return current && "badges" in current.content
      ? {
          anchor: current.anchor,
          badges: current.content.badges,
          room: current.content.room,
          hint: current.content.hint,
          above: current.content.above,
        }
      : null;
  };
  const hint = () => shown()?.content.hint;
  const titled = () => {
    const content = shown()?.content;
    return content && "titled" in content ? content.titled : null;
  };
  // All stay mounted, each with an anchor only when it's its turn: moving from one thing to the next opens the next
  // one's at once, as along a row of badges.
  return (
    <HoverTipContext.Provider value={setTip}>
      {props.children}
      <TextTooltip
        anchor={text() === null ? null : (shown()?.anchor ?? null)}
        text={text() ?? ""}
        marked={marked()}
        hint={hint()}
        clock={clock}
        onResize={close}
      />
      <BadgeTooltip tip={badges()} clock={clock} onResize={close} />
      <TitledBadgeTooltip
        anchor={titled() === null ? null : (shown()?.anchor ?? null)}
        tips={titled()}
        hint={hint()}
        clock={clock}
        onResize={close}
      />
    </HoverTipContext.Provider>
  );
}

export function useHoverTip(): (
  target: Renderable | null,
  content?: HoverTipContent | null,
  onClose?: () => void,
) => void {
  const setTip = useContext(HoverTipContext);
  return (target, content, onClose) => {
    setTip?.(
      target && content
        ? {
            anchor: { ...anchorOf(target), ...(content.end === undefined ? {} : { end: content.end }) },
            content,
            target,
            onClose,
          }
        : null,
    );
  };
}

export function useCutTip(): { over: (target: Renderable | null, text: string) => void; out: () => void } {
  const hoverTip = useHoverTip();
  return {
    over: (target, text) => hoverTip(target, target && cellWidth(text) > target.width ? { text } : null),
    out: () => hoverTip(null),
  };
}

export function useBadgeTip(): (
  badges: () => readonly TipBadge[],
  room?: () => number,
  hint?: () => string | null,
  above?: () => boolean,
  end?: () => number | undefined,
) => (target: Renderable | null) => void {
  const hoverTip = useHoverTip();
  return (badges, room, hint, above, end) => target => {
    const said = hint?.();
    const edge = end?.();
    hoverTip(
      target,
      target
        ? {
            badges: badges(),
            ...(room ? { room: room() } : {}),
            ...(said ? { hint: said } : {}),
            ...(above?.() ? { above: true } : {}),
            ...(edge === undefined ? {} : { end: edge }),
          }
        : null,
    );
  };
}

export function useHintTip(): (
  hint: () => string | null,
  end?: () => number | undefined,
) => (target: Renderable | null) => void {
  const hoverTip = useHoverTip();
  return (hint, end) => target => {
    const said = target ? hint() : null;
    const edge = end?.();
    hoverTip(target, said ? { text: "", hint: said, ...(edge === undefined ? {} : { end: edge }) } : null);
  };
}
