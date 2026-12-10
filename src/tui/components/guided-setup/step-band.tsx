import { MouseButton, type MouseEvent, type Renderable } from "@opentui/core";
import { createMemo, createSignal, For, Show } from "solid-js";
import { useT } from "../../hooks/use-t";
import { useBadgeTip, useHintTip } from "../hover-tip";
import {
  type BadgePiece,
  type BandPosition,
  badgeParts,
  bandLayout,
  bandOverflows,
  bandPieces,
  bandPosition,
  bandWidth,
  hiddenSteps,
} from "./band";
import { ARROW_WIDTH, CARD_TIP_ROOM, FIXED_STEPS, type StepInfo, sliceParts } from "./model";

export interface StepBandProps {
  steps: readonly StepInfo[];
  /** The current step's id. */
  step: string;
  /** A provider's step still needs something: its badge has a ✗. */
  missing: (info: StepInfo) => boolean;
  /** An arrow clicked: the previous or next step, as ←/→. */
  onMove: (direction: -1 | 1) => void;
  /** A badge clicked: its step. */
  onGo: (id: string) => void;
  /** The card's right edge: the band's tooltips end by it. */
  cardEnd: () => number | undefined;
}

/**
 * The steps in one line, as the Menu's tabs: muted, lighter under the mouse, the current one in the accent, a provider's
 * ✗ in red. When they need more room, an arrow at each end, the badges between them cut at the edges.
 */
