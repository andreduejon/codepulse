import type { BoxRenderable, MouseEvent } from "@opentui/core";
import { createSignal, For, type JSX, Show } from "solid-js";
import type { DashboardEvent } from "../../core/dashboard/events";
import { useProviderModules } from "../context/provider-modules";
import { eventMark } from "../dashboard/legend";
import { useT } from "../hooks/use-t";
import { clockNow } from "../utils/clock";
import { severityColor } from "../utils/severity";
import { cellWidth, truncatePieces } from "../utils/terminal-text";
import { useHoverTip } from "./hover-tip";

const SEVERITIES = ["critical", "high", "medium", "low"] as const;

export function DashboardEventText(
  props: Readonly<{
    event: DashboardEvent;
    color?: string;
    wrap?: boolean;
    bold?: boolean;
    muted?: boolean;
    now?: number;
  }>,
) {
  const t = useT();
  const modules = useProviderModules();
  const hoverTip = useHoverTip();
  const event = () => props.event;
  const counts = () => {
    const found = event().counts;
    return found ? SEVERITIES.map(severity => [severity, found[severity]] as const) : null;
  };
  const tail = (): { text: string; fg: string }[] => [
    ...(event().fixedBy === undefined ? [] : [{ text: ` · fixed by ${event().fixedBy}`, fg: t().foregroundMuted }]),
    ...((event().staleAt ?? Number.POSITIVE_INFINITY) <= (props.now ?? clockNow())
      ? [{ text: " · out of date", fg: t().warning }]
      : []),
  ];
  const tailSpans = () => <For each={tail()}>{piece => <span style={{ fg: piece.fg }}>{piece.text}</span>}</For>;
  const body = () => (
    <Show when={counts()} fallback={[event().text, tailSpans()]}>
      {found => (
        <>
          {event().text.split(" · ").slice(0, 2).join(" · ")}
          <For each={found()}>
            {([severity, count]) => (
              <>
                {" · "}
                <span style={{ fg: count > 0 ? severityColor(t(), severity) : t().foregroundMuted }}>
                  {`${count} ${severity}`}
                </span>
              </>
            )}
          </For>
          <Show when={event().partial}>
            <span style={{ fg: t().warning }}>{" ?"}</span>
          </Show>
          {tailSpans()}
        </>
      )}
    </Show>
  );
  const found = () => eventMark(event(), modules);
  const mark = () => {
    const own = found();
    return own && props.muted ? { ...own, color: () => t().foregroundMuted } : own;
  };
  const pieceFg = (fg: string | undefined) => (fg && props.muted ? t().foregroundMuted : fg);
  const textColor = () => (props.muted ? t().foregroundMuted : (props.color ?? t().foreground));
  const rowPieces = (): { text: string; fg?: string }[] => {
    const found = counts();
    if (!found) return [{ text: event().text }, ...tail()];
    return [
      { text: event().text.split(" · ").slice(0, 2).join(" · ") },
      ...found.flatMap(([severity, count]) => [
        { text: " · " },
        { text: `${count} ${severity}`, fg: count > 0 ? severityColor(t(), severity) : t().foregroundMuted },
      ]),
      ...(event().partial ? [{ text: " ?", fg: t().warning }] : []),
      ...tail(),
    ];
  };

  const strong = (content: JSX.Element) => (props.bold ? <strong>{content}</strong> : content);
  /**
   * A scan's headline wraps between its parts, never inside one (`0 medium` stays whole): each part is its own text
   * in a wrapping row, as the legend's items are. OpenTUI breaks a text at any space, a no-break space too.
   */
  const pieces = (): { text: string; fg?: string; mark?: boolean }[] | null => {
    const found = counts();
    if (!props.wrap || !found) return null;
    const [head, total] = event().text.split(" · ");
    return [
      { text: `${head} · `, mark: true },
      { text: `${total}` },
      ...found.map(([severity, count]) => ({
        text: `${count} ${severity}`,
        fg: count > 0 ? severityColor(t(), severity) : t().foregroundMuted,
      })),
    ];
  };
  return (
    <Show when={pieces()} fallback={line()}>
      {parts => (
        <box flexDirection="row" flexWrap="wrap" width="100%" flexShrink={0}>
          <For each={parts()}>
            {(part, index) => (
              <text wrapMode="none" flexShrink={0} fg={props.color ?? t().foreground}>
                <Show when={part.mark && mark()}>
                  {found => <span style={{ fg: found().color(t()) }}>{`${found().icon} `}</span>}
                </Show>
                {strong(part.fg ? <span style={{ fg: part.fg }}>{part.text}</span> : part.text)}
                {index() > 0 && index() < parts().length - 1 ? " · " : ""}
                <Show when={index() === parts().length - 1 && event().partial}>
                  <span style={{ fg: t().warning }}>{" ?"}</span>
                </Show>
                <Show when={index() === parts().length - 1}>{tailSpans()}</Show>
              </text>
            )}
          </For>
        </box>
      )}
    </Show>
  );

  function line() {
    if (!props.wrap) return row();
    return (
      <text wrapMode="word" fg={props.color ?? t().foreground} flexShrink={0}>
        <Show when={mark()}>{found => <span style={{ fg: found().color(t()) }}>{`${found().icon} `}</span>}</Show>
        {strong(body())}
      </text>
    );
  }

  function row() {
    const [width, setWidth] = createSignal(0);
    const full = () =>
      rowPieces()
        .map(piece => piece.text)
        .join("");
    const shown = () => (width() > 0 ? truncatePieces(rowPieces(), width()) : rowPieces());
    return (
      <box flexDirection="row" width="100%" minWidth={0}>
        <Show when={mark()}>
          {found => (
            <text
              flexShrink={0}
              wrapMode="none"
              fg={found().color(t())}
              onMouseOver={(over: MouseEvent) => hoverTip(over.target, { text: found().word })}
              onMouseOut={() => hoverTip(null)}
            >
              {`${found().icon} `}
            </text>
          )}
        </Show>
        {/* Positioned absolutely, as ScrollingLabel's, so only the flex layout sizes the box it measures. */}
        <box
          flexGrow={1}
          flexShrink={1}
          flexBasis={0}
          minWidth={0}
          height={1}
          overflow="hidden"
          onSizeChange={function (this: BoxRenderable) {
            setWidth(this.width);
          }}
        >
          <text
            position="absolute"
            left={0}
            top={0}
            width={Math.max(1, width())}
            wrapMode="none"
            fg={textColor()}
            onMouseOver={(over: MouseEvent) => {
              if (width() > 0 && cellWidth(full()) > width()) hoverTip(over.target, { text: full() });
            }}
            onMouseOut={() => hoverTip(null)}
          >
            {/* Bold around the pieces, not in each: a piece is drawn once, and the cursor moves on. */}
            {strong(
              <For each={shown()}>
                {piece =>
                  pieceFg(piece.fg) ? <span style={{ fg: pieceFg(piece.fg) }}>{piece.text}</span> : piece.text
                }
              </For>,
            )}
          </text>
        </box>
      </box>
    );
  }
}
