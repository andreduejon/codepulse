import type { CliRenderer, MouseEvent, Renderable, ScrollBoxRenderable } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import packageJson from "../../../package.json";
import { debugError } from "../../core/banner";
import type { KnownRepoInfo } from "../../core/settings/config";
import { SHIFT_JUMP } from "../constants";
import { useGit, useSettings, useSystem } from "../context/ports";
import { useQuit } from "../hooks/use-quit";
import { useScrollMore } from "../hooks/use-scroll-more";
import { useT } from "../hooks/use-t";
import { useModalKeys } from "../keyboard/dispatcher";
import { onClick } from "../utils/click";
import {
  buildProjectSelectorRows,
  isRepoRow,
  isSelectableProjectSelectorRow,
  type ProjectSelectorRow,
  shortPath,
} from "../utils/project-selector-rows";
import { scrollElementIntoView } from "../utils/scroll";
import { clipLeft } from "../utils/terminal-text";
import { cutTo, FitText } from "./fit-text";
import { KeyHintList } from "./key-hint";
import { LOGO_WIDTH } from "./logo-art";
import { ScreenLogo } from "./logo-banner";
import MessageBox from "./message-box";
import MoreMarker from "./more-marker";
import { ScrollingLabel } from "./scrolling-label";

const DETAIL_COL_WIDTH = 32;

interface ProjectSelectorProps {
  /** Informational message to show (e.g. "Doesn't look like a Git repository"). */
  message?: string;
  /** Path associated with the message — shown on a separate muted line. */
  messagePath?: string;
  /** List of known repo paths from the global config. */
  knownRepos: KnownRepoInfo[];
  /** Currently open repo path — shown as context and excluded from the list.
   *  When set, Esc goes back (calls onCancel) instead of quitting. */
  currentRepo?: string;
  /** Called when the user presses Esc to go back (in-app mode only). */
  onCancel?: () => void;
  /** Called for in-app repo selection. Startup mode falls back to process re-exec. */
  onSelectRepo?: (repoPath: string) => void;
}

/**
 * Project selector screen — used in two contexts:
 *
 * 1. **Startup** (no currentRepo): shown when codepulse is started from a
 *    non-git directory. Esc quits the app.
 * 2. **In-app** (currentRepo set): shown when "Switch repository" is selected
 *    from the menu. Esc goes back to the graph.
 *
 * Shows previously-used repos from the config file. The user can
 * pick one or type a custom path. Startup selection re-execs; in-app
 * selection can be handled by the parent without leaving the renderer.
 */
