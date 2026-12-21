import { type BoxRenderable, MouseButton, type Renderable, type ScrollBoxRenderable } from "@opentui/core";
import { createEffect, createMemo, createSignal, Index, onCleanup, Show } from "solid-js";
import packageJson from "../../../package.json";
import type {
  CacheEvictionResult,
  CacheRepositorySummary,
  CacheStorePort,
  ProviderCacheSummary,
} from "../../core/cache-store";
import { isBasicLayout } from "../constants";
import { useCacheStore, useSettings, useSystem } from "../context/ports";
import { useClipboard } from "../hooks/use-clipboard";
import { useQuit } from "../hooks/use-quit";
import { useScrollMore } from "../hooks/use-scroll-more";
import { useT } from "../hooks/use-t";
import { useTerminalDimensions } from "../hooks/use-terminal-dimensions";
import { useModalKeys } from "../keyboard/dispatcher";
import { onClick } from "../utils/click";
import { formatGraphDate } from "../utils/date";
import { repoDisplayName } from "../utils/group-repos";
import { duplicateNameDetails } from "../utils/project-selector-rows";
import { scrollIndexedItemIntoView } from "../utils/scroll";
import { cellWidth, middleTruncateCells } from "../utils/terminal-text";
import {
  type CacheRow,
  type Confirmation,
  cacheNotice,
  cacheRepositories,
  cacheRows,
  cursorAfter,
  movedCursor,
  selectable,
  selectableIndexes,
} from "./cache-screen-model";
import { CopiedBadge } from "./copied-badge";
import { cutTo, FitText } from "./fit-text";
import { type KeyHintItem, KeyHintList } from "./key-hint";
import { LOGO_HEIGHT, LOGO_WIDTH } from "./logo-art";
import LogoBanner from "./logo-banner";
import MessageBox from "./message-box";
import MoreMarker from "./more-marker";

/** The list shows at most this many rows, like the repository switcher; the rest scrolls. */
const MAX_LIST_ROWS = 16;

interface CacheScreenProps {
  onClose: () => void;
  onEvict?: (repo: CacheRepositorySummary) => Promise<CacheEvictionResult>;
  /** The providers' cache: the app's unless given (a test's). */
  store?: CacheStorePort;
  currentRepo?: string;
}

const cleanupDate = (timestamp: number) =>
  timestamp <= Date.now() ? "Due now" : formatGraphDate(new Date(timestamp).toISOString());
const asFile = (row: CacheRow) => (row.kind === "file" ? row : undefined);
const asRepo = (row: CacheRow) => (row.kind === "repo" ? row : undefined);