export function StepBand(props: Readonly<StepBandProps>) {
  const t = useT();
  const badgeTip = useBadgeTip();
  const hintTip = useHintTip();
  const [hoveredStep, setHoveredStep] = createSignal<string | null>(null);
  const layout = createMemo(() => bandLayout(props.steps, props.missing));
  const overflows = createMemo(() => bandOverflows(layout()));
  const width = () => bandWidth(overflows());
  const position = createMemo<BandPosition>(previous => bandPosition(layout(), props.step, width(), previous), {
    at: 0,
    index: 0,
  });
  const pieces = createMemo(() => bandPieces(layout(), position().at, width()));
  const hidden = (direction: -1 | 1) => hiddenSteps(layout(), position().at, width(), direction);
  const stepIndex = () => props.steps.findIndex(info => info.id === props.step);
  const nameOf = (info: StepInfo) => `${info.label}${props.missing(info) ? " ✗" : ""}`;
  // Mutable ref (not a signal): suppress band hover tooltips after a click until the pointer moves.
  const tips = { quiet: false };

  const bandMouse = (opts: {
    id: string;
    enabled?: () => boolean;
    showTip: (target: Renderable | null) => void;
    clearTip: () => void;
    onClick: () => void;
  }) => ({
    onMouseOver: (event: MouseEvent) => {
      if (opts.enabled && !opts.enabled()) return;
      setHoveredStep(opts.id);
      if (!tips.quiet) opts.showTip(event.target);
    },
    onMouseMove: (event: MouseEvent) => {
      if (!tips.quiet || (opts.enabled && !opts.enabled())) return;
      tips.quiet = false;
      opts.showTip(event.target);
    },
    onMouseOut: () => {
      setHoveredStep(null);
      opts.clearTip();
    },
    onMouseDown: (event: MouseEvent) => {
      if (event.button !== MouseButton.LEFT || (opts.enabled && !opts.enabled())) return;
      event.stopPropagation();
      // Over the step it opened: closed until the mouse moves, then naming what it hides now.
      tips.quiet = true;
      opts.clearTip();
      opts.onClick();
    },
  });

  /**
   * An arrow at an end of the band, there while the badges overflow: the previous or next step, as ←/→, in the
   * foreground while there is one, muted when not. Under the mouse, the badges not shown whole on its side, as the
   * project bar's, again once the mouse moves after a click.
   */
  const stepArrow = (direction: -1 | 1) => {
    const id = direction < 0 ? "◂" : "▸";
    const enabled = () => (direction < 0 ? stepIndex() > 0 : stepIndex() < props.steps.length - 1);
    const hint = () => (direction < 0 ? "click for the previous step" : "click for the next step");
    const tip = badgeTip(
      () => hidden(direction).map(info => ({ name: nameOf(info), dimmed: true })),
      () => CARD_TIP_ROOM,
      hint,
      // Over the banner on the Summary, not over what it still needs.
      () => props.step === FIXED_STEPS.save.id,
      props.cardEnd,
    );
    return (
      <box
        flexShrink={0}
        width={ARROW_WIDTH}
        backgroundColor={enabled() && hoveredStep() === id ? t().backgroundElementActive : t().backgroundElement}
        {...bandMouse({
          id,
          enabled,
          showTip: target => (hidden(direction).length > 0 ? tip(target) : hintTip(hint, props.cardEnd)(target)),
          clearTip: () => tip(null),
          onClick: () => props.onMove(direction),
        })}
      >
        <text selectable={false} wrapMode="none" fg={enabled() ? t().foreground : t().foregroundMuted}>
          {` ${id} `}
        </text>
      </box>
    );
  };

  /** A step's badge in the band, or what of it shows at an edge. */
  const stepBadge = (piece: BadgePiece) => {
    const info = piece.info;
    const isCurrent = () => props.step === info.id;
    const lit = () => !isCurrent() && hoveredStep() === info.id;
    /** What shows of it, `…` where it is cut. */
    const parts = () => {
      const sliced = sliceParts(badgeParts(info, props.missing(info)), piece.from, piece.to);
      const shown = piece.stub ? sliced.map(p => ({ ...p, text: " ".repeat(p.text.length), mark: false })) : sliced;
      if (piece.stub && piece.to - piece.from < 2) return shown;
      const first = shown[0];
      const last = shown[shown.length - 1];
      if (piece.cutStart && first) shown[0] = { ...first, text: `…${first.text.slice(1)}`, mark: false };
      if (piece.cutEnd && last) shown[shown.length - 1] = { ...last, text: `${last.text.slice(0, -1)}…`, mark: false };
      return shown;
    };
    /** A cut badge under the mouse, or one whose ✗ is past the edge: its whole name in the tooltip, as a cut value's. */
    const tip = badgeTip(
      () => [{ name: nameOf(info), dimmed: true }],
      () => CARD_TIP_ROOM,
      undefined,
      undefined,
      props.cardEnd,
    );
    const tipped = piece.cutStart || piece.cutEnd || piece.markOnly || piece.stub;
    return (
      <box
        position="absolute"
        left={piece.left}
        flexShrink={0}
        backgroundColor={isCurrent() ? t().accent : lit() ? t().backgroundElementActive : t().backgroundElement}
        {...bandMouse({
          id: info.id,
          showTip: target => {
            if (tipped) tip(target);
          },
          clearTip: () => tip(null),
          onClick: () => props.onGo(info.id),
        })}
      >
        <text
          selectable={false}
          wrapMode="none"
          fg={isCurrent() ? t().background : lit() ? t().foreground : t().foregroundMuted}
        >
          <For each={parts()}>
            {part =>
              part.mark ? (
                <span style={{ fg: isCurrent() ? t().background : t().error }}>{part.text}</span>
              ) : isCurrent() ? (
                <strong>{part.text}</strong>
              ) : (
                part.text
              )
            }
          </For>
        </text>
      </box>
    );
  };

  return (
    <box flexDirection="row" height={1} flexShrink={0} paddingX={4}>
      <Show when={overflows()}>
        {stepArrow(-1)}
        <box width={1} />
      </Show>
      <box width={width()} height={1} flexShrink={0}>
        <For each={pieces()}>{piece => stepBadge(piece)}</For>
      </box>
      <Show when={overflows()}>
        <box width={1} />
        {stepArrow(1)}
      </Show>
    </box>
  );
}
