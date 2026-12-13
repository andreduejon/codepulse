/**
 * GitHub's Pull requests tab: the open pull requests whose branch points at the commit (the graph's `PR #123` chips),
 * one row each with its number, title and age. Enter opens one: muted leaves with its branch and the one it would merge
 * into, its author and whether it is a draft, then the files it changed, as GitHub's Files changed shows them (between
 * where its branch left the target's and its head, read by Git); Enter on a file opens its diff. `o` opens the pull
 * request on GitHub. Only a commit that has one has the tab (as Stashes), so it never shows empty.
 *
 * Receives props directly (not via useContext): it may render during setup, before the AppStateContext.Provider
 * mounts (AGENTS.md rule 5).
 */
import type { MouseEvent } from "@opentui/core";
import { createEffect, createMemo, createSignal, For, Match, on, onCleanup, Switch, untrack } from "solid-js";
import type { DiffTarget } from "../../../core/git/types";
import type { GitHubPullRequest } from "../../../core/github/types";
import { FileTreeEntry } from "../../components/file-tree-entry";
import { useHoverTip } from "../../components/hover-tip";
import { ScrollingLabel } from "../../components/scrolling-label";
import type { MergePreview } from "../../graph/merge-preview";
import { createRememberedSignal } from "../../hooks/detail-memory";
import { useT } from "../../hooks/use-t";
import { BUSY } from "../../utils/busy-text";
import { formatDateTime, formatRelativeDate } from "../../utils/date";
import { buildDiffTarget } from "../../utils/diff-target";
import { ProviderActionRow, ProviderSummaryRow, useDetailRowMouse } from "../shared/detail-rows";
import { type DetailTabNavProps, toggleInSet, useDetailTree } from "../shared/detail-tree";
import { useOpenRowShortcut } from "../shared/open-row";
import { pullMark, pullWord } from "./legend";
import {
  createPullFilesReader,
  folderKey,
  type Loaded,
  type PullFiles,
  pullAction,
  pullKey,
  pullKeys,
  pullRows,
  RELOAD,
} from "./pulls-model";

export interface PullRequestsTabProps extends DetailTabNavProps {
  sha: string;
  pullRequestsAt: (sha: string) => GitHubPullRequest[];
  /** The ones merged or closed recently whose branch pointed at it: muted rows after the open ones, no files. */
  closedPullRequestsAt?: (sha: string) => GitHubPullRequest[];
  /** The Dashboard's pull request (its number): its row marked in `targetColor`, an open one's with the cursor. */
  target?: string;
  targetColor?: string;
  /**
   * Its files from Git; null when Git hasn't both its commits even after fetching them. `onFetch` says it fetches
   * them first.
   */
  loadFiles?: (pr: GitHubPullRequest, onFetch: () => void) => Promise<PullFiles | null>;
  /** Opens a file's diff; without it the files don't open (the Dashboard's details). */
  onOpenDiff?: (target: DiffTarget) => void;
  /** Previews the selected pull request's merge in the graph beside the tab; null clears it. */
  onMergePreview?: (preview: MergePreview | null) => void;
  /** Read the commit again (`Reload commit`): its runs and the open pull requests. */
  fetchCommitData?: (sha: string, force?: boolean) => Promise<void>;
  /** Why it cannot load; null when it can. */
  unavailableReason?: string | null;
  /** The provider is fetching. */
  loading?: boolean;
}