export default function ProjectSelector(props: Readonly<ProjectSelectorProps>) {
  /** Where the settings are kept (forgetting a project removes its settings there). */
  const savedSettings = useSettings();
  /** Git, for a path's repository root, and the system, for `~` and starting again elsewhere. */
  const git = useGit();
  const system = useSystem();
  const expandHome = (path: string) => (path.startsWith("~") ? path.replace("~", system.homeDirectory()) : path);
  const t = useT();
  const renderer = useRenderer();
  const quit = useQuit();

  const [savedRepos, setSavedRepos] = createSignal(props.knownRepos);
  const rows = createMemo(() => buildProjectSelectorRows(savedRepos(), props.currentRepo, system.homeDirectory()));
  const selectableIndexes = createMemo(() =>
    rows().flatMap((row, idx) => (isSelectableProjectSelectorRow(row) ? [idx] : [])),
  );
  /** Another repository to go to: the open one is listed but can't be picked. */
  const hasRepos = () => selectableIndexes().some(idx => rows()[idx]?.kind === "repo");
  const firstSelectableIndex = () => selectableIndexes()[0] ?? 0;
  const [cursor, setCursor] = createSignal(firstSelectableIndex());
  const [hoveredRow, setHoveredRow] = createSignal<ProjectSelectorRow | null>(null);
  /** Whether the path input field has focus (cursor is on the input row). */
  const selectedRow = () => rows()[cursor()];
  const pathFocused = () => selectedRow()?.kind === "path-input";
  const [pathInputValue, setPathInputValue] = createSignal("");
  /** A typed path that is no Git repository: said under the field, and nothing is opened or saved. */
  const [pathError, setPathError] = createSignal<string | null>(null);
  let scrollboxRef: ScrollBoxRenderable | undefined;
  const scrollMore = useScrollMore();
  const rowRefs = new Map<ProjectSelectorRow, Renderable>();

  createEffect(() => {
    const selectable = selectableIndexes();
    setCursor(c => (selectable.includes(c) ? c : (selectable[0] ?? 0)));
  });
  createEffect(() => {
    const selected = rows()[cursor()];
    const row = selected ? rowRefs.get(selected) : undefined;
    if (scrollboxRef && row) scrollElementIntoView(scrollboxRef, row);
  });

  /** The pick being looked up: a newer pick or leaving the selector stops it, so only the last pick opens. */
  let lookup: AbortController | undefined;
  onCleanup(() => lookup?.abort());

  /** A repository by its top folder (a path inside it opens the whole repository): switch to it, or start on it. */
  const selectRepo = async (repoPath: string) => {
    const expanded = expandHome(repoPath);
    lookup?.abort();
    const pick = new AbortController();
    lookup = pick;
    const root = await git.getRepoRoot(expanded, pick.signal).catch(() => null);
    if (pick.signal.aborted) return;
    if (!root) {
      setPathError("No Git repository there.");
      return;
    }
    const canonical = root;
    if (props.onSelectRepo) {
      props.onSelectRepo(canonical);
      return;
    }
    void reExecWith(canonical, renderer, system.relaunch).catch(err => debugError("error", err));
  };

  /** Handle Esc — go back (in-app) or quit (startup). */
  const handleEscape = () => {
    if (pathFocused() && hasRepos()) {
      // Back to the list: the typed path being looked up opens nothing.
      lookup?.abort();
      setCursor(firstSelectableIndex());
      setPathInputValue("");
    } else if (props.onCancel) props.onCancel();
    else quit();
  };

  const forgetSelectedRepo = () => {
    const row = selectedRow();
    if (row?.kind !== "repo" || row.current || !savedSettings.remove(row.repo.path)) return;
    setSavedRepos(prev => prev.filter(repo => repo.path !== row.repo.path));
  };

  const moveCursor = (delta: number) => {
    const selectable = selectableIndexes();
    const nextPos = Math.max(0, Math.min(selectable.length - 1, selectable.indexOf(cursor()) + delta));
    setCursor(selectable[nextPos] ?? cursor());
  };
  const openSelected = () => {
    const row = selectedRow();
    if (row?.kind === "repo" && !row.current) void selectRepo(row.repo.path);
    else if (row?.kind === "path-input") {
      const value = pathInputValue().trim();
      if (value) void selectRepo(system.absolutePath(expandHome(value)));
    }
  };

  /** A row clicked, as the mouse is let go and not after a drag over it (that copies its text): it opens. */
  const rowClick = (row: ProjectSelectorRow, idx: () => number) => {
    const click = onClick(
      up => {
        up.stopPropagation();
        setCursor(idx());
        if (row.kind === "repo") void selectRepo(row.repo.path);
      },
      { stop: true },
    );
    return {
      ...click,
      onMouseDown: (event: MouseEvent) => {
        if (!isSelectableProjectSelectorRow(row)) return;
        // Keep native caret positioning when the path input already has focus.
        if (row.kind === "path-input" && pathFocused()) return;
        click.onMouseDown(event);
      },
    };
  };

  useModalKeys(e => {
    if (e.eventType === "release") return;
    // q quits from any context except when typing in path input
    if (e.name === "q" && !pathFocused()) {
      e.preventDefault();
      quit();
      return;
    }
    // Path input focused — only arrow keys navigate out, letters go to input
    if (pathFocused()) {
      if (e.name === "escape") {
        e.preventDefault();
        handleEscape();
      } else if (e.name === "up" && hasRepos()) {
        e.preventDefault();
        moveCursor(-1);
      } else if (e.name === "return") {
        e.preventDefault();
        openSelected();
      }
      // Let the input widget handle all other keys (including j, k, etc.)
      return;
    }
    // List mode
    switch (e.name) {
      case "up":
      case "k":
      case "down":
      case "j":
        e.preventDefault();
        moveCursor((e.name === "up" || e.name === "k" ? -1 : 1) * (e.shift ? SHIFT_JUMP : 1));
        break;
      case "return":
        e.preventDefault();
        openSelected();
        break;
      case "f":
        // Only a bare f forgets: held with ctrl or alt it is another key.
        if (e.ctrl || e.meta || e.option) break;
        e.preventDefault();
        forgetSelectedRepo();
        break;
      case "escape":
        e.preventDefault();
        handleEscape();
        break;
    }
  });

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={t().backgroundPanel}>
      <box flexGrow={1} flexDirection="column" justifyContent="center" alignItems="center">
        <ScreenLogo />

        {/* Informational message — separate section with primary border */}
        <Show when={props.message}>
          <box width={LOGO_WIDTH}>
            <MessageBox
              kind="info"
              message={props.message ?? ""}
              detail={props.messagePath ? shortPath(props.messagePath, system.homeDirectory()) : undefined}
            />
          </box>
          <box height={1} />
        </Show>

        {/* Main selector card */}
        {/* The card gives up list rows on a short terminal, so the footer below it stays on screen. */}
        <box
          width={LOGO_WIDTH}
          flexDirection="column"
          flexShrink={1}
          minHeight={7}
          backgroundColor={t().background}
          paddingX={1}
          paddingY={1}
          border={["left"]}
          borderStyle="single"
          borderColor={t().accent}
        >
          <scrollbox
            ref={box => {
              scrollboxRef = box;
              scrollMore.attach(box);
            }}
            height={Math.min(16, rows().length)}
            flexShrink={1}
            minHeight={1}
            scrollY
            scrollX={false}
            verticalScrollbarOptions={{ visible: false }}
          >
            <box flexDirection="column">
              <For each={rows()}>
                {(row, idx) => (
                  <box
                    ref={(el: Renderable) => {
                      rowRefs.set(row, el);
                    }}
                    flexDirection="row"
                    width="100%"
                    paddingX={4}
                    onMouseOver={() => {
                      if (isSelectableProjectSelectorRow(row)) setHoveredRow(row);
                    }}
                    onMouseOut={() => setHoveredRow(null)}
                    {...rowClick(row, idx)}
                    backgroundColor={
                      (cursor() === idx() || hoveredRow() === row) && isSelectableProjectSelectorRow(row)
                        ? t().backgroundElement
                        : undefined
                    }
                  >
                    <Show
                      when={isRepoRow(row) ? row : undefined}
                      fallback={
                        <Show
                          when={row.kind === "path-input"}
                          fallback={
                            <FitText fg={t().accent}>
                              {width => (row.kind === "group" ? <strong>{cutTo(row.label, width)}</strong> : "")}
                            </FitText>
                          }
                        >
                          <input
                            focused={pathFocused()}
                            flexGrow={1}
                            placeholder="Enter custom path…"
                            value={pathInputValue()}
                            onInput={value => {
                              setPathInputValue(value);
                              setPathError(null);
                              // A path changed after Enter: the old one is no longer what's asked for.
                              lookup?.abort();
                            }}
                            textColor={t().foreground}
                            focusedTextColor={t().foreground}
                            placeholderColor={t().foregroundMuted}
                            cursorColor={t().accent}
                            backgroundColor={t().background}
                            focusedBackgroundColor={t().backgroundElement}
                          />
                        </Show>
                      }
                    >
                      {repoRow => (
                        <>
                          <ScrollingLabel
                            text={repoRow().current ? `${repoRow().label} (current)` : repoRow().label}
                            active={false}
                            grow={false}
                            fg={
                              cursor() === idx() ? t().accent : repoRow().current ? t().foregroundMuted : t().foreground
                            }
                          />
                          <Show when={repoRow().detail}>
                            {detail => (
                              <>
                                <box flexGrow={1} />
                                <text flexShrink={0} width={DETAIL_COL_WIDTH} wrapMode="none" fg={t().foregroundMuted}>
                                  {clipLeft(detail(), DETAIL_COL_WIDTH).padStart(DETAIL_COL_WIDTH)}
                                </text>
                              </>
                            )}
                          </Show>
                        </>
                      )}
                    </Show>
                  </box>
                )}
              </For>
            </box>
          </scrollbox>

          <Show when={!hasRepos() && !props.currentRepo}>
            <box paddingX={4}>
              <text wrapMode="none" fg={t().foregroundMuted}>
                Nothing here yet
              </text>
            </box>
          </Show>

          <box height={1} />
          {/* Which way the list has more at the left, the version at the right, within the card */}
          <box flexDirection="row" paddingX={4}>
            {/* The path field's error: back on the list, which way it has more. */}
            <Show when={pathFocused() && pathError()} fallback={<MoreMarker text={scrollMore.more()} />}>
              {error => (
                <text wrapMode="none" fg={t().error}>
                  {error()}
                </text>
              )}
            </Show>
            <box flexGrow={1} />
            <text wrapMode="none" fg={t().foregroundMuted}>
              {`v${packageJson.version}`}
            </text>
          </box>
        </box>

        <box height={1} />
        {/* Footer hints */}
        <box flexDirection="row" width={LOGO_WIDTH} height={1}>
          <box flexGrow={1} />
          <KeyHintList
            hints={[
              { key: "enter", desc: " open", onClick: openSelected },
              ...(!pathFocused() && hasRepos() ? [{ key: "f", desc: " forget", onClick: forgetSelectedRepo }] : []),
              {
                key: "esc",
                desc: pathFocused() && hasRepos() ? " list" : props.currentRepo ? " back" : " quit",
                onClick: handleEscape,
              },
              // In the path field q is typed.
              ...(pathFocused() ? [] : [{ key: "q", desc: " quit", onClick: quit }]),
            ]}
          />
        </box>
      </box>
    </box>
  );
}

/**
 * Leaves the screen and starts codepulse again on another repository: the terminal is restored first, so the new
 * process gets clean streams; when restoring fails, nothing starts.
 */
export async function reExecWith(
  repoPath: string,
  renderer: Pick<CliRenderer, "destroy" | "closed">,
  relaunch: (repoPath: string) => Promise<void>,
): Promise<void> {
  renderer.destroy();
  await renderer.closed;
  await relaunch(repoPath);
}
