/**
 * LogViewer: what the CI log and the OpenShift resource dialogs share. A full-size dialog with a title, numbered lines
 * (or a status mark in the number column), `/` search with sideways reveal, loading, empty and error states, scroll
 * keys, wrap, and the footer in one order: `← … · → … · / search · c view · w wrap · r refresh · o open`.
 *
 * The dialogs keep only what is their own: what the lines are, their views (`c`), refresh (`r`), the page `o` opens,
 * and the entries ←/→ move between.
 */

import type { ScrollBoxRenderable } from "@opentui/core";
import { createEffect, createMemo, createSignal, For, on, onMount, Show, untrack } from "solid-js";
import type { StatusCategory } from "../../../core/status";
import { useQuit } from "../../hooks/use-quit";
import { useScrollWindow } from "../../hooks/use-scroll-window";
import { useT } from "../../hooks/use-t";
import { useTerminalDimensions } from "../../hooks/use-terminal-dimensions";
import { useModalKeys } from "../../keyboard/dispatcher";
import { fitHints, type RankedHint } from "../../utils/fit-hints";
import { statusColor } from "../../utils/status-color";
import { statusIcon } from "../../utils/status-icon";
import { cellWidth } from "../../utils/terminal-text";
import { KeyHintList } from "../key-hint";
import { DialogFooter, DialogOverlay, DialogTitle, DialogTitleBar, getStandardDialogFrame } from "./dialog-chrome";
import {
  highlightHits,
  LineNumber,
  LogSearchRow,
  useLogSearch,
  useSidewaysReveal,
  useVisibleNumberWidth,
} from "./log-search";
import { handleLogScrollKey, type LogViewState, LogViewStatus } from "./log-view";
import { fitTitleSegments, type TitleSegmentInput } from "./title-utils";

export interface LogViewerLine {
  text: string;
  /** Its number in the gutter; 0 shows none (a summary line). */
  lineNo: number;
  /** `group`: a bold heading with `▸`; `error`: error colour on a red row; `warning`; `muted`; plain otherwise. */
  kind?: "group" | "error" | "warning" | "muted" | "normal";
  /** A status mark in the number column instead of a number, right-aligned (a summary row). */
  mark?: StatusCategory;
}

/** The keys a dialog offers besides search and wrap; each shows its hint while set. */
export interface LogViewerActions {
  /** `c`: the next view. */
  view?: () => void;
  /** `r`: read what is on screen again. */
  refresh?: () => void;
  /** `o`: open its page in the browser. */
  open?: () => void;
}

