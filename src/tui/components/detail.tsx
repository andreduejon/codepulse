import { MouseButton, type MouseEvent, type Renderable } from "@opentui/core";
import { createMemo, For, type JSX, Show } from "solid-js";
import type { Commit, GraphRow } from "../../core/git/types";
import { isUncommittedHash } from "../../core/git/types";
import { UNCOMMITTED_PLACEHOLDER } from "../constants";
import { useAppState } from "../context/state";
import { createDetailMemory, createRememberedSignal } from "../hooks/detail-memory";
import { useBannerScroll } from "../hooks/use-banner-scroll";
import { useClipboard } from "../hooks/use-clipboard";
import { type CopyableField, useDetailCursor } from "../hooks/use-detail-cursor";
import { useStashState } from "../hooks/use-stash-state";
import { useT } from "../hooks/use-t";
import { useTerminalDimensions } from "../hooks/use-terminal-dimensions";
import type { DetailNavRef } from "../types/detail-nav-ref";
import { formatDateTime } from "../utils/date";
import { isCursored as _isCursored, itemHighlightBg as _itemHighlightBg } from "../utils/detail-cursor";
import { scrolledCells } from "../utils/terminal-text";
import { ProviderDetailTabs } from "./detail-provider-tabs";
import { DetailRefs } from "./detail-refs";
import { CopyableRow, type DetailRowsView, InteractiveCommitEntry, InteractiveSectionHeader } from "./detail-rows";
import { cursoredItemText } from "./detail-scroll";
import type { DetailViewProps } from "./detail-types";
import { detailUsableWidth } from "./detail-types";
import FileListView from "./file-list-view";
import type { StashFileRowData } from "./stash-entry";
import { StashEntry } from "./stash-entry";