export default function CacheScreen(props: Readonly<CacheScreenProps>) {
  const contextStore = useCacheStore();
  const system = useSystem();
  const store = props.store ?? contextStore;
  const t = useT();
  const quit = useQuit();
  const dimensions = useTerminalDimensions();
  const knownRepos = useSettings().knownRepos();
  const { copiedId, copyToClipboard } = useClipboard();
  const [summary, setSummary] = createSignal<ProviderCacheSummary | null>(null);
  const [cursor, setCursor] = createSignal(1);
  const [hovered, setHovered] = createSignal<string | null>(null);
  const [error, setError] = createSignal("");
  const [result, setResult] = createSignal("");
  const [confirmation, setConfirmation] = createSignal<Confirmation | null>(null);
  const [busy, setBusy] = createSignal(false);
  let disposed = false;
  let listRef: ScrollBoxRenderable | undefined;
  const scrollMore = useScrollMore();
  const rowRefs: Renderable[] = [];
  const name = (repo: CacheRepositorySummary) =>
    repoDisplayName(knownRepos.find(known => known.path === repo.repoPath) ?? { path: repo.repoPath });

  const repositories = createMemo(() => cacheRepositories(summary()?.groups ?? [], name));
  /** Same-named repositories get the path part that tells them apart, like in the repository selector. */
  const nameDetails = createMemo(() =>
    duplicateNameDetails(
      repositories().map(repo => ({ path: repo.repoPath, repo })),
      entry => name(entry.repo),
      system.homeDirectory(),
    ),
  );
  const rows = createMemo(() =>
    cacheRows({
      path: summary()?.path ?? store.path(),
      repositories: repositories(),
      groupOf: path => knownRepos.find(known => known.path === path)?.group,
      name,
      unavailable: !!error(),
    }),
  );
  const stops = createMemo(() => selectableIndexes(rows()));
  const selected = () => rows()[cursor()];
  const blocked = () => busy() || confirmation() !== null;

  const notice = () => cacheNotice(confirmation(), error(), result());
  const showLogo = () => !isBasicLayout(dimensions());
  const cardWidth = () => Math.max(1, Math.min(LOGO_WIDTH, dimensions().width - 2));
  /**
   * Rows the notice takes as drawn (its text wraps by word, a long path at its slashes), with the gap below it: the
   * card gets what is left, so the confirmation's keys never go below the screen.
   */
  const [drawnNotice, setDrawnNotice] = createSignal(0);
  const noticeHeight = () => (notice() ? drawnNotice() + 1 : 0);
  const logoHeight = () => (showLogo() ? LOGO_HEIGHT + 2 : 0);
  const cardHeight = () =>
    Math.min(
      Math.min(rows().length, MAX_LIST_ROWS) + 4,
      Math.max(1, dimensions().height - logoHeight() - 2 - noticeHeight()),
    );
  /**
   * Below the card, as many rows as the notice takes above it where the screen has them: the card stays where it was
   * when a confirmation shows, instead of moving down by half of it.
   */
  const balance = () =>
    Math.max(0, Math.min(noticeHeight(), dimensions().height - logoHeight() - noticeHeight() - cardHeight() - 2));

  const refresh = () => {
    const key = selected()?.id;
    const position = stops().indexOf(cursor());
    try {
      setSummary(store.summary());
      setError("");
    } catch (cause) {
      setSummary(null);
      setError(`Cache error\n${cause instanceof Error ? cause.message : String(cause)}`);
    }
    setCursor(cursorAfter(rows(), key, position));
    setHovered(null);
  };
  refresh();

  createEffect(() => {
    dimensions();
    rows();
    scrollIndexedItemIntoView(listRef, rowRefs, cursor());
  });
  onCleanup(() => {
    disposed = true;
  });

  const handleEscape = () => {
    if (busy()) return;
    if (confirmation()) setConfirmation(null);
    else props.onClose();
  };
  const move = (delta: number) => {
    if (blocked()) return;
    setCursor(movedCursor(stops(), cursor(), delta));
  };
  const copySelected = () => {
    const row = selected();
    if (!blocked() && row?.kind === "file") copyToClipboard(row.path, row.id);
  };
  const askConfirm = (next: Confirmation) => {
    setError("");
    setResult("");
    setConfirmation(next);
  };
  const requestRepoAction = (kind: "reset" | "evict") => {
    const row = selected();
    if (!blocked() && row?.kind === "repo") askConfirm({ kind, label: row.label, repo: { ...row.repo } });
  };
  const requestResetAll = () => {
    if (!blocked() && repositories().length > 0) askConfirm({ kind: "reset-all", count: repositories().length });
  };
  const confirm = async () => {
    const action = confirmation();
    if (!action || busy()) return;
    setBusy(true);
    setResult("");
    setError("");
    try {
      if (action.kind === "reset") {
        store.resetTimer(action.repo.repoHash);
        refresh();
      } else if (action.kind === "evict") {
        const counts = props.onEvict ? await props.onEvict(action.repo) : store.evictRepository(action.repo.repoHash);
        if (disposed) return;
        refresh();
        setResult(`Evicted ${counts.snapshotCount} snapshots and ${counts.artifactCount} artifacts.`);
      } else {
        store.resetAllTimers();
        refresh();
      }
    } catch (cause) {
      if (disposed) return;
      const failed = action.kind === "evict" ? "Eviction" : action.kind === "reset" ? "Reset" : "Action";
      setError(`${failed} failed\n${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      if (!disposed) {
        setConfirmation(null);
        setBusy(false);
      }
    }
  };

  useModalKeys(event => {
    if (event.eventType === "release") return;
    if (event.name === "q") {
      event.preventDefault();
      quit();
      return;
    }
    if (blocked()) {
      event.preventDefault();
      if (event.name === "escape") handleEscape();
      else if (event.name === "return") void confirm();
      return;
    }
    switch (event.name) {
      case "escape":
        event.preventDefault();
        handleEscape();
        break;
      case "up":
      case "k":
      case "down":
      case "j":
        event.preventDefault();
        move((event.name === "up" || event.name === "k" ? -1 : 1) * (event.shift ? 10 : 1));
        break;
      case "pageup":
      case "pagedown":
        event.preventDefault();
        move((event.name === "pageup" ? -1 : 1) * Math.max(1, listRef?.viewport.height ?? 1));
        break;
      case "g":
        event.preventDefault();
        setCursor(event.shift ? (stops().at(-1) ?? 1) : 1);
        break;
      case "return":
        event.preventDefault();
        copySelected();
        break;
      case "r":
        event.preventDefault();
        if (!event.shift) requestRepoAction("reset");
        break;
      case "a":
        event.preventDefault();
        requestResetAll();
        break;
      case "e":
        event.preventDefault();
        requestRepoAction("evict");
        break;
    }
  });

  const footerHints = (): KeyHintItem[] => [
    ...(confirmation()
      ? [{ key: "enter", desc: " confirm", onClick: () => void confirm(), disabled: busy() }]
      : [
          selected()?.kind === "file"
            ? { key: "enter", desc: " copy", onClick: copySelected, disabled: busy() }
            : { key: "r", desc: " reset", onClick: () => requestRepoAction("reset"), disabled: busy() },
          { key: "a", desc: " reset all", onClick: requestResetAll, disabled: busy() || repositories().length === 0 },
          ...(selected()?.kind === "repo"
            ? [{ key: "e", desc: " evict", onClick: () => requestRepoAction("evict"), disabled: busy() }]
            : []),
        ]),
    { key: "esc", desc: confirmation() ? " cancel" : " back", onClick: handleEscape, disabled: busy() },
    { key: "q", desc: " quit", onClick: quit },
  ];

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={t().backgroundPanel}>
      <box flexGrow={1} flexDirection="column" justifyContent="center" alignItems="center">
        <Show when={showLogo()}>
          <LogoBanner />
          <box height={2} flexShrink={0} />
        </Show>
        <Show when={notice()}>
          {current => (
            <>
              <box
                width={cardWidth()}
                flexShrink={0}
                onSizeChange={function (this: BoxRenderable) {
                  setDrawnNotice(this.height);
                }}
              >
                <MessageBox
                  id="cache-message"
                  kind={current().kind}
                  title={current().title}
                  message={current().lines.join("\n")}
                />
              </box>
              <box height={1} flexShrink={0} />
            </>
          )}
        </Show>
        <box
          id="cache-card"
          width={cardWidth()}
          height={cardHeight()}
          flexShrink={0}
          flexDirection="column"
          backgroundColor={t().background}
          paddingX={1}
          paddingY={1}
          border={["left"]}
          borderStyle="single"
          borderColor={t().accent}
        >
          <scrollbox
            id="cache-list"
            ref={box => {
              listRef = box;
              scrollMore.attach(box);
            }}
            flexGrow={1}
            flexShrink={1}
            minHeight={0}
            scrollY
            scrollX={false}
            verticalScrollbarOptions={{ visible: false }}
          >
            <box flexDirection="column">
              <Index each={rows()}>
                {(row, index) => (
                  <box
                    id={row().id}
                    ref={(el: Renderable) => {
                      rowRefs[index] = el;
                    }}
                    width="100%"
                    height={1}
                    flexShrink={0}
                    flexDirection="row"
                    paddingX={4}
                    backgroundColor={
                      selectable(row()) && (cursor() === index || hovered() === row().id)
                        ? t().backgroundElement
                        : undefined
                    }
                    onMouseOver={() => {
                      if (!blocked() && selectable(row())) setHovered(row().id);
                    }}
                    onMouseOut={() => setHovered(null)}
                    onMouseDown={event => {
                      if (event.button !== MouseButton.LEFT || blocked() || !selectable(row())) return;
                      if (row().kind !== "file") event.preventDefault();
                      event.stopPropagation();
                      setCursor(index);
                    }}
                  >
                    <Show
                      when={asFile(row())}
                      fallback={
                        <Show
                          when={asRepo(row())}
                          fallback={
                            <FitText selectable={false} fg={t().accent}>
                              {width => {
                                const r = row();
                                return <strong>{cutTo(r.kind === "header" ? r.label : "", width)}</strong>;
                              }}
                            </FitText>
                          }
                        >
                          {repoRow => (
                            <>
                              {/* The name keeps its room: its muted detail is cut first. */}
                              <FitText selectable={false} fg={cursor() === index ? t().accent : t().foreground}>
                                {width => {
                                  const name = `${repoRow().label}${props.currentRepo === repoRow().repo.repoPath ? " (current)" : ""}`;
                                  const detail = nameDetails().get(repoRow().repo.repoPath);
                                  const room = width - cellWidth(name);
                                  if (width > 0 && room <= 0) return cutTo(name, width);
                                  return (
                                    <>
                                      {name}
                                      <Show when={detail}>
                                        <span style={{ fg: t().foregroundMuted }}>{cutTo(` ${detail}`, room)}</span>
                                      </Show>
                                    </>
                                  );
                                }}
                              </FitText>
                              <text selectable={false} flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
                                {` ${(repoRow().repo.bytes / 1024).toFixed(1)} KB · ${cleanupDate(repoRow().repo.cleanupAt)}`}
                              </text>
                            </>
                          )}
                        </Show>
                      }
                    >
                      {file => {
                        /** The path's room: a long one is cut in its middle with `…`, its start and its file kept. */
                        const [pathWidth, setPathWidth] = createSignal(0);
                        return (
                          <>
                            <text
                              selectable
                              width={17}
                              flexShrink={0}
                              wrapMode="none"
                              fg={cursor() === index ? t().accent : t().foreground}
                            >
                              {file().name}
                            </text>
                            <box
                              flexGrow={1}
                              flexShrink={1}
                              flexBasis={0}
                              minWidth={0}
                              height={1}
                              overflow="hidden"
                              onSizeChange={function (this: BoxRenderable) {
                                setPathWidth(this.width);
                              }}
                            >
                              <text
                                id={`${row().id}-path`}
                                selectable
                                wrapMode="none"
                                fg={t().foregroundMuted}
                                {...onClick(
                                  up => {
                                    if (blocked()) return;
                                    up.stopPropagation();
                                    setCursor(index);
                                    copyToClipboard(file().path, row().id);
                                  },
                                  { stop: true },
                                )}
                              >
                                {pathWidth() > 0 ? middleTruncateCells(file().path, pathWidth()) : file().path}
                              </text>
                            </box>
                            <Show when={copiedId() === row().id}>
                              <CopiedBadge selectable={false} />
                            </Show>
                          </>
                        );
                      }}
                    </Show>
                  </box>
                )}
              </Index>
            </box>
          </scrollbox>
          <box height={1} flexShrink={0} />
          <box flexDirection="row" height={1} flexShrink={0} paddingX={4}>
            <MoreMarker text={scrollMore.more()} />
            <box flexGrow={1} />
            <text selectable={false} wrapMode="none" fg={t().foregroundMuted}>
              {`v${packageJson.version}`}
            </text>
          </box>
        </box>
        <box height={1} flexShrink={0} />
        <box width={cardWidth()} flexShrink={0} height={1}>
          <box flexDirection="row" height={1} justifyContent="flex-end">
            <KeyHintList hints={footerHints()} />
          </box>
        </box>
        <Show when={balance() > 0}>
          <box height={balance()} flexShrink={0} />
        </Show>
      </box>
    </box>
  );
}
