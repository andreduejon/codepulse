import type { ScrollBoxRenderable } from "@opentui/core";
import { useRenderer, useTerminalDimensions } from "@opentui/solid";
import { createEffect, createMemo, createSignal, For, type JSX, onCleanup, Show } from "solid-js";
import type { BlameLine, DiffTarget, FileContent, FileDiff } from "../../../core/git/types";
import { useGit } from "../../context/git";
import { useAppState } from "../../context/state";
import { useT } from "../../hooks/use-t";
import { useModalKeys } from "../../keyboard/dispatcher";
import {
  type AbortableRequestState,
  abortActiveRequest,
  finishAbortableRequest,
  isActiveAbortableRequest,
  startAbortableRequest,
} from "../../utils/abortable-request";
import { BUSY } from "../../utils/busy-text";
import { KeyHint, KeyHintSeparator } from "../key-hint";
import MessageBox from "../message-box";
import { DialogFooter, DialogOverlay, DialogTitle, DialogTitleBar, getStandardDialogFrame } from "./dialog-chrome";
import { BLAME_COL_WIDTH, DiffLineRow } from "./diff-line-row";
import {
  buildDisplayLines,
  buildFileDisplayLines,
  buildRowOffsets,
  computeDiffStats,
  type DisplayLine,
  expandWithContinuations,
  findLineAtRow,
  gutterWidth,
} from "./diff-utils";
import { buildDiffTitleParts, TITLE_SEP } from "./title-utils";

/** Number of offscreen lines to render above/below viewport as buffer. */
const WINDOW_BUFFER = 30;
const SPINNER_FRAMES = ["⣾", "⣽", "⣻", "⢿", "⡿", "⣟", "⣯", "⣷"];
const SPINNER_FRAME_MS = 120;

type DiffViewMode = "mixed" | "new" | "old";

const VIEW_MODE_CYCLE: DiffViewMode[] = ["mixed", "new", "old"];
/** Label shown in the title bar for the current mode (empty for default unified view). */
const VIEW_MODE_TITLE_LABEL: Record<DiffViewMode, string> = {
  mixed: "",
  new: "new only",
  old: "old only",
};

interface DiffBlameDialogProps {
  target: DiffTarget;
  onClose: () => void;
  /** Navigate to a different file within the same commit (left/right arrows). */
  onNavigate: (target: DiffTarget) => void;
}