export default function CommitDetailView(props: Readonly<DetailViewProps>) {
  const { state, actions } = useAppState();
  const t = useT();
  const dimensions = useTerminalDimensions();

  const commit = () => (props.commit ? props.commit() : state.selectedCommit());
  const detail = () => (props.detail ? props.detail() : state.commitDetail());
  const row = () => (props.row ? props.row() : state.selectedRow());
  // biome-ignore lint/style/noNonNullAssertion: safe inside <Show when={commit()}> guard
  const r = (): GraphRow => row()!;

  const commitMap = createMemo(() => new Map<string, Commit>(state.graphRows().map(gr => [gr.commit.hash, gr.commit])));
  /** Get the first tag name for a commit hash, or null if none */
  const getTagForHash = (hash: string): string | null =>
    commitMap()
      .get(hash)
      ?.refs.find(ref => ref.type === "tag")?.name ?? null;

  // ── Cursor-aware banner scroll for long text ──────────────────────
  // Only the currently-cursored item scrolls when its text overflows.
  const panelUsableWidth = () => detailUsableWidth(props.contentWidth, dimensions().width);
  /** Open sections, folders and tab views, kept by the app (or by this view when it runs alone, as in tests). */
  const memory = props.memory ?? createDetailMemory();
  const commitHash = () => commit()?.hash ?? "";
  // Collapsible sections: open again for every other commit.
  const [childrenExpanded, setChildrenExpanded] = createRememberedSignal(
    memory,
    "info.children",
    commitHash,
    () => true,
  );
  const [parentsExpanded, setParentsExpanded] = createRememberedSignal(memory, "info.parents", commitHash, () => true);

  /** Children excluding the synthetic uncommitted node (shown in graph, not in detail). */
  const filteredChildren = createMemo(() => {
    const gr = row();
    if (!gr) return [];
    return gr.children
      .map((hash, i) => ({ hash, branch: gr.childBranches[i], color: gr.childColors[i] }))
      .filter(c => !isUncommittedHash(c.hash));
  });

  // Active tab for committed commits: "info" | "files" | "stashes"
  const activeTab = () => state.detailActiveTab();
  // Whether to show committer info (only when different from author)
  const showCommitter = () => {
    const c = commit();
    return !!c && (c.committer !== c.author || c.committerEmail !== c.authorEmail);
  };
  // Whether the selected commit is the synthetic uncommitted-changes node
  const isUncommitted = () => isUncommittedHash(commit()?.hash ?? "");
  // ── Clipboard copy with "✓ copied" feedback ────────────────────────
  const { copiedId: copiedField, copyToClipboard } = useClipboard<CopyableField>();

  /** Get the text to copy for a given copyable field. */
  const getCopyableText = (field: CopyableField): string => {
    const c = commit();
    if (!c) return "";
    switch (field) {
      case "hash":
        return c.hash;
      case "author":
        return `${c.author} <${c.authorEmail}>`;
      case "date":
        return formatDateTime(c.authorDate);
      case "committer":
        return `${c.committer} <${c.committerEmail}>`;
      case "commitDate":
        return formatDateTime(c.commitDate);
      case "subject":
        return c.subject;
      case "body":
        return detail()?.body ?? "";
    }
  };

  const stashState = useStashState(commit, memory);
  // Element refs for each interactive item, indexed by flat item position.
  // Populated via ref callbacks on each rendered interactive item, used by
  // use-keyboard-navigation to call scrollElementIntoView after cursor moves.
  const itemRefs: Renderable[] = [];

  // Must follow stashState/expanded signals because useDetailCursor creates eager memos.
  const { interactiveItems, findItemIndex, activateCurrentItem } = useDetailCursor({
    state,
    actions,
    navRef: props.navRef,
    itemRefs,
    row,
    commit,
    detail,
    activeTab,
    filteredChildren,
    childrenExpanded,
    parentsExpanded,
    ...stashState,
    setChildrenExpanded,
    setParentsExpanded,
    copyToClipboard,
    getCopyableText,
    onJumpToCommit: props.onJumpToCommit,
    onOpenDiff: props.onOpenDiff,
  });

  /** Compute the visible width and text for the currently-cursored item.
   *  Returns null if the item doesn't need scrolling (section-header or text fits). */
  const cursoredTextInfo = createMemo((): { text: string; visibleWidth: number } | null => {
    if (!state.detailFocused()) return null;
    const item = interactiveItems()[state.detailCursorIndex()];
    if (!item) return null;
    return cursoredItemText(item, panelUsableWidth(), {
      row: row(),
      getTagForHash,
      stashLabel: index => {
        const stash = stashState.stashEntries()[index];
        return stash ? (stash.refs[0]?.name ?? "stash") : null;
      },
      stashTreeRows: stashState.getStashFileTreeRows,
      stashFileWidths: stashState.getStashFileWidths,
      copyableText: getCopyableText,
    });
  });

  // Drive banner scroll via shared hook — overflow is derived from cursoredTextInfo
  const bannerOverflow = createMemo(() => {
    const info = cursoredTextInfo();
    return info ? Math.max(0, info.text.length - info.visibleWidth) : 0;
  });
  const bannerOffset = useBannerScroll(bannerOverflow, { key: () => cursoredTextInfo()?.text });
  const scrolledText = (active: boolean, text: string): string | null => {
    if (!active) return null;
    const info = cursoredTextInfo();
    if (!info || info.text !== text) return null;
    const off = bannerOffset();
    return scrolledCells(text, off, info.visibleWidth);
  };

  // Highlight helpers — thin wrappers binding local state/theme
  const itemHighlightBg = (itemIndex: number) => _itemHighlightBg(state, t(), itemIndex);
  const isCursored = (itemIndex: number) => _isCursored(state, itemIndex);
  const activateMouseItem = (event: MouseEvent, itemIndex: number) => {
    if (!props.mouseEnabled || event.button !== MouseButton.LEFT || itemIndex < 0) return;
    event.preventDefault();
    event.stopPropagation();
    props.onMouseFocus?.();
    actions.setDetailCursorIndex(itemIndex);
    activateCurrentItem();
  };

  const rowsView: DetailRowsView = {
    mouseEnabled: () => props.mouseEnabled,
    findItemIndex,
    isCursored,
    highlightBg: itemHighlightBg,
    activate: activateMouseItem,
    copiedField,
    scrolledCopyableText: field => scrolledText(isCursored(findItemIndex("copyable", field)), getCopyableText(field)),
    bannerScroll: text => {
      const info = cursoredTextInfo();
      return info && info.text === text ? { visibleWidth: info.visibleWidth, bannerOffset: bannerOffset() } : null;
    },
    getTagForHash,
  };

  const infoField = (opts: {
    label: string;
    field: CopyableField;
    value: () => string | undefined;
    spaced?: boolean;
    fallback?: JSX.Element;
    fg?: string;
    wrapMode?: "none" | "word";
  }) => (
    <>
      {opts.spaced !== false ? <box height={1} /> : null}
      {/* ── Metadata block (subheaders with copyable values) ── */}
      <text fg={t().accent} wrapMode="none">
        <strong>{opts.label}</strong>
      </text>
      <Show
        when={!isUncommitted()}
        fallback={
          opts.fallback ?? (
            <text fg={t().foregroundMuted} wrapMode="none">
              {UNCOMMITTED_PLACEHOLDER}
            </text>
          )
        }
      >
        <CopyableRow
          view={rowsView}
          field={opts.field}
          fg={opts.fg}
          wrapMode={opts.wrapMode}
          ref={(el: Renderable) => {
            itemRefs[findItemIndex("copyable", opts.field)] = el;
          }}
        >
          {opts.value()}
        </CopyableRow>
      </Show>
    </>
  );

  const relationSection = (opts: {
    title: string;
    section: "children" | "parents";
    type: "child" | "parent";
    expanded: () => boolean;
    entries: () => { hash: string; branch: string; color: number }[];
  }) => (
    <Show when={opts.entries().length > 0}>
      <InteractiveSectionHeader
        view={rowsView}
        title={opts.title}
        count={opts.entries().length}
        expanded={opts.expanded()}
        section={opts.section}
        ref={(el: Renderable) => {
          itemRefs[findItemIndex("section-header", opts.section)] = el;
        }}
      />
      <Show when={opts.expanded()}>
        <For each={opts.entries()}>
          {(entry, i) => (
            <InteractiveCommitEntry
              view={rowsView}
              hash={entry.hash}
              entryIndex={i()}
              type={opts.type}
              branchName={entry.branch}
              colorIndex={entry.color}
              ref={(el: Renderable) => {
                itemRefs[findItemIndex(opts.type, undefined, i())] = el;
              }}
            />
          )}
        </For>
      </Show>
      <box height={1} />
    </Show>
  );

  return (
    <box flexDirection="column" flexGrow={1}>
      <Show
        when={commit()}
        fallback={
          <box flexGrow={1} alignItems="center" justifyContent="center">
            <text fg={t().foregroundMuted}>No commit selected</text>
          </box>
        }
      >
        {c => (
          <>
            {/* ══════════════ Info tab ══════════════ */}
            <Show when={activeTab() === "info"}>
              <DetailRefs commit={c()} row={r()} panelWidth={panelUsableWidth()} getTagForHash={getTagForHash} />
              {infoField({ label: "Commit", field: "hash", spaced: false, value: () => c().hash })}
              {infoField({ label: "Author", field: "author", value: () => `${c().author} <${c().authorEmail}>` })}
              {infoField({ label: "Date", field: "date", value: () => formatDateTime(c().authorDate) })}
              <Show when={!isUncommitted() && showCommitter()}>
                {infoField({
                  label: "Committer",
                  field: "committer",
                  value: () => `${c().committer} <${c().committerEmail}>`,
                })}
                {infoField({ label: "Commit date", field: "commitDate", value: () => formatDateTime(c().commitDate) })}
              </Show>
              {infoField({
                label: "Subject",
                field: "subject",
                value: () => c().subject,
                fallback: (
                  <text fg={t().foregroundMuted} wrapMode="word">
                    Staged and unstaged changes in working tree
                  </text>
                ),
              })}
              <Show when={!isUncommitted() && detail()?.body}>
                {infoField({
                  label: "Body",
                  field: "body",
                  value: () => detail()?.body,
                  fg: t().foregroundMuted,
                  wrapMode: "word",
                })}
              </Show>
              <box height={1} />
              {relationSection({
                title: "Children",
                section: "children",
                type: "child",
                expanded: childrenExpanded,
                entries: filteredChildren,
              })}
              {relationSection({
                title: "Parents",
                section: "parents",
                type: "parent",
                expanded: parentsExpanded,
                entries: () =>
                  r().parentHashes.map((hash, i) => ({
                    hash,
                    branch: r().parentBranches[i],
                    color: r().parentColors[i],
                  })),
              })}
            </Show>

            {/* ══════════════ Files tab ══════════════ */}
            <Show when={activeTab() === "files"}>
              <FileListView
                contentWidth={props.contentWidth}
                mouseEnabled={props.mouseEnabled}
                onMouseFocus={props.onMouseFocus}
                files={() => detail()?.files ?? []}
                loading={() => state.detailLoading()}
                commitHash={() => commit()?.hash ?? ""}
                diffSource={() => "commit"}
                subject={commitHash}
                memory={memory}
                navRef={props.navRef as DetailNavRef}
                onOpenDiff={props.onOpenDiff}
                scrollbox={props.scrollbox}
              />
            </Show>

            {/* ══════════════ Stashes tab ══════════════ */}
            <Show when={activeTab() === "stashes"}>
              <For each={stashState.stashEntries()}>
                {(stash, si) => {
                  const itemIdx = () => findItemIndex("stash-entry", stash.hash);
                  const label = () => stash.refs[0]?.name ?? "stash";
                  const stashFw = () => stashState.getStashFileWidths(stash.hash);
                  /** Pre-compute per-file row display data for StashEntry */
                  const fileRowsData = (): StashFileRowData[] =>
                    stashState.getStashFileTreeRows(stash.hash).map((treeRow, fi) => {
                      const fileItemIdx = findItemIndex(treeRow.isDir ? "stash-dir" : "stash-file", stash.hash, fi);
                      const fileCursored = isCursored(fileItemIdx);
                      return {
                        row: treeRow,
                        itemIndex: fileItemIdx,
                        cursored: fileCursored,
                        collapsed:
                          treeRow.isDir &&
                          (stashState.stashCollapsedDirs().get(stash.hash)?.has(treeRow.dirPath) ?? false),
                        highlightBg: itemHighlightBg(fileItemIdx),
                        scrolledName: scrolledText(fileCursored, treeRow.name),
                        ref: (el: Renderable) => {
                          itemRefs[fileItemIdx] = el;
                        },
                      };
                    });

                  return (
                    <StashEntry
                      mouseEnabled={props.mouseEnabled}
                      headerItemIndex={itemIdx()}
                      onActivate={index => {
                        if (!props.mouseEnabled || index < 0) return;
                        props.onMouseFocus?.();
                        actions.setDetailCursorIndex(index);
                        activateCurrentItem();
                      }}
                      stash={stash}
                      showSpacer={si() > 0}
                      expanded={stashState.expandedStashes().has(stash.hash)}
                      headerHighlightBg={itemHighlightBg(itemIdx())}
                      scrolledHeaderText={scrolledText(isCursored(itemIdx()), label())}
                      fileRows={fileRowsData()}
                      fileCount={stashState.stashFileCache().get(stash.hash)?.length}
                      addColWidth={stashFw().addColWidth}
                      delColWidth={stashFw().delColWidth}
                      totalAdd={stashFw().totalAdd}
                      totalDel={stashFw().totalDel}
                      headerRef={(el: Renderable) => {
                        itemRefs[itemIdx()] = el;
                      }}
                    />
                  );
                }}
              </For>
              {/* Show "no stashes" message when stash tab is empty */}
              <Show when={stashState.stashEntries().length === 0}>
                <box flexGrow={1} alignItems="center" justifyContent="center">
                  <text fg={t().foregroundMuted}>No stashes on this commit</text>
                </box>
              </Show>
            </Show>

            {/* ══════════════ Provider tabs ══════════════ */}
            <ProviderDetailTabs view={props} sha={c().hash} memory={memory} />
          </>
        )}
      </Show>
    </box>
  );
}
