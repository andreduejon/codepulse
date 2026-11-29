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
import { cellWidth } from "../utils/terminal-text";
import { BadgeTooltip, type TipBadge, type TitledBadge, TitledBadgeTooltip } from "./badge-tooltip";
import { anchorOf, TextTooltip, type TooltipAnchor } from "./tooltip";

/** What a hovered thing explains: a line of text (wrapped), badges in their colors, or badges and what they stand for. */
export type HoverTipContent =
  | { text: string }
  | { badges: readonly TipBadge[]; room?: number }
  | { titled: readonly TitledBadge[] };

interface HoverTip {
  anchor: TooltipAnchor;
  content: HoverTipContent;
}

const HoverTipContext = createContext<(tip: HoverTip | null) => void>();

/**
 * One tooltip for everything below it that explains itself under the mouse (a date, a count, a cut name): a row
 * carries no tooltip of its own, only a handler, so a graph of thousands of rows costs none. A dialog opening or
 * closing (`layer` changing) closes it: what was under the mouse is covered, or back. A dialog's own rows use it too.
 */
export function HoverTipHost(props: Readonly<{ layer?: Accessor<unknown>; children: JSX.Element }>) {
  const [tip, setTip] = createSignal<HoverTip | null>(null);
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
  const badges = () => {
    const current = shown();
    return current && "badges" in current.content
      ? { anchor: current.anchor, badges: current.content.badges, room: current.content.room }
      : null;
  };
  const titled = () => {
    const content = shown()?.content;
    return content && "titled" in content ? content.titled : null;
  };
  // All stay mounted, each with an anchor only when it's its turn: moving from one thing to the next opens the next
  // one's at once, as along a row of badges.
  return (
    <HoverTipContext.Provider value={setTip}>
      {props.children}
      <TextTooltip anchor={text() === null ? null : (shown()?.anchor ?? null)} text={text() ?? ""} />
      <BadgeTooltip tip={badges()} />
      <TitledBadgeTooltip anchor={titled() === null ? null : (shown()?.anchor ?? null)} tips={titled()} />
    </HoverTipContext.Provider>
  );
}

/**
 * A hover handler for the nearest `HoverTipHost`: `hover(event.target, content)` in `onMouseOver` (content null:
 * nothing to explain there now), `hover(null)` in `onMouseOut`. Plain handlers, not a spread of them: a spread on an
 * element is a computation of its own, and every graph row would carry it. A component that goes while hovered (a row
 * scrolled away) takes its tooltip along. Without a host it does nothing.
 */
export function useHoverTip(): (target: Renderable | null, content?: HoverTipContent | null) => void {
  const setTip = useContext(HoverTipContext);
  let hovered = false;
  onCleanup(() => {
    if (hovered) setTip?.(null);
  });
  return (target, content) => {
    hovered = target !== null && !!content;
    setTip?.(target && content ? { anchor: anchorOf(target), content } : null);
  };
}

/**
 * A text's whole content in the tooltip while it is cut, wider than its renderable: `over` as the mouse comes onto it,
 * with that content (nothing when it fits), `out` as the mouse leaves.
 */
export function useCutTip(): { over: (target: Renderable | null, text: string) => void; out: () => void } {
  const hoverTip = useHoverTip();
  return {
    over: (target, text) => hoverTip(target, target && cellWidth(text) > target.width ? { text } : null),
    out: () => hoverTip(null),
  };
}

/**
 * The badges a hovered badge stands for (a `+N`'s hidden ones, or a cut badge itself, whole), in the app's tooltip:
 * `hover(badges)` is a badge's `onHover`; `room` sets how wide a line of them may be (60 columns by default).
 */
export function useBadgeTip(): (
  badges: () => readonly TipBadge[],
  room?: () => number,
) => (target: Renderable | null) => void {
  const hoverTip = useHoverTip();
  return (badges, room) => target =>
    hoverTip(target, target ? { badges: badges(), ...(room ? { room: room() } : {}) } : null);
}
