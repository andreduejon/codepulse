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

/**
 * What a hovered thing explains: a line of text (wrapped), badges in their colors, or badges and what they stand for;
 * `hint`, muted below, what a click on it opens (`click to open the Info tab`).
 */
export type { MarkedPart } from "./tooltip";
export type HoverTipContent = (
  | { text: string; marked?: MarkedPart }
  | { badges: readonly TipBadge[]; room?: number; above?: boolean }
  | { titled: readonly TitledBadge[] }
) & {
  hint?: string;
  /** The column it ends by (a card's right edge, so it stays on the card): the screen's edge without. */
  end?: number;
  /** The column it starts at (a graph node's, within a wider anchor): the anchor's own without. */
  start?: number;
};

interface HoverTip {
  anchor: TooltipAnchor;
  content: HoverTipContent;
  /** What it explains: when that goes (its row scrolled away, a chip folded into `+N`), the tooltip goes too. */
  target: Renderable;
  /** Undoes what came with it (the merge preview of a pull request's chip) as it closes, however it closes. */
  onClose?: () => void;
}

interface HoverTipHostApi {
  set: (tip: HoverTip | null) => void;
  /** Whether the open tooltip explains this: one a key closed is not, until something opens it again. */
  isOpenOn: (target: Renderable) => boolean;
}

const HoverTipContext = createContext<HoverTipHostApi>();

/**
 * One tooltip for everything below it that explains itself under the mouse (a date, a count, a cut name): a row
 * carries no tooltip of its own, only a handler, so a graph of thousands of rows costs none. A dialog opening or
 * closing (`layer` changing) closes it: what was under the mouse is covered, or back. So do a key, and what it explains going:
 * OpenTUI tells nothing that is gone the mouse left it. A dialog's own rows use it too.
 */
export function HoverTipHost(props: Readonly<{ layer?: Accessor<unknown>; children: JSX.Element }>) {
  const [tip, setShown] = createSignal<HoverTip | null>(null);
  /** One for its three tooltips: moving from one kind to another (a date, then badges) opens the next at once. */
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
  /** A resize moves what the tooltip points at: it closes, as on a key. */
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
    <HoverTipContext.Provider value={{ set: setTip, isOpenOn: target => open?.target === target }}>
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

/**
 * A hover handler for the nearest `HoverTipHost`: `hover(event.target, content)` in `onMouseOver` (content null:
 * nothing to explain there now), `hover(null)` in `onMouseOut`. `onClose` undoes what came with the tooltip (a merge
 * preview) when it closes, whatever closes it. Plain handlers, not a spread of them: a spread on an element is a
 * computation of its own, and every graph row would carry it. What it explains going (a row scrolled away) takes the
 * tooltip along. Without a host it does nothing.
 */
export function useHoverTip(): (
  target: Renderable | null,
  content?: HoverTipContent | null,
  onClose?: () => void,
) => void {
  const host = useContext(HoverTipContext);
  return (target, content, onClose) => {
    host?.set(
      target && content
        ? {
            anchor: {
              ...anchorOf(target),
              ...(content.end === undefined ? {} : { end: content.end }),
              ...(content.start === undefined ? {} : { x: content.start }),
            },
            content,
            target,
            onClose,
          }
        : null,
    );
  };
}

/** Whether the nearest `HoverTipHost`'s open tooltip explains `target`: false without a host. */
export function useHoverTipOpen(): (target: Renderable) => boolean {
  const host = useContext(HoverTipContext);
  return target => host?.isOpenOn(target) ?? false;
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

/** What a click on a badge does, alone in the app's tooltip (`click to switch to shop-web`); null says nothing. */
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
