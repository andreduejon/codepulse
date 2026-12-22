import type { ScrollBoxRenderable } from "@opentui/core";
import { createEffect, createMemo, createSignal, For, type JSX, on, onCleanup, Show } from "solid-js";
import { isUncommittedBlame, oldLineOf } from "../../../core/git/diff";
import type { BlameLine, DiffTarget, FileContent, FileDiff } from "../../../core/git/types";
import { useGit } from "../../context/ports";
import { useAppState } from "../../context/state";
import { useQuit } from "../../hooks/use-quit";
import { useScrollWindow } from "../../hooks/use-scroll-window";
import { useT } from "../../hooks/use-t";
import { useTerminalDimensions } from "../../hooks/use-terminal-dimensions";
import { useModalKeys } from "../../keyboard/dispatcher";
import {
  type AbortableRequestState,
  abortActiveRequest,
  finishAbortableRequest,
  isActiveAbortableRequest,
  startAbortableRequest,
} from "../../utils/abortable-request";
import { BUSY } from "../../utils/busy-text";
import { cellWidth, showControls, truncateCells } from "../../utils/terminal-text";
import { type KeyHintItem, KeyHintList, useSpinner } from "../key-hint";
import MessageBox from "../message-box";
import { DialogFooter, DialogOverlay, DialogTitle, DialogTitleBar, getStandardDialogFrame } from "./dialog-chrome";
import { BLAME_COL_WIDTH, DiffLineRow } from "./diff-line-row";
import {
  buildDisplayLines,
  buildFileDisplayLines,
  computeDiffStats,
  type DisplayLine,
  expandWithContinuations,
  gutterWidth,
} from "./diff-utils";
import { handleLogScrollKey } from "./log-view";
import { buildDiffTitleParts, TITLE_SEP } from "./title-utils";

/** The view hints at their widest labels: the footer's lines are decided from them. */
const WIDEST_VIEW_HINTS = [
  { key: "b", desc: " blame" },
  { key: "v", desc: " hunks" },
  { key: "c", desc: " view" },
  { key: "w", desc: " nowrap" },
];
/** The dialog's padding (1) and the footer's (4), on both sides. */
const DIALOG_FOOTER_INSET = 10;
/** The hints' width as the footer draws them, ` · ` between. */
const hintsWidth = (hints: readonly KeyHintItem[]) =>
  hints.reduce((sum, h) => sum + String(h.key).length + String(h.desc).length, 0) + Math.max(0, hints.length - 1) * 3;

type DiffViewMode = "mixed" | "new" | "old";
const VIEW_MODE_CYCLE: DiffViewMode[] = ["mixed", "new", "old"];
/** Label shown in the title bar for the current mode (empty for default unified view). */
const VIEW_MODE_TITLE_LABEL: Record<DiffViewMode, string> = { mixed: "", new: "new only", old: "old only" };

interface DiffBlameDialogProps {
  target: DiffTarget;
  onClose: () => void;
  /** Navigate to a different file within the same commit (left/right arrows). */
  onNavigate: (target: DiffTarget) => void;
}

