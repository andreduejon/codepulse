import type { BoxRenderable, MouseEvent } from "@opentui/core";
import { createSignal, For, type JSX, Show } from "solid-js";
import type { DashboardEvent } from "../../core/dashboard/events";
import { moduleOf, useProviderModules } from "../context/provider-modules";
import { eventMark } from "../dashboard/legend";
import { useT } from "../hooks/use-t";
import { clockNow } from "../utils/clock";
import { severityColor } from "../utils/severity";
import { cellWidth, truncatePieces } from "../utils/terminal-text";
import { useHoverTip } from "./hover-tip";

const SEVERITIES = ["critical", "high", "medium", "low"] as const;

/**
 * What happened: its mark (a commit has none), then its text, in a dashboard row (one line, cut) or the details'
 * headline (`wrap`, bold). A scan's counts take their severity's color, muted without findings, and a partial scan
 * ends in Snyk's warning `?`. `color` is the text's own (the selected row's); marks and counts keep theirs, unless
 * the event is `muted` (a calm row: nothing in it needs anyone), which draws all of it muted.
 */
export function DashboardEventText(
  props: Readonly<{
    event: DashboardEvent;
    color?: string;
    wrap?: boolean;
    bold?: boolean;
    muted?: boolean;
    /** The clock (tests): a scan past Stale after says it is out of date. */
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
  /**
   * After the text: what fixed a failure (`fixed by #813`, muted), and that a scan is past Stale after (`out of date`,
   * in the warning colour its time has).
   */
  const tail = (): { text: string; fg: string; keep?: boolean }[] => {
    const staleAt = event().staleAt;
    // Only an event that goes out of date reads the clock (the 5-minute one: it goes after days).
    const outOfDate = staleAt !== undefined && staleAt <= (props.now ?? clockNow("coarse"));
    return [
      ...(event().fixedBy === undefined ? [] : [{ text: ` · fixed by ${event().fixedBy}`, fg: t().foregroundMuted }]),
      ...(outOfDate ? [{ text: " · out of date", fg: t().warning, keep: true }] : []),
    ];
  };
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
  /** The mark, muted with the rest of a calm row. */
  const mark = () => {
    const own = found();
    return own && props.muted ? { ...own, color: () => t().foregroundMuted } : own;
  };
  /**
   * A piece's own color (a count's severity), or the muted one of a calm row. A warning about the scan itself keeps
   * its colour (`keep`): a calm scan out of date (or partial) is what the row still has to say.
   */
  const pieceFg = (piece: { fg?: string; keep?: boolean }) =>
    piece.fg && props.muted && !piece.keep ? t().foregroundMuted : piece.fg;
  const textColor = () => (props.muted ? t().foregroundMuted : (props.color ?? t().foreground));
  /** A row's text in pieces, each in its own color (a scan's counts in their severity's), to cut together. */
  const rowPieces = (): { text: string; fg?: string; keep?: boolean }[] => {
    const found = counts();
    if (!found) return [{ text: event().text }, ...tail()];
    return [
      { text: event().text.split(" · ").slice(0, 2).join(" · ") },
      ...found.flatMap(([severity, count]) => [
        { text: " · " },
        { text: `${count} ${severity}`, fg: count > 0 ? severityColor(t(), severity) : t().foregroundMuted },
      ]),
      ...(event().partial ? [{ text: " ?", fg: t().warning, keep: true }] : []),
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

  /**
   * A Dashboard row's: its mark a text of its own, which says what it means under the mouse, then the text, measured
   * and cut at its end with `…` as the graph's subject is (OpenTUI's own cut takes out the middle), whole under the
   * mouse, with what a partial scan's `?` means.
   */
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
              const cut = width() > 0 && cellWidth(full()) > width();
              const partial = event().partial ? moduleOf(modules, event().source)?.partialTip : undefined;
              const text = [...(cut ? [full()] : []), ...(partial ? [partial] : [])].join("\n\n");
              if (text) hoverTip(over.target, { text });
            }}
            onMouseOut={() => hoverTip(null)}
          >
            {/* Bold around the pieces, not in each: a piece is drawn once, and the cursor moves on. */}
            {strong(
              <For each={shown()}>
                {piece => (pieceFg(piece) ? <span style={{ fg: pieceFg(piece) }}>{piece.text}</span> : piece.text)}
              </For>,
            )}
          </text>
        </box>
      </box>
    );
  }
}