export function PullRequestsTab(props: Readonly<PullRequestsTabProps>) {
  const t = useT();
  /** A pull request's age shows its full date and time under the mouse. */
  const hoverTip = useHoverTip();
  const sha = () => props.sha;
  const [open, setOpen] = createRememberedSignal(props.memory, "pulls.open", sha, () => new Set<number>());
  const [collapsed, setCollapsed] = createRememberedSignal(
    props.memory,
    "pulls.collapsed",
    sha,
    () => new Set<string>(),
  );

  const pulls = () => props.pullRequestsAt(props.sha);
  const ended = () => props.closedPullRequestsAt?.(props.sha) ?? [];
  const [loaded, setLoaded] = createSignal<ReadonlyMap<string, Loaded>>(new Map());
  const reader = createPullFilesReader({
    get: version => untrack(loaded).get(version),
    set: (version, next) => setLoaded(map => new Map(map).set(version, next)),
  });
  // An opened pull request's files, read once per version; one Git hadn't is asked again with each change of the
  // provider's data (a Reload commit, a refresh).
  createEffect(() => {
    const load = props.loadFiles;
    for (const pr of pulls()) if (load && open().has(pr.number)) reader.want(pr, load);
  });

  const rows = createMemo(() =>
    pullRows({ pulls: pulls(), ended: ended(), open: open(), loaded: loaded(), collapsed: collapsed() }),
  );

  const reloadEnabled = () => !props.unavailableReason;
  const keys = createMemo(() => pullKeys(rows(), reloadEnabled()));
  const indexes = createMemo(() => new Map(keys().map((key, index) => [key, index])));
  const indexOf = (key: string) => indexes().get(key) ?? -1;
  const cursored = (key: string) => props.detailFocused() && props.detailCursorIndex() === indexOf(key);
  const current = () => {
    const key = keys()[props.detailCursorIndex()];
    return key === RELOAD ? RELOAD : rows().find(row => row.key === key);
  };
  /** The Dashboard's pull request: its row in the Dashboard's colour. */
  const isTarget = (pr: GitHubPullRequest) => !!props.target && props.target === String(pr.number);

  // The Dashboard's open pull request: the tab's focus starts on it each time the tab gets the keyboard, once (kept in
  // the memory), so the cursor moved from it stays where it was moved.
  const targetFocus = props.memory?.("targetFocus", () => ({ key: null as string | null })) ?? { key: null };
  createEffect(() => {
    const pr = pulls().find(isTarget);
    if (!props.detailFocused()) {
      targetFocus.key = null;
      return;
    }
    if (!pr) return;
    const key = `${props.sha}\u0000${pr.number}`;
    if (targetFocus.key === key) return;
    targetFocus.key = key;
    props.setDetailCursorIndex(indexOf(pullKey(pr)));
    props.navRef?.scrollToCursor?.();
  });

  const activate = () => {
    const row = current();
    if (row === RELOAD) {
      if (reloadEnabled() && !props.loading) void props.fetchCommitData?.(props.sha, true);
    } else if (row?.kind === "pull") setOpen(prev => toggleInSet(prev, row.pr.number));
    else if (row?.kind === "file" && row.row.isDir)
      setCollapsed(prev => toggleInSet(prev, folderKey(row.pr, row.row.dirPath)));
    else if (row?.kind === "file" && row.row.file)
      props.onOpenDiff?.(
        buildDiffTarget(row.pr.headSha, row.row.file.path, "range", row.loaded.files, row.loaded.mergeBase),
      );
    return false;
  };

  const mouse = useDetailRowMouse({
    mouseEnabled: () => props.mouseEnabled,
    onMouseFocus: props.onMouseFocus,
    setDetailCursorIndex: props.setDetailCursorIndex,
    activate,
    inert: key => key === RELOAD && (!reloadEnabled() || !!props.loading),
  });
  const tree = useDetailTree({
    navRef: props.navRef,
    keys,
    activate,
    detailCursorIndex: props.detailCursorIndex,
    setDetailCursorIndex: props.setDetailCursorIndex,
  });
  useOpenRowShortcut({
    navRef: props.navRef,
    detailFocused: props.detailFocused,
    url: () => {
      const row = current();
      return row && row !== RELOAD && row.kind !== "note" ? row.pr.url : null;
    },
    setDetailCursorShortcut: props.setDetailCursorShortcut,
  });
  createEffect(() =>
    props.setDetailCursorAction(
      props.detailFocused()
        ? pullAction(current(), { reload: reloadEnabled() && !props.loading, diff: !!props.onOpenDiff })
        : null,
    ),
  );

  // The graph previews the merge of the pull request the mouse is over or the cursor is on (it or its files), whichever
  // moved last: the mouse stays over a row after a click while the keys move on. None while neither is on one (the
  // cursor on Reload commit, the keyboard in the graph).
  const [byMouse, setByMouse] = createSignal(false);
  createEffect(on(mouse.hovered, () => setByMouse(true), { defer: true }));
  createEffect(on(props.detailCursorIndex, () => setByMouse(false), { defer: true }));
  createEffect(() => {
    const hovered = byMouse() ? pulls().find(pr => mouse.hovered() === pullKey(pr)) : undefined;
    const row = props.detailFocused() ? current() : undefined;
    const pr = hovered ?? (row && row !== RELOAD && row.kind !== "note" ? row.pr : undefined);
    props.onMergePreview?.(pr ? { head: pr.headSha, base: pr.baseSha, baseRef: pr.baseRef } : null);
  });
  onCleanup(() => props.onMergePreview?.(null));

  /** Its age (an open one's last update, an ended one's end) and its mark after it, as a run shows when and how. */
  const when = (pr: GitHubPullRequest) => {
    const at = pr.state === "open" ? pr.updatedAt : (pr.closedAt ?? "");
    const mark = pullMark(pr.state, pr.draft);
    return (
      <>
        <text
          selectable={!props.mouseEnabled}
          flexShrink={0}
          wrapMode="none"
          fg={t().foregroundMuted}
          onMouseOver={(event: MouseEvent) => hoverTip(event.target, at ? { text: formatDateTime(at) } : null)}
          onMouseOut={() => hoverTip(null)}
        >
          {at ? `  ${formatRelativeDate(at)} ` : "  "}
        </text>
        <text
          selectable={!props.mouseEnabled}
          flexShrink={0}
          wrapMode="none"
          fg={mark.color(t())}
          onMouseOver={(event: MouseEvent) => hoverTip(event.target, { text: pullWord(pr.state, pr.draft) })}
          onMouseOut={() => hoverTip(null)}
        >
          {mark.icon}
        </text>
      </>
    );
  };

  return (
    <box flexDirection="column" width="100%">
      <ProviderActionRow
        label="Reload commit"
        status={props.loading ? BUSY.fetchingRuns : ""}
        disabled={!reloadEnabled()}
        cursored={cursored(RELOAD)}
        mouseEnabled={props.mouseEnabled}
        rows={mouse}
        rowKey={RELOAD}
        index={() => indexOf(RELOAD)}
        rowRef={tree.ref(RELOAD)}
      />
      <ProviderSummaryRow label="total pull requests" count={pulls().length + ended().length} />
      <For each={rows()}>
        {row => (
          <Switch>
            <Match when={row.kind === "pull" && row}>
              {pull => {
                const pr = pull().pr;
                // A draft is not ready for review: muted, as its chip in the graph. The Dashboard's: in its colour.
                const fg = () =>
                  cursored(pull().key)
                    ? t().accent
                    : isTarget(pr) && props.targetColor
                      ? props.targetColor
                      : pr.draft
                        ? t().foregroundMuted
                        : t().foreground;
                return (
                  <box
                    {...mouse.mouseRow(pull().key, () => indexOf(pull().key))}
                    ref={tree.ref(pull().key)}
                    flexDirection="row"
                    width="100%"
                    backgroundColor={cursored(pull().key) ? t().backgroundElementActive : mouse.hoverBg(pull().key)}
                  >
                    <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={t().border}>
                      {pull().last ? "└─ " : "├─ "}
                    </text>
                    <text
                      selectable={!props.mouseEnabled}
                      flexShrink={0}
                      wrapMode="none"
                      fg={cursored(pull().key) ? t().accent : t().foregroundMuted}
                    >
                      {pull().open ? "▾ " : "▸ "}
                    </text>
                    <ScrollingLabel
                      selectable={!props.mouseEnabled}
                      text={`PR #${pr.number} ${pr.title}`}
                      active={cursored(pull().key)}
                      fg={fg()}
                      grow={false}
                    />
                    <box flexGrow={1} />
                    {when(pr)}
                  </box>
                );
              }}
            </Match>
            <Match when={row.kind === "ended" && row}>
              {done => (
                <box flexDirection="row" width="100%">
                  <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={t().border}>
                    {done().last ? "└─ " : "├─ "}
                  </text>
                  <ScrollingLabel
                    selectable={!props.mouseEnabled}
                    text={`PR #${done().pr.number} ${done().pr.title}`}
                    active={false}
                    fg={isTarget(done().pr) && props.targetColor ? props.targetColor : t().foregroundMuted}
                    grow={false}
                  />
                  <box flexGrow={1} />
                  {when(done().pr)}
                </box>
              )}
            </Match>
            <Match when={row.kind === "note" && row}>
              {note => (
                // A leaf of the pull request, like its files: its branch and author, or why its files aren't there.
                <box flexDirection="row" width="100%">
                  <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={t().border}>
                    {`${note().lead}${note().last ? "└─ " : "├─ "}`}
                  </text>
                  <ScrollingLabel
                    selectable={!props.mouseEnabled}
                    text={note().text}
                    active={false}
                    fg={t().foregroundMuted}
                  />
                </box>
              )}
            </Match>
            <Match when={row.kind === "file" && row}>
              {file => (
                <FileTreeEntry
                  row={file().row}
                  cursored={cursored(file().key)}
                  collapsed={file().collapsed}
                  highlightBg={cursored(file().key) ? t().backgroundElementActive : undefined}
                  scrolledName={null}
                  addColWidth={file().loaded.widths.add}
                  delColWidth={file().loaded.widths.del}
                  mouseEnabled={props.mouseEnabled}
                  itemIndex={indexOf(file().key)}
                  onActivate={index => {
                    props.onMouseFocus?.();
                    props.setDetailCursorIndex(index);
                    activate();
                  }}
                  ref={tree.ref(file().key)}
                />
              )}
            </Match>
          </Switch>
        )}
      </For>
    </box>
  );
}