/** ←/→ between entries (jobs, stages, failed tests): where each arrow goes, or null to leave it out. */
export interface LogViewerNavigation {
  previous: string | null;
  next: string | null;
  go: (direction: -1 | 1) => void;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * The rows a line takes wrapped by character at `width` columns, as the renderer draws it: a character (a grapheme,
 * so a joined emoji is one) that doesn't fit at a row's end starts the next one, and a tab takes two columns.
 */
export function wrappedRows(text: string, width: number): number {
  // Plain ASCII (most logs): one column a character, the length alone says it.
  if (/^[\x20-\x7e]*$/.test(text)) return Math.max(1, Math.ceil(text.length / width));
  let rows = 1;
  let used = 0;
  for (const { segment } of graphemes.segment(text)) {
    const columns = segment === "\t" ? 2 : cellWidth(segment);
    // A character wider than the whole row still takes one: an empty row doesn't move it on.
    if (used > 0 && used + columns > width) {
      rows++;
      used = 0;
    }
    used += columns;
  }
  return rows;
}

interface LogViewerProps {
  /** Title segments, fitted to the dialog's width (context drops first, the primary segment shrinks last). */
  title: () => TitleSegmentInput[];
  lines: () => LogViewerLine[];
  /** Loading, failed or empty: shown instead of the lines. */
  state: () => LogViewState | null;
  searchPlaceholder: () => string;
  actions?: () => LogViewerActions;
  navigation?: () => LogViewerNavigation | null;
  /** Keep the view at the bottom as lines arrive (a followed log). */
  stickToBottom?: () => boolean;
  /**
   * Where a new entry or view starts, read each time `scrollKey` changes: the top, the bottom (a log), or where it
   * is (null).
   */
  scrollKey?: () => unknown;
  scrollStart?: () => "top" | "bottom" | null;
  onClose: () => void;
  /** Searched once mounted, so the first hit shows when the lines arrive. */
  initialSearch?: string;
}

export function LogViewer(props: Readonly<LogViewerProps>) {
  const t = useT();
  const quit = useQuit();
  const dimensions = useTerminalDimensions();
  const frame = createMemo(() => getStandardDialogFrame(dimensions()));
  const [wrapEnabled, setWrapEnabled] = createSignal(false);
  const actions = () => props.actions?.() ?? {};
  let scrollboxRef: ScrollBoxRenderable | undefined;

  const texts = () => props.lines().map(line => line.text);
  // Before the window: its heights need the text's width, which needs the numbers' (rule 1 in agents.md).
  const [textWidth, setTextWidth] = createSignal(1);
  /**
   * Only the lines near the screen are mounted, the others are empty space. Unwrapped every line is one row; wrapped
   * (by character) one takes as many rows as its width needs, so its height is known before it mounts.
   */
  const lineWindow = useScrollWindow({
    heights: () => {
      if (!wrapEnabled()) return null;
      const width = Math.max(1, textWidth());
      return props.lines().map(line => wrappedRows(line.kind === "group" ? `▸ ${line.text}` : line.text, width));
    },
    count: () => props.lines().length,
    screenHeight: () => dimensions().height,
  });
  const shownLines = createMemo(() => {
    const { start, end } = lineWindow.range();
    return props.lines().slice(start, end);
  });
  const numberWidth = useVisibleNumberWidth({
    scrollbox: () => scrollboxRef,
    // Wrapped, the numbers are as wide as the last line's from the start: a column that grew while scrolling would
    // wrap every line again under the view, and `G` or a search would land short of its line.
    lastVisible: (scrollbox, count) =>
      wrapEnabled() ? count - 1 : Math.max(0, Math.min(count - 1, scrollbox.scrollTop + scrollbox.viewport.height - 1)),
    lines: props.lines,
    numberAt: index => props.lines()[index]?.lineNo ?? 0,
    layoutKey: wrapEnabled,
  });
  const search = useLogSearch({
    texts,
    scrollToLine: index => lineWindow.scrollIntoView(index),
  });
  // Inner width: the dialog's frame (1) and padding (4) on both sides, then the line numbers and their gap.
  createEffect(() => setTextWidth(frame().width - 10 - (numberWidth() + 2)));
  const reveal = useSidewaysReveal({ search, texts, wrap: wrapEnabled, width: textWidth });
  // After mount, so the app hears that the search owns Esc (the first hit shows once the lines have loaded).
  onMount(() => {
    if (props.initialSearch) search.setQuery(props.initialSearch);
  });

  createEffect(() => {
    props.scrollKey?.();
    const start = untrack(() => props.scrollStart?.() ?? "top");
    if (start === "top") scrollboxRef?.scrollTo(0);
    else if (start === "bottom")
      queueMicrotask(() => {
        // Closed in the meantime: its scrollbox is gone.
        if (scrollboxRef && !scrollboxRef.isDestroyed) scrollboxRef.scrollTo(Number.POSITIVE_INFINITY);
      });
  });

  // Wrapped or not, or wrapped at another width (a resize), the lines take other rows: the current hit is shown again.
  createEffect(
    on(
      [wrapEnabled, textWidth],
      ([wrap], previous) => {
        if (wrap || previous?.[0]) search.revealCurrent();
      },
      { defer: true },
    ),
  );
  const toggleWrap = () => setWrapEnabled(value => !value);

  /**
   * The footer's hints, fitted to the dialog: the arrows and search stay longest, wrap goes first. Inside the frame's
   * padding (1) and the footer's (4) on both sides.
   */
  const footerHints = () => {
    const navigation = props.navigation?.();
    const { view, refresh, open } = actions();
    const hints: (RankedHint & { onClick: () => void })[] = [];
    if (navigation?.previous)
      hints.push({ key: "←", desc: ` ${navigation.previous}`, rank: 1, onClick: () => navigation.go(-1) });
    if (navigation?.next)
      hints.push({ key: "→", desc: ` ${navigation.next}`, rank: 1, onClick: () => navigation.go(1) });
    if (search.term()) hints.push({ key: "n/N", desc: " next/previous", rank: 2, onClick: () => search.step(1) });
    else hints.push({ key: "/", desc: " search", rank: 2, onClick: () => search.setEditing(true) });
    if (view) hints.push({ key: "c", desc: " view", rank: 3, onClick: view });
    hints.push({ key: "w", desc: wrapEnabled() ? " nowrap" : " wrap", rank: 6, onClick: toggleWrap });
    if (refresh) hints.push({ key: "r", desc: " refresh", rank: 5, onClick: refresh });
    if (open) hints.push({ key: "o", desc: " open", rank: 4, onClick: open });
    return fitHints(hints, frame().width - 10);
  };
  const titleElement = createMemo(() => <DialogTitle segments={fitTitleSegments(props.title(), frame().width)} />);

  // A key that closes the viewer (the app's Esc) doesn't reach this handler: the dispatcher skips a removed one.
  useModalKeys(e => {
    if (e.eventType === "release") return;
    if (search.handleKey(e)) return;
    if (handleLogScrollKey(e, scrollboxRef, frame().height - 6)) {
      e.preventDefault();
      return;
    }
    const navigation = props.navigation?.();
    const run = (action: (() => void) | undefined) => {
      if (!action) return;
      e.preventDefault();
      action();
    };
    switch (e.name) {
      case "q":
        e.preventDefault();
        quit();
        break;
      case "escape":
        e.preventDefault();
        props.onClose();
        break;
      case "w":
        e.preventDefault();
        toggleWrap();
        break;
      case "c":
        run(actions().view);
        break;
      case "r":
        run(actions().refresh);
        break;
      case "o":
        run(actions().open);
        break;
      case "left":
      case "h":
        if (!navigation) break;
        e.preventDefault();
        if (navigation.previous) navigation.go(-1);
        break;
      case "right":
      case "l":
        if (!navigation) break;
        e.preventDefault();
        if (navigation.next) navigation.go(1);
        break;
    }
  });

  const renderLine = (line: LogViewerLine, index: () => number) => {
    const th = t();
    const lineNo = () => (line.lineNo > 0 ? String(line.lineNo) : "").padStart(numberWidth());
    const wrapMode = () => (wrapEnabled() ? "char" : "none");
    const text = (value: string) => highlightHits(reveal(value), search.term(), { fg: th.background, bg: th.accent });
    const isCurrentHit = () => search.current() === index();
    const kind = line.kind ?? "normal";
    if (kind === "group") {
      return (
        <box flexDirection="row" width="100%">
          <LineNumber text={lineNo()} current={isCurrentHit()} />
          <text wrapMode={wrapMode()} fg={th.accent}>
            <strong>
              {"▸ "}
              {text(line.text)}
            </strong>
          </text>
        </box>
      );
    }
    const fg =
      kind === "error"
        ? th.error
        : kind === "warning"
          ? th.warning
          : kind === "muted"
            ? th.foregroundMuted
            : th.foreground;
    return (
      <box flexDirection="row" width="100%" backgroundColor={kind === "error" ? th.diffRemovedBg : undefined}>
        {/* A summary row's mark takes its line number's place, right-aligned, so the text starts with the lines'. */}
        <Show
          when={!isCurrentHit() && line.mark}
          fallback={
            <LineNumber
              text={line.mark ? statusIcon(line.mark).padStart(numberWidth()) : lineNo()}
              current={isCurrentHit()}
            />
          }
        >
          {mark => (
            <text flexShrink={0} wrapMode="none" fg={statusColor(th, mark())}>
              {`${statusIcon(mark()).padStart(numberWidth())}  `}
            </text>
          )}
        </Show>
        <text wrapMode={wrapMode()} fg={fg}>
          {text(line.text)}
        </text>
      </box>
    );
  };

  return (
    <DialogOverlay align="top" topOffset={2}>
      <box
        width={frame().width}
        height={frame().height}
        backgroundColor={t().background}
        flexDirection="column"
        paddingX={1}
        paddingY={1}
      >
        <DialogTitleBar title={titleElement()} onClose={props.onClose} />
        <scrollbox
          ref={element => {
            scrollboxRef = element;
            lineWindow.attach(element);
          }}
          flexGrow={1}
          flexShrink={1}
          minHeight={0}
          scrollY
          scrollX={false}
          stickyScroll={props.stickToBottom?.() ?? false}
          stickyStart={props.stickToBottom?.() ? "bottom" : undefined}
          verticalScrollbarOptions={{ visible: false }}
        >
          {/* 1+4 from the dialog's border, as its title: an error box too, its own border in the title's column. */}
          <box flexDirection="column" width="100%" paddingX={4}>
            <Show
              when={props.state()}
              fallback={
                <>
                  <box height={lineWindow.before()} flexShrink={0} />
                  <For each={shownLines()}>
                    {(line, shownIndex) =>
                      renderLine(
                        line,
                        createMemo(() => lineWindow.range().start + shownIndex()),
                      )
                    }
                  </For>
                  <box height={lineWindow.after()} flexShrink={0} />
                </>
              }
            >
              {state => <LogViewStatus state={state()} />}
            </Show>
          </box>
        </scrollbox>
        <LogSearchRow search={search} placeholder={props.searchPlaceholder()} />
        <DialogFooter>
          <KeyHintList hints={footerHints()} />
        </DialogFooter>
      </box>
    </DialogOverlay>
  );
}