export default function DiffBlameDialog(props: Readonly<DiffBlameDialogProps>) {
  const quit = useQuit();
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
  const [viewMode, setViewMode] = createSignal<DiffViewMode>("mixed");
  const [fullFileMode, setFullFileMode] = createSignal(false);
  /** Whether line wrapping is enabled (default on). */
  const [wrapEnabled, setWrapEnabled] = createSignal(true);
  const diffRequestState: AbortableRequestState = { currentId: 0, abortCtrl: null };
  const fileRequestState: AbortableRequestState = { currentId: 0, abortCtrl: null };
  const blameRequestState: AbortableRequestState = { currentId: 0, abortCtrl: null };
  let fileFetchedForKey: string | null = null;
  /** Tracks which target already triggered lazy blame fetch. */
  let blameFetchedForKey: string | null = null;
  let scrollboxRef: ScrollBoxRenderable | undefined;
  /** A quiet read's lines replace the ones shown: the scroll stays where it is. */
  let keepScroll = false;

  const targetKey = () =>
    `${props.target.source}:${props.target.base ?? ""}:${props.target.commitHash}:${props.target.filePath}`;
  const fileFetched = () => fileFetchedForKey === targetKey();
  const blameFetched = () => blameFetchedForKey === targetKey();

  const runRequest = async <T,>(opts: {
    slot: AbortableRequestState;
    fetch: (signal: AbortSignal) => Promise<T>;
    setData: (value: T) => void;
    empty: T;
    setLoading: (busy: boolean) => void;
    setError: (err: string | null) => void;
    /** What shows stays until the answer replaces it: no "reading", and the scroll where it is. */
    quiet?: boolean;
  }) => {
    const request = startAbortableRequest(opts.slot);
    if (!opts.quiet) opts.setLoading(true);
    opts.setError(null);
    const setData = (value: T) => {
      keepScroll = !!opts.quiet;
      try {
        opts.setData(value);
      } finally {
        keepScroll = false;
      }
    };
    try {
      const result = await opts.fetch(request.controller.signal);
      if (isActiveAbortableRequest(opts.slot, request)) setData(result);
    } catch (err) {
      if (isActiveAbortableRequest(opts.slot, request)) {
        setData(opts.empty);
        opts.setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      // A quiet read ends a read it replaced too.
      if (isActiveAbortableRequest(opts.slot, request)) opts.setLoading(false);
      finishAbortableRequest(opts.slot, request);
    }
  };

  const readDiff = (quiet = false) => {
    const { commitHash, filePath, source, base } = props.target;
    void runRequest({
      slot: diffRequestState,
      fetch: signal => git.getFileDiff(state.repoPath(), commitHash, filePath, source, signal, base),
      setData: setDiff,
      empty: null,
      setLoading,
      setError: setDiffError,
      quiet,
    });
  };

  // Re-fetch blame when navigating files if blame is visible
  createEffect(() => {
    props.target;
    fileFetchedForKey = null;
    // Reset blame data for new file (but preserve visibility toggle)
    blameFetchedForKey = null;
    abortActiveRequest(fileRequestState);
    abortActiveRequest(blameRequestState);
    setFileContent(null);
    setFileLoading(false);
    setBlameLines([]);
    setBlameLoading(false);
    setFileError(null);
    setBlameError(null);
    readDiff();
  });

  const fetchFileContent = (quiet = false) => {
    if (fileFetched()) return;
    fileFetchedForKey = targetKey();
    const { commitHash, filePath, source, base } = props.target;
    void runRequest({
      slot: fileRequestState,
      fetch: signal => git.getFileContent(state.repoPath(), commitHash, filePath, source, signal, base),
      setData: setFileContent,
      empty: null,
      setLoading: setFileLoading,
      setError: setFileError,
      quiet,
    });
  };

  // ── Lazy blame fetch ───────────────────────────────────────────────
  const fetchBlame = (quiet = false) => {
    if (blameFetched()) return;
    blameFetchedForKey = targetKey();
    const { commitHash, filePath, source, base } = props.target;
    void runRequest({
      slot: blameRequestState,
      fetch: signal => git.getFileBlame(state.repoPath(), commitHash, filePath, source, signal, base),
      setData: setBlameLines,
      empty: [],
      setLoading: setBlameLoading,
      setError: setBlameError,
      quiet,
    });
  };

  // An uncommitted file's diff, whole file and blame are read again with the working tree (a refresh, the Uncommitted
  // row gone with the last change), quietly: else the diff stays the file as it was, beside a blame of the file now.
  createEffect(
    on(
      [state.workingTreeReads, state.commits],
      () => {
        const { source } = props.target;
        if (source !== "unstaged" && source !== "staged" && source !== "untracked") return;
        fileFetchedForKey = null;
        blameFetchedForKey = null;
        readDiff(true);
        if (fullFileMode()) fetchFileContent(true);
        if (showBlame()) fetchBlame(true);
      },
      { defer: true },
    ),
  );

  createEffect(() => {
    props.target;
    if (fullFileMode() && !fileFetched()) fetchFileContent();
  });
  createEffect(() => {
    props.target;
    if (showBlame() && !blameFetched()) fetchBlame();
  });

  onCleanup(() => {
    abortActiveRequest(diffRequestState);
    abortActiveRequest(fileRequestState);
    abortActiveRequest(blameRequestState);
  });

  // ── Derived display data ───────────────────────────────────────────
  const displayLines = createMemo(() => {
    const d = diff();
    return d ? buildDisplayLines(d) : ([] as DisplayLine[]);
  });
  const fileDisplayLines = createMemo(() => {
    const file = fileContent();
    return file ? buildFileDisplayLines(file, diff() ?? undefined) : ([] as DisplayLine[]);
  });
  const activeLines = () => (fullFileMode() ? fileDisplayLines() : displayLines());
  const activeIsTruncated = () => (fullFileMode() ? (fileContent()?.truncated ?? false) : (diff()?.truncated ?? false));
  // Compute +additions / -deletions from the (potentially truncated) diff
  const diffStats = createMemo(() => {
    const d = diff();
    return d ? computeDiffStats(d.hunks) : { additions: 0, deletions: 0 };
  });

  // Compute max line numbers for gutter sizing
  const maxLineNos = createMemo(() => {
    let oldMax = 0;
    let newMax = 0;
    for (const line of activeLines()) {
      if (line.oldLineNo !== undefined && line.oldLineNo > oldMax) oldMax = line.oldLineNo;
      if (line.newLineNo !== undefined && line.newLineNo > newMax) newMax = line.newLineNo;
    }
    return { old: oldMax, new: newMax };
  });

  // Declared before contentWidth/lineWindow to avoid TDZ in createMemo.
  const dialogFrame = createMemo(() => getStandardDialogFrame(dimensions()));
  const dialogWidth = () => dialogFrame().width;
  const dialogHeight = () => dialogFrame().height;

  // Filter lines based on view mode (mixed / new only / old only)
  const filteredLines = createMemo(() => {
    const mode = viewMode();
    const lines = activeLines();
    if (mode === "mixed") return lines;
    return lines.filter(l => (mode === "new" ? l.kind !== "delete" : l.kind !== "add"));
  });

  /**
   * Width available for line content inside the scrollbox:
   *   dialogWidth - paddingX*2 (4) - gutter - prefix " + " (4) - blame col (conditional)
   * The gutter is 2*gutterWidth + 1 space. We add a small safety margin of 2.
   */
  const contentWidth = createMemo(() => {
    const gutterW = gutterWidth(maxLineNos().old) + 1 + gutterWidth(maxLineNos().new);
    const blameW = showBlame() ? BLAME_COL_WIDTH : 0;
    return Math.max(20, dialogWidth() - 8 - blameW - gutterW - 4 - 2);
  });

  /** Lines with wrapping applied (or raw filtered lines when wrap is off). */
  const visibleLines = createMemo(() =>
    wrapEnabled() ? expandWithContinuations(filteredLines(), contentWidth()) : filteredLines(),
  );
  const blameLookup = createMemo(() => new Map(blameLines().map(bl => [bl.lineNo, bl])));
  const blameSpinner = useSpinner(blameLoading);

  const lineWindow = useScrollWindow({
    count: () => visibleLines().length,
    screenHeight: dialogHeight,
    overscan: 30,
  });
  /** The actual lines to render (windowed slice). */
  const windowedLines = createMemo(() => {
    const { start, end } = lineWindow.range();
    return visibleLines().slice(start, end);
  });

  createEffect(() => {
    filteredLines();
    if (!keepScroll) scrollboxRef?.scrollTo(0);
  });

  // ── File navigation ────────────────────────────────────────────────
  const hasMultipleFiles = () => props.target.fileList.length > 1;
  const navigateFile = (direction: -1 | 1) => {
    const newIndex = props.target.fileIndex + direction;
    if (newIndex < 0 || newIndex >= props.target.fileList.length) return;
    props.onNavigate({
      commitHash: props.target.commitHash,
      filePath: props.target.fileList[newIndex],
      source: props.target.source,
      status: props.target.statuses?.[newIndex],
      fileList: props.target.fileList,
      ...(props.target.statuses ? { statuses: props.target.statuses } : {}),
      fileIndex: newIndex,
      ...(props.target.base ? { base: props.target.base } : {}),
    });
  };

  const toggleBlame = () => {
    if (!blameFetched()) fetchBlame();
    setShowBlame(v => !v);
  };
  const cycleViewMode = () =>
    setViewMode(prev => VIEW_MODE_CYCLE[(VIEW_MODE_CYCLE.indexOf(prev) + 1) % VIEW_MODE_CYCLE.length]);
  const toggleFullFile = () => setFullFileMode(v => !v);
  const toggleWrap = () => setWrapEnabled(v => !v);

  // ── Keyboard navigation ────────────────────────────────────────────
  useModalKeys(e => {
    if (e.eventType === "release") return;
    if (handleLogScrollKey(e, scrollboxRef, dialogHeight() - 6)) {
      e.preventDefault();
      return;
    }
    switch (e.name) {
      case "q":
        e.preventDefault();
        quit();
        break;
      case "escape":
        e.preventDefault();
        props.onClose();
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

  /** Staged changes are blamed on HEAD, the diff's old side: a line is matched through the diff, and an added one has none. */
  const blameOf = (line: DisplayLine): BlameLine | undefined => {
    if (line.newLineNo === undefined) return undefined;
    if (props.target.source !== "staged") return blameLookup().get(line.newLineNo);
    const d = diff();
    const old = d ? oldLineOf(d, line.newLineNo) : undefined;
    return old === undefined ? undefined : blameLookup().get(old);
  };

  const blameAnnotation = (line: DisplayLine): string => {
    if (!showBlame() || line.kind === "hunk-header") return "";
    const bl = blameOf(line);
    if (!bl || isUncommittedBlame(bl)) return " ".repeat(BLAME_COL_WIDTH);
    const author = truncateCells(bl.author.normalize("NFC"), 12);
    const annotation = `${bl.shortHash} ${author} `;
    return annotation + " ".repeat(Math.max(0, BLAME_COL_WIDTH - cellWidth(annotation)));
  };

  /** Keep Diff-specific counter, source, path, and current view mode. */
  const titleElement = createMemo((): JSX.Element => {
    const src = props.target.source;
    const sourceLabel =
      src === "commit"
        ? props.target.commitHash.slice(0, 7)
        : src === "stash"
          ? `stash:${props.target.commitHash.slice(0, 7)}`
          : src === "range"
            ? `${(props.target.base ?? "").slice(0, 7)}..${props.target.commitHash.slice(0, 7)}`
            : src;
    const counter = hasMultipleFiles() ? `[${props.target.fileIndex + 1}/${props.target.fileList.length}]` : "";
    const label = VIEW_MODE_TITLE_LABEL[viewMode()];
    const modeLabel = fullFileMode() ? (label ? `file · ${label}` : "file") : label || "unified";
    const p = buildDiffTitleParts(
      showControls(props.target.filePath),
      sourceLabel,
      counter,
      modeLabel,
      dialogWidth(),
      `Diff${TITLE_SEP}`.length,
    );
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

  const placeholder = () => {
    if (loading() || (fullFileMode() && fileLoading()))
      return { kind: "text" as const, text: loading() ? BUSY.readingDiff : BUSY.readingFile };
    if (!fullFileMode() && diffError())
      return { kind: "error" as const, title: "Failed to load diff", message: diffError() ?? "Unknown error" };
    if (fullFileMode() && fileError())
      return { kind: "error" as const, title: "Failed to load file", message: fileError() ?? "Unknown error" };
    if (fullFileMode() ? fileContent()?.isBinary : diff()?.isBinary)
      return {
        kind: "text" as const,
        text: fullFileMode() ? "Binary file — cannot display file" : "Binary file — cannot display diff",
      };
    if (filteredLines().length === 0)
      return { kind: "text" as const, text: fullFileMode() ? "Empty file" : "No changes" };
    return null;
  };

  const fileHints = (): KeyHintItem[] =>
    hasMultipleFiles()
      ? [
          {
            key: "\u2190",
            desc: " previous file",
            disabled: props.target.fileIndex === 0,
            onClick: props.target.fileIndex > 0 ? () => navigateFile(-1) : undefined,
          },
          {
            key: "\u2192",
            desc: " next file",
            disabled: props.target.fileIndex === props.target.fileList.length - 1,
            onClick: props.target.fileIndex < props.target.fileList.length - 1 ? () => navigateFile(1) : undefined,
          },
        ]
      : [];
  const viewHints = (): KeyHintItem[] => [
    { key: "b", desc: showBlame() ? " hide" : " blame", onClick: toggleBlame },
    { key: "v", desc: fullFileMode() ? " hunks" : " file", onClick: toggleFullFile },
    { key: "c", desc: " view", onClick: cycleViewMode },
    { key: "w", desc: wrapEnabled() ? " nowrap" : " wrap", onClick: toggleWrap },
  ];
  /**
   * The file hints on a line of their own above the rest when both don't fit beside each other (80 columns), decided
   * from the widest labels (blame, hunks, nowrap), so a toggle never moves the footer.
   */
  const footerTwoLines = () =>
    hasMultipleFiles() &&
    hintsWidth(fileHints()) + 3 + hintsWidth(WIDEST_VIEW_HINTS) > dialogWidth() - DIALOG_FOOTER_INSET;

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
                {`${props.target.status}${TITLE_SEP}`}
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
                {`${TITLE_SEP}truncated`}
              </text>
            </Show>
          </box>
          <box height={1} flexShrink={0} />
        </Show>

        {/* Empty diff */}
        <Show
          when={placeholder()}
          fallback={
            <scrollbox
              ref={(el: ScrollBoxRenderable) => {
                scrollboxRef = el;
                lineWindow.attach(el);
              }}
              flexGrow={1}
              flexShrink={1}
              minHeight={0}
              scrollY
              scrollX={false}
              verticalScrollbarOptions={{ visible: false }}
            >
              <box flexDirection="column" paddingX={4}>
                <box height={lineWindow.before()} />
                <For each={windowedLines()}>
                  {line => (
                    <DiffLineRow
                      line={line}
                      showBlame={showBlame()}
                      blameAnnotation={blameAnnotation}
                      maxOldLineNo={maxLineNos().old}
                      maxNewLineNo={maxLineNos().new}
                      dialogWidth={dialogWidth()}
                      t={t()}
                    />
                  )}
                </For>
                <box height={lineWindow.after()} />
              </box>
            </scrollbox>
          }
        >
          {state =>
            state().kind === "error" ? (
              <box flexGrow={1} flexDirection="column" justifyContent="center" paddingX={4} paddingY={2}>
                <MessageBox
                  kind="error"
                  title={(state() as { title: string }).title}
                  message={(state() as { message: string }).message}
                  variant="dialog"
                />
              </box>
            ) : (
              <box flexGrow={1} alignItems="center" justifyContent="center">
                <text fg={t().foregroundMuted}>{(state() as { text: string }).text}</text>
              </box>
            )
          }
        </Show>

        {/* Footer with keybinds */}
        <DialogFooter
          left={
            <>
              <Show when={blameLoading()}>
                <text flexShrink={0} wrapMode="none" fg={t().accent}>
                  {blameSpinner()}
                </text>
                <text flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
                  {` ${BUSY.readingBlame}`}
                </text>
              </Show>
              <Show when={showBlame() && !!blameError()}>
                <text flexShrink={0} wrapMode="none" fg={t().error}>
                  blame error
                </text>
              </Show>
            </>
          }
        >
          <Show when={footerTwoLines()} fallback={<KeyHintList hints={[...fileHints(), ...viewHints()]} />}>
            <box flexDirection="column" alignItems="flex-end" flexShrink={0}>
              <box flexDirection="row">
                <KeyHintList hints={fileHints()} />
              </box>
              <box flexDirection="row">
                <KeyHintList hints={viewHints()} />
              </box>
            </box>
          </Show>
        </DialogFooter>
      </box>
    </DialogOverlay>
  );
}