export default function DiffBlameDialog(props: Readonly<DiffBlameDialogProps>) {
  const renderer = useRenderer();
  const { state } = useAppState();
  const git = useGit();
  const t = useT();
  const dimensions = useTerminalDimensions();

  // ── State ──────────────────────────────────────────────────────────
  const [diff, setDiff] = createSignal<FileDiff | null>(null);
  const [fileContent, setFileContent] = createSignal<FileContent | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [fileLoading, setFileLoading] = createSignal(false);
  const [diffError, setDiffError] = createSignal<string | null>(null);
  const [fileError, setFileError] = createSignal<string | null>(null);
  const [blameLines, setBlameLines] = createSignal<BlameLine[]>([]);
  const [showBlame, setShowBlame] = createSignal(false);
  const [blameLoading, setBlameLoading] = createSignal(false);
  const [blameError, setBlameError] = createSignal<string | null>(null);
  const [spinnerFrame, setSpinnerFrame] = createSignal(0);
  const [viewMode, setViewMode] = createSignal<DiffViewMode>("mixed");
  const [fullFileMode, setFullFileMode] = createSignal(false);
  /** Whether line wrapping is enabled (default on). */
  const [wrapEnabled, setWrapEnabled] = createSignal(true);
  const diffRequestState: AbortableRequestState = { currentId: 0, abortCtrl: null };
  const fileRequestState: AbortableRequestState = { currentId: 0, abortCtrl: null };
  const blameRequestState: AbortableRequestState = { currentId: 0, abortCtrl: null };
  /** Tracks which target already triggered lazy file/blame fetches. */
  let fileFetchedForKey: string | null = null;
  let blameFetchedForKey: string | null = null;

  let scrollboxRef: ScrollBoxRenderable | undefined;
  const targetKey = () =>
    `${props.target.source}:${props.target.base ?? ""}:${props.target.commitHash}:${props.target.filePath}`;
  const fileFetched = () => fileFetchedForKey === targetKey();
  const blameFetched = () => blameFetchedForKey === targetKey();

  // ── Load diff reactively (re-runs when target changes) ─────────────
  createEffect(() => {
    const { commitHash, filePath, source, base } = props.target;
    const request = startAbortableRequest(diffRequestState);
    // Reset lazy file & blame data for new file (but preserve visibility toggles)
    fileFetchedForKey = null;
    blameFetchedForKey = null;
    abortActiveRequest(fileRequestState);
    abortActiveRequest(blameRequestState);
    setFileContent(null);
    setFileLoading(false);
    setBlameLines([]);
    setBlameLoading(false);
    setDiffError(null);
    setFileError(null);
    setBlameError(null);

    setLoading(true);
    (async () => {
      try {
        const diffResult = await git.getFileDiff(
          state.repoPath(),
          commitHash,
          filePath,
          source,
          request.controller.signal,
          base,
        );
        if (!isActiveAbortableRequest(diffRequestState, request)) return;
        setDiff(diffResult);
      } catch (err) {
        if (!isActiveAbortableRequest(diffRequestState, request)) return;
        setDiff(null);
        setDiffError(err instanceof Error ? err.message : String(err));
      } finally {
        if (isActiveAbortableRequest(diffRequestState, request)) setLoading(false);
        finishAbortableRequest(diffRequestState, request);
      }
    })();
  });

  // ── Lazy full-file content fetch (only when full-file mode is on) ──
  const fetchFileContent = async () => {
    if (fileFetched()) return;
    fileFetchedForKey = targetKey();
    const request = startAbortableRequest(fileRequestState);
    setFileLoading(true);
    setFileError(null);
    try {
      const result = await git.getFileContent(
        state.repoPath(),
        props.target.commitHash,
        props.target.filePath,
        props.target.source,
        request.controller.signal,
        props.target.base,
      );
      if (!isActiveAbortableRequest(fileRequestState, request)) return;
      setFileContent(result);
    } catch (err) {
      if (!isActiveAbortableRequest(fileRequestState, request)) return;
      setFileContent(null);
      setFileError(err instanceof Error ? err.message : String(err));
    } finally {
      if (isActiveAbortableRequest(fileRequestState, request)) setFileLoading(false);
      finishAbortableRequest(fileRequestState, request);
    }
  };

  createEffect(() => {
    const _target = props.target;
    if (fullFileMode() && !fileFetched()) void fetchFileContent();
  });

  // ── Lazy blame fetch ───────────────────────────────────────────────
  const fetchBlame = async () => {
    if (blameFetched()) return;
    blameFetchedForKey = targetKey();
    const request = startAbortableRequest(blameRequestState);
    setBlameLoading(true);
    setBlameError(null);
    try {
      const result = await git.getFileBlame(
        state.repoPath(),
        props.target.commitHash,
        props.target.filePath,
        props.target.source,
        request.controller.signal,
        props.target.base,
      );
      if (!isActiveAbortableRequest(blameRequestState, request)) return;
      setBlameLines(result);
    } catch (err) {
      if (!isActiveAbortableRequest(blameRequestState, request)) return;
      setBlameLines([]);
      setBlameError(err instanceof Error ? err.message : String(err));
    } finally {
      if (isActiveAbortableRequest(blameRequestState, request)) {
        setBlameLoading(false);
      }
      finishAbortableRequest(blameRequestState, request);
    }
  };

  // Re-fetch blame when navigating files if blame is visible
  createEffect(() => {
    // Track target changes (reactive read)
    const _target = props.target;
    if (showBlame() && !blameFetched()) {
      fetchBlame();
    }
  });

  // ── Derived display data ───────────────────────────────────────────
  const displayLines = createMemo(() => {
    const d = diff();
    if (!d) return [] as DisplayLine[];
    return buildDisplayLines(d);
  });

  const fileDisplayLines = createMemo(() => {
    const file = fileContent();
    if (!file) return [] as DisplayLine[];
    return buildFileDisplayLines(file, diff() ?? undefined);
  });

  const isTruncated = () => diff()?.truncated ?? false;
  const activeIsTruncated = () => (fullFileMode() ? (fileContent()?.truncated ?? false) : isTruncated());

  // Compute +additions / -deletions from the (potentially truncated) diff
  const diffStats = createMemo(() => {
    const d = diff();
    if (!d) return { additions: 0, deletions: 0 };
    return computeDiffStats(d.hunks);
  });

  // Compute max line numbers for gutter sizing
  const maxOldLineNo = createMemo(() => {
    let max = 0;
    for (const line of fullFileMode() ? fileDisplayLines() : displayLines()) {
      if (line.oldLineNo !== undefined && line.oldLineNo > max) max = line.oldLineNo;
    }
    return max;
  });

  const maxNewLineNo = createMemo(() => {
    let max = 0;
    for (const line of fullFileMode() ? fileDisplayLines() : displayLines()) {
      if (line.newLineNo !== undefined && line.newLineNo > max) max = line.newLineNo;
    }
    return max;
  });

  // ── Dialog sizing ──────────────────────────────────────────────────
  // Must be declared before contentWidth (which reads dialogWidth()) to avoid TDZ.
  const dialogFrame = createMemo(() => getStandardDialogFrame(dimensions()));
  const dialogWidth = createMemo(() => dialogFrame().width);

  // Filter lines based on view mode (mixed / new only / old only)
  const filteredLines = createMemo(() => {
    const mode = viewMode();
    const lines = fullFileMode() ? fileDisplayLines() : displayLines();
    if (mode === "mixed") return lines;
    if (mode === "new") return lines.filter(l => l.kind !== "delete");
    return lines.filter(l => l.kind !== "add");
  });

  /**
   * Width available for line content inside the scrollbox:
   *   dialogWidth - paddingX*2 (4) - gutter - prefix " + " (4) - blame col (conditional)
   * The gutter is 2*gutterWidth + 1 space. We add a small safety margin of 2.
   */
  const contentWidth = createMemo(() => {
    const dw = dialogWidth();
    const gutterW = gutterWidth(maxOldLineNo()) + 1 + gutterWidth(maxNewLineNo()); // "old new"
    const prefixW = 4; // "  + " or "  - "
    const blameW = showBlame() ? BLAME_COL_WIDTH : 0;
    const paddingW = 8; // paddingX={4} * 2
    return Math.max(20, dw - paddingW - blameW - gutterW - prefixW - 2);
  });

  /** Lines with wrapping applied (or raw filtered lines when wrap is off). */
  const visibleLines = createMemo(() => {
    if (!wrapEnabled()) return filteredLines();
    return expandWithContinuations(filteredLines(), contentWidth());
  });

  // Build a blame lookup: newLineNo → BlameLine
  const blameLookup = createMemo(() => {
    const map = new Map<number, BlameLine>();
    for (const bl of blameLines()) {
      map.set(bl.lineNo, bl);
    }
    return map;
  });

  // ── Windowed rendering ─────────────────────────────────────────────
  // Track scroll position reactively via the scrollbar's "change" event.
  const [scrollTop, setScrollTop] = createSignal(0);

  // Mutable ref to hold the scrollbar listener cleanup function.
  // We use a ref because the listener is set up imperatively after the
  // scrollbox renders (inside a <Show>), and we need to clean up on unmount.
  const listenerRef: { cleanup: (() => void) | null } = { cleanup: null };

  /** Attach the scroll listener to the scrollbox's vertical scrollbar. */
  const attachScrollListener = (sb: ScrollBoxRenderable) => {
    // Remove any previous listener
    if (listenerRef.cleanup) listenerRef.cleanup();

    const handler = ({ position }: { position: number }) => {
      setScrollTop(position);
    };
    sb.verticalScrollBar.on("change", handler);
    listenerRef.cleanup = () => sb.verticalScrollBar.off("change", handler);
  };

  onCleanup(() => {
    abortActiveRequest(diffRequestState);
    abortActiveRequest(fileRequestState);
    abortActiveRequest(blameRequestState);
    if (listenerRef.cleanup) listenerRef.cleanup();
  });

  let blameSpinnerTimer: ReturnType<typeof setInterval> | null = null;
  createEffect(() => {
    if (blameLoading()) {
      setSpinnerFrame(0);
      if (!blameSpinnerTimer) {
        blameSpinnerTimer = setInterval(() => {
          setSpinnerFrame(f => (f + 1) % SPINNER_FRAMES.length);
        }, SPINNER_FRAME_MS);
      }
    } else if (blameSpinnerTimer) {
      clearInterval(blameSpinnerTimer);
      blameSpinnerTimer = null;
    }
  });
  onCleanup(() => {
    if (blameSpinnerTimer) clearInterval(blameSpinnerTimer);
  });

  // Row offsets: prefix-sum for mapping line index ↔ row position.
  const rowOffsets = createMemo(() => buildRowOffsets(visibleLines()));

  /** Total row count of all visible lines (for spacer sizing). */
  const totalRows = createMemo(() => {
    const offsets = rowOffsets();
    return offsets[offsets.length - 1];
  });

  const dialogHeight = createMemo(() => dialogFrame().height);

  /** Compute the windowed slice of lines to render. */
  const windowSlice = createMemo(() => {
    const lines = visibleLines();
    const offsets = rowOffsets();
    const total = totalRows();
    if (lines.length === 0) return { startIdx: 0, endIdx: 0, topRows: 0, bottomRows: 0 };

    const st = scrollTop();
    // The rows on screen. The dialog's height is tracked, so a dialog that grows (a taller terminal) draws the lines it
    // now shows at once; the scrollbox's own height is read without being tracked (0 before its first layout), so it
    // only ever adds to that.
    const vpHeight = Math.max(dialogHeight() - 6, scrollboxRef?.viewport.height ?? 0);

    // Find first visible line (the line that contains the row at scrollTop)
    const firstVisible = findLineAtRow(offsets, st);
    // Find last visible line (the line at scrollTop + viewportHeight)
    const lastVisible = findLineAtRow(offsets, st + vpHeight);

    // Expand by buffer
    const startIdx = Math.max(0, firstVisible - WINDOW_BUFFER);
    const endIdx = Math.min(lines.length, lastVisible + WINDOW_BUFFER + 1);

    const topRows = offsets[startIdx];
    const bottomRows = total - offsets[endIdx];

    return { startIdx, endIdx, topRows, bottomRows };
  });

  /** The actual lines to render (windowed slice). */
  const windowedLines = createMemo(() => {
    const { startIdx, endIdx } = windowSlice();
    return visibleLines().slice(startIdx, endIdx);
  });

  // ── File navigation ────────────────────────────────────────────────
  const hasMultipleFiles = () => props.target.fileList.length > 1;

  const navigateFile = (direction: -1 | 1) => {
    const newIndex = props.target.fileIndex + direction;
    if (newIndex < 0 || newIndex >= props.target.fileList.length) return;
    const newPath = props.target.fileList[newIndex];
    props.onNavigate({
      commitHash: props.target.commitHash,
      filePath: newPath,
      source: props.target.source,
      fileList: props.target.fileList,
      fileIndex: newIndex,
      ...(props.target.base ? { base: props.target.base } : {}),
    });
  };

  // ── Reset scroll when underlying lines change (file nav or view mode toggle) ──
  createEffect(() => {
    const _lines = filteredLines();
    setScrollTop(0);
    scrollboxRef?.scrollTo(0);
  });

  const toggleBlame = () => {
    if (!blameFetched()) {
      fetchBlame();
    }
    setShowBlame(!showBlame());
  };
  const cycleViewMode = () => {
    setViewMode(prev => {
      const idx = VIEW_MODE_CYCLE.indexOf(prev);
      return VIEW_MODE_CYCLE[(idx + 1) % VIEW_MODE_CYCLE.length];
    });
  };
  const toggleFullFile = () => setFullFileMode(prev => !prev);
  const toggleWrap = () => setWrapEnabled(prev => !prev);

  // ── Keyboard navigation ────────────────────────────────────────────
  useModalKeys(e => {
    if (e.eventType === "release") return;

    switch (e.name) {
      case "q":
        e.preventDefault();
        renderer.destroy();
        break;
      case "escape":
        e.preventDefault();
        props.onClose();
        break;
      case "up":
      case "k":
        e.preventDefault();
        scrollboxRef?.scrollBy(e.shift ? -10 : -1, "absolute");
        break;
      case "down":
      case "j":
        e.preventDefault();
        scrollboxRef?.scrollBy(e.shift ? 10 : 1, "absolute");
        break;
      case "left":
      case "h":
        e.preventDefault();
        navigateFile(-1);
        break;
      case "right":
      case "l":
        e.preventDefault();
        navigateFile(1);
        break;
      case " ":
        e.preventDefault();
        scrollboxRef?.scrollBy(0.5, "viewport");
        break;
      case "g":
        e.preventDefault();
        if (e.shift) {
          scrollboxRef?.scrollTo(Infinity);
        } else {
          scrollboxRef?.scrollTo(0);
        }
        break;
      case "b":
        e.preventDefault();
        toggleBlame();
        break;
      case "c":
        e.preventDefault();
        cycleViewMode();
        break;
      case "v":
        e.preventDefault();
        toggleFullFile();
        break;
      case "w":
        e.preventDefault();
        toggleWrap();
        break;
    }
  });

  // ── Blame annotation helper ────────────────────────────────────────

  const blameAnnotation = (line: DisplayLine): string => {
    if (!showBlame() || line.kind === "hunk-header") return "";
    const lineNo = line.newLineNo;
    if (lineNo === undefined) return " ".repeat(BLAME_COL_WIDTH);
    const bl = blameLookup().get(lineNo);
    if (!bl) return " ".repeat(BLAME_COL_WIDTH);
    const rawAuthor = bl.author.normalize("NFC");
    const author = rawAuthor.length > 12 ? `${rawAuthor.slice(0, 11)}\u2026` : rawAuthor;
    return `${bl.shortHash} ${author} `.padEnd(BLAME_COL_WIDTH);
  };

  // ── Title ──────────────────────────────────────────────────────────
  const titleParts = createMemo(() => {
    const src = props.target.source;
    const sourceLabel =
      src === "commit"
        ? props.target.commitHash.slice(0, 7)
        : src === "stash"
          ? `stash:${props.target.commitHash.slice(0, 7)}`
          : src === "range"
            ? `${(props.target.base ?? "").slice(0, 7)}..${props.target.commitHash.slice(0, 7)}`
            : src;
    const counter =
      props.target.fileList.length > 1 ? `[${props.target.fileIndex + 1}/${props.target.fileList.length}]` : "";
    const modeLabel = fullFileMode()
      ? VIEW_MODE_TITLE_LABEL[viewMode()]
        ? `file · ${VIEW_MODE_TITLE_LABEL[viewMode()]}`
        : "file"
      : VIEW_MODE_TITLE_LABEL[viewMode()] || "unified";
    return buildDiffTitleParts(
      props.target.filePath,
      sourceLabel,
      counter,
      modeLabel,
      dialogWidth(),
      `Diff${TITLE_SEP}`.length,
    );
  });

  /** Keep Diff-specific counter, source, path, and current view mode. */
  const titleElement = createMemo((): JSX.Element => {
    const p = titleParts();
    return (
      <DialogTitle
        segments={[
          { text: "Diff" },
          { text: p.counter },
          { text: p.source },
          { text: `${p.dirPrefix}${p.basename}`, emphasis: true },
          { text: p.mode },
        ]}
      />
    );
  });

  return (
    <DialogOverlay align="top" topOffset={2}>
      <box
        width={dialogWidth()}
        height={dialogHeight()}
        backgroundColor={t().background}
        flexDirection="column"
        paddingX={1}
        paddingY={1}
      >
        <DialogTitleBar title={titleElement()} onClose={props.onClose} />

        {/* Stats line: status · +additions −deletions · N lines */}
        <Show when={!loading() && !diff()?.isBinary && displayLines().length > 0}>
          <box flexDirection="row" height={1} flexShrink={0} paddingX={4}>
            <Show when={props.target.status}>
              <text wrapMode="none" fg={t().foregroundMuted}>
                {props.target.status}
              </text>
              <text wrapMode="none" fg={t().foregroundMuted}>
                {TITLE_SEP}
              </text>
            </Show>
            <Show when={diffStats().additions > 0}>
              <text wrapMode="none" fg={t().diffAdded}>
                {`+${diffStats().additions}`}
              </text>
              <Show when={diffStats().deletions > 0}>
                <text wrapMode="none" fg={t().foregroundMuted}>
                  {" "}
                </text>
              </Show>
            </Show>
            <Show when={diffStats().deletions > 0}>
              <text wrapMode="none" fg={t().diffRemoved}>
                {`-${diffStats().deletions}`}
              </text>
            </Show>
            <Show when={activeIsTruncated()}>
              <text wrapMode="none" fg={t().foregroundMuted}>
                {TITLE_SEP}
              </text>
              <text wrapMode="none" fg={t().foregroundMuted}>
                truncated
              </text>
            </Show>
          </box>
        </Show>
        <Show when={!loading() && !diff()?.isBinary && displayLines().length > 0}>
          <box height={1} flexShrink={0} />
        </Show>
        <Show when={loading() || (fullFileMode() && fileLoading())}>
          <box flexGrow={1} alignItems="center" justifyContent="center">
            <text fg={t().foregroundMuted}>{loading() ? BUSY.readingDiff : BUSY.readingFile}</text>
          </box>
        </Show>

        {/* Diff load error */}
        <Show when={!loading() && !fullFileMode() && !!diffError()}>
          <box flexGrow={1} flexDirection="column" justifyContent="center" paddingX={4} paddingY={2}>
            <MessageBox
              kind="error"
              title="Failed to load diff"
              message={diffError() ?? "Unknown error"}
              variant="dialog"
            />
          </box>
        </Show>

        <Show when={!fileLoading() && fullFileMode() && !!fileError()}>
          <box flexGrow={1} flexDirection="column" justifyContent="center" paddingX={4} paddingY={2}>
            <MessageBox
              kind="error"
              title="Failed to load file"
              message={fileError() ?? "Unknown error"}
              variant="dialog"
            />
          </box>
        </Show>

        {/* Binary file */}
        <Show when={!loading() && !fullFileMode() && !diffError() && diff()?.isBinary}>
          <box flexGrow={1} alignItems="center" justifyContent="center">
            <text fg={t().foregroundMuted}>Binary file — cannot display diff</text>
          </box>
        </Show>
        <Show when={!fileLoading() && fullFileMode() && !fileError() && fileContent()?.isBinary}>
          <box flexGrow={1} alignItems="center" justifyContent="center">
            <text fg={t().foregroundMuted}>Binary file — cannot display file</text>
          </box>
        </Show>

        {/* Empty diff */}
        <Show
          when={
            !loading() &&
            !fileLoading() &&
            !diffError() &&
            !fileError() &&
            !(fullFileMode() ? fileContent()?.isBinary : diff()?.isBinary) &&
            filteredLines().length === 0
          }
        >
          <box flexGrow={1} alignItems="center" justifyContent="center">
            <text fg={t().foregroundMuted}>{fullFileMode() ? "Empty file" : "No changes"}</text>
          </box>
        </Show>

        {/* Diff content */}
        <Show
          when={
            !loading() &&
            !fileLoading() &&
            !diffError() &&
            !fileError() &&
            !(fullFileMode() ? fileContent()?.isBinary : diff()?.isBinary) &&
            filteredLines().length > 0
          }
        >
          <scrollbox
            ref={(el: ScrollBoxRenderable) => {
              scrollboxRef = el;
              attachScrollListener(el);
            }}
            flexGrow={1}
            flexShrink={1}
            minHeight={0}
            scrollY
            scrollX={false}
            verticalScrollbarOptions={{ visible: false }}
          >
            <box flexDirection="column" paddingX={4}>
              {/* Top spacer — maintains scroll position for offscreen lines above */}
              <box height={windowSlice().topRows} />

              <For each={windowedLines()}>
                {line => (
                  <DiffLineRow
                    line={line}
                    showBlame={showBlame()}
                    blameAnnotation={blameAnnotation}
                    maxOldLineNo={maxOldLineNo()}
                    maxNewLineNo={maxNewLineNo()}
                    dialogWidth={dialogWidth()}
                    t={t()}
                  />
                )}
              </For>

              {/* Bottom spacer — maintains total content height for offscreen lines below */}
              <box height={windowSlice().bottomRows} />
            </box>
          </scrollbox>
        </Show>

        {/* Footer with keybinds */}
        <DialogFooter
          left={
            <>
              <Show when={blameLoading()}>
                <text flexShrink={0} wrapMode="none" fg={t().accent}>
                  {SPINNER_FRAMES[spinnerFrame()]}
                </text>
                <text flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
                  {` ${BUSY.readingBlame}`}
                </text>
              </Show>
              <Show when={!!blameError()}>
                <text flexShrink={0} wrapMode="none" fg={t().error}>
                  blame error
                </text>
              </Show>
            </>
          }
        >
          <Show when={hasMultipleFiles()}>
            <KeyHint
              key={"\u2190"}
              desc=" previous file"
              disabled={props.target.fileIndex === 0}
              onClick={props.target.fileIndex > 0 ? () => navigateFile(-1) : undefined}
            />
            <KeyHintSeparator />
            <KeyHint
              key={"\u2192"}
              desc=" next file"
              disabled={props.target.fileIndex === props.target.fileList.length - 1}
              onClick={props.target.fileIndex < props.target.fileList.length - 1 ? () => navigateFile(1) : undefined}
            />
            <KeyHintSeparator />
          </Show>
          <KeyHint key="b" desc={showBlame() ? " hide" : " blame"} onClick={toggleBlame} />
          <KeyHintSeparator />
          <KeyHint key="v" desc={fullFileMode() ? " hunks" : " file"} onClick={toggleFullFile} />
          <KeyHintSeparator />
          <KeyHint key="c" desc=" view" onClick={cycleViewMode} />
          <KeyHintSeparator />
          <KeyHint key="w" desc={wrapEnabled() ? " nowrap" : " wrap"} onClick={toggleWrap} />
        </DialogFooter>
      </box>
    </DialogOverlay>
  );
}
